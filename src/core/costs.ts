import {
  assertNativeSpeechRequest,
  assertPrepared,
  hasValidPreparationApproval,
  latestPreparation,
  preparationIssues,
  routeShot,
} from "./preparation.js";
import {
  assertModelRequest,
  inferShotFeatures,
} from "../providers/model-router.js";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { z } from "zod";
import {
  Store,
  fingerprint,
  now,
  event,
  costTotals,
  safePath,
  exclusiveWrite,
  saveArtifact,
  verifyArtifacts,
} from "./storage.js";
import {
  currentStage,
  finishStage,
  requireStage,
  inputFingerprint,
} from "./workflow.js";
import { artifactAt, materialPath } from "./preproduction-costs.js";
import {
  LIP_SYNC_CREDITS,
  LIP_SYNC_MODEL,
  LIP_SYNC_WEB_MODEL,
  PERFORMANCE_VIDEO_CREDITS,
  PERFORMANCE_VIDEO_MODEL,
  PRODUCTION_CREDIT_PROVIDER,
  PRODUCTION_CREDIT_TRANSPORT,
  PRODUCTION_WEB_TRANSPORT,
  PRODUCTION_MAX_CREDITS,
  isProductionCreditAction,
  lipSyncConditionSchema,
  lipSyncParamsSchema,
  lipSyncWebParamsSchema,
  performanceDirectionPlanSchema,
  performanceVideoParamsSchema,
  type ProductionCreditAction,
  type ProductionOperation,
  type ProductionSourceRole,
  type ScopedProductionAuthorization,
} from "./production-costs.schema.js";
import type {
  MonetaryPaidAction,
  PaidAction,
  ProjectState,
  Shot,
} from "./schema.js";
import { probe } from "../media/ffmpeg.js";

export function variationUsage(s: ProjectState, shotId: string): number {
  const allActions = s.costs.filter((c) => c.shotId === shotId);
  const actions = allActions.filter(
    (c) =>
      (!isProductionCreditAction(c) ||
        (c.operation === "performance_video" &&
          (c.status !== "settled" || !!c.claimedAt))) &&
      ["reserved", "submitted", "unknown", "settled"].includes(c.status),
  );
  const jobs = new Set(allActions.map((a) => a.jobId).filter(Boolean));
  return (
    actions.length +
    (s.shots
      .find((x) => x.id === shotId)
      ?.takes.filter(
        (t) =>
          !t.derivedFrom &&
          (t.source !== "higgsfield" || !t.jobId || !jobs.has(t.jobId)),
      ).length ?? 0)
  );
}
function get(s: ProjectState, id: string): PaidAction {
  const a = s.costs.find((c) => c.id === id);
  if (!a) throw Error("Ação paga não encontrada.");
  return a;
}
function moneyAction(action: PaidAction): asserts action is MonetaryPaidAction {
  if (isProductionCreditAction(action))
    throw Error("Ação em créditos exige conciliação em créditos.");
}
function liveFingerprint(s: ProjectState, a: MonetaryPaidAction): string {
  return fingerprint({
    shotId: a.shotId,
    kind: a.kind,
    params: a.params,
    amountMinor: a.amountMinor,
    currency: a.currency,
    credits: a.credits,
    ...(a.voiceSource ? { voiceSource: a.voiceSource } : {}),
    inputs: inputFingerprint(s, "generation"),
  });
}
const paramsSchema = z
  .object({
    model: z.string().min(1),
    prompt: z.string().min(1),
    duration: z.number().int().positive(),
    aspect_ratio: z.enum(["16:9", "9:16", "1:1"]),
    count: z.literal(1).default(1),
    generate_audio: z.boolean().optional(),
    medias: z
      .array(
        z.object({
          role: z.enum([
            "image",
            "start_image",
            "end_image",
            "video",
            "audio",
            "ref_element",
            "image_references",
            "video_references",
            "audio_references",
          ]),
          value: z.string().uuid(),
        }),
      )
      .optional(),
  })
  .strict();

