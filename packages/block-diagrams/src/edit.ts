import {
  ARROW_HEAD,
  FONT_LIMITS,
  LABEL_WRAP_LIMITS,
  LINE_WIDTH,
  isPlainText,
  nextEdgeId,
  textStyle,
  uniqueId,
  type Align,
  type Curve,
  type DiagramModel,
  type LayoutBox,
  type LineStyle,
  type PortName,
  type Waypoint,
  type ShapeId,
  type TextStyle,
  type VAlign,
} from "./model.js";
import { freeSpot, groupContents, isLocked, refitGroups } from "./layout.js";
import { minNodeSize, minTextSize, nodeSize, textSize } from "./shapes.js";

function clone<T>(value: T): T {
  return structuredClone(value);
}

export function setTitle(model: DiagramModel, title: string): DiagramModel {
  const next = clone(model);
  next.meta.title = title;
  return next;
}

export function addBlock(model: DiagramModel, shape: ShapeId, at: { x: number; y: number }, label?: string): DiagramModel {
  const next = clone(model);
  const name = label?.trim() || "New block";
  const id = uniqueId([...Object.keys(next.nodes), ...Object.keys(next.groups), ...Object.keys(next.texts)], shape === "rectangle" ? "block" : shape);
  const size = nodeSize(shape, name);
  next.nodes[id] = { label: name, shape, color: null, group: null, locked: false };
  next.layout[id] = { ...freeSpot(next, id, { x: at.x, y: at.y, w: size.w, h: size.h }), w: size.w, h: size.h };
  return refitGroups(next);
}

export function addTextBox(model: DiagramModel, at: { x: number; y: number }, text = "Note"): DiagramModel {
  const next = clone(model);
  const id = uniqueId([...Object.keys(next.nodes), ...Object.keys(next.groups), ...Object.keys(next.texts)], "note");
  const size = textSize(text);
  next.texts[id] = { text, group: null, locked: false };
  next.layout[id] = { ...freeSpot(next, id, { x: at.x, y: at.y, w: size.w, h: size.h }), w: size.w, h: size.h };
  return refitGroups(next);
}

export function connectBlocks(
  model: DiagramModel,
  from: { node: string; port: PortName | null },
  to: { node: string; port: PortName | null },
): DiagramModel | null {
  // A line from a block back to itself is a loop, drawn outside one of its corners.
  if (!model.nodes[from.node] || !model.nodes[to.node]) return null;
  const next = clone(model);
  const id = nextEdgeId(next);
  next.edges[id] = {
    from: { node: from.node, port: from.port },
    to: { node: to.node, port: to.port },
    label: "",
    line: "solid",
    arrow: { start: "none", end: "arrow" },
    curve: model.meta.curve,
  };
  return next;
}

export function moveItem(model: DiagramModel, id: string, x: number, y: number): DiagramModel {
  return moveItems(model, [{ id, x, y }]);
}

/**
 * Several items dragged together. Each lands exactly where it was dropped; nothing else is pushed
 * aside, and group frames are refitted around their members. A group id moves the group: every
 * block, text box and group inside it shifts by the same amount (one change, one undo). Locked
 * items, members of a locked group, and a group holding a locked block stay.
 */
export function moveItems(model: DiagramModel, moves: Array<{ id: string; x: number; y: number; w?: number; h?: number }>): DiagramModel {
  // Frames the saved text has no box for are measured around their members first.
  const next = refitGroups(clone(model));
  const explicit = new Set(moves.map((move) => move.id));
  let moved = false;
  for (const { id, x, y, w, h } of moves) {
    if (isLocked(model, id)) continue;
    // A block the text has no position for yet takes the size the canvas drew it at.
    const current = next.layout[id] ?? unplacedBox(model, id, w, h);
    if (!current || (next.layout[id] && current.x === x && current.y === y)) continue;
    if (model.groups[id]) {
      const inside = groupContents(model, id);
      if (inside.some((child) => (model.nodes[child] || model.texts[child]) && isLocked(model, child))) continue;
      const dx = x - current.x;
      const dy = y - current.y;
      for (const child of inside) {
        const box = next.layout[child];
        if (box && !explicit.has(child)) next.layout[child] = { ...box, x: box.x + dx, y: box.y + dy };
      }
    }
    next.layout[id] = { ...current, x, y };
    moved = true;
  }
  if (!moved) return model;
  // A line whose two blocks moved together keeps its shape: its waypoints move with them.
  const shift = (id: string) => {
    const before = model.layout[id];
    const after = next.layout[id];
    return before && after ? { x: after.x - before.x, y: after.y - before.y } : null;
  };
  for (const edge of Object.values(next.edges)) {
    if (!edge.via?.length) continue;
    const a = shift(edge.from.node);
    const b = shift(edge.to.node);
    if (!a || !b || a.x !== b.x || a.y !== b.y || (!a.x && !a.y)) continue;
    edge.via = edge.via.map((point) => ({ x: point.x + a.x, y: point.y + a.y }));
  }
  return refitGroups(next);
}

