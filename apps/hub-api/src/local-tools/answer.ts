/**
 * This computer's side of a local tool call (`localmcp.request`, docs/25 §12): the web relays a call of one of
 * the servers registered here, for a run on this computer or an assistant turn of its owner, and this answers it
 * once. The call is checked again here against this computer's own list (store.ts): the server must be
 * registered and ready, and the tool one it listed. A call the web did not mark as its owner's own is refused.
 * Each call is in the ledger here with the server, the tool and who it was for, never its input or output.
 */
import { LocalMcpRequest } from "@ensemble/shared-types";
import { env } from "../config.js";
import { appendLedger } from "../lib/ledger.js";
import type { CodeAnswer } from "../remote/contract.js";
import { callLocalTool, localFailure } from "./mcp.js";
import { findLocalServer } from "./store.js";

/** The client side this needs: one answer per request. */
export type LocalToolClient = { answerCode(id: string, answer: CodeAnswer): Promise<unknown> };

const userId = () => env.ENSEMBLE_DEV_USER_ID;

/** The answer to one parsed call. */
export async function localMcpAnswer(request: LocalMcpRequest): Promise<CodeAnswer> {
  const server = findLocalServer(request.server);
  if (!server) return { status: 404, body: { error: `There is no local server ${request.server} on this computer any more. Set it up again with ensemble mcp add.` } };
  if (server.status !== "ready") return { status: 409, body: { error: `${server.name} is not working on this computer: ${server.error ?? "it did not start"}. Fix it there and run ensemble mcp refresh ${server.id}.` } };
  if (!server.tools.some((tool) => tool.name === request.tool)) return { status: 404, body: { error: `${server.name} on this computer has no tool called ${request.tool}. Run ensemble mcp refresh ${server.id} if it was added since.` } };
  const ledger = { server: server.id, tool: request.tool, caller: request.caller.kind, ...(request.caller.kind === "run" ? { jobId: request.caller.jobId } : {}) };
  try {
    const output = await callLocalTool(server, request.tool, request.input);
    await appendLedger({ userId: userId(), actor: "agent", action: "localmcp.call", payload: { ...ledger, isError: output.isError } }).catch(() => undefined);
    return { status: 200, body: output as unknown as Record<string, unknown> };
  } catch (error) {
    await appendLedger({ userId: userId(), actor: "agent", action: "localmcp.failed", payload: ledger }).catch(() => undefined);
    return { status: 502, body: { error: `${server.name} on this computer did not answer: ${localFailure(error)}` } };
  }
}

/** A `localmcp.request` frame from the event stream: answer it once. A frame without an id cannot be answered. */
export async function answerLocalMcpRequest(client: LocalToolClient, data: unknown): Promise<void> {
  const parsed = LocalMcpRequest.safeParse(data);
  if (!parsed.success) {
    const id = (data as { id?: unknown } | null)?.id;
    if (typeof id === "string" && id) {
      const notOwn = data && typeof data === "object" && (data as { owner?: unknown }).owner !== true;
      await client.answerCode(id, { status: notOwn ? 403 : 400, body: { error: notOwn ? "This computer's local tools are for its owner's own runs and chats." : "That request could not be read. Update Ensemble on this computer." } });
    }
    return;
  }
  await client.answerCode(parsed.data.id, await localMcpAnswer(parsed.data));
}
