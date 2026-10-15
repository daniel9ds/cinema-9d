import { z } from "zod";

export const HIGGSFIELD_API_ORIGIN = "https://api.higgsfield.ai";
const requestIdSchema = z.string().uuid();
const requestStatusSchema = z.object({
  request_id: requestIdSchema,
  status: z.enum([
    "queued",
    "in_progress",
    "nsfw",
    "failed",
    "completed",
    "canceled",
  ]),
});
export type HiggsfieldApiRequestStatus = z.infer<typeof requestStatusSchema>;
export interface HiggsfieldApiReadiness {
  provider: "higgsfield-api";
  endpoint: string;
  credential: "missing" | "present" | "invalid_format";
  authentication: "not_verified";
  generationEnabled: false;
  httpRuntime: boolean;
}
export class HiggsfieldApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "HiggsfieldApiError";
  }
}

/** Native Node HTTPS client: offline detection and read-only status endpoint.
 * POST generation is disabled until integrated with the durable project ledger.
 */
export class HiggsfieldApiProvider {
  readonly name = "Higgsfield API";
  #key?: string;
  #fetch: typeof fetch;
  #timeoutMs: number;

  constructor(
    options: { apiKey?: string; fetch?: typeof fetch; timeoutMs?: number } = {},
  ) {
    this.#key = options.apiKey ?? process.env.HF_API_KEY;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#timeoutMs = options.timeoutMs ?? 15_000;
    if (
      !Number.isInteger(this.#timeoutMs) ||
      this.#timeoutMs < 1 ||
      this.#timeoutMs > 60_000
    )
      throw new HiggsfieldApiError(
        "INVALID_TIMEOUT",
        "Timeout deve estar entre 1 e 60000 ms.",
      );
  }

  detect(): HiggsfieldApiReadiness {
    const key = this.#key;
    return {
      provider: "higgsfield-api",
      endpoint: HIGGSFIELD_API_ORIGIN,
      credential: !key?.trim()
        ? "missing"
        : /\s/.test(key) || key.length > 8192
          ? "invalid_format"
          : "present",
      authentication: "not_verified",
      generationEnabled: false,
      httpRuntime: typeof this.#fetch === "function",
    };
  }

  /** One GET for an existing request. No returned URLs, redirects or retries.
   * Returns only validated identifiers/status, never provider error text/secrets. */
  async getRequestStatus(
    requestId: string,
  ): Promise<HiggsfieldApiRequestStatus> {
    if (!requestIdSchema.safeParse(requestId).success)
      throw new HiggsfieldApiError(
        "INVALID_REQUEST_ID",
        "Informe o UUID de um request já existente na sua conta da API.",
      );
    const readiness = this.detect();
    if (readiness.credential !== "present")
      throw new HiggsfieldApiError(
        "CREDENTIAL_NOT_CONFIGURED",
        "Configure HF_API_KEY com a chave completa no .env local.",
      );
    if (!readiness.httpRuntime)
      throw new HiggsfieldApiError(
        "HTTP_RUNTIME_MISSING",
        "Use Node.js 22 ou superior com fetch disponível.",
      );
    let response: Response;
    try {
      response = await this.#fetch(
        `${HIGGSFIELD_API_ORIGIN}/requests/${requestId}/status`,
        {
          method: "GET",
          headers: {
            Authorization: `Key ${this.#key}`,
            Accept: "application/json",
          },
          redirect: "error",
          signal: AbortSignal.timeout(this.#timeoutMs),
        },
      );
    } catch {
      throw new HiggsfieldApiError(
        "NETWORK_ERROR",
        "Consulta indisponível ou timeout. Nenhuma geração foi enviada e não houve retry.",
      );
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      const messages: Record<number, string> = {
        401: "A API recusou a credencial. Confira a chave no portal.",
        403: "A API recusou o acesso. Confira as permissões da conta.",
        404: "Request não encontrado ou não pertence à conta. A autenticação não foi confirmada.",
        429: "Limite de consultas atingido. Tente mais tarde.",
      };
      throw new HiggsfieldApiError(
        "HTTP_ERROR",
        messages[response.status] ?? "A API não concluiu a consulta de status.",
        response.status,
      );
    }
    let result: HiggsfieldApiRequestStatus;
    try {
      result = requestStatusSchema.parse(await response.json());
    } catch {
      throw new HiggsfieldApiError(
        "INVALID_RESPONSE",
        "Resposta da API fora do contrato esperado.",
      );
    }
    if (result.request_id !== requestId)
      throw new HiggsfieldApiError(
        "REQUEST_MISMATCH",
        "A resposta não corresponde ao request consultado.",
      );
    return result;
  }

  submitVideo(): never {
    throw new HiggsfieldApiError(
      "PAID_API_DISABLED",
      "Geração por API permanece bloqueada. Requer integração ao ledger e aprovação paga explícita. Use o fluxo MCP existente.",
    );
  }
}
