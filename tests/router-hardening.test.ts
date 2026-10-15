import assert from "node:assert/strict";
import test from "node:test";
import {
  ROUTING_FEATURES,
  chooseModel,
  chooseShotModel,
  inferShotFeatures,
  loadModelsConfig,
} from "../src/providers/model-router.js";

test("canonicaliza sinonimos sem pontuar o mesmo sinal mais de uma vez", async () => {
  const inference = inferShotFeatures({
    features: [
      "complex action",
      "complex_movement",
      "motion",
      "telepathy shot",
    ],
  });
  assert.deepEqual(inference.features, ["complex_body_motion"]);
  assert.deepEqual(inference.unknownFeatures, ["telepathy_shot"]);
  assert.match(inference.diagnostics[0] ?? "", /telepathy_shot/);

  const choice = await chooseModel([
    "complex action",
    "complex_movement",
    "motion",
  ]);
  assert.equal(choice.model, "seedance_2_0");
  assert.equal(choice.score, 8);
  assert.deepEqual(choice.features, ["complex_body_motion"]);
});

test("preserva image_to_video legado sem somar duas vezes com reference_heavy", async () => {
  const legacy = await chooseModel(["image_to_video"]);
  const combined = await chooseModel(["image_to_video", "reference_heavy"]);
  assert.equal(legacy.model, "kling3_0");
  assert.equal(combined.model, "kling3_0");
  assert.equal(combined.score, legacy.score);
});

test("infere sinais estruturais de fala, identidade e performance dirigida", () => {
  const inference = inferShotFeatures({
    dialogue: "A fala aprovada entra aqui",
    real_person_identity: true,
    person_id: "PERSON_001",
    voice_profile_id: "VOICE_001",
    performance: {
      directed: true,
      facial: true,
      body: true,
      lip_sync: true,
    },
  });
  for (const feature of [
    "dialogue",
    "real_person_identity",
    "character_consistency",
    "voice_clone_required",
    "human_performance",
    "facial_performance",
    "complex_body_motion",
    "lip_sync_critical",
  ]) {
    assert.ok(inference.features.includes(feature), `missing ${feature}`);
  }
  assert.equal(inference.performance_capture_required, true);
});

test("performance capture false explícito prevalece sobre atuação dirigida", () => {
  const inference = inferShotFeatures({
    performance_capture_required: false,
    performance: {
      directed: true,
      facial: true,
      body: true,
      capture: false,
    },
  });
  assert.equal(inference.performance_capture_required, false);
  assert.ok(inference.features.includes("human_performance"));
  assert.ok(inference.features.includes("facial_performance"));
  assert.ok(inference.features.includes("complex_body_motion"));
});

test("person_id ficticio preserva consistencia sem afirmar identidade real", () => {
  const fictional = inferShotFeatures({
    person_id: "CHARACTER_001",
    real_person_identity: false,
  });
  assert.ok(fictional.features.includes("character_consistency"));
  assert.ok(!fictional.features.includes("real_person_identity"));

  const conservative = inferShotFeatures({ person_id: "PERSON_UNKNOWN" });
  assert.ok(conservative.features.includes("real_person_identity"));
});

test("chooseShotModel expõe pre-requisitos de voz, identidade e captura", async () => {
  const choice = await chooseShotModel({
    features: ["native_audio", "lip_sync_critical"],
    dialogue: true,
    real_person_identity: true,
    voice_profile_id: "VOICE_001",
    performance_capture_required: true,
  });
  for (const prerequisite of [
    "approved_text",
    "approved_voice",
    "approved_identity_reference",
    "performance_stage",
    "lip_sync_stage",
    "voice_profile",
    "performance_capture",
    "catalog_model_validation",
    "catalog_native_audio_validation",
  ]) {
    assert.ok(
      choice.prerequisites.includes(prerequisite),
      `missing ${prerequisite}`,
    );
  }
  assert.equal(choice.performance_capture_required, true);
  assert.ok(choice.confidence >= 0 && choice.confidence <= 1);
  assert.match(choice.reason, /Afinidade de politica|Fallback de politica/);
  assert.ok(
    choice.diagnostics.some((item) => /nao garante suporte/.test(item)),
  );
});

test("roteia movimento temporal para Seedance e produto comercial para Cinema", async () => {
  const temporal = await chooseShotModel({
    features: ["complex_body_motion", "camera_motion"],
  });
  const product = await chooseShotModel({
    features: ["product_macro", "cinematic_commercial"],
  });
  assert.equal(temporal.model, "seedance_2_0");
  assert.deepEqual(temporal.matchedFeatures, [
    "complex_body_motion",
    "camera_motion",
  ]);
  assert.equal(product.model, "cinematic_studio_3_0");
  assert.deepEqual(product.matchedFeatures, [
    "product_macro",
    "cinematic_commercial",
  ]);
});

test("alternativas são distintas por provider/model e explicam a afinidade", async () => {
  const choice = await chooseModel(["camera_motion", "realism_priority"]);
  const pairs = choice.alternatives.map(
    (alternative) => `${alternative.provider}/${alternative.model}`,
  );
  assert.equal(new Set(pairs).size, pairs.length);
  assert.ok(!pairs.includes(`${choice.provider}/${choice.model}`));
  assert.ok(
    choice.alternatives.every((alternative) => alternative.reason.length > 20),
  );
});

test("feature desconhecida é diagnosticada e não produz falsa confiança", async () => {
  const choice = await chooseModel(["quantum_teleportation_camera"]);
  assert.equal(choice.fallback, true);
  assert.equal(choice.confidence, 0.2);
  assert.deepEqual(choice.features, []);
  assert.deepEqual(choice.unknownFeatures, ["quantum_teleportation_camera"]);
  assert.ok(
    choice.diagnostics.some((item) => /Feature desconhecida/.test(item)),
  );
});

test("rota Kling video-to-video permanece política legada com alerta explícito", async () => {
  const choice = await chooseModel(["real_video_reference"]);
  assert.equal(choice.model, "kling3_0");
  assert.ok(choice.prerequisites.includes("video_reference"));
  assert.ok(choice.prerequisites.includes("catalog_media_roles_validation"));
  assert.ok(choice.diagnostics.some((item) => /schema observado/.test(item)));
});

test("config registra inspeção de catálogo sem estimativa de preço", async () => {
  const config = await loadModelsConfig();
  assert.equal(config.catalog_verified_at, "2026-10-07");
  const seedance = config.providers.higgsfield?.models?.seedance_2_0;
  assert.deepEqual(seedance?.catalog_observed?.media_roles, [
    "start_image",
    "end_image",
    "image_references",
    "video_references",
    "audio_references",
  ]);
  assert.ok(!JSON.stringify(config).includes("estimated_price"));
});

test("lista pública de features reconhece todo o vocabulário obrigatório", () => {
  const inference = inferShotFeatures({ features: [...ROUTING_FEATURES] });
  assert.deepEqual(inference.features, [...ROUTING_FEATURES]);
  assert.deepEqual(inference.unknownFeatures, []);
});

test("reference-only shots do not inherit identity prerequisites from Soul strategy", async () => {
  const route = await chooseModel(["reference_heavy"]);
  assert.equal(
    route.prerequisites.includes("approved_identity_reference"),
    false,
  );
});
