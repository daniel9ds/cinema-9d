import { z } from "zod";
import {
  performanceSchema,
  personIdSchema,
  portableProjectPathSchema,
  portableReferencesSchema,
  voicePerformanceSchema,
  voiceProfileIdSchema,
  voiceProfileSchema,
  type Performance,
  type VoiceProfile,
} from "../core/people.js";
import { ProviderNotConfiguredError } from "./errors.js";

const providerNameSchema = z.string().trim().min(1).max(200);
const languageSchema = z.string().trim().min(2).max(50);
const providerJobIdSchema = z.string().trim().min(1).max(500);

export const createVoiceProfileRequestSchema = z
  .object({
    id: voiceProfileIdSchema,
    person_id: personIdSchema,
    provider: providerNameSchema,
    references: portableReferencesSchema.unwrap().min(1),
    language: languageSchema.optional(),
  })
  .strict();

export const createVoiceProfileResultSchema = voiceProfileSchema;

export const synthesizeVoiceRequestSchema = z
  .object({
    person_id: personIdSchema,
    voice_profile_id: voiceProfileIdSchema,
    text: z.string().trim().min(1).max(100_000),
    language: languageSchema,
    output_path: portableProjectPathSchema,
    voice_performance: voicePerformanceSchema.optional(),
  })
  .strict();

export const synthesizeVoiceResultSchema = z
  .object({
    provider: providerNameSchema,
    voice_profile_id: voiceProfileIdSchema,
    output_audio: portableProjectPathSchema,
    duration_seconds: z.number().positive().finite(),
    status: z.enum(["complete", "failed"]),
    provider_job_id: providerJobIdSchema.optional(),
  })
  .strict();

export const listVoiceProfilesRequestSchema = z
  .object({ person_id: personIdSchema.optional() })
  .strict();
export const listVoiceProfilesResultSchema = z.array(voiceProfileSchema);

export const validateVoiceReferenceRequestSchema = z
  .object({
    person_id: personIdSchema,
    reference: portableProjectPathSchema,
    language: languageSchema.optional(),
  })
  .strict();

/** Technical validation only; it is not identity recognition or consent proof. */
export const validateVoiceReferenceResultSchema = z
  .object({
    valid: z.boolean(),
    issues: z.array(z.string().trim().min(1)).default([]),
  })
  .strict();

export type CreateVoiceProfileRequest = z.infer<
  typeof createVoiceProfileRequestSchema
>;
export type CreateVoiceProfileResult = z.infer<
  typeof createVoiceProfileResultSchema
>;
export type SynthesizeVoiceRequest = z.infer<
  typeof synthesizeVoiceRequestSchema
>;
export type SynthesizeVoiceResult = z.infer<typeof synthesizeVoiceResultSchema>;
export type ListVoiceProfilesRequest = z.infer<
  typeof listVoiceProfilesRequestSchema
>;
export type ValidateVoiceReferenceRequest = z.infer<
  typeof validateVoiceReferenceRequestSchema
>;
export type ValidateVoiceReferenceResult = z.infer<
  typeof validateVoiceReferenceResultSchema
>;

export interface VoiceProvider {
  readonly name: string;
  create_voice_profile(
    request: CreateVoiceProfileRequest,
  ): Promise<CreateVoiceProfileResult>;
  synthesize_voice(
    request: SynthesizeVoiceRequest,
  ): Promise<SynthesizeVoiceResult>;
  list_voice_profiles(
    request?: ListVoiceProfilesRequest,
  ): Promise<VoiceProfile[]>;
  validate_voice_reference(
    request: ValidateVoiceReferenceRequest,
  ): Promise<ValidateVoiceReferenceResult>;
}

export const productionPrioritySchema = z.enum([
  "quality",
  "balanced",
  "speed",
]);

export const productionMediaInputSchema = z.discriminatedUnion("type", [
  z
    .object({ type: z.literal("image"), path: portableProjectPathSchema })
    .strict(),
  z
    .object({ type: z.literal("video"), path: portableProjectPathSchema })
    .strict(),
]);

export const takeQualitySchema = z
  .object({
    status: z.enum(["unreviewed", "usable", "rejected"]),
    score: z.number().min(0).max(1).finite().optional(),
    notes: z.array(z.string().trim().min(1)).default([]),
  })
  .strict();

export const performanceRequestSchema = z
  .object({
    performance: performanceSchema,
    input: productionMediaInputSchema,
    output_path: portableProjectPathSchema,
    priority: productionPrioritySchema.default("quality"),
  })
  .strict();

