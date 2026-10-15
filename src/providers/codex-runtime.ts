import { McpToolUnavailableError } from "./errors.js";
import type { McpTransport } from "./types.js";

export type CodexToolFunction = (
  args: Record<string, unknown>,
) => unknown | Promise<unknown>;

/**
 * Adapts the explicit `tools` object supplied by a Codex runtime. The caller
 * injects it; this module never reads globals, environment variables or MCP
 * configuration files.
 */
export function createCodexTransport(
  tools: Readonly<Record<string, unknown>>,
): McpTransport {
  const entries = Object.entries(tools).filter(
    (entry): entry is [string, (...args: unknown[]) => unknown] =>
      typeof entry[1] === "function",
  );
  const callable = new Map(
    entries.map(([name, fn]) => [name, fn as CodexToolFunction] as const),
  );

  return Object.freeze({
    async listTools(): Promise<string[]> {
      return [...callable.keys()].sort();
    },
    async callTool(
      name: string,
      args: Record<string, unknown>,
    ): Promise<unknown> {
      const tool = callable.get(name);
      if (!tool) throw new McpToolUnavailableError(name);
      return tool(args);
    },
  });
}
