/**
 * The Hub's web search and page reads on the person's own computer first (eval-v2/web-stack.md §2.3): `web.request`
 * to their online computer, which searches or reads in its own browser (device-tools/web-request.ts), free and
 * keyless; the Hub's own path only when none answers. A node's turn reaches the computer through its own tools
 * (node/device-tools.ts `computerFirstWebTools`) and sets `noComputerWeb` when it falls back here.
 */
import { askDeviceFor } from "../../devices/file-relay.js";
import { deviceOnline } from "../../devices/constants.js";
import { CodeAnswer, READ_API, SEARCH_API, WEB_API, type WEB_REQUEST_TOOLS } from "../../remote/contract.js";
import { deviceOwners } from "../../subscriptions/turn.js";
import { ensembleWebOn } from "../../node/web-beta.js";
import type { ToolContext, ToolResult } from "../types.js";

export type ComputerWebAnswer = { computer: string; summary: string; result: Record<string, unknown> };

/** How long the Hub waits for the computer: past it, the Hub's own path answers (design §2.3: 30 s). */
const ASK_MS = 30_000;

/** Tests answer instead of a computer. */
let answerFor: ((name: string, input: Record<string, unknown>) => Promise<ComputerWebAnswer | null>) | null = null;
export function setComputerWebForTests(fn: typeof answerFor): void {
  answerFor = fn;
}

/** Whether this turn keeps its searches to the computer (the free-path measurement: `ENSEMBLE_WEB_LOCAL_ONLY=1`). */
export const webLocalOnly = () => process.env.ENSEMBLE_WEB_LOCAL_ONLY === "1";

/**
 * The acting person's own online computer's answer for one web call, or null when none could give one (no computer,
 * offline, too old, no answer in time, declined by its owner's rules on browsing, its browser not running). Only the
 * acting person's computers (`deviceOwners`): in a space shared with them, never the space owner's.
 */
export async function askComputerWeb(ctx: ToolContext, name: (typeof WEB_REQUEST_TOOLS)[number], input: Record<string, unknown>): Promise<ComputerWebAnswer | null> {
  if (ctx.noComputerWeb) return null;
  // The computer's search and reading are Ensemble's web beta (node/web-beta.ts): off, the Hub chat keeps its own path only.
  if (!ensembleWebOn(ctx.settings)) return null;
  if (answerFor) return answerFor(name, input);
  if (!ctx.prisma || !ctx.app?.redis) return null;
  try {
    const need = name === "web_search" ? SEARCH_API : READ_API;
    const devices = await ctx.prisma.device.findMany({ where: { userId: { in: deviceOwners(ctx.userId) }, revokedAt: null }, orderBy: { lastSeenAt: "desc" }, take: 5 });
    const device = devices.find((row) => {
      const caps = (row.capabilities ?? {}) as { web?: unknown; browser?: unknown };
      return deviceOnline(row.lastSeenAt) && typeof caps.web === "number" && caps.web >= WEB_API && typeof caps.browser === "number" && caps.browser >= need;
    });
    if (!device) return null;
    const raw = await askDeviceFor(ctx.app.redis as never, { deviceId: device.id, event: "web.request", data: { name, input } }, ASK_MS);
    const answer = CodeAnswer.safeParse(raw);
    if (!answer.success || answer.data.status !== 200) return null;
    const body = (answer.data.body ?? {}) as { ok?: unknown; summary?: unknown; result?: unknown };
    if (body.ok !== true || !body.result || typeof body.result !== "object") return null;
    return { computer: device.name, summary: typeof body.summary === "string" ? body.summary : "", result: body.result as Record<string, unknown> };
  } catch (error) {
    ctx.app?.log?.warn({ err: error }, "the computer's web search did not answer");
    return null;
  }
}

/** `hub_web_search`'s input as the computer's `web_search` takes it, or null for what stays on the Hub's path (news on its feeds, a range in the past). */
export function computerSearchInput(input: { query: string; news?: boolean; freshness?: "day" | "week" | "month"; date_after?: string; date_before?: string; site?: string | string[]; market?: string }, now = Date.now()): Record<string, unknown> | null {
  const daysSince = (day: string | undefined) => {
    if (!day) return null;
    const at = Date.parse(`${day}T00:00:00Z`);
    return Number.isFinite(at) ? Math.max(0, Math.ceil((now - at) / 86_400_000)) : null;
  };
  const before = daysSince(input.date_before);
  if (input.news || (before !== null && before > 1)) return null;
  const after = daysSince(input.date_after);
  const sites = input.site === undefined ? [] : Array.isArray(input.site) ? input.site : [input.site];
  // A day range that ends today is the computer's freshness: the engines take a day, a week or a month.
  const freshness = input.freshness ?? (after === null ? undefined : after <= 1 ? "day" : after <= 7 ? "week" : after <= 31 ? "month" : undefined);
  return { query: input.query, ...(sites.length ? { sites } : {}), ...(freshness ? { freshness } : {}), ...(input.market ? { market: input.market } : {}) };
}

