import { looksLikeMermaid } from "./mermaid.js";
import type { DiagramModel } from "./model.js";
import { parseDiagram, parseSource, type SourceParse, type SourceStatement } from "./parse.js";
import { ownLock, printDiagram, printEdge, printFooter, printGroup, printGroupHeader, printLayoutRow, printNode, printSpacing, printText, printTitle } from "./print.js";

/** JSON with sorted keys and no undefined values, so two equal objects give the same string. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * What a diagram means, ignoring how its text is written and how its lines are numbered. Positions
 * are compared as the printer writes them (two decimals).
 */
function meaning(model: DiagramModel): string {
  const owners = new Set([...Object.keys(model.nodes), ...Object.keys(model.texts), ...Object.keys(model.groups)]);
  const layout: Record<string, unknown> = {};
  for (const [id, box] of Object.entries(model.layout)) {
    if (owners.has(id)) layout[id] = { x: round(box.x), y: round(box.y), w: round(box.w), h: round(box.h) };
  }
  return stable({
    meta: { ...model.meta, title: model.meta.title.trim(), type: model.meta.type === "block" ? undefined : model.meta.type, footer: model.meta.footer?.trim() || undefined },
    nodes: model.nodes,
    groups: model.groups,
    texts: model.texts,
    layout,
    chart: model.chart ?? null,
    edges: Object.values(model.edges).map(stable).sort(),
  });
}

/** True when two models draw the same diagram. */
export function sameDiagram(a: DiagramModel, b: DiagramModel): boolean {
  return meaning(a) === meaning(b);
}

