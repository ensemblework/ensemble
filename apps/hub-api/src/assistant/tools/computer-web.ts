/**
 * The Hub's web search and page reads on the person's own computer first (eval-v2/web-stack.md §2.3): `web.request`
 * to their online computer, which searches or reads in its own browser (device-tools/web-request.ts), free and
 * keyless; the Hub's own path only when none answers. A node's turn reaches the computer through its own tools
 * (node/device-tools.ts `computerFirstWebTools`) and sets `noComputerWeb` when it falls back here.
 */
import { askDeviceFor } from "../../devices/file-relay.js";
import { deviceOnline } from "../../devices/constants.js";
import { CodeAnswer, READ_API, SEARCH_API, WEB_API, type WEB_REQUEST_TOOLS } from "../../remote/contract.js";
import type { ToolContext } from "../types.js";

export type ComputerWebAnswer = { computer: string; summary: string; result: Record<string, unknown> };

const ASK_MS = 75_000;

/** Tests answer instead of a computer. */
let answerFor: ((name: string, input: Record<string, unknown>) => Promise<ComputerWebAnswer | null>) | null = null;
export function setComputerWebForTests(fn: typeof answerFor): void {
  answerFor = fn;
}

/** Whether this turn keeps its searches to the computer (the free-path measurement: `ENSEMBLE_WEB_LOCAL_ONLY=1`). */
export const webLocalOnly = () => process.env.ENSEMBLE_WEB_LOCAL_ONLY === "1";

/** The person's online computer's answer for one web call, or null when none could give one. */
export async function askComputerWeb(ctx: ToolContext, name: (typeof WEB_REQUEST_TOOLS)[number], input: Record<string, unknown>): Promise<ComputerWebAnswer | null> {
  if (ctx.noComputerWeb) return null;
  if (answerFor) return answerFor(name, input);
  if (!ctx.prisma || !ctx.app?.redis) return null;
  try {
    const need = name === "web_search" ? SEARCH_API : READ_API;
    const devices = await ctx.prisma.device.findMany({ where: { userId: ctx.userId, revokedAt: null }, orderBy: { lastSeenAt: "desc" }, take: 5 });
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

/** The computer's search results as `hub_web_search` gives results. */
export function computerSearchResults(result: Record<string, unknown>): Array<Record<string, unknown>> {
  return ((result.hits as Array<Record<string, unknown>> | undefined) ?? []).map((hit) => ({ title: hit.title, url: hit.url, snippet: hit.snippet, ...(hit.published ? { published: hit.published } : {}), ...(hit.source ? { source: hit.source } : {}) }));
}

export const COMPUTER_FOUND = (count: number) => `Found ${count} result${count === 1 ? "" : "s"} with this computer's search (free, in its own browser).`;
export const COMPUTER_NOTHING = "This computer's search found nothing about it. Try other words, or read a page you know.";
/** Nothing found on the computer, in its own words when they say why: no engine could answer, and where else to look. */
export const computerNothing = (summary: string) => (/^No search engine is available/.test(summary) ? summary : COMPUTER_NOTHING);
export const LOCAL_ONLY_NOTHING = "No computer of yours answered this search, and this run keeps searches to the computer.";

/** Whether an agent's own web tools are on: as asked, except in a run that keeps the web to the computer (`webLocalOnly`). */
export function agentOwnWeb(asked: boolean): boolean {
  return asked && !webLocalOnly();
}
