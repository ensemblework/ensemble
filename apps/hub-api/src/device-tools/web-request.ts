/**
 * `web.request` on this computer: a Hub chat's web search, page read or site map in this computer's own browser
 * (eval-v2/web-stack.md §2.3), so the Hub spends nothing on them. Only `web_search`, `web_read` and `web_map`, which
 * read public pages and change nothing; the owner's rules apply as for a node's call (browser/tools.ts `readDeps`:
 * a site never captured, Ensemble itself). Answered once; a lost answer times out on the web, which then searches itself.
 */
import { runningBroker } from "../browser/index.js";
import { runBrowserTool } from "../browser/tools.js";
import { WebRequest, type CodeAnswer } from "../remote/contract.js";

/** The client side this needs: one answer per request. */
export type WebRequestClient = { answerCode(id: string, answer: CodeAnswer): Promise<unknown> };

export async function answerWebRequest(client: WebRequestClient, data: unknown, broker = runningBroker()): Promise<void> {
  const parsed = WebRequest.safeParse(data);
  if (!parsed.success) {
    const id = (data as { id?: unknown } | null)?.id;
    if (typeof id === "string" && id) await client.answerCode(id, { status: 400, body: { error: "That request could not be read. Update Ensemble on this computer." } });
    return;
  }
  const { id, name, input } = parsed.data;
  if (!broker) {
    await client.answerCode(id, { status: 503, body: { error: "This computer's browser is not running." } });
    return;
  }
  const result = await runBrowserTool(broker, name, input, { operation: "web:chat" });
  await client.answerCode(id, { status: 200, body: result as unknown as Record<string, unknown> });
}
