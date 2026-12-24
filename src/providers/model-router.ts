import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { InvalidProviderRequestError } from "./errors.js";

export const ROUTING_FEATURES = [
  "dialogue",
  "native_audio",
  "human_performance",
  "facial_performance",
  "lip_sync_critical",
  "voice_clone_required",
  "real_person_identity",
  "character_consistency",
  "complex_body_motion",
  "camera_motion",
  "product_macro",
  "cinematic_commercial",
  "reference_heavy",
  "video_to_video",
  "realism_priority",
  "speed_priority",
  "budget_priority",
  "long_take",
  "native_speech",
] as const;

export type RoutingFeature = (typeof ROUTING_FEATURES)[number];
type KnownRoutingFeature = RoutingFeature | "image_to_video";

export interface ModelRouteConfig {
  id?: string;
  enabled?: boolean;
  priority?: number;
  fallback?: boolean;
  /** Speech, performance and lip sync are produced by the generation itself. */
  native_speech?: boolean;
  routable?: boolean;
  use_for?: string[];
  avoid_for?: string[];
  affinity?: Record<string, number>;
  prerequisites?: string[];
  requires_any?: string[];
  routing_note?: string;
  catalog_observed?: {
    media_roles?: string[];
    parameters?: string[];
    [key: string]: unknown;
  };
  constraints?: {
    duration_seconds?: { min: number; max: number };
    aspect_ratios?: string[];
  };
  [key: string]: unknown;
}

export interface ProviderRouteConfig {
  enabled: boolean;
  priority?: number;
  transport?: string;
  models?: Record<string, ModelRouteConfig>;
  [key: string]: unknown;
}

export interface ModelsConfig {
  version?: number;
  catalog_verified_at?: string;
  providers: Record<string, ProviderRouteConfig>;
}

export interface ModelAlternative {
  provider: string;
  model: string;
  score: number;
  matchedFeatures: string[];
  reason: string;
}

export interface ModelChoice {
  provider: string;
  model: string;
  matchedFeatures: string[];
  score: number;
  fallback: boolean;
  reason: string;
  /** Heuristica de afinidade de politica entre 0 e 1; nao e probabilidade calibrada. */
  confidence: number;
  alternatives: ModelAlternative[];
  prerequisites: string[];
  performance_capture_required: boolean;
  features: string[];
  unknownFeatures: string[];
  diagnostics: string[];
}

export interface ShotRoutingInput {
  duration?: number;
  features?: readonly string[];
  dialogue?: boolean | string;
  real_person_identity?: boolean;
  person_id?: string;
  voice_profile_id?: string;
  performance_capture_required?: boolean;
  performance?: boolean | string | Record<string, unknown>;
}

export interface ShotFeatureInference {
  features: string[];
  unknownFeatures: string[];
  diagnostics: string[];
  performance_capture_required: boolean;
}

interface Candidate {
  provider: string;
  model: string;
  matchedFeatures: string[];
  score: number;
  configuredFallback: boolean;
  providerPriority: number;
  modelPriority: number;
  routingNote?: string;
  prerequisites: string[];
}

export interface ModelRequest {
  model: string;
  duration: number;
  aspectRatio: string;
}

export interface ModelRequestValidation {
  valid: boolean;
  issues: string[];
}

const DEFAULT_CONFIG_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../config/models.yaml",
);

const FEATURE_SET = new Set<string>([...ROUTING_FEATURES, "image_to_video"]);

