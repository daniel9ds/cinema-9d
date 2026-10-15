import { z } from "zod";
import { personIdSchema, portableProjectPathSchema } from "./people.js";
import type { Approval, Artifact } from "./schema.js";

export const VOICE_CLONE_PROVIDER = "higgsfield" as const;
export const VOICE_CLONE_TRANSPORT = "web" as const;
export const VOICE_CLONE_MAX_CREDITS = 40 as const;
export const VOICE_PREVIEW_MAX_MILLICREDITS = 600 as const;

export const voiceCloneStatusSchema = z.enum([
  "quoted",
  "approved",
  "reserved",
  "submitted",
  "unknown",
  "settled",
  "cancelled",
]);

export interface ScopedPreproductionAuthorization {
  kind: "voice_clone";
  provider: typeof VOICE_CLONE_PROVIDER;
  transport: typeof VOICE_CLONE_TRANSPORT;
  maxCredits: typeof VOICE_CLONE_MAX_CREDITS;
  maxAttempts: 1;
  by: string;
  reason: string;
  at: string;
}

export interface VoiceCloneAction {
  id: string;
  kind: "voice_clone";
  provider: typeof VOICE_CLONE_PROVIDER;
  transport: typeof VOICE_CLONE_TRANSPORT;
  personId: string;
  params: { name: string; count: 1 };
  inputArtifacts: Artifact[];
  consentArtifact: Artifact;
  quoteEvidence: Artifact;
  quotedCredits: number;
  maxCredits: number;
  fingerprint: string;
  status: z.infer<typeof voiceCloneStatusSchema>;
  quotedAt: string;
  expiresAt: string;
  approval?: Approval;
  claimedAt?: string;
  providerVoiceId?: string;
  actualCredits?: number;
  reconciliationEvidence?: Artifact;
}

export interface ScopedVoicePreviewAuthorization {
  kind: "voice_preview";
  provider: typeof VOICE_CLONE_PROVIDER;
  transport: typeof VOICE_CLONE_TRANSPORT;
  maxMillicredits: typeof VOICE_PREVIEW_MAX_MILLICREDITS;
  maxAttempts: 1;
  by: string;
  reason: string;
  at: string;
}

export interface VoicePreviewAction {
  id: string;
  kind: "voice_preview";
  provider: typeof VOICE_CLONE_PROVIDER;
  transport: typeof VOICE_CLONE_TRANSPORT;
  personId: string;
  params: {
    script: [string, string, string];
    voiceName: string;
    voiceType: "custom";
    model: "Seed Audio 1.0";
    count: 1;
    rate: "neutral";
    speed: 1;
    pitch: 0;
    volume: 100;
    format: "mp3";
    sampleRateHz: 24000;
    voiceDetails: string;
    expressionIntensity: 5;
    mood: "neutral";
  };
  inputArtifact: Artifact;
  quoteEvidence: Artifact;
  quotedMillicredits: number;
  maxMillicredits: number;
  fingerprint: string;
  status: z.infer<typeof voiceCloneStatusSchema>;
  quotedAt: string;
  expiresAt: string;
  approval?: Approval;
  claimedAt?: string;
  providerJobId?: string;
  actualMillicredits?: number;
  reconciliationEvidence?: Artifact;
  outputArtifact?: Artifact;
  reconciliationOutcome?: "completed" | "failed" | "not_submitted";
}

const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const timestampSchema = z.iso.datetime();
const creditsSchema = z
  .number()
  .int()
  .positive()
  .safe()
  .max(VOICE_CLONE_MAX_CREDITS);
const artifactSchema = z
  .object({
    path: portableProjectPathSchema,
    sha256: digestSchema,
    kind: z.enum(["document", "media", "manifest"]),
    createdAt: timestampSchema,
    executor: z.string().trim().min(1),
    demo: z.boolean(),
  })
  .strict();
const approvalSchema = z
  .object({
    by: z.string().trim().min(1).max(500),
    at: timestampSchema,
    reason: z.string().trim().min(1).max(4_000),
    fingerprint: digestSchema,
  })
  .strict();

