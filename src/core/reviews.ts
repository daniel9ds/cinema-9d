import { reviewPolicy } from "./policy.js";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  gatesFor,
  type Stage,
  type ProjectState,
  type Gate,
} from "./schema.js";
import {
  Store,
  safePath,
  exclusiveWrite,
  now,
  saveArtifact,
  event,
  verifyArtifacts,
} from "./storage.js";
import { currentStage, stageFingerprint } from "./workflow.js";

export async function reviewPacket(
  s: ProjectState,
  dir: string,
  stage: Stage,
): Promise<string> {
  const old = s.tasks.find(
    (t) => t.stage === stage && isReviewer(t.agent) && t.status === "pending",
  );
  const reviewer = reviewPolicy(s.config).host;
  if (old) {
    const previous = JSON.parse(
      await readFile(await safePath(dir, old.path), "utf8"),
    );
    if (
      previous.packetVersion === 2 &&
      previous.active_director === s.config.active_director &&
      old.agent === `${reviewer}-second-director`
    )
      return old.path;
    old.status = "invalidated";
  }
  const id = randomUUID(),
    relative = `tasks/independent_review_${id}.json`;
  const task = {
    id,
    stage,
    agent: `${reviewer}-second-director`,
    path: relative,
    inputFingerprint: stageFingerprint(s, stage),
    status: "pending" as const,
    createdAt: now(),
  };
  await exclusiveWrite(
    await safePath(dir, relative),
    JSON.stringify(
      {
        ...task,
        project: s.id,
        packetVersion: 2,
        projectDirectory: "..",
        projectDirectoryBase: "packet-directory",
        active_director: s.config.active_director,
        artifacts: s.stages[stage].artifacts,
        instructions:
          "Revisor independente. Examine artefatos, liste problemas concretos e recomendações. Não altere pipeline nem aprove gates. Nenhuma chamada entre modelos ocorre automaticamente. Custo/acesso precisam de autorização do usuário.",
      },
      null,
      2,
    ),
  );
  s.tasks.push(task);
  return relative;
}
export async function completeReview(
  store: Store,
  id: string,
  stage: Stage,
  source: string,
  executor: string,
): Promise<void> {
  if (!executor.trim()) throw Error("Informe o executor real da revisão.");
  await store.transaction(id, async (s, dir) => {
    if (
      currentStage(s) !== stage ||
      s.stages[stage].status !== "awaiting_review"
    )
      throw Error("Revisão não está pendente.");
    await verifyArtifacts(dir, s);
    const data = await readFile(source);
    if (data.length < 20) throw Error("Revisão vazia.");
    const artifact = await saveArtifact(
      dir,
      stage,
      data,
      "md",
      executor,
      s.config.demo,
    );
    s.stages[stage].artifacts.push(artifact);
    s.stages[stage].review = { status: "complete", by: executor };
    s.stages[stage].status = gatesFor(s.config).includes(stage as Gate)
      ? "awaiting_approval"
      : "complete";
    for (const task of s.tasks.filter(
      (t) => t.stage === stage && isReviewer(t.agent) && t.status === "pending",
    )) {
      task.status = "complete";
      task.executor = executor;
      task.completedAt = now();
      task.resultPaths = [artifact.path];
    }
    event(s, "independent_review", `${stage}: ${executor}`);
  });
}
export async function waiveReview(
  store: Store,
  id: string,
  stage: Stage,
  by: string,
  reason: string,
): Promise<void> {
  if (!by.trim() || !reason.trim())
    throw Error("Dispensa exige responsável humano e motivo.");
  await store.transaction(id, (s) => {
    if (
      currentStage(s) !== stage ||
      s.stages[stage].status !== "awaiting_review"
    )
      throw Error("Revisão não está pendente.");
    s.stages[stage].review = { status: "waived", by, reason };
    s.stages[stage].status = gatesFor(s.config).includes(stage as Gate)
      ? "awaiting_approval"
      : "complete";
    for (const task of s.tasks.filter(
      (t) => t.stage === stage && isReviewer(t.agent) && t.status === "pending",
    ))
      task.status = "invalidated";
    event(s, "review_waived", `${stage}: ${by}; ${reason}`);
  });
}

function isReviewer(agent: string): boolean {
  return [
    "codex-second-director",
    "claude-second-director",
    "manual-second-director",
  ].includes(agent);
}
