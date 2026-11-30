/**
 * Cursor's agent's and the ACP agents' own web search and page reading in an assistant turn (`AgentTurnSpec.ownWeb`),
 * which a node gets while Ensemble's web beta is off (node/web-beta.ts). Every other tool of theirs stays refused
 * (agents.ts `answerCursorTurn`, `answerAcpTurn`); a web call is allowed only as one of these:
 * - a web search: the words go to the agent's own search service, as Claude Code's, Codex's and Copilot's do;
 * - a page read of an http(s) address that resolves only to public addresses (never this computer or its network),
 *   on no site the owner never wants captured (Settings › Privacy), with no key-shaped string in it.
 * Anything else is not a web call, and the turn's own rules answer it.
 *
 * What this does not cover:
 * - The address check is best-effort: the agent resolves the name again when it fetches (and follows redirects itself),
 *   so a name that resolves to a public address here and a private one there (DNS rebinding) gets through.
 * - A public address can still carry data out in its query, steered by another person's words in a turn they can steer
 *   (a room-bound turn, another person's); Ensemble's own hub_read_web_page and Claude Code's WebFetch share this.
 */
import { publicAddress } from "../browser/public-proxy.js";
import { findSecrets, siteRule } from "../browser/privacy.js";
import { loadSettings } from "../remote/store.js";
import { acpCalls, pickOption } from "../workspace/engines/acp.js";

type ToolCall = Parameters<typeof acpCalls>[0];
type Option = { optionId: string; kind?: string };

/** The kinds a web call never has: a command, a change or a file read is judged as one, whatever its title says. */
const NOT_WEB = new Set(["execute", "edit", "delete", "move", "read"]);
const SEARCH_TITLE = /\bweb[ _-]?search\b|\bwebsearch\b|\bsearch[ _-]?web\b|\bgoogle_web_search\b|\bsearch(?:ing)? the web\b/i;
const FETCH_TITLE = /\bweb[ _-]?fetch\b|\bwebfetch\b|\bfetch[ _-]?url\b|\bread[ _-]?url\b/i;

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

/**
 * A permission request's answer for the agent's own web call: true to allow it, false to refuse it, null when it is not
 * a web call (the turn's rules decide).
 */
export async function ownWebCall(toolCall: ToolCall, neverCapture: () => readonly string[] = () => loadSettings().captureSites.never): Promise<boolean | null> {
  if (toolCall.kind && NOT_WEB.has(toolCall.kind)) return null;
  const title = toolCall.title ?? "";
  const raw = (toolCall.rawInput && typeof toolCall.rawInput === "object" ? toolCall.rawInput : {}) as Record<string, unknown>;
  // A search some agents send as a fetch (words, no address anywhere in it) is still a search.
  if (SEARCH_TITLE.test(title) && !Object.values(raw).some((value) => typeof value === "string" && value.includes("://"))) return true;
  if (toolCall.kind === "fetch" || FETCH_TITLE.test(title)) {
    const [call] = acpCalls(toolCall);
    const url = typeof raw.url === "string" ? raw.url : call?.tool === "WebFetch" && typeof call.input.url === "string" ? call.input.url : "";
    return publicPage(url.trim(), neverCapture());
  }
  return null;
}

/** The agent's request answered for its own web call, or null for the turn's own rules to answer. */
export async function answerOwnWeb(method: string, params: Record<string, unknown>): Promise<unknown | null> {
  if (method !== "session/request_permission") return null;
  const allow = await ownWebCall((params.toolCall ?? {}) as ToolCall);
  if (allow === null) return null;
  const optionId = pickOption((Array.isArray(params.options) ? params.options : []) as Option[], allow);
  return optionId ? { outcome: { outcome: "selected", optionId } } : { outcome: { outcome: "cancelled" } };
}
