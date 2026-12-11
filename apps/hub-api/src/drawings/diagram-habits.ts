import type { PrismaClient } from "@prisma/client";
import { DIAGRAM_TEMPLATES, STARTER_SOURCE, parseSource, printDiagram, type DiagramModel } from "@ensemble/block-diagrams";
import type { DiagramHabit, DiagramHabits } from "@ensemble/drawing";
import { contentKey, startedFromOf, startingText } from "../diagrams/started-from.js";

/**
 * How the person draws diagrams, learned from diagrams they made themselves (`made_by` "person" with their own
 * account), counting only what they changed from the text the diagram started from (`started_from`: a blank diagram's
 * starter, a template, Mermaid), and the notes they wrote on blocks in their own hand (docs/stylus-drawing-build.md
 * D6). Arithmetic only, no model. A habit the person set on Settings › Handwriting (`diagram.set`) is never replaced,
 * and colours are not learned (docs/22 keeps a diagram's colours off unless asked). Nothing here leaves Ensemble: no
 * picture, no model.
 */
export const DIAGRAM_LEARNING = {
  /** Diagrams the person made before their layout and edges are learned. */
  minDiagrams: 2,
  /** Share of those diagrams the most common direction or curve must have. */
  agreement: 0.6,
  /**
   * Blocks the person drew before the shapes they use are learned (the shapes covering 80% of them, at most 6), and
   * labels they typed before their labels count as typed.
   */
  minNodes: 8,
  shapesMax: 6,
  /** Blocks with notes in the person's hand, across at least two diagrams, before labels count as handwritten. */
  minNotes: 3,
  /** Diagrams one pass reads, the most recently changed first. */
  diagramsMax: 50,
} as const;

/**
 * What one diagram's text chose beyond where it started: its direction and edge curve where they differ from the
 * starting text's (or, with none known, from the parser's down and straight), the shapes its blocks name that the
 * starting text did not give them, and how many block labels the person typed. The starting text is the one frozen
 * for the diagram (`started_with`), or today's starter or template for one made before that. Shapes are not counted
 * for text printed whole (every block names its shape there, chosen or not), nor anything a Mermaid import brought
 * when its text was not frozen.
 */
export type DiagramFacts = { direction?: DiagramModel["meta"]["direction"]; curve?: DiagramModel["meta"]["curve"]; shapes: string[]; labels: number };

const DEFAULT_META = parseSource("").model.meta;
/** Blocks the starter and the templates give, for a diagram whose start is not known (made before it was recorded, or its own text). */
const GIVEN_BLOCKS = new Map<string, Array<{ shape: string; label: string }>>();
for (const text of [STARTER_SOURCE, ...DIAGRAM_TEMPLATES.map((template) => template.source)]) {
  for (const [id, node] of Object.entries(parseSource(text).model.nodes)) GIVEN_BLOCKS.set(id, [...(GIVEN_BLOCKS.get(id) ?? []), { shape: node.shape, label: node.label }]);
}

export function factsOf(source: string, startedFrom: string | null = null, startedWith: string | null = null, startedBefore: string | null = null): DiagramFacts {
  const parsed = parseSource(source);
  const { model } = parsed;
  const start = startingText(startedFrom, startedWith);
  // A Mermaid import whose text was not frozen (made before `started_with`): what it brought cannot be told apart.
  const unknownImport = startedFrom === "mermaid" && start == null;
  // Every start the diagram had (an import's, and the one it replaced): a choice any of them gave is not the person's.
  const starts = [start, startedBefore].flatMap((text) => (text == null ? [] : [parseSource(text).model]));
  const from = starts[0] ?? null;
  const given = (id: string): Array<{ shape: string; label: string }> => {
    if (from) return starts.flatMap((one) => (one.nodes[id] ? [{ shape: one.nodes[id]!.shape, label: one.nodes[id]!.label }] : []));
    return startedFrom ? [] : (GIVEN_BLOCKS.get(id) ?? []);
  };
  const metas = starts.length ? starts.map((one) => one.meta) : [DEFAULT_META];
  const printed = unknownImport || source.trim() === printDiagram(model).trim();
  const shapes = printed
    ? []
    : [...parsed.shaped].flatMap((id) => {
        const node = model.nodes[id];
        // Known start: its block keeps the shape it gave, relabelled or not. Unknown: only a block exactly as given.
        return node && !given(id).some((block) => block.shape === node.shape && (from != null || block.label === node.label)) ? [node.shape as string] : [];
      });
  const labels =
    unknownImport ? 0 : Object.entries(model.nodes).filter(([id, node]) => node.label.trim() && !given(id).some((block) => block.label === node.label)).length;
  return {
    ...(metas.every((meta) => meta.direction !== model.meta.direction) ? { direction: model.meta.direction } : {}),
    ...(metas.every((meta) => meta.curve !== model.meta.curve) ? { curve: model.meta.curve } : {}),
    shapes,
    labels,
  };
}

