import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { approvePayment, quoteAction, reconcile } from "../src/core/costs.js";
import type { ProjectConfig, ProjectState, Stage } from "../src/core/schema.js";
import { costTotals, safePath, Store } from "../src/core/storage.js";
import { addTake, completeDocument } from "../src/core/workflow.js";
import { createSynthetic } from "../src/media/ffmpeg.js";
import { dispatchPaidThroughMcp } from "../src/orchestrator/mcp-dispatch.js";
import { Director } from "../src/orchestrator/director.js";
import { MockMcpTransport } from "../src/providers/index.js";

const root = await mkdtemp(
  path.join(await realpath(tmpdir()), "cinema9d-bridge-"),
);
after(async () => await rm(root, { recursive: true, force: true }));

const generateTool = "mcp__codex_apps__higgsfield_generate_video";

function projectConfig(name: string): ProjectConfig {
  return {
    name,
    client: "9D Studio",
    objective: "Validar a fronteira do ledger com o MCP",
    product: "CINEMA 9D",
    audience: "Equipe de produção",
    duration: 0.4,
    formats: ["16:9"],
    platforms: ["local"],
    language: "pt-BR",
    dialogue: false,
    voiceover: false,
    characters: "Nenhum",
    realImages: "Nenhuma",
    realVideos: "Nenhum",
    visualIdentity: "9D",
    references: "Nenhuma",
    musicReference: "Nenhuma",
    style: "publicitário",
    productionMode: "advertising",
    customRules: "",
    costControl: {
      currency: "BRL",
      maxBudgetMinor: 2_000,
      allowPaid: true,
      maxVariationsPerShot: 3,
      autoRegenerate: false,
      upscale: false,
      premiumQc: false,
      relight: false,
    },
    approvals: { mode: "automatic", gates: [] },
    active_director: "codex",
    claude: { mode: "off", stages: [] },
    deliverables: ["MP4 H.264"],
    demo: true,
  };
}

async function document(
  directory: string,
  stage: string,
  content?: string,
): Promise<string> {
  const file = path.join(directory, `${stage}.md`);
  await writeFile(
    file,
    content ??
      `# ${stage}\n\nDecisão concreta e revisável para o teste de integração.\n`,
  );
  return file;
}

async function projectAtGeneration(name: string): Promise<{
  directory: string;
  store: Store;
  id: string;
}> {
  const directory = path.join(root, name);
  const store = new Store(path.join(directory, "projects"));
  const director = new Director(store);
  const id = await director.create(projectConfig(name));
  await completeDocument(
    store,
    id,
    "concept",
    await document(directory, "concept"),
    "test-creative",
  );
  await completeDocument(
    store,
    id,
    "script",
    await document(directory, "script"),
    "test-writer",
  );
  const shotlist = path.join(directory, "shotlist.json");
  await writeFile(
    shotlist,
    JSON.stringify({
      shots: [
        {
          id: "SHOT_001",
          duration: 0.4,
          prompt: "Dolly in lento em produto sobre fundo controlado",
          features: ["commercial", "cinematic_camera"],
          description: "Produto em destaque",
          dialogue: "",
        },
      ],
    }),
  );
  await completeDocument(store, id, "shotlist", shotlist, "test-director");
  for (const stage of [
    "cinematography",
    "storyboard",
    "references",
    "characters",
    "voice",
  ] as Stage[]) {
    await completeDocument(
      store,
      id,
      stage,
      await document(directory, stage),
      `test-${stage}`,
    );
  }
  const result = await director.resume(id);
  assert.equal(result.status, "takes_required");
  assert.equal(result.stage, "generation");
  return { directory, store, id };
}

async function quote(store: Store, id: string, amountMinor = 500) {
  const state = await store.load(id);
  const shot = state.shots[0]!;
  assert.ok(shot.route);
  return quoteAction(store, id, {
    shotId: shot.id,
    params: {
      model: shot.route.model,
      prompt: shot.prompt,
      duration: 4,
      aspect_ratio: "16:9",
      count: 1,
    },
    amountMinor,
    credits: 8,
    currency: "BRL",
  });
}