const productionQuoteReceiptSchema = z.union([
  z
    .object({
      provider: z.literal(PRODUCTION_CREDIT_PROVIDER),
      operation: z.literal("performance_video"),
      model: z.literal(PERFORMANCE_VIDEO_MODEL),
      duration_seconds: z.literal(10),
      resolution: z.literal("1080p"),
      aspect_ratio: z.literal("9:16"),
      count: z.literal(1),
      credits_exact: z.literal(PERFORMANCE_VIDEO_CREDITS),
      observedAt: z.iso.datetime(),
      evidence: z.string().trim().min(1).max(4_000),
    })
    .strict(),
  z
    .object({
      provider: z.literal(PRODUCTION_CREDIT_PROVIDER),
      operation: z.literal("lip_sync"),
      model: z.literal(LIP_SYNC_MODEL),
      duration_seconds: z.literal(10),
      count: z.literal(1),
      sync_mode: z.literal("silence"),
      credits_exact: z.literal(LIP_SYNC_CREDITS),
      observedAt: z.iso.datetime(),
      evidence: z.string().trim().min(1).max(4_000),
    })
    .strict(),
  z
    .object({
      provider: z.literal(PRODUCTION_CREDIT_PROVIDER),
      transport: z.literal(PRODUCTION_WEB_TRANSPORT),
      operation: z.literal("lip_sync"),
      model: z.literal(LIP_SYNC_WEB_MODEL),
      duration_seconds: z.literal(10),
      credits_exact: z.number().int().positive().max(LIP_SYNC_CREDITS),
      observedAt: z.iso.datetime(),
      evidence: z.string().trim().min(1).max(4_000),
    })
    .strict(),
]);
const webSyncDerivationSchema = z
  .object({
    kind: z.literal("h264_240_frame_conform"),
    source: z
      .object({
        path: z.string().min(1),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict(),
    output: z
      .object({
        path: z.string().min(1),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict(),
    frames: z.literal(240),
    fps: z.literal(24),
    duration_seconds: z.literal(10),
    video_codec: z.literal("h264"),
    retimed: z.literal(false),
  })
  .strict();
const productionReconciliationReceiptSchema = z
  .object({
    actionId: z.uuid(),
    provider: z.literal(PRODUCTION_CREDIT_PROVIDER),
    operation: z.enum(["performance_video", "lip_sync"]),
    outcome: z.enum(["completed", "failed", "not_submitted"]),
    actualCredits: z.number().int().nonnegative().safe(),
    jobId: z.string().trim().min(1).max(500).optional(),
    note: z.string().trim().min(1).max(4_000),
    evidence: z.string().trim().min(1).max(4_000),
  })
  .strict()
  .superRefine((receipt, ctx) => {
    if (receipt.outcome === "completed" && !receipt.jobId)
      ctx.addIssue({
        code: "custom",
        path: ["jobId"],
        message: "Resultado completed exige jobId.",
      });
    if (
      receipt.outcome === "not_submitted" &&
      (receipt.actualCredits !== 0 || receipt.jobId)
    )
      ctx.addIssue({
        code: "custom",
        path: ["outcome"],
        message: "not_submitted exige zero créditos e ausência de jobId.",
      });
  });
const sourceBindingEntrySchema = z
  .object({
    path: z.string().min(1),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    mediaId: z.uuid(),
    role: z.enum(["start_image", "end_image", "image", "audio"]),
  })
  .strict();
const sourceBindingSchema = z.union([
  z.array(sourceBindingEntrySchema).length(9),
  z.object({ assets: z.array(sourceBindingEntrySchema).length(9) }).strict(),
]);

async function readSourceBinding(dir: string, relative: string) {
  const parsed = sourceBindingSchema.parse(await readStructured(dir, relative));
  return Array.isArray(parsed) ? parsed : parsed.assets;
}

function requireProductionAuthorization(
  s: ProjectState,
  shotId?: string,
  scopeId?: string,
): ScopedProductionAuthorization {
  const authorizations =
    s.productionAuthorizations ??
    (s.scopedProductionAuthorization ? [s.scopedProductionAuthorization] : []);
  const authorization = scopeId
    ? authorizations.find((candidate) => candidate.scopeId === scopeId)
    : authorizations.length === 1
      ? authorizations[0]
      : undefined;
  if (
    !authorization ||
    authorization.kind !== "spoken_video_phase_b" ||
    authorization.provider !== PRODUCTION_CREDIT_PROVIDER ||
    authorization.transport !== PRODUCTION_CREDIT_TRANSPORT ||
    (authorization.maxCredits !== PERFORMANCE_VIDEO_CREDITS &&
      authorization.maxCredits !== PRODUCTION_MAX_CREDITS) ||
    authorization.performanceVideo.maxCredits !== PERFORMANCE_VIDEO_CREDITS ||
    authorization.performanceVideo.maxAttempts !== 1 ||
    authorization.lipSync.maxCredits !== LIP_SYNC_CREDITS ||
    authorization.lipSync.maxAttempts !== 1 ||
    authorization.autoRegenerate !== false ||
    (shotId !== undefined && authorization.shotId !== shotId)
  )
    throw Error(
      "Autorização scoped para um Seedance 2.5 e no máximo um sync_so é obrigatória.",
    );
  return authorization;
}

function creditFingerprint(
  s: ProjectState,
  action: ProductionCreditAction,
): string {
  return fingerprint({
    authorization: requireProductionAuthorization(
      s,
      action.shotId,
      action.scopeId,
    ),
    generationInputs: inputFingerprint(s, "generation"),
    action: {
      shotId: action.shotId,
      kind: action.kind,
      costBasis: action.costBasis,
      scopeId: action.scopeId,
      provider: action.provider,
      transport: action.transport,
      operation: action.operation,
      params: action.params,
      sourceArtifacts: action.sourceArtifacts.map((source) => ({
        role: source.role,
        remoteId: source.remoteId,
        path: source.artifact.path,
        sha256: source.artifact.sha256,
      })),
      quoteEvidence: {
        path: action.quoteEvidence.path,
        sha256: action.quoteEvidence.sha256,
      },
      quotedCredits: action.quotedCredits,
      ...(action.operation === "performance_video"
        ? {
            directionArtifact: {
              path: action.directionArtifact.path,
              sha256: action.directionArtifact.sha256,
            },
          }
        : {
            conditionArtifact: {
              path: action.conditionArtifact.path,
              sha256: action.conditionArtifact.sha256,
            },
            performanceActionId: action.performanceActionId,
            ...(action.derivationArtifact
              ? {
                  derivationArtifact: {
                    path: action.derivationArtifact.path,
                    sha256: action.derivationArtifact.sha256,
                  },
                }
              : {}),
          }),
    },
  });
}

async function readStructured(dir: string, relative: string): Promise<unknown> {
  const raw = await readFile(
    await safePath(dir, materialPath(relative)),
    "utf8",
  );
  try {
    return JSON.parse(raw);
  } catch {
    return parse(raw);
  }
}

function assertSourceMapping(action: ProductionCreditAction): void {
  if (action.params.medias.length !== action.sourceArtifacts.length)
    throw Error("Cada UUID remoto exige exatamente uma fonte local.");
  for (let index = 0; index < action.sourceArtifacts.length; index++) {
    const source = action.sourceArtifacts[index]!;
    const remote = action.params.medias[index]!;
    if (source.role !== remote.role || source.remoteId !== remote.value)
      throw Error("Mapeamento local/remoto diverge dos parâmetros.");
  }
}

async function assertCreditPrepared(
  s: ProjectState,
  dir: string,
  shot: Shot,
  action: ProductionCreditAction,
): Promise<void> {
  if (s.config.preparation?.speech_order === "video_first")
    throw Error(
      "Produção em créditos da Fase B exige speech_order voice_first.",
    );
  if (s.config.preparation?.speech_render === "native")
    throw Error(
      "Produção em créditos da Fase B usa lip sync; fala nativa segue o fluxo quote.",
    );
  const through =
    action.operation === "performance_video" ? "performance" : "lip_sync";
  const issues = await preparationIssues(s, dir, shot, through);
  if (issues.length)
    throw Error(`Pré-requisitos pendentes: ${issues.join("; ")}`);
  const voice = latestPreparation(s, shot.id, "voice");
  if (!hasValidPreparationApproval(voice))
    throw Error("A voz precisa de aprovação humana vigente.");
  assertSourceMapping(action);
  const sourceByRole = (role: ProductionSourceRole) =>
    action.sourceArtifacts.find((source) => source.role === role)?.artifact;
  const voiceAudio = sourceByRole("audio");
  if (
    !voiceAudio ||
    !voice?.dependencies.some(
      (artifact) =>
        artifact.path === voiceAudio.path &&
        artifact.sha256 === voiceAudio.sha256,
    )
  )
    throw Error("O áudio remoto precisa corresponder à voz aprovada.");
  if (action.operation === "performance_video") {
    const authorization = requireProductionAuthorization(
      s,
      action.shotId,
      action.scopeId,
    );
    const roles = action.params.medias.map((media) => media.role);
    if (
      authorization.sourceProfile === "start_pose"
        ? roles.filter((role) => role === "start_image").length !== 1 ||
          roles.filter((role) => role === "end_image").length !== 0 ||
          roles.filter((role) => role === "image").length !== 7 ||
          roles.filter((role) => role === "audio").length !== 1
        : roles.filter((role) => role === "start_image").length !== 1 ||
          roles.filter((role) => role === "end_image").length !== 1 ||
          roles.filter((role) => role === "image").length !== 6 ||
          roles.filter((role) => role === "audio").length !== 1
    )
      throw Error("Contrato de fontes diverge do perfil autorizado.");
    const binding = await readSourceBinding(
      dir,
      authorization.sourceBindingArtifact.path,
    );
    const bound = binding.map((entry) => ({
      role: entry.role,
      remoteId: entry.mediaId,
      path: entry.path,
      sha256: entry.sha256,
    }));
    const requested = action.sourceArtifacts.map((entry) => ({
      role: entry.role,
      remoteId: entry.remoteId,
      path: entry.artifact.path,
      sha256: entry.artifact.sha256,
    }));
    if (authorization.sourceProfile !== "start_pose") {
      bound.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      requested.sort((a, b) =>
        JSON.stringify(a).localeCompare(JSON.stringify(b)),
      );
    }
    if (JSON.stringify(bound) !== JSON.stringify(requested))
      throw Error(
        "Fontes da chamada divergem do mapa explicitamente aprovado.",
      );
    const preparedArtifacts = [
      ...Object.values(s.stages)
        .flatMap((stage) => stage.artifacts)
        .filter((artifact) => artifact.kind === "media"),
      ...(s.people ?? []).flatMap((entry) => [
        entry.artifact,
        ...entry.references,
      ]),
      ...(s.voice_profiles ?? []).flatMap((entry) => [
        entry.artifact,
        ...entry.references,
      ]),
      ...(s.preparations ?? [])
        .filter((record) => record.shotId === shot.id && !record.invalidated)
        .flatMap((record) => [record.artifact, ...record.dependencies]),
      ...(s.keyframeCosts ?? []).flatMap((entry) =>
        entry.status === "settled" && entry.outputArtifact
          ? [entry.outputArtifact]
          : [],
      ),
    ];
    for (const source of action.sourceArtifacts.filter(
      (entry) => entry.role !== "audio",
    ))
      if (
        !preparedArtifacts.some(
          (artifact) =>
            artifact.path === source.artifact.path &&
            artifact.sha256 === source.artifact.sha256,
        )
      )
        throw Error(
          `Fonte visual não pertence aos artefatos aprovados: ${source.artifact.path}`,
        );
    const direction = performanceDirectionPlanSchema.parse(
      await readStructured(dir, action.directionArtifact.path),
    );
    if (
      direction.shot_id !== shot.id ||
      (shot.person_id && direction.person_id !== shot.person_id)
    )
      throw Error("Plano de direção diverge da pessoa ou do shot.");
    if (
      inferShotFeatures(shot).performance_capture_required &&
      (!direction.performance_capture.enabled ||
        !direction.performance_capture.references.length)
    )
      throw Error(
        "O shot exige performance capture habilitada e referenciada.",
      );
    for (const reference of direction.performance_capture.references)
      if (
        !action.sourceArtifacts.some(
          (source) => source.artifact.path === reference,
        )
      )
        throw Error(
          "Referência do plano de direção não está vinculada à ação.",
        );
    return;
  }
  const performance = latestPreparation(s, shot.id, "performance");
  if (!performance)
    throw Error("A performance real precisa estar registrada e revisada.");
  const base = s.costs.find(
    (candidate): candidate is ProductionCreditAction =>
      isProductionCreditAction(candidate) &&
      candidate.scopeId === action.scopeId &&
      candidate.shotId === action.shotId &&
      candidate.operation === "performance_video" &&
      candidate.id === action.performanceActionId,
  );
  if (
    !base ||
    base.status !== "settled" ||
    base.reconciliationOutcome !== "completed" ||
    !base.outputArtifact
  )
    throw Error("sync_so exige vídeo-base concluído e conciliado.");
  const video = sourceByRole("video");
  if (!video) throw Error("Lip sync exige vídeo de entrada vinculado.");
  if (action.transport === PRODUCTION_WEB_TRANSPORT) {
    if (!action.derivationArtifact)
      throw Error("Sync web exige manifesto de derivação do vídeo-base.");
    const derivation = webSyncDerivationSchema.parse(
      await readStructured(dir, action.derivationArtifact.path),
    );
    if (
      derivation.source.path !== base.outputArtifact.path ||
      derivation.source.sha256 !== base.outputArtifact.sha256 ||
      derivation.output.path !== video.path ||
      derivation.output.sha256 !== video.sha256 ||
      !performance.dependencies.some(
        (artifact) =>
          artifact.path === base.outputArtifact!.path &&
          artifact.sha256 === base.outputArtifact!.sha256,
      )
    )
      throw Error("Derivação web não corresponde ao vídeo-base conciliado.");
    const conformed = await probe(
      await safePath(dir, materialPath(video.path)),
    );
    if (
      conformed.videoCodec !== "h264" ||
      conformed.fps !== 24 ||
      Math.abs(conformed.duration - 10) > 0.001
    )
      throw Error("Vídeo conformado do sync web precisa ser H.264 e 10.000s.");
  } else if (
    video.path !== base.outputArtifact.path ||
    video.sha256 !== base.outputArtifact.sha256 ||
    !performance.dependencies.some(
      (artifact) =>
        artifact.path === video.path && artifact.sha256 === video.sha256,
    )
  )
    throw Error("sync_so exige a performance real produzida pelo vídeo-base.");
  const condition = lipSyncConditionSchema.parse(
    await readStructured(dir, action.conditionArtifact.path),
  );
  if (
    condition.shotId !== action.shotId ||
    condition.performanceActionId !== action.performanceActionId
  )
    throw Error("QC de necessidade de lip sync diverge da ação.");
}

async function verifyCreditAction(
  s: ProjectState,
  dir: string,
  action: ProductionCreditAction,
): Promise<void> {
  requireStage(s, "generation");
  requireProductionAuthorization(s, action.shotId, action.scopeId);
  await verifyArtifacts(dir, s);
  const shot = s.shots.find((candidate) => candidate.id === action.shotId);
  if (!shot) throw Error("Shot inexistente.");
  const quote = productionQuoteReceiptSchema.parse(
    await readStructured(dir, action.quoteEvidence.path),
  );
  if (
    quote.operation !== action.operation ||
    quote.credits_exact !== action.quotedCredits ||
    quote.model !== action.params.model
  )
    throw Error("Evidência de cotação diverge da ação.");
  await assertCreditPrepared(s, dir, shot, action);
  if (action.fingerprint !== creditFingerprint(s, action))
    throw Error("Cotação em créditos invalidada por mudança de entradas.");
}

export function productionCreditTotals(s: ProjectState): {
  unit: "credits";
  authorized: number;
  settled: number;
  reserved: number;
  available: number;
  attemptsConsumed: Record<ProductionOperation, number>;
} {
  const actions = s.costs.filter(isProductionCreditAction);
  const authorizations =
    s.productionAuthorizations ??
    (s.scopedProductionAuthorization ? [s.scopedProductionAuthorization] : []);
  const authorized = authorizations.reduce(
    (sum, authorization) => sum + authorization.maxCredits,
    0,
  );
  const settled = actions
    .filter((action) => action.status === "settled")
    .reduce((sum, action) => sum + (action.actualCredits ?? 0), 0);
  const reserved = actions
    .filter((action) =>
      ["reserved", "submitted", "unknown"].includes(action.status),
    )
    .reduce((sum, action) => sum + action.quotedCredits, 0);
  return {
    unit: "credits",
    authorized,
    settled,
    reserved,
    available: Math.max(0, authorized - settled - reserved),
    attemptsConsumed: {
      performance_video: actions.filter(
        (action) =>
          action.operation === "performance_video" && !!action.claimedAt,
      ).length,
      lip_sync: actions.filter(
        (action) => action.operation === "lip_sync" && !!action.claimedAt,
      ).length,
    },
  };
}

function productionScopeTotals(s: ProjectState, scopeId: string) {
  const authorization = requireProductionAuthorization(s, undefined, scopeId);
  const actions = s.costs
    .filter(isProductionCreditAction)
    .filter((action) => action.scopeId === scopeId);
  const settled = actions
    .filter((action) => action.status === "settled")
    .reduce((sum, action) => sum + (action.actualCredits ?? 0), 0);
  const reserved = actions
    .filter((action) =>
      ["reserved", "submitted", "unknown"].includes(action.status),
    )
    .reduce((sum, action) => sum + action.quotedCredits, 0);
  return {
    authorization,
    available: Math.max(0, authorization.maxCredits - settled - reserved),
    attemptsConsumed: {
      performance_video: actions.filter(
        (action) =>
          action.operation === "performance_video" && action.claimedAt,
      ).length,
      lip_sync: actions.filter(
        (action) => action.operation === "lip_sync" && action.claimedAt,
      ).length,
    },
  };
}

export async function authorizeProductionCredits(
  store: Store,
  id: string,
  shotId: string,
  by: string,
  reason: string,
  sourceBindingPath: string,
): Promise<ScopedProductionAuthorization> {
  if (!by.trim() || !reason.trim())
    throw Error("Autorização humana exige responsável e motivo.");
  return store.transaction(id, async (s, dir) => {
    const stage = currentStage(s);
    if (
      !(["provider_selection", "generation"] as const).includes(
        stage as "provider_selection" | "generation",
      )
    )
      throw Error(
        "Autorização da Fase B exige provider_selection ou generation.",
      );
    await verifyArtifacts(dir, s);
    const shot = s.shots.find((candidate) => candidate.id === shotId);
    if (!shot) throw Error("Shot inexistente.");
    if (shot.duration !== 10 || !s.config.formats.includes("9:16"))
      throw Error("O escopo autorizado exige shot de 10 segundos em 9:16.");
    if (s.costs.some(isProductionCreditAction))
      throw Error("A autorização da Fase B já possui ações registradas.");
    const sourceBindingArtifact = {
      ...(await artifactAt(dir, sourceBindingPath)),
      executor: "production-credit-ledger",
    };
    const binding = await readSourceBinding(dir, sourceBindingArtifact.path);
    const roles = binding.map((entry) => entry.role);
    if (
      roles.filter((role) => role === "start_image").length !== 1 ||
      roles.filter((role) => role === "end_image").length !== 1 ||
      roles.filter((role) => role === "image").length !== 6 ||
      roles.filter((role) => role === "audio").length !== 1 ||
      new Set(binding.map((entry) => entry.mediaId)).size !== 9
    )
      throw Error(
        "Mapa aprovado precisa conter start, end, seis imagens e áudio.",
      );
    for (const entry of binding) {
      const local = await artifactAt(dir, entry.path);
      if (local.sha256 !== entry.sha256)
        throw Error(`Hash do mapa aprovado diverge: ${entry.path}`);
    }
    const authorization: ScopedProductionAuthorization = {
      kind: "spoken_video_phase_b",
      scopeId: randomUUID(),
      shotId,
      provider: PRODUCTION_CREDIT_PROVIDER,
      transport: PRODUCTION_CREDIT_TRANSPORT,
      performanceVideo: {
        model: PERFORMANCE_VIDEO_MODEL,
        mode: "omni_reference",
        duration: 10,
        resolution: "1080p",
        aspectRatio: "9:16",
        generateAudio: true,
        bitrateMode: "standard",
        count: 1,
        maxCredits: PERFORMANCE_VIDEO_CREDITS,
        maxAttempts: 1,
      },
      lipSync: {
        model: LIP_SYNC_MODEL,
        syncMode: "silence",
        count: 1,
        maxCredits: LIP_SYNC_CREDITS,
        maxAttempts: 1,
      },
      maxCredits: PRODUCTION_MAX_CREDITS,
      autoRegenerate: false,
      sourceBindingArtifact,
      by: by.trim(),
      reason: reason.trim(),
      at: now(),
    };
    s.scopedProductionAuthorization = authorization;
    s.productionAuthorizations = [authorization];
    if (stage === "provider_selection") {
      for (const candidate of s.shots)
        candidate.route = await routeShot(s, candidate);
      shot.route = {
        ...shot.route!,
        provider: PRODUCTION_CREDIT_PROVIDER,
        model: PERFORMANCE_VIDEO_MODEL,
        reason: `${shot.route!.reason} Seleção explícita aprovada para Seedance 2.5 no escopo da Fase B.`,
        prerequisites: [
          ...new Set([
            ...(shot.route!.prerequisites ?? []),
            "catalog_model_validation",
            "scoped_credit_authorization",
          ]),
        ],
      };
      finishStage(
        s,
        "provider_selection",
        [
          await saveArtifact(
            dir,
            "provider_selection",
            JSON.stringify(
              s.shots.map((candidate) => ({
                shot: candidate.id,
                ...candidate.route,
              })),
              null,
              2,
            ),
            "json",
            "06-ai-video-supervisor:approved-override",
            s.config.demo,
            "manifest",
          ),
        ],
        "06-ai-video-supervisor:approved-override",
      );
    } else if (shot.route?.model !== PERFORMANCE_VIDEO_MODEL) {
      throw Error(
        "A seleção de provider já concluída não corresponde a Seedance 2.5; revise provider_selection.",
      );
    }
    event(
      s,
      "production_credits_authorized",
      `${shotId}: Seedance 2.5 120 créditos e no máximo um sync_so 36 créditos; sem regeneração; ${authorization.by}; ${authorization.reason}`,
    );
    return authorization;
  });
}

/** Adds an independently budgeted performance-video variant without mutating
 * the original authorization or its actions. The endpoint pose is one of the
 * seven `image` entries; its meaning is frozen by source order and this scope's
 * `start_pose` profile. */
export async function authorizeProductionVariant(
  store: Store,
  id: string,
  input: {
    shotId: string;
    variantId: string;
    by: string;
    reason: string;
    sourceBindingPath: string;
  },
): Promise<ScopedProductionAuthorization> {
  if (!input.variantId.trim() || !input.by.trim() || !input.reason.trim())
    throw Error("Variante, responsável e motivo são obrigatórios.");
  return store.transaction(id, async (s, dir) => {
    requireStage(s, "generation");
    await verifyArtifacts(dir, s);
    const authorizations =
      s.productionAuthorizations ??
      (s.scopedProductionAuthorization
        ? [s.scopedProductionAuthorization]
        : []);
    if (!authorizations.length)
      throw Error("A variante exige uma autorização-base anterior.");
    if (authorizations.some((a) => a.variantId === input.variantId.trim()))
      throw Error("Identificador de variante já autorizado.");
    const original = authorizations[0]!;
    if (original.shotId !== input.shotId)
      throw Error(
        "A variante precisa pertencer ao mesmo shot da base original.",
      );
    if (
      s.costs.some((action) =>
        ["reserved", "submitted", "unknown"].includes(action.status),
      )
    )
      throw Error(
        "Reconcilie o dispatch pendente antes de autorizar variante.",
      );
    const originalBase = s.costs.find(
      (action): action is ProductionCreditAction =>
        isProductionCreditAction(action) &&
        action.scopeId === original.scopeId &&
        action.operation === "performance_video" &&
        action.status === "settled" &&
        action.reconciliationOutcome === "completed",
    );
    if (!originalBase)
      throw Error(
        "A variante exige o vídeo-base original concluído e conciliado.",
      );
    const shot = s.shots.find((candidate) => candidate.id === input.shotId);
    if (!shot || shot.duration !== 10 || !s.config.formats.includes("9:16"))
      throw Error("O escopo autorizado exige shot de 10 segundos em 9:16.");
    const sourceBindingArtifact = {
      ...(await artifactAt(dir, input.sourceBindingPath)),
      executor: "production-credit-ledger",
    };
    const binding = await readSourceBinding(dir, sourceBindingArtifact.path);
    const roles = binding.map((entry) => entry.role);
    if (
      roles.filter((role) => role === "start_image").length !== 1 ||
      roles.filter((role) => role === "end_image").length !== 0 ||
      roles.filter((role) => role === "image").length !== 7 ||
      roles.filter((role) => role === "audio").length !== 1 ||
      binding[0]?.role !== "start_image" ||
      binding.slice(1, 8).some((entry) => entry.role !== "image") ||
      binding[8]?.role !== "audio" ||
      new Set(binding.map((entry) => entry.mediaId)).size !== 9
    )
      throw Error(
        "Variante start_pose exige start_image, sete image (pose primeiro) e audio.",
      );
    for (const entry of binding) {
      const local = await artifactAt(dir, entry.path);
      if (local.sha256 !== entry.sha256)
        throw Error(`Hash do mapa aprovado diverge: ${entry.path}`);
    }
    const authorization: ScopedProductionAuthorization = {
      kind: "spoken_video_phase_b",
      scopeId: randomUUID(),
      variantId: input.variantId.trim(),
      version: 2,
      sourceProfile: "start_pose",
      shotId: input.shotId,
      provider: PRODUCTION_CREDIT_PROVIDER,
      transport: PRODUCTION_CREDIT_TRANSPORT,
      performanceVideo: { ...original.performanceVideo },
      lipSync: { ...original.lipSync },
      lipSyncAuthorized: false,
      maxCredits: PERFORMANCE_VIDEO_CREDITS,
      autoRegenerate: false,
      sourceBindingArtifact,
      by: input.by.trim(),
      reason: input.reason.trim(),
      at: now(),
    };
    s.productionAuthorizations = [...authorizations, authorization];
    event(
      s,
      "production_variant_authorized",
      `${input.shotId}/${authorization.variantId}: Seedance 2.5, 120 créditos, sem sync nem regeneração; ${authorization.by}; ${authorization.reason}`,
    );
    return authorization;
  });
}

type CreditQuoteInput =
  | {
      scopeId?: string;
      shotId: string;
      operation: "performance_video";
      params: Record<string, unknown>;
      sourceArtifacts: Array<{
        role: ProductionSourceRole;
        remoteId: string;
        path: string;
      }>;
      quoteEvidencePath: string;
      directionPath: string;
    }
  | {
      scopeId?: string;
      shotId: string;
      operation: "lip_sync";
      transport?: "mcp" | "web";
      params: Record<string, unknown>;
      sourceArtifacts: Array<{
        role: ProductionSourceRole;
        remoteId: string;
        path: string;
      }>;
      quoteEvidencePath: string;
      conditionPath: string;
      performanceActionId: string;
      derivationPath?: string;
      quotedCredits?: number;
    };

export async function quoteCreditAction(
  store: Store,
  id: string,
  input: CreditQuoteInput,
): Promise<ProductionCreditAction> {
  return store.transaction(id, async (s, dir) => {
    requireStage(s, "generation");
    await verifyArtifacts(dir, s);
    const authorization = requireProductionAuthorization(
      s,
      input.shotId,
      input.scopeId,
    );
    if (
      input.operation === "lip_sync" &&
      authorization.lipSyncAuthorized === false
    )
      throw Error("Lip sync não foi autorizado para esta variante.");
    if (
      s.costs.some(
        (candidate) =>
          isProductionCreditAction(candidate) &&
          candidate.scopeId === authorization.scopeId &&
          candidate.operation === input.operation &&
          (candidate.claimedAt ||
            ["quoted", "approved", "reserved", "submitted", "unknown"].includes(
              candidate.status,
            )),
      )
    )
      throw Error(
        "A operação já possui cotação aberta ou tentativa consumida.",
      );
    const sourceArtifacts = await Promise.all(
      input.sourceArtifacts.map(async (source) => ({
        role: source.role,
        remoteId: z.uuid().parse(source.remoteId),
        artifact: {
          ...(await artifactAt(dir, source.path)),
          executor: "production-credit-ledger",
        },
      })),
    );
    const quoteEvidence = {
      ...(await artifactAt(dir, input.quoteEvidencePath)),
      executor: "production-credit-ledger",
    };
    const common = {
      id: randomUUID(),
      shotId: input.shotId,
      kind: "generation" as const,
      costBasis: "credits" as const,
      scopeId: authorization.scopeId,
      provider: PRODUCTION_CREDIT_PROVIDER,
      transport:
        input.operation === "lip_sync" && input.transport === "web"
          ? PRODUCTION_WEB_TRANSPORT
          : PRODUCTION_CREDIT_TRANSPORT,
      sourceArtifacts,
      quoteEvidence,
      fingerprint: "",
      status: "quoted" as const,
      quotedAt: now(),
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    };
    const action: ProductionCreditAction =
      input.operation === "performance_video"
        ? {
            ...common,
            operation: "performance_video",
            params: performanceVideoParamsSchema.parse(input.params),
            quotedCredits: PERFORMANCE_VIDEO_CREDITS,
            directionArtifact: {
              ...(await artifactAt(dir, input.directionPath)),
              executor: "production-credit-ledger",
            },
          }
        : {
            ...common,
            operation: "lip_sync",
            params:
              input.transport === "web"
                ? lipSyncWebParamsSchema.parse(input.params)
                : lipSyncParamsSchema.parse(input.params),
            quotedCredits:
              input.transport === "web"
                ? z
                    .number()
                    .int()
                    .positive()
                    .max(LIP_SYNC_CREDITS)
                    .parse(input.quotedCredits)
                : LIP_SYNC_CREDITS,
            conditionArtifact: {
              ...(await artifactAt(dir, input.conditionPath)),
              executor: "production-credit-ledger",
            },
            performanceActionId: z.uuid().parse(input.performanceActionId),
            ...(input.transport === "web"
              ? {
                  derivationArtifact: {
                    ...(await artifactAt(dir, input.derivationPath ?? "")),
                    executor: "production-credit-ledger",
                  },
                }
              : {}),
          };
    const receipt = productionQuoteReceiptSchema.parse(
      await readStructured(dir, action.quoteEvidence.path),
    );
    if (
      receipt.operation !== action.operation ||
      receipt.credits_exact !== action.quotedCredits ||
      receipt.model !== action.params.model
    )
      throw Error("Evidência de cotação diverge da ação.");
    await assertCreditPrepared(
      s,
      dir,
      s.shots.find((shot) => shot.id === input.shotId) ??
        (() => {
          throw Error("Shot inexistente.");
        })(),
      action,
    );
    action.fingerprint = creditFingerprint(s, action);
    s.costs.push(action);
    event(
      s,
      "production_credit_quoted",
      `${action.id}: ${action.operation}, ${action.quotedCredits} créditos`,
    );
    return action;
  });
}
export async function quoteAction(
  store: Store,
  id: string,
  input: {
    shotId: string;
    params: Record<string, unknown>;
    amountMinor: number;
    credits: number;
    currency: string;
    /** Remote UUID of the approved voice; required for native speech. */
    voiceMediaId?: string;
  },
): Promise<PaidAction> {
  return store.transaction(id, async (s, dir) => {
    requireStage(s, "generation");
    await verifyArtifacts(dir, s);
    const shot = s.shots.find((x) => x.id === input.shotId);
    if (!shot) throw Error("Shot inexistente.");
    await assertPrepared(s, dir, shot);
    const params = paramsSchema.parse(input.params);
    await assertModelRequest({
      model: params.model,
      duration: params.duration,
      aspectRatio: params.aspect_ratio,
    });
    if (!s.config.formats.includes(params.aspect_ratio))
      throw Error("Formato não previsto no projeto.");
    if (!s.config.costControl.allowPaid)
      throw Error("Projeto não permite ações pagas.");
    if (
      !Number.isSafeInteger(input.amountMinor) ||
      input.amountMinor <= 0 ||
      !Number.isFinite(input.credits) ||
      input.credits < 0
    )
      throw Error(
        "Cotação monetária positiva e créditos conhecidos são obrigatórios.",
      );
    if (input.currency !== s.config.costControl.currency)
      throw Error(
        "Moeda incompatível; informe conversão explícita antes da cotação.",
      );
    if (input.amountMinor > costTotals(s).available)
      throw Error("Orçamento insuficiente.");
    if (params.duration < shot.duration)
      throw Error("Duração cotada menor que o shot.");
    const { voiceMediaId, ...request } = input;
    const voiceSource = await assertNativeSpeechRequest(
      s,
      dir,
      shot,
      params,
      voiceMediaId,
    );
    if (shot.route?.model !== params.model)
      throw Error(
        "Modelo diverge da seleção registrada. Revise provider_selection primeiro.",
      );
    const a: MonetaryPaidAction = {
      ...request,
      params,
      ...(voiceSource ? { voiceSource } : {}),
      kind: "generation",
      id: randomUUID(),
      fingerprint: "",
      status: "quoted",
      quotedAt: now(),
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    };
    a.fingerprint = liveFingerprint(s, a);
    s.costs.push(a);
    event(
      s,
      "cost_quote",
      `${a.id}: ${a.amountMinor} ${a.currency} centésimos / ${a.credits} créditos; cotação informada pelo operador${voiceSource ? `; voz ${voiceSource.path} (${voiceSource.sha256.slice(0, 12)}) declarada pelo operador como ${voiceSource.mediaId}` : ""}`,
    );
    return a;
  });
}
export async function approvePayment(
  store: Store,
  id: string,
  actionId: string,
  by: string,
  reason: string,
): Promise<void> {
  if (!by.trim() || !reason.trim())
    throw Error("Aprovação humana exige responsável e motivo.");
  await store.transaction(id, async (s, dir) => {
    const a = get(s, actionId);
    if (a.status !== "quoted" || new Date(a.expiresAt).getTime() < Date.now())
      throw Error("Cotação indisponível ou expirada.");
    if (isProductionCreditAction(a)) await verifyCreditAction(s, dir, a);
    else {
      await verifyArtifacts(dir, s);
      if (a.fingerprint !== liveFingerprint(s, a))
        throw Error("Cotação invalidada por mudança de entradas.");
    }
    a.approval = { by, reason, at: now(), fingerprint: a.fingerprint };
    a.status = "approved";
    event(s, "paid_approval", `${a.id}: ${by}; ${reason}`);
  });
}
export async function reserveDispatch(
  store: Store,
  id: string,
  actionId: string,
): Promise<{
  actionId: string;
  tool: string;
  arguments: { params: Record<string, unknown> };
  path: string;
}> {
  return store.transaction(id, async (s, dir) => {
    requireStage(s, "generation");
    const a = get(s, actionId),
      shot = s.shots.find((x) => x.id === a.shotId)!;
    if (isProductionCreditAction(a)) await verifyCreditAction(s, dir, a);
    else {
      await verifyArtifacts(dir, s);
      await assertPrepared(s, dir, shot);
    }
    if (
      a.status !== "approved" ||
      !a.approval ||
      a.approval.fingerprint !== a.fingerprint ||
      (!isProductionCreditAction(a) &&
        a.fingerprint !== liveFingerprint(s, a)) ||
      new Date(a.expiresAt).getTime() < Date.now()
    )
      throw Error(
        "Aprovação paga válida obrigatória; dispatch nunca é repetido.",
      );
    if (isProductionCreditAction(a)) {
      const totals = productionScopeTotals(s, a.scopeId);
      if (a.quotedCredits > totals.available)
        throw Error("Créditos autorizados insuficientes para a reserva.");
      if (totals.attemptsConsumed[a.operation] >= 1)
        throw Error("A tentativa única desta operação já foi consumida.");
    } else {
      if (a.amountMinor > costTotals(s).available)
        throw Error("Orçamento insuficiente para reserva.");
      if (
        variationUsage(s, a.shotId) >= s.config.costControl.maxVariationsPerShot
      )
        throw Error("Limite de variações atingido.");
    }
    if (
      s.costs.some(
        (c) =>
          c.shotId === a.shotId &&
          ["reserved", "submitted", "unknown"].includes(c.status),
      )
    )
      throw Error("Reconcilie o job anterior; resultado ainda pendente.");
    a.status = "reserved";
    const packet = {
      actionId: a.id,
      tool:
        isProductionCreditAction(a) &&
        a.operation === "lip_sync" &&
        a.transport === PRODUCTION_WEB_TRANSPORT
          ? "higgsfield_lipsync_studio_web"
          : "higgsfield_generate_video",
      arguments: { params: a.params as Record<string, unknown> },
      path: `bridge/${a.id}.json`,
      project: s.id,
      fingerprint: a.fingerprint,
      ...(isProductionCreditAction(a)
        ? {
            costBasis: "credits" as const,
            operation: a.operation,
            scopeId: a.scopeId,
            approvedCredits: a.quotedCredits,
          }
        : {
            costBasis: "money" as const,
            reservedMinor: a.amountMinor,
            currency: a.currency,
            credits: a.credits,
          }),
      approval: a.approval,
      instructions:
        isProductionCreditAction(a) &&
        a.operation === "lip_sync" &&
        a.transport === PRODUCTION_WEB_TRANSPORT
          ? "Diretor ativo: execute claim-dispatch ANTES de clicar Generate no Lip Sync Studio oficial. Faça exatamente uma submissão web. Registre submitted com jobId depois. Se já unknown, não executar novamente. Não repetir em timeout."
          : "Diretor ativo: execute claim-dispatch ANTES da ferramenta. Só execute MCP se o claim desta sessão acabou de ter sucesso. Registre submitted com jobId depois. Se já unknown, não executar novamente. Não repetir em caso de timeout. O terminal não chama o MCP.",
    };
    await exclusiveWrite(
      await safePath(dir, packet.path),
      JSON.stringify(packet, null, 2),
    );
    event(
      s,
      "cost_reserved",
      isProductionCreditAction(a)
        ? `${a.id}: ${a.quotedCredits} créditos`
        : `${a.id}: ${a.amountMinor}`,
    );
    return packet;
  });
}
export async function claimDispatch(
  store: Store,
  id: string,
  actionId: string,
): Promise<void> {
  await store.transaction(id, async (s, dir) => {
    requireStage(s, "generation");
    const a = get(s, actionId);
    const shot = s.shots.find((x) => x.id === a.shotId);
    if (!shot) throw Error("Shot inexistente.");
    if (isProductionCreditAction(a)) await verifyCreditAction(s, dir, a);
    else {
      await verifyArtifacts(dir, s);
      await assertPrepared(s, dir, shot);
    }
    if (
      (!isProductionCreditAction(a) &&
        a.fingerprint !== liveFingerprint(s, a)) ||
      a.approval?.fingerprint !== a.fingerprint
    )
      throw Error("Entradas mudaram após a reserva.");
    if (a.status !== "reserved")
      throw Error("Dispatch já reivindicado ou indisponível. Não reenviar.");
    if (new Date(a.expiresAt).getTime() < Date.now())
      throw Error(
        "Cotação expirou antes do despacho. Reconcilie sem custo se nada foi enviado.",
      );
    a.status = "unknown";
    if (isProductionCreditAction(a)) a.claimedAt = now();
    event(
      s,
      "dispatch_claimed",
      `${a.id}: reivindicado antes da chamada; resultado desconhecido até registro`,
    );
  });
}
export async function recordSubmission(
  store: Store,
  id: string,
  actionId: string,
  jobId?: string,
): Promise<void> {
  await store.transaction(id, (s) => {
    const a = get(s, actionId);
    if (a.status !== "unknown")
      throw Error(
        "Use claim-dispatch antes da chamada MCP; não reenvie após claim.",
      );
    if (jobId && !/^[a-zA-Z0-9_-]+$/.test(jobId))
      throw Error("Job ID inválido.");
    a.status = jobId ? "submitted" : "unknown";
    a.jobId = jobId;
    event(s, "paid_dispatch_result", `${a.id}: ${a.status}`);
  });
}
export async function reconcile(
  store: Store,
  id: string,
  actionId: string,
  actualMinor: number,
  note: string,
  jobId?: string,
): Promise<void> {
  await store.transaction(id, (s) => {
    const a = get(s, actionId);
    moneyAction(a);
    if (!["reserved", "submitted", "unknown"].includes(a.status))
      throw Error("Ação não está pendente.");
    if (!Number.isSafeInteger(actualMinor) || actualMinor < 0 || !note.trim())
      throw Error(
        "Informe custo real em centésimos e evidência da conciliação.",
      );
    if (actualMinor > a.amountMinor)
      throw Error(
        "Custo excede teto autorizado. Reserva preservada; conciliação manual necessária.",
      );
    a.status = "settled";
    a.actualMinor = actualMinor;
    a.note = note;
    if (jobId) a.jobId = jobId;
    event(s, "cost_reconciled", `${a.id}: ${actualMinor}; ${note}`);
  });
}
export async function reconcileProductionCredits(
  store: Store,
  id: string,
  actionId: string,
  actualCredits: number,
  evidencePath: string,
  outputPath?: string,
  jobId?: string,
): Promise<void> {
  if (!Number.isSafeInteger(actualCredits) || actualCredits < 0)
    throw Error("Informe créditos reais inteiros e não negativos.");
  if (jobId !== undefined && !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,499}$/.test(jobId))
    throw Error("Job ID inválido.");
  await store.transaction(id, async (s, dir) => {
    const action = get(s, actionId);
    if (!isProductionCreditAction(action))
      throw Error("Ação monetária exige conciliação monetária.");
    const preClaimZero =
      action.status === "reserved" && !action.claimedAt && actualCredits === 0;
    const claimedPending =
      ["submitted", "unknown"].includes(action.status) && !!action.claimedAt;
    if (!preClaimZero && !claimedPending)
      throw Error("Ação em créditos não está pendente de conciliação.");
    await verifyCreditAction(s, dir, action);
    if (actualCredits > action.quotedCredits)
      throw Error("Créditos reais excedem o teto aprovado.");
    const receipt = productionReconciliationReceiptSchema.parse(
      await readStructured(dir, evidencePath),
    );
    if (
      receipt.actionId !== action.id ||
      receipt.operation !== action.operation ||
      receipt.actualCredits !== actualCredits ||
      (jobId !== undefined && receipt.jobId !== jobId) ||
      (action.jobId !== undefined && receipt.jobId !== action.jobId)
    )
      throw Error("Recibo de conciliação diverge da ação ou dos argumentos.");
    if (preClaimZero && receipt.outcome !== "not_submitted")
      throw Error("Reserva sem claim só pode ser conciliada not_submitted.");
    if (
      receipt.outcome === "not_submitted" &&
      (action.claimedAt || action.jobId)
    )
      throw Error("Tentativa já consumida não pode virar not_submitted.");
    if (receipt.outcome === "completed" && !outputPath)
      throw Error("Resultado completed exige arquivo de saída local.");
    if (receipt.outcome !== "completed" && outputPath)
      throw Error("Somente resultado completed pode registrar saída.");
    const reconciliationEvidence = {
      ...(await artifactAt(dir, evidencePath)),
      executor: "production-credit-ledger",
    };
    const outputArtifact = outputPath
      ? {
          ...(await artifactAt(dir, outputPath)),
          executor: "production-credit-ledger",
        }
      : undefined;
    if (outputPath) {
      const info = await probe(await safePath(dir, materialPath(outputPath)));
      const shot = s.shots.find((candidate) => candidate.id === action.shotId);
      if (
        !shot ||
        info.width !== 1080 ||
        info.height !== 1920 ||
        Math.abs(info.duration - shot.duration) > 0.05 + 1e-9
      )
        throw Error(
          "Saída concluída precisa ser vídeo 1080x1920 com a duração integral do shot.",
        );
    }
    action.status = "settled";
    action.actualCredits = actualCredits;
    action.reconciliationEvidence = reconciliationEvidence;
    action.reconciliationOutcome = receipt.outcome;
    if (receipt.jobId) action.jobId = receipt.jobId;
    if (outputArtifact) action.outputArtifact = outputArtifact;
    event(
      s,
      "production_credit_reconciled",
      `${action.id}: ${actualCredits} créditos; ${receipt.outcome}; tentativa ${action.claimedAt ? "consumida" : "não consumida"}`,
    );
  });
}
export async function cancelQuote(
  store: Store,
  id: string,
  actionId: string,
): Promise<void> {
  await store.transaction(id, (s) => {
    const a = get(s, actionId);
    if (!["quoted", "approved"].includes(a.status))
      throw Error(
        "Ação despachada precisa de conciliação; reserva não pode ser cancelada.",
      );
    a.status = "cancelled";
    event(s, "quote_cancelled", a.id);
  });
}
