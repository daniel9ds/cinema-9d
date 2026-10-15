import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import {
  isPortableProjectPath,
  parsePortableProjectPath,
  performanceSchema,
  personSchema,
  portableReferencesSchema,
  voiceProfileSchema,
} from "../src/core/people.js";
import { ProviderNotConfiguredError } from "../src/providers/errors.js";
import {
  createVoiceProfileRequestSchema,
  DisabledLipSyncProvider,
  DisabledPerformanceProvider,
  DisabledVoiceProvider,
  lipSyncRequestSchema,
  lipSyncResultSchema,
  performanceRequestSchema,
  performanceResultSchema,
  synthesizeVoiceRequestSchema,
  synthesizeVoiceResultSchema,
  validateVoiceReferenceResultSchema,
} from "../src/providers/production-contracts.js";

const createdAt = "2026-10-07T12:00:00.000Z";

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
  between_shots: "Preservar lado do relógio e penteado",
};

const person = {
  id: "PERSON_001",
  display_name: "Apresentadora",
  real_person: true,
  identity_references: ["references/PERSON_001/identity_v001.png"],
  voice_references: ["voice/PERSON_001/reference_v001.wav"],
  wardrobe_references: ["references/PERSON_001/wardrobe_v001.jpg"],
  performance_references: ["references/PERSON_001/performance_v001.mp4"],
  created_at: createdAt,
  notes: "Referências registradas; autorização é controlada pelo workflow.",
  voice_profile_id: "VOICE_PROFILE_001",
  continuity,
};

const performance = {
  person_id: "PERSON_001",
  shot_id: "SHOT_001",
  voice_performance: {
    timing: "6 segundos",
    pauses: "Pausa curta após a primeira frase",
    emotion: "Confiança serena",
    breathing: "Respiração discreta antes do fechamento",
    intention: "Apresentar sem tom promocional excessivo",
  },
  facial_performance: {
    expression: "Sorriso leve no encerramento",
    head_movement: "Movimento mínimo e natural",
    eye_line: "Direto para a câmera",
  },
  body_performance: {
    gestures: "Um gesto aberto com a mão direita",
    posture: "Postura ereta e relaxada",
    movement: "Sem deslocamento",
  },
  performance_capture: {
    enabled: false,
    audio_and_acting_together: false,
    references: [],
    notes: "Somente plano de atuação nesta versão.",
  },
  created_at: createdAt,
};

test("person and voice profile schemas preserve explicit association and continuity", () => {
  const parsedPerson = personSchema.parse(person);
  const profile = voiceProfileSchema.parse({
    id: "VOICE_PROFILE_001",
    person_id: "PERSON_001",
    provider: "disabled-local-contract",
    provider_voice_id: "future-provider-profile-1",
    status: "reference_only",
    references: parsedPerson.voice_references,
    created_at: createdAt,
  });
  assert.equal(parsedPerson.voice_profile_id, profile.id);
  assert.equal(profile.person_id, parsedPerson.id);
  assert.equal(profile.provider_voice_id, "future-provider-profile-1");
  assert.equal(parsedPerson.continuity.between_shots, continuity.between_shots);
  assert.throws(
    () => personSchema.parse({ ...person, id: "PERSON_01" }),
    z.ZodError,
  );
  assert.throws(
    () =>
      voiceProfileSchema.parse({
        id: "VOICE_PROFILE_002",
        person_id: "PERSON_001",
        provider: "future-provider",
        status: "ready",
        references: [],
        created_at: createdAt,
      }),
    /Perfil ready exige/,
  );
});

test("portable references reject machine-specific, URL and traversal paths", () => {
  assert.equal(
    parsePortableProjectPath("references/PERSON_001/frame.png"),
    "references/PERSON_001/frame.png",
  );
  for (const invalid of [
    "/Users/example/project/frame.png",
    "C:/Users/example/frame.png",
    "C:\\Users\\example\\frame.png",
    "../outside.wav",
    "voice/../../outside.wav",
    "https://example.com/reference.png",
    "references//frame.png",
    "./references/frame.png",
  ]) {
    assert.equal(isPortableProjectPath(invalid), false, invalid);
  }
  assert.throws(
    () => portableReferencesSchema.parse(["voice/ref.wav", "voice/ref.wav"]),
    /Referências duplicadas/,
  );
});

test("performance keeps voice, face, body and capture as distinct contracts", () => {
  const parsed = performanceSchema.parse(performance);
  assert.equal(parsed.voice_performance.emotion, "Confiança serena");
  assert.equal(
    parsed.facial_performance.expression,
    "Sorriso leve no encerramento",
  );
  assert.equal(parsed.body_performance.posture, "Postura ereta e relaxada");
  assert.equal(parsed.performance_capture.enabled, false);
  assert.throws(
    () =>
      performanceSchema.parse({
        ...performance,
        facial_performance: performance.voice_performance,
      }),
    z.ZodError,
  );
});

