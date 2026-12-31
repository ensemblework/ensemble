/**
 * The Skills picker's choices for one Code thread or run profile (@ensemble/shared-types thread-skills.ts): Ensemble's
 * skills switched off by name, the owner's switched off or added by id, and whether suggestions are on. Every change
 * goes through `keptThreadSkills`, so a choice back at the defaults is `null` and the turn sends nothing.
 */
import { keptThreadSkills, threadSkillsCount, type ThreadSkills } from "@ensemble/shared-types";

/** Whether a skill is on: not in the off list (Ensemble's by name, the owner's by id). */
export function skillIsOn(choice: ThreadSkills | null, key: string): boolean {
  return !choice?.off?.includes(key);
}

/** Whether one of the owner's skills is added to every turn. */
export function skillIsAdded(choice: ThreadSkills | null, id: string): boolean {
  return Boolean(choice?.add?.includes(id));
}

/** Switches a skill on or off; switching one of the owner's off also takes it off the added list. */
export function setSkillOn(choice: ThreadSkills | null, key: string, on: boolean): ThreadSkills | null {
  const off = (choice?.off ?? []).filter((entry) => entry !== key);
  const add = on ? choice?.add : (choice?.add ?? []).filter((entry) => entry !== key);
  return keptThreadSkills({ ...choice, off: on ? off : [...off, key], add });
}

/** Adds one of the owner's skills to every turn, or takes it off the list; adding switches it back on. */
export function setSkillAdded(choice: ThreadSkills | null, id: string, added: boolean): ThreadSkills | null {
  const add = (choice?.add ?? []).filter((entry) => entry !== id);
  const off = added ? (choice?.off ?? []).filter((entry) => entry !== id) : choice?.off;
  return keptThreadSkills({ ...choice, add: added ? [...add, id] : add, off });
}

export function setSuggest(choice: ThreadSkills | null, on: boolean): ThreadSkills | null {
  return keptThreadSkills({ ...choice, suggest: on ? undefined : false });
}

/** The chip's words: what the choice changes, in short. */
export function skillsLabel(choice: ThreadSkills | null): string {
  if (!threadSkillsCount(choice)) return "As Ensemble picks them";
  const parts: string[] = [];
  if (choice?.add?.length) parts.push(`${choice.add.length} added`);
  if (choice?.off?.length) parts.push(`${choice.off.length} off`);
  if (choice?.suggest === false) parts.push("no suggestions");
  return parts.join(", ");
}

