export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = new.target.name;
  }
}

export class ProviderNotConfiguredError extends ProviderError {
  constructor(provider: string, roadmapVersion: string) {
    super(
      `O provider ${provider} ainda nao esta configurado. Integracao prevista para ${roadmapVersion}.`,
      "NOT_CONFIGURED",
    );
  }
}

export class McpToolUnavailableError extends ProviderError {
  constructor(tool: string) {
    super(
      `A ferramenta MCP ${tool} nao esta disponivel no runtime atual.`,
      "MCP_TOOL_UNAVAILABLE",
    );
  }
}

export class McpToolError extends ProviderError {
  constructor(tool: string, message: string, options?: ErrorOptions) {
    super(
      `Falha na ferramenta MCP ${tool}: ${message}`,
      "MCP_TOOL_ERROR",
      options,
    );
  }
}

export class InvalidProviderRequestError extends ProviderError {
  constructor(message: string) {
    super(message, "INVALID_PROVIDER_REQUEST");
  }
}

export class ExternalMediaConsentRequiredError extends ProviderError {
  constructor() {
    super(
      "A requisicao contem midia HTTPS. O Higgsfield importa esse arquivo automaticamente; autorize explicitamente allowHttpsAutoUpload antes de continuar.",
      "HTTPS_AUTO_UPLOAD_REQUIRES_AUTHORIZATION",
    );
  }
}

export class PaidActionAuthorizationError extends ProviderError {
  constructor(message = "A acao paga nao recebeu autorizacao de uso unico.") {
    super(message, "PAID_ACTION_NOT_AUTHORIZED");
  }
}

export class AuthorizationAlreadyUsedError extends ProviderError {
  constructor() {
    super(
      "Esta autorizacao de uso unico ja foi consumida.",
      "AUTHORIZATION_ALREADY_USED",
    );
  }
}

export class SubmissionAlreadyAttemptedError extends ProviderError {
  constructor() {
    super(
      "Esta submissao ja foi tentada. Prepare uma nova requisicao somente depois de confirmar o resultado da tentativa anterior.",
      "SUBMISSION_ALREADY_ATTEMPTED",
    );
  }
}
