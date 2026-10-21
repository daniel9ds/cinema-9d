import assert from "node:assert/strict";
import { after, test } from "node:test";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  buildCostReport,
  overviewReport,
  preflightReport,
} from "../src/core/operations-report.js";
import { hash, Store } from "../src/core/storage.js";
import type { MonetaryPaidAction, ProjectState } from "../src/core/schema.js";

const root = await mkdtemp(
  path.join(await realpath(tmpdir()), "cinema9d-operations-"),
);
after(async () => rm(root, { recursive: true, force: true }));

async function project(name: string) {
  const owner = new Store(path.join(root, name));
  const created = await owner.create({
    name,
    active_director: "claude",
    objective: "Testar relatórios operacionais somente leitura",
    duration: 6,
    formats: ["16:9"],
  });
  return { owner, reader: new Store(owner.root), id: created.id };
}

function monetary(overrides: Partial<MonetaryPaidAction>): MonetaryPaidAction {
  return {
    id: randomUUID(),
    shotId: "SHOT_001",
    kind: "generation",
    params: {},
    fingerprint: "a".repeat(64),
    amountMinor: 999,
    currency: "BRL",
    credits: 0,
    status: "settled",
    quotedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    ...overrides,
  };
}

test("cost report separates currencies and credits and uses only actual settled values", async () => {
  const { owner, id } = await project("cost-report-values");
  const state = await owner.load(id);
  state.config.costControl.maxBudgetMinor = 0;
  state.costs = [
    monetary({ amountMinor: 900, actualMinor: 250, currency: "BRL" }),
    monetary({ amountMinor: 700, actualMinor: 125, currency: "USD" }),
    monetary({ amountMinor: 500, currency: "BRL" }),
    {
      id: randomUUID(),
      shotId: "SHOT_001",
      kind: "generation",
      costBasis: "credits",
      operation: "performance_video",
      status: "settled",
      quotedCredits: 120,
    } as ProjectState["costs"][number],
  ];
  state.voicePreviewCosts = [
    {
      id: randomUUID(),
      kind: "voice_preview",
      provider: "higgsfield",
      transport: "web",
      personId: "PERSON_001",
      params: {} as ProjectState["voicePreviewCosts"] extends
        (infer T)[] | undefined
        ? T extends { params: infer P }
          ? P
          : never
        : never,
      inputArtifact: {} as never,
      quoteEvidence: {} as never,
      quotedMillicredits: 600,
      maxMillicredits: 600,
      fingerprint: "b".repeat(64),
      status: "settled",
      quotedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      actualMillicredits: 600,
    },
    {
      id: randomUUID(),
      kind: "voice_preview",
      provider: "higgsfield",
      transport: "web",
      personId: "PERSON_001",
      params: {} as never,
      inputArtifact: {} as never,
      quoteEvidence: {} as never,
      quotedMillicredits: 600,
      maxMillicredits: 600,
      fingerprint: "c".repeat(64),
      status: "settled",
      quotedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    },
  ];
  const report = buildCostReport(state);
  assert.deepEqual(
    report.monetary.byCurrency.map(({ currency, actualMinor }) => [
      currency,
      actualMinor,
    ]),
    [
      ["BRL", 250],
      ["USD", 125],
    ],
  );
  assert.equal(report.credits.actual, 0.6);
  assert.deepEqual(report.missingActual.map(({ ledger }) => ledger).sort(), [
    "production",
    "production",
    "voice_preview",
  ]);
  assert.equal(report.monetary.byCurrency[0]?.budgetMinor, 0);
});

test("authorization without an executed voice clone is not reported as spend", async () => {
  const { owner, id } = await project("authorization-is-not-spend");
  const state = await owner.load(id);
  state.scopedPreproductionAuthorization = {
    kind: "voice_clone",
    provider: "higgsfield",
    transport: "web",
    maxCredits: 40,
    maxAttempts: 1,
    by: "Pessoa",
    reason: "Autorizado",
    at: new Date().toISOString(),
  };
  const report = buildCostReport(state);
  assert.equal(report.credits.actual, 0);
  assert.equal(report.credits.authorized, 40);
  assert.equal(report.authorizationsWithoutExecution[0]?.ledger, "voice_clone");
});