export type DiagramEvidence = {
  /** What the diagrams the person made themselves chose. */
  diagrams: readonly DiagramFacts[];
  /** Blocks with notes in the person's own hand, by diagram. */
  notes: ReadonlyArray<{ diagram: string; node: string }>;
};

function common<T>(values: readonly T[]): { value: T; share: number } | null {
  if (!values.length) return null;
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const [value, count] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]!;
  return { value, share: count / values.length };
}

/**
 * The habits with what the evidence shows (`learned` lists every habit learning holds), and which habits it changed.
 * A habit in `set` is the person's and stays as they set it.
 */
export function learnDiagramHabits(habits: DiagramHabits, evidence: DiagramEvidence): { habits: DiagramHabits; changed: DiagramHabit[] } {
  const set = new Set(habits.set ?? []);
  const next: DiagramHabits = { ...habits };
  const learned = new Set((habits.learned ?? []).filter((habit) => !set.has(habit)));
  const changed: DiagramHabit[] = [];
  const take = <K extends "direction" | "edge" | "labels" | "shapes">(habit: K, value: DiagramHabits[K]) => {
    if (set.has(habit)) return;
    if (JSON.stringify(next[habit]) !== JSON.stringify(value) || !learned.has(habit)) changed.push(habit);
    next[habit] = value;
    learned.add(habit);
  };

  const { diagrams } = evidence;
  // Direction and curve from the diagrams whose text states them, when enough do and most agree.
  const directions = diagrams.flatMap((facts) => (facts.direction ? [facts.direction] : []));
  const direction = directions.length >= DIAGRAM_LEARNING.minDiagrams ? common(directions) : null;
  if (direction && direction.share >= DIAGRAM_LEARNING.agreement) take("direction", direction.value);
  const curves = diagrams.flatMap((facts) => (facts.curve ? [facts.curve] : []));
  const curve = curves.length >= DIAGRAM_LEARNING.minDiagrams ? common(curves) : null;
  if (curve && curve.share >= DIAGRAM_LEARNING.agreement) take("edge", curve.value);
  if (diagrams.length >= DIAGRAM_LEARNING.minDiagrams) {
    // Labels: handwritten when the person writes notes on blocks in their own hand, in more than one diagram; typed
    // when, without that, they typed enough labels themselves (a starter's or template's own labels are not theirs).
    const noted = new Set(evidence.notes.map((note) => `${note.diagram}\u0000${note.node}`));
    const inDiagrams = new Set(evidence.notes.map((note) => note.diagram));
    const typed = diagrams.reduce((sum, facts) => sum + facts.labels, 0);
    if (noted.size >= DIAGRAM_LEARNING.minNotes && inDiagrams.size >= 2) take("labels", "handwritten");
    else if (typed >= DIAGRAM_LEARNING.minNodes) take("labels", "typed");
  }

  // Only the shapes blocks name: a block the text leaves plain is a rectangle by default, not by choice.
  const shapes = diagrams.flatMap((facts) => facts.shapes);
  if (shapes.length >= DIAGRAM_LEARNING.minNodes) {
    const counts = new Map<string, number>();
    for (const shape of shapes) counts.set(shape, (counts.get(shape) ?? 0) + 1);
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const kept: string[] = [];
    let covered = 0;
    for (const [shape, count] of ranked) {
      if (kept.length >= DIAGRAM_LEARNING.shapesMax || covered >= 0.8 * shapes.length) break;
      kept.push(shape);
      covered += count;
    }
    take("shapes", kept);
  }
  delete next.learned;
  return { habits: learned.size ? { ...next, learned: [...learned] } : next, changed };
}

