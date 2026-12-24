import {
  AuthorizationAlreadyUsedError,
  ExternalMediaConsentRequiredError,
  InvalidProviderRequestError,
  PaidActionAuthorizationError,
  SubmissionAlreadyAttemptedError,
} from "./errors.js";
import { matchingMcpTools, McpBridge } from "./mcp-bridge.js";
import type {
  HiggsfieldModel,
  HiggsfieldVideoParams,
  McpTransport,
  OneUsePaidAuthorizationGuard,
  PrepareVideoOptions,
  PreparedHiggsfieldVideo,
  ProviderDetection,
  VideoCostEstimate,
} from "./types.js";

const GENERATE_VIDEO = "higgsfield_generate_video" as const;
const MODELS_SEARCH = "higgsfield_models_search";
const MODELS_GET = "higgsfield_models_get";
const ESTIMATE_VIDEO = "higgsfield_estimate_video_cost";
const KNOWN_TOOLS = [GENERATE_VIDEO, MODELS_SEARCH, MODELS_GET];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasHttpsMedia(params: HiggsfieldVideoParams): boolean {
  return (params.medias ?? []).some(({ value }) => /^https:\/\//i.test(value));
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value))
    return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function cloneParams(params: HiggsfieldVideoParams): HiggsfieldVideoParams {
  return deepFreeze(structuredClone(params));
}

function validateParams(
  params: HiggsfieldVideoParams,
  options: PrepareVideoOptions,
): void {
  if (
    !isRecord(params) ||
    typeof params.model !== "string" ||
    params.model.trim() === ""
  ) {
    throw new InvalidProviderRequestError(
      "params.model e obrigatorio para gerar video.",
    );
  }
  if (params.prompt !== undefined && typeof params.prompt !== "string") {
    throw new InvalidProviderRequestError("params.prompt deve ser texto.");
  }
  if (
    params.duration !== undefined &&
    (!Number.isInteger(params.duration) || params.duration < 1)
  ) {
    throw new InvalidProviderRequestError(
      "params.duration deve ser um numero inteiro positivo.",
    );
  }
  if (
    params.count !== undefined &&
    (!Number.isInteger(params.count) || params.count < 1 || params.count > 4)
  ) {
    throw new InvalidProviderRequestError(
      "params.count deve estar entre 1 e 4.",
    );
  }
  if (params.medias !== undefined) {
    if (!Array.isArray(params.medias)) {
      throw new InvalidProviderRequestError(
        "params.medias deve ser uma lista.",
      );
    }
    for (const media of params.medias) {
      if (
        !isRecord(media) ||
        typeof media.role !== "string" ||
        typeof media.value !== "string" ||
        !media.value
      ) {
        throw new InvalidProviderRequestError(
          "Cada referencia de midia precisa de role e value.",
        );
      }
    }
  }
  if (hasHttpsMedia(params) && options.allowHttpsAutoUpload !== true) {
    throw new ExternalMediaConsentRequiredError();
  }
}

function modelItems(decoded: unknown): HiggsfieldModel[] {
  if (!isRecord(decoded)) return [];
  const values = Array.isArray(decoded.items)
    ? decoded.items
    : decoded.id
      ? [decoded]
      : [];
  return values.filter(
    (item): item is HiggsfieldModel =>
      isRecord(item) && typeof item.id === "string",
  );
}

export class HiggsfieldProvider {
  readonly name = "higgsfield-mcp" as const;
  private readonly bridge: McpBridge;
  private readonly consumedGuards = new WeakSet<OneUsePaidAuthorizationGuard>();
  private readonly attemptedRequests = new WeakSet<PreparedHiggsfieldVideo>();

  constructor(transport: McpTransport) {
    this.bridge = new McpBridge(transport);
  }

  async detect(): Promise<ProviderDetection> {
    const tools = await this.bridge.tools();
    const discoveredTools = KNOWN_TOOLS.filter(
      (tool) => matchingMcpTools(tool, tools).length > 0,
    );
    const missingTools = KNOWN_TOOLS.filter(
      (tool) => !discoveredTools.includes(tool),
    );
    return {
      provider: this.name,
      available: discoveredTools.length > 0,
      // Two generation tools would be ambiguous, so neither is ready.
      generationReady: matchingMcpTools(GENERATE_VIDEO, tools).length === 1,
      discoveredTools,
      missingTools,
    };
  }

  /** Fails before any reservation when the paid tool is missing or ambiguous. */
  async assertGenerationTool(): Promise<void> {
    await this.bridge.resolve(GENERATE_VIDEO);
  }

