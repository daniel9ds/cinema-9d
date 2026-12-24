import { z } from "zod";
import type { Person, VoiceProfile } from "./people.js";
import type { ModelChoice } from "../providers/model-router.js";
import type {
  VoiceCloneAction,
  ScopedPreproductionAuthorization,
  VoicePreviewAction,
  ScopedVoicePreviewAuthorization,
} from "./preproduction-costs.schema.js";
import type {
  KeyframeAction,
  KeyframeAuthorization,
} from "./keyframe-costs.schema.js";
import type {
  ProductionCreditAction,
  ScopedProductionAuthorization,
} from "./production-costs.schema.js";

export const PREPARATION_STEPS = [
  "visual_reference",
  "identity",
  "text",
  "voice",
  "performance",
  "lip_sync",
] as const;
export type PreparationStep = (typeof PREPARATION_STEPS)[number];

export const STAGES = [
  "briefing",
  "concept",
  "script",
  "shotlist",
  "cinematography",
  "storyboard",
  "references",
  "characters",
  "voice",
  "provider_selection",
  "generation",
  "qc",
  "rough_cut",
  "sound",
  "color",
  "upscale",
  "master",
] as const;
export type Stage = (typeof STAGES)[number];
export const GATES = [
  "briefing",
  "concept",
  "script",
  "shotlist",
  "storyboard",
  "characters",
  "voice",
  "generation",
  "rough_cut",
  "color",
  "master",
] as const;
export type Gate = (typeof GATES)[number];
export const DIRECTOR_HOSTS = ["codex", "claude", "manual"] as const;
export type DirectorHost = (typeof DIRECTOR_HOSTS)[number];
export interface DirectorIdentity {
  readonly director: DirectorHost;
  readonly session: string;
}
export const LABELS: Record<Stage, string> = {
  briefing: "Briefing",
  concept: "Conceito",
  script: "Roteiro",
  shotlist: "Decupagem",
  cinematography: "Fotografia",
  storyboard: "Storyboard / Keyframes",
  references: "Referências",
  characters: "Personagens / Continuidade",
  voice: "Voz / Performance",
  provider_selection: "Seleção de modelos",
  generation: "Geração / Takes",
  qc: "Revisão / QC",
  rough_cut: "Rough cut",
  sound: "Sound design",
  color: "Color / Finishing",
  upscale: "Upscale opcional",
  master: "Master",
};
export const AGENT_FOR: Record<Stage, string> = {
  briefing: "00-director-general",
  concept: "01-creative-director",
  script: "02-screenwriter",
  shotlist: "03-shot-director",
  cinematography: "04-cinematographer",
  storyboard: "05-storyboard",
  references: "05-storyboard",
  characters: "07-continuity",
  voice: "08-performance",
  provider_selection: "06-ai-video-supervisor",
  generation: "06-ai-video-supervisor",
  qc: "06-ai-video-supervisor",
  rough_cut: "10-editor",
  sound: "09-sound-designer",
  color: "11-colorist",
  upscale: "11-colorist",
  master: "12-mastering",
};
export const projectSchema = z
  .object({
    name: z.string().min(1).max(100),
    active_director: z.enum(DIRECTOR_HOSTS).default("codex"),
    client: z.string().default(""),
    objective: z.string().min(1),
    product: z.string().default(""),
    audience: z.string().default(""),
    duration: z.number().positive().max(3600),
    formats: z.array(z.enum(["16:9", "9:16", "1:1"])).min(1),
    platforms: z.array(z.string()).default([]),
    language: z.string().default("pt-BR"),
    dialogue: z.boolean().default(false),
    voiceover: z.boolean().default(false),
    characters: z.string().default("Nenhum"),
    realImages: z.string().default("Nenhuma"),
    realVideos: z.string().default("Nenhum"),
    visualIdentity: z.string().default("Não informada"),
    references: z.string().default("Nenhuma"),
    musicReference: z.string().default("Nenhuma"),
    style: z.string().default("Natural"),
    productionMode: z
      .enum(["rapid", "social", "advertising", "cinema", "custom"])
      .default("advertising"),
    customRules: z.string().default(""),
    costControl: z
      .object({
        currency: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .default("BRL"),
        maxBudgetMinor: z.number().int().nonnegative().safe().default(0),
        allowPaid: z.boolean().default(false),
        maxVariationsPerShot: z.number().int().min(1).max(100).default(2),
        autoRegenerate: z.boolean().default(false),
        upscale: z.boolean().default(false),
        premiumQc: z.boolean().default(false),
        relight: z.boolean().default(false),
      })
      .default({
        currency: "BRL",
        maxBudgetMinor: 0,
        allowPaid: false,
        maxVariationsPerShot: 2,
        autoRegenerate: false,
        upscale: false,
        premiumQc: false,
        relight: false,
      }),
    approvals: z
      .object({
        mode: z.enum(["guided", "semi", "automatic", "custom"]).default("semi"),
        gates: z.array(z.enum(GATES)).default([]),
      })
      .default({ mode: "semi", gates: [] }),
    claude: z
      .object({
        mode: z.enum(["off", "review", "selective"]).default("off"),
        stages: z.array(z.enum(STAGES)).default([]),
      })
      .default({ mode: "off", stages: [] }),
    reviewer: z
      .object({
        host: z.enum(DIRECTOR_HOSTS),
        mode: z.enum(["off", "review", "selective"]),
        stages: z.array(z.enum(STAGES)),
      })
      .optional(),
    preparation: z
      .object({
        gates: z.array(z.enum(PREPARATION_STEPS)),
        require_identity_approval: z.boolean().optional(),
        speech_order: z.enum(["voice_first", "video_first"]).optional(),
        video_first_reason: z.string().min(1).optional(),
        speech_render: z.enum(["lip_sync", "native"]).optional(),
      })
      .strict()
      .optional(),
    routing: z
      .object({ preferred_model: z.string().trim().min(1).max(100) })
      .strict()
      .optional(),
    deliverables: z
      .array(z.enum(["MP4 H.264", "EDL", "JSON timeline"]))
      .min(1)
      .default(["MP4 H.264"]),
    demo: z.boolean().default(false),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (
      p.preparation?.speech_order === "video_first" &&
      !p.preparation.video_first_reason?.trim()
    )
      ctx.addIssue({
        code: "custom",
        path: ["preparation", "video_first_reason"],
        message: "Ordem video_first exige escolha explícita e motivo.",
      });
    if (
      p.preparation?.speech_render === "native" &&
      p.preparation.speech_order === "video_first"
    )
      ctx.addIssue({
        code: "custom",
        path: ["preparation", "speech_render"],
        message: "Fala nativa exige voz aprovada antes do vídeo (voice_first).",
      });
    if (p.productionMode === "custom" && !p.customRules.trim())
      ctx.addIssue({
        code: "custom",
        path: ["customRules"],
        message: "Defina as regras do modo Personalizado.",
      });
    if (new Set(p.formats).size !== p.formats.length)
      ctx.addIssue({
        code: "custom",
        path: ["formats"],
        message: "Formatos duplicados.",
      });
  });
