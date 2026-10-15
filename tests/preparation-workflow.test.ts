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
import { stringify } from "yaml";
import {
  approvePayment,
  claimDispatch,
  quoteAction,
  reconcile,
  reserveDispatch,
} from "../src/core/costs.js";
import {
  approvePreparation,
  completePreparation,
  preparationIssues,
  registerPerson,
  registerVoiceProfile,
  requiredPreparations,
  routingShot,
} from "../src/core/preparation.js";
import type { PreparationStep, Stage } from "../src/core/schema.js";
import { Store } from "../src/core/storage.js";
import { addTake, completeDocument } from "../src/core/workflow.js";
import { createSynthetic } from "../src/media/ffmpeg.js";
import { Director } from "../src/orchestrator/director.js";

const testRoot = await mkdtemp(
  path.join(await realpath(tmpdir()), "cinema9d-preparation-"),
);
after(async () => await rm(testRoot, { recursive: true, force: true }));

async function sourceFile(
  root: string,
  name: string,
  content: string | Buffer,
): Promise<string> {
  const file = path.join(root, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  return file;
}

async function progressToPreparation(name: string) {
  const root = path.join(testRoot, name);
  const store = new Store(path.join(root, "projects"));
  const director = new Director(store);
  const id = await director.create({
    name,
    objective: "Validar preparação voice first de pessoa real",
    duration: 0.4,
    formats: ["16:9"],
    language: "pt-BR",
    dialogue: true,
    characters: "Uma apresentadora real autorizada",
    approvals: { mode: "automatic", gates: [] },
    preparation: {
      gates: [
        "visual_reference",
        "identity",
        "text",
        "voice",
        "performance",
        "lip_sync",
      ],
      require_identity_approval: true,
      speech_order: "voice_first",
    },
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
  const document = async (stage: Stage, content?: string) =>
    completeDocument(
      store,
      id,
      stage,
      await sourceFile(
        root,
        `source-${stage}.md`,
        content ?? `# ${stage}\n\nArtefato de preparação do teste.\n`,
      ),
      `test-${stage}`,
    );
  await document("concept");
  await document(
    "script",
    "# Roteiro\n\nOlá, este é o nosso primeiro plano.\n",
  );
  await completeDocument(
    store,
    id,
    "shotlist",
    await sourceFile(
      root,
      "source-shotlist.json",
      JSON.stringify({
        shots: [
          {
            id: "SHOT_001",
            duration: 0.4,
            prompt: "Apresentadora real fala diretamente para a câmera",
            features: [
              "reference_heavy",
              "real_person_identity",
              "character_consistency",
              "dialogue",
              "voice_clone_required",
              "human_performance",
              "facial_performance",
              "lip_sync_critical",
            ],
            description: "Plano médio frontal",
            dialogue: "Olá, este é o nosso primeiro plano.",
            person_id: "PERSON_001",
            real_person_identity: true,
            voice_profile_id: "VOICE_PROFILE_001",
            performance_capture_required: true,
            performance: {
              directed: true,
              facial: true,
              body: true,
              capture: true,
            },
          },
        ],
      }),
    ),
    "test-shot-director",
  );
  for (const stage of [
    "cinematography",
    "storyboard",
    "references",
    "characters",
    "voice",
  ] as const)
    await document(stage);

  const result = await director.resume(id);
  assert.equal(result.status, "preparation");
  assert.equal(result.stage, "generation");
  return { root, store, director, id, directory: await store.dir(id) };
}

const continuity = {
  face: "Rosto oval, olhos castanhos",
  hair: "Cabelo preto curto",
  beard: "Sem barba",
  skin_tone: "Tom médio",
  apparent_age: "30 a 35 anos",
  proportions: "Altura e proporções naturais",
  wardrobe: "Camisa azul e calça preta",
  accessories: "Relógio prateado",
  makeup: "Natural",
  voice: "Registro médio e ritmo calmo",
  associated_setting: "Estúdio com fundo bege",
  between_shots: "Preservar relógio, penteado e direção do olhar",
};

const performanceDirection = {
  person_id: "PERSON_001",
  shot_id: "SHOT_001",
  voice_performance: {
    timing: "0,4 segundo para a fixture",
    pauses: "Sem pausa interna",
    emotion: "Confiança serena",
    breathing: "Respiração antes da fala",
    intention: "Apresentar com naturalidade",
  },
  facial_performance: {
    expression: "Sorriso discreto",
    head_movement: "Movimento mínimo",
    eye_line: "Direto para a câmera",
  },
  body_performance: {
    gestures: "Gesto curto com a mão direita",
    posture: "Ereta e relaxada",
    movement: "Sem deslocamento",
  },
  performance_capture: {
    enabled: true,
    audio_and_acting_together: true,
    references: ["people/PERSON_001/performance/reference_v001.mp4"],
    notes: "Capture sintético usado apenas como fixture local.",
  },
  created_at: "2026-10-07T12:00:00.000Z",
};

test("voice-first preparation binds identity and references, gates paid/import flows, and invalidates stale takes", async () => {
  const { root, store, director, id, directory } = await progressToPreparation(
    "voice-first-integration",
  );
  const identityReference = path.join(
    directory,
    "people/PERSON_001/reference_photos/identity_v001.png",
  );
  const wardrobeReference = path.join(
    directory,
    "people/PERSON_001/wardrobe/wardrobe_v001.jpg",
  );
  const voiceMedia = path.join(
    directory,
    "people/PERSON_001/voice/reference_v001.mp4",
  );
  const performanceMedia = path.join(
    directory,
    "people/PERSON_001/performance/reference_v001.mp4",
  );
  const lipSyncMedia = path.join(directory, "shots/SHOT_001/lipsync_v001.mp4");
  await mkdir(path.dirname(identityReference), { recursive: true });
  await mkdir(path.dirname(wardrobeReference), { recursive: true });
  await mkdir(path.dirname(voiceMedia), { recursive: true });
  await mkdir(path.dirname(performanceMedia), { recursive: true });
  await mkdir(path.dirname(lipSyncMedia), { recursive: true });
  await writeFile(identityReference, "fixture identity image");
  await writeFile(wardrobeReference, "fixture wardrobe image");
  await createSynthetic(voiceMedia, { duration: 0.5, width: 160, height: 90 });
  await createSynthetic(performanceMedia, {
    duration: 0.5,
    width: 160,
    height: 90,
  });
  await createSynthetic(lipSyncMedia, {
    duration: 0.5,
    width: 160,
    height: 90,
  });

  const person = {
    id: "PERSON_001",
    display_name: "Apresentadora",
    real_person: true,
    identity_references: [
      "people/PERSON_001/reference_photos/identity_v001.png",
    ],
    voice_references: ["people/PERSON_001/voice/reference_v001.mp4"],
    wardrobe_references: ["people/PERSON_001/wardrobe/wardrobe_v001.jpg"],
    performance_references: [
      "people/PERSON_001/performance/reference_v001.mp4",
    ],
    created_at: "2026-10-07T12:00:00.000Z",
    notes: "Fixture local; nenhuma biometria ou clonagem foi executada.",
    voice_profile_id: "VOICE_PROFILE_001",
    continuity,
  };
  await registerPerson(
    store,
    id,
    { ...person, real_person: false },
    "test-continuity",
  );
  const attemptedDowngrade = await store.load(id);
  assert.equal(
    routingShot(attemptedDowngrade, attemptedDowngrade.shots[0]!)
      .real_person_identity,
    true,
  );
  assert.ok(
    (
      await preparationIssues(
        attemptedDowngrade,
        directory,
        attemptedDowngrade.shots[0]!,
      )
    ).some((issue) => /marcada real_person/.test(issue)),
  );
  await registerPerson(store, id, person, "test-continuity");
  await registerVoiceProfile(
    store,
    id,
    {
      id: "VOICE_PROFILE_001",
      person_id: "PERSON_001",
      provider: "disabled-local-contract",
      provider_voice_id: "fixture-only-profile",
      status: "ready",
      references: ["people/PERSON_001/voice/reference_v001.mp4"],
      created_at: "2026-10-07T12:00:00.000Z",
    },
    "test-voice-specialist",
  );

  const beforePreparation = await store.load(id);
  const shot = beforePreparation.shots[0]!;
  const routingPolicyWithoutVisualGate = {
    ...beforePreparation,
    config: {
      ...beforePreparation.config,
      preparation: {
        ...beforePreparation.config.preparation!,
        gates: [],
      },
    },
  };
  assert.ok(
    requiredPreparations(routingPolicyWithoutVisualGate, {
      ...shot,
      features: ["image_references"],
      dialogue: "",
      person_id: undefined,
      real_person_identity: false,
      voice_profile_id: undefined,
      performance_capture_required: false,
      performance: undefined,
    }).includes("visual_reference"),
  );
  assert.equal(
    requiredPreparations(routingPolicyWithoutVisualGate, {
      ...shot,
      features: ["image_to_video"],
      dialogue: "",
      person_id: undefined,
      real_person_identity: false,
      voice_profile_id: undefined,
      performance_capture_required: false,
      performance: undefined,
    }).includes("visual_reference"),
    false,
  );
  const quoteInput = {
    shotId: shot.id,
    params: {
      model: shot.route!.model,
      prompt: shot.prompt,
      duration: 4,
      aspect_ratio: "16:9",
      count: 1,
    },
    amountMinor: 100,
    credits: 1,
    currency: "BRL",
  };
  await assert.rejects(
    quoteAction(store, id, quoteInput),
    /Pré-requisitos pendentes/,
  );
  await assert.rejects(
    addTake(store, id, shot.id, lipSyncMedia, { source: "synthetic" }),
    /Pré-requisitos pendentes/,
  );

  const approveStep = async (step: PreparationStep) =>
    approvePreparation(
      store,
      id,
      "SHOT_001",
      step,
      "Direção humana",
      `Preparação ${step} conferida`,
    );
  const visualSource = await sourceFile(
    root,
    "visual-reference.png",
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
  );
  await completePreparation(
    store,
    id,
    "SHOT_001",
    "visual_reference",
    visualSource,
    "test-storyboard",
  );
  await approveStep("visual_reference");
  await completePreparation(
    store,
    id,
    "SHOT_001",
    "identity",
    await sourceFile(
      root,
      "identity-review.md",
      "# Identidade\n\nReferências e continuidade conferidas.",
    ),
    "test-continuity",
  );
  await approveStep("identity");
  await completePreparation(
    store,
    id,
    "SHOT_001",
    "text",
    await sourceFile(
      root,
      "approved-dialogue.txt",
      "Olá, este é o nosso primeiro plano.",
    ),
    "test-writer",
  );
  await approveStep("text");
  const voiceEvidence = await sourceFile(
    root,
    "voice-evidence.yaml",
    stringify({
      path: "people/PERSON_001/voice/reference_v001.mp4",
      person_id: "PERSON_001",
      voice_profile_id: "VOICE_PROFILE_001",
    }),
  );
  await assert.rejects(
    completePreparation(
      store,
      id,
      "SHOT_001",
      "voice",
      await sourceFile(
        root,
        "voice-failed-evidence.yaml",
        stringify({
          path: "people/PERSON_001/voice/reference_v001.mp4",
          person_id: "PERSON_001",
          voice_profile_id: "VOICE_PROFILE_001",
          quality_status: "failed",
        }),
      ),
      "test-voice-specialist",
    ),
    /qualidade.*passed/i,
  );
  await completePreparation(
    store,
    id,
    "SHOT_001",
    "voice",
    voiceEvidence,
    "test-voice-specialist",
  );
  const performanceEvidence = await sourceFile(
    root,
    "performance-evidence.yaml",
    stringify({
      path: "people/PERSON_001/performance/reference_v001.mp4",
      person_id: "PERSON_001",
      performance_capture: true,
      direction: performanceDirection,
    }),
  );
  await assert.rejects(
    completePreparation(
      store,
      id,
      "SHOT_001",
      "performance",
      performanceEvidence,
      "test-performance-specialist",
    ),
    /voice: aprovação humana pendente/,
  );
  await approveStep("voice");
  await assert.rejects(
    completePreparation(
      store,
      id,
      "SHOT_001",
      "performance",
      await sourceFile(
        root,
        "performance-failed-evidence.yaml",
        stringify({
          path: "people/PERSON_001/performance/reference_v001.mp4",
          person_id: "PERSON_001",
          performance_capture: true,
          direction: performanceDirection,
          quality_status: "failed",
        }),
      ),
      "test-performance-specialist",
    ),
    /qualidade.*passed/i,
  );
  await assert.rejects(
    completePreparation(
      store,
      id,
      "SHOT_001",
      "performance",
      await sourceFile(
        root,
        "performance-wrong-shot.yaml",
        stringify({
          path: "people/PERSON_001/performance/reference_v001.mp4",
          person_id: "PERSON_001",
          performance_capture: true,
          direction: { ...performanceDirection, shot_id: "SHOT_999" },
        }),
      ),
      "test-performance-specialist",
    ),
    /outro shot/,
  );
  await completePreparation(
    store,
    id,
    "SHOT_001",
    "performance",
    performanceEvidence,
    "test-performance-specialist",
  );
  await approveStep("performance");
  await completePreparation(
    store,
    id,
    "SHOT_001",
    "lip_sync",
    await sourceFile(
      root,
      "lipsync-evidence.yaml",
      stringify({
        request: {
          input: {
            type: "video",
            path: "people/PERSON_001/performance/reference_v001.mp4",
          },
          audio: "people/PERSON_001/voice/reference_v001.mp4",
          language: "pt-BR",
          person_id: "PERSON_001",
          priority: "quality",
        },
        result: {
          provider: "disabled-local-contract",
          person_id: "PERSON_001",
          output_take: "shots/SHOT_001/lipsync_v001.mp4",
          quality: {
            status: "usable",
            score: 0.9,
            notes: ["QC técnico da fixture"],
          },
        },
      }),
    ),
    "test-lipsync-specialist",
  );
  await approveStep("lip_sync");

  const prepared = await store.load(id);
  assert.deepEqual(
    await preparationIssues(prepared, directory, prepared.shots[0]!),
    [],
  );
  assert.equal((await director.resume(id)).status, "takes_required");
  const unrelatedTake = path.join(directory, "shots/SHOT_001/unrelated.mp4");
  await createSynthetic(unrelatedTake, {
    duration: 0.5,
    width: 192,
    height: 108,
    label: "different fixture hash",
  });
  await assert.rejects(
    addTake(store, id, "SHOT_001", unrelatedTake, {
      source: "synthetic",
    }),
    /diverge do resultado final de lip sync/,
  );
  const take = await addTake(store, id, "SHOT_001", lipSyncMedia, {
    source: "synthetic",
    select: true,
    reason: "Fixture preparada e vinculada",
  });
  const reservedQuote = await quoteAction(store, id, quoteInput);
  await approvePayment(
    store,
    id,
    reservedQuote.id,
    "Produtor",
    "Cotação fixture aprovada somente para testar reserva",
  );
  await reserveDispatch(store, id, reservedQuote.id);

  const withPreparation = await store.load(id);
  const allPaths = [
    ...(withPreparation.people ?? []).flatMap((entry) => [
      entry.artifact.path,
      ...entry.references.map((artifact) => artifact.path),
    ]),
    ...(withPreparation.voice_profiles ?? []).flatMap((entry) => [
      entry.artifact.path,
      ...entry.references.map((artifact) => artifact.path),
    ]),
    ...(withPreparation.preparations ?? []).flatMap((entry) => [
      entry.artifact.path,
      ...entry.dependencies.map((artifact) => artifact.path),
    ]),
  ];
  assert.ok(allPaths.length > 0);
  assert.equal(
    allPaths.every((entry) => !path.isAbsolute(entry) && !entry.includes("\\")),
    true,
  );
  const visualRecord = withPreparation.preparations?.find(
    (entry) => entry.step === "visual_reference" && !entry.invalidated,
  );
  assert.deepEqual(
    await readFile(path.join(directory, visualRecord!.artifact.path)),
    await readFile(visualSource),
  );

  const originalIdentityReference = await readFile(identityReference);
  await writeFile(identityReference, "fixture identity image changed");
  await assert.rejects(
    claimDispatch(store, id, reservedQuote.id),
    /Referência alterada/,
  );
  assert.equal(
    (await store.load(id)).costs.find((cost) => cost.id === reservedQuote.id)
      ?.status,
    "reserved",
  );
  await assert.rejects(
    registerPerson(
      store,
      id,
      { ...person, notes: "Tentativa durante reserva." },
      "test-continuity",
    ),
    /Reconcilie ações pagas/,
  );
  await writeFile(identityReference, originalIdentityReference);
  await reconcile(
    store,
    id,
    reservedQuote.id,
    0,
    "Nenhuma submissão externa foi realizada",
  );

  const invalidatedQuote = await quoteAction(store, id, quoteInput);
  await approvePayment(
    store,
    id,
    invalidatedQuote.id,
    "Produtor",
    "Segunda cotação fixture aprovada sem dispatch",
  );
  await writeFile(identityReference, "fixture identity image changed");
  await registerPerson(
    store,
    id,
    { ...person, notes: "Referência de identidade atualizada." },
    "test-continuity",
  );
  const invalidated = await store.load(id);
  assert.equal(
    invalidated.costs.find((cost) => cost.id === reservedQuote.id)?.status,
    "settled",
  );
  assert.equal(
    invalidated.costs.find((cost) => cost.id === invalidatedQuote.id)?.status,
    "cancelled",
  );
  assert.equal(invalidated.shots[0]?.selected, undefined);
  assert.equal(
    invalidated.shots[0]?.takes.some((entry) => entry.file === take),
    true,
  );
  assert.ok(invalidated.preparations?.every((entry) => entry.invalidated));
  assert.ok(
    (await preparationIssues(invalidated, directory, invalidated.shots[0]!))
      .length > 0,
  );
  await assert.rejects(
    claimDispatch(store, id, invalidatedQuote.id),
    /Pré-requisitos pendentes/,
  );
  await assert.rejects(
    addTake(store, id, "SHOT_001", lipSyncMedia, { source: "synthetic" }),
    /Pré-requisitos pendentes/,
  );
});
