"use client";

/**
 * Titles for the Ensemble links in text (`components/ensemble-link.tsx`). One cached request answers
 * most links: the @ menu's record list (`GET /api/entities`, the query `useEntities` shares) and the
 * boards list. A record not in them (an older one past the list's limit, a dropped task, one in Trash)
 * is asked for once, by itself, a few at a time, so a reply with many links never fires many slow requests.
 */
import { useQuery } from "@tanstack/react-query";
import { api, ApiError, inItemView, type Entity } from "./api";
import type { LinkKind } from "./ensemble-links";

/** `found`: the record's title (and a task's status). `missing`: not in this space (deleted, in Trash, another space). `unknown`: not known from here. */
export type RecordLook = { state: "loading" | "found" | "missing" | "unknown"; title?: string; status?: string | null };

const ENTITY_KINDS = new Set<LinkKind>(["people", "project", "repo", "task", "deliverable", "skill", "diagram", "plot", "dataset", "file", "page", "meeting"]);

/**
 * One record by itself. Graph kinds ask the context graph (`GET /api/context/item`) for the record and
 * one small relation; diagrams, plots and skills their own record. Null when it is not there.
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

async function loadOne(kind: LinkKind, id: string): Promise<{ title: string; status: string | null } | null> {
  try {
    const graph = GRAPH_REL[kind];
    if (graph) {
      const { item } = await api.contextItem(`ensemble://${graph.kind}/${id}`, { rel: graph.rel, limit: 1 });
      return { title: item.title, status: item.kind === "task" ? (item.status ?? null) : null };
    }
    if (kind === "diagram") return { title: (await api.diagram(id)).diagram.title, status: null };
    if (kind === "plot") return { title: (await api.plot(id)).plot.title, status: null };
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

/** At most `LIMIT` single-record lookups at once; the rest wait their turn. */
async function queued<T>(run: () => Promise<T>): Promise<T> {
  if (active >= LIMIT) await new Promise<void>((resolve) => waiting.push(resolve));
  active += 1;
  try {
    return await run();
  } finally {
    active -= 1;
    waiting.shift()?.();
  }
}

/** A record in the @ menu's list: a person, task, page… of this space. */
export function entityFor(entities: readonly Entity[] | undefined, kind: LinkKind, id: string): Entity | undefined {
  const lower = id.toLowerCase();
  return entities?.find((row) => row.kind === kind && row.id.toLowerCase() === lower);
}

/** What a link names, from what this Hub already knows, else from one lookup. Off with `enabled` false. */
export function useRecordLook(kind: LinkKind, id: string | null, enabled = true): RecordLook {
  const on = enabled && Boolean(id) && !inItemView();
  const listed = on && ENTITY_KINDS.has(kind);
  const entities = useQuery({ queryKey: ["entities"], queryFn: api.entities, staleTime: 60_000, enabled: listed });
  const boards = useQuery({ queryKey: ["boards"], queryFn: api.boards, staleTime: 60_000, enabled: on && kind === "board" });
  const entity = id && listed ? entityFor(entities.data?.entities, kind, id) : undefined;
  const board = id && kind === "board" ? boards.data?.boards.find((row) => row.id === id) : undefined;
  // The list answered (or failed) without it: ask for this one record.
  const listDone = listed && (entities.isSuccess || entities.isError) && !entity;
  const single = useQuery({
    queryKey: ["link-record", kind, id],
    queryFn: () => queued(() => loadOne(kind, id!)),
    enabled: listDone && canLoadOne(kind),
    staleTime: 5 * 60_000,
    retry: false,
  });
  if (!on) return { state: "unknown" };
  if (entity) return { state: "found", title: entity.label, status: kind === "task" ? entity.detail || null : null };
  if (kind === "board") {
    if (board) return { state: "found", title: board.title };
    if (boards.isSuccess) return { state: "missing" };
    return boards.isError ? { state: "unknown" } : { state: "loading" };
  }
  if (!listed) return { state: "unknown" };
  if (!listDone) return { state: "loading" };
  if (!canLoadOne(kind)) return { state: "unknown" };
  if (single.isPending) return { state: "loading" };
  if (single.isError) return { state: "unknown" };
  return single.data ? { state: "found", title: single.data.title, status: single.data.status } : { state: "missing" };
}
