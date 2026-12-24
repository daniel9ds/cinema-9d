import { McpToolError, McpToolUnavailableError } from "./errors.js";
import type { McpTransport } from "./types.js";

const CODEX_APPS_PREFIX = "mcp__codex_apps__";

/** Exact names exposed by the current Higgsfield connector. No fuzzy matching. */
const CONNECTOR_TOOLS: Readonly<Record<string, string>> = {
  higgsfield_generate_video: "mcp__higgsfield__generate_video",
  higgsfield_models_search: "mcp__higgsfield__models_explore",
  higgsfield_models_get: "mcp__higgsfield__models_explore",
  higgsfield_estimate_video_cost: "mcp__higgsfield__estimate_video_cost",
};

/** models_explore merges search and get behind an `action` argument. */
const EXPLORE_ACTIONS: Readonly<Record<string, string>> = {
  higgsfield_models_search: "search",
  higgsfield_models_get: "get",
};

export function canonicalMcpToolName(name: string): string {
  return name.startsWith(CODEX_APPS_PREFIX)
    ? name.slice(CODEX_APPS_PREFIX.length)
    : name;
}

/** Every available tool that serves a logical name, legacy names first. */
export function matchingMcpTools(
  logicalName: string,
  available: readonly string[],
): string[] {
  const legacy = available.filter(
    (name) => canonicalMcpToolName(name) === logicalName,
  );
  const current = CONNECTOR_TOOLS[logicalName];
  return [
    ...new Set([
      ...legacy,
      ...available.filter((name) => current !== undefined && name === current),
    ]),
  ];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(result: Record<string, unknown>): string {
  const structured = result.structuredContent;
  if (isRecord(structured) && typeof structured.error === "string")
    return structured.error;
  if (typeof result.error === "string") return result.error;
  const content = result.content;
  if (Array.isArray(content)) {
    const text = content
      .filter(isRecord)
      .map((item) => item.text)
      .filter((value): value is string => typeof value === "string")
      .join("\n");
    if (text) return text;
  }
  return "erro nao especificado";
}

export function decodeMcpResult(tool: string, raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  if (raw.isError === true) throw new McpToolError(tool, errorMessage(raw));

  if (isRecord(raw.structuredContent)) {
    if (typeof raw.structuredContent.error === "string") {
      throw new McpToolError(tool, raw.structuredContent.error);
    }
    return raw.structuredContent;
  }

  if (!Array.isArray(raw.content)) return raw;
  const texts = raw.content
    .filter(isRecord)
    .map((item) => item.text)
    .filter((value): value is string => typeof value === "string");

  if (texts.length === 0) return raw;
  const decoded = texts.map((value) => {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return value;
    }
  });
  return decoded.length === 1 ? decoded[0] : decoded;
}

/** Thin name-resolution and result-decoding layer. It performs no retries. */
export class McpBridge {
  constructor(private readonly transport: McpTransport) {}

  async tools(): Promise<string[]> {
    return this.transport.listTools();
  }

  async resolve(logicalName: string, available?: string[]): Promise<string> {
    const tools = available ?? (await this.tools());
    const matches = matchingMcpTools(logicalName, tools);
    if (!matches.length) throw new McpToolUnavailableError(logicalName);
    if (logicalName === "higgsfield_generate_video" && matches.length > 1)
      throw new McpToolError(
        logicalName,
        `mais de uma ferramenta de geracao disponivel (${matches.join(", ")}); mantenha apenas uma`,
      );
    return matches[0]!;
  }

  async call(
    logicalName: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const resolved = await this.resolve(logicalName);
    const action = EXPLORE_ACTIONS[logicalName];
    const payload =
      action && resolved === CONNECTOR_TOOLS[logicalName]
        ? { action, ...args }
        : args;
    try {
      const raw = await this.transport.callTool(resolved, payload);
      return decodeMcpResult(logicalName, raw);
    } catch (error) {
      if (
        error instanceof McpToolError ||
        error instanceof McpToolUnavailableError
      )
        throw error;
      throw error;
    }
  }
}
