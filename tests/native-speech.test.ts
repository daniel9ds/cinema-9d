import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { quoteAction, variationUsage } from "../src/core/costs.js";
import { preflightReport } from "../src/core/operations-report.js";
import {
  approvePreparation,
  assertNativeSpeechRequest,
  completePreparation,
  registerPerson,
  registerVoiceProfile,
  requiredPreparations,
  routeShot,
} from "../src/core/preparation.js";
import { projectSchema, type Stage } from "../src/core/schema.js";
import { Store } from "../src/core/storage.js";
import {
  addTake,
  completeDocument,
  selectTake,
  setCover,
  trimTake,
} from "../src/core/workflow.js";
import { createSynthetic, probe } from "../src/media/ffmpeg.js";
import { runProcess } from "../src/media/process.js";
import { Director } from "../src/orchestrator/director.js";

const root = await mkdtemp(
  path.join(await realpath(tmpdir()), "cinema9d-native-"),
);
after(async () => await rm(root, { recursive: true, force: true }));

const VOICE = "people/PERSON_001/voice/fala_v001.wav";
const IDENTITY = "people/PERSON_001/reference_photos/identity_v001.png";
const UUID = "11111111-1111-4111-8111-111111111111";
const LINE = "Feliz Natal, meu jovem.";
const at = "2026-12-24T12:00:00.000Z";

async function tone(file: string, seconds: number): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await runProcess("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=440:duration=${seconds}`,
    file,
  ]);
}

function direction(shot: string) {
  return JSON.stringify({
    person_id: "PERSON_001",
    direction: {
      person_id: "PERSON_001",
      shot_id: shot,
      voice_performance: {
        timing: "Natural",
        pauses: "Curtas",
        emotion: "Calma",
        breathing: "Leve",
        intention: "Contar um segredo",
      },
      facial_performance: {
        expression: "Sorriso discreto",
        head_movement: "Mínimo",
        eye_line: "Lente",
      },
      body_performance: {
        gestures: "Nenhum",
        posture: "Sentado",
        movement: "Nenhum",
      },
      performance_capture: {
        enabled: false,
        audio_and_acting_together: false,
        references: [],
        notes: "Sem captura.",
      },
      created_at: at,
    },
  });
}

