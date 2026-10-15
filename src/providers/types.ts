export interface McpTransport {
  listTools(): Promise<string[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
}

export interface HiggsfieldMediaInput {
  role:
    | "image"
    | "start_image"
    | "end_image"
    | "video"
    | "audio"
    | "ref_element"
    | "image_references"
    | "video_references"
    | "audio_references";
  value: string;
}

export interface HiggsfieldVideoParams extends Record<string, unknown> {
  model: string;
  prompt?: string;
  aspect_ratio?: string;
  count?: number;
  duration?: number;
  folder_id?: string;
  medias?: HiggsfieldMediaInput[];
  use_free_gens?: boolean;
  use_unlim?: boolean;
}

export interface PrepareVideoOptions {
  /** HTTPS media is imported by Higgsfield during submission. */
  allowHttpsAutoUpload?: boolean;
}

export interface PreparedHiggsfieldVideo {
  readonly provider: "higgsfield-mcp";
  readonly tool: "higgsfield_generate_video";
  readonly arguments: { readonly params: HiggsfieldVideoParams };
  readonly paid: true;
  readonly sideEffects: readonly ["may-spend-credits", "submits-generation"];
}

export interface PaidAction {
  provider: "higgsfield-mcp";
  operation: "generate-video";
  tool: "higgsfield_generate_video";
  arguments: { readonly params: HiggsfieldVideoParams };
}

/**
 * The core owns budget reservation and confirmation. The guard must fail
 * closed and return literal true only after consuming its reservation.
 */
export type OneUsePaidAuthorizationGuard = (
  action: Readonly<PaidAction>,
) => boolean | Promise<boolean>;

export interface ProviderDetection {
  provider: "higgsfield-mcp";
  available: boolean;
  generationReady: boolean;
  discoveredTools: string[];
  missingTools: string[];
}

export interface HiggsfieldModel {
  id: string;
  name?: string;
  description?: string;
  output_type?: "image" | "video" | "audio" | "3d";
  aspect_ratios?: string[];
  durations?: number[];
  duration_range?: { min: number; max: number };
  credit_unit?: "per_image" | "per_second";
  credits_per_unit?: number;
  provider_name?: string;
  tags?: string[];
  [key: string]: unknown;
}

export interface VideoCostEstimate {
  known: boolean;
  credits?: number;
  unit?: "per_image" | "per_second";
  rate?: number;
  reason?: string;
}
