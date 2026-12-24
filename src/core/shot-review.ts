import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import type { ProjectState } from "./schema.js";
import { hash, safePath, type Store } from "./storage.js";

const CHECKS = [
  "identity",
  "wardrobe",
  "anatomy",
  "scale",
  "camera",
  "continuity",
  "voice",
  "lipsync",
  "brand",
  "sound",
  "technical",
  "gesture_continuity_after_cuts",
  "brand_names_and_transcription",
] as const;

type Check = (typeof CHECKS)[number];

const legacyChecks: Record<string, Check> = {
  identity: "identity",
  wardrobe: "wardrobe",
  anatomy_and_hands: "anatomy",
  scale_and_ground_contact: "scale",
  camera_parallax_and_path: "camera",
  spatial_temporal_continuity: "continuity",
  voice_identity_and_text: "voice",
  phonetic_lip_sync_and_performance: "lipsync",
  brand_tracking_and_occlusion: "brand",
  sound_and_peaks: "sound",
  duration_resolution_fps_codec: "technical",
  gesture_continuity_after_cuts: "gesture_continuity_after_cuts",
  brand_names_and_transcription: "brand_names_and_transcription",
};

const checkSchema = z.enum(["pass", "fail", "not_applicable", "pending"]);
const canonicalChecksSchema = z
  .object(
    Object.fromEntries(CHECKS.map((key) => [key, checkSchema])) as Record<
      Check,
      typeof checkSchema
    >,
  )
  .strict();

const reviewSchema = z
  .object({
    shot: z.string().regex(/^SHOT_\d{3,6}$/),
    take: z.string().min(1),
    take_sha256: z.string().regex(/^[a-f0-9]{64}$/),
    reviewer: z.string().trim().min(1),
    reviewed_at: z.string().datetime({ offset: true }),
    scope: z.enum(["full_video", "sampled_frames"]),
    checks: canonicalChecksSchema,
    evidence: z
      .array(
        z
          .object({
            check: z.enum(CHECKS),
            observation: z.string().trim().min(1),
          })
          .strict(),
      )
      .default([]),
    not_applicable_reasons: z
      .partialRecord(z.enum(CHECKS), z.string().trim().min(1))
      .default({}),
    limitations: z.array(z.string().trim().min(1)).default([]),
    decision: z.enum([
      "pending",
      "accept",
      "local_correction",
      "extra_lip_sync",
      "request_regeneration",
    ]),
    correction_plan: z.string(),
    additional_paid_action: z.boolean(),
    payment_approval_reference: z.string(),
  })
  .strict();

export type ShotReview = z.infer<typeof reviewSchema>;
export interface ShotReviewDiagnostic {
  valid: boolean;
  ready: boolean;
  issues: string[];
  review?: ShotReview;
  /** Informational only. It never approves a gate, payment, dispatch, or take. */
  readonly: true;
}

function normalize(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const source = raw as Record<string, unknown>;
  const checks = source.checks;
  if (!checks || typeof checks !== "object" || Array.isArray(checks))
    return raw;
  const normalized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(checks)) {
    const canonical = legacyChecks[key];
    if (canonical) normalized[canonical] = value;
    else normalized[key] = value;
  }
  const { review_scope: legacyScope, ...rest } = source;
  return {
    ...rest,
    scope: source.scope ?? legacyScope,
    checks: normalized,
    not_applicable_reasons: source.not_applicable_reasons ?? {},
    correction_plan: source.correction_plan ?? "",
  };
}

function schemaIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const location = issue.path.length ? issue.path.join(".") : "review";
    return `${location}: ${issue.message}`;
  });
}

/**
 * Checks a shot QC document without writing state or treating its evidence as
 * automatic proof of visual/audio quality.
 */
export async function checkShotReview(
  store: Store,
  project: string,
  shotId: string,
  relativeFile: string,
): Promise<ShotReviewDiagnostic> {
  return evaluateShotReview(
    await store.load(project),
    await store.dir(project),
    shotId,
    relativeFile,
  );
}

/** Same check over an already loaded state, usable inside a transaction. */
export async function evaluateShotReview(
  state: ProjectState,
  directory: string,
  shotId: string,
  relativeFile: string,
): Promise<ShotReviewDiagnostic> {
  // Deliberately outside the diagnostic catch: unsafe input paths are rejected.
  const reviewPath = await safePath(directory, relativeFile);
  const issues: string[] = [];
  let raw: unknown;
  try {
    const text = await readFile(reviewPath, "utf8");
    raw =
      path.extname(relativeFile).toLowerCase() === ".json"
        ? JSON.parse(text)
        : parse(text);
  } catch (error) {
    return {
      valid: false,
      ready: false,
      issues: [`Não foi possível ler o laudo: ${(error as Error).message}`],
      readonly: true,
    };
  }

  const parsed = reviewSchema.safeParse(normalize(raw));
  if (!parsed.success)
    return {
      valid: false,
      ready: false,
      issues: schemaIssues(parsed.error),
      readonly: true,
    };

  const review = parsed.data;
  if (review.shot !== shotId)
    issues.push("O campo shot não corresponde ao shot solicitado.");
  const shot = state.shots.find((candidate) => candidate.id === shotId);
  if (!shot) issues.push("Shot não encontrado no estado autoritativo.");

  const expectedTakePath = `shots/${shotId}/${shot ? path.basename(review.take) : ""}`;
  if (review.take !== expectedTakePath)
    issues.push(
      `take deve ser um caminho relativo no formato shots/${shotId}/ARQUIVO.`,
    );
  const take = shot?.takes.find(
    (candidate) => `shots/${shotId}/${candidate.file}` === review.take,
  );
  if (!take) issues.push("Take não está registrado no shot informado.");
  if (take && review.take_sha256 !== take.sha256)
    issues.push("take_sha256 diverge do hash registrado no estado.");

  if (take && review.take === expectedTakePath) {
    try {
      const actualHash = hash(
        await readFile(await safePath(directory, review.take)),
      );
      if (actualHash !== take.sha256)
        issues.push("Arquivo do take foi alterado desde o registro no estado.");
      if (actualHash !== review.take_sha256)
        issues.push("take_sha256 diverge do arquivo atual.");
    } catch (error) {
      issues.push(
        `Arquivo do take não pôde ser verificado: ${(error as Error).message}`,
      );
    }
  }

  const evidenceChecks = new Set(review.evidence.map((item) => item.check));
  for (const check of CHECKS) {
    const result = review.checks[check];
    if (result === "pass" && !evidenceChecks.has(check))
      issues.push(`checks.${check}: resultado pass exige evidência.`);
    if (result === "not_applicable" && !review.not_applicable_reasons[check])
      issues.push(`checks.${check}: not_applicable exige justificativa.`);
  }

  if (review.decision === "accept") {
    if (review.scope !== "full_video")
      issues.push("accept exige revisão do vídeo completo.");
    for (const check of CHECKS) {
      if (review.checks[check] === "pending" || review.checks[check] === "fail")
        issues.push(
          `accept não permite checks.${check}=${review.checks[check]}.`,
        );
    }
  }
  if (
    ["local_correction", "extra_lip_sync", "request_regeneration"].includes(
      review.decision,
    ) &&
    !review.correction_plan.trim()
  )
    issues.push("A decisão de correção exige correction_plan.");

  const valid = issues.length === 0;
  const ready =
    valid &&
    review.decision !== "pending" &&
    !Object.values(review.checks).includes("pending");
  return { valid, ready, issues, review, readonly: true };
}
