import { DIAGRAM_TEMPLATES, STARTER_SOURCE, looksLikeMermaid, parseDiagram, printDiagram } from "@ensemble/block-diagrams";

/**
 * What a block diagram started from (`block_diagrams.started_from`), so learning how the person draws counts only
 * what they changed from it (drawings/diagram-habits.ts): "starter" (a blank diagram's starting text),
 * "template:<id>" (one of `DIAGRAM_TEMPLATES`, recognised by its text whatever the client sent) or "mermaid"
 * (imported Mermaid text). Null for text the maker wrote from scratch.
 */
export type StartedFrom = "starter" | "mermaid" | `template:${string}`;

/** A diagram's content as one canonical text: no title, no saved layout, its own formatting gone. */
export function contentKey(source: string): string {
  const model = parseDiagram(source).model;
  return printDiagram({ ...model, meta: { ...model.meta, title: "" }, layout: {} });
}

const TEMPLATE_KEYS = new Map(DIAGRAM_TEMPLATES.map((template) => [contentKey(template.source), template.id]));

/** What a new diagram with `source` (none: the starter) started from. */
export function startedFromOf(source: string | undefined | null): StartedFrom | null {
  if (!source || !source.trim()) return "starter";
  if (looksLikeMermaid(source)) return "mermaid";
  const template = TEMPLATE_KEYS.get(contentKey(source));
  return template ? `template:${template}` : contentKey(source) === contentKey(STARTER_SOURCE) ? "starter" : null;
}

/** The text a diagram started from, to compare with; null when it started from its maker's own text, or Mermaid. */
export function startingText(startedFrom: string | null | undefined): string | null {
  if (startedFrom === "starter") return STARTER_SOURCE;
  if (startedFrom?.startsWith("template:")) return DIAGRAM_TEMPLATES.find((template) => `template:${template.id}` === startedFrom)?.source ?? null;
  return null;
}
