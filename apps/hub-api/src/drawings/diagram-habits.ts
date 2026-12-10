import type { DiagramModel } from "@ensemble/block-diagrams";
import type { DiagramHabit, DiagramHabits } from "@ensemble/drawing";

/**
 * How the person draws diagrams, learned from diagrams they made themselves (`block_diagrams.made_by = "person"`) and
 * the notes they wrote on blocks in their own hand (docs/stylus-drawing-build.md D6). Arithmetic only, no model. A
 * habit the person set on Settings › Handwriting (`diagram.set`) is never replaced, and colours are not learned
 * (docs/22 keeps a diagram's colours off unless asked).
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

/** The habits with what the evidence shows, and which habits it changed. */
export function learnDiagramHabits(habits: DiagramHabits, evidence: DiagramEvidence): { habits: DiagramHabits; learned: DiagramHabit[] } {
  const set = new Set(habits.set ?? []);
  const next: DiagramHabits = { ...habits };
  const learned: DiagramHabit[] = [];
  const take = <K extends "direction" | "edge" | "labels" | "shapes">(habit: K, value: DiagramHabits[K]) => {
    if (set.has(habit) || JSON.stringify(next[habit]) === JSON.stringify(value)) return;
    next[habit] = value;
    learned.push(habit);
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
  return { habits: next, learned };
}
