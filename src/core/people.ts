import { z } from "zod";

export const personIdSchema = z.string().regex(/^PERSON_\d{3,6}$/);
export const voiceProfileIdSchema = z.string().regex(/^VOICE_PROFILE_\d{3,6}$/);

function portablePathIssue(value: string): string | undefined {
  if (value !== value.trim()) return "não pode ter espaços nas extremidades";
  if (value.includes("\0")) return "não pode conter byte nulo";
  if (value.includes("\\")) return "deve usar separadores POSIX (/)";
  if (value.startsWith("/") || value.startsWith("//"))
    return "deve ser relativo ao projeto";
  if (/^[a-zA-Z]:/.test(value)) return "não pode usar caminho absoluto Windows";
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:\/\//.test(value)) return "não pode ser URL";
  const parts = value.split("/");
  if (parts.some((part) => part === "" || part === "." || part === ".."))
    return "deve ser canônico e não pode atravessar diretórios";
  return undefined;
}

/** A canonical POSIX path resolved only against the production directory. */
export const portableProjectPathSchema = z
  .string()
  .min(1)
  .max(500)
  .superRefine((value, ctx) => {
    const issue = portablePathIssue(value);
    if (issue) ctx.addIssue({ code: "custom", message: issue });
  });

export function isPortableProjectPath(value: unknown): value is string {
  return portableProjectPathSchema.safeParse(value).success;
}

export function parsePortableProjectPath(value: unknown): string {
  return portableProjectPathSchema.parse(value);
}

export const portableReferencesSchema = z
  .array(portableProjectPathSchema)
  .default([])
  .superRefine((references, ctx) => {
    if (new Set(references).size !== references.length)
      ctx.addIssue({ code: "custom", message: "Referências duplicadas." });
  });

const continuityValue = z.string().trim().min(1).max(2_000);

export const continuitySchema = z
  .object({
    face: continuityValue,
    hair: continuityValue,
    beard: continuityValue,
    skin_tone: continuityValue,
    apparent_age: continuityValue,
    proportions: continuityValue,
    wardrobe: continuityValue,
    accessories: continuityValue,
    makeup: continuityValue,
    voice: continuityValue,
    associated_setting: continuityValue,
    between_shots: continuityValue,
  })
  .strict();

export const personSchema = z
  .object({
    id: personIdSchema,
    display_name: z.string().trim().min(1).max(200),
    real_person: z.boolean(),
    identity_references: portableReferencesSchema,
    voice_references: portableReferencesSchema,
    wardrobe_references: portableReferencesSchema,
    performance_references: portableReferencesSchema,
    created_at: z.iso.datetime(),
    notes: z.string().max(10_000).default(""),
    voice_profile_id: voiceProfileIdSchema.optional(),
    continuity: continuitySchema,
  })
  .strict();
export type Person = z.infer<typeof personSchema>;

export const voiceProfileStatusSchema = z.enum([
  "draft",
  "reference_only",
  "pending",
  "ready",
  "disabled",
  "failed",
]);

export const voiceProfileSchema = z
  .object({
    id: voiceProfileIdSchema,
    person_id: personIdSchema,
    provider: z.string().trim().min(1).max(200),
    provider_voice_id: z.string().trim().min(1).max(500).optional(),
    status: voiceProfileStatusSchema,
    references: portableReferencesSchema,
    created_at: z.iso.datetime(),
  })
  .strict()
  .superRefine((profile, ctx) => {
    if (profile.status === "ready" && profile.references.length === 0)
      ctx.addIssue({
        code: "custom",
        path: ["references"],
        message: "Perfil ready exige ao menos uma referência de voz.",
      });
  });
export type VoiceProfile = z.infer<typeof voiceProfileSchema>;

const direction = z.string().trim().min(1).max(4_000);

export const voicePerformanceSchema = z
  .object({
    timing: direction,
    pauses: direction,
    emotion: direction,
    breathing: direction,
    intention: direction,
  })
  .strict();

export const facialPerformanceSchema = z
  .object({
    expression: direction,
    head_movement: direction,
    eye_line: direction,
  })
  .strict();

export const bodyPerformanceSchema = z
  .object({
    gestures: direction,
    posture: direction,
    movement: direction,
  })
  .strict();

export const performanceCaptureSchema = z
  .object({
    enabled: z.boolean(),
    audio_and_acting_together: z.boolean(),
    references: portableReferencesSchema,
    notes: z.string().max(10_000).default(""),
  })
  .strict();

export const performanceSchema = z
  .object({
    person_id: personIdSchema,
    shot_id: z
      .string()
      .regex(/^SHOT_\d{3,6}$/)
      .optional(),
    voice_performance: voicePerformanceSchema,
    facial_performance: facialPerformanceSchema,
    body_performance: bodyPerformanceSchema,
    performance_capture: performanceCaptureSchema,
    created_at: z.iso.datetime(),
  })
  .strict();
export type Performance = z.infer<typeof performanceSchema>;
