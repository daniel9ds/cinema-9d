import assert from "node:assert/strict";
import {
  copyFile,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import {
  approvePayment,
  claimDispatch,
  quoteAction,
  reconcile,
  recordSubmission,
  reserveDispatch,
  variationUsage,
} from "../src/core/costs.js";
import type { ProjectConfig, ProjectState, Stage } from "../src/core/schema.js";
import { costTotals, safePath, Store } from "../src/core/storage.js";
import {
  addTake,
  approve,
  completeDocument,
  currentStage,
  revise,
} from "../src/core/workflow.js";
import { createSynthetic } from "../src/media/ffmpeg.js";
import { Director } from "../src/orchestrator/director.js";
import { moneyToMinor, wizard } from "../src/wizard.js";

const testRoot = await mkdtemp(
  path.join(await realpath(tmpdir()), "cinema9d-core-"),
);
after(async () => await rm(testRoot, { recursive: true, force: true }));

function config(
  name: string,
  overrides: Partial<ProjectConfig> = {},
): ProjectConfig {
  const base: ProjectConfig = {
    name,
    client: "9D Studio",
    objective: "Validar o pipeline local",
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
    style: "cinematográfico",
    productionMode: "advertising",
    customRules: "",
    costControl: {
      currency: "BRL",
      maxBudgetMinor: 1_000,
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
  return {
    ...base,
    ...overrides,
    costControl: { ...base.costControl, ...overrides.costControl },
    approvals: { ...base.approvals, ...overrides.approvals },
    claude: { ...base.claude, ...overrides.claude },
  };
}

async function fixture(name: string, overrides: Partial<ProjectConfig> = {}) {
  const root = path.join(testRoot, name);
  const store = new Store(path.join(root, "projects"));
  const director = new Director(store);
  const id = await director.create(config(name, overrides));
  return { root, store, director, id };
}

async function writeDocument(
  root: string,
  name: string,
  content?: string,
): Promise<string> {
  const file = path.join(root, name);
  await writeFile(
    file,
    content ?? `# ${name}\n\nArtefato concreto para teste do pipeline.\n`,
  );
  return file;
}

async function progressToGeneration(
  name: string,
  overrides: Partial<ProjectConfig> = {},
): Promise<Awaited<ReturnType<typeof fixture>>> {
  const created = await fixture(name, overrides);
  const { root, store, director, id } = created;
  await completeDocument(
    store,
    id,
    "concept",
    await writeDocument(root, "concept.md"),
    "test-creative",
  );
  await completeDocument(
    store,
    id,
    "script",
    await writeDocument(root, "script.md"),
    "test-writer",
  );
  const shotlist = await writeDocument(
    root,
    "shotlist.json",
    JSON.stringify({
      shots: [
        {
          id: "SHOT_001",
          duration: 0.4,
          prompt: "Plano de produto com movimento controlado",
          features: ["cinematic_camera", "commercial"],
          description: "Produto em destaque",
          dialogue: "",
        },
      ],
    }),
  );
  await completeDocument(store, id, "shotlist", shotlist, "test-director");
  const documents: Stage[] = [
    "cinematography",
    "storyboard",
    "references",
    "characters",
    "voice",
  ];
  for (const stage of documents) {
    await completeDocument(
      store,
      id,
      stage,
      await writeDocument(root, `${stage}.md`),
      `test-${stage}`,
    );
  }
  const result = await director.resume(id);
  assert.equal(result.status, "takes_required");
  assert.equal(result.stage, "generation");
  return created;
}

function quoteInput(state: ProjectState, amountMinor = 600) {
  const shot = state.shots[0]!;
  assert.ok(shot.route);
  return {
    shotId: shot.id,
    params: {
      model: shot.route.model,
      prompt: shot.prompt,
      duration: 4,
      aspect_ratio: "16:9",
      count: 1,
    },
    amountMinor,
    credits: 10,
    currency: state.config.costControl.currency,
  };
}

test("Human Gate blocks stage skipping and resume stops for explicit approval", async () => {
  const { root, store, director, id } = await fixture("gate-protection", {
    approvals: { mode: "guided", gates: [] },
  });
  const state = await store.load(id);
  assert.equal(currentStage(state), "briefing");
  assert.equal(state.stages.briefing.status, "awaiting_approval");

  const resume = await director.resume(id);
  assert.deepEqual(
    { status: resume.status, stage: resume.stage },
    { status: "gate", stage: "briefing" },
  );
  await assert.rejects(
    completeDocument(
      store,
      id,
      "concept",
      await writeDocument(root, "early-concept.md"),
      "test",
    ),
    /Etapa atual: briefing/,
  );
  await assert.rejects(
    approve(store, id, "concept", "Humano", "Ainda não"),
    /Não há gate pendente/,
  );

  await approve(store, id, "briefing", "Direção", "Briefing conferido");
  assert.equal(currentStage(await store.load(id)), "concept");
});

test("approval is bound to the artifact hash and detects out-of-history mutation", async () => {
  const { root, store, id } = await fixture("approval-fingerprint", {
    approvals: { mode: "guided", gates: [] },
  });
  await approve(store, id, "briefing", "Direção", "Briefing aprovado");
  await completeDocument(
    store,
    id,
    "concept",
    await writeDocument(root, "concept-source.md"),
    "creative",
  );
  const state = await store.load(id);
  const conceptArtifact = state.stages.concept.artifacts[0]!;
  const projectDir = await store.dir(id);
  await writeFile(
    await safePath(projectDir, conceptArtifact.path),
    "# Conteúdo adulterado fora do histórico\n",
  );

  await assert.rejects(
    approve(store, id, "concept", "Direção", "Tentativa após mutação"),
    /Artefato alterado fora do histórico/,
  );
  const after = await store.load(id);
  assert.equal(after.stages.concept.status, "awaiting_approval");
  assert.equal(after.stages.concept.approval, undefined);
});

test("revision invalidates downstream route and selection while preserving versioned takes", async () => {
  const { root, store, id } = await progressToGeneration(
    "revision-preserves-takes",
  );
  const source = path.join(root, "approved-take.mp4");
  await createSynthetic(source, { duration: 0.5, width: 160, height: 90 });
  const takeFile = await addTake(store, id, "SHOT_001", source, {
    select: true,
    reason: "Continuidade e timing aprovados",
    source: "synthetic",
  });
  const before = await store.load(id);
  assert.equal(before.shots[0]!.selected, takeFile);
  assert.ok(before.shots[0]!.route);

  await revise(store, id, "script", "Mudança narrativa solicitada");
  const after = await store.load(id);
  assert.equal(after.stages.script.status, "pending");
  assert.equal(after.stages.master.status, "pending");
  assert.equal(after.shots[0]!.selected, undefined);
  assert.equal(after.shots[0]!.route, undefined);
  assert.equal(after.shots[0]!.takes.length, 1);
  assert.equal(after.shots[0]!.takes[0]!.file, takeFile);
  assert.equal(after.shots[0]!.selectionHistory.length, 1);
  await readFile(
    await safePath(await store.dir(id), `shots/SHOT_001/${takeFile}`),
  );
});

test("project transaction lock rejects concurrent writers and is released afterwards", async () => {
  const { store, id } = await fixture("concurrent-lock");
  let enteredResolve!: () => void;
  let releaseResolve!: () => void;
  const entered = new Promise<void>((resolve) => {
    enteredResolve = resolve;
  });
  const release = new Promise<void>((resolve) => {
    releaseResolve = resolve;
  });
  const first = store.transaction(id, async () => {
    enteredResolve();
    await release;
  });
  await entered;
  try {
    await assert.rejects(
      store.transaction(id, () => undefined),
      /Projeto em uso ou lock/,
    );
  } finally {
    releaseResolve();
    await first;
  }
  await store.transaction(id, (state) => {
    state.events.push({
      at: new Date().toISOString(),
      type: "lock_test",
      detail: "lock liberado",
    });
  });
  assert.equal((await store.load(id)).events.at(-1)?.type, "lock_test");
});

test("resume follows HEAD, ignores an orphan snapshot and advances past its revision number", async () => {
  const { store, id } = await fixture("orphan-snapshot");
  const directory = await store.dir(id);
  const before = await store.load(id);
  const orphan: ProjectState = structuredClone(before);
  orphan.revision = 99;
  orphan.events.push({
    at: new Date().toISOString(),
    type: "orphan_marker",
    detail: "must stay orphaned",
  });
  await writeFile(
    await safePath(directory, ".state/revisions/00000099.json"),
    `${JSON.stringify(orphan, null, 2)}\n`,
    { flag: "wx" },
  );

  const restarted = new Director(new Store(store.root, store.getIdentity(id)));
  const result = await restarted.resume(id);
  assert.equal(result.status, "task");
  assert.equal(result.stage, "concept");
  const head = (
    await readFile(await safePath(directory, ".state/HEAD"), "utf8")
  ).trim();
  assert.equal(head, "00000100");
  const resumed = await store.load(id);
  assert.equal(resumed.revision, 100);
  assert.equal(
    resumed.events.some((entry) => entry.type === "orphan_marker"),
    false,
  );
});

test("paid actions enforce expiry, budget reservation, one-use dispatch and unknown reconciliation", async () => {
  const { store, id } = await progressToGeneration("paid-ledger");
  const initial = await store.load(id);
  const expired = await quoteAction(store, id, quoteInput(initial, 100));
  await store.transaction(id, (state) => {
    state.costs.find((action) => action.id === expired.id)!.expiresAt =
      new Date(Date.now() - 1_000).toISOString();
  });
  await assert.rejects(
    approvePayment(store, id, expired.id, "Produtor", "Aprovação tardia"),
    /expirada/,
  );

  const first = await quoteAction(
    store,
    id,
    quoteInput(await store.load(id), 600),
  );
  const second = await quoteAction(
    store,
    id,
    quoteInput(await store.load(id), 600),
  );
  const pendingCheck = await quoteAction(
    store,
    id,
    quoteInput(await store.load(id), 100),
  );
  await approvePayment(
    store,
    id,
    first.id,
    "Produtor",
    "Primeira variação aprovada",
  );
  await approvePayment(
    store,
    id,
    second.id,
    "Produtor",
    "Segunda variação aprovada",
  );
  await approvePayment(
    store,
    id,
    pendingCheck.id,
    "Produtor",
    "Verificação de pendência aprovada",
  );
  const packet = await reserveDispatch(store, id, first.id);
  assert.equal(packet.actionId, first.id);
  assert.equal(packet.tool, "higgsfield_generate_video");
  await assert.rejects(
    reserveDispatch(store, id, first.id),
    /dispatch nunca é repetido/,
  );
  await assert.rejects(
    reserveDispatch(store, id, second.id),
    /Orçamento insuficiente/,
  );

  await claimDispatch(store, id, first.id);
  assert.equal(
    (await store.load(id)).costs.find((action) => action.id === first.id)
      ?.status,
    "unknown",
  );
  await assert.rejects(claimDispatch(store, id, first.id), /já reivindicado/);
  await assert.rejects(
    reserveDispatch(store, id, pendingCheck.id),
    /Reconcilie o job anterior/,
  );

  await reconcile(
    store,
    id,
    first.id,
    300,
    "Comprovante do provider: cobrança final zero vírgula três",
    "job-first",
  );
  await reserveDispatch(store, id, second.id);
  await claimDispatch(store, id, second.id);
  await recordSubmission(store, id, second.id, "job-second");
  const totals = costTotals(await store.load(id));
  assert.deepEqual(totals, { spent: 300, reserved: 600, available: 100 });
});

test("variation usage is a union of paid jobs and takes, without double-counting imported Higgsfield result", async () => {
  const { root, store, id } = await progressToGeneration("variation-union", {
    costControl: { ...config("unused").costControl, maxVariationsPerShot: 2 },
  });
  const action = await quoteAction(
    store,
    id,
    quoteInput(await store.load(id), 200),
  );
  await approvePayment(
    store,
    id,
    action.id,
    "Produtor",
    "Uma geração aprovada",
  );
  await reserveDispatch(store, id, action.id);
  await claimDispatch(store, id, action.id);
  await recordSubmission(store, id, action.id, "job-union-1");
  await reconcile(store, id, action.id, 180, "Cobrança confirmada no provider");

  const media = path.join(root, "provider-result.mp4");
  await createSynthetic(media, { duration: 0.5, width: 160, height: 90 });
  await addTake(store, id, "SHOT_001", media, {
    source: "higgsfield",
    jobId: "job-union-1",
  });
  assert.equal(variationUsage(await store.load(id), "SHOT_001"), 1);

  const independent = path.join(root, "independent-take.mp4");
  await copyFile(media, independent);
  await addTake(store, id, "SHOT_001", independent, { source: "import" });
  assert.equal(variationUsage(await store.load(id), "SHOT_001"), 2);
  const blocked = path.join(root, "blocked-take.mp4");
  await copyFile(media, blocked);
  await assert.rejects(
    addTake(store, id, "SHOT_001", blocked, { source: "import" }),
    /Limite de variações/,
  );
});

test("wizard maps objective inputs, decimal budget and deduplicated lists into validated config", async () => {
  const responses = [
    "automatic",
    "codex",
    "Campanha Wizard",
    "Cliente Exemplo",
    "Lançar produto",
    "Produto X",
    "Adultos 25-44",
    "30",
    "16:9, 9:16, 16:9",
    "Instagram, YouTube, Instagram",
    "pt-BR",
    "s",
    "n",
    "Atriz principal",
    "packshots aprovados",
    "filme de referência",
    "manual da marca",
    "campanha solar",
    "trilha leve",
    "realismo publicitário",
    "advertising",
    "12,34",
    "brl",
    "s",
    "3",
    "n",
    "s",
    "n",
    "n",
    "selective",
    "claude",
    "script, rough_cut",
    "MP4 H.264, EDL",
  ];
  const questions: string[] = [];
  const result = await wizard(async (question) => {
    questions.push(question);
    const response = responses.shift();
    if (response === undefined)
      throw new Error(`Resposta ausente para: ${question}`);
    return response;
  });
  assert.equal(responses.length, 0);
  assert.equal(result.approvals.mode, "automatic");
  assert.deepEqual(result.formats, ["16:9", "9:16"]);
  assert.deepEqual(result.platforms, ["Instagram", "YouTube"]);
  assert.equal(result.costControl.maxBudgetMinor, 1_234);
  assert.equal(result.costControl.currency, "BRL");
  assert.equal(result.costControl.allowPaid, true);
  assert.equal(result.costControl.maxVariationsPerShot, 3);
  assert.equal(result.costControl.upscale, true);
  assert.equal(result.active_director, "codex");
  assert.deepEqual(result.reviewer, {
    host: "claude",
    mode: "selective",
    stages: ["script", "rough_cut"],
  });
  assert.deepEqual(result.deliverables, ["MP4 H.264", "EDL"]);
  assert.match(questions[0]!, /Como deseja trabalhar/);
  assert.equal(moneyToMinor("0,09"), 9);
  assert.throws(() => moneyToMinor("1.234"), /até duas casas/);
});
