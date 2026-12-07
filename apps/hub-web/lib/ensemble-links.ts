/**
 * Links to Ensemble's own records in text (docs/02 §8): `ensemble://<kind>/<id>` handles, this Hub's
 * addresses (`/tasks/<id>`, `https://<this hub>/pages/<id>`), Ensemble Node's pages, and Ensemble's
 * other environments. Pure: `components/ensemble-link.tsx` draws them and opens them in this window.
 */
import { refKind, refPath } from "@ensemble/shared-types";
import { boardHref } from "./page-boards";
import { HUB_RESERVED_PARAMS, OPEN_EXACT, guestPathFor, hubPathFor, isNodesPath, nodePath, openTarget } from "./node-bridge";

/** Ensemble's hosted Hubs and Node sites. A link to one that is not this environment opens there, in a new tab. */
export const HUB_ORIGINS: readonly string[] = ["https://app.ensemblework.com", "https://test.ensemblework.com"];
export const NODE_ORIGINS: readonly string[] = ["https://node.ensemblework.com", "https://node-test.ensemblework.com"];

/** A record kind a link can name: the mention kinds, plus boards and Ensemble Node's rooms. */
export type LinkKind = "task" | "project" | "page" | "file" | "people" | "repo" | "deliverable" | "skill" | "diagram" | "plot" | "dataset" | "meeting" | "board" | "room";

/** Where this Hub runs: its own origin (null before the page runs in a browser) and its Ensemble Node site's. */
export type LinkEnv = { origin: string | null; nodeOrigin: string | null };

export type EnsembleLink =
  /** One record in this Hub. `href` is its Hub path, built from `kind` and `id`; `id` is null when the address names it only by `label` (a person's search). */
  | { to: "record"; kind: LinkKind; id: string | null; href: string; label?: string; form?: RecordForm }
  /** Another page of this Hub (Today, Settings). */
  | { to: "page"; href: string; pathname: string }
  /** A page of Ensemble Node: a Hub `/nodes` path or an address on this environment's Node site (`node-link.tsx` decides where it opens). */
  | { to: "node"; target: string }
  /** A page of another Ensemble environment: it opens there, in a new tab, and is never looked up here. */
  | { to: "elsewhere"; url: string; host: string; kind: LinkKind | null };

const SENTINEL = "ensemble-link-id";
const HUB_BASE = "https://hub.invalid";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A plot tile's own id inside its plot space (`plots-workspace.ts` allows 1 to 40 characters; Ensemble makes them from these). */
const TILE = /^[\w.~-]{1,40}$/;
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\\\s\u0000-\u001f\u007f]/;

/** Which of a kind's addresses names it, where the Hub reads more than one: meeting notes by `?note=` rather than `?session=`. */
export type RecordForm = "note";

type Matcher = { kind: LinkKind; pathname: string; param: string | null; form?: RecordForm };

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

/** Addresses the Hub also reads for one record (the context graph's paths, boards). */
const EXTRA_PARAMS: Matcher[] = [
  { kind: "people", pathname: "/context", param: "person" },
  { kind: "repo", pathname: "/context", param: "repo" },
  { kind: "meeting", pathname: "/meetings", param: "note", form: "note" },
  { kind: "meeting", pathname: "/meetings", param: "session" },
  { kind: "board", pathname: new URL(boardHref(SENTINEL), HUB_BASE).pathname, param: "board" },
];

const PEEK_KINDS: Record<string, LinkKind> = { task: "task", project: "project", page: "page", deliverable: "deliverable", person: "people" };

const decoded = (value: string): string | null => {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
};

/**
 * A record id of the shape Ensemble's records have, lower-cased: a uuid, and for a plot tile
 * `<plot uuid>/<tile id>`. Anything else (a word, a path, an encoded slash or backslash) is no id.
 */
export function recordId(kind: LinkKind, value: string | null | undefined): string | null {
  if (!value) return null;
  if (kind === "plot" && value.includes("/")) {
    const [space, tile, ...rest] = value.split("/");
    return !rest.length && UUID.test(space!) && TILE.test(tile!) ? `${space!.toLowerCase()}/${tile}` : null;
  }
  return UUID.test(value) ? value.toLowerCase() : null;
}

