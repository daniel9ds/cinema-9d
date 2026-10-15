import assert from "node:assert/strict";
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
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import { quoteAction } from "../src/core/costs.js";
import {
  approvePreproductionPayment,
  authorizeVoiceClone,
  cancelVoiceCloneQuote,
  claimVoiceClone,
  preproductionCreditTotals,
  quoteVoiceClone,
  reconcileVoiceClone,
  recordVoiceCloneSubmission,
  reserveVoiceClone,
} from "../src/core/preproduction-costs.js";
import { registerPerson } from "../src/core/preparation.js";
import { Store, safePath, statusText } from "../src/core/storage.js";
import { approve, completeDocument, revise } from "../src/core/workflow.js";
import { Director } from "../src/orchestrator/director.js";

const testRoot = await mkdtemp(
  path.join(await realpath(tmpdir()), "cinema9d-preproduction-costs-"),
);
after(async () => await rm(testRoot, { recursive: true, force: true }));

const continuity = {
  face: "rosto da pessoa registrada",
  hair: "cabelo da pessoa registrada",
  beard: "sem alteração",
  skin_tone: "tom preservado",
  apparent_age: "adulto",
  proportions: "proporções preservadas",
  wardrobe: "não aplicável à voz",
  accessories: "não aplicável à voz",
  makeup: "não aplicável à voz",
  voice: "voz natural da pessoa registrada",
  associated_setting: "estúdio",
  between_shots: "continuidade preservada",
};

