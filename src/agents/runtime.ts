import path from "node:path";
import {
  productionPolicy,
  requiresReview,
  reviewPolicy,
} from "../core/policy.js";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  AGENT_FOR,
  LABELS,
  type ProjectState,
  type Stage,
  type Task,
} from "../core/schema.js";
import {
  Store,
  exclusiveWrite,
  safePath,
  now,
  event,
} from "../core/storage.js";
import { inputFingerprint } from "../core/workflow.js";

export async function taskPacket(
  s: ProjectState,
  dir: string,
  stage: Stage,
): Promise<Task> {
  const old = s.tasks.find((t) => t.stage === stage && t.status === "pending");
  if (old) {
    const previous = JSON.parse(
      await readFile(await safePath(dir, old.path), "utf8"),
    );
    if (
      previous.packetVersion === 2 &&
      previous.active_director === s.config.active_director &&
      old.inputFingerprint === inputFingerprint(s, stage)
    )
      return old;
    old.status = "invalidated"; // Preserve historical packets; issue a portable replacement.
  }
  const id = randomUUID(),
    relative = `tasks/${id}.json`;
  const task: Task = {
    id,
    stage,
    agent: AGENT_FOR[stage],
    path: relative,
    inputFingerprint: inputFingerprint(s, stage),
    status: "pending",
    createdAt: now(),
  };
  const packet = {
    ...task,
    system: "CINEMA 9D AI STUDIO",
    project: s.id,
    packetVersion: 2,
    active_director: s.config.active_director,
    projectDirectory: "..",
    projectDirectoryBase: "packet-directory",
    execution:
      "Active host native subagent preferred; otherwise active director sequential. No API call is performed by this packet.",
    instructions: `Leia agents/${task.agent}.md, docs/PRODUCTION_PROCESS.md e o briefing. Em novas produções, consulte briefing/production-process_v001.md e os modelos em qc/ e briefing/. Produza o artefato de ${LABELS[stage]}. Não aprove Human Gates nem execute ações pagas. Checklists são guias de evidência, não aprovações automáticas. Escreva resultado em arquivo novo. O Diretor valida e registra via complete.`,
    projectConfig: s.config,
    productionPolicy: productionPolicy(s.config),
    upstreamArtifacts: Object.fromEntries(
      Object.entries(s.stages).map(([k, v]) => [k, v.artifacts]),
    ),
    shots: s.shots,
    independentReview: requiresReview(s.config, stage)
      ? reviewPolicy(s.config).host
      : null,
    resultContract:
      stage === "shotlist"
        ? {
            format: "JSON",
            schema: {
              shots: [
                {
                  id: "SHOT_001",
                  duration: 5,
                  prompt: "Descrição técnica do plano",
                  features: ["cinematic_camera"],
                  description: "Ação",
                  dialogue: "",
                },
              ],
            },
            rule: "Soma das durações deve igualar a duração do projeto.",
          }
        : stage === "sound"
          ? {
              format: "JSON",
              schema: {
                layers: [
                  {
                    layer: "MUSIC",
                    path: "audio/MUSIC/arquivo.wav",
                    gain: 0.3,
                  },
                ],
              },
              rule: "Paths internos existentes; [] documenta ausência de áudio adicional.",
            }
          : {
              format: "Markdown, JSON ou artefato local compatível",
              required:
                "Conteúdo concreto revisável, referências e decisões; não apenas promessa de execução.",
            },
  };
  await exclusiveWrite(
    await safePath(dir, relative),
    JSON.stringify(packet, null, 2),
  );
  s.tasks.push(task);
  s.stages[stage].status = "working";
  event(s, "task_created", `${stage}: ${id}`);
  return task;
}
export interface NativeAgentRuntime {
  spawn(task: {
    name: string;
    message: string;
    model?: string;
  }): Promise<string>;
  wait(id: string): Promise<{ executor: string; resultFile: string }>;
}
export async function dispatchNative(
  runtime: NativeAgentRuntime,
  packetPath: string,
  options: { store: Store; project: string; model?: string },
): Promise<{ executor: string; resultFile: string }> {
  const { store, project } = options;
  const agentId = await store.transaction(project, async (state, dir) => {
    const resolvedPacket = path.resolve(packetPath);
    const task = state.tasks.find(
      (t) =>
        path.resolve(dir, t.path) === resolvedPacket && t.status === "pending",
    );
    if (!task)
      throw Error("Pacote não corresponde a uma tarefa pendente do projeto.");
    const packet = JSON.parse(
      await readFile(await safePath(dir, task.path), "utf8"),
    );
    if (
      packet.packetVersion !== 2 ||
      packet.active_director !== state.config.active_director ||
      packet.id !== task.id
    )
      throw Error("Pacote desatualizado; execute resume com o Diretor ativo.");
    const nativeId = await runtime.spawn({
      name: task.agent,
      message: JSON.stringify({
        ...packet,
        runtimeContext: { packetPath: resolvedPacket, projectDirectory: dir },
      }),
      ...(options.model ? { model: options.model } : {}),
    });
    event(state, "native_agent_dispatched", `${task.id}: ${nativeId}`);
    return nativeId;
  });
  return runtime.wait(agentId);
}