/**
 * A path on this Hub's own origin, or null: one leading `/` (never `//` or `/\`), no backslash, white
 * space or control character, and still on the same origin once resolved. Every chip's in-app href
 * passes this, after it is built.
 */
export function hubHref(href: string | null | undefined): string | null {
  if (!href || !href.startsWith("/") || href.startsWith("//") || UNSAFE.test(href)) return null;
  try {
    const url = new URL(href, HUB_BASE);
    return url.origin === HUB_BASE && !url.pathname.startsWith("//") ? href : null;
  } catch {
    return null;
  }
}

/**
 * Where a record opens in this Hub: built only from its kind and a checked id, never from the address
 * it was written as, so a chip opens the record it shows. Null when the id is not one or the record has
 * no page of its own.
 */
export function recordHref(kind: LinkKind, rawId: string, form?: RecordForm): string | null {
  const id = recordId(kind, rawId);
  if (!id) return null;
  const encoded = encodeURIComponent(id);
  let href: string | null;
  if (kind === "board") href = boardHref(id);
  else if (kind === "room") href = `/nodes/r/${encoded}`;
  // A person opens by id in the side peek (`app/(hub)/context/screen.tsx`).
  else if (kind === "people") href = `/context?tab=people&person=${encoded}`;
  // A repository opens marked in Context's Repos (the context graph's path); the mention link only searches its name.
  else if (kind === "repo") href = `/context?tab=repos&repo=${encoded}`;
  // Notes of a meeting, kept as the address named them (`app/(hub)/meetings/page.tsx` reads both).
  else if (kind === "meeting" && form === "note") href = `/meetings?note=${encoded}`;
  else if (kind === "plot" && id.includes("/")) {
    const [space, tile] = id.split("/");
    href = `/plots?space=${encodeURIComponent(space!)}&tile=${encodeURIComponent(tile!)}`;
  } else href = refPath({ kind, id, label: "" });
  return hubHref(href);
}

/**
 * The record a Hub address opens, or null. A side peek (`?peek=<id>&kind=`) counts only on a page
 * of the Hub that shows one.
 */
export function recordAt(url: URL): { kind: LinkKind; id: string; form?: RecordForm } | null {
  const params = url.searchParams;
  for (const matcher of [...MATCHERS, ...EXTRA_PARAMS]) {
    if (matcher.param) {
      if (url.pathname !== matcher.pathname) continue;
      const id = recordId(matcher.kind, params.get(matcher.param));
      if (id) return matcher.form ? { kind: matcher.kind, id, form: matcher.form } : { kind: matcher.kind, id };
      continue;
    }
    const prefix = `${matcher.pathname}/`;
    if (!url.pathname.startsWith(prefix)) continue;
    // One trailing slash is the same page (`/tasks/<id>/`).
    const id = recordId(matcher.kind, decoded(url.pathname.slice(prefix.length).replace(/\/$/, "")));
    if (id) return { kind: matcher.kind, id };
  }
  // A plot tile (`/plots?space=<id>&tile=<id>`) is one record with a two-part id.
  if (url.pathname === "/plots") {
    const id = recordId("plot", `${params.get("space") ?? ""}/${params.get("tile") ?? ""}`);
    if (id) return { kind: "plot", id };
  }
  const peek = params.get("peek");
  if (peek && OPEN_EXACT.has(url.pathname)) {
    const kind = PEEK_KINDS[params.get("kind") ?? "task"];
    const id = kind ? recordId(kind, peek) : null;
    if (kind && id) return { kind, id };
  }
  return null;
}

/** A person named only by name (`/context?tab=people&search=Mira Chen`, the mention link): the name, or null. */
function personByName(url: URL): string | null {
  if (url.pathname !== "/context" || url.searchParams.get("tab") !== "people" || url.searchParams.get("person")) return null;
  const name = url.searchParams.get("search")?.replace(/\s+/g, " ").trim();
  return name && name.length <= 200 ? name : null;
}

