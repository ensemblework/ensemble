import type { PrismaClient } from "@prisma/client";
import { parseDiagram, type DiagramModel } from "@ensemble/block-diagrams";
import type { DiagramHabit, DiagramHabits } from "@ensemble/drawing";

/**
 * How the person draws diagrams, learned from diagrams they made themselves (`block_diagrams.made_by = "person"`) and
 * the notes they wrote on blocks in their own hand (docs/stylus-drawing-build.md D6). Arithmetic only, no model. A
 * habit the person set on Settings › Handwriting (`diagram.set`) is never replaced, and colours are not learned
 * (docs/22 keeps a diagram's colours off unless asked). Nothing here leaves Ensemble: no picture, no model.
 */
export const DIAGRAM_LEARNING = {
  /** Diagrams the person made before their layout and edges are learned. */
  minDiagrams: 2,
  /** Share of those diagrams the most common direction or curve must have. */
  agreement: 0.6,
  /** Blocks the person drew before the shapes they use are learned; the shapes covering 80% of them, at most 6. */
  minNodes: 8,
  shapesMax: 6,
  /** Blocks with notes in the person's hand, across at least two diagrams, before labels count as handwritten. */
  minNotes: 3,
  /** Diagrams one pass reads, the most recently changed first. */
  diagramsMax: 50,
} as const;

export type DiagramEvidence = {
  /** Diagrams the person made themselves. */
  diagrams: readonly DiagramModel[];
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
  if (diagrams.length >= DIAGRAM_LEARNING.minDiagrams) {
    const direction = common(diagrams.map((model) => model.meta.direction));
    if (direction && direction.share >= DIAGRAM_LEARNING.agreement) take("direction", direction.value);
    const curve = common(diagrams.map((model) => model.meta.curve));
    if (curve && curve.share >= DIAGRAM_LEARNING.agreement) take("edge", curve.value);
    // Labels: handwritten when the person writes notes on blocks in their own hand, in more than one diagram.
    const noted = new Set(evidence.notes.map((note) => `${note.diagram}\u0000${note.node}`));
    const inDiagrams = new Set(evidence.notes.map((note) => note.diagram));
    take("labels", noted.size >= DIAGRAM_LEARNING.minNotes && inDiagrams.size >= 2 ? "handwritten" : "typed");
  }

  const shapes = diagrams.flatMap((model) => Object.values(model.nodes).map((node) => node.shape as string));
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
 * What a pass learns from: the diagrams the person made themselves in their own spaces (`made_by` "person"; one an
 * agent also wrote, or made before authorship was recorded, is left out), the most recently changed first, and the
 * blocks of any diagram there with notes in the person's own hand (ink they wrote anchored to a block, not ink an
 * agent wrote in their hand).
 */
export async function diagramEvidence(db: PrismaClient, account: string): Promise<DiagramEvidence & { ids: string[] }> {
  const rows = await db.blockDiagram.findMany({
    where: { madeBy: "person", deletedAt: null, user: { OR: [{ id: account }, { ownerId: account }] } },
    orderBy: { updatedAt: "desc" },
    take: DIAGRAM_LEARNING.diagramsMax,
    select: { id: true, source: true },
  });
  const notes = await db.$queryRaw<Array<{ diagram: string; node: string }>>`
    SELECT DISTINCT d.target_id AS diagram, e.data->'customData'->'ensemble'->'anchor'->>'id' AS node
    FROM drawing_documents d
    JOIN users u ON u.id = d.user_id AND (u.id = ${account} OR u.owner_id = ${account})
    JOIN block_diagrams b ON b.id = d.target_id AND b.deleted_at IS NULL
    JOIN drawing_pages p ON p.document_id = d.id
    JOIN drawing_elements e ON e.page_id = p.id
    WHERE d.target_kind = 'diagram' AND e.created_by = ${account} AND NOT e.is_deleted AND e.data->>'type' = 'freedraw'
      AND e.data->'customData'->'ensemble'->'anchor'->>'kind' = 'node'
      AND e.data->'customData'->'ensemble'->>'by' IS DISTINCT FROM 'agent'
    LIMIT 1000`;
  return { ids: rows.map((row) => row.id), diagrams: rows.map((row) => parseDiagram(row.source).model), notes };
}
