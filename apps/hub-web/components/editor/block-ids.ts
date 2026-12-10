import { Extension } from "@tiptap/core";
import { Fragment, Slice, type Node as PMNode, type NodeType, type ResolvedPos } from "@tiptap/pm/model";
import { ReplaceAroundStep } from "@tiptap/pm/transform";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { BLOCK_ID_ATTR, SPACE_ATTR, blockAttrChanges, isBlockId, spaceHeight, type BlockAttrChange } from "@ensemble/shared-types/page-blocks";

/**
 * Block ids and writing spaces (docs/stylus-drawing-build.md, D2). Every block that can sit at the
 * top of a page has a `blockId`, which ink anchors to; a paragraph may have a `space`, a writing
 * space's height in column widths. The editor gives a block an id as it is made (a split, a paste,
 * Enter at the end of a line), so a stroke beside a block typed a moment ago has an anchor at once.
 * The server keeps the same rules on every write (`normalizeBlocks` in shared-types), for older
 * editors and writers that do not know the attributes.
 */
export const BLOCK_TYPES = [
  "paragraph",
  "heading",
  "blockquote",
  "bulletList",
  "orderedList",
  "taskList",
  "codeBlock",
  "horizontalRule",
  "table",
  "pageLink",
  "image",
  "toggleBlock",
  "agentBlock",
  "ensembleReply",
  "blockMath",
] as const;

export const BLOCK_IDS_KEY = new PluginKey("blockIds");
export const BLOCK_RENAMES_KEY = new PluginKey("blockRenames");

/** Naming a block that had no id (with the space its split leaves behind), apart from every other fix. */
function sorted(changes: readonly BlockAttrChange[], doc: PMNode): { namings: BlockAttrChange[]; renames: BlockAttrChange[] } {
  const named = new Set(changes.filter((change) => change.attr === BLOCK_ID_ATTR && !isBlockId(doc.nodeAt(change.pos)?.attrs[BLOCK_ID_ATTR])).map((change) => change.pos));
  return { namings: changes.filter((change) => named.has(change.pos)), renames: changes.filter((change) => !named.has(change.pos)) };
}

/** The drop being handled in each editor, for `transformPasted`, which ProseMirror calls without the event. */
const drops = new WeakMap<EditorView, DragEvent>();
/** ProseMirror's own test for a drag that copies (`dragCopyModifier`). */
const copies = (event: DragEvent) => (/Mac|iP(hone|[oa]d)/.test(typeof navigator === "undefined" ? "" : navigator.platform) ? event.altKey : event.ctrlKey);

/**
 * A pasted slice's open start merges into the blocks around the caret when its markup is theirs (ProseMirror's
 * `sameMarkup`, which keeps a defining wrapper such as a quote otherwise): words copied from a quote and pasted
 * into a quote line join that quote. Ids and spaces must not stop it, so an open-start node whose other
 * attributes match the caret's ancestor of its type takes that ancestor's id and space.
 */
function mergeable(slice: Slice, $from: ResolvedPos): Slice {
  const chain: PMNode[] = [];
  for (let content = slice.content, depth = 0; depth < slice.openStart && content.firstChild; depth += 1) {
    chain.push(content.firstChild);
    content = content.firstChild.content;
  }
  const attrsFor = (node: PMNode): Record<string, unknown> | null => {
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      const target = $from.node(depth);
      if (target.type !== node.type) continue;
      const names = Object.keys(node.attrs);
      if (names.some((name) => !INK.has(name) && node.attrs[name] !== target.attrs[name])) return null;
      if (names.every((name) => node.attrs[name] === target.attrs[name])) return null;
      return { ...node.attrs, ...Object.fromEntries(names.filter((name) => INK.has(name)).map((name) => [name, target.attrs[name]])) };
    }
    return null;
  };
  const fixed = chain.map(attrsFor);
  if (!fixed.some(Boolean)) return slice;
  const rebuild = (content: Fragment, level: number): Fragment => {
    const first = content.firstChild;
    if (!first || level >= chain.length) return content;
    const inner = rebuild(first.content, level + 1);
    const attrs = fixed[level];
    const next = attrs ? first.type.create(attrs, inner, first.marks) : inner === first.content ? first : first.copy(inner);
    return content.replaceChild(0, next);
  };
  return new Slice(rebuild(slice.content, 0), slice.openStart, slice.openEnd);
}
const INK = new Set<string>([BLOCK_ID_ATTR, SPACE_ATTR]);