/** The box of a block or text box that has no `layout` row: the size the canvas drew it at, or its natural size. */
function unplacedBox(model: DiagramModel, id: string, w?: number, h?: number): LayoutBox | null {
  const node = model.nodes[id];
  const text = model.texts[id];
  if (!node && !text) return null;
  const natural = node ? nodeSize(node.shape, node.label, node.font) : textSize(text!.text, text!.font);
  return { x: 0, y: 0, w: w ?? natural.w, h: h ?? natural.h };
}

/** The smallest box an item may have: its text must still fit (shapes.ts `minNodeSize`). */
export function minItemSize(model: DiagramModel, id: string, width?: number): { w: number; h: number } {
  const node = model.nodes[id];
  if (node) return minNodeSize(node.shape, node.label, node.font);
  const text = model.texts[id];
  if (text) return minTextSize(text.text, text.font, width);
  return { w: 24, h: 24 };
}

/**
 * Keeps a box the person sized unless its text no longer fits, then grows it to the size a new
 * block with that text would get.
 */
function fitText(model: DiagramModel, id: string): void {
  const box = model.layout[id];
  if (!box) return;
  const min = minItemSize(model, id, box.w);
  if (box.w >= min.w && box.h >= min.h) return;
  const node = model.nodes[id];
  const text = model.texts[id];
  const natural = node ? nodeSize(node.shape, node.label, node.font) : text ? textSize(text.text, text.font) : min;
  model.layout[id] = { ...box, w: Math.max(box.w, natural.w, min.w), h: Math.max(box.h, natural.h, min.h) };
}

/** A block or text box resized on the canvas. It never goes below the size its text needs. */
export function resizeItem(model: DiagramModel, id: string, box: LayoutBox): DiagramModel {
  if (isLocked(model, id) || (!model.nodes[id] && !model.texts[id])) return model;
  const min = minItemSize(model, id, box.w);
  let w = Math.max(min.w, Math.round(box.w));
  let h = Math.max(min.h, Math.round(box.h));
  if (model.nodes[id]?.shape === "circle") w = h = Math.max(w, h);
  const next = clone(model);
  next.layout[id] = { x: Math.round(box.x), y: Math.round(box.y), w, h };
  return refitGroups(next);
}

export function renameItem(model: DiagramModel, id: string, label: string): DiagramModel {
  const next = clone(model);
  const trimmed = label.trim();
  if (!trimmed) return model;
  if (next.nodes[id]) {
    next.nodes[id] = { ...next.nodes[id], label: trimmed };
    fitText(next, id);
  } else if (next.texts[id]) {
    next.texts[id] = { ...next.texts[id], text: trimmed };
    fitText(next, id);
  } else if (next.groups[id]) next.groups[id] = { ...next.groups[id], label: trimmed };
  else return model;
  return refitGroups(next);
}

