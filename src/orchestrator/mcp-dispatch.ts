import { Store } from "../core/storage.js";
import {
  reserveDispatch,
  recordSubmission,
  claimDispatch,
} from "../core/costs.js";
import { HiggsfieldProvider } from "../providers/higgsfield.js";
import type { McpTransport } from "../providers/types.js";

const SUBMITTED_JOB =
  /^- ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/gim;

/** Reads the job id from structured results or from the connector's text
 * receipt. Anything ambiguous returns undefined and stays for reconciliation. */
export function submittedJobId(result: unknown): string | undefined {
  const structured = (result as { results?: Array<{ id?: unknown }> } | null)
    ?.results;
  if (Array.isArray(structured))
    return structured.length === 1 && typeof structured[0]?.id === "string"
      ? structured[0].id
      : undefined;
  const receipt = (Array.isArray(result) ? result : [result]).find(
    (part): part is string =>
      typeof part === "string" && part.startsWith("Submitted 1 job."),
  );
  // The receipt echoes the prompt after the id, so only its first entry counts.
  return receipt ? [...receipt.matchAll(SUBMITTED_JOB)][0]?.[1] : undefined;
}

/** Called only in a host that explicitly injects an authenticated MCP transport.
 * No automatic environment discovery, API key, network fallback or paid retry. */
export async function dispatchPaidThroughMcp(
  store: Store,
  project: string,
  actionId: string,
  transport: McpTransport,
): Promise<unknown> {
  const provider = new HiggsfieldProvider(transport);
  await provider.assertGenerationTool();
  const packet = await reserveDispatch(store, project, actionId);
  try {
    const prepared = provider.prepareVideo(
      packet.arguments.params as Parameters<
        HiggsfieldProvider["prepareVideo"]
      >[0],
    );
    let used = false;
    const result = await provider.submitVideo(prepared, async (action) => {
      if (used) throw Error("Autorização já utilizada.");
      const state = await store.load(project),
        entry = state.costs.find((c) => c.id === actionId);
      if (
        !entry ||
        entry.status !== "reserved" ||
        JSON.stringify(action.arguments.params) !== JSON.stringify(entry.params)
      )
        throw Error("Reserva inválida.");
      await claimDispatch(store, project, actionId);
      used = true;
      return true as const;
    });
    await recordSubmission(store, project, actionId, submittedJobId(result));
    return result;
  } catch (error) {
    await recordSubmission(store, project, actionId).catch(() => {});
    throw error;
  }
}
