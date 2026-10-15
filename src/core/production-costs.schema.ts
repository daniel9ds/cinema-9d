import { z } from "zod";
import { portableProjectPathSchema } from "./people.js";
import type { Approval, Artifact } from "./schema.js";

export const PRODUCTION_CREDIT_PROVIDER = "higgsfield" as const;
export const PRODUCTION_CREDIT_TRANSPORT = "mcp" as const;
export const PRODUCTION_WEB_TRANSPORT = "web" as const;
export const PERFORMANCE_VIDEO_MODEL = "seedance_2_5" as const;
export const LIP_SYNC_MODEL = "sync_so" as const;
// Internal ledger identifier for the observed “Sync Lipsync 3” web UI.
// It is not asserted to be a Higgsfield API/backend model key; the observed
// page URL used `model=sync-so`.
export const LIP_SYNC_WEB_MODEL = "sync_3" as const;
export const PERFORMANCE_VIDEO_CREDITS = 120 as const;
export const LIP_SYNC_CREDITS = 36 as const;
export const PRODUCTION_MAX_CREDITS = 156 as const;
export const PRODUCTION_OPERATIONS = ["performance_video", "lip_sync"] as const;
export type ProductionOperation = (typeof PRODUCTION_OPERATIONS)[number];

export const productionSourceRoleSchema = z.enum([
  "image",
  "start_image",
  "end_image",
  "video",
  "audio",
  "ref_element",
  "image_references",
  "video_references",
  "audio_references",
]);
export type ProductionSourceRole = z.infer<typeof productionSourceRoleSchema>;

export interface ProductionSourceArtifact {
  role: ProductionSourceRole;
  remoteId: string;
  artifact: Artifact;
}

export interface ScopedProductionAuthorization {
  kind: "spoken_video_phase_b";
  scopeId: string;
  /** Stable caller supplied identity for an independently authorized cut. */
  variantId?: string;
  version?: 1 | 2;
  sourceProfile?: "legacy_start_end" | "start_pose";
  shotId: string;
  provider: typeof PRODUCTION_CREDIT_PROVIDER;
  transport: typeof PRODUCTION_CREDIT_TRANSPORT;
  performanceVideo: {
    model: typeof PERFORMANCE_VIDEO_MODEL;
    mode: "omni_reference";
    duration: 10;
    resolution: "1080p";
    aspectRatio: "9:16";
    generateAudio: true;
    bitrateMode: "standard";
    count: 1;
    maxCredits: typeof PERFORMANCE_VIDEO_CREDITS;
    maxAttempts: 1;
  };
  lipSync: {
    model: typeof LIP_SYNC_MODEL;
    syncMode: "silence";
    count: 1;
    maxCredits: typeof LIP_SYNC_CREDITS;
    maxAttempts: 1;
  };
  lipSyncAuthorized?: boolean;
  maxCredits: number;
  autoRegenerate: false;
  sourceBindingArtifact: Artifact;
  by: string;
  reason: string;
  at: string;
}

export interface PerformanceVideoParams {
  model: typeof PERFORMANCE_VIDEO_MODEL;
  mode: "omni_reference";
  prompt: string;
  duration: 10;
  resolution: "1080p";
  aspect_ratio: "9:16";
  count: 1;
  generate_audio: true;
  bitrate_mode: "standard";
  medias: Array<{ role: ProductionSourceRole; value: string }>;
}

export interface LipSyncParams {
  model: typeof LIP_SYNC_MODEL;
  count: 1;
  sync_mode: "silence";
  medias: [{ role: "video"; value: string }, { role: "audio"; value: string }];
}
export interface LipSyncWebParams {
  /** Local names for observed UI controls, not an inferred backend payload. */
  model: typeof LIP_SYNC_WEB_MODEL;
  temperature: 0.5;
  activeSpeaker: false;
  occlusionDetection: false;
  medias: [{ role: "video"; value: string }, { role: "audio"; value: string }];
}

interface ProductionCreditActionBase {
  id: string;
  shotId: string;
  kind: "generation";
  costBasis: "credits";
  amountMinor?: never;
  currency?: never;
  credits?: never;
  actualMinor?: never;
  note?: never;
  scopeId: string;
  provider: typeof PRODUCTION_CREDIT_PROVIDER;
  transport:
    typeof PRODUCTION_CREDIT_TRANSPORT | typeof PRODUCTION_WEB_TRANSPORT;
  sourceArtifacts: ProductionSourceArtifact[];
  quoteEvidence: Artifact;
  quotedCredits: number;
  fingerprint: string;
  status:
    | "quoted"
    | "approved"
    | "reserved"
    | "submitted"
    | "unknown"
    | "settled"
    | "cancelled";
  quotedAt: string;
  expiresAt: string;
  approval?: Approval;
  claimedAt?: string;
  jobId?: string;
  actualCredits?: number;
  reconciliationEvidence?: Artifact;
  outputArtifact?: Artifact;
  reconciliationOutcome?: "completed" | "failed" | "not_submitted";
}

