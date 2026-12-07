/**
 * Links to Ensemble's own records in text (docs/02 §8): `ensemble://<kind>/<id>` handles, this Hub's
 * addresses (`/tasks/<id>`, `https://<this hub>/pages/<id>`), Ensemble Node's pages, and Ensemble's
 * other environments. Pure: `components/ensemble-link.tsx` draws them and opens them in this window.
 */
import { refKind, refPath } from "@ensemble/shared-types";
import { boardHref } from "./page-boards";
import { isNodesPath, openTarget } from "./node-bridge";

/** Ensemble's hosted Hubs and Node sites. A link to one that is not this environment opens there, in a new tab. */
export const HUB_ORIGINS: readonly string[] = ["https://app.ensemblework.com", "https://test.ensemblework.com"];
export const NODE_ORIGINS: readonly string[] = ["https://node.ensemblework.com", "https://node-test.ensemblework.com"];

/** A record kind a link can name: the mention kinds, plus boards and Ensemble Node's rooms. */
export type LinkKind = "task" | "project" | "page" | "file" | "people" | "repo" | "deliverable" | "skill" | "diagram" | "plot" | "dataset" | "meeting" | "board" | "room";

/** Where this Hub runs: its own origin (null before the page runs in a browser) and its Ensemble Node site's. */
export type LinkEnv = { origin: string | null; nodeOrigin: string | null };

export type EnsembleLink =
  /** One record in this Hub. `href` is its Hub path; `id` is null when the address names it only by `label` (a person's search). */
  | { to: "record"; kind: LinkKind; id: string | null; href: string; label?: string }
  /** Another page of this Hub (Today, Settings). */
  | { to: "page"; href: string; pathname: string }
  /** A page of Ensemble Node: a Hub `/nodes` path or an address on this environment's Node site (`node-link.tsx` decides where it opens). */
  | { to: "node"; target: string }
  /** A page of another Ensemble environment: it opens there, in a new tab, and is never looked up here. */
  | { to: "elsewhere"; url: string; host: string; kind: LinkKind | null };

const SENTINEL = "ensemble-link-id";
const HUB_BASE = "https://hub.invalid";

type Matcher = { kind: LinkKind; pathname: string; param: string | null };

/**
 * Hub addresses that open one record, worked out from `refPath`, so a link reads the same routes
 * that the Hub writes. `param` null: the id is the last path segment (`/tasks/<id>`).
 */
const MATCHERS: Matcher[] = (["task", "project", "page", "file", "repo", "deliverable", "skill", "diagram", "plot", "meeting"] as const).flatMap((kind): Matcher[] => {
  const path = refPath({ kind, id: SENTINEL, label: "" });
  if (!path) return [];
  const url = new URL(path, HUB_BASE);
  if (url.pathname.endsWith(`/${SENTINEL}`)) return [{ kind, pathname: url.pathname.slice(0, -SENTINEL.length - 1), param: null }];
  const param = [...url.searchParams].find(([, value]) => value === SENTINEL)?.[0];
  return param ? [{ kind, pathname: url.pathname, param }] : [];
});

/** Addresses the Hub also reads for one record (the context graph's paths, a side peek, boards). */
const EXTRA_PARAMS: Matcher[] = [
  { kind: "people", pathname: "/context", param: "person" },
  { kind: "repo", pathname: "/context", param: "repo" },
  { kind: "meeting", pathname: "/meetings", param: "note" },
  { kind: "meeting", pathname: "/meetings", param: "session" },
  { kind: "board", pathname: new URL(boardHref(SENTINEL), HUB_BASE).pathname, param: "board" },
];

const PEEK_KINDS: Record<string, LinkKind> = { task: "task", project: "project", page: "page", deliverable: "deliverable", person: "people" };

const segment = (value: string): string | null => {
  try {
    const id = decodeURIComponent(value);
    return id && !/[\s/]/.test(id) ? id : null;
  } catch {
    return null;
  }
};

/** An id in a Hub address has a digit: `/pages/new` and other words are screens, not records. */
const addressId = (value: string): string | null => {
  const id = segment(value);
  return id && /\d/.test(id) ? id : null;
};

/** Where a record opens in this Hub, or null when it has no page of its own. */
export function recordHref(kind: LinkKind, id: string, label = ""): string | null {
  if (kind === "board") return boardHref(id);
  if (kind === "room") return `/nodes/r/${encodeURIComponent(id)}`;
  // A person opens by id in the side peek (`app/(hub)/context/screen.tsx`); the name filters the list too.
  if (kind === "people") return `/context?tab=people&person=${encodeURIComponent(id)}${label ? `&search=${encodeURIComponent(label)}` : ""}`;
  // A repository opens marked in Context's Repos (the context graph's path); the mention link only searches its name.
  if (kind === "repo") return `/context?tab=repos&repo=${encodeURIComponent(id)}`;
  return refPath({ kind, id, label });
}