  async listModels(query = "video", limit = 20): Promise<HiggsfieldModel[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new InvalidProviderRequestError(
        "limit deve ser um inteiro entre 1 e 100.",
      );
    }
    const decoded = await this.bridge.call(MODELS_SEARCH, {
      query,
      type: "video",
      limit,
    });
    return modelItems(decoded);
  }

  async getModel(modelId: string): Promise<HiggsfieldModel | undefined> {
    if (!modelId.trim())
      throw new InvalidProviderRequestError("modelId e obrigatorio.");
    const decoded = await this.bridge.call(MODELS_GET, { model_id: modelId });
    return modelItems(decoded)[0];
  }

  prepareVideo(
    params: HiggsfieldVideoParams,
    options: PrepareVideoOptions = {},
  ): PreparedHiggsfieldVideo {
    validateParams(params, options);
    return deepFreeze({
      provider: this.name,
      tool: GENERATE_VIDEO,
      arguments: { params: cloneParams(params) },
      paid: true,
      sideEffects: ["may-spend-credits", "submits-generation"] as const,
    });
  }

  async estimateVideo(
    params: HiggsfieldVideoParams,
    options: PrepareVideoOptions = {},
  ): Promise<VideoCostEstimate> {
    validateParams(params, options);
    const tools = await this.bridge.tools();
    if (matchingMcpTools(ESTIMATE_VIDEO, tools).length) {
      const quote = await this.bridge.call(ESTIMATE_VIDEO, {
        params: cloneParams(params),
      });
      const cost = isRecord(quote) && isRecord(quote.cost) ? quote.cost : {};
      const credits = cost.credits_exact ?? cost.credits;
      return typeof credits === "number" &&
        Number.isFinite(credits) &&
        credits >= 0
        ? { known: true, credits }
        : {
            known: false,
            reason: "A cotacao do provider nao informou creditos.",
          };
    }
    const model = await this.getModel(params.model);
    if (
      !model ||
      model.credits_per_unit === undefined ||
      model.credit_unit === undefined
    ) {
      return {
        known: false,
        reason: "O catalogo MCP nao informou preco para este modelo.",
      };
    }
    const count = params.count ?? 1;
    if (model.credit_unit === "per_second") {
      if (params.duration === undefined) {
        return {
          known: false,
          unit: model.credit_unit,
          rate: model.credits_per_unit,
          reason: "Informe duration para calcular o custo.",
        };
      }
      return {
        known: true,
        credits: model.credits_per_unit * params.duration * count,
        unit: model.credit_unit,
        rate: model.credits_per_unit,
      };
    }
    return {
      known: true,
      credits: model.credits_per_unit * count,
      unit: model.credit_unit,
      rate: model.credits_per_unit,
    };
  }

  /**
   * Performs exactly one paid MCP submission. The core must provide a fresh
   * guard for every call. This method intentionally has no retry path.
   */
  async submitVideo(
    request: PreparedHiggsfieldVideo,
    authorize: OneUsePaidAuthorizationGuard,
  ): Promise<unknown> {
    if (request.provider !== this.name || request.tool !== GENERATE_VIDEO) {
      throw new InvalidProviderRequestError(
        "A requisicao preparada nao pertence ao Higgsfield MCP.",
      );
    }
    if (this.attemptedRequests.has(request))
      throw new SubmissionAlreadyAttemptedError();
    if (this.consumedGuards.has(authorize))
      throw new AuthorizationAlreadyUsedError();
    this.consumedGuards.add(authorize);
    this.attemptedRequests.add(request);
    const snapshot = deepFreeze(structuredClone(request.arguments));
    let allowed: boolean;
    try {
      allowed = await authorize(
        deepFreeze({
          provider: this.name,
          operation: "generate-video",
          tool: GENERATE_VIDEO,
          arguments: snapshot,
        }),
      );
    } catch (error) {
      this.attemptedRequests.delete(request);
      throw error;
    }
    if (allowed !== true) {
      this.attemptedRequests.delete(request);
      throw new PaidActionAuthorizationError();
    }
    this.attemptedRequests.add(request);
    return this.bridge.call(request.tool, snapshot);
  }
}

export type {
  HiggsfieldModel,
  HiggsfieldVideoParams,
  OneUsePaidAuthorizationGuard,
  PreparedHiggsfieldVideo,
  ProviderDetection,
  VideoCostEstimate,
} from "./types.js";
