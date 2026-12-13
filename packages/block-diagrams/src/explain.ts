import { explainChart } from "./charts.js";
import type { DiagramModel } from "./model.js";

const SHAPE_WORD: Record<string, string> = {
  rectangle: "a step",
  rounded: "a screen",
  diamond: "a decision",
  circle: "a start or end",
  ellipse: "an item",
  cylinder: "a store",
  server: "a service",
  triangle: "a marker",
  parallelogram: "an input or output",
  document: "a document",
  cloud: "an outside service",
  actor: "a person",
  hexagon: "a step",
  note: "a note",
  trapezoid: "a step",
  start: "where it starts",
  end: "where it ends",
};

function sentence(direction: string): string {
  if (direction === "right") return "It reads from left to right.";
  if (direction === "left") return "It reads from right to left.";
  if (direction === "up") return "It reads from bottom to top.";
  return "It reads from top to bottom.";
}

const KIND_SENTENCE: Record<string, string> = {
  flowchart: "It is a flowchart.",
  architecture: "It is an architecture diagram.",
  "current-state": "It shows how things work today, zone by zone from left to right.",
  state: "It is a state machine.",
};

const CHART_SENTENCE: Record<string, string> = {
  sequence: "It is a sequence diagram.",
  gantt: "It is a Gantt chart.",
  radar: "It is a radar chart.",
  venn: "It is a Venn diagram.",
  sankey: "It is a Sankey diagram.",
};

/** Plain language for someone who does not write software. */
export function explainDiagram(model: DiagramModel): string {
  const title = model.meta.title.trim() || "This diagram";
  if (model.chart) return [`${title}. ${CHART_SENTENCE[model.chart.kind]}`, ...explainChart(model)].join(" ");
  const kind = model.meta.type ? KIND_SENTENCE[model.meta.type] : undefined;
  const lines = [`${title}. ${kind && model.meta.type === "current-state" ? kind : [kind, sentence(model.meta.direction)].filter(Boolean).join(" ")}`];
  const focal = Object.values(model.nodes).filter((node) => node.role === "focal").map((node) => node.label);
  if (focal.length) lines.push(`The focus is ${focal.join(" and ")}.`);
  const groups = Object.entries(model.groups);
  if (groups.length) {
    for (const [id, group] of groups) {
      const members = Object.values(model.nodes)
        .filter((node) => node.group === id)
        .map((node) => node.label);
      lines.push(members.length ? `${group.label} contains ${members.join(", ")}.` : `${group.label} is empty.`);
    }
  }
  const loose = Object.values(model.nodes).filter((node) => !node.group);
  if (loose.length) {
    lines.push(
      loose.map((node) => `${node.label} is ${SHAPE_WORD[node.shape] ?? "a block"}`).join(". ") + ".",
    );
  }
  const arrows = Object.values(model.edges);
  if (arrows.length) {
    lines.push(
      arrows
        .map((edge) => {
          const from = model.nodes[edge.from.node]?.label ?? edge.from.node;
          const to = model.nodes[edge.to.node]?.label ?? edge.to.node;
          if (edge.from.node === edge.to.node) return edge.label ? `${from} stays at ${from} (${edge.label}).` : `${from} can stay at ${from}.`;
          return edge.label ? `${from} goes to ${to} (${edge.label}).` : `${from} goes to ${to}.`;
        })
        .join(" "),
    );
  } else if (!Object.keys(model.nodes).length) {
    lines.push("It has no blocks yet.");
  }
  const outside = Object.values(model.nodes).filter((node) => node.role === "external").map((node) => node.label);
  if (outside.length) lines.push(`${outside.join(", ")} ${outside.length === 1 ? "is" : "are"} outside the system.`);
  for (const node of Object.values(model.nodes)) {
    if (node.flag) lines.push(`Pain point at ${node.label}: ${node.flag}.`);
  }
  if (model.meta.footer?.trim()) lines.push(`${model.meta.footer.trim().replace(/[.!?]$/, "")}.`);
  return lines.join(" ");
}