async function localFile(
  directory: string,
  relative: string,
  content: string | Buffer,
): Promise<string> {
  const file = await safePath(directory, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  return relative;
}

async function sourceFile(root: string, name: string, content: string) {
  const file = path.join(root, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  return file;
}

async function atScript(name: string) {
  const root = path.join(testRoot, name);
  const store = new Store(path.join(root, "projects"));
  const director = new Director(store);
  const id = await director.create({
    name,
    objective: "Validar ledger isolado de voice_clone",
    duration: 10,
    formats: ["16:9"],
    approvals: { mode: "semi", gates: [] },
    costControl: {
      currency: "BRL",
      maxBudgetMinor: 0,
      allowPaid: false,
      maxVariationsPerShot: 1,
      autoRegenerate: false,
      upscale: false,
      premiumQc: false,
      relight: false,
    },
  });
  await completeDocument(
    store,
    id,
    "concept",
    await sourceFile(root, "concept.md", "# Conceito\n\nVoz autorizada."),
    "test-creative",
  );
  await assert.rejects(
    authorizeVoiceClone(store, id, "Produtor", "Ainda sem gate"),
    /Etapa atual: concept/,
  );
  await approve(store, id, "concept", "Produtor", "Conceito aprovado");
  const directory = await store.dir(id);
  const identityPath = await localFile(
    directory,
    "people/PERSON_001/reference_photos/identity_v001.png",
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
  );
  const voicePath = await localFile(
    directory,
    "people/PERSON_001/voice/reference_v001.mp3",
    Buffer.from("fixture de voz local; nenhuma clonagem executada"),
  );
  const consentPath = await localFile(
    directory,
    "voice/clone_authorization_v001.json",
    JSON.stringify({ consent: true, maxCredits: 40, count: 1 }),
  );
  const quotePath = await localFile(
    directory,
    "voice/clone_quote_observed_v001.json",
    JSON.stringify({ provider: "higgsfield", transport: "web", credits: 40 }),
  );
  const reconciliationPath = await localFile(
    directory,
    "voice/clone_reconciliation_v001.json",
    JSON.stringify({ actualCredits: 40, observed: true }),
  );
  await registerPerson(
    store,
    id,
    {
      id: "PERSON_001",
      display_name: "Pessoa autorizada",
      real_person: true,
      identity_references: [identityPath],
      voice_references: [voicePath],
      wardrobe_references: [],
      performance_references: [],
      created_at: "2026-10-11T12:00:00.000Z",
      notes: "Fixture local de consentimento.",
      continuity,
    },
    "test-continuity",
  );
  await authorizeVoiceClone(
    store,
    id,
    "Responsável humano",
    "Uma clonagem no Higgsfield web, limite total de 40 créditos",
  );
  return {
    root,
    store,
    director,
    id,
    directory,
    voicePath,
    consentPath,
    quotePath,
    reconciliationPath,
  };
}

async function quoteFixture(
  fixture: Awaited<ReturnType<typeof atScript>>,
  credits = 40,
) {
  return quoteVoiceClone(fixture.store, fixture.id, {
    personId: "PERSON_001",
    name: "Voz autorizada",
    inputPaths: [fixture.voicePath],
    consentPath: fixture.consentPath,
    quoteEvidencePath: fixture.quotePath,
    credits,
  });
}

async function writeReceipt(
  fixture: Awaited<ReturnType<typeof atScript>>,
  actionId: string,
  outcome: "completed" | "failed" | "not_submitted",
  actualCredits: number,
  providerVoiceId?: string,
) {
  await writeFile(
    await safePath(fixture.directory, fixture.reconciliationPath),
    JSON.stringify({
      actionId,
      provider: "higgsfield",
      kind: "voice_clone",
      outcome,
      actualCredits,
      ...(providerVoiceId ? { providerVoiceId } : {}),
      note: "Conciliação observada pelo operador",
      evidence: "Registro local vinculado ao resultado exibido pelo provider",
    }),
  );
}

test("voice_clone uses a separate credit authorization while video allowPaid remains false", async () => {
  const fixture = await atScript("separate-credit-ledger");
  await assert.rejects(
    quoteVoiceClone(fixture.store, fixture.id, {
      personId: "PERSON_001",
      name: "Outra voz",
      inputPaths: [fixture.voicePath],
      consentPath: fixture.consentPath,
      quoteEvidencePath: "voice/evidencia-ausente.json",
      credits: 40,
    }),
    /Evidência local indisponível/,
  );
  const action = await quoteFixture(fixture);
  const state = await fixture.store.load(fixture.id);
  assert.equal(state.config.costControl.allowPaid, false);
  assert.equal(state.config.costControl.maxBudgetMinor, 0);
  assert.equal(action.provider, "higgsfield");
  assert.equal(action.transport, "web");
  assert.deepEqual(action.params, { name: "Voz autorizada", count: 1 });
  assert.deepEqual(preproductionCreditTotals(state), {
    unit: "credits",
    authorized: 40,
    settled: 0,
    reserved: 0,
    available: 40,
    attemptsConsumed: 0,
  });
  assert.match(
    statusText(state),
    /Pré-produção \(créditos, sem conversão monetária\)/,
  );
});

test("the scoped voice authorization does not weaken video generation restrictions", async () => {
  const fixture = await atScript("video-remains-disabled");
  await completeDocument(
    fixture.store,
    fixture.id,
    "script",
    await sourceFile(fixture.root, "script.md", "# Roteiro\n\nPlano sem fala."),
    "test-writer",
  );
  await completeDocument(
    fixture.store,
    fixture.id,
    "shotlist",
    await sourceFile(
      fixture.root,
      "shotlist.json",
      JSON.stringify({
        shots: [
          {
            id: "SHOT_001",
            duration: 10,
            prompt: "Plano cinematográfico sem fala",
            features: ["cinematic_camera"],
          },
        ],
      }),
    ),
    "test-director",
  );
  for (const stage of [
    "cinematography",
    "storyboard",
    "references",
    "characters",
    "voice",
  ] as const) {
    await completeDocument(
      fixture.store,
      fixture.id,
      stage,
      await sourceFile(
        fixture.root,
        `${stage}.md`,
        `# ${stage}\n\nEvidência local.`,
      ),
      `test-${stage}`,
    );
    if (stage === "storyboard")
      await approve(
        fixture.store,
        fixture.id,
        "storyboard",
        "Produtor",
        "Storyboard aprovado",
      );
  }
  assert.equal(
    (await fixture.director.resume(fixture.id)).status,
    "takes_required",
  );
  const state = await fixture.store.load(fixture.id);
  const shot = state.shots[0]!;
  await assert.rejects(
    quoteAction(fixture.store, fixture.id, {
      shotId: shot.id,
      params: {
        model: shot.route!.model,
        prompt: shot.prompt,
        duration: 10,
        aspect_ratio: "16:9",
        count: 1,
      },
      amountMinor: 100,
      credits: 1,
      currency: "BRL",
    }),
    /Projeto não permite ações pagas/,
  );
});

test("approval rechecks expiry, director identity, and every hashed local input", async () => {
  const fixture = await atScript("approval-guards");
  const action = await quoteFixture(fixture);
  const voiceFile = await safePath(fixture.directory, fixture.voicePath);
  const original = await readFile(voiceFile);
  await writeFile(voiceFile, "entrada alterada");
  await assert.rejects(
    approvePreproductionPayment(
      fixture.store,
      fixture.id,
      action.id,
      "Produtor",
      "Aprovação específica",
    ),
    /alterada/,
  );
  await writeFile(voiceFile, original);

  const identity = fixture.store.getIdentity(fixture.id)!;
  const wrongDirector = new Store(fixture.store.root, {
    director: "claude",
    session: identity.session,
  });
  await assert.rejects(
    approvePreproductionPayment(
      wrongDirector,
      fixture.id,
      action.id,
      "Produtor",
      "Tentativa pelo host incorreto",
    ),
    /não é o Diretor ativo/,
  );

  await fixture.store.transaction(fixture.id, (state) => {
    const current = state.preproductionCosts!.find(
      (entry) => entry.id === action.id,
    )!;
    current.expiresAt = new Date(
      new Date(current.quotedAt).getTime() + 1,
    ).toISOString();
  });
  await assert.rejects(
    approvePreproductionPayment(
      fixture.store,
      fixture.id,
      action.id,
      "Produtor",
      "Aprovação depois da validade",
    ),
    /expirada/,
  );
});

test("claim is atomic, persists unknown before the browser action, and blocks all advancement", async () => {
  const fixture = await atScript("atomic-single-claim");
  const action = await quoteFixture(fixture);
  await approvePreproductionPayment(
    fixture.store,
    fixture.id,
    action.id,
    "Produtor",
    "Uma tentativa e até 40 créditos",
  );
  const packet = await reserveVoiceClone(fixture.store, fixture.id, action.id);
  assert.equal(packet.approvedCredits, 40);
  assert.equal(packet.transport, "web");

  const quoteFile = await safePath(fixture.directory, fixture.quotePath);
  const originalQuote = await readFile(quoteFile);
  await writeFile(quoteFile, "cotação alterada");
  await assert.rejects(
    claimVoiceClone(fixture.store, fixture.id, action.id),
    /alterada/,
  );
  assert.equal(
    (await fixture.store.load(fixture.id)).preproductionCosts![0]!.status,
    "reserved",
  );
  await writeFile(quoteFile, originalQuote);

  const claims = await Promise.allSettled([
    claimVoiceClone(fixture.store, fixture.id, action.id),
    claimVoiceClone(fixture.store, fixture.id, action.id),
  ]);
  assert.equal(
    claims.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal(
    claims.filter((result) => result.status === "rejected").length,
    1,
  );
  const claimed = await fixture.store.load(fixture.id);
  assert.equal(claimed.preproductionCosts![0]!.status, "unknown");
  assert.ok(claimed.preproductionCosts![0]!.claimedAt);
  assert.equal(preproductionCreditTotals(claimed).attemptsConsumed, 1);
  await assert.rejects(
    cancelVoiceCloneQuote(fixture.store, fixture.id, action.id),
    /exige conciliação/,
  );
  assert.equal(
    (await fixture.director.resume(fixture.id)).status,
    "payment_pending",
  );
  await assert.rejects(
    completeDocument(
      fixture.store,
      fixture.id,
      "script",
      await sourceFile(
        fixture.root,
        "blocked-script.md",
        "# Roteiro\n\nNão pode avançar com unknown.",
      ),
      "test-writer",
    ),
    /pré-produção/,
  );
  await assert.rejects(
    revise(fixture.store, fixture.id, "concept", "Mudança criativa"),
    /ações pagas pendentes/,
  );
  await assert.rejects(fixture.store.releaseDirector(fixture.id), /ação paga/);
});

test("submission and reconciliation enforce the approved ceiling and never restore the consumed attempt", async () => {
  const fixture = await atScript("reconcile-and-no-retry");
  const action = await quoteFixture(fixture);
  await approvePreproductionPayment(
    fixture.store,
    fixture.id,
    action.id,
    "Produtor",
    "Uma clonagem aprovada",
  );
  await reserveVoiceClone(fixture.store, fixture.id, action.id);
  await claimVoiceClone(fixture.store, fixture.id, action.id);
  await recordVoiceCloneSubmission(
    fixture.store,
    fixture.id,
    action.id,
    "voice_demo_001",
  );
  await assert.rejects(
    reconcileVoiceClone(
      fixture.store,
      fixture.id,
      action.id,
      41,
      fixture.reconciliationPath,
    ),
    /excedem o teto aprovado/,
  );
  assert.equal(
    (await fixture.store.load(fixture.id)).preproductionCosts![0]!.status,
    "submitted",
  );
  await writeFile(
    await safePath(fixture.directory, fixture.reconciliationPath),
    "não é JSON",
  );
  await assert.rejects(
    reconcileVoiceClone(
      fixture.store,
      fixture.id,
      action.id,
      40,
      fixture.reconciliationPath,
    ),
    /Recibo JSON.*inválido/,
  );
  assert.equal(
    (await fixture.store.load(fixture.id)).preproductionCosts![0]!.status,
    "submitted",
  );
  await writeReceipt(fixture, randomUUID(), "completed", 40, "voice_demo_001");
  await assert.rejects(
    reconcileVoiceClone(
      fixture.store,
      fixture.id,
      action.id,
      40,
      fixture.reconciliationPath,
    ),
    /Recibo de conciliação diverge/,
  );
  assert.equal(
    (await fixture.store.load(fixture.id)).preproductionCosts![0]!.status,
    "submitted",
  );
  await writeReceipt(fixture, action.id, "completed", 40, "voice_demo_001");
  await reconcileVoiceClone(
    fixture.store,
    fixture.id,
    action.id,
    40,
    fixture.reconciliationPath,
  );
  const settled = await fixture.store.load(fixture.id);
  assert.deepEqual(preproductionCreditTotals(settled), {
    unit: "credits",
    authorized: 40,
    settled: 40,
    reserved: 0,
    available: 0,
    attemptsConsumed: 1,
  });
  assert.equal(
    settled.preproductionCosts![0]!.providerVoiceId,
    "voice_demo_001",
  );
  await assert.rejects(quoteFixture(fixture), /tentativa consumida/);
  await assert.rejects(
    authorizeVoiceClone(
      fixture.store,
      fixture.id,
      "Outro responsável",
      "Tentativa indevida de resetar autorização",
    ),
    /tentativa única.*consumida/,
  );
});

test("a reserved action may settle at zero before claim without consuming the sole attempt", async () => {
  const fixture = await atScript("preclaim-zero");
  const action = await quoteFixture(fixture, 20);
  await approvePreproductionPayment(
    fixture.store,
    fixture.id,
    action.id,
    "Produtor",
    "Reserva sem clique",
  );
  await reserveVoiceClone(fixture.store, fixture.id, action.id);
  await writeReceipt(fixture, action.id, "not_submitted", 0);
  await reconcileVoiceClone(
    fixture.store,
    fixture.id,
    action.id,
    0,
    fixture.reconciliationPath,
  );
  const state = await fixture.store.load(fixture.id);
  assert.equal(preproductionCreditTotals(state).attemptsConsumed, 0);
  const replacement = await quoteFixture(fixture, 40);
  assert.equal(replacement.status, "quoted");
});

test("zero credits after claim still consumes the only authorized attempt", async () => {
  const fixture = await atScript("postclaim-zero-consumes-attempt");
  const action = await quoteFixture(fixture, 20);
  await approvePreproductionPayment(
    fixture.store,
    fixture.id,
    action.id,
    "Produtor",
    "Tentativa única",
  );
  await reserveVoiceClone(fixture.store, fixture.id, action.id);
  await claimVoiceClone(fixture.store, fixture.id, action.id);
  await writeReceipt(fixture, action.id, "not_submitted", 0);
  await reconcileVoiceClone(
    fixture.store,
    fixture.id,
    action.id,
    0,
    fixture.reconciliationPath,
  );
  assert.equal(
    preproductionCreditTotals(await fixture.store.load(fixture.id))
      .attemptsConsumed,
    1,
  );
  await assert.rejects(quoteFixture(fixture), /tentativa consumida/);
});

test("state validation fails closed for fabricated approval and attempt counts", async () => {
  const fixture = await atScript("validation-fails-closed");
  const action = await quoteFixture(fixture);
  await assert.rejects(
    fixture.store.transaction(fixture.id, (state) => {
      const current = state.preproductionCosts!.find(
        (entry) => entry.id === action.id,
      )!;
      current.status = "approved";
    }),
    /aprovação correspondente/,
  );
  await assert.rejects(
    fixture.store.transaction(fixture.id, (state) => {
      state.preproductionCosts!.push({
        ...structuredClone(state.preproductionCosts![0]!),
        id: randomUUID(),
        status: "unknown",
        claimedAt: new Date().toISOString(),
        approval: {
          by: "Fixture",
          at: new Date().toISOString(),
          reason: "Inconsistência deliberada",
          fingerprint: state.preproductionCosts![0]!.fingerprint,
        },
      });
    }),
    /duplicadas|tentativas.*excedido/,
  );
});
