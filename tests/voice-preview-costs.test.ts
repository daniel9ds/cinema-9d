import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Director } from "../src/orchestrator/director.js";
import { Store, safePath } from "../src/core/storage.js";
import { approve, completeDocument, revise } from "../src/core/workflow.js";
import { registerPerson } from "../src/core/preparation.js";
import {
  approveVoicePreview,
  authorizeVoicePreview,
  claimVoicePreview,
  quoteVoicePreview,
  reconcileVoicePreview,
  recordVoicePreviewSubmission,
  reserveVoicePreview,
  voicePreviewTotals,
} from "../src/core/voice-preview-costs.js";

const root = await mkdtemp(
  path.join(await realpath(tmpdir()), "cinema9d-preview-"),
);
after(() => rm(root, { recursive: true, force: true }));
async function put(dir: string, rel: string, value: string | Buffer) {
  const file = await safePath(dir, rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, value);
  return rel;
}
async function fixture(name: string) {
  const store = new Store(path.join(root, name));
  const director = new Director(store);
  const id = await director.create({
    name,
    objective: "preview",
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
  const source = path.join(root, `${name}.md`);
  await writeFile(source, "# conceito");
  await completeDocument(store, id, "concept", source, "test");
  await approve(store, id, "concept", "Humano", "Aprovado");
  const dir = await store.dir(id);
  const photo = await put(
    dir,
    "people/PERSON_001/reference_photos/id.png",
    "png",
  );
  await registerPerson(
    store,
    id,
    {
      id: "PERSON_001",
      display_name: "Pessoa Fictícia",
      real_person: true,
      identity_references: [photo],
      voice_references: [],
      wardrobe_references: [],
      performance_references: [],
      created_at: "2026-10-11T12:00:00.000Z",
      continuity: {
        face: "x",
        hair: "x",
        beard: "x",
        skin_tone: "x",
        apparent_age: "adulto",
        proportions: "x",
        wardrobe: "x",
        accessories: "x",
        makeup: "x",
        voice: "x",
        associated_setting: "x",
        between_shots: "x",
      },
    },
    "test",
  );
  const params = {
    script: ["Linha um.", "Linha dois.", "Linha três."],
    voiceName: "VOICE_DEMO_FICTICIA_V001",
    voiceType: "custom",
    model: "Seed Audio 1.0",
    count: 1,
    rate: "neutral",
    speed: 1,
    pitch: 0,
    volume: 100,
    format: "mp3",
    sampleRateHz: 24000,
    voiceDetails: "Direção de voz aprovada para este preview.",
    expressionIntensity: 5,
    mood: "neutral",
  };
  const input = await put(
    dir,
    "voice/preview-input.json",
    JSON.stringify(params),
  );
  const quote = await put(
    dir,
    "voice/preview-quote.json",
    JSON.stringify({ cost: 0.6 }),
  );
  return { store, director, id, dir, input, quote };
}
async function quoted(name: string, amount = 600) {
  const f = await fixture(name);
  await authorizeVoicePreview(f.store, f.id, "Humano", "Um preview, teto 0,6");
  const action = await quoteVoicePreview(
    f.store,
    f.id,
    "PERSON_001",
    f.input,
    f.quote,
    amount,
  );
  return { ...f, action };
}

test("preview rejeita cotação sem autorização e custo acima de 600", async () => {
  const f = await fixture("preview-guards");
  await assert.rejects(
    quoteVoicePreview(f.store, f.id, "PERSON_001", f.input, f.quote, 600),
    /Autorização scoped/,
  );
  await authorizeVoicePreview(f.store, f.id, "Humano", "Aprovado");
  await assert.rejects(
    quoteVoicePreview(f.store, f.id, "PERSON_001", f.input, f.quote, 601),
    /1 a 600/,
  );
});
test("preview detecta mutação e exige aprovação antes de reservar", async () => {
  const f = await quoted("preview-mutation");
  await assert.rejects(
    reserveVoicePreview(f.store, f.id, f.action.id),
    /Aprovação/,
  );
  await writeFile(await safePath(f.dir, f.input), "{}");
  await assert.rejects(
    approveVoicePreview(f.store, f.id, f.action.id, "Humano", "ok"),
    /alterada/,
  );
});
test("claim é único e bloqueia close revise resume", async () => {
  const f = await quoted("preview-pending");
  await approveVoicePreview(f.store, f.id, f.action.id, "Humano", "ok");
  await reserveVoicePreview(f.store, f.id, f.action.id);
  await claimVoicePreview(f.store, f.id, f.action.id);
  await assert.rejects(
    claimVoicePreview(f.store, f.id, f.action.id),
    /indisponível/,
  );
  await assert.rejects(f.store.releaseDirector(f.id), /ação paga/);
  await assert.rejects(
    revise(f.store, f.id, "concept", "mudar"),
    /ações pagas pendentes/,
  );
  assert.equal((await f.director.resume(f.id)).status, "payment_pending");
});
test("zero após claim consome a tentativa e aceita conclusão sem job id", async () => {
  const f = await quoted("preview-zero");
  await approveVoicePreview(f.store, f.id, f.action.id, "Humano", "ok");
  await reserveVoicePreview(f.store, f.id, f.action.id);
  await claimVoicePreview(f.store, f.id, f.action.id);
  const evidence = await put(
    f.dir,
    "voice/reconcile.json",
    JSON.stringify({
      actionId: f.action.id,
      provider: "higgsfield",
      kind: "voice_preview",
      outcome: "completed",
      actualMillicredits: 0,
      note: "observado",
      evidence: "DOM e download",
    }),
  );
  const output = await put(f.dir, "voice/preview.mp3", "audio");
  await reconcileVoicePreview(f.store, f.id, f.action.id, 0, evidence, output);
  const state = await f.store.load(f.id);
  assert.equal(voicePreviewTotals(state).attemptsConsumed, 1);
  assert.equal(state.voicePreviewCosts?.[0]?.providerJobId, undefined);
  await assert.rejects(
    authorizeVoicePreview(f.store, f.id, "Humano", "de novo"),
    /já foi consumida/,
  );
});

test("reserva e claim recusam cotação expirada", async () => {
  const f = await quoted("preview-expiry-reserve");
  await approveVoicePreview(f.store, f.id, f.action.id, "Humano", "ok");
  await f.store.transaction(f.id, (state) => {
    state.voicePreviewCosts![0]!.quotedAt = "2026-10-10T10:00:00.000Z";
    state.voicePreviewCosts![0]!.expiresAt = "2026-10-10T10:30:00.000Z";
  });
  await assert.rejects(
    reserveVoicePreview(f.store, f.id, f.action.id),
    /válida/,
  );

  const g = await quoted("preview-expiry-claim");
  await approveVoicePreview(g.store, g.id, g.action.id, "Humano", "ok");
  await reserveVoicePreview(g.store, g.id, g.action.id);
  await g.store.transaction(g.id, (state) => {
    state.voicePreviewCosts![0]!.quotedAt = "2026-10-10T10:00:00.000Z";
    state.voicePreviewCosts![0]!.expiresAt = "2026-10-10T10:30:00.000Z";
  });
  await assert.rejects(
    claimVoicePreview(g.store, g.id, g.action.id),
    /expirou/,
  );
});

test("conciliação respeita cotação e not_submitted não exige output", async () => {
  const f = await quoted("preview-quoted-cap", 100);
  await approveVoicePreview(f.store, f.id, f.action.id, "Humano", "ok");
  await reserveVoicePreview(f.store, f.id, f.action.id);
  await claimVoicePreview(f.store, f.id, f.action.id);
  const tooMuch = await put(
    f.dir,
    "voice/too-much.json",
    JSON.stringify({
      actionId: f.action.id,
      provider: "higgsfield",
      kind: "voice_preview",
      outcome: "failed",
      actualMillicredits: 600,
      note: "observado",
      evidence: "tela",
    }),
  );
  await assert.rejects(
    reconcileVoicePreview(f.store, f.id, f.action.id, 600, tooMuch),
    /teto aprovado/,
  );

  const g = await quoted("preview-not-submitted");
  await approveVoicePreview(g.store, g.id, g.action.id, "Humano", "ok");
  await reserveVoicePreview(g.store, g.id, g.action.id);
  await claimVoicePreview(g.store, g.id, g.action.id);
  const notSubmitted = await put(
    g.dir,
    "voice/not-submitted.json",
    JSON.stringify({
      actionId: g.action.id,
      provider: "higgsfield",
      kind: "voice_preview",
      outcome: "not_submitted",
      actualMillicredits: 0,
      note: "observado",
      evidence: "nenhum envio",
    }),
  );
  await reconcileVoicePreview(g.store, g.id, g.action.id, 0, notSubmitted);
  assert.equal(
    (await g.store.load(g.id)).voicePreviewCosts![0]!.outputArtifact,
    undefined,
  );

  const h = await quoted("preview-submitted-not-submitted");
  await approveVoicePreview(h.store, h.id, h.action.id, "Humano", "ok");
  await reserveVoicePreview(h.store, h.id, h.action.id);
  await claimVoicePreview(h.store, h.id, h.action.id);
  await recordVoicePreviewSubmission(h.store, h.id, h.action.id, "job-1");
  const invalid = await put(
    h.dir,
    "voice/not-submitted.json",
    JSON.stringify({
      actionId: h.action.id,
      provider: "higgsfield",
      kind: "voice_preview",
      outcome: "not_submitted",
      actualMillicredits: 0,
      note: "observado",
      evidence: "inconsistente",
    }),
  );
  await assert.rejects(
    reconcileVoicePreview(h.store, h.id, h.action.id, 0, invalid),
    /enviada/,
  );
});
