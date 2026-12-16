"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "@/components/toast";
import { ApiError, api, type SkillRecord, type SkillSummary } from "@/lib/api";

/**
 * The Skills page's data: the list without texts (`GET /api/skills?view=list`) for lists and counts, and
 * the open skill with its text and kept versions (`GET /api/skills/:id`). A change to one skill updates its
 * row and its own copy from the answer; the list is never read again for it.
 */
export const SKILL_LIST_KEY = ["skills", "list"] as const;
export const skillKey = (id: string) => ["skill", id] as const;

type ListData = { skills: SkillSummary[] };
type DetailData = { skill: SkillRecord };

export function useSkillList() {
  return useQuery({ queryKey: SKILL_LIST_KEY, queryFn: api.skillList });
}

/** The open skill: its text and kept versions. */
export function useSkill(id: string | null) {
  return useQuery({ queryKey: skillKey(id ?? ""), queryFn: () => api.skill(id!), enabled: Boolean(id) });
}

/** The open skill is gone (deleted elsewhere since the list was read). */
export const skillGone = (error: unknown) => error instanceof ApiError && error.status === 404;

/** A skill as a list row; a row already there keeps what the answer does not carry (the catalog's name). */
export function summaryOf(skill: SkillRecord | SkillSummary, row?: SkillSummary): SkillSummary {
  if (!("body" in skill)) return skill;
  return {
    id: skill.id, slug: skill.slug, name: skill.name, description: skill.description, version: skill.version, enabled: skill.enabled,
    provenance: skill.provenance, kind: skill.kind, minedFrom: skill.minedFrom, license: skill.license,
    fetchedAt: skill.fetchedAt, upstream: skill.upstream, edited: skill.edited, lastUsedAt: skill.lastUsedAt ?? null,
    createdAt: skill.createdAt ?? row?.createdAt ?? "", updatedAt: skill.updatedAt ?? row?.updatedAt ?? "",
    source: skill.source, fileCount: skill.source?.kind === "github" ? skill.source.files.length : 0, catalogName: row?.catalogName ?? null,
    // Only a read carries the counts: an answer to a change leaves the row's (and the open copy's) as they are.
    ...(skill.computerUses !== undefined ? { computerUses: skill.computerUses } : row?.computerUses !== undefined ? { computerUses: row.computerUses } : {}),
  };
}

type Dated = { version: number; updatedAt?: string };

/**
 * `answer` is older than the copy `held`: its version is lower, or the same with an earlier change time
 * (a slower answer to an earlier change, such as an autosave that answers after a toggle made after it).
 */
export function olderThan(answer: Dated, held: Dated | undefined): boolean {
  if (!held) return false;
  if (answer.version !== held.version) return answer.version < held.version;
  return Date.parse(answer.updatedAt ?? "") < Date.parse(held.updatedAt ?? "");
}

/**
 * After a change to one skill, from the API's answer: its list row, and its open copy. An answer older than
 * the row or the copy held is left out. An answer without versions (an edit) is merged into the open copy,
 * which is read again only when the edit made a new version. The task page and the run sheet read the same list.
 */
export function applySkill(client: QueryClient, skill: SkillRecord | SkillSummary): void {
  client.setQueryData<ListData>(SKILL_LIST_KEY, (list) => {
    if (!list) return list;
    const at = list.skills.findIndex((row) => row.id === skill.id);
    if (at < 0) return { skills: [summaryOf(skill), ...list.skills] };
    if (olderThan(skill, list.skills[at])) return list;
    return { skills: list.skills.map((row, index) => (index === at ? summaryOf(skill, row) : row)) };
  });
  const open = client.getQueryData<DetailData>(skillKey(skill.id));
  if (olderThan(skill, open?.skill)) {
    // The open copy already holds a later change.
  } else if ("versions" in skill && Array.isArray(skill.versions)) {
    client.setQueryData<DetailData>(skillKey(skill.id), { skill });
  } else if (open) {
    // A list row's GitHub source lists only the skill's own file: the open copy keeps its whole source.
    const { source: _source, fileCount: _count, catalogName: _name, ...fields } = summaryOf(skill);
    client.setQueryData<DetailData>(skillKey(skill.id), { skill: { ...open.skill, ...fields, ...("body" in skill ? { body: skill.body, source: skill.source } : {}), versions: open.skill.versions } });
    if (skill.version !== open.skill.version) void client.invalidateQueries({ queryKey: skillKey(skill.id) });
  }
}

