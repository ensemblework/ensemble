import { SKILLS } from "@ensemble/prompts";

/** The block-diagram skill (skills/block-diagrams at the repository root), from the compiled module: the assistant and the shipped file stay one text. */
export function diagramSkillText(): string {
  return SKILLS["block-diagrams"].body;
}

/** Full skill only when this turn is about a diagram. Other turns keep the short rule in the standing prompt. */
export function diagramGuidance(message: string, path?: string): string {
  const onDiagram = Boolean(path && /\/diagrams(?:\/|$)/.test(path));
  const asked = /\bdiagrams?\b|flowchart|architecture sketch|block diagram/i.test(message);
  if (!onDiagram && !asked) return "";
  return diagramSkillText();
}
