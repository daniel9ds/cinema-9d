import { Store } from "../core/storage.js";
import {
  reserveDispatch,
  recordSubmission,
  claimDispatch,
} from "../core/costs.js";
import { HiggsfieldProvider } from "../providers/higgsfield.js";
import type { McpTransport } from "../providers/types.js";

/** Called only in a host that explicitly injects an authenticated MCP transport.
 * No automatic environment discovery, API key, network fallback or paid retry. */
export async function dispatchPaidThroughMcp(
  store: Store,
  project: string,
  actionId: string,
  transport: McpTransport,
): Promise<unknown> {
  const provider = new HiggsfieldProvider(transport);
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
    const data = result as { results?: Array<{ id?: string }> };
    await recordSubmission(store, project, actionId, data.results?.[0]?.id);
    return result;
  } catch (error) {
    await recordSubmission(store, project, actionId).catch(() => {});
    throw error;
  }
}
