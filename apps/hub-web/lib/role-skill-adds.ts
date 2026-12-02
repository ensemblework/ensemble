/**
 * Catalog skills joining a role (SPEC §6.4, §6.5): the browser adds each to the Library first (the server
 * never fetches a skill), then the role gets the ids they got there. A skill already in the Library is
 * reused. While a skill is on its way the role's editor shows it with a spinner, and one that could not be
 * added stays as a chip to retry; that state lives here, by role, so it outlasts the editor.
 */
import { useSyncExternalStore } from "react";
import type { CatalogSkill } from "@ensemble/skill-library";
import type { SkillSource } from "@ensemble/shared-types";

export type PendingSkill = { catalogId: string; name: string; state: "adding" | "failed"; error?: string };

const pending = new Map<string, PendingSkill[]>();
const listeners = new Set<() => void>();
const EMPTY: PendingSkill[] = [];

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

/** For tests: nothing pending anywhere. */
export function clearPending() {
  pending.clear();
  emit();
}

/** A Library skill as far as matching it to the catalog goes. */
export type LibraryRef = { id: string; provenance: string; source?: SkillSource | null };

/** The Library skill a catalog skill already is: added from the catalog, or from the same folder of the same repository. */
export function libraryIdFor(skill: Pick<CatalogSkill, "id" | "source">, library: readonly LibraryRef[]): string | null {
  const folder = (path: string) => path.replace(/^\.?\/?/, "").replace(/\/?SKILL\.md$/i, "").replace(/\/$/, "");
  for (const row of library) {
    if (row.provenance !== "library" || row.source?.kind !== "github") continue;
    if (row.source.catalogId === skill.id) return row.id;
    if (row.source.repo.toLowerCase() === skill.source.repo.toLowerCase() && folder(row.source.path) === folder(skill.source.path)) return row.id;
  }
  return null;
}

export type JoinDeps = {
  /** Adds catalog skills to the Library; each answer is the new skill's id or why it failed. */
  addToLibrary: (skills: CatalogSkill[]) => Promise<Array<{ catalogId: string; skillId?: string; error?: string }>>;
  /** The role's skill ids as they are now (the person may have changed them meanwhile). */
  currentSkillIds: () => string[];
  /** Saves the role's skill ids. */
  saveSkillIds: (ids: string[]) => Promise<unknown>;
};

/**
 * Adds catalog skills to the Library and then to the role, showing each as pending until it is saved.
 * Returns the ids the new Library skills got, and the catalog ids that could not be added.
 */
export async function joinCatalogSkills(roleId: string, skills: CatalogSkill[], deps: JoinDeps): Promise<{ added: string[]; failed: string[] }> {
  if (!skills.length) return { added: [], failed: [] };
  const ids = new Set(skills.map((skill) => skill.id));
  setPending(roleId, (rows) => [...rows.filter((row) => !ids.has(row.catalogId)), ...skills.map((skill) => ({ catalogId: skill.id, name: skill.name, state: "adding" as const }))]);
  let answers: Awaited<ReturnType<JoinDeps["addToLibrary"]>>;
  try {
    answers = await deps.addToLibrary(skills);
  } catch (error) {
    answers = skills.map((skill) => ({ catalogId: skill.id, error: (error as Error).message }));
  }
  const added = answers.filter((row) => row.skillId).map((row) => row.skillId!);
  const failed = skills.filter((skill) => !answers.some((row) => row.catalogId === skill.id && row.skillId)).map((skill) => skill.id);
  if (added.length) {
    const current = deps.currentSkillIds();
    try {
      await deps.saveSkillIds([...current, ...added.filter((id) => !current.includes(id))]);
    } catch (error) {
      setPending(roleId, (rows) => rows.map((row) => (ids.has(row.catalogId) ? { ...row, state: "failed", error: (error as Error).message } : row)));
      return { added: [], failed: skills.map((skill) => skill.id) };
    }
  }
  setPending(roleId, (rows) =>
    rows
      .filter((row) => !ids.has(row.catalogId) || failed.includes(row.catalogId))
      .map((row) => (failed.includes(row.catalogId) && ids.has(row.catalogId) ? { ...row, state: "failed", error: answers.find((answer) => answer.catalogId === row.catalogId)?.error } : row)),
  );
  return { added, failed };
}