export type ProjectConfig = z.infer<typeof projectSchema>;
export function gatesFor(config: ProjectConfig): Gate[] {
  return config.approvals.mode === "guided"
    ? [...GATES]
    : config.approvals.mode === "semi"
      ? ["concept", "storyboard", "rough_cut", "master"]
      : config.approvals.mode === "automatic"
        ? []
        : config.approvals.gates;
}
export const shotSchema = z.object({
  id: z.string().regex(/^SHOT_\d{3,6}$/),
  duration: z.number().positive().max(120),
  prompt: z.string().min(1),
  features: z.array(z.string()).default([]),
  description: z.string().default(""),
  dialogue: z.string().default(""),
  person_id: z
    .string()
    .regex(/^PERSON_\d{3,6}$/)
    .optional(),
  real_person_identity: z.boolean().optional(),
  voice_profile_id: z
    .string()
    .regex(/^VOICE_PROFILE_\d{3,6}$/)
    .optional(),
  performance_capture_required: z.boolean().optional(),
  performance: z
    .object({
      directed: z.boolean().optional(),
      facial: z.boolean().optional(),
      body: z.boolean().optional(),
      capture: z.boolean().optional(),
    })
    .strict()
    .optional(),
});
export type ShotInput = z.infer<typeof shotSchema>;
export interface Artifact {
  path: string;
  sha256: string;
  kind: "document" | "media" | "manifest";
  createdAt: string;
  executor: string;
  demo: boolean;
}
export interface Approval {
  by: string;
  at: string;
  reason: string;
  fingerprint: string;
}
export interface StageState {
  status:
    | "pending"
    | "working"
    | "awaiting_review"
    | "awaiting_approval"
    | "complete";
  artifacts: Artifact[];
  approval?: Approval;
  completedAt?: string;
  review?: {
    status: "pending" | "complete" | "waived";
    by?: string;
    reason?: string;
  };
}
export interface Take {
  file: string;
  sha256: string;
  at: string;
  source: "import" | "synthetic" | "higgsfield";
  jobId?: string;
  preparationFingerprint?: string;
  /** Local trim of another take of this shot; it is not a new attempt. */
  derivedFrom?: string;
  /** Accepted review of natively generated speech, bound to this file's hash. */
  speechReview?: Artifact;
}
export interface Shot extends ShotInput {
  takes: Take[];
  selected?: string;
  selectionHistory: Array<{
    selected: string;
    reason: string;
    by: string;
    at: string;
  }>;
  options: {
    upscale: boolean;
    premiumQc: boolean;
    relight: boolean;
    autoRegenerate: boolean;
  };
  route?: {
    provider: string;
    model: string;
    reason: string;
  } & Partial<ModelChoice>;
}
export interface Task {
  id: string;
  stage: Stage;
  agent: string;
  path: string;
  inputFingerprint: string;
  status: "pending" | "complete" | "invalidated";
  executor?: string;
  resultPaths?: string[];
  createdAt: string;
  completedAt?: string;
}
/** Local voice the operator declared as the source of a remote upload. */
export interface VoiceSource {
  mediaId: string;
  path: string;
  sha256: string;
}
export interface MonetaryPaidAction {
  id: string;
  shotId: string;
  kind: "generation" | "upscale" | "premiumQc" | "relight" | "claude";
  costBasis?: "money";
  params: Record<string, unknown>;
  voiceSource?: VoiceSource;
  fingerprint: string;
  amountMinor: number;
  currency: string;
  credits: number;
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
  jobId?: string;
  actualMinor?: number;
  note?: string;
}
export type PaidAction = MonetaryPaidAction | ProductionCreditAction;
export interface ProfileEntry<T> {
  profile: T;
  artifact: Artifact;
  references: Artifact[];
}
export interface PreparationRecord {
  id: string;
  shotId: string;
  step: PreparationStep;
  artifact: Artifact;
  dependencies: Artifact[];
  inputFingerprint: string;
  approval?: Approval;
  invalidated?: boolean;
}
export interface ProjectState {
  schemaVersion: 1;
  id: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  config: ProjectConfig;
  director_session: (DirectorIdentity & { openedAt: string }) | null;
  stages: Record<Stage, StageState>;
  people?: ProfileEntry<Person>[];
  voice_profiles?: ProfileEntry<VoiceProfile>[];
  preparations?: PreparationRecord[];
  shots: Shot[];
  tasks: Task[];
  costs: PaidAction[];
  scopedProductionAuthorization?: ScopedProductionAuthorization;
  productionAuthorizations?: ScopedProductionAuthorization[];
  scopedPreproductionAuthorization?: ScopedPreproductionAuthorization;
  preproductionCosts?: VoiceCloneAction[];
  scopedVoicePreviewAuthorization?: ScopedVoicePreviewAuthorization;
  voicePreviewCosts?: VoicePreviewAction[];
  keyframeAuthorization?: KeyframeAuthorization;
  keyframeCosts?: KeyframeAction[];
  covers?: Array<{
    format: "16:9" | "9:16" | "1:1";
    artifact: Artifact;
    by: string;
    reason: string;
    at: string;
  }>;
  vfxArtifacts?: Array<{
    stage: Stage;
    scene: Artifact;
    output: Artifact;
    transport?: "local-python" | "blender-mcp-official";
    receipt?: Artifact;
    source?: Artifact;
    at: string;
  }>;
  events: Array<{ at: string; type: string; detail: string }>;
}
export function stageId(value: string): Stage {
  return z.enum(STAGES).parse(value);
}