/** Size, bold, italic or underline for the text of blocks, text boxes and lines. Blocks grow if the text no longer fits. */
export function setTextStyle(model: DiagramModel, ids: string[], edgeIds: string[], patch: Partial<TextStyle>): DiagramModel {
  const next = clone(model);
  const apply = (current: TextStyle | undefined): TextStyle | undefined => {
    const style = textStyle({ ...current, ...patch });
    if (style.size != null) style.size = Math.min(FONT_LIMITS.max, Math.max(FONT_LIMITS.min, Math.round(style.size * 2) / 2));
    return isPlainText(style) ? undefined : style;
  };
  let changed = false;
  for (const id of ids) {
    const item = next.nodes[id] ?? next.texts[id];
    if (!item) continue;
    const font = apply(item.font);
    if (font) item.font = font;
    else delete item.font;
    fitText(next, id);
    changed = true;
  }
  for (const id of edgeIds) {
    const edge = next.edges[id];
    if (!edge) continue;
    const font = apply(edge.font);
    if (font) edge.font = font;
    else delete edge.font;
    changed = true;
  }
  return changed ? refitGroups(next) : model;
}

/** A palette name, a hex colour, or null for the shape's own colour. */
export function setColor(model: DiagramModel, ids: string[], color: string | null): DiagramModel {
  const next = clone(model);
  let changed = false;
  for (const id of ids) {
    const node = next.nodes[id];
    if (!node || node.color === color) continue;
    node.color = color;
    changed = true;
  }
  return changed ? next : model;
}

/** Change the shape of blocks. A block grows if its text no longer fits; a circle stays round. */
export function setShape(model: DiagramModel, ids: string[], shape: ShapeId): DiagramModel {
  const next = clone(model);
  let changed = false;
  for (const id of ids) {
    const node = next.nodes[id];
    if (!node || node.shape === shape) continue;
    node.shape = shape;
    const box = next.layout[id];
    if (box && shape === "circle") next.layout[id] = { ...box, w: Math.max(box.w, box.h), h: Math.max(box.w, box.h) };
    fitText(next, id);
    changed = true;
  }
  return changed ? refitGroups(next) : model;
}

/** Where the text sits: across (blocks and text boxes) and down (blocks). The default is dropped from the text. */
export function setAlign(model: DiagramModel, ids: string[], patch: { align?: Align; valign?: VAlign }): DiagramModel {
  const next = clone(model);
  let changed = false;
  for (const id of ids) {
    const node = next.nodes[id];
    const text = next.texts[id];
    if (node) {
      if (patch.align) {
        if (patch.align === "center") delete node.align;
        else node.align = patch.align;
      }
      if (patch.valign) {
        if (patch.valign === "middle") delete node.valign;
        else node.valign = patch.valign;
      }
      changed = true;
    } else if (text && patch.align) {
      if (patch.align === "left") delete text.align;
      else text.align = patch.align;
      changed = true;
    }
  }
  return changed ? next : model;
}

/** Bring blocks and text boxes over everything else, or send them under it. */
export function restack(model: DiagramModel, ids: string[], to: "front" | "back"): DiagramModel {
  const items = ids.filter((id) => model.nodes[id] || model.texts[id]);
  if (!items.length) return model;
  const next = clone(model);
  const levels = [...Object.values(next.nodes), ...Object.values(next.texts)].map((item) => item.z ?? 0);
  const level = to === "front" ? Math.max(...levels) + 1 : Math.min(...levels) - 1;
  for (const id of items) {
    const item = next.nodes[id] ?? next.texts[id]!;
    if (level) item.z = level;
    else delete item.z;
  }
  return next;
}

export interface EdgeLook {
  label?: string;
  curve?: Curve;
  line?: LineStyle;
  arrow?: { start: "none" | "arrow"; end: "none" | "arrow" };
  width?: number | null;
  head?: number | null;
  bend?: number;
  /** Where the label sits along the line, 0 to 1. Null lets it find its own spot. */
  at?: number | null;
  /** Points the line passes through. Null or empty removes them. */
  via?: Waypoint[] | null;
  /** The ports of both ends. Null lets the line pick the facing sides. */
  ports?: { from: PortName | null; to: PortName | null };
  /** A palette name or hex colour; null is the diagram's line colour. */
  color?: string | null;
  /** How wide the label may get before it wraps; null is the default. */
  wrap?: number | null;
}