export interface PerformanceVideoAction extends ProductionCreditActionBase {
  operation: "performance_video";
  params: PerformanceVideoParams;
  quotedCredits: typeof PERFORMANCE_VIDEO_CREDITS;
  directionArtifact: Artifact;
}

export interface LipSyncAction extends ProductionCreditActionBase {
  operation: "lip_sync";
  params: LipSyncParams | LipSyncWebParams;
  quotedCredits: number;
  conditionArtifact: Artifact;
  performanceActionId: string;
  derivationArtifact?: Artifact;
}

export type ProductionCreditAction = PerformanceVideoAction | LipSyncAction;

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const timestamp = z.iso.datetime();
const artifactSchema = z
  .object({
    path: portableProjectPathSchema,
    sha256: digest,
    kind: z.enum(["document", "media", "manifest"]),
    createdAt: timestamp,
    executor: z.string().trim().min(1),
    demo: z.boolean(),
  })
  .strict();
const approvalSchema = z
  .object({
    by: z.string().trim().min(1),
    at: timestamp,
    reason: z.string().trim().min(1),
    fingerprint: digest,
  })
  .strict();
const statusSchema = z.enum([
  "quoted",
  "approved",
  "reserved",
  "submitted",
  "unknown",
  "settled",
  "cancelled",
]);
const sourceArtifactSchema = z
  .object({
    role: productionSourceRoleSchema,
    remoteId: z.uuid(),
    artifact: artifactSchema,
  })
  .strict();
const commonAction = {
  id: z.uuid(),
  shotId: z.string().regex(/^SHOT_\d{3,6}$/),
  kind: z.literal("generation"),
  costBasis: z.literal("credits"),
  scopeId: z.uuid(),
  provider: z.literal(PRODUCTION_CREDIT_PROVIDER),
  transport: z.enum([PRODUCTION_CREDIT_TRANSPORT, PRODUCTION_WEB_TRANSPORT]),
  sourceArtifacts: z.array(sourceArtifactSchema).min(1).max(14),
  quoteEvidence: artifactSchema,
  fingerprint: digest,
  status: statusSchema,
  quotedAt: timestamp,
  expiresAt: timestamp,
  approval: approvalSchema.optional(),
  claimedAt: timestamp.optional(),
  jobId: z.string().trim().min(1).max(500).optional(),
  actualCredits: z.number().int().nonnegative().safe().optional(),
  reconciliationEvidence: artifactSchema.optional(),
  outputArtifact: artifactSchema.optional(),
  reconciliationOutcome: z
    .enum(["completed", "failed", "not_submitted"])
    .optional(),
};

export const performanceVideoParamsSchema = z
  .object({
    model: z.literal(PERFORMANCE_VIDEO_MODEL),
    mode: z.literal("omni_reference"),
    prompt: z.string().trim().min(1).max(20_000),
    duration: z.literal(10),
    resolution: z.literal("1080p"),
    aspect_ratio: z.literal("9:16"),
    count: z.literal(1),
    generate_audio: z.literal(true),
    bitrate_mode: z.literal("standard"),
    medias: z
      .array(
        z
          .object({ role: productionSourceRoleSchema, value: z.uuid() })
          .strict(),
      )
      .length(9),
  })
  .strict()
  .superRefine((params, ctx) => {
    const roles = params.medias.map((media) => media.role);
    const legacy =
      roles.filter((role) => role === "start_image").length !== 1 ||
      roles.filter((role) => role === "end_image").length !== 1 ||
      roles.filter((role) => role === "image").length !== 6 ||
      roles.filter((role) => role === "audio").length !== 1;
    const pose =
      roles.filter((role) => role === "start_image").length !== 1 ||
      roles.filter((role) => role === "end_image").length !== 0 ||
      roles.filter((role) => role === "image").length !== 7 ||
      roles.filter((role) => role === "audio").length !== 1;
    if (legacy && pose)
      ctx.addIssue({
        code: "custom",
        path: ["medias"],
        message:
          "Seedance 2.5 exige o contrato legado start/end ou o contrato versionado start/pose (enviado como image), além do audio.",
      });
    if (new Set(params.medias.map((media) => media.value)).size !== 9)
      ctx.addIssue({
        code: "custom",
        path: ["medias"],
        message: "Os nove UUIDs remotos precisam ser distintos.",
      });
  });

export const lipSyncParamsSchema = z
  .object({
    model: z.literal(LIP_SYNC_MODEL),
    count: z.literal(1),
    sync_mode: z.literal("silence"),
    medias: z.tuple([
      z.object({ role: z.literal("video"), value: z.uuid() }).strict(),
      z.object({ role: z.literal("audio"), value: z.uuid() }).strict(),
    ]),
  })
  .strict();

