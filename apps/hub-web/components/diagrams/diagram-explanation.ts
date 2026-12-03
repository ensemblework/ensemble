import type { DiagramEdge, DiagramModel } from "@ensemble/block-diagrams";

const LAYOUT = {
  down: "Top to bottom",
  up: "Bottom to top",
  left: "Right to left",
  right: "Left to right",
};

function preview(labels: string[]): string {
  const shown = labels.slice(0, 3).map((label) => `“${label.length > 64 ? `${label.slice(0, 64)}…` : label}”`).join(", ");
  return labels.length > 3 ? `${shown} and ${labels.length - 3} more` : shown;
}

/** Graph facts only: shapes and layout direction do not establish a block's purpose or flow. */
export function diagramOverview(model: DiagramModel) {
  const nodes = Object.keys(model.nodes);
  const edges = Object.values(model.edges);
  const groups = Object.entries(model.groups);
  const adjacent = new Map(nodes.map((id) => [id, new Set<string>()]));
  const incoming = new Set<string>();
  const outgoing = new Set<string>();
  const arrowCounts = { oneWay: 0, twoWay: 0, none: 0 };
  let directed = edges.length > 0;

  for (const edge of edges) {
    const start = edge.arrow.start === "arrow";
    const end = edge.arrow.end === "arrow";
    if (start && end) arrowCounts.twoWay += 1;
    else if (start || end) arrowCounts.oneWay += 1;
    else arrowCounts.none += 1;
    if (!adjacent.has(edge.from.node) || !adjacent.has(edge.to.node)) {
      directed = false;
      continue;
    }
    adjacent.get(edge.from.node)!.add(edge.to.node);
    adjacent.get(edge.to.node)!.add(edge.from.node);
    if (start === end) directed = false;
    if (end) { outgoing.add(edge.from.node); incoming.add(edge.to.node); }
    if (start) { outgoing.add(edge.to.node); incoming.add(edge.from.node); }
  }

  const connected = nodes.filter((id) => adjacent.get(id)!.size > 0);
  const visited = new Set<string>();
  let sections = 0;
  for (const id of connected) {
    if (visited.has(id)) continue;
    sections += 1;
    const pending = [id];
    visited.add(id);
    while (pending.length) {
      for (const next of adjacent.get(pending.pop()!)!) {
        if (!visited.has(next)) { visited.add(next); pending.push(next); }
      }
    }
  }

  const facts = [{ label: "Layout", value: LAYOUT[model.meta.direction] }];
  if (groups.length) facts.push({ label: "Groups", value: preview(groups.map(([id, group]) => group.label || id)) });
  if (directed) {
    const starts = connected.filter((id) => !incoming.has(id));
    const ends = connected.filter((id) => !outgoing.has(id));
    if (starts.length) facts.push({ label: "No incoming arrows", value: preview(starts.map((id) => model.nodes[id]!.label || id)) });
    if (ends.length) facts.push({ label: "No outgoing arrows", value: preview(ends.map((id) => model.nodes[id]!.label || id)) });
    if (!starts.length && !ends.length) facts.push({ label: "Arrows", value: "Every connected block has incoming and outgoing arrows." });
  } else if (edges.length) {
    const kinds = [];
    if (arrowCounts.oneWay) kinds.push(`${arrowCounts.oneWay} one-way`);
    if (arrowCounts.twoWay) kinds.push(`${arrowCounts.twoWay} two-way`);
    if (arrowCounts.none) kinds.push(`${arrowCounts.none} without arrows`);
    facts.push({ label: "Connections", value: kinds.join(", ") });
  }

  const isolated = nodes.length - connected.length;
  const structure = [];
  if (!nodes.length) structure.push("No blocks yet.");
  else if (!edges.length) structure.push("No connections yet.");
  else {
    if (sections > 1) structure.push(`${sections} separate connected sections.`);
    if (isolated) structure.push(`${isolated} ${isolated === 1 ? "block has" : "blocks have"} no connections.`);
  }
  return { facts, structure: structure.join(" ") };
}

/** Keep arrowheads independent of the order of endpoints in the source. */
export function diagramConnection(edge: DiagramEdge) {
  if (edge.arrow.start === "arrow" && edge.arrow.end === "none") {
    return { from: edge.to, to: edge.from, relation: "points to" };
  }
  return {
    from: edge.from,
    to: edge.to,
    relation: edge.arrow.end === "none" ? "is connected to" : edge.arrow.start === "arrow" ? "has arrows to and from" : "points to",
  };
}
