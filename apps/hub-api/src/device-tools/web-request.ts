/**
 * `web.request` on this computer: a Hub chat's web search, page read or site map in this computer's own browser
 * (eval-v2/web-stack.md §2.3), so the Hub spends nothing on them. Only `web_search`, `web_read` and `web_map`, which
 * read public pages and change nothing. The Hub asks only the acting person's own computer (assistant/tools/
 * computer-web.ts). Here the owner's rules apply as for a node's call: the policy first (device-tools/policy.ts, so
 * an owner who asks before browsing is not browsed for without asking, and the chat cannot ask: it is declined), then
 * the sites never captured and Ensemble itself (browser/tools.ts `readDeps`). Each request is in the ledger here,
 * with its tool and target, never its output. Answered once; a lost answer times out on the web, which then searches
 * itself.
 */
import type { FastifyInstance } from "fastify";
import { env } from "../config.js";
import { browserBroker, type BrowserBroker } from "../browser/index.js";
import { BrowserError } from "../browser/broker.js";
import { runBrowserTool } from "../browser/tools.js";
import { appendLedger } from "../lib/ledger.js";
import { WebRequest, type CodeAnswer } from "../remote/contract.js";
import { loadSettings } from "../remote/store.js";
import { weakSandbox } from "./answer.js";
import { webToolScope } from "./capture.js";
import { decide } from "./policy.js";

/** The client side this needs: one answer per request. */
export type WebRequestClient = { answerCode(id: string, answer: CodeAnswer): Promise<unknown> };

type App = Pick<FastifyInstance, "prisma">;

/** The status of a request this computer declined by its owner's rules: the Hub's chat uses its own search instead. */
export const WEB_REQUEST_DECLINED = 428;

const userId = () => env.ENSEMBLE_DEV_USER_ID;

export async function answerWebRequest(app: App, client: WebRequestClient, data: unknown, broker: () => BrowserBroker | null = browserBroker): Promise<void> {
  const parsed = WebRequest.safeParse(data);
  if (!parsed.success) {
    const id = (data as { id?: unknown } | null)?.id;
    if (typeof id === "string" && id) await client.answerCode(id, { status: 400, body: { error: "That request could not be read. Update Ensemble on this computer." } });
    return;
  }
  const { id, name, input } = parsed.data;
  let scope: Awaited<ReturnType<typeof webToolScope>>;
  try {
    scope = await webToolScope(name, input);
  } catch (error) {
    await client.answerCode(id, { status: 400, body: { error: error instanceof BrowserError ? error.message : "That is not a web page." } });
    return;
  }
  if (scope) {
    const settings = loadSettings();
    // As attended, with no answers given: public pages pass unless the owner asks before browsing; anything else would ask, which the chat cannot.
    const verdict = await decide(app.prisma, userId(), { ...scope, mission: "web:chat", attended: true, grants: [] }, { weak: weakSandbox(), acceptWeb: settings.acceptWebApprovals, askBeforeBrowsing: settings.askBeforeBrowsing });
    if (verdict.kind !== "allow") {
      await appendLedger({ userId: userId(), actor: "agent", action: "web.request.declined", payload: { tool: name, target: scope.label } }).catch(() => undefined);
      const reason = verdict.kind === "refuse" ? verdict.reason : `This computer's owner asks before it opens ${scope.label}, and a chat on the web cannot ask there.`;
      await client.answerCode(id, { status: WEB_REQUEST_DECLINED, body: { error: reason } });
      return;
    }
  }
  // The browser starts when first needed, as for a node's call.
  const running = broker();
  if (!running) {
    await client.answerCode(id, { status: 503, body: { error: "This computer's browser is not running." } });
    return;
  }
  await appendLedger({ userId: userId(), actor: "agent", action: "web.request.run", payload: { tool: name, target: scope?.label ?? null } }).catch(() => undefined);
  const result = await runBrowserTool(running, name, input, { operation: "web:chat" });
  await client.answerCode(id, { status: 200, body: result as unknown as Record<string, unknown> });
}
