import { Extension, type Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { SPACE_ATTR, SPACE_DEFAULT, spaceHeight } from "@ensemble/shared-types/page-blocks";
import { BlockSelection } from "./block-selection";

/**
 * Writing spaces (docs/stylus-drawing-build.md, D2, "Room to write"): a paragraph with a `space`
 * attribute is blank room for the pen, as tall as `space` column widths (globals.css). Typing into
 * one keeps its height as a minimum, with the text at its top. Insert space (`/space`, or the block
 * menu's Insert space below) adds one; removing one is always a choice: Remove space in the block
 * menu, or Backspace or Delete next to it, which first select it whole so a second press removes it.
 */
export type WritingSpaceOptions = {
  /** Whether Insert space is offered: the drawings module is on. Spaces already on a page always show. */
  allowed: () => boolean;
};

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    writingSpace: {
      /** At the caret: an empty top-level line becomes a writing space; otherwise one goes after the caret's block. */
      insertWritingSpace: () => ReturnType;
    };
  }
}

export const WRITING_SPACE_KEY = new PluginKey<DecorationSet>("writingSpace");

export function isSpace(node: PMNode | null | undefined): boolean {
  return Boolean(node) && node!.type.name === "paragraph" && spaceHeight(node!.attrs[SPACE_ATTR]) !== null;
}

/** Whether this editor offers Insert space. */
export function spacesAllowed(editor: Editor): boolean {
  const extension = editor.extensionManager.extensions.find((item) => item.name === "writingSpace");
  const options = extension?.options as WritingSpaceOptions | undefined;
  return Boolean(options?.allowed()) && editor.isEditable && SPACE_ATTR in (editor.schema.nodes.paragraph?.spec.attrs ?? {});
}

/** The position after the top-level block that holds `pos` (a block's own position counts as inside it). */
function afterTopBlock(doc: PMNode, pos: number): number {
  const $pos = doc.resolve(pos);
  if ($pos.depth === 0) return pos + (doc.nodeAt(pos)?.nodeSize ?? 0);
  return $pos.after(1);
}

/** A writing space after the top-level block holding `pos`, with the caret in it. */
export function insertSpaceAfter(state: EditorState, pos: number, height = SPACE_DEFAULT): Transaction | null {
  const paragraph = state.schema.nodes.paragraph;
  if (!paragraph || !(SPACE_ATTR in (paragraph.spec.attrs ?? {}))) return null;
  const at = afterTopBlock(state.doc, pos);
  const tr = state.tr.insert(at, paragraph.create({ [SPACE_ATTR]: height }));
  return tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView();
}

/**
 * Remove space for the writing space at `pos`: an empty one goes, one with text becomes an ordinary
 * paragraph. Its ink stays anchored to its id, so Undo brings it back with the room.
 */
export function removeSpace(state: EditorState, pos: number): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node || !isSpace(node)) return null;
  const tr = state.tr;
  if (node.content.size) return tr.setNodeAttribute(pos, SPACE_ATTR, null);
  if (state.doc.childCount === 1 && state.doc.firstChild === node) return tr.setNodeAttribute(pos, SPACE_ATTR, null);
  tr.delete(pos, pos + node.nodeSize);
  return tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size)), -1)).scrollIntoView();
}

/** The top-level writing space at `pos`, selected whole, for a second Backspace or Delete to remove. */
function selectSpace(state: EditorState, pos: number, dispatch: ((tr: Transaction) => void) | undefined): boolean {
  const selection = BlockSelection.create(state.doc, pos, pos);
  if (!selection) return false;
  dispatch?.(state.tr.setSelection(selection).scrollIntoView());
  return true;
}

export const WritingSpace = Extension.create<WritingSpaceOptions>({
  name: "writingSpace",
  addOptions() {
    return { allowed: () => false };
  },
  addCommands() {
    return {
      insertWritingSpace:
        () =>
        ({ state, dispatch }) => {
          const { $from, empty } = state.selection;
          const paragraph = state.schema.nodes.paragraph;
          if (!paragraph || !(SPACE_ATTR in (paragraph.spec.attrs ?? {}))) return false;
          // An empty top-level line becomes the space; anywhere else one goes after the caret's block.
          if (empty && $from.depth === 1 && $from.parent.type === paragraph && !$from.parent.content.size) {
            dispatch?.(state.tr.setNodeAttribute($from.before(1), SPACE_ATTR, SPACE_DEFAULT).scrollIntoView());
            return true;
          }
          const tr = insertSpaceAfter(state, $from.pos);
          if (!tr) return false;
          dispatch?.(tr);
          return true;
        },
    };
  },
  addKeyboardShortcuts() {
    return {
      // At the start of a space, Backspace would join it into the line above and its room would go.
      Backspace: ({ editor }) => {
        const { state } = editor;
        const { $from, empty } = state.selection;
        if (!empty || $from.depth !== 1 || $from.parentOffset > 0 || !isSpace($from.parent)) return false;
        return selectSpace(state, $from.before(1), editor.view.dispatch);
      },
      // At the end of the line before a space, Delete would pull the space's text up and drop its room.
      Delete: ({ editor }) => {
        const { state } = editor;
        const { $from, empty } = state.selection;
        if (!empty || $from.depth !== 1 || $from.parentOffset < $from.parent.content.size) return false;
        const after = $from.after(1);
        if (!isSpace(state.doc.nodeAt(after))) return false;
        return selectSpace(state, after, editor.view.dispatch);
      },
    };
  },
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: WRITING_SPACE_KEY,
        props: {
          // The space the caret is in shows its outline, so it reads as room rather than a gap.
          decorations(state) {
            if (!editor.isEditable) return null;
            const { $from } = state.selection;
            if ($from.depth < 1) return null;
            const top = $from.node(1);
            if (!isSpace(top)) return null;
            const pos = $from.before(1);
            return DecorationSet.create(state.doc, [Decoration.node(pos, pos + top.nodeSize, { class: "is-current-space" })]);
          },
        },
      }),
    ];
  },
});