const FEATURE_ALIASES: Readonly<Record<string, KnownRoutingFeature>> = {
  dialog: "dialogue",
  spoken_dialogue: "dialogue",
  audio_native: "native_audio",
  directed_performance: "human_performance",
  performance_humana: "human_performance",
  acting: "human_performance",
  facial: "facial_performance",
  facial_expression: "facial_performance",
  lipsync: "lip_sync_critical",
  lip_sync: "lip_sync_critical",
  critical_lip_sync: "lip_sync_critical",
  voice_clone: "voice_clone_required",
  cloned_voice: "voice_clone_required",
  person_identity: "real_person_identity",
  character_identity: "character_consistency",
  continuity: "character_consistency",
  portrait: "character_consistency",
  complex_action: "complex_body_motion",
  complex_movement: "complex_body_motion",
  body_motion: "complex_body_motion",
  motion: "complex_body_motion",
  physics: "complex_body_motion",
  multi_subject: "complex_body_motion",
  temporal_motion: "complex_body_motion",
  camera_movement: "camera_motion",
  temporal_camera_motion: "camera_motion",
  product: "product_macro",
  macro: "product_macro",
  commercial: "cinematic_commercial",
  cinematic_camera: "cinematic_commercial",
  camera_control: "cinematic_commercial",
  controlled_lens: "cinematic_commercial",
  controlled_composition: "cinematic_commercial",
  cinematic_scene: "cinematic_commercial",
  image_to_video: "image_to_video",
  image_references: "reference_heavy",
  transformation: "video_to_video",
  real_video_reference: "video_to_video",
  video_reference: "video_to_video",
  realism: "realism_priority",
  realistic: "realism_priority",
  speed: "speed_priority",
  fast: "speed_priority",
  budget: "budget_priority",
  low_cost: "budget_priority",
};

const FEATURE_PREREQUISITES: Readonly<
  Partial<Record<KnownRoutingFeature, readonly string[]>>
