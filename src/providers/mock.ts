import type { McpTransport } from "./types.js";

export interface MockMcpCall {
  name: string;
  args: Record<string, unknown>;
}

export interface MockMcpTransportOptions {
  tools?: string[];
  responses?: Record<string, unknown>;
  errors?: Record<string, Error>;
}

/** Deterministic, in-memory transport. It never opens sockets or starts jobs. */
export class MockMcpTransport implements McpTransport {
  readonly calls: MockMcpCall[] = [];
  listToolsCalls = 0;
  private tools: string[];
  private readonly responses = new Map<string, unknown>();
  private readonly errors = new Map<string, Error>();

  constructor(options: MockMcpTransportOptions = {}) {
    this.tools = [...(options.tools ?? [])];
    for (const [name, response] of Object.entries(options.responses ?? {})) {
      this.responses.set(name, response);
    }
    for (const [name, error] of Object.entries(options.errors ?? {})) {
      this.errors.set(name, error);
    }
  }

  async listTools(): Promise<string[]> {
    this.listToolsCalls += 1;
    return [...this.tools];
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    this.calls.push({ name, args: structuredClone(args) });
    const error = this.errors.get(name);
    if (error) throw error;
    return structuredClone(
      this.responses.get(name) ?? { structuredContent: {} },
    );
  }

  setTools(tools: string[]): void {
    this.tools = [...tools];
  }

  setResponse(name: string, response: unknown): void {
    this.responses.set(name, response);
    this.errors.delete(name);
  }

  setError(name: string, error: Error): void {
    this.errors.set(name, error);
  }

  resetCalls(): void {
    this.calls.length = 0;
    this.listToolsCalls = 0;
  }
}