async function production(name: string, voiceSeconds: number) {
  const base = path.join(root, name);
  const store = new Store(path.join(base, "projects"));
  const director = new Director(store);
  const id = await director.create({
    name,
    objective: "Validar fala nativa com pessoa autorizada",
    duration: 0.8,
    formats: ["9:16"],
    approvals: { mode: "automatic", gates: [] },
    preparation: {
      gates: [],
      require_identity_approval: true,
      speech_render: "native",
    },
    routing: { preferred_model: "muse_video_2_0" },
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
    demo: true,
  });
  const directory = await store.dir(id);
  const file = async (label: string, content: string) => {
    const target = path.join(base, label);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
    return target;
  };
  const document = async (stage: Stage) =>
    completeDocument(
      store,
      id,
      stage,
      await file(`${stage}.md`, `# ${stage}\n\nConteúdo do teste.\n`),
      "test",
    );
  await document("concept");
  await document("script");
  const shot = (shotId: string, dialogue: string) => ({
    id: shotId,
    duration: 0.4,
    prompt: "Homem sentado na poltrona",
    features: [],
    description: "Plano médio",
    dialogue,
    person_id: "PERSON_001",
    real_person_identity: true,
  });
  await completeDocument(
    store,
    id,
    "shotlist",
    await file(
      "shotlist.json",
      JSON.stringify({ shots: [shot("SHOT_001", ""), shot("SHOT_002", LINE)] }),
    ),
    "test",
  );
  for (const stage of [
    "cinematography",
    "storyboard",
    "references",
    "characters",
    "voice",
  ] as const)
    await document(stage);
  const first = await director.resume(id);
  assert.equal(first.stage, "generation", JSON.stringify(first));

  await tone(path.join(directory, VOICE), voiceSeconds);
  await mkdir(path.dirname(path.join(directory, IDENTITY)), {
    recursive: true,
  });
  await writeFile(path.join(directory, IDENTITY), "fixture");
  await registerPerson(
    store,
    id,
    {
      id: "PERSON_001",
      display_name: "Personagem",
      real_person: true,
      identity_references: [IDENTITY],
      voice_references: [VOICE],
      wardrobe_references: [],
      performance_references: [],
      created_at: at,
      notes: "Fixture local.",
      voice_profile_id: "VOICE_PROFILE_001",
      continuity: Object.fromEntries(
        [
          "face",
          "hair",
          "beard",
          "skin_tone",
          "apparent_age",
          "proportions",
          "wardrobe",
          "accessories",
          "makeup",
          "voice",
          "associated_setting",
          "between_shots",
        ].map((key) => [key, "Constante"]),
      ),
    },
    "test",
  );
  await registerVoiceProfile(
    store,
    id,
    {
      id: "VOICE_PROFILE_001",
      person_id: "PERSON_001",
      provider: "fixture",
      status: "ready",
      references: [VOICE],
      created_at: at,
    },
    "test",
  );
  // Registering a person or voice reopens the route choice.
  await director.resume(id);
  const prepare = async (
    shotId: string,
    step: "identity" | "text" | "voice" | "performance",
    content: string,
    approveIt = true,
  ) => {
    await completePreparation(
      store,
      id,
      shotId,
      step,
      await file(
        `${shotId}-${step}.${step === "identity" ? "md" : "yaml"}`,
        content,
      ),
      "test",
    );
    if (approveIt)
      await approvePreparation(store, id, shotId, step, "Produtora", "Ok");
  };
  const quote = (
    shotId: string,
    overrides: Record<string, unknown> = {},
    voiceMediaId: string | undefined = UUID,
  ) =>
    quoteAction(store, id, {
      shotId,
      params: {
        model: "muse_video_2_0",
        prompt: "Homem sentado",
        duration: 4,
        aspect_ratio: "9:16",
        medias: [{ role: "audio_references", value: UUID }],
        ...overrides,
      },
      amountMinor: 100,
      credits: 4,
      currency: "BRL",
      voiceMediaId,
    });
  return { base, store, director, id, directory, file, prepare, quote };
}

const voiceEvidence = JSON.stringify({
  path: VOICE,
  person_id: "PERSON_001",
  voice_profile_id: "VOICE_PROFILE_001",
});

async function prepareSpoken(p: Awaited<ReturnType<typeof production>>) {
  await p.prepare("SHOT_002", "identity", "# Identidade\n\nConferida.\n");
  await p.prepare("SHOT_002", "text", LINE);
  await p.prepare("SHOT_002", "voice", voiceEvidence);
  await p.prepare("SHOT_002", "performance", direction("SHOT_002"), false);
}

function review(take: string, sha: string, lipsync = "pass") {
  const checks: Record<string, string> = {};
  for (const key of [
    "identity",
    "wardrobe",
    "anatomy",
    "scale",
    "camera",
    "continuity",
    "voice",
    "lipsync",
    "brand",
    "sound",
    "technical",
    "gesture_continuity_after_cuts",
    "brand_names_and_transcription",
  ])
    checks[key] = "pass";
  checks.lipsync = lipsync;
  return JSON.stringify({
    shot: "SHOT_002",
    take: `shots/SHOT_002/${take}`,
    take_sha256: sha,
    reviewer: "Produtora",
    reviewed_at: at,
    scope: "full_video",
    checks,
    evidence: Object.keys(checks).map((check) => ({
      check,
      observation: "Conferido no vídeo completo.",
    })),
    not_applicable_reasons:
      lipsync === "not_applicable" ? { lipsync: "Sem boca visível." } : {},
    limitations: [],
    decision: "accept",
    correction_plan: "",
    additional_paid_action: false,
    payment_approval_reference: "",
  });
}

