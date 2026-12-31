import { z } from "zod";

/**
 * Which skills a Code thread's turns are pointed to beyond the ones its words name (docs/04 §2.3, docs/16 §9): a
 * thread's choice, or its run profile's for a new thread. Kept on each turn's job (`context.threadSkills`), so the
 * next turn and a reopened thread take the latest, as the Tools choice is.
 *
 *   off      skills the turn's Skills block never lists, nor ensemble_find_skill offers: Ensemble's own by name
 *            (`ensemble`, `diagrams`…), the owner's by id. A skill the thread names (@mention, linked on its task,
 *            its role's) or `add` lists is still listed.
 *   add      the owner's skills listed on every turn without an @mention, by id, after the ones the words name.
 *   suggest  false: no suggestions for the message's words; only the named, added and Ensemble's still on.
 */
export const THREAD_SKILLS_OFF_MAX = 60;
export const THREAD_SKILLS_ADD_MAX = 12;

const Key = z.string().trim().min(1).max(100);

export const ThreadSkills = z.object({
  off: z.array(Key).max(THREAD_SKILLS_OFF_MAX).optional(),
  add: z.array(Key).max(THREAD_SKILLS_ADD_MAX).optional(),
  suggest: z.boolean().optional(),
});
export type ThreadSkills = z.infer<typeof ThreadSkills>;

/** The choice without repeats or empty parts; null when it changes nothing (every skill as Ensemble picks them). */
export function keptThreadSkills(value: ThreadSkills | null | undefined): ThreadSkills | null {
  if (!value) return null;
  const off = [...new Set((value.off ?? []).map((key) => key.trim()).filter(Boolean))].slice(0, THREAD_SKILLS_OFF_MAX);
  const add = [...new Set((value.add ?? []).map((key) => key.trim()).filter(Boolean))].slice(0, THREAD_SKILLS_ADD_MAX);
  const out: ThreadSkills = { ...(off.length ? { off } : {}), ...(add.length ? { add } : {}), ...(value.suggest === false ? { suggest: false } : {}) };
  return Object.keys(out).length ? out : null;
}

/** A job's kept choice (`context.threadSkills`), read leniently: anything malformed is no choice. */
export function threadSkillsOf(jobContext: unknown): ThreadSkills | null {
  const value = jobContext && typeof jobContext === "object" ? (jobContext as { threadSkills?: unknown }).threadSkills : undefined;
  const parsed = ThreadSkills.safeParse(value);
  return parsed.success ? keptThreadSkills(parsed.data) : null;
}

/** Whether a skill is switched off by the choice: Ensemble's by its name, the owner's by its id. */
export function threadSkillOff(choice: ThreadSkills | null | undefined, skill: { source: "ensemble" | "owner" | "library"; id: string | null; name: string }): boolean {
  if (!choice?.off?.length) return false;
  return skill.source === "ensemble" ? choice.off.includes(skill.name) : Boolean(skill.id && choice.off.includes(skill.id));
}

/** How many changes the choice makes, for a chip's count: skills off, skills added, and suggestions off. */
export function threadSkillsCount(choice: ThreadSkills | null | undefined): number {
  return (choice?.off?.length ?? 0) + (choice?.add?.length ?? 0) + (choice?.suggest === false ? 1 : 0);
}
