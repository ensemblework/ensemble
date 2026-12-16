/**
 * Search services the owner brings for `web_search` on this computer (#453): a Brave Search key (its free plan is
 * enough) or the address of their own SearXNG. Asked before the engines (index.ts), which flag a computer that
 * searches a lot and then pause for hours; the requests are research/keyed-search.ts's, the server's own path.
 *
 * Kept on this computer only, in `search-services.json` in Ensemble's data folder (mode 0600), each value encrypted
 * with the runtime's local key (lib/secrets.ts), as saved logins are (logins/store.ts). No run reads the file
 * (workspace/data-denies.ts); `ensemble search` sets them (routes/search-services.ts), and lists only each one's
 * name and a hint (the key's first and last characters, the SearXNG's host), never a value. A key goes only to its
 * own service, in a header. `BRAVE_SEARCH_API_KEY` and `SEARXNG_URL` in the runtime's own environment count too,
 * after the saved ones.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { decrypt, encrypt } from "../../lib/secrets.js";
import { keyedEngines, keyedFailure, keyedSearch, type KeyedEngine, type SearchFilters } from "../../research/keyed-search.js";
import { stateDirOf } from "../../lib/state-dir.js";
import type { EngineHit } from "./engines.js";

export const SEARCH_SERVICES_FILE = "search-services.json";

/** The services a computer may have, in the order they are asked. */
export const SEARCH_SERVICE_IDS = ["brave", "searxng"] as const;
export type SearchServiceId = (typeof SEARCH_SERVICE_IDS)[number];
export const SEARCH_SERVICE_NAMES: Record<SearchServiceId, string> = { brave: "Brave Search", searxng: "SearXNG" };
const ENV_NAMES: Record<SearchServiceId, "BRAVE_SEARCH_API_KEY" | "SEARXNG_URL"> = { brave: "BRAVE_SEARCH_API_KEY", searxng: "SEARXNG_URL" };

/** One search service as `searchEngines` asks it. */
export type SearchService = { id: string; name: string; search(query: string, filters: SearchFilters, market: string | null, signal: AbortSignal): Promise<EngineHit[]> };

/** What `ensemble search` lists: never a value. */
export type SearchServiceView = { service: SearchServiceId; name: string; hint: string; from: "computer" | "environment"; updatedAt: string | null };

type Stored = { value: string; hint: string; updatedAt: string };
type File = { v: 1; services: Partial<Record<SearchServiceId, Stored>> };

export class SearchServiceError extends Error {}

export function isSearchServiceId(value: string): value is SearchServiceId {
  return (SEARCH_SERVICE_IDS as readonly string[]).includes(value);
}

export function searchServicesPath(): string {
  return join(stateDirOf(), SEARCH_SERVICES_FILE);
}

function read(): File {
  const path = searchServicesPath();
  if (!existsSync(path)) return { v: 1, services: {} };
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as Partial<File>;
    return { v: 1, services: value.services && typeof value.services === "object" ? value.services : {} };
  } catch {
    return { v: 1, services: {} };
  }
}

function write(file: File): void {
  const path = searchServicesPath();
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, path);
}