export const performanceResultSchema = z
  .object({
    provider: providerNameSchema,
    person_id: personIdSchema,
    output_take: portableProjectPathSchema,
    quality: takeQualitySchema,
    provider_job_id: providerJobIdSchema.optional(),
  })
  .strict();

export type PerformanceRequest = z.infer<typeof performanceRequestSchema>;
export type PerformanceResult = z.infer<typeof performanceResultSchema>;

export interface PerformanceProvider {
  readonly name: string;
  create_performance(request: PerformanceRequest): Promise<PerformanceResult>;
}

export const lipSyncRequestSchema = z
  .object({
    input: productionMediaInputSchema,
    audio: portableProjectPathSchema,
    language: languageSchema,
    person_id: personIdSchema.optional(),
    speaker_id: z.string().trim().min(1).max(200).optional(),
    priority: productionPrioritySchema.default("quality"),
  })
  .strict()
  .superRefine((request, ctx) => {
    if (!request.person_id && !request.speaker_id)
      ctx.addIssue({
        code: "custom",
        path: ["person_id"],
        message: "Informe person_id ou speaker_id.",
      });
  });

export const lipSyncResultSchema = z
  .object({
    provider: providerNameSchema,
    person_id: personIdSchema.optional(),
    speaker_id: z.string().trim().min(1).max(200).optional(),
    output_take: portableProjectPathSchema,
    quality: takeQualitySchema,
    provider_job_id: providerJobIdSchema.optional(),
  })
  .strict()
  .superRefine((result, ctx) => {
    if (!result.person_id && !result.speaker_id)
      ctx.addIssue({
        code: "custom",
        path: ["person_id"],
        message: "Informe person_id ou speaker_id.",
      });
  });

export type LipSyncRequest = z.infer<typeof lipSyncRequestSchema>;
export type LipSyncResult = z.infer<typeof lipSyncResultSchema>;

export interface LipSyncProvider {
  readonly name: string;
  create_lip_sync(request: LipSyncRequest): Promise<LipSyncResult>;
}

abstract class DisabledProductionContract {
  abstract readonly name: string;
  readonly roadmapVersion = "V1.2";

  protected unavailable(): never {
    throw new ProviderNotConfiguredError(this.name, this.roadmapVersion);
  }
}

/** Contract-only implementation. It validates input and never opens a transport. */
export class DisabledVoiceProvider
  extends DisabledProductionContract
  implements VoiceProvider
{
  readonly name = "Voice provider";

  async create_voice_profile(
    request: CreateVoiceProfileRequest,
  ): Promise<CreateVoiceProfileResult> {
    createVoiceProfileRequestSchema.parse(request);
    return this.unavailable();
  }

  async synthesize_voice(
    request: SynthesizeVoiceRequest,
  ): Promise<SynthesizeVoiceResult> {
    synthesizeVoiceRequestSchema.parse(request);
    return this.unavailable();
  }

  async list_voice_profiles(
    request: ListVoiceProfilesRequest = {},
  ): Promise<VoiceProfile[]> {
    listVoiceProfilesRequestSchema.parse(request);
    return this.unavailable();
  }

  async validate_voice_reference(
    request: ValidateVoiceReferenceRequest,
  ): Promise<ValidateVoiceReferenceResult> {
    validateVoiceReferenceRequestSchema.parse(request);
    return this.unavailable();
  }
}

/** Contract-only implementation. It validates input and never opens a transport. */
export class DisabledPerformanceProvider
  extends DisabledProductionContract
  implements PerformanceProvider
{
  readonly name = "Performance provider";

  async create_performance(
    request: PerformanceRequest,
  ): Promise<PerformanceResult> {
    performanceRequestSchema.parse(request);
    return this.unavailable();
  }
}

/** Contract-only implementation. It validates input and never opens a transport. */
export class DisabledLipSyncProvider
  extends DisabledProductionContract
  implements LipSyncProvider
{
  readonly name = "Lip sync provider";

  async create_lip_sync(request: LipSyncRequest): Promise<LipSyncResult> {
    lipSyncRequestSchema.parse(request);
    return this.unavailable();
  }
}

// Compile-time association markers for state/service implementers.
export type { Performance, VoiceProfile };

// Exported separately so implementations validate provider responses too.
export const providerResponseSchemas = Object.freeze({
  create_voice_profile: createVoiceProfileResultSchema,
  synthesize_voice: synthesizeVoiceResultSchema,
  list_voice_profiles: listVoiceProfilesResultSchema,
  validate_voice_reference: validateVoiceReferenceResultSchema,
  create_performance: performanceResultSchema,
  create_lip_sync: lipSyncResultSchema,
});