/**
 * An appended change keeps what the change it follows set for the next keystroke: the stored marks (Enter at
 * the end of a bold line goes on in bold; a step clears them) and an input rule's undo (Backspace right after
 * "# " or "- " gives the characters back; the input rules drop it on any other change to the document).
 */
function following(tr: Transaction, transactions: readonly Transaction[], state: EditorState): Transaction {
  tr.setStoredMarks(state.storedMarks);
  for (const plugin of state.plugins) {
    if (!(plugin.spec as { isInputRules?: boolean }).isInputRules) continue;
    let undoable: unknown;
    for (const each of transactions) undoable = each.getMeta(plugin) ?? undoable;
    if (undoable) tr.setMeta(plugin, undoable);
  }
  return tr;
}

/** The first line in a block (itself, when it is one) and where its content starts. */
function firstLine(node: PMNode, pos: number): { line: PMNode; at: number } {
  if (node.isTextblock) return { line: node, at: pos + 1 };
  let found: { line: PMNode; at: number } | null = null;
  node.descendants((child, offset) => {
    if (found) return false;
    if (child.isTextblock) found = { line: child, at: pos + 1 + offset + 1 };
    return !found;
  });
  return found ?? { line: node, at: pos + 1 };
}

/**
 * Whether a block's content came through the change, read from the change's steps and not from the words: the
 * start of its first line is never deleted across, or a step that deletes across it puts the same line back
 * (Turn into a toggle and back re-creates the line inside the new block). Wrapping, lifting, a block type
 * changed and a Markdown shortcut taking its characters all keep it; deleting the block does not, whatever
 * the block that takes its place says.
 */
function survives(transactions: readonly Transaction[], old: PMNode, pos: number): boolean {
  const block = old.nodeAt(pos);
  if (!block) return false;
  const { line, at } = firstLine(block, pos);
  let mapped = at;
  for (const tr of transactions) {
    for (const step of tr.steps) {
      const result = step.getMap().mapResult(mapped, 1);
      if (result.deletedAcross) {
        const slice = (step as { slice?: Slice }).slice;
        let back = false;
        slice?.content.descendants((child) => {
          if (child.type === line.type && child.content.eq(line.content)) back = true;
          return !back;
        });
        if (!back) return false;
      }
      mapped = result.pos;
    }
  }
  return true;
}

/**
 * A top-level block made anew from another keeps that block's id: a line turned into a list, a quote, a check
 * list or a toggle (the new wrapper takes the id; the line inside gives it up), a list lifted into lines (the
 * first line takes it), a heading by "# ", clearNodes. Ink anchored to the block stays on it. An id that left the
 * top level in the change goes to the new unnamed top-level block where its old block's start maps to.
 */
function carriedIds(transactions: readonly Transaction[], old: PMNode, doc: PMNode): Array<{ pos: number; id: string }> {
  const now = new Set<string>();
  doc.forEach((node) => {
    const id = node.attrs[BLOCK_ID_ATTR];
    if (isBlockId(id)) now.add(id);
  });
  const gone: Array<{ id: string; pos: number }> = [];
  old.forEach((node, offset) => {
    const id = node.attrs[BLOCK_ID_ATTR];
    if (isBlockId(id) && !now.has(id)) gone.push({ id, pos: offset });
  });
  const carried: Array<{ pos: number; id: string }> = [];
  const taken = new Set<number>();
  for (const { id, pos } of gone) {
    let mapped = pos;
    for (const tr of transactions) mapped = tr.mapping.map(mapped, 1);
    if (mapped >= doc.content.size) continue;
    const $pos = doc.resolve(mapped);
    const index = $pos.index(0);
    if (index >= doc.childCount || taken.has(index)) continue;
    const node = doc.child(index);
    if (!Object.prototype.hasOwnProperty.call(node.attrs, BLOCK_ID_ATTR) || isBlockId(node.attrs[BLOCK_ID_ATTR])) continue;
    // Only a block whose content came through: a deleted block's id never passes to the line in its place.
    if (!survives(transactions, old, pos)) continue;
    taken.add(index);
    carried.push({ pos: $pos.posAtIndex(index, 0), id });
  }
  return carried;
}