/** A path of this Hub as a link, or null when it is not one the Hub opens in place. */
function inHub(url: URL): EnsembleLink | null {
  if (isNodesPath(url.pathname)) {
    const page = guestPathFor(url.pathname, url.search, url.hash);
    const target = page ? hubHref(hubPathFor(page)) : null;
    return target ? { to: "node", target } : null;
  }
  const record = recordAt(url);
  if (record) {
    const href = recordHref(record.kind, record.id, record.form);
    return href ? { to: "record", ...record, href } : null;
  }
  // Under a record's route but with no record's id (`/tasks/abc123`, `/pages/new`): an ordinary link, not a chip.
  if (MATCHERS.some((matcher) => !matcher.param && url.pathname.startsWith(`${matcher.pathname}/`) && url.pathname.length > matcher.pathname.length + 1)) return null;
  const name = personByName(url);
  if (name) {
    const href = hubHref(`/context?tab=people&search=${encodeURIComponent(name)}`);
    return href ? { to: "record", kind: "people", id: null, label: name, href } : null;
  }
  // Another signed-in page of the Hub, without the keys the Hub acts on anywhere (a space to open, a peek).
  // Sign-in, setup, public links and the not-found pages stay ordinary links.
  const target = openTarget(`${url.pathname}${url.search}`, HUB_BASE);
  if (target?.in !== "hub") return null;
  const page = new URL(target.path, HUB_BASE);
  for (const key of HUB_RESERVED_PARAMS) page.searchParams.delete(key);
  const href = hubHref(`${page.pathname}${page.search}`);
  return href ? { to: "page", href, pathname: page.pathname } : null;
}

const HANDLE = /^ensemble:\/\/([a-z_]+)\/([^\s/?#]+)\/?$/i;

/** An `ensemble://<kind>/<id>` handle as a link, or null when its kind is not one that opens or its id is not an id. */
export function handleLink(href: string): EnsembleLink | null {
  const match = HANDLE.exec(href.trim());
  if (!match) return null;
  const word = match[1]!.toLowerCase();
  const kind: LinkKind | null = word === "room" || word === "rooms" ? "room" : word === "board" || word === "boards" ? "board" : (refKind(word) as LinkKind | null);
  if (!kind) return null;
  const id = recordId(kind, decoded(match[2]!));
  const path = id ? recordHref(kind, id) : null;
  if (!id || !path) return null;
  return kind === "room" ? { to: "node", target: path } : { to: "record", kind, id, href: path };
}

/** This environment's Ensemble Node site when the Hub is one of Ensemble's hosted ones (app → node, test → node-test). */
export function pairedNodeOrigin(origin: string | null): string | null {
  const at = origin ? HUB_ORIGINS.indexOf(origin) : -1;
  return at >= 0 ? NODE_ORIGINS[at] ?? null : null;
}

/**
 * The Ensemble link `href` is, or null for any other address. A Hub or Node address counts as this
 * Hub's only on this environment's exact origin; Ensemble's other hosted environments open there.
 * In-app hrefs are rebuilt from the record or page they name and checked with `hubHref`.
 */
export function ensembleLink(href: string, env: LinkEnv): EnsembleLink | null {
  const text = href.trim();
  if (!text || UNSAFE.test(text)) return null;
  if (/^ensemble:\/\//i.test(text)) return handleLink(text);
  if (text.startsWith("/")) {
    if (text.startsWith("//")) return null;
    try {
      const url = new URL(text, HUB_BASE);
      return url.origin === HUB_BASE ? inHub(url) : null;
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
  if (env.origin && url.origin === env.origin) return inHub(url);
  const nodeOrigin = env.nodeOrigin ?? pairedNodeOrigin(env.origin);
  if (nodeOrigin && url.origin === nodeOrigin) return nodePath(`${url.pathname}${url.search}${url.hash}`) ? { to: "node", target: url.toString() } : null;
  if (HUB_ORIGINS.includes(url.origin)) {
    const record = recordAt(url);
    return { to: "elsewhere", url: url.toString(), host: url.host, kind: record?.kind ?? null };
  }
  if (NODE_ORIGINS.includes(url.origin)) return { to: "elsewhere", url: url.toString(), host: url.host, kind: /^\/r\/[^/]+/.test(url.pathname) ? "room" : null };
  return null;
}

/** Words a writer puts on a link that say nothing about the record: the chip shows its title instead. */
const GENERIC = /^(?:here|link|this|that|it|open|open it|view|view it|see|see it|click here|details|record|this one|ensemble|ensemble link|go|go there)$/i;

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