test("preflight and overview preserve HEAD with another active director", async () => {
  const { reader, id } = await project("readonly-foreign-director");
  const headPath = path.join(reader.root, id, ".state/HEAD");
  const activeSession = (await reader.load(id)).director_session!.session;
  const before = await readFile(headPath, "utf8");
  const preflight = await preflightReport(reader, id);
  const overview = await overviewReport(reader, id);
  const afterRead = await readFile(headPath, "utf8");
  assert.equal(afterRead, before);
  assert.equal(preflight.dispatchAuthorized, false);
  assert.equal(overview.director.host, "claude");
  assert.equal(overview.director.sessionOpen, true);
  assert.equal(JSON.stringify(overview).includes(activeSession), false);
  await assert.rejects(
    preflightReport(reader, id, "SHOT_999"),
    /Shot não encontrado/,
  );
});

test("preflight lists voice preview dispatch, gate and artifact integrity blockers", async () => {
  const { owner, reader, id } = await project("preflight-all-blockers");
  const directory = await owner.dir(id);
  const relative = "briefing/preflight-evidence.md";
  const file = path.join(directory, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, "evidência íntegra");
  const createdAt = new Date().toISOString();
  const artifact = {
    path: relative,
    sha256: hash("evidência íntegra"),
    kind: "document" as const,
    createdAt,
    executor: "test",
    demo: true,
  };
  await owner.transaction(id, (state) => {
    state.stages.briefing = {
      status: "awaiting_approval",
      artifacts: [artifact],
    };
    state.scopedVoicePreviewAuthorization = {
      kind: "voice_preview",
      provider: "higgsfield",
      transport: "web",
      maxMillicredits: 600,
      maxAttempts: 1,
      by: "Financeiro",
      reason: "Preview autorizado",
      at: createdAt,
    };
    state.voicePreviewCosts = [
      {
        id: randomUUID(),
        kind: "voice_preview",
        provider: "higgsfield",
        transport: "web",
        personId: "PERSON_001",
        params: {
          script: ["Linha um.", "Linha dois.", "Linha três."],
          voiceName: "VOICE_TEST_V001",
          voiceType: "custom",
          model: "Seed Audio 1.0",
          count: 1,
          rate: "neutral",
          speed: 1,
          pitch: 0,
          volume: 100,
          format: "mp3",
          sampleRateHz: 24000,
          voiceDetails: "Direção de teste.",
          expressionIntensity: 5,
          mood: "neutral",
        },
        inputArtifact: artifact,
        quoteEvidence: artifact,
        quotedMillicredits: 600,
        maxMillicredits: 600,
        fingerprint: "d".repeat(64),
        status: "submitted",
        quotedAt: createdAt,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        approval: {
          by: "Financeiro",
          at: createdAt,
          reason: "Aprovado",
          fingerprint: "d".repeat(64),
        },
        claimedAt: createdAt,
        providerJobId: "job-preview-001",
      },
    ];
  });
  await writeFile(file, "evidência alterada");
  const before = await readFile(path.join(directory, ".state/HEAD"), "utf8");
  const report = await preflightReport(reader, id);
  const afterRead = await readFile(path.join(directory, ".state/HEAD"), "utf8");
  assert.equal(afterRead, before);
  assert.deepEqual(report.gates, ["briefing"]);
  assert.equal(report.pendingDispatches[0]?.ledger, "voice_preview");
  assert.match(report.blockers.join("\n"), /Artefato alterado/);
  assert.match(report.message, /aprovação financeira/);
  assert.ok(
    report.externalValidationRequired.some((item) =>
      item.includes("aprovação financeira"),
    ),
  );
});