/**
 * What a pass learns from: the diagrams this account made itself in its own spaces (`made_by` "person" and
 * `made_by_account` the account; one another member, an agent or both wrote, or made before authorship was recorded,
 * is left out), the most recently changed first; one still as it started (an untouched blank diagram or template) is
 * left out, and the same content (a copy, renamed or moved about) counts once. And the blocks of those diagrams with
 * notes in the person's own hand (ink they wrote anchored to a block, not ink an agent wrote, `by: "agent"`).
 */
export async function diagramEvidence(db: PrismaClient, account: string): Promise<DiagramEvidence & { ids: string[] }> {
  const found = await db.blockDiagram.findMany({
    where: { madeBy: "person", madeByAccount: account, deletedAt: null, user: { OR: [{ id: account }, { ownerId: account }] } },
    orderBy: { updatedAt: "desc" },
    take: DIAGRAM_LEARNING.diagramsMax,
    select: { id: true, source: true, startedFrom: true, startedWith: true, startedBefore: true, copiedFrom: true },
  });
  // A copy starts from its original's text, so only what changed in it counts while the original is read too. When
  // the original is not (deleted, someone else's, or past the 50), the copy is read against the original's own start.
  const read = new Set(found.map((row) => row.id));
  const away = [...new Set(found.flatMap((row) => (row.copiedFrom && !read.has(row.copiedFrom) ? [row.copiedFrom] : [])))];
  const originals = new Map(
    (away.length ? await db.blockDiagram.findMany({ where: { id: { in: away } }, select: { id: true, startedFrom: true, startedWith: true, startedBefore: true } }) : []).map((row) => [row.id, row]),
  );
  // A copy is one diagram's evidence, not several: content without its title line and layout.
  const seen = new Set<string>();
  const rows = found.flatMap((diagram) => {
    const original = diagram.copiedFrom ? originals.get(diagram.copiedFrom) : undefined;
    const row = original ? { ...diagram, startedFrom: original.startedFrom, startedWith: original.startedWith, startedBefore: original.startedBefore } : diagram;
    // Made before `started_from` was recorded: still exactly a starter or template is as good as knowing. Its start is
    // the frozen `started_with` where there is one, else today's starter or template of that name.
    const startedFrom = row.startedFrom ?? startedFromOf(row.source);
    const key = contentKey(row.source);
    const starts = [startingText(startedFrom, row.startedWith), row.startedBefore].flatMap((text) => (text == null ? [] : [contentKey(text)]));
    if (seen.has(key) || starts.includes(key)) return [];
    seen.add(key);
    return [{ ...row, startedFrom }];
  });
  const ids = rows.map((row) => row.id);
  const notes = await db.$queryRaw<Array<{ diagram: string; node: string }>>`
    SELECT DISTINCT d.target_id AS diagram, e.data->'customData'->'ensemble'->'anchor'->>'id' AS node
    FROM drawing_documents d
    JOIN users u ON u.id = d.user_id AND (u.id = ${account} OR u.owner_id = ${account})
    JOIN block_diagrams b ON b.id = d.target_id AND b.deleted_at IS NULL
    JOIN drawing_pages p ON p.document_id = d.id
    JOIN drawing_elements e ON e.page_id = p.id
    WHERE d.target_kind = 'diagram' AND d.target_id = ANY(${ids}::text[]) AND e.created_by = ${account} AND NOT e.is_deleted AND e.data->>'type' = 'freedraw'
      AND e.data->'customData'->'ensemble'->'anchor'->>'kind' = 'node'
      AND e.data->'customData'->'ensemble'->>'by' IS DISTINCT FROM 'agent'
    LIMIT 1000`;
  return { ids, diagrams: rows.map((row) => factsOf(row.source, row.startedFrom, row.startedWith, row.startedBefore)), notes };
}
