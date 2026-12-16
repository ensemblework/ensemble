/**
 * `ensemble search` (#453): the search services this computer's web search asks before its free engines, when you
 * bring one. A Brave Search API key or your own SearXNG's address goes in, read without showing a key; only each
 * one's name and a hint of it come out. They are kept on this computer, encrypted, and never sent to the web.
 */
import { localJson, type Discovery } from "./sidecar.js";

export const SEARCH_SERVICES = ["brave", "searxng"] as const;
export type SearchServiceName = (typeof SEARCH_SERVICES)[number];

export type SearchServiceRow = { service: SearchServiceName; name: string; hint: string; from: "computer" | "environment"; updatedAt: string | null };
export type SearchServiceTest = { service: SearchServiceName; name: string; ok: boolean; found: number; error?: string };

export type SearchCommand =
  | { subcommand: "status" }
  | { subcommand: "test" }
  | { subcommand: "set"; service: SearchServiceName; address?: string }
  | { subcommand: "remove"; service: SearchServiceName };

export function searchUsage(command = "ensemble"): string {
  return `Usage: ${command} search [status] | set brave | set searxng <address> | remove brave|searxng | test`;
}

function isService(value: string | undefined): value is SearchServiceName {
  return (SEARCH_SERVICES as readonly string[]).includes(value ?? "");
}

export function parseSearchArgs(args: string[], command = "ensemble"): SearchCommand | { error: string } {
  const [first = "status", ...rest] = args;
  if (first === "status" || first === "list") return rest.length ? { error: searchUsage(command) } : { subcommand: "status" };
  if (first === "test") return rest.length ? { error: searchUsage(command) } : { subcommand: "test" };
  if (first === "remove") {
    if (rest.length !== 1 || !isService(rest[0])) return { error: `Usage: ${command} search remove brave|searxng` };
    return { subcommand: "remove", service: rest[0] };
  }
  if (first === "set") {
    const [service, address, ...extra] = rest;
    if (service === "brave" && address === undefined) return { subcommand: "set", service };
    if (service === "searxng" && address && !address.startsWith("-") && !extra.length) return { subcommand: "set", service, address };
    if (service === "searxng") return { error: `Usage: ${command} search set searxng <address>, such as https://search.example.com or http://localhost:8888` };
    return { error: `Usage: ${command} search set brave | set searxng <address>` };
  }
  return { error: searchUsage(command) };
}

export async function listSearchServices(discovery: Discovery): Promise<SearchServiceRow[]> {
  return (await localJson<{ services?: SearchServiceRow[] }>(discovery, "/api/search-services")).services ?? [];
}

export async function saveSearchService(discovery: Discovery, service: SearchServiceName, value: string): Promise<SearchServiceRow> {
  return (await localJson<{ service: SearchServiceRow }>(discovery, `/api/search-services/${service}`, { method: "PUT", body: JSON.stringify({ value }) })).service;
}

export async function removeSearchService(discovery: Discovery, service: SearchServiceName): Promise<void> {
  await localJson(discovery, `/api/search-services/${service}`, { method: "DELETE" });
}

export async function testSearchServices(discovery: Discovery): Promise<SearchServiceTest[]> {
  return (await localJson<{ results?: SearchServiceTest[] }>(discovery, "/api/search-services/test", { method: "POST", body: "{}" })).results ?? [];
}

const NONE = (command: string) =>
  `Web search on this computer uses the free engines (DuckDuckGo, Mojeek) and free sources (Wikipedia, Stack Overflow, MDN, GitHub, arXiv, Hacker News, npm, PyPI). The free engines sometimes ask for a check and stop answering for a while. For steadier results, add a Brave Search API key (\`${command} search set brave\`) or your own SearXNG (\`${command} search set searxng <address>\`).`;

/** One line per service: its name, where it comes from and a hint of it; or what web search uses without one. */
export function formatSearchServices(rows: SearchServiceRow[], command = "ensemble"): string {
  if (!rows.length) return NONE(command);
  const lines = rows.map((row) => `${row.name}  ${row.hint}  ${row.from === "environment" ? "from the environment" : `saved ${row.updatedAt?.slice(0, 10) ?? ""}`.trim()}`);
  return [...lines, "", `Web search asks ${rows.length === 1 ? "it" : "them"} first, then the free engines. Check ${rows.length === 1 ? "it" : "them"} with \`${command} search test\`.`].join("\n");
}

/** One line per test: how many results, or why none. */
export function formatSearchTests(rows: SearchServiceTest[], command = "ensemble"): string {
  if (!rows.length) return `No search service to test. ${NONE(command)}`;
  return rows.map((row) => (row.ok ? `ok    ${row.name}: answered with ${row.found} result${row.found === 1 ? "" : "s"}` : `fail  ${row.name}: ${row.error ?? "no answer"}`)).join("\n");
}

/** `ensemble doctor`'s lines: each service saved, or a note that none is. Reported, never a failure. */
export function searchDoctorLines(rows: SearchServiceRow[], command = "ensemble"): string[] {
  if (!rows.length) return [`info  Web search: the free engines only. Add a Brave key or your own SearXNG with \`${command} search set\` for steadier results.`];
  return rows.map((row) => `ok    Web search: ${row.name} (${row.hint})${row.from === "environment" ? ", from the environment" : ""}. Check it with \`${command} search test\`.`);
}