/** Changes typed here, as opposed to steps from the server or a document swapped in without saving. */
function typedHere(tr: Transaction): boolean {
  return tr.docChanged && !tr.getMeta("preventUpdate") && !tr.getMeta("collab$");
}

/** The indices of the top-level blocks in `doc` that the typed transactions changed. */
function touchedBlocks(transactions: readonly Transaction[], doc: PMNode): Set<number> {
  const ranges: Array<[number, number]> = [];
  transactions.forEach((tr, at) => {
    if (!typedHere(tr)) return;
    const maps = tr.mapping.maps;
    const forward = (index: number, start: number, end: number) => {
      let from = start;
      let to = end;
      for (let next = index + 1; next < maps.length; next += 1) {
        from = maps[next]!.map(from, -1);
        to = maps[next]!.map(to, 1);
      }
      for (const later of transactions.slice(at + 1)) {
        from = later.mapping.map(from, -1);
        to = later.mapping.map(to, 1);
      }
      ranges.push([from, to]);
    };
    maps.forEach((map, index) => {
      map.forEach((_oldStart, _oldEnd, newStart, newEnd) => forward(index, newStart, newEnd));
      // A wrap or a lift maps only its edges; what moved between them (a rule lifted out of a list) is touched too.
      const step = tr.steps[index];
      if (step instanceof ReplaceAroundStep) forward(index, map.map(step.from, -1), map.map(step.to, 1));
    });
  });
  const touched = new Set<number>();
  if (!ranges.length) return touched;
  doc.forEach((node, offset, index) => {
    const end = offset + node.nodeSize;
    if (ranges.some(([from, to]) => from <= end && to >= offset)) touched.add(index);
  });
  return touched;
}

/**
 * The ink attributes a block keeps as it turns into another kind (Turn into, Ctrl+Alt+0): its id, and its space
 * when it stays a paragraph. For `setBlockType`'s attribute function, so ink anchored to the block stays on it.
 */
export function keepInk(type: NodeType, extra: Record<string, unknown> = {}): (node: PMNode) => Record<string, unknown> {
  return (node) => {
    const attrs: Record<string, unknown> = { ...extra };
    for (const name of [BLOCK_ID_ATTR, SPACE_ATTR]) if (name in (type.spec.attrs ?? {})) attrs[name] = node.attrs[name] ?? null;
    return attrs;
  };
}

