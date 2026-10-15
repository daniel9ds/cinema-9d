import { z } from "zod";
import type { Approval, Artifact } from "./schema.js";

export const KEYFRAME_PROVIDER = "higgsfield" as const;
export const KEYFRAME_TRANSPORT = "mcp" as const;
export const KEYFRAME_MODEL = "nano_banana_pro" as const;
export const KEYFRAME_MAX_CREDITS = 4 as const;
export const KEYFRAME_CREDITS_PER_ACTION = 2 as const;
export const KEYFRAME_SLOTS = ["A", "E"] as const;

export interface KeyframeAuthorization {
  finalFrameVariations?: {
    by: string;
    reason: string;
    evidence: string;
    at: string;
    count: 3;
    maxCredits: 6;
  };
  finalFrameExtension?: {
    by: string;
    reason: string;
    evidence: string;
    at: string;
  };
  kind: "storyboard_keyframes";
  phase: "A";
  provider: typeof KEYFRAME_PROVIDER;
  transport: typeof KEYFRAME_TRANSPORT;
  model: typeof KEYFRAME_MODEL;
  resolution: "2k";
  aspectRatio: "9:16";
  maxCredits: typeof KEYFRAME_MAX_CREDITS;
  maxActions: 2;
  slots: ["A", "E"];
  by: string;
  reason: string;
  evidence: string;
  at: string;
}
export interface KeyframeAction {
  variationIndex?: 1 | 2 | 3;
  retryAuthorization?: {
    previousActionId: string;
    by: string;
    reason: string;
    evidence: string;
  };
  id: string;
  kind: "storyboard_keyframe";
  phase: "A";
  slot: "A" | "E";
  provider: typeof KEYFRAME_PROVIDER;
  transport: typeof KEYFRAME_TRANSPORT;
  params: {
    model: typeof KEYFRAME_MODEL;
    prompt: string;
    resolution: "2k";
    aspect_ratio: "9:16";
    count: 1;
    medias: Array<{ role: "image"; value: string }>;
  };
  sourceArtifacts: Artifact[];
  quoteEvidence: Artifact;
  quotedCredits: typeof KEYFRAME_CREDITS_PER_ACTION;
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
  providerImageId?: string;
  actualCredits?: number;
  reconciliationEvidence?: Artifact;
  outputArtifact?: Artifact;
  reconciliationOutcome?: "completed" | "failed" | "not_submitted";
}
export function keyframeCreditLimit(auth?: KeyframeAuthorization): number {
  return auth
    ? auth.maxCredits +
        (auth.finalFrameExtension ? 2 : 0) +
        (auth.finalFrameVariations ? 6 : 0)
    : 0;
}
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const timestamp = z.iso.datetime();
const artifactSchema = z
  .object({
    path: z.string().min(1),
    sha256: digest,
    kind: z.enum(["document", "media", "manifest"]),
    createdAt: timestamp,
    executor: z.string().min(1),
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
export const keyframeAuthorizationSchema = z
  .object({
    finalFrameVariations: z
      .object({
        by: z.string().trim().min(1),
        reason: z.string().trim().min(1),
        evidence: z.string().trim().min(1),
        at: timestamp,
        count: z.literal(3),
        maxCredits: z.literal(6),
      })
      .strict()
      .optional(),
    finalFrameExtension: z
      .object({
        by: z.string().trim().min(1),
        reason: z.string().trim().min(1),
        evidence: z.string().trim().min(1),
        at: timestamp,
      })
      .strict()
      .optional(),
    kind: z.literal("storyboard_keyframes"),
    phase: z.literal("A"),
    provider: z.literal(KEYFRAME_PROVIDER),
    transport: z.literal(KEYFRAME_TRANSPORT),
    model: z.literal(KEYFRAME_MODEL),
    resolution: z.literal("2k"),
    aspectRatio: z.literal("9:16"),
    maxCredits: z.literal(KEYFRAME_MAX_CREDITS),
    maxActions: z.literal(2),
    slots: z.tuple([z.literal("A"), z.literal("E")]),
    by: z.string().trim().min(1),
    reason: z.string().trim().min(1),
    evidence: z.string().trim().min(1),
    at: timestamp,
  })
  .strict();
export const keyframeActionSchema = z
  .object({
    variationIndex: z
      .union([z.literal(1), z.literal(2), z.literal(3)])
      .optional(),
    retryAuthorization: z
      .object({
        previousActionId: z.uuid(),
        by: z.string().trim().min(1),
        reason: z.string().trim().min(1),
        evidence: z.string().trim().min(1),
      })
      .strict()
      .optional(),
    id: z.uuid(),
    kind: z.literal("storyboard_keyframe"),
    phase: z.literal("A"),
    slot: z.enum(KEYFRAME_SLOTS),
    provider: z.literal(KEYFRAME_PROVIDER),
    transport: z.literal(KEYFRAME_TRANSPORT),
    params: z
      .object({
        model: z.literal(KEYFRAME_MODEL),
        prompt: z.string().trim().min(1),
        resolution: z.literal("2k"),
        aspect_ratio: z.literal("9:16"),
        count: z.literal(1),
        medias: z
          .array(
            z.object({ role: z.literal("image"), value: z.uuid() }).strict(),
          )
          .min(1)
          .max(14),
      })
      .strict(),
    sourceArtifacts: z.array(artifactSchema).min(1).max(14),
    quoteEvidence: artifactSchema,
    quotedCredits: z.literal(KEYFRAME_CREDITS_PER_ACTION),
    fingerprint: digest,
    status: z.enum([
      "quoted",
      "approved",
      "reserved",
      "submitted",
      "unknown",
      "settled",
      "cancelled",
    ]),
    quotedAt: timestamp,
    expiresAt: timestamp,
    approval: approvalSchema.optional(),
    claimedAt: timestamp.optional(),
    providerImageId: z.uuid().optional(),
    actualCredits: z.number().int().nonnegative().max(2).optional(),
    reconciliationEvidence: artifactSchema.optional(),
    outputArtifact: artifactSchema.optional(),
    reconciliationOutcome: z
      .enum(["completed", "failed", "not_submitted"])
      .optional(),
  })
  .strict();
