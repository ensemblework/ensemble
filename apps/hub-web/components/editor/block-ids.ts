import { Extension } from "@tiptap/core";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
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
    maps.forEach((map, index) => {
      map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
        let from = newStart;
        let to = newEnd;
        for (let next = index + 1; next < maps.length; next += 1) {
          from = maps[next]!.map(from, -1);
          to = maps[next]!.map(to, 1);
        }
        for (const later of transactions.slice(at + 1)) {
          from = later.mapping.map(from, -1);
          to = later.mapping.map(to, 1);
        }
        ranges.push([from, to]);
      });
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
              return space === null ? {} : { "data-space": String(space) };
            },
          },
        },
      },
    ];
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
        appendTransaction(transactions, _old, state) {
          if (!transactions.some(typedHere)) return null;
          const touched = touchedBlocks(transactions, state.doc);
          const { namings } = sorted(blockAttrChanges(state.doc, { name: (index) => touched.has(index) }), state.doc);
          if (!namings.length) return null;
          const tr = state.tr;
          for (const change of namings) tr.setNodeAttribute(change.pos, change.attr, change.value);
          return tr.setMeta("addToHistory", false);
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
            if (!ids.size) return slice;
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
            return content === slice.content ? slice : new Slice(content, slice.openStart, slice.openEnd);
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
          return tr;
        },
      }),
    ];
  },
});