/** The record a Hub address opens, or null. */
export function recordAt(url: URL): { kind: LinkKind; id: string | null; label?: string } | null {
  const params = url.searchParams;
  const peek = params.get("peek");
  if (peek) {
    const kind = PEEK_KINDS[params.get("kind") ?? "task"];
    const id = addressId(encodeURIComponent(peek));
    if (kind && id) return { kind, id };
  }
  for (const matcher of [...MATCHERS, ...EXTRA_PARAMS]) {
    if (matcher.param) {
      if (url.pathname !== matcher.pathname) continue;
      const value = params.get(matcher.param);
      const id = value ? addressId(encodeURIComponent(value)) : null;
      if (id) return { kind: matcher.kind, id };
      continue;
    }
    const prefix = `${matcher.pathname}/`;
    if (!url.pathname.startsWith(prefix)) continue;
    const id = addressId(url.pathname.slice(prefix.length));
    if (id) return { kind: matcher.kind, id };
  }
  // A plot tile (`/plots?space=<id>&tile=<id>`) is one record with a two-part id.
  if (url.pathname === "/plots" && params.get("space") && params.get("tile")) return { kind: "plot", id: `${params.get("space")}/${params.get("tile")}` };
  // A person named only by name (`/context?tab=people&search=Mira Chen`, the mention link).
  if (url.pathname === "/context" && params.get("tab") === "people" && params.get("search")?.trim()) return { kind: "people", id: null, label: params.get("search")!.trim() };
  return null;
}

/** A path of this Hub (relative to its origin) as a link, or null when it is not one the Hub opens in place. */
function inHub(url: URL, origin: string): EnsembleLink | null {
  const href = `${url.pathname}${url.search}${url.hash}`;
  if (isNodesPath(url.pathname)) return { to: "node", target: href };
  const record = recordAt(url);
  if (record) return { to: "record", ...record, href };
  // Sign-in, setup, public links and the not-found pages stay ordinary links.
  const target = openTarget(href, origin);
  return target?.in === "hub" ? { to: "page", href: target.path, pathname: url.pathname } : null;
}

const HANDLE = /^ensemble:\/\/([a-z_]+)\/([^\s/?#]+)\/?$/i;

/** An `ensemble://<kind>/<id>` handle as a link, or null when its kind is not one that opens. */
export function handleLink(href: string): EnsembleLink | null {
  const match = HANDLE.exec(href.trim());
  if (!match) return null;
  const id = segment(match[2]!);
  if (!id) return null;
  const word = match[1]!.toLowerCase();
  if (word === "room" || word === "rooms") return { to: "node", target: `/nodes/r/${encodeURIComponent(id)}` };
  const kind = word === "board" || word === "boards" ? "board" : (refKind(word) as LinkKind | null);
  if (!kind) return null;
  const path = recordHref(kind, id);
  return path ? { to: "record", kind, id, href: path } : null;
}

/**
 * The Ensemble link `href` is, or null for any other address. A Hub or Node address counts as this
 * Hub's only on this environment's exact origin; Ensemble's other hosted environments open there.
 */
export function ensembleLink(href: string, env: LinkEnv): EnsembleLink | null {
  const text = href.trim();
  if (/^ensemble:\/\//i.test(text)) return handleLink(text);
  if (text.startsWith("/") && !text.startsWith("//") && !text.startsWith("/\\")) {
    try {
      return inHub(new URL(text, HUB_BASE), HUB_BASE);
    } catch {
      return null;
    }
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  if (env.origin && url.origin === env.origin) return inHub(url, env.origin);
  if (env.nodeOrigin && url.origin === env.nodeOrigin) return { to: "node", target: url.toString() };
  if (HUB_ORIGINS.includes(url.origin)) {
    const record = recordAt(url);
    return { to: "elsewhere", url: url.toString(), host: url.host, kind: record?.kind ?? null };
  }
  if (NODE_ORIGINS.includes(url.origin)) return { to: "elsewhere", url: url.toString(), host: url.host, kind: /^\/r\/[^/]+/.test(url.pathname) ? "room" : null };
  return null;
}

/** Words a writer puts on a link that say nothing about the record: the chip shows its title instead. */
const GENERIC = /^(?:here|link|this|that|it|open|open it|view|view it|see|see it|click here|details|record|this one|ensemble|ensemble link|go|go there)$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a link's own words name the record, or the chip should show the record's title. */
export function meaningfulLabel(label: string | null | undefined, href: string, kindWords: readonly string[] = []): boolean {
  const text = (label ?? "").replace(/^@+/, "").trim();
  if (!text || text === href.trim() || UUID.test(text) || GENERIC.test(text)) return false;
  if (/^(?:ensemble|https?):\/\//i.test(text) || text.startsWith("/")) return false;
  const lower = text.toLowerCase();
  return !kindWords.some((word) => word.toLowerCase() === lower);
}

/** The first characters of an id, for a chip whose title is not known yet. */
export const shortId = (id: string | null): string => (id ? id.replace(/^.*\//, "").slice(0, 6) : "");