test("paid MCP dispatch requires approval, records one submitted job and blocks duplicate dispatch", async () => {
  const { store, id } = await projectAtGeneration("bridge-success");
  const action = await quote(store, id);
  const transport = new MockMcpTransport({
    tools: [generateTool],
    responses: {
      [generateTool]: {
        structuredContent: { results: [{ id: "job_bridge_1" }] },
      },
    },
  });

  await assert.rejects(
    dispatchPaidThroughMcp(store, id, action.id, transport),
    /Aprovação paga válida obrigatória/,
  );
  assert.equal(transport.calls.length, 0);
  assert.equal((await store.load(id)).costs[0]!.status, "quoted");

  await approvePayment(
    store,
    id,
    action.id,
    "Produtora",
    "Uma geração Higgsfield aprovada",
  );
  const result = await dispatchPaidThroughMcp(store, id, action.id, transport);
  assert.deepEqual(result, { results: [{ id: "job_bridge_1" }] });
  assert.equal(transport.calls.length, 1);
  assert.equal(transport.calls[0]!.name, generateTool);
  const submitted = (await store.load(id)).costs.find(
    (entry) => entry.id === action.id,
  )!;
  assert.equal(submitted.status, "submitted");
  assert.equal(submitted.jobId, "job_bridge_1");

  await assert.rejects(
    dispatchPaidThroughMcp(store, id, action.id, transport),
    /dispatch nunca é repetido/,
  );
  assert.equal(transport.calls.length, 1);
});

test("transport timeout leaves action unknown, retains reservation and cannot call MCP again", async () => {
  const { store, id } = await projectAtGeneration("bridge-timeout");
  const action = await quote(store, id, 700);
  await approvePayment(
    store,
    id,
    action.id,
    "Produtora",
    "Teste autorizado do caminho de timeout",
  );
  const transport = new MockMcpTransport({
    tools: [generateTool],
    errors: { [generateTool]: new Error("transport timeout; outcome unknown") },
  });

  await assert.rejects(
    dispatchPaidThroughMcp(store, id, action.id, transport),
    /outcome unknown/,
  );
  assert.equal(transport.calls.length, 1);
  const state = await store.load(id);
  assert.equal(
    state.costs.find((entry) => entry.id === action.id)?.status,
    "unknown",
  );
  assert.deepEqual(costTotals(state), {
    spent: 0,
    reserved: 700,
    available: 1_300,
  });

  await assert.rejects(
    dispatchPaidThroughMcp(store, id, action.id, transport),
    /dispatch nunca é repetido/,
  );
  assert.equal(transport.calls.length, 1);
});

test("a reconciled Higgsfield job can be imported only once", async () => {
  const { directory, store, id } =
    await projectAtGeneration("bridge-job-import");
  const action = await quote(store, id);
  await approvePayment(
    store,
    id,
    action.id,
    "Produtora",
    "Take aprovado para geração",
  );
  const transport = new MockMcpTransport({
    tools: [generateTool],
    responses: {
      [generateTool]: {
        structuredContent: { results: [{ id: "job_unique_1" }] },
      },
    },
  });
  await dispatchPaidThroughMcp(store, id, action.id, transport);
  await reconcile(
    store,
    id,
    action.id,
    450,
    "Cobrança conciliada pelo identificador do job",
  );

  const media = path.join(directory, "higgsfield-result.mp4");
  await createSynthetic(media, { duration: 0.5, width: 160, height: 90 });
  await addTake(store, id, "SHOT_001", media, {
    source: "higgsfield",
    jobId: "job_unique_1",
  });
  await assert.rejects(
    addTake(store, id, "SHOT_001", media, {
      source: "higgsfield",
      jobId: "job_unique_1",
    }),
    /já importado|duplicado/i,
  );
  assert.equal((await store.load(id)).shots[0]!.takes.length, 1);
});

test("Store refuses an active snapshot whose paid approval fingerprint was corrupted", async () => {
  const { store, id } = await projectAtGeneration("bridge-corrupt-approval");
  const action = await quote(store, id);
  await approvePayment(
    store,
    id,
    action.id,
    "Produtora",
    "Aprovação que será adulterada no snapshot",
  );
  const projectDirectory = await store.dir(id);
  const head = (
    await readFile(await safePath(projectDirectory, ".state/HEAD"), "utf8")
  ).trim();
  const revisionPath = await safePath(
    projectDirectory,
    `.state/revisions/${head}.json`,
  );
  const corrupted = JSON.parse(
    await readFile(revisionPath, "utf8"),
  ) as ProjectState;
  const ledgerEntry = corrupted.costs.find((entry) => entry.id === action.id)!;
  assert.ok(ledgerEntry.approval);
  ledgerEntry.approval.fingerprint = "0".repeat(64);
  await writeFile(revisionPath, `${JSON.stringify(corrupted, null, 2)}\n`);

  await assert.rejects(
    store.load(id),
    /Ação paga sem aprovação correspondente/,
  );
});