/**
 * The computer's search results as `hub_web_search` gives results. The engines take only a day, a week or a month, so
 * the days asked (`date_after`, `date_before`, inclusive) are checked again here: a result dated outside them is
 * dropped, an undated one kept, as on the Hub's own path (graph.ts `freshSearch`).
 */
export function computerSearchResults(result: Record<string, unknown>, days: { date_after?: string; date_before?: string } = {}): Array<Record<string, unknown>> {
  const inside = (published: unknown) => typeof published !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(published) || ((!days.date_after || published.slice(0, 10) >= days.date_after) && (!days.date_before || published.slice(0, 10) <= days.date_before));
  return ((result.hits as Array<Record<string, unknown>> | undefined) ?? [])
    .filter((hit) => inside(hit.published))
    .map((hit) => ({ title: hit.title, url: hit.url, snippet: hit.snippet, ...(hit.published ? { published: hit.published } : {}), ...(hit.source ? { source: hit.source } : {}) }));
}

export const COMPUTER_FOUND = (count: number) => `Found ${count} result${count === 1 ? "" : "s"} with this computer's search (free, in its own browser).`;
export const COMPUTER_NOTHING = "This computer's search found nothing about it. Try other words, or read a page you know.";
/** Nothing found on the computer, in its own words when they say why: no engine could answer, and where else to look. */
export const computerNothing = (summary: string) => (/^No search engine is available/.test(summary) ? summary : COMPUTER_NOTHING);
export const LOCAL_ONLY_NOTHING = "No computer of yours answered this search, and this run keeps searches to the computer.";

/**
 * Why the computer's search found nothing, in its own words: each engine's note that is not a plain "ok" (paused until
 * a time, a check it showed, found nothing), else its summary when that says why, else that it found nothing about it.
 */
export function computerNothingWhy(summary: string, tried: unknown): string {
  const notes = (Array.isArray(tried) ? (tried as Array<{ status?: unknown; note?: unknown }>) : [])
    .filter((row) => row.status !== "ok" && typeof row.note === "string" && row.note.trim())
    .map((row) => String(row.note).trim().replace(/\.$/, ""));
  if (notes.length) return `its search found nothing (${[...new Set(notes)].join("; ")}).`.slice(0, 600);
  if (/^No search engine is available/.test(summary)) return summary.split(/(?<=\.)\s/)[0]!;
  return "its search found nothing about it.";
}

/** Who answered instead of the computer, and why, in a line ("Searched by Ensemble's server, not Mira's laptop: …"). */
export const fellBackLine = (what: "searched" | "read", computer: string | null, why: string) => `${what === "searched" ? "Searched" : "Read"} by Ensemble's server, not ${computer ?? "your owner's computer"}: ${why.trim()}`;

/**
 * A result of the Hub's own path when the computer was asked first and did not answer it: the result as it is, with
 * who answered and why in its summary and data, so the model, its owner and an eval can tell it from the computer's.
 * `computer` is the computer's name, or null when none answered (a node's turn: its owner's); `why` is a sentence.
 */
export function fellBack(result: ToolResult, what: "searched" | "read", computer: string | null, why: string, tried?: unknown): ToolResult {
  const line = fellBackLine(what, computer, why);
  const data = result.data && typeof result.data === "object" && !Array.isArray(result.data) ? (result.data as Record<string, unknown>) : {};
  return { ...result, summary: `${result.summary.trim()} ${line}`, data: { ...data, fellBack: { ...(computer ? { computer } : {}), why: why.trim(), ...(Array.isArray(tried) && tried.length ? { tried } : {}) } } };
}

/**
 * A page read the computer answered: its page, or why it was not read. Final either way (no read on the Hub instead):
 * a refusal is the owner's rule (a site never captured, Ensemble itself, the internet off), shown as it is.
 */
export function computerReadFailure(result: Record<string, unknown>): { why: string; refused: boolean } {
  const failed = ((result.failed as Array<{ why?: unknown; refused?: unknown }> | undefined) ?? [])[0];
  return { why: typeof failed?.why === "string" ? failed.why : "it gave no page", refused: failed?.refused === true };
}

/** What the model is told when the computer did not read a page. */
export function computerReadNotRead(computer: string, failure: { why: string; refused: boolean }): { message: string; remedy: string } {
  return failure.refused
    ? { message: `Not read: ${failure.why.replace(/\.$/, "")}.`, remedy: "Your owner's rules keep this page from being read: do not read it another way (the archive, a browser or another tool)." }
    : { message: `${computer} could not read that page: ${failure.why.replace(/\.$/, "")}.`, remedy: "Use another source for this, or call again with archive: true for the Internet Archive's dated copy." };
}

/** Whether an agent's own web tools are on: as asked, except in a run that keeps the web to the computer (`webLocalOnly`). */
export function agentOwnWeb(asked: boolean): boolean {
  return asked && !webLocalOnly();
}