export const scopedPreproductionAuthorizationSchema = z
  .object({
    kind: z.literal("voice_clone"),
    provider: z.literal(VOICE_CLONE_PROVIDER),
    transport: z.literal(VOICE_CLONE_TRANSPORT),
    maxCredits: z.literal(VOICE_CLONE_MAX_CREDITS),
    maxAttempts: z.literal(1),
    by: z.string().trim().min(1).max(500),
    reason: z.string().trim().min(1).max(4_000),
    at: timestampSchema,
  })
  .strict();

export const voiceCloneActionSchema = z
  .object({
    id: z.uuid(),
    kind: z.literal("voice_clone"),
    provider: z.literal(VOICE_CLONE_PROVIDER),
    transport: z.literal(VOICE_CLONE_TRANSPORT),
    personId: personIdSchema,
    params: z
      .object({
        name: z.string().trim().min(1).max(200),
        count: z.literal(1),
      })
      .strict(),
    inputArtifacts: z.array(artifactSchema).min(1),
    consentArtifact: artifactSchema,
    quoteEvidence: artifactSchema,
    quotedCredits: creditsSchema,
    maxCredits: creditsSchema,
    fingerprint: digestSchema,
    status: voiceCloneStatusSchema,
    quotedAt: timestampSchema,
    expiresAt: timestampSchema,
    approval: approvalSchema.optional(),
    claimedAt: timestampSchema.optional(),
    providerVoiceId: z.string().trim().min(1).max(500).optional(),
    actualCredits: z.number().int().nonnegative().safe().optional(),
    reconciliationEvidence: artifactSchema.optional(),
  })
  .strict();

export const scopedVoicePreviewAuthorizationSchema = z
  .object({
    kind: z.literal("voice_preview"),
    provider: z.literal(VOICE_CLONE_PROVIDER),
    transport: z.literal(VOICE_CLONE_TRANSPORT),
    maxMillicredits: z.literal(VOICE_PREVIEW_MAX_MILLICREDITS),
    maxAttempts: z.literal(1),
    by: z.string().trim().min(1).max(500),
    reason: z.string().trim().min(1).max(4000),
    at: timestampSchema,
  })
  .strict();

export const voicePreviewActionSchema = z
  .object({
    id: z.uuid(),
    kind: z.literal("voice_preview"),
    provider: z.literal(VOICE_CLONE_PROVIDER),
    transport: z.literal(VOICE_CLONE_TRANSPORT),
    personId: personIdSchema,
    params: z
      .object({
        script: z.tuple([
          z.string().min(1),
          z.string().min(1),
          z.string().min(1),
        ]),
        voiceName: z.string().trim().min(1).max(200),
        voiceType: z.literal("custom"),
        model: z.literal("Seed Audio 1.0"),
        count: z.literal(1),
        rate: z.literal("neutral"),
        speed: z.literal(1),
        pitch: z.literal(0),
        volume: z.literal(100),
        format: z.literal("mp3"),
        sampleRateHz: z.literal(24000),
        voiceDetails: z.string().trim().min(1).max(4000),
        expressionIntensity: z.literal(5),
        mood: z.literal("neutral"),
      })
      .strict(),
    inputArtifact: artifactSchema,
    quoteEvidence: artifactSchema,
    quotedMillicredits: z
      .number()
      .int()
      .positive()
      .max(VOICE_PREVIEW_MAX_MILLICREDITS),
    maxMillicredits: z.literal(VOICE_PREVIEW_MAX_MILLICREDITS),
    fingerprint: digestSchema,
    status: voiceCloneStatusSchema,
    quotedAt: timestampSchema,
    expiresAt: timestampSchema,
    approval: approvalSchema.optional(),
    claimedAt: timestampSchema.optional(),
    providerJobId: z.string().trim().min(1).max(500).optional(),
    actualMillicredits: z
      .number()
      .int()
      .nonnegative()
      .max(VOICE_PREVIEW_MAX_MILLICREDITS)
      .optional(),
    reconciliationEvidence: artifactSchema.optional(),
    outputArtifact: artifactSchema.optional(),
    reconciliationOutcome: z
      .enum(["completed", "failed", "not_submitted"])
      .optional(),
  })
  .strict();