/** Change lines: label, curve, dash, arrowheads, width, head size, bend, label spot. Null width or head is the default. */
export function setEdgeLook(model: DiagramModel, edgeIds: string[], look: EdgeLook): DiagramModel {
  const next = clone(model);
  let changed = false;
  for (const id of edgeIds) {
    const edge = next.edges[id];
    if (!edge) continue;
    if (look.label !== undefined) edge.label = look.label.trim();
    if (look.curve) {
      if (edge.curve !== look.curve) edge.bend = 0;
      edge.curve = look.curve;
    }
    if (look.line) edge.line = look.line;
    if (look.arrow) edge.arrow = { ...look.arrow };
    if (look.width !== undefined) {
      if (look.width == null || Math.abs(look.width - LINE_WIDTH.default) < 0.01) delete edge.width;
      else edge.width = Math.min(LINE_WIDTH.max, Math.max(LINE_WIDTH.min, Math.round(look.width * 4) / 4));
    }
    if (look.head !== undefined) {
      if (look.head == null || look.head === ARROW_HEAD.default) delete edge.head;
      else edge.head = Math.min(ARROW_HEAD.max, Math.max(ARROW_HEAD.min, Math.round(look.head)));
    }
    if (look.bend !== undefined) {
      if (look.bend) edge.bend = Math.round(look.bend);
      else delete edge.bend;
    }
    if (!edge.bend) delete edge.bend;
    if (look.at !== undefined) {
      if (look.at == null) delete edge.at;
      else edge.at = Math.min(1, Math.max(0, Math.round(look.at * 100) / 100));
    }
    if (look.via !== undefined) {
      if (look.via?.length) {
        edge.via = look.via.map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) }));
        delete edge.bend;
      } else delete edge.via;
    }
    if (look.color !== undefined) {
      if (look.color) edge.color = look.color;
      else delete edge.color;
    }
    if (look.wrap !== undefined) {
      if (look.wrap == null || look.wrap === LABEL_WRAP_LIMITS.default) delete edge.wrap;
      else edge.wrap = Math.min(LABEL_WRAP_LIMITS.max, Math.max(LABEL_WRAP_LIMITS.min, Math.round(look.wrap)));
    }
    if (look.ports) {
      edge.from = { ...edge.from, port: look.ports.from };
      edge.to = { ...edge.to, port: look.ports.to };
    }
    changed = true;
  }
  return changed ? next : model;
}

/**
 * The curve for the whole diagram. Lines drawn the old default way follow it; a line that was
 * already drawn its own way keeps that.
 */
export function setDiagramCurve(model: DiagramModel, curve: Curve): DiagramModel {
  if (model.meta.curve === curve) return model;
  const next = clone(model);
  const old = model.meta.curve;
  next.meta.curve = curve;
  for (const edge of Object.values(next.edges)) {
    if (edge.curve !== old) continue;
    edge.curve = curve;
    delete edge.bend;
  }
  return next;
}

/**
 * Move one end of a line to another block or another point of the same block. A null port lets
 * that end pick the side facing the other block.
 */
export function reconnectEdge(model: DiagramModel, id: string, end: "from" | "to", target: { node: string; port: PortName | null }): DiagramModel {
  const edge = model.edges[id];
  if (!edge || !model.nodes[target.node]) return model;
  const current = edge[end];
  if (current.node === target.node && current.port === target.port) return model;
  const next = clone(model);
  next.edges[id]![end] = { node: target.node, port: target.port };
  // Waypoints drawn for the old end rarely suit the new one.
  if (current.node !== target.node) delete next.edges[id]!.via;
  return next;
}

export type AlignMode = "left" | "center" | "right" | "top" | "middle" | "bottom";

/** Line the boxes up on one edge or centre, like the align buttons in drawing tools. Locked items stay. */
export function alignItems(model: DiagramModel, ids: string[], mode: AlignMode): DiagramModel {
  const boxes = ids.filter((id) => model.layout[id] && (model.nodes[id] || model.texts[id]));
  if (boxes.length < 2) return model;
  const all = boxes.map((id) => model.layout[id]!);
  const left = Math.min(...all.map((box) => box.x));
  const right = Math.max(...all.map((box) => box.x + box.w));
  const top = Math.min(...all.map((box) => box.y));
  const bottom = Math.max(...all.map((box) => box.y + box.h));
  const moves = boxes.map((id) => {
    const box = model.layout[id]!;
    const x = mode === "left" ? left : mode === "right" ? right - box.w : mode === "center" ? (left + right) / 2 - box.w / 2 : box.x;
    const y = mode === "top" ? top : mode === "bottom" ? bottom - box.h : mode === "middle" ? (top + bottom) / 2 - box.h / 2 : box.y;
    return { id, x: Math.round(x), y: Math.round(y) };
  });
  return moveItems(model, moves);
}