export const BlockIds = Extension.create({
  name: "blockIds",
  addGlobalAttributes() {
    return [
      {
        types: [...BLOCK_TYPES],
        attributes: {
          [BLOCK_ID_ATTR]: {
            default: null,
            // A split copies the id; the plugin below then decides which half keeps it.
            keepOnSplit: true,
            parseHTML: (element) => {
              const id = element.getAttribute("data-block-id");
              return isBlockId(id) ? id : null;
            },
            renderHTML: (attributes) => (isBlockId(attributes[BLOCK_ID_ATTR]) ? { "data-block-id": attributes[BLOCK_ID_ATTR] } : {}),
          },
        },
      },
      {
        types: ["paragraph"],
        attributes: {
          [SPACE_ATTR]: {
            default: null,
            keepOnSplit: false,
            parseHTML: (element) => spaceHeight(Number(element.getAttribute("data-space"))),
            renderHTML: (attributes) => {
              const space = spaceHeight(attributes[SPACE_ATTR]);
              // `--space` sets the room's height (globals.css): CSS cannot read a number from an attribute.
              return space === null ? {} : { "data-space": String(space), style: `--space: ${space}` };
            },
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      // StarterKit's setParagraph (Ctrl+Alt+0) gives several blocks no attributes, and a paragraph with an id
      // never has the markup of none: as on main, headings and code turn into lines, now keeping their ids, and
      // lines that are all paragraphs already leave their lists and quotes (clearNodes).
      setParagraph:
        () =>
        ({ state, tr, dispatch, commands }) => {
          const paragraph = state.schema.nodes.paragraph;
          if (!paragraph) return false;
          let applicable = false;
          for (const range of state.selection.ranges) {
            state.doc.nodesBetween(range.$from.pos, range.$to.pos, (node, pos) => {
              if (applicable) return false;
              if (!node.isTextblock || node.type === paragraph) return undefined;
              const $pos = state.doc.resolve(pos);
              applicable = $pos.parent.canReplaceWith($pos.index(), $pos.index() + 1, paragraph);
              return undefined;
            });
          }
          if (!applicable) return commands.clearNodes();
          if (dispatch) for (const range of state.selection.ranges) tr.setBlockType(range.$from.pos, range.$to.pos, paragraph, keepInk(paragraph));
          return true;
        },
    };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: BLOCK_IDS_KEY,
        // Only after a change typed here: steps from the server already follow the server's rules, and two
        // editors naming the same block differently would never agree. Only the top-level blocks the change
        // touched are named: the server names the rest of a page saved before ids, in one pass, so the first
        // keystroke on a long page stays cheap. Naming stays out of the undo history, so Undo never strips an
        // id the plugin would then give out anew. Renames are the next plugin's (`BLOCK_RENAMES_KEY`).
        appendTransaction(transactions, old, state) {
          if (!transactions.some(typedHere)) return null;
          const tr = state.tr;
          for (const { pos, id } of carriedIds(transactions, old.doc, state.doc)) tr.setNodeAttribute(pos, BLOCK_ID_ATTR, id);
          const touched = touchedBlocks(transactions, tr.doc);
          const { namings } = sorted(blockAttrChanges(tr.doc, { name: (index) => touched.has(index) }), tr.doc);
          for (const change of namings) tr.setNodeAttribute(change.pos, change.attr, change.value);
          if (!tr.docChanged) return null;
          return following(tr, transactions, state).setMeta("addToHistory", false);
        },
        props: {
          handleDOMEvents: {
            drop(view, event) {
              drops.set(view, event);
              return false;
            },
          },
          // A pasted copy of a block on this page gets its own id (the original keeps its own and its ink);
          // a block cut and pasted, or dragged without the copy key, keeps its id, so its ink moves with it.
          transformPasted(slice, view) {
            // A drag is a move unless the copy key is held at the drop (ProseMirror decides it there too).
            const drop = drops.get(view);
            drops.delete(view);
            if (view.dragging && !(drop && copies(drop))) return slice;
            const ids = new Set<string>();
            view.state.doc.descendants((node) => {
              const id = node.attrs[BLOCK_ID_ATTR];
              if (isBlockId(id)) ids.add(id);
              return true;
            });
            if (!ids.size) return mergeable(slice, view.state.selection.$from);
            const strip = (fragment: Fragment): Fragment => {
              let changed = false;
              const nodes: PMNode[] = [];
              fragment.forEach((node) => {
                let next = node;
                if (isBlockId(node.attrs[BLOCK_ID_ATTR]) && ids.has(node.attrs[BLOCK_ID_ATTR] as string)) next = node.type.create({ ...node.attrs, [BLOCK_ID_ATTR]: null }, node.content, node.marks);
                if (!next.isLeaf && next.childCount) {
                  const content = strip(next.content);
                  if (content !== next.content) next = next.copy(content);
                }
                if (next !== node) changed = true;
                nodes.push(next);
              });
              return changed ? Fragment.fromArray(nodes) : fragment;
            };
            const content = strip(slice.content);
            return mergeable(content === slice.content ? slice : new Slice(content, slice.openStart, slice.openEnd), view.state.selection.$from);
          },
        },
      }),
      new Plugin({
        key: BLOCK_RENAMES_KEY,
        // A copy's new id (a paste, the empty half of a split) and a space taken off are part of the change
        // they follow: Undo takes them back with it, so the joined line keeps its id and a space its room.
        appendTransaction(transactions, _old, state) {
          if (!transactions.some(typedHere)) return null;
          const { renames } = sorted(blockAttrChanges(state.doc, { name: () => false }), state.doc);
          if (!renames.length) return null;
          const tr = state.tr;
          for (const change of renames) tr.setNodeAttribute(change.pos, change.attr, change.value);
          return following(tr, transactions, state);
        },
      }),
    ];
  },
});