/** Skills just added: new rows in the list. */
export function addSkillRows(client: QueryClient, added: SkillSummary[]): void {
  client.setQueryData<ListData>(SKILL_LIST_KEY, (list) => list && { skills: [...added.filter((row) => !list.skills.some((held) => held.id === row.id)), ...list.skills] });
}

/** A deleted skill leaves the list, its open copy, and the lists and graph that name it. */
export function removeSkill(client: QueryClient, id: string): void {
  client.setQueryData<ListData>(SKILL_LIST_KEY, (list) => list && { skills: list.skills.filter((row) => row.id !== id) });
  client.removeQueries({ queryKey: skillKey(id), exact: true });
  for (const key of [["entities"], ["graph"], ["roles"]]) void client.invalidateQueries({ queryKey: key });
}

/**
 * Deleting a skill puts it in Trash, as roles go (`DELETE /api/skills/:id`): it leaves the list at once and the
 * notice (`text`) offers Undo of that delete's own entry, which brings it back and opens it (`onRestored`). An
 * answer without an entry offers no Undo: Trash still has the skill.
 */
export function useTrashSkill(onDeleted: (id: string) => void, onRestored: (id: string) => void) {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (input: { id: string; text: string }) => api.deleteSkill(input.id),
    onSuccess: (result, { id, text }) => {
      removeSkill(client, id);
      onDeleted(id);
      const entry = result?.undoEntryId;
      const undo = (entryId: string) =>
        api.undo(entryId).then(
          () => Promise.all([SKILL_LIST_KEY, ["entities"], ["graph"], ["roles"]].map((queryKey) => client.invalidateQueries({ queryKey }))).then(() => onRestored(id)),
          (error: Error) => toast(error.message, { tone: "error" }),
        );
      toast(text, entry ? { action: { label: "Undo", run: () => void undo(entry) } } : undefined);
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
}

/**
 * `fn`, run only while the component that made it is on screen: an Undo pressed in a notice after the person
 * left the tab or the page opens nothing.
 */
export function useWhileShown<T extends unknown[]>(fn: (...args: T) => void): (...args: T) => void {
  const shown = useRef(false);
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  return useCallback((...args: T) => {
    if (shown.current) latest.current(...args);
  }, []);
}

const TEXT_SEARCH_MIN = 3;
const TEXT_SEARCH_DELAY_MS = 250;

/**
 * Skills whose text (instructions, SKILL.md) has the search words, which the list rows do not carry: the
 * open skill's, read here, and from 3 characters on the server's search (enabled skills, at most 30, asked
 * once typing pauses). Null when there is nothing to match.
 */
export function useTextMatches(search: string, open: Pick<SkillRecord, "id" | "body"> | null | undefined): ReadonlySet<string> | null {
  const server = useServerMatches(search);
  const openId = open?.id;
  const body = open?.body;
  const lower = useMemo(() => body?.toLowerCase(), [body]);
  return useMemo(() => {
    const words = searchWords(search);
    if (!words.length) return null;
    if (!openId || lower === undefined || !words.every((word) => lower.includes(word))) return server;
    return new Set([...(server ?? []), openId]);
  }, [openId, lower, search, server]);
}

function useServerMatches(search: string): ReadonlySet<string> | null {
  const words = search.trim().toLowerCase().replace(/\s+/g, " ");
  const [asked, setAsked] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setAsked(words), TEXT_SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [words]);
  const on = asked.length >= TEXT_SEARCH_MIN && asked === words;
  const found = useQuery({
    queryKey: ["skills", "text-search", asked],
    queryFn: ({ signal }) => api.searchSkills(asked, signal),
    enabled: on,
    staleTime: 30_000,
    retry: false,
  });
  const data = on ? found.data : undefined;
  return useMemo(() => {
    if (!data) return null;
    // A hit for only some of the words may still match on the others in the row (name, description, source): left to the row.
    const every = data.terms.length <= 1;
    return new Set(data.hits.filter((hit) => hit.kind === "skill" && (every || hit.why.includes("every word"))).map((hit) => hit.id));
  }, [data]);
}

/** Lower-cased search text, made once per skill row (a changed skill is a new row), not on every keystroke. */
export function searchTexts<T extends object>(build: (row: T) => string): (row: T) => string {
  const made = new WeakMap<T, string>();
  return (row) => {
    let text = made.get(row);
    if (text === undefined) {
      text = build(row).toLowerCase();
      made.set(row, text);
    }
    return text;
  };
}

export const searchWords = (search: string) => search.toLowerCase().split(/\s+/).filter(Boolean);