/** Even gaps between three or more boxes, keeping the first and last where they are. */
export function distributeItems(model: DiagramModel, ids: string[], axis: "horizontal" | "vertical"): DiagramModel {
  const boxes = ids
    .filter((id) => model.layout[id] && (model.nodes[id] || model.texts[id]))
    .map((id) => ({ id, box: model.layout[id]! }))
    .sort((a, b) => (axis === "horizontal" ? a.box.x - b.box.x : a.box.y - b.box.y));
  if (boxes.length < 3) return model;
  const size = (box: LayoutBox) => (axis === "horizontal" ? box.w : box.h);
  const startOf = (box: LayoutBox) => (axis === "horizontal" ? box.x : box.y);
  const first = boxes[0]!.box;
  const last = boxes[boxes.length - 1]!.box;
  const span = startOf(last) + size(last) - startOf(first);
  const gap = (span - boxes.reduce((sum, item) => sum + size(item.box), 0)) / (boxes.length - 1);
  let cursor = startOf(first);
  const moves = boxes.map(({ id, box }) => {
    const at = Math.round(cursor);
    cursor += size(box) + gap;
    return axis === "horizontal" ? { id, x: at, y: box.y } : { id, x: box.x, y: at };
  });
  return moveItems(model, moves);
}

/** Lock every id that is not locked. If they are all locked, unlock them. */
export function toggleLock(model: DiagramModel, ids: string[]): DiagramModel {
  const next = clone(model);
  const owners = ids.filter((id) => next.nodes[id] || next.texts[id] || next.groups[id]);
  if (!owners.length) return model;
  const allLocked = owners.every((id) => next.nodes[id]?.locked || next.texts[id]?.locked || next.groups[id]?.locked);
  for (const id of owners) {
    if (next.nodes[id]) next.nodes[id] = { ...next.nodes[id], locked: !allLocked };
    if (next.texts[id]) next.texts[id] = { ...next.texts[id], locked: !allLocked };
    if (next.groups[id]) next.groups[id] = { ...next.groups[id], locked: !allLocked };
  }
  return next;
}

export function removeItems(model: DiagramModel, ids: string[]): DiagramModel {
  const next = clone(model);
  const drop = new Set(ids);
  for (const id of ids) {
    const group = next.groups[id];
    if (!group) continue;
    for (const node of Object.values(next.nodes)) {
      if (node.group === id) node.group = group.parent;
    }
    for (const text of Object.values(next.texts)) {
      if (text.group === id) text.group = group.parent;
    }
    for (const child of Object.values(next.groups)) {
      if (child.parent === id) child.parent = group.parent;
    }
  }
  for (const id of drop) {
    delete next.nodes[id];
    delete next.texts[id];
    delete next.groups[id];
    delete next.layout[id];
  }
  for (const [edgeId, edge] of Object.entries(next.edges)) {
    if (drop.has(edge.from.node) || drop.has(edge.to.node)) delete next.edges[edgeId];
  }
  return refitGroups(next);
}

/** What a group holds directly: blocks, text boxes and groups. */
function holds(model: DiagramModel, id: string): boolean {
  return Object.values(model.nodes).some((node) => node.group === id) || Object.values(model.texts).some((text) => text.group === id) || Object.values(model.groups).some((group) => group.parent === id);
}

/** Groups left with nothing in them go away (with their positions); their own group stays. */
function dropEmptyGroups(model: DiagramModel, before: DiagramModel): void {
  let removed = true;
  while (removed) {
    removed = false;
    for (const id of Object.keys(model.groups)) {
      if (holds(model, id) || !holds(before, id)) continue;
      delete model.groups[id];
      delete model.layout[id];
      removed = true;
    }
  }
}