/** A SearXNG address as it is kept: http(s), its search page's folder; a user name and password in it are kept (sent as a header). */
function searxngAddress(input: string): { value: string; hint: string } {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    throw new SearchServiceError(`“${input.slice(0, 80)}” is not an address. Give your SearXNG's address, such as https://search.example.com or http://localhost:8888.`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new SearchServiceError("Give your SearXNG's http or https address.");
  if (url.search || url.hash) throw new SearchServiceError("Give your SearXNG's address without a query (?) or fragment (#).");
  // Its search page is <address>/search: an address that already ends in /search is its folder.
  url.pathname = url.pathname.replace(/\/search\/?$/, "/").replace(/\/+$/, "") || "/";
  return { value: url.href.replace(/\/$/, ""), hint: url.host };
}

/** The value and its hint, checked: a Brave key is one word of 8 to 200 characters. */
function checked(service: SearchServiceId, input: string): { value: string; hint: string } {
  const value = input.trim();
  if (!value) throw new SearchServiceError(service === "brave" ? "Give your Brave Search API key." : "Give your SearXNG's address.");
  if (service === "searxng") return searxngAddress(value);
  if (!/^[\x21-\x7e]{8,200}$/.test(value)) throw new SearchServiceError("That does not look like a Brave Search API key: one word of 8 to 200 characters, as Brave's dashboard shows it.");
  return { value, hint: `${value.slice(0, 3)}…${value.slice(-2)}` };
}

/** Saves (or replaces) a service. */
export function saveSearchService(service: SearchServiceId, input: string): SearchServiceView {
  const { value, hint } = checked(service, input);
  const file = read();
  const updatedAt = new Date().toISOString();
  file.services[service] = { value: encrypt(value), hint, updatedAt };
  write(file);
  return { service, name: SEARCH_SERVICE_NAMES[service], hint, from: "computer", updatedAt };
}

/** Removes a saved service. False when none was saved. */
export function removeSearchService(service: SearchServiceId): boolean {
  const file = read();
  if (!file.services[service]) return false;
  delete file.services[service];
  write(file);
  return true;
}

/** Each service's value: the saved one, else the runtime's environment. A value kept with another runtime's key is not one. */
function values(env: NodeJS.ProcessEnv): Partial<Record<SearchServiceId, { value: string; hint: string; from: "computer" | "environment"; updatedAt: string | null }>> {
  const saved = read().services;
  const out: ReturnType<typeof values> = {};
  for (const service of SEARCH_SERVICE_IDS) {
    const row = saved[service];
    if (row) {
      try {
        out[service] = { value: decrypt(row.value), hint: row.hint, from: "computer", updatedAt: row.updatedAt };
        continue;
      } catch {
        // Kept with another runtime's local key: it cannot be used here.
      }
    }
    const fromEnv = env[ENV_NAMES[service]]?.trim();
    if (!fromEnv) continue;
    try {
      out[service] = { ...checked(service, fromEnv), from: "environment", updatedAt: null };
    } catch {
      // Not usable as it is: as if not set.
    }
  }
  return out;
}

/** The services this computer has, for `ensemble search` and `ensemble doctor`. */
export function listSearchServices(env: NodeJS.ProcessEnv = process.env): SearchServiceView[] {
  const found = values(env);
  return SEARCH_SERVICE_IDS.flatMap((service) => {
    const row = found[service];
    return row ? [{ service, name: SEARCH_SERVICE_NAMES[service], hint: row.hint, from: row.from, updatedAt: row.updatedAt }] : [];
  });
}

/**
 * The services `web_search` asks on this computer, in order. A service that refused its key or is over its limit
 * rests a while (keyed-search.ts) and is left out until then. What fails says which service and why, never the key.
 */
export async function ownSearchServices(env: NodeJS.ProcessEnv = process.env): Promise<SearchService[]> {
  const found = values(env);
  // keyed-search.ts reads its services from an environment: this computer's, and nothing else of it.
  const own: NodeJS.ProcessEnv = {};
  for (const service of SEARCH_SERVICE_IDS) if (found[service]) own[ENV_NAMES[service]] = found[service]!.value;
  return keyedEngines(own)
    .filter((engine): engine is KeyedEngine & SearchServiceId => isSearchServiceId(engine))
    .map((engine) => ({
      id: engine,
      name: SEARCH_SERVICE_NAMES[engine],
      async search(query, filters, market, signal) {
        try {
          const hits = await keyedSearch(engine, query, { ...filters, market, signal }, own);
          return hits.map((hit) => ({ title: hit.title, url: hit.url, snippet: hit.snippet, ...(hit.published ? { published: hit.published.slice(0, 10) } : {}) }));
        } catch (error) {
          throw new Error(keyedFailure(engine, error));
        }
      },
    }));
}

/** Each service tried with one search, for `ensemble search test` and `ensemble doctor`: how many results, or why none. */
export async function testSearchServices(env: NodeJS.ProcessEnv = process.env): Promise<Array<{ service: SearchServiceId; name: string; ok: boolean; found: number; error?: string }>> {
  const services = await ownSearchServices(env);
  const listed = listSearchServices(env);
  return Promise.all(
    listed.map(async (row) => {
      const service = services.find((one) => one.id === row.service);
      // Resting after a refusal or its limit: said so, not asked.
      if (!service) return { service: row.service, name: row.name, ok: false, found: 0, error: `${row.name} refused its key or was over its limit a few minutes ago; it is asked again soon.` };
      try {
        const hits = await service.search("Ensemble web search test", {}, null, AbortSignal.timeout(15_000));
        return { service: row.service, name: row.name, ok: true, found: hits.length };
      } catch (error) {
        return { service: row.service, name: row.name, ok: false, found: 0, error: error instanceof Error ? error.message : String(error) };
      }
    }),
  );
}
