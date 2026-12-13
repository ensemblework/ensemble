import { DIAGRAM_KINDS, kindOf, type DiagramKind, type DiagramModel, type Diagnostic } from "./model.js";

/** Words a `type` line may use for each kind. */
const KIND_WORDS: Record<string, DiagramKind> = {
  block: "block",
  blocks: "block",
  diagram: "block",
  flowchart: "flowchart",
  flow: "flowchart",
  architecture: "architecture",
  arch: "architecture",
  "current-state": "current-state",
  currentstate: "current-state",
  current: "current-state",
  "it-current-state": "current-state",
  landscape: "current-state",
  state: "state",
  states: "state",
  "state-machine": "state",
  statemachine: "state",
  sequence: "sequence",
  seq: "sequence",
  "sequence-diagram": "sequence",
  sequencediagram: "sequence",
  lifeline: "sequence",
  lifelines: "sequence",
  gantt: "gantt",
  "gantt-chart": "gantt",
  timeline: "gantt",
  roadmap: "gantt",
  schedule: "gantt",
  radar: "radar",
  "radar-chart": "radar",
  spider: "radar",
  "spider-chart": "radar",
  venn: "venn",
  "venn-diagram": "venn",
  sankey: "sankey",
  "sankey-diagram": "sankey",
  "sankey-beta": "sankey",
};

/** The kind a `type` word names, or null. */
export function resolveKind(word: string): DiagramKind | null {
  const key = word.trim().toLowerCase().replace(/[\s_]+/g, "-");
  if ((DIAGRAM_KINDS as readonly string[]).includes(key)) return key as DiagramKind;
  return KIND_WORDS[key] ?? null;
}

/** The kinds a person can name, for messages. */
export const KIND_LIST = "flowchart, architecture, current-state, state, sequence, gantt, radar, venn or sankey";

/**
 * How much one diagram of a kind should hold before it reads better split in two, adapted from
 * diagram-design (cathrynlavery/diagram-design, MIT). Past it, validation warns; nothing is refused.
 */
export const KIND_BUDGETS: Partial<Record<DiagramKind, { blocks: number; lines: number }>> = {
  flowchart: { blocks: 9, lines: 12 },
  architecture: { blocks: 9, lines: 12 },
  "current-state": { blocks: 9, lines: 12 },
  state: { blocks: 9, lines: 12 },
};

/** Sequence: lifelines and messages before it reads better as two diagrams. */
export const SEQUENCE_BUDGET = { lifelines: 5, messages: 12 } as const;

/** Gantt: tasks and milestones together. */
export const GANTT_BUDGET = { tasks: 12 } as const;

/** Radar: axes and series. Fewer than three axes is not a shape. */
export const RADAR_BUDGET = { axes: 5, series: 5, minAxes: 3 } as const;

/** Venn: two or three sets; four circles cannot show every overlap. */
export const VENN_BUDGET = { sets: 3 } as const;

/** Sankey: columns of nodes and flows between them. */
export const SANKEY_BUDGET = { stages: 3, flows: 12 } as const;

/** More focal blocks than this and nothing stands out. */
export const FOCAL_LIMIT = 2;

/** Budget and taste warnings for a graph kind. A plain block diagram gets none. */
export function graphBudget(model: DiagramModel, lineOf: (id: string) => number): Diagnostic[] {
  const kind = kindOf(model);
  const budget = KIND_BUDGETS[kind];
  const found: Diagnostic[] = [];
  if (!budget) return found;
  const blocks = Object.keys(model.nodes);
  const lines = Object.keys(model.edges);
  if (blocks.length > budget.blocks) {
    const id = blocks[budget.blocks]!;
    found.push({ line: lineOf(id), severity: "warning", target: id, message: `A ${kind} diagram reads best with up to ${budget.blocks} blocks; this one has ${blocks.length}. Split it in two, or leave a block out.` });
  }
  if (lines.length > budget.lines) {
    found.push({ line: lineOf(lines[budget.lines]!), severity: "warning", message: `A ${kind} diagram reads best with up to ${budget.lines} lines; this one has ${lines.length}. Split it, or keep only the lines that matter.` });
  }
  const focal = blocks.filter((id) => model.nodes[id]!.role === "focal");
  if (focal.length > FOCAL_LIMIT) {
    const id = focal[FOCAL_LIMIT]!;
    found.push({ line: lineOf(id), severity: "warning", target: id, message: `${focal.length} blocks are focal. Keep focal for the one or two that matter most, or nothing stands out.` });
  }
  return found;
}
