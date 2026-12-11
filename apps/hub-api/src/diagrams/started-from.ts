import { DIAGRAM_TEMPLATES, STARTER_SOURCE, looksLikeMermaid, parseDiagram, printDiagram, printEdge, type DiagramModel } from "@ensemble/block-diagrams";

/**
 * What a block diagram started from, so learning how the person draws counts only what they changed from it
 * (drawings/diagram-habits.ts). `block_diagrams.started_from` names it: "starter" (a blank diagram's starting text),
 * "template:<id>" (one of `DIAGRAM_TEMPLATES`, recognised by its content whatever the client sent) or "mermaid"
 * (imported Mermaid text); null for text the maker wrote themselves. `started_with` freezes the text itself when the
 * diagram is made, copied (the original's text then) or imported, so a later change to the starter or a template
 * never changes what a diagram started from.
 */
export type StartedFrom = "starter" | "mermaid" | `template:${string}`;

const byId = <T>(entries: Record<string, T>) => Object.fromEntries(Object.entries(entries).sort(([a], [b]) => a.localeCompare(b)));

/**
 * A diagram's content as one canonical text: no title, no saved layout, its own formatting gone, and blocks, text
 * boxes, groups and lines in a fixed order, so reordered lines are the same content.
 */
export function contentKey(source: string): string {
  const model = parseDiagram(source).model;
  // Lines are numbered by where they appear: renumbered in the order of what they say.
  const edges = Object.values(model.edges)
    .map((edge) => ({ edge, line: printEdge(edge, model.meta) }))
    .sort((a, b) => a.line.localeCompare(b.line))
    .map(({ edge }, index) => [`e${index + 1}`, edge] as const);
  const canonical: DiagramModel = { ...model, meta: { ...model.meta, title: "" }, layout: {}, nodes: byId(model.nodes), texts: byId(model.texts), groups: byId(model.groups), edges: Object.fromEntries(edges) };
  return printDiagram(canonical);
}

const TEMPLATE_KEYS = new Map(DIAGRAM_TEMPLATES.map((template) => [contentKey(template.source), template.id]));

/** What a new diagram with `source` (none: the starter) started from. */
export function startedFromOf(source: string | undefined | null): StartedFrom | null {
  if (!source || !source.trim()) return "starter";
  if (looksLikeMermaid(source)) return "mermaid";
  const template = TEMPLATE_KEYS.get(contentKey(source));
  return template ? `template:${template}` : contentKey(source) === contentKey(STARTER_SOURCE) ? "starter" : null;
}

/**
 * What a new diagram records about its start: what it started from, and the text it starts with (`stored`, the text
 * as saved) when that was given to the person rather than written by them.
 */
export function startOf(sent: string | undefined | null, stored: string): { startedFrom: StartedFrom | null; startedWith: string | null } {
  const startedFrom = startedFromOf(sent);
  return { startedFrom, startedWith: startedFrom ? stored : null };
}

/**
 * The text a diagram started from, to compare with: the frozen text, or for one made before it was frozen, today's
 * starter or template of that name. Null when it started from its maker's own text (or a Mermaid import not frozen).
 */
export function startingText(startedFrom: string | null | undefined, startedWith: string | null = null): string | null {
  if (startedWith != null) return startedWith;
  if (startedFrom === "starter") return STARTER_SOURCE;
  if (startedFrom?.startsWith("template:")) return DIAGRAM_TEMPLATES.find((template) => `template:${template.id}` === startedFrom)?.source ?? null;
  return null;
}