test("fala nativa vai da voz aprovada ao master com capa, sem vídeo prévio", async () => {
  const p = await production("nativa", 0.3);
  const { store, id, directory } = p;
  let state = await store.load(id);
  assert.deepEqual(requiredPreparations(state, state.shots[0]!), ["identity"]);
  assert.deepEqual(requiredPreparations(state, state.shots[1]!), [
    "identity",
    "text",
    "voice",
    "performance",
  ]);
  assert.ok(state.shots.every((s) => s.route?.model === "muse_video_2_0"));

  await p.prepare("SHOT_001", "identity", "# Identidade\n\nConferida.\n");
  await assert.rejects(p.quote("SHOT_002"), /Pré-requisitos pendentes/);
  await p.prepare("SHOT_002", "identity", "# Identidade\n\nConferida.\n");
  await p.prepare("SHOT_002", "text", LINE);
  await p.prepare("SHOT_002", "voice", voiceEvidence, false);
  await assert.rejects(
    p.prepare("SHOT_002", "performance", direction("SHOT_002"), false),
    /voice: aprovação humana pendente/,
  );
  await approvePreparation(store, id, "SHOT_002", "voice", "Produtora", "Ok");
  await assert.rejects(
    p.prepare("SHOT_002", "performance", direction("SHOT_001"), false),
    /outro shot/,
  );
  await p.prepare("SHOT_002", "performance", direction("SHOT_002"), false);

  await assert.rejects(p.quote("SHOT_002", { medias: [] }), /audio_references/);
  const other = "22222222-2222-4222-8222-222222222222";
  await assert.rejects(p.quote("SHOT_002", {}, other), /--voice-media/);
  await assert.rejects(p.quote("SHOT_001"), /sem fala não aceita áudio/);
  const quoted = await p.quote("SHOT_002");
  assert.equal(quoted.status, "quoted");
  await assert.rejects(
    p.store.transaction(id, async (draft) => {
      const action = draft.costs.find((c) => c.id === quoted.id)!;
      assert.ok("voiceSource" in action && action.voiceSource);
      action.voiceSource.sha256 = "0".repeat(64);
      await assertNativeSpeechRequest(
        draft,
        directory,
        draft.shots[1]!,
        {
          model: "muse_video_2_0",
          duration: 4,
          medias: [{ role: "audio_references", value: UUID }],
        },
        UUID,
      );
    }),
    /já foi declarado para outro arquivo/,
  );
  assert.equal("voiceSource" in quoted && quoted.voiceSource?.path, VOICE);

  const video = path.join(p.base, "take.mp4");
  await createSynthetic(video, { duration: 0.4, width: 180, height: 320 });
  await assert.rejects(
    addTake(store, id, "SHOT_002", video, { select: true }),
    /importe sem seleção/,
  );
  await assert.rejects(
    addTake(store, id, "SHOT_001", video, { select: true, reason: "Ok" }),
    /importe sem seleção/,
  );
  const silent = await addTake(store, id, "SHOT_001", video);
  const long = path.join(p.base, "longo.mp4");
  await createSynthetic(long, { duration: 1, width: 180, height: 320 });
  const longTake = await addTake(store, id, "SHOT_002", long);
  const file = await addTake(store, id, "SHOT_002", video);
  state = await store.load(id);
  const sha = state.shots[1]!.takes[1]!.sha256;
  const choose = async (
    name: string,
    content: string,
    shotId = "SHOT_002",
    take = file,
  ) => {
    await mkdir(path.join(directory, "qc"), { recursive: true });
    await writeFile(path.join(directory, "qc", name), content);
    await selectTake(
      store,
      id,
      shotId,
      take,
      "Produtora",
      "Fala conferida",
      `qc/${name}`,
    );
  };
  await assert.rejects(
    selectTake(store, id, "SHOT_002", file, "Produtora", "Sem laudo"),
    /exige --review/,
  );
  await assert.rejects(
    choose("hash.json", review(file, "0".repeat(64))),
    /diverge/,
  );
  await assert.rejects(
    choose("boca.json", review(file, sha, "not_applicable")),
    /pass em: lipsync/,
  );
  await assert.rejects(
    choose(
      "longo.json",
      review(longTake, state.shots[1]!.takes[0]!.sha256),
      "SHOT_002",
      longTake,
    ),
    /seria cortado/,
  );
  // A long paid take must stay usable even when the attempt limit is reached.
  const before = variationUsage(state, "SHOT_002");
  const trimmed = await trimTake(store, id, "SHOT_002", longTake, 0.2);
  state = await store.load(id);
  assert.equal(variationUsage(state, "SHOT_002"), before);
  const cutTake = state.shots[1]!.takes.find((t) => t.file === trimmed)!;
  assert.equal(cutTake.derivedFrom, longTake);
  await assert.rejects(
    selectTake(store, id, "SHOT_002", trimmed, "Produtora", "Sem laudo"),
    /exige --review/,
  );
  await choose(
    "cortado.json",
    review(trimmed, cutTake.sha256),
    "SHOT_002",
    trimmed,
  );
  await choose("ok.json", review(file, sha));
  await choose(
    "mudo.json",
    review(silent, state.shots[0]!.takes[0]!.sha256).replaceAll(
      "SHOT_002",
      "SHOT_001",
    ),
    "SHOT_001",
    silent,
  );
  assert.ok((await store.load(id)).shots[1]!.takes[1]!.speechReview);

  const cover = path.join(p.base, "capa.png");
  const wide = path.join(p.base, "larga.png");
  for (const [target, size] of [
    [cover, "720x1280"],
    [wide, "1280x720"],
  ] as const)
    await runProcess("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      `color=red:size=${size}`,
      "-frames:v",
      "1",
      target,
    ]);
  const set = (source: string) =>
    setCover(store, id, {
      format: "9:16",
      source,
      by: "Produtora",
      reason: "Miniatura",
    });
  await assert.rejects(set(wide), /proporção/);
  await set(cover);

  let result = await p.director.resume(id);
  for (let i = 0; i < 6 && result.status === "task"; i += 1) {
    const stage = result.stage as Stage;
    await completeDocument(
      store,
      id,
      stage,
      stage === "sound"
        ? await p.file("sound.json", JSON.stringify({ layers: [] }))
        : await p.file(`${stage}.md`, `# ${stage}\n\nConteúdo do teste.\n`),
      "test",
    );
    result = await p.director.resume(id);
  }
  state = await store.load(id);
  const master = state.stages.master.artifacts[0];
  assert.ok(master, JSON.stringify(result));
  const info = await probe(path.join(directory, master.path));
  assert.ok(info.height > info.width);
  await assert.rejects(set(cover), /Revise o master/);
});