> = {
  dialogue: [
    "approved_text",
    "approved_voice",
    "performance_stage",
    "lip_sync_stage",
  ],
  native_audio: ["catalog_native_audio_validation"],
  human_performance: ["performance_stage"],
  facial_performance: ["performance_stage"],
  lip_sync_critical: [
    "approved_text",
    "approved_voice",
    "performance_stage",
    "lip_sync_stage",
  ],
  voice_clone_required: [
    "approved_text",
    "approved_voice",
    "performance_stage",
    "lip_sync_stage",
    "voice_profile",
    "catalog_voice_validation",
  ],
  real_person_identity: ["approved_identity_reference"],
  character_consistency: ["approved_identity_reference"],
  reference_heavy: ["visual_reference", "catalog_media_roles_validation"],
  image_to_video: ["catalog_media_roles_validation"],
  video_to_video: ["video_reference", "catalog_media_roles_validation"],
  speed_priority: ["catalog_mode_validation"],
  budget_priority: ["catalog_cost_validation"],
  native_speech: ["approved_text", "approved_voice", "speech_review"],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeFeature(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase("en-US")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function canonicalFeature(value: string): { value: string; known: boolean } {
  const normalized = normalizeFeature(value);
  if (!normalized) return { value: "", known: false };
  const canonical = FEATURE_ALIASES[normalized] ?? normalized;
  return { value: canonical, known: FEATURE_SET.has(canonical) };
}

function truthyText(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function addPerformanceSignals(
  performance: ShotRoutingInput["performance"],
  features: Set<string>,
): boolean {
  if (performance === true) {
    features.add("human_performance");
    return false;
  }
  const tokens = new Set<string>();
  if (typeof performance === "string") {
    const phrase = normalizeFeature(performance);
    if (phrase) tokens.add(phrase);
    for (const token of phrase.split("_")) if (token) tokens.add(token);
  } else if (isRecord(performance)) {
    const visited = new WeakSet<object>();
    const visit = (value: Record<string, unknown>, depth: number): void => {
      if (depth > 3 || visited.has(value)) return;
      visited.add(value);
      for (const [key, child] of Object.entries(value)) {
        if (
          child === false ||
          child === null ||
          child === undefined ||
          child === ""
        ) {
          continue;
        }
        tokens.add(normalizeFeature(key));
        if (typeof child === "string") {
          const phrase = normalizeFeature(child);
          if (phrase) tokens.add(phrase);
          for (const token of phrase.split("_")) if (token) tokens.add(token);
        } else if (isRecord(child)) {
          visit(child, depth + 1);
        }
      }
    };
    visit(performance, 0);
  }

  const has = (...values: string[]) =>
    values.some((value) => tokens.has(value));
  if (
    has(
      "human",
      "actor",
      "acting",
      "performance",
      "directed",
      "directed_performance",
    )
  ) {
    features.add("human_performance");
  }
  if (
    has(
      "facial",
      "face",
      "expression",
      "facial_performance",
      "facial_expression",
    )
  ) {
    features.add("facial_performance");
    features.add("human_performance");
  }
  if (
    has(
      "body",
      "full_body",
      "action",
      "movement",
      "dance",
      "complex_body_motion",
    )
  ) {
    features.add("complex_body_motion");
    features.add("human_performance");
  }
  if (has("lip_sync", "lipsync", "mouth", "lip_sync_critical")) {
    features.add("lip_sync_critical");
    features.add("facial_performance");
    features.add("human_performance");
  }
  return has(
    "capture",
    "performance_capture",
    "directed",
    "directed_performance",
  );
}

export function inferShotFeatures(
  shot: ShotRoutingInput,
): ShotFeatureInference {
  if (typeof shot !== "object" || shot === null || Array.isArray(shot)) {
    throw new InvalidProviderRequestError(
      "shot deve ser um objeto estrutural.",
    );
  }
  if (shot.features !== undefined && !Array.isArray(shot.features)) {
    throw new InvalidProviderRequestError(
      "shot.features deve ser uma lista de textos.",
    );
  }
  const features = new Set<string>();
  const unknownFeatures = new Set<string>();
  for (const raw of shot.features ?? []) {
    if (typeof raw !== "string") {
      throw new InvalidProviderRequestError(
        "shot.features deve conter apenas textos.",
      );
    }
    const canonical = canonicalFeature(raw);
    if (!canonical.value) continue;
    if (canonical.known) features.add(canonical.value);
    else unknownFeatures.add(canonical.value);
  }

  if (shot.dialogue === true || truthyText(shot.dialogue)) {
    features.add("dialogue");
  }
  // Every other configured model stops at 15 s; above 30 s the shot must be split.
  if (
    typeof shot.duration === "number" &&
    shot.duration > 15 &&
    shot.duration <= 30
  ) {
    features.add("long_take");
  }
  const hasPersonId = truthyText(shot.person_id);
  if (hasPersonId) {
    features.add("character_consistency");
  }
  if (
    shot.real_person_identity === true ||
    (shot.real_person_identity === undefined && hasPersonId)
  ) {
    features.add("real_person_identity");
    features.add("character_consistency");
  }
  if (truthyText(shot.voice_profile_id)) {
    features.add("voice_clone_required");
  }
  const inferredCapture = addPerformanceSignals(shot.performance, features);
  const performanceCaptureRequired =
    shot.performance_capture_required ?? inferredCapture;
  if (performanceCaptureRequired) features.add("human_performance");

  const diagnostics = [...unknownFeatures].map(
    (feature) => `Feature desconhecida ignorada pelo roteador: ${feature}.`,
  );
  if (
    features.has("voice_clone_required") &&
    !truthyText(shot.voice_profile_id)
  ) {
    diagnostics.push(
      "voice_clone_required informado sem voice_profile_id; voice_profile permanece pre-requisito.",
    );
  }
  if (features.has("real_person_identity") && !truthyText(shot.person_id)) {
    diagnostics.push(
      "real_person_identity informado sem person_id; referencia de identidade aprovada permanece obrigatoria.",
    );
  }

  return {
    features: [...features],
    unknownFeatures: [...unknownFeatures],
    diagnostics,
    performance_capture_required: performanceCaptureRequired,
  };
}

function assertConfig(value: unknown): asserts value is ModelsConfig {
  if (!isRecord(value) || !isRecord(value.providers)) {
    throw new InvalidProviderRequestError(
      "config/models.yaml precisa conter o mapa providers.",
    );
  }
  for (const [name, provider] of Object.entries(value.providers)) {
    if (!isRecord(provider) || typeof provider.enabled !== "boolean") {
      throw new InvalidProviderRequestError(
        `Provider ${name} precisa declarar enabled.`,
      );
    }
    if (provider.models !== undefined && !isRecord(provider.models)) {
      throw new InvalidProviderRequestError(
        `Provider ${name} possui models invalido.`,
      );
    }
  }
}

export async function loadModelsConfig(
  path = DEFAULT_CONFIG_PATH,
): Promise<ModelsConfig> {
  const source = await readFile(path, "utf8");
  const parsed = YAML.parse(source) as unknown;
  assertConfig(parsed);
  return parsed;
}

/** Alias kept singular for callers that use "model config" terminology. */
export const loadModelConfig = loadModelsConfig;

function affinityFor(model: ModelRouteConfig): Map<string, number> {
  const affinity = new Map<string, number>();
  for (const [raw, weight] of Object.entries(model.affinity ?? {})) {
    if (!Number.isFinite(weight) || weight < 0) continue;
    const feature = canonicalFeature(raw).value;
    if (feature) {
      affinity.set(feature, Math.max(affinity.get(feature) ?? 0, weight));
    }
  }
  for (const raw of model.use_for ?? []) {
    const feature = canonicalFeature(raw).value;
    if (feature && !affinity.has(feature)) affinity.set(feature, 1);
  }
  return affinity;
}

function compareCandidates(a: Candidate, b: Candidate): number {
  return (
    b.score - a.score ||
    Number(b.configuredFallback) - Number(a.configuredFallback) ||
    a.providerPriority - b.providerPriority ||
    a.modelPriority - b.modelPriority ||
    a.model.localeCompare(b.model)
  );
}

function candidateReason(candidate: Candidate, fallback: boolean): string {
  if (fallback) {
    return `Fallback de politica ${candidate.provider}/${candidate.model}: nenhuma afinidade configurada coincidiu; capacidade e parametros exigem validacao no catalogo atual.`;
  }
  const note = candidate.routingNote ? ` ${candidate.routingNote}` : "";
  return `Afinidade de politica ${candidate.provider}/${candidate.model} para: ${candidate.matchedFeatures.join(", ")}.${note} Esta escolha nao garante capacidade do provider; valide o catalogo atual.`;
}

function featurePrerequisites(
  features: readonly string[],
  capture: boolean,
): string[] {
  const prerequisites = new Set<string>(["catalog_model_validation"]);
  for (const feature of features) {
    for (const prerequisite of FEATURE_PREREQUISITES[
      feature as KnownRoutingFeature
    ] ?? []) {
      prerequisites.add(prerequisite);
    }
  }
  if (capture) prerequisites.add("performance_capture");
  return [...prerequisites];
}

function heuristicConfidence(
  selected: Candidate,
  second: Candidate | undefined,
): number {
  if (selected.score <= 0) return 0.2;
  const strength = Math.min(selected.score / 12, 1);
  const margin = second
    ? Math.max(0, selected.score - Math.max(0, second.score)) /
      Math.max(selected.score, 1)
    : 1;
  return Number(
    Math.min(0.95, 0.35 + strength * 0.35 + margin * 0.25).toFixed(3),
  );
}

async function chooseFromInference(
  inference: ShotFeatureInference,
  config?: ModelsConfig,
): Promise<ModelChoice> {
  const activeConfig = config ?? (await loadModelsConfig());
  assertConfig(activeConfig);
  const candidates: Candidate[] = [];

  for (const [providerName, provider] of Object.entries(
    activeConfig.providers,
  )) {
    if (!provider.enabled) continue;
    for (const [configuredName, model] of Object.entries(
      provider.models ?? {},
    )) {
      if (model.enabled === false || model.routable === false) continue;
      if (
        model.requires_any?.length &&
        !model.requires_any.some((feature) =>
          inference.features.includes(canonicalFeature(feature).value),
        )
      )
        continue;
      const affinity = affinityFor(model);
      const avoids = new Set(
        (model.avoid_for ?? []).map(
          (feature) => canonicalFeature(feature).value,
        ),
      );
      const matchedFeatures = inference.features.filter(
        (feature) => (affinity.get(feature) ?? 0) > 0,
      );
      const scoringGroups = new Map<string, number>();
      for (const feature of matchedFeatures) {
        const group =
          feature === "image_to_video" || feature === "reference_heavy"
            ? "reference_input"
            : feature;
        scoringGroups.set(
          group,
          Math.max(scoringGroups.get(group) ?? 0, affinity.get(feature) ?? 0),
        );
      }
      const positiveScore = [...scoringGroups.values()].reduce(
        (score, weight) => score + weight,
        0,
      );
      const conflicts = inference.features.filter((feature) =>
        avoids.has(feature),
      );
      candidates.push({
        provider: providerName,
        model: model.id ?? configuredName,
        matchedFeatures,
        score: positiveScore - conflicts.length * 10,
        configuredFallback: model.fallback === true,
        providerPriority: provider.priority ?? 100,
        modelPriority: model.priority ?? 100,
        routingNote: model.routing_note,
        prerequisites: model.prerequisites ?? [],
      });
    }
  }

  if (candidates.length === 0) {
    throw new InvalidProviderRequestError(
      "Nenhum modelo habilitado foi encontrado em config/models.yaml.",
    );
  }

  candidates.sort(compareCandidates);
  const distinct = new Map<string, Candidate>();
  for (const candidate of candidates) {
    const key = `${candidate.provider}\u0000${candidate.model}`;
    if (!distinct.has(key)) distinct.set(key, candidate);
  }
  const ranked = [...distinct.values()].sort(compareCandidates);
  const selected = ranked[0]!;
  const usedFallback = selected.score <= 0;
  const prerequisites = new Set([
    ...featurePrerequisites(
      inference.features,
      inference.performance_capture_required,
    ),
    ...selected.prerequisites,
  ]);
  const diagnostics = [
    ...inference.diagnostics,
    "Confidence e uma heuristica de afinidade de politica, nao uma probabilidade calibrada.",
    "Roteamento nao garante suporte do provider; valide modelo, parametros, midias e creditos no catalogo atual.",
  ];
  if (inference.features.includes("budget_priority")) {
    diagnostics.push(
      "budget_priority nao estima preco; exige catalog_cost_validation antes da cotacao.",
    );
  }
  if (
    inference.features.includes("video_to_video") &&
    selected.model === "kling3_0"
  ) {
    diagnostics.push(
      "Rota Kling para video_to_video e afinidade legada de politica; o schema observado nao declarou entrada direta de video. Valide a ferramenta/modelo adequado antes do dispatch.",
    );
  }
  if (usedFallback) {
    diagnostics.push(
      "Nenhuma afinidade configurada coincidiu; o fallback nao comprova adequacao ao shot.",
    );
  }

  return {
    provider: selected.provider,
    model: selected.model,
    matchedFeatures: selected.matchedFeatures,
    score: selected.score,
    fallback: usedFallback,
    reason: candidateReason(selected, usedFallback),
    confidence: heuristicConfidence(selected, ranked[1]),
    alternatives: ranked.slice(1).map((candidate) => ({
      provider: candidate.provider,
      model: candidate.model,
      score: candidate.score,
      matchedFeatures: candidate.matchedFeatures,
      reason: candidateReason(candidate, candidate.score <= 0),
    })),
    prerequisites: [...prerequisites],
    performance_capture_required: inference.performance_capture_required,
    features: inference.features,
    unknownFeatures: inference.unknownFeatures,
    diagnostics,
  };
}

/** Legacy entry point retained for existing shot-list callers. */
export async function chooseModel(
  shotFeatures: string[],
  config?: ModelsConfig,
): Promise<ModelChoice> {
  if (
    !Array.isArray(shotFeatures) ||
    shotFeatures.some((feature) => typeof feature !== "string")
  ) {
    throw new InvalidProviderRequestError(
      "shotFeatures deve ser uma lista de textos.",
    );
  }
  return chooseFromInference(
    inferShotFeatures({ features: shotFeatures }),
    config,
  );
}

export async function chooseShotModel(
  shot: ShotRoutingInput,
  config?: ModelsConfig,
): Promise<ModelChoice> {
  return chooseFromInference(inferShotFeatures(shot), config);
}

/** Applies a production-wide model preference. It never falls back silently:
 * an incompatible shot is an error for the Director to resolve. */
export async function choosePreferredModel(
  shot: ShotRoutingInput & { id?: string },
  preferredModel: string,
  aspectRatios: readonly string[],
  config?: ModelsConfig,
): Promise<ModelChoice> {
  const activeConfig = config ?? (await loadModelsConfig());
  const automatic = await chooseShotModel(shot, activeConfig);
  const found = await findModel(preferredModel, activeConfig);
  if (!found)
    throw new InvalidProviderRequestError(
      `Modelo preferido ${preferredModel} nao esta habilitado para roteamento.`,
    );
  const limits = found.model.constraints?.duration_seconds;
  const duration = Math.max(
    Math.ceil(shot.duration ?? limits?.min ?? 1),
    limits?.min ?? 1,
  );
  for (const aspectRatio of aspectRatios) {
    const { valid, issues } = await validateModelRequest(
      { model: preferredModel, duration, aspectRatio },
      activeConfig,
    );
    if (!valid)
      throw new InvalidProviderRequestError(
        `${shot.id ?? "Shot"} incompativel com o modelo preferido: ${issues.join(" ")}`,
      );
  }
  if (
    automatic.provider === found.provider &&
    automatic.model === preferredModel
  )
    return automatic;
  const affinity = affinityFor(found.model);
  return {
    ...automatic,
    provider: found.provider,
    model: preferredModel,
    matchedFeatures: automatic.features.filter((f) => affinity.has(f)),
    fallback: false,
    reason: `Modelo preferido da producao. A rota automatica seria ${automatic.provider}/${automatic.model}. Valide o catalogo atual.`,
    alternatives: [
      {
        provider: automatic.provider,
        model: automatic.model,
        score: automatic.score,
        matchedFeatures: automatic.matchedFeatures,
        reason: automatic.reason,
      },
      ...automatic.alternatives.filter((a) => a.model !== preferredModel),
    ],
    prerequisites: [
      ...new Set([
        ...featurePrerequisites(
          automatic.features,
          automatic.performance_capture_required,
        ),
        ...(found.model.prerequisites ?? []),
      ]),
    ],
  };
}

export async function findModel(
  modelId: string,
  config?: ModelsConfig,
): Promise<{ provider: string; model: ModelRouteConfig } | undefined> {
  const activeConfig = config ?? (await loadModelsConfig());
  for (const [provider, entry] of Object.entries(activeConfig.providers)) {
    if (!entry.enabled) continue;
    for (const [name, model] of Object.entries(entry.models ?? {}))
      if (
        model.enabled !== false &&
        model.routable !== false &&
        (model.id ?? name) === modelId
      )
        return { provider, model };
  }
  return undefined;
}

export async function validateModelRequest(
  request: ModelRequest,
  config?: ModelsConfig,
): Promise<ModelRequestValidation> {
  const activeConfig = config ?? (await loadModelsConfig());
  assertConfig(activeConfig);
  const issues: string[] = [];
  const matches: ModelRouteConfig[] = [];
  for (const provider of Object.values(activeConfig.providers)) {
    if (!provider.enabled) continue;
    for (const [configuredName, model] of Object.entries(
      provider.models ?? {},
    )) {
      if (model.enabled === false || model.routable === false) continue;
      if ((model.id ?? configuredName) === request.model) matches.push(model);
    }
  }
  if (matches.length === 0) {
    return {
      valid: false,
      issues: [`Modelo ${request.model} nao esta habilitado para roteamento.`],
    };
  }
  if (!Number.isFinite(request.duration) || request.duration <= 0) {
    issues.push("duration deve ser positiva.");
  }
  const durationConstraint = matches.find(
    (model) => model.constraints?.duration_seconds,
  )?.constraints?.duration_seconds;
  if (
    durationConstraint &&
    (request.duration < durationConstraint.min ||
      request.duration > durationConstraint.max)
  ) {
    issues.push(
      `Modelo ${request.model} aceita duracao de ${durationConstraint.min} a ${durationConstraint.max} segundos.`,
    );
  }
  const aspectRatios = matches.find((model) => model.constraints?.aspect_ratios)
    ?.constraints?.aspect_ratios;
  if (aspectRatios && !aspectRatios.includes(request.aspectRatio)) {
    issues.push(
      `Modelo ${request.model} nao aceita aspect ratio ${request.aspectRatio}.`,
    );
  }
  return { valid: issues.length === 0, issues };
}

export async function assertModelRequest(
  request: ModelRequest,
  config?: ModelsConfig,
): Promise<void> {
  const validation = await validateModelRequest(request, config);
  if (!validation.valid) {
    throw new InvalidProviderRequestError(validation.issues.join(" "));
  }
}