/**
 * Put the selection in a new group around it, inside the group they all share (or at the top).
 * Locked items, and items in a locked group, stay out. Returns the new group's id.
 */
export function createGroup(model: DiagramModel, ids: string[], label = "Group"): { model: DiagramModel; id: string | null } {
  const chosen = new Set(ids.filter((id) => (model.nodes[id] || model.texts[id] || model.groups[id]) && !isLocked(model, id)));
  // A group and something inside it: the group is enough.
  for (const id of [...chosen]) {
    if (model.groups[id]) for (const inside of groupContents(model, id)) chosen.delete(inside);
  }
  const items = [...chosen];
  if (!items.length) return { model, id: null };
  const parentOf = (id: string) => model.nodes[id]?.group ?? model.texts[id]?.group ?? model.groups[id]?.parent ?? null;
  const parents = new Set(items.map(parentOf));
  const parent = parents.size === 1 ? [...parents][0]! : null;
  const next = clone(model);
  const id = uniqueId([...Object.keys(next.nodes), ...Object.keys(next.groups), ...Object.keys(next.texts)], "group");
  next.groups[id] = { label: label.trim() || "Group", parent, locked: false };
  for (const item of items) {
    if (next.nodes[item]) next.nodes[item]!.group = id;
    else if (next.texts[item]) next.texts[item]!.group = id;
    else if (next.groups[item]) next.groups[item]!.parent = id;
  }
  dropEmptyGroups(next, model);
  return { model: refitGroups(next), id };
}

/**
 * Move blocks and text boxes into a group, or out to the top (null). A group left empty goes
 * away. Locked items stay where they are.
 */
export function setGroup(model: DiagramModel, ids: string[], group: string | null): DiagramModel {
  if (group && !model.groups[group]) return model;
  const next = clone(model);
  let changed = false;
  for (const id of ids) {
    const item = next.nodes[id] ?? next.texts[id];
    if (!item || item.group === group || isLocked(model, id)) continue;
    item.group = group;
    changed = true;
  }
  if (!changed) return model;
  dropEmptyGroups(next, model);
  return refitGroups(next);
}

/**
 * The group a block dropped at `point` belongs in. Frames are measured as they were before the
 * drag: inside its own group's frame it stays; anywhere else it joins the innermost unlocked group
 * whose frame holds the point, or goes to the top of the diagram.
 */
export function groupAt(model: DiagramModel, point: { x: number; y: number }, current: string | null): string | null {
  const frames = refitGroups(model).layout;
  const holdsPoint = (id: string) => {
    const box = frames[id];
    return Boolean(box && point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h);
  };
  if (current && model.groups[current] && holdsPoint(current)) return current;
  const depth = (id: string) => {
    let level = 0;
    let parent = model.groups[id]?.parent ?? null;
    const seen = new Set([id]);
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      level += 1;
      parent = model.groups[parent]?.parent ?? null;
    }
    return level;
  };
  let best: { id: string; depth: number } | null = null;
  for (const id of Object.keys(model.groups)) {
    if (isLocked(model, id) || !holdsPoint(id)) continue;
    if (!best || depth(id) > best.depth) best = { id, depth: depth(id) };
  }
  return best?.id ?? null;
}

/** Give blocks and text boxes the width or height of the first one. None goes below what its text needs. */
export function sameSize(model: DiagramModel, ids: string[], axis: "width" | "height"): DiagramModel {
  const boxes = ids.filter((id) => model.layout[id] && (model.nodes[id] || model.texts[id]));
  if (boxes.length < 2) return model;
  const reference = model.layout[boxes[0]!]!;
  let next = model;
  for (const id of boxes.slice(1)) {
    const box = next.layout[id]!;
    next = resizeItem(next, id, axis === "width" ? { ...box, w: reference.w } : { ...box, h: reference.h });
  }
  return next;
}

/** The room layout leaves between blocks and between rows. Null goes back to the default. */
export function setSpacing(model: DiagramModel, spacing: { node: number; layer: number } | null): DiagramModel {
  const next = clone(model);
  if (spacing) next.meta.spacing = { node: Math.round(spacing.node), layer: Math.round(spacing.layer) };
  else delete next.meta.spacing;
  return next;
}