test("voice request and result boundaries reject incomplete or nonportable data", () => {
  assert.doesNotThrow(() =>
    createVoiceProfileRequestSchema.parse({
      id: "VOICE_PROFILE_001",
      person_id: "PERSON_001",
      provider: "future-provider",
      references: ["voice/PERSON_001/reference_v001.wav"],
      language: "pt-BR",
    }),
  );
  assert.throws(
    () =>
      createVoiceProfileRequestSchema.parse({
        id: "VOICE_PROFILE_001",
        person_id: "PERSON_001",
        provider: "future-provider",
        references: [],
      }),
    z.ZodError,
  );
  const request = synthesizeVoiceRequestSchema.parse({
    person_id: "PERSON_001",
    voice_profile_id: "VOICE_PROFILE_001",
    text: "Uma fala curta.",
    language: "pt-BR",
    output_path: "voice/PERSON_001/take_v001.wav",
    voice_performance: performance.voice_performance,
  });
  assert.equal(request.voice_profile_id, "VOICE_PROFILE_001");
  assert.throws(
    () =>
      synthesizeVoiceResultSchema.parse({
        provider: "future-provider",
        voice_profile_id: "VOICE_PROFILE_001",
        output_audio: "/tmp/take.wav",
        duration_seconds: 6,
        status: "complete",
      }),
    z.ZodError,
  );
  assert.deepEqual(validateVoiceReferenceResultSchema.parse({ valid: false }), {
    valid: false,
    issues: [],
  });
});

test("performance request/result boundaries preserve portable take and unreviewed quality", () => {
  const request = performanceRequestSchema.parse({
    performance,
    input: { type: "video", path: "shots/SHOT_001/v001.mp4" },
    output_path: "shots/SHOT_001/performance_v001.mp4",
  });
  assert.equal(request.priority, "quality");
  const result = performanceResultSchema.parse({
    provider: "future-performance-provider",
    person_id: "PERSON_001",
    output_take: "shots/SHOT_001/performance_v001.mp4",
    quality: { status: "unreviewed" },
  });
  assert.deepEqual(result.quality, { status: "unreviewed", notes: [] });
});

test("lip sync accepts image or video and requires a person or speaker association", () => {
  for (const type of ["image", "video"] as const) {
    const request = lipSyncRequestSchema.parse({
      input: {
        type,
        path:
          type === "image"
            ? "storyboard/SHOT_001/keyframe.png"
            : "shots/SHOT_001/v001.mp4",
      },
      audio: "voice/PERSON_001/take_v001.wav",
      language: "pt-BR",
      person_id: "PERSON_001",
    });
    assert.equal(request.input.type, type);
    assert.equal(request.priority, "quality");
  }
  assert.throws(
    () =>
      lipSyncRequestSchema.parse({
        input: { type: "video", path: "shots/SHOT_001/v001.mp4" },
        audio: "voice/PERSON_001/take_v001.wav",
        language: "pt-BR",
      }),
    /person_id ou speaker_id/,
  );
  const result = lipSyncResultSchema.parse({
    provider: "future-lipsync-provider",
    speaker_id: "NARRATOR_A",
    output_take: "shots/SHOT_001/lipsync_v001.mp4",
    quality: { status: "unreviewed", score: 0.82 },
  });
  assert.equal(result.output_take, "shots/SHOT_001/lipsync_v001.mp4");
  assert.equal(result.quality.status, "unreviewed");
});

test("disabled production providers validate first and never report capability", async () => {
  const voice = new DisabledVoiceProvider();
  const performanceProvider = new DisabledPerformanceProvider();
  const lipSync = new DisabledLipSyncProvider();

  await assert.rejects(
    voice.create_voice_profile({ references: [] } as never),
    z.ZodError,
  );
  await assert.rejects(
    voice.create_voice_profile({
      id: "VOICE_PROFILE_001",
      person_id: "PERSON_001",
      provider: "disabled",
      references: ["voice/PERSON_001/reference_v001.wav"],
    }),
    ProviderNotConfiguredError,
  );
  await assert.rejects(
    voice.synthesize_voice({
      person_id: "PERSON_001",
      voice_profile_id: "VOICE_PROFILE_001",
      text: "Teste sem chamada externa.",
      language: "pt-BR",
      output_path: "voice/PERSON_001/take_v001.wav",
    }),
    ProviderNotConfiguredError,
  );
  await assert.rejects(voice.list_voice_profiles(), ProviderNotConfiguredError);
  await assert.rejects(
    voice.validate_voice_reference({
      person_id: "PERSON_001",
      reference: "voice/PERSON_001/reference_v001.wav",
    }),
    ProviderNotConfiguredError,
  );
  await assert.rejects(
    performanceProvider.create_performance({
      performance,
      input: { type: "image", path: "storyboard/SHOT_001/keyframe.png" },
      output_path: "shots/SHOT_001/performance_v001.mp4",
      priority: "balanced",
    }),
    ProviderNotConfiguredError,
  );
  await assert.rejects(
    lipSync.create_lip_sync({
      input: { type: "video", path: "shots/SHOT_001/v001.mp4" },
      audio: "voice/PERSON_001/take_v001.wav",
      language: "pt-BR",
      person_id: "PERSON_001",
      priority: "quality",
    }),
    ProviderNotConfiguredError,
  );
});