test("fala maior que o shot é recusada antes de gastar", async () => {
  const p = await production("longa", 1.2);
  await prepareSpoken(p);
  await assert.rejects(p.quote("SHOT_002"), /não cabe em 0.4 s.*para 3 s/);
});

test("fala nativa exige modelo compatível e voice_first", async () => {
  const p = await production("modelo", 0.3);
  const state = await p.store.load(p.id);
  state.config.routing = { preferred_model: "kling3_0" };
  await assert.rejects(
    routeShot(state, state.shots[1]!),
    /não gera fala nativa/,
  );
  delete state.config.routing;
  assert.equal(
    (await routeShot(state, state.shots[1]!)).model,
    "muse_video_2_0",
  );
  assert.notEqual(
    (await routeShot(state, state.shots[0]!)).model,
    "muse_video_2_0",
  );
  state.shots[0]!.features = ["voice_clone_required"];
  assert.ok(requiredPreparations(state, state.shots[0]!).includes("voice"));
  state.shots[0]!.features = [];
  state.config.preparation!.speech_render = "lip_sync";
  assert.ok(requiredPreparations(state, state.shots[1]!).includes("lip_sync"));
  assert.equal((await routeShot(state, state.shots[1]!)).model, "seedance_2_0");
  assert.equal(
    projectSchema.safeParse({
      name: "x",
      objective: "y",
      duration: 1,
      formats: ["9:16"],
      preparation: {
        gates: [],
        speech_order: "video_first",
        video_first_reason: "Teste",
        speech_render: "native",
      },
    }).success,
    false,
  );
});

test("preflight lista rota incompatível sem derrubar o relatório", async () => {
  const p = await production("preflight", 0.3);
  await p.store.transaction(p.id, async (s) => {
    s.shots[0]!.duration = 31;
  });
  const report = await preflightReport(p.store, p.id);
  assert.equal(report.shots.length, 2);
  assert.ok(
    report.shots[0]!.blockers.some((issue) => /^route: SHOT_001/.test(issue)),
  );
});
