/**
 * Cursor's agent's and OpenCode's own web search and page reading in an assistant turn (`AgentTurnSpec.ownWeb`), which a
 * node gets while Ensemble's web beta is off (node/web-beta.ts). Every other tool of theirs stays refused (agents.ts
 * `answerCursorTurn`, `answerAcpTurn`). An allowlist, per agent: a call passes only when it is, exactly as that agent sends
 * it, one of its own web calls (`AGENT_WEB`):
 * - a web search: the words go to the agent's own search service, as Claude Code's, Codex's and Copilot's do;
 * - a page read whose every address (in its title and anywhere in its input, with or without a scheme) is an http(s)
 *   address that resolves only to public addresses (never this computer or its network), on no site the owner never
 *   wants captured (Settings › Privacy), with no user, password or key-shaped string in it. A read whose address cannot
 *   be found is refused.
 * Anything else, and every call of another agent, is answered by the turn's own rules.
 *
 * What this does not cover:
 * - The address check is best-effort: the agent resolves the name again when it fetches (and follows redirects itself),
 *   so a name that resolves to a public address here and a private one there (DNS rebinding) gets through.
 * - A public address can still carry data out in its query, steered by another person's words in a turn they can steer
 *   (a room-bound turn, another person's); Ensemble's own hub_read_web_page and Claude Code's WebFetch share this.
 * - The agent's own "ask before browsing" is not asked (as for Claude Code's), and a fetch Cursor approves by itself (its
 *   server marks it as needing none, or the domain is on the owner's own Cursor allowlist) never reaches this check.
 */
import type { SubscriptionProvider } from "@ensemble/shared-types";
import { publicAddress } from "../browser/public-proxy.js";
import { findSecrets, siteRule } from "../browser/privacy.js";
import { loadSettings } from "../remote/store.js";
import { pickOption } from "../workspace/engines/acp.js";

/** A tool call as an ACP agent sends it, `name` being OpenCode's own tool name. */
export type WebToolCall = { toolCallId?: string; title?: string; kind?: string; name?: string; rawInput?: unknown; locations?: unknown };
/** What the agent said of each call when it started (`session/update` `tool_call`), by id: a request may leave it out. */
export type Announced = Map<string, { title?: string; kind?: string; name?: string }>;
type Option = { optionId: string; kind?: string };
type WebCall = { search: true } | { fetch: true };

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * The agents whose web calls are recognised, and how each sends them (read from each agent's own ACP code and tested in
 * own-web.test.ts). Another agent's are not (Gemini CLI's web_fetch carries its addresses in a prompt; some agents name a
 * call only in the earlier `tool_call`), so a node on it keeps Ensemble's web tools (subscriptions/turn.ts).
 */
const AGENT_WEB: Partial<Record<SubscriptionProvider, (call: WebToolCall) => WebCall | null>> = {
  // Cursor's ACP layer makes these itself (`requestWebPermission`): `web_search_<id>` "Web search: <words>" of kind
  // search, `web_fetch_<id>` "Fetch <address>" of kind fetch, with no input. Its MCP tools are titled "<server>: <tool>".
  "cursor-agent": (call) => {
    const id = text(call.toolCallId);
    const title = text(call.title);
    if (call.kind === "search" && /^web_search_[\w-]+$/.test(id) && /^Web search: /.test(title)) return { search: true };
    if (call.kind === "fetch" && /^web_fetch_[\w-]+$/.test(id) && /^Fetch \S/.test(title)) return { fetch: true };
    return null;
  },
  // OpenCode names the tool (`name`, or the title it announced the call with): webfetch is its only call of kind fetch,
  // websearch is of kind other. Its MCP tools are named "<server>_<tool>".
  opencode: (call) => {
    if (call.kind === "fetch" && (call.name === undefined || call.name === "webfetch")) return { fetch: true };
    if (call.kind === "other" && call.name === "websearch") return { search: true };
    return null;
  },
};

/** The agents whose own web calls a turn may allow: a node on another keeps Ensemble's web tools. */
export const OWN_WEB_CALL_AGENTS: ReadonlySet<SubscriptionProvider> = new Set(Object.keys(AGENT_WEB) as SubscriptionProvider[]);

