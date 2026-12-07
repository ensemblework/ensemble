"use client";

/**
 * Titles for the Ensemble links in text (`components/ensemble-link.tsx`). One cached request answers
 * most links: the @ menu's record list (`GET /api/entities`, the query `useEntities` shares, indexed
 * once per answer) and the boards list. A record not in them (an older one past the list's limit, a
 * dropped task, one in Trash) is asked for once, by itself, at most three at a time and at most
 * `MESSAGE_LOOKUPS` for one message. While a message is still being written nothing is asked for
 * by itself and nothing is called unavailable.
 */
import { useQuery } from "@tanstack/react-query";
import { createContext, useContext, useRef } from "react";
import { api, ApiError, inItemView, type Entity } from "./api";
import { recordId, type LinkKind } from "./ensemble-links";

/** `found`: the record's title (and a task's status). `missing`: not in this space (deleted, in Trash, another space). `unknown`: not known from here. */
export type RecordLook = { state: "loading" | "found" | "missing" | "unknown"; title?: string; status?: string | null };

/** Single lookups one message may make; links past it show what the text says. */
export const MESSAGE_LOOKUPS = 12;

/** One message's links: whether it is still being written, and its share of single lookups. */
export type LookupScope = { streaming: boolean; allow: (key: string) => boolean };
export const LookupScopeContext = createContext<LookupScope | null>(null);

/** A scope for one message: `allow` says yes to the same record again and to at most `limit` records. */
export function useLookupScope(streaming = false, limit = MESSAGE_LOOKUPS): LookupScope {
  const asked = useRef<Set<string>>(new Set());
  const scope = useRef<LookupScope | null>(null);
  if (!scope.current || scope.current.streaming !== streaming) {
    scope.current = {
      streaming,
      allow: (key) => {
        if (asked.current.has(key)) return true;
        if (asked.current.size >= limit) return false;
        asked.current.add(key);
        return true;
      },
    };
  }
  return scope.current;
}

const ENTITY_KINDS = new Set<LinkKind>(["people", "project", "repo", "task", "deliverable", "skill", "diagram", "plot", "dataset", "file", "page", "meeting"]);

type Index = Map<string, Entity>;
const indexes = new WeakMap<object, Index>();

/** The record list by `kind:id`, built once per answer and shared by every chip. */
function indexEntities(data: { entities: Entity[] }): Index {
  let index = indexes.get(data);
  if (!index) {
    index = new Map();
    for (const row of data.entities) index.set(`${row.kind}:${row.id.toLowerCase()}`, row);
    indexes.set(data, index);
  }
  return index;
}

/** A record in the @ menu's list (a person, task, page… of this space), by kind and id. */
export function entityFor(entities: { entities: Entity[] } | undefined, kind: LinkKind, id: string): Entity | undefined {
  return entities ? indexEntities(entities).get(`${kind}:${id.toLowerCase()}`) : undefined;
}

/**
 * One record by itself. Graph kinds ask the context graph (`GET /api/context/item`) for the record and
 * one small relation; diagrams, plots (a tile through its plot space) and skills their own record.
 * Null when it is not there.
 */
const GRAPH_REL: Partial<Record<LinkKind, { kind: string; rel: string }>> = {
  task: { kind: "task", rel: "files" },
  project: { kind: "project", rel: "files" },
  people: { kind: "person", rel: "files" },
  repo: { kind: "repo", rel: "files" },
  deliverable: { kind: "deliverable", rel: "files" },
  // A page that is a task's page answers as the task, which has `files` too.
  page: { kind: "page", rel: "files" },
  file: { kind: "file", rel: "projects" },
  meeting: { kind: "meeting", rel: "project" },
};

type Tile = { id?: unknown; title?: unknown };

async function loadOne(kind: LinkKind, id: string): Promise<{ title: string; status: string | null } | null> {
  try {
    const graph = GRAPH_REL[kind];
    if (graph) {
      const { item } = await api.contextItem(`ensemble://${graph.kind}/${id}`, { rel: graph.rel, limit: 1 });
      return { title: item.title, status: item.kind === "task" ? (item.status ?? null) : null };
    }
    if (kind === "diagram") return { title: (await api.diagram(id)).diagram.title, status: null };
    if (kind === "plot") {
      const [space, tile] = id.split("/");
      const { plot } = await api.plot(space!);
      if (!tile) return { title: plot.title, status: null };
      const tiles = (plot.config as { tiles?: Tile[] } | null)?.tiles ?? [];
      const found = tiles.find((row) => row.id === tile);
      return found ? { title: typeof found.title === "string" && found.title.trim() ? found.title : "Untitled tile", status: null } : null;
    }
    if (kind === "skill") return { title: (await api.skill(id)).skill.name, status: null };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
  throw new Error("No lookup for this kind.");
}

export const canLoadOne = (kind: LinkKind): boolean => Boolean(GRAPH_REL[kind]) || kind === "diagram" || kind === "plot" || kind === "skill";

const LIMIT = 3;
let active = 0;
const waiting: Array<() => void> = [];

/** At most `LIMIT` single-record lookups at once; the rest wait their turn, and one whose chip is gone is dropped. */
async function queued<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (active >= LIMIT) await new Promise<void>((resolve) => waiting.push(resolve));
  active += 1;
  try {
    if (signal?.aborted) throw new DOMException("No chip shows this record any more.", "AbortError");
    return await run();
  } finally {
    active -= 1;
    waiting.shift()?.();
  }
}

/** What a link names, from what this Hub already knows, else from one lookup. Off with `enabled` false. */
export function useRecordLook(kind: LinkKind, rawId: string | null, enabled = true): RecordLook {
  const scope = useContext(LookupScopeContext);
  const streaming = scope?.streaming ?? false;
  const id = rawId ? recordId(kind, rawId) : null;
  const on = enabled && Boolean(id) && !inItemView();
  const listed = on && ENTITY_KINDS.has(kind);
  const entities = useQuery({ queryKey: ["entities"], queryFn: api.entities, staleTime: 60_000, enabled: listed });
  const boards = useQuery({ queryKey: ["boards"], queryFn: api.boards, staleTime: 60_000, enabled: on && kind === "board" });
  const entity = id && listed ? entityFor(entities.data, kind, id) : undefined;
  const board = id && kind === "board" ? boards.data?.boards.find((row) => row.id.toLowerCase() === id) : undefined;
  // The list answered (or failed) without it: ask for this one record, once the message is written and within its share.
  const listDone = listed && (entities.isSuccess || entities.isError) && !entity;
  const single = listDone && !streaming && canLoadOne(kind) && (scope?.allow(`${kind}:${id}`) ?? true);
  const lookup = useQuery({
    queryKey: ["link-record", kind, id],
    queryFn: ({ signal }) => queued(() => loadOne(kind, id!), signal),
    enabled: single,
    staleTime: 5 * 60_000,
    retry: false,
  });
  if (!on) return { state: "unknown" };
  if (entity) return { state: "found", title: entity.label, status: kind === "task" ? entity.detail || null : null };
  if (kind === "board") {
    if (board) return { state: "found", title: board.title };
    if (boards.isSuccess) return streaming ? { state: "loading" } : { state: "missing" };
    return boards.isError ? { state: "unknown" } : { state: "loading" };
  }
  if (!listed) return { state: "unknown" };
  if (!listDone || streaming) return { state: "loading" };
  if (!single) return { state: "unknown" };
  if (lookup.isPending) return { state: "loading" };
  if (lookup.isError) return { state: "unknown" };
  return lookup.data ? { state: "found", title: lookup.data.title, status: lookup.data.status } : { state: "missing" };
}