function rank(id: string): number {
  const match = /^e(\d+)$/.exec(id);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

const leading = (line: string) => /^[ \t]*/.exec(line)![0];
const width = (pad: string) => pad.replace(/\t/g, "  ").length;

/** Drop up to `delta` columns of indentation (a tab counts as two). */
function dedent(line: string, delta: number): string {
  let removed = 0;
  let index = 0;
  while (index < line.length && removed < delta && (line[index] === " " || line[index] === "\t")) {
    removed += line[index] === "\t" ? 2 : 1;
    index += 1;
  }
  return line.slice(index);
}

class Plan {
  readonly replace = new Map<number, string[]>();
  readonly inserts = new Map<number, string[]>();
  readonly dedents: Array<{ from: number; to: number; delta: number }> = [];
  constructor(readonly lines: string[]) {}
  /** Lines are 1-based, as the parser numbers them. */
  set(line: number, text: string[]) {
    this.replace.set(line - 1, text);
  }
  drop(line: number) {
    this.replace.set(line - 1, []);
  }
  /** Before the line at this 0-based index; `lines.length` (or the trailing empty line) is the end. */
  insert(index: number, text: string[]) {
    if (!text.length) return;
    this.inserts.set(index, [...(this.inserts.get(index) ?? []), ...text]);
  }
  pad(line: number): string {
    return leading(this.lines[line - 1] ?? "");
  }
  get end(): number {
    return this.lines.length && this.lines[this.lines.length - 1] === "" ? this.lines.length - 1 : this.lines.length;
  }
  build(eol: string): string {
    const out: string[] = [];
    const shift = (index: number, text: string) => {
      let delta = 0;
      for (const range of this.dedents) if (index >= range.from && index <= range.to) delta += range.delta;
      return delta ? dedent(text, delta) : text;
    };
    for (let index = 0; index <= this.lines.length; index += 1) {
      for (const text of this.inserts.get(index) ?? []) out.push(shift(index, text));
      if (index === this.lines.length) break;
      const replaced = this.replace.get(index);
      if (replaced) for (const text of replaced) out.push(shift(index, text));
      else out.push(shift(index, this.lines[index]!));
    }
    const text = out.join(eol);
    return text.endsWith(eol) ? text : `${text}${eol}`;
  }
}

/**
 * The source changed only where `next` differs from it: a moved block rewrites its `layout` row,
 * a renamed block its `node` line, a new line is added after the other lines. Comments, blank
 * lines, the order of statements, short forms and lines the parser skipped stay as they were.
 * `everyRef` also rewrites every edge line and layout row (they may name a block by its label).
 */
function patch(source: string, parsed: SourceParse, next: DiagramModel, everyRef: boolean): string {
  const before = parsed.model;
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const plan = new Plan(source.split(/\r?\n/));
  const statements = parsed.statements;
  const of = (kind: SourceStatement["kind"]) => statements.filter((item) => item.kind === kind);
  const declaring = (kind: SourceStatement["kind"], id: string) => statements.filter((item) => item.kind === kind && item.ids.includes(id));
  // A block the text already had, whose line named no shape, stays plain: `shape rectangle` would read as a choice
  // the person never made. A block added on the canvas names its shape, rectangle too: they picked it there.
  const plain = (id: string) => Boolean(before.nodes[id]) && !parsed.shaped.has(id);
  const lastOf = (list: SourceStatement[]) => list[list.length - 1];

  // Title, direction and the diagram's curve.
  const meta = (kind: "type" | "footer" | "title" | "direction" | "curve" | "spacing", text: string | null, after: SourceStatement | undefined) => {
    const found = of(kind);
    if (found.length) {
      for (const item of found.slice(0, -1)) plan.drop(item.line);
      const last = lastOf(found)!;
      plan.set(last.line, text == null ? [] : [`${plan.pad(last.line)}${text}`]);
    } else if (text != null) plan.insert(after ? after.line : 0, [text]);
  };
  const kindOf = (model: DiagramModel) => (model.meta.type && model.meta.type !== "block" ? model.meta.type : null);
  if (kindOf(next) !== kindOf(before)) meta("type", kindOf(next) ? `type ${kindOf(next)}` : null, undefined);
  const footer = next.meta.footer?.trim() ?? "";
  if (footer !== (before.meta.footer?.trim() ?? "")) meta("footer", footer ? printFooter(footer) : null, lastOf(of("spacing")) ?? lastOf(of("curve")) ?? lastOf(of("direction")) ?? lastOf(of("title")));
  const title = next.meta.title.trim();
  if (title !== before.meta.title.trim()) meta("title", title ? printTitle(title) : null, undefined);
  if (next.meta.direction !== before.meta.direction) meta("direction", `direction ${next.meta.direction}`, lastOf(of("title")));
  const curveChanged = next.meta.curve !== before.meta.curve;
  if (curveChanged) meta("curve", next.meta.curve === "straight" ? null : `curve ${next.meta.curve}`, lastOf(of("direction")) ?? lastOf(of("title")));
  if (stable(next.meta.spacing) !== stable(before.meta.spacing)) {
    meta("spacing", next.meta.spacing ? printSpacing(next.meta.spacing) : null, lastOf(of("curve")) ?? lastOf(of("direction")) ?? lastOf(of("title")));
  }

  // Groups that go away keep their members where they are, one level up.
  const removedGroups = new Set(Object.keys(before.groups).filter((id) => !next.groups[id]));
  const newGroups = new Set(Object.keys(next.groups).filter((id) => !before.groups[id]));
  const settled = (group: string | null): string | null => {
    const seen = new Set<string>();
    let current = group;
    while (current && removedGroups.has(current) && !seen.has(current)) {
      seen.add(current);
      current = before.groups[current]?.parent ?? null;
    }
    return current;
  };
  /** Inside a new group: written as part of that group's block. */
  const inNewGroup = (group: string | null) => {
    const seen = new Set<string>();
    let current = group;
    while (current && !seen.has(current)) {
      if (newGroups.has(current)) return true;
      seen.add(current);
      current = next.groups[current]?.parent ?? null;
    }
    return false;
  };

  /** Where a new line for a member of `group` goes, and its indentation. */
  const slot = (group: string | null): { index: number; pad: string } => {
    if (group && parsed.groupSpans[group]) {
      const span = parsed.groupSpans[group]!;
      const member = statements.find((item) => item.group === group && item.line > span.header && item.kind !== "groupEnd");
      const pad = member ? plan.pad(member.line) : `${plan.pad(span.header)}  `;
      return { index: span.close != null ? span.close - 1 : span.end, pad };
    }
    const top = statements.filter((item) => item.group === null && (item.kind === "node" || item.kind === "text"));
    const last = lastOf(top);
    if (last) return { index: last.line, pad: plan.pad(last.line) };
    const first = statements.find((item) => (item.kind === "group" && item.group === null) || item.kind === "edge" || item.kind === "layout");
    if (first) return { index: first.line - 1, pad: "" };
    return { index: plan.end, pad: "" };
  };
  const pending: Array<{ group: string | null; text: (pad: string) => string[]; at?: number }> = [];

  // Blocks and text boxes.
  const items = (kind: "node" | "text") => {
    const was = kind === "node" ? before.nodes : before.texts;
    const now = kind === "node" ? next.nodes : next.texts;
    const print = (id: string, pad: string) => (kind === "node" ? printNode(id, next.nodes[id]!, pad, plain(id)) : printText(id, next.texts[id]!, pad));
    for (const id of new Set([...Object.keys(was), ...Object.keys(now)])) {
      const old = was[id];
      const item = now[id];
      const lines = declaring(kind, id);
      if (!item) {
        for (const line of lines) plan.drop(line.line);
        continue;
      }
      const moved = !old || settled(old.group) !== item.group;
      if (moved) {
        for (const line of lines) plan.drop(line.line);
        if (!inNewGroup(item.group)) pending.push({ group: item.group, text: (pad) => [print(id, pad)] });
        continue;
      }
      if (stable({ ...old, group: null }) === stable({ ...item, group: null })) continue;
      const last = lastOf(lines);
      if (last) {
        for (const line of lines.slice(0, -1)) plan.drop(line.line);
        plan.set(last.line, [print(id, plan.pad(last.line))]);
        continue;
      }
      // Made by a line that named it before it was declared: declare it just above that line.
      const user = statements.find((line) => line.kind === "edge" && line.ids.some((edgeId) => before.edges[edgeId]?.from.node === id || before.edges[edgeId]?.to.node === id));
      if (user) plan.insert(user.line - 1, [print(id, plan.pad(user.line))]);
      else pending.push({ group: item.group, text: (pad) => [print(id, pad)] });
    }
  };
  items("node");
  items("text");

  // Groups: renamed or locked in place, removed (members stay, one level up), moved, or new.
  for (const id of new Set([...Object.keys(before.groups), ...Object.keys(next.groups)])) {
    const old = before.groups[id];
    const group = next.groups[id];
    const span = parsed.groupSpans[id];
    if (old && !group) {
      if (!span) continue;
      plan.drop(span.header);
      if (span.close != null) plan.drop(span.close);
      const inside = statements.filter((item) => item.line > span.header && item.line <= span.end && item.line !== span.close);
      const delta = inside.length ? Math.min(...inside.map((item) => item.indent)) - width(plan.pad(span.header)) : 0;
      if (delta > 0) plan.dedents.push({ from: span.header, to: span.end - 1, delta });
      continue;
    }
    if (!group || !old) continue;
    if (settled(old.parent) !== group.parent) {
      if (span) for (let line = span.header; line <= span.end; line += 1) plan.drop(line);
      if (!inNewGroup(group.parent)) pending.push({ group: group.parent, text: (pad) => printGroup(next, id, 0, plain).map((line) => `${pad}${line}`) });
      continue;
    }
    if ((old.label !== group.label || old.locked !== group.locked) && span) {
      plan.set(span.header, [printGroupHeader(id, group, plan.pad(span.header), span.close != null)]);
    }
  }
  for (const id of newGroups) {
    const parent = next.groups[id]!.parent;
    if (inNewGroup(parent)) continue;
    // Where its first member was, so the order of the text stays.
    const members = [
      ...Object.entries(next.nodes).filter(([, node]) => node.group === id).flatMap(([member]) => declaring("node", member)),
      ...Object.entries(next.texts).filter(([, text]) => text.group === id).flatMap(([member]) => declaring("text", member)),
      ...Object.entries(next.groups).filter(([, child]) => child.parent === id).flatMap(([member]) => declaring("group", member)),
    ].sort((a, b) => a.line - b.line);
    const first = members[0];
    pending.push({ group: parent, text: (pad) => printGroup(next, id, 0, plain).map((line) => `${pad}${line}`), at: first ? first.line - 1 : undefined });
  }
  for (const item of pending) {
    const place = slot(item.group);
    if (item.at != null) plan.insert(item.at, item.text(plan.pad(item.at + 1)));
    else plan.insert(place.index, item.text(place.pad));
  }

  // Lines.
  const edgeLines = of("edge");
  const changed = (id: string) =>
    everyRef ||
    !next.edges[id] ||
    stable(before.edges[id]) !== stable(next.edges[id]) ||
    (curveChanged && parsed.inherited.has(id) && next.edges[id]!.curve !== next.meta.curve);
  for (const line of edgeLines) {
    if (!line.ids.some(changed)) continue;
    plan.set(line.line, line.ids.filter((id) => next.edges[id]).map((id) => printEdge(next.edges[id]!, next.meta, plan.pad(line.line))));
  }
  const added = Object.keys(next.edges).filter((id) => !before.edges[id]).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  if (added.length) {
    const last = lastOf(edgeLines);
    const layout = of("layout")[0];
    if (last) plan.insert(last.line, added.map((id) => printEdge(next.edges[id]!, next.meta, plan.pad(last.line))));
    else if (layout) plan.insert(layout.line - 1, [...added.map((id) => printEdge(next.edges[id]!, next.meta)), ""]);
    else plan.insert(plan.end, ["", ...added.map((id) => printEdge(next.edges[id]!, next.meta))]);
  }

  // Layout rows.
  const rows = of("layoutRow");
  const owns = (model: DiagramModel, id: string) => Boolean(model.nodes[id] || model.texts[id] || model.groups[id]);
  const newRows: string[] = [];
  for (const id of [...new Set([...Object.keys(before.layout), ...Object.keys(next.layout)])].sort((a, b) => a.localeCompare(b))) {
    const own = rows.filter((row) => row.ids[0] === id);
    const box = owns(next, id) ? next.layout[id] : undefined;
    if (!box) {
      for (const row of own) plan.drop(row.line);
      continue;
    }
    const locked = ownLock(next, id);
    const last = lastOf(own);
    if (!last) {
      newRows.push(id);
      continue;
    }
    const old = before.layout[id];
    const same = old && round(old.x) === round(box.x) && round(old.y) === round(box.y) && round(old.w) === round(box.w) && round(old.h) === round(box.h);
    if (same && !(last.rowLocked && !locked) && !everyRef) continue;
    for (const row of own.slice(0, -1)) plan.drop(row.line);
    plan.set(last.line, [printLayoutRow(id, box, locked, plan.pad(last.line))]);
  }
  if (newRows.length) {
    const last = lastOf(rows);
    const layout = lastOf(of("layout"));
    const print = (pad: string) => newRows.map((id) => printLayoutRow(id, next.layout[id]!, ownLock(next, id), pad));
    if (last) plan.insert(last.line, print(plan.pad(last.line)));
    else if (layout) plan.insert(layout.line, print(`${plan.pad(layout.line)}  `));
    else plan.insert(plan.end, ["", "layout", ...print("  ")]);
  }
  return plan.build(eol);
}

/**
 * Write a canvas edit back into the diagram text by changing only the statements it touched, so
 * comments, order and short forms survive. Each result is checked by parsing it again; if the
 * targeted change does not give `next`, edge lines and layout rows are rewritten too, and as a last
 * resort the whole diagram is printed.
 */
export function patchDiagram(source: string, next: DiagramModel): string {
  if (!source.trim() || looksLikeMermaid(source)) return printDiagram(next);
  const parsed = parseSource(source);
  // A chart's text is its own statements: kept as written while it says the same, printed whole once it changes.
  if (next.chart || parsed.model.chart) return sameDiagram(parsed.model, next) ? source : printDiagram(next);
  for (const everyRef of [false, true]) {
    const text = patch(source, parsed, next, everyRef);
    if (sameDiagram(parseDiagram(text).model, next)) return text;
  }
  return printDiagram(next);
}