/** Whether a page address may be read by the agent itself (best-effort for its name: see above). */
export async function publicPage(url: string, neverCapture: readonly string[]): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  if (siteRule(url, { neverCapture }) === "never") return false;
  if (findSecrets(url, {}).keyLike > 0) return false;
  return (await publicAddress(parsed.hostname)) !== null;
}

const SCHEME_START = /\b[a-z][a-z0-9+.-]*:\/\//gi;
// After anything but a word, a dot or a hyphen: "user@10.0.0.1" and "//10.0.0.1" are found too.
const HOST_LIKE = /(?:^|[^\w.-])((?:\[[0-9a-f:.]+\]|\d{1,3}(?:\.\d{1,3}){3}|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]\.?)(?::\d+)?(?:[/?#][^\s"'<>`]*)?)/gi;

/** Every address in a value (strings, at any depth), with or without a scheme: one without is read as http(s). */
export function addressesIn(value: unknown, found: string[] = [], depth = 0): string[] {
  if (depth > 8 || found.length > 50) return found;
  if (typeof value === "string") {
    // Every address with a scheme, one inside another's query too ("https://a.example/?next=http://10.0.0.1/").
    let rest = "";
    let last = 0;
    for (const match of value.matchAll(SCHEME_START)) {
      const start = match.index;
      const address = /^[^\s"'<>`]+/.exec(value.slice(start))![0];
      found.push(address);
      if (start >= last) {
        rest += `${value.slice(last, start)} `;
        last = start + address.length;
      }
    }
    rest += value.slice(last);
    for (const match of rest.matchAll(HOST_LIKE)) found.push(`http://${match[1]}`);
  } else if (Array.isArray(value)) {
    for (const item of value) addressesIn(item, found, depth + 1);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) addressesIn(item, found, depth + 1);
  }
  return found;
}

/** The call as its agent sent it, with what it announced for it filling a missing kind, title or name. */
function withAnnounced(call: WebToolCall, announced?: Announced): WebToolCall {
  const said = call.toolCallId ? announced?.get(call.toolCallId) : undefined;
  if (!said) return call;
  return {
    ...call,
    ...(call.kind ? {} : said.kind ? { kind: said.kind } : {}),
    ...(call.title ? {} : said.title ? { title: said.title } : {}),
    ...(call.name ? {} : said.name ? { name: said.name } : said.title === "websearch" || said.title === "webfetch" ? { name: said.title } : {}),
  };
}

/**
 * A permission request's answer for the agent's own web call: true to allow it, false to refuse it, null when it is not
 * one of that agent's web calls (the turn's rules decide, and refuse it).
 */
export async function ownWebCall(
  agent: SubscriptionProvider,
  sent: WebToolCall,
  announced?: Announced,
  neverCapture: () => readonly string[] = () => loadSettings().captureSites.never,
): Promise<boolean | null> {
  const recognise = AGENT_WEB[agent];
  if (!recognise) return null;
  const call = withAnnounced(sent, announced);
  const web = recognise(call);
  if (!web) return null;
  if ("search" in web) return true;
  const addresses = [...new Set(addressesIn([call.title, call.rawInput]))];
  if (!addresses.length) return false;
  const never = neverCapture();
  for (const address of addresses) if (!(await publicPage(address, never))) return false;
  return true;
}

/** The agent's request answered for its own web call, or null for the turn's own rules to answer. */
export async function answerOwnWeb(agent: SubscriptionProvider, method: string, params: Record<string, unknown>, announced?: Announced): Promise<unknown | null> {
  if (method !== "session/request_permission") return null;
  const allow = await ownWebCall(agent, (params.toolCall ?? {}) as WebToolCall, announced);
  if (allow === null) return null;
  const optionId = pickOption((Array.isArray(params.options) ? params.options : []) as Option[], allow);
  return optionId ? { outcome: { outcome: "selected", optionId } } : { outcome: { outcome: "cancelled" } };
}

/** What an agent's `session/update` says of a call as it starts, kept for its permission request. */
export function announce(announced: Announced, update: Record<string, unknown>): void {
  if (update.sessionUpdate !== "tool_call" || typeof update.toolCallId !== "string" || announced.size > 500) return;
  announced.set(update.toolCallId, {
    ...(typeof update.title === "string" ? { title: update.title } : {}),
    ...(typeof update.kind === "string" ? { kind: update.kind } : {}),
    ...(typeof update.name === "string" ? { name: update.name } : {}),
  });
}