export const lipSyncWebParamsSchema = z
  .object({
    model: z.literal(LIP_SYNC_WEB_MODEL),
    temperature: z.literal(0.5),
    activeSpeaker: z.literal(false),
    occlusionDetection: z.literal(false),
    medias: z.tuple([
      z.object({ role: z.literal("video"), value: z.uuid() }).strict(),
      z.object({ role: z.literal("audio"), value: z.uuid() }).strict(),
    ]),
  })
  .strict();

export const scopedProductionAuthorizationSchema = z
  .object({
    kind: z.literal("spoken_video_phase_b"),
    scopeId: z.uuid(),
    variantId: z.string().trim().min(1).max(100).optional(),
    version: z.union([z.literal(1), z.literal(2)]).optional(),
    sourceProfile: z.enum(["legacy_start_end", "start_pose"]).optional(),
    shotId: z.string().regex(/^SHOT_\d{3,6}$/),
    provider: z.literal(PRODUCTION_CREDIT_PROVIDER),
    transport: z.literal(PRODUCTION_CREDIT_TRANSPORT),
    performanceVideo: z
      .object({
        model: z.literal(PERFORMANCE_VIDEO_MODEL),
        mode: z.literal("omni_reference"),
        duration: z.literal(10),
        resolution: z.literal("1080p"),
        aspectRatio: z.literal("9:16"),
        generateAudio: z.literal(true),
        bitrateMode: z.literal("standard"),
        count: z.literal(1),
        maxCredits: z.literal(PERFORMANCE_VIDEO_CREDITS),
        maxAttempts: z.literal(1),
      })
      .strict(),
    lipSync: z
      .object({
        model: z.literal(LIP_SYNC_MODEL),
        syncMode: z.literal("silence"),
        count: z.literal(1),
        maxCredits: z.literal(LIP_SYNC_CREDITS),
        maxAttempts: z.literal(1),
      })
      .strict(),
    lipSyncAuthorized: z.boolean().optional(),
    maxCredits: z.union([
      z.literal(PERFORMANCE_VIDEO_CREDITS),
      z.literal(PRODUCTION_MAX_CREDITS),
    ]),
    autoRegenerate: z.literal(false),
    sourceBindingArtifact: artifactSchema,
    by: z.string().trim().min(1).max(500),
    reason: z.string().trim().min(1).max(4_000),
    at: timestamp,
  })
  .strict();

export const productionCreditActionSchema = z.union([
  z
    .object({
      ...commonAction,
      transport: z.literal(PRODUCTION_CREDIT_TRANSPORT),
      operation: z.literal("performance_video"),
      params: performanceVideoParamsSchema,
      quotedCredits: z.literal(PERFORMANCE_VIDEO_CREDITS),
      directionArtifact: artifactSchema,
    })
    .strict(),
  z
    .object({
      ...commonAction,
      transport: z.literal(PRODUCTION_CREDIT_TRANSPORT),
      operation: z.literal("lip_sync"),
      params: lipSyncParamsSchema,
      quotedCredits: z.literal(LIP_SYNC_CREDITS),
      conditionArtifact: artifactSchema,
      performanceActionId: z.uuid(),
    })
    .strict(),
  z
    .object({
      ...commonAction,
      transport: z.literal(PRODUCTION_WEB_TRANSPORT),
      operation: z.literal("lip_sync"),
      params: lipSyncWebParamsSchema,
      quotedCredits: z.number().int().positive().max(LIP_SYNC_CREDITS),
      conditionArtifact: artifactSchema,
      performanceActionId: z.uuid(),
      derivationArtifact: artifactSchema,
    })
    .strict(),
]);

export const performanceDirectionPlanSchema = z
  .object({
    person_id: z.string().regex(/^PERSON_\d{3,6}$/),
    shot_id: z.string().regex(/^SHOT_\d{3,6}$/),
    voice_performance: z.object({
      timing: z.string().trim().min(1),
      pauses: z.string().trim().min(1),
      emotion: z.string().trim().min(1),
      breathing: z.string().trim().min(1),
      intention: z.string().trim().min(1),
    }),
    facial_performance: z.object({
      expression: z.string().trim().min(1),
      head_movement: z.string().trim().min(1),
      eye_line: z.string().trim().min(1),
    }),
    body_performance: z.object({
      gestures: z.string().trim().min(1),
      posture: z.string().trim().min(1),
      movement: z.string().trim().min(1),
    }),
    performance_capture: z
      .object({
        enabled: z.boolean(),
        audio_and_acting_together: z.boolean(),
        references: z.array(portableProjectPathSchema),
        notes: z.string().default(""),
      })
      .strict(),
    created_at: timestamp,
  })
  .strict();

export const lipSyncConditionSchema = z
  .object({
    shotId: z.string().regex(/^SHOT_\d{3,6}$/),
    performanceActionId: z.uuid(),
    needs_lip_sync: z.literal(true),
    reviewer: z.string().trim().min(1),
    reason: z.string().trim().min(1),
    reviewedAt: timestamp,
  })
  .strict();

export function isProductionCreditAction(action: {
  costBasis?: string;
}): action is ProductionCreditAction {
  return action.costBasis === "credits";
}
