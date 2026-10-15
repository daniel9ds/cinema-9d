import { McpToolError, McpToolUnavailableError } from "./errors.js";
import type { McpTransport } from "./types.js";

const CODEX_APPS_PREFIX = "mcp__codex_apps__";

export function canonicalMcpToolName(name: string): string {
  return name.startsWith(CODEX_APPS_PREFIX)
    ? name.slice(CODEX_APPS_PREFIX.length)
    : name;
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
    const match = tools.find(
      (name) => canonicalMcpToolName(name) === logicalName,
    );
    if (!match) throw new McpToolUnavailableError(logicalName);
    return match;
  }

  async call(
    logicalName: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const resolved = await this.resolve(logicalName);
    try {
      const raw = await this.transport.callTool(resolved, args);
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
