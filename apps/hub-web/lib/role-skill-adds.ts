/**
 * Catalog skills joining a role (SPEC §6.4, §6.5): the browser adds each to the Library first (the server
 * never fetches a skill), then the role gets the ids they got there. A skill already in the Library is
 * reused. While a skill is on its way the role's editor shows it with a spinner, and one that could not be
 * added stays as a chip to retry; that state lives here, by role, so it outlasts the editor.
 */
import { useSyncExternalStore } from "react";
import { skillKind } from "@ensemble/shared-types";
import type { CatalogSkill } from "@ensemble/skill-library";
import type { SkillSummary } from "./api";

export type PendingSkill = { catalogId: string; name: string; state: "adding" | "failed"; error?: string };

const pending = new Map<string, PendingSkill[]>();
const listeners = new Set<() => void>();
const EMPTY: PendingSkill[] = [];
/** Bumped when a role is deleted: joins started before then stop quietly. */
const generations = new Map<string, number>();
/** Each role's joins save one after another, each from the skills the one before it left. */
const saves = new Map<string, Promise<unknown>>();

function emit() {
  for (const listener of listeners) listener();
}

function setPending(roleId: string, update: (rows: PendingSkill[]) => PendingSkill[]) {
  const next = update(pending.get(roleId) ?? []);
  if (next.length) pending.set(roleId, next);
  else pending.delete(roleId);
  emit();
}

/** The catalog skills on their way into a role, or that failed to come. */
export function pendingSkills(roleId: string): PendingSkill[] {
  return pending.get(roleId) ?? EMPTY;
}

export function usePendingSkills(roleId: string): PendingSkill[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => pendingSkills(roleId),
    () => EMPTY,
  );
}

/** Forgets a failed skill (its chip's remove). */
export function dropPending(roleId: string, catalogId: string) {
  setPending(roleId, (rows) => rows.filter((row) => row.catalogId !== catalogId));
}

/**
 * A role was deleted: its chips go, and catalog skills still on their way stay in the Library without
 * joining it or saying anything.
 */
export function forgetRole(roleId: string) {
  generations.set(roleId, (generations.get(roleId) ?? 0) + 1);
  if (pending.delete(roleId)) emit();
}

/** For tests: nothing pending anywhere. */
export function clearPending() {
  pending.clear();
  emit();
}

/** A Library skill as far as matching it to the catalog goes (the full record or the list's summary). */
export type LibraryRef = Pick<SkillSummary, "id" | "provenance"> & { source?: SkillSummary["source"] };

/** `work` after the role's earlier joins have saved. */
function inTurn<T>(roleId: string, work: () => Promise<T>): Promise<T> {
  const result = (saves.get(roleId) ?? Promise.resolve()).then(work, work);
  const settled = result.then(() => undefined, () => undefined);
  saves.set(roleId, settled);
  void settled.then(() => {
    if (saves.get(roleId) === settled) saves.delete(roleId);
  });
  return result;
}

/** The Library skill a catalog skill already is: added from the catalog, or from the same folder of the same repository. */
export function libraryIdFor(skill: Pick<CatalogSkill, "id" | "source">, library: readonly LibraryRef[]): string | null {
  const folder = (path: string) => path.replace(/^\.?\/?/, "").replace(/\/?SKILL\.md$/i, "").replace(/\/$/, "");
  for (const row of library) {
    if (skillKind(row) !== "library" || row.source?.kind !== "github") continue;
    if (row.source.catalogId === skill.id) return row.id;
    if (row.source.repo.toLowerCase() === skill.source.repo.toLowerCase() && folder(row.source.path) === folder(skill.source.path)) return row.id;
  }
  return null;
}

export type JoinDeps = {
  /** Adds catalog skills to the Library; each answer is the new skill's id or why it failed. */
  addToLibrary: (skills: CatalogSkill[]) => Promise<Array<{ catalogId: string; skillId?: string; error?: string }>>;
  /** The role's skill ids as they are now (the person, or another join, may have changed them meanwhile). */
  currentSkillIds: () => string[];
  /** Saves the role's skill ids; once it resolves, `currentSkillIds` has them. */
  saveSkillIds: (ids: string[]) => Promise<unknown>;
};

/**
 * Adds catalog skills to the Library and then to the role, showing each as pending until it is saved.
 * Returns the ids the new Library skills got, and the catalog ids that could not be added. Joins that
 * finish together save in turn, each adding to what the one before saved; a role deleted meanwhile
 * (`forgetRole`) is left alone.
 */
export async function joinCatalogSkills(roleId: string, skills: CatalogSkill[], deps: JoinDeps): Promise<{ added: string[]; failed: string[] }> {
  if (!skills.length) return { added: [], failed: [] };
  const generation = generations.get(roleId) ?? 0;
  const gone = () => (generations.get(roleId) ?? 0) !== generation;
  const ids = new Set(skills.map((skill) => skill.id));
  setPending(roleId, (rows) => [...rows.filter((row) => !ids.has(row.catalogId)), ...skills.map((skill) => ({ catalogId: skill.id, name: skill.name, state: "adding" as const }))]);
  let answers: Awaited<ReturnType<JoinDeps["addToLibrary"]>>;
  try {
    answers = await deps.addToLibrary(skills);
  } catch (error) {
    answers = skills.map((skill) => ({ catalogId: skill.id, error: (error as Error).message }));
  }
  if (gone()) return { added: [], failed: [] };
  const added = answers.filter((row) => row.skillId).map((row) => row.skillId!);
  const failed = skills.filter((skill) => !answers.some((row) => row.catalogId === skill.id && row.skillId)).map((skill) => skill.id);
  if (added.length) {
    try {
      const saved = await inTurn(roleId, async () => {
        if (gone()) return false;
        const current = deps.currentSkillIds();
        await deps.saveSkillIds([...current, ...added.filter((id) => !current.includes(id))]);
        return true;
      });
      if (!saved) return { added: [], failed: [] };
    } catch (error) {
      if (gone()) return { added: [], failed: [] };
      setPending(roleId, (rows) => rows.map((row) => (ids.has(row.catalogId) ? { ...row, state: "failed", error: (error as Error).message } : row)));
      return { added: [], failed: skills.map((skill) => skill.id) };
    }
  }
  if (gone()) return { added: [], failed: [] };
  setPending(roleId, (rows) =>
    rows
      .filter((row) => !ids.has(row.catalogId) || failed.includes(row.catalogId))
      .map((row) => (failed.includes(row.catalogId) && ids.has(row.catalogId) ? { ...row, state: "failed", error: answers.find((answer) => answer.catalogId === row.catalogId)?.error } : row)),
  );
  return { added, failed };
}
