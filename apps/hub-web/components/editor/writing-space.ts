import { Extension, type Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { SPACE_ATTR, SPACE_DEFAULT, spaceHeight } from "@ensemble/shared-types/page-blocks";
import { BlockSelection } from "./block-selection";

/**
 * Writing spaces (docs/stylus-drawing-build.md, D2, "Room to write"): a paragraph with a `space`
 * attribute is blank room for the pen, as tall as `space` column widths (globals.css). Typing into
 * one keeps its height as a minimum, with the text at its top. Insert space (`/space`, or the block
 * menu's Insert space below) adds one; removing one is always a choice: Remove space in the block
 * menu, or a deletion next to it (any key that deletes, or the browser's own), which first selects it
 * whole so a second press removes it. A blank line beside a space goes before the space does.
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

/** A blank ordinary line: what a deletion takes before it takes a space. */
function blankLine(node: PMNode | null | undefined): boolean {
  return Boolean(node) && node!.type.name === "paragraph" && !node!.content.size && !isSpace(node);
}

/** Says what a selected space is to screen readers (a polite live region of its own). */
let liveRegion: HTMLElement | null = null;
function announce(message: string): void {
  if (typeof document === "undefined") return;
  if (!liveRegion || !liveRegion.isConnected) {
    liveRegion = document.createElement("div");
    liveRegion.setAttribute("aria-live", "polite");
    liveRegion.setAttribute("role", "status");
    liveRegion.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap";
    document.body.append(liveRegion);
  }
  liveRegion.textContent = "";
  liveRegion.textContent = message;
}

/** The top-level writing space at `pos`, selected whole, for a second press to remove. */
function selectSpace(state: EditorState, pos: number, dispatch: ((tr: Transaction) => void) | undefined): boolean {
  const selection = BlockSelection.create(state.doc, pos, pos);
  if (!selection) return false;
  dispatch?.(state.tr.setSelection(selection).scrollIntoView());
  announce("Writing space selected. Press Backspace or Delete again to remove it.");
  return true;
}

/** The writing space a block selection holds alone, if that is what it holds. */
function selectedSpace(state: EditorState): number | null {
  const selection = state.selection;
  if (!(selection instanceof BlockSelection) || selection.anchorBlock !== selection.headBlock) return null;
  return isSpace(state.doc.nodeAt(selection.anchorBlock)) && state.doc.resolve(selection.anchorBlock).depth === 0 ? selection.anchorBlock : null;
}

/**
 * Where a deletion from `from` to `to` would take a top-level space's room: its start joined into the block
 * before it, or an empty space taken whole. The space's position and the blank line to take instead, if any.
 */
function spaceAtStake(doc: PMNode, from: number, to: number): { space: number; blank: number | null } | null {
  if (from >= to) return null;
  const first = doc.resolve(from).index(0);
  const last = doc.resolve(to).index(0);
  let pos = 0;
  for (let index = 0; index < doc.childCount; index += 1) {
    const node = doc.child(index);
    if (index >= Math.max(0, first - 1) && index <= last + 1 && isSpace(node)) {
      const start = pos + 1;
      const joined = from < start && to >= start;
      const taken = !node.content.size && from <= start && to >= start;
      if (joined || taken) {
        const before = index > 0 ? doc.child(index - 1) : null;
        const after = index + 1 < doc.childCount ? doc.child(index + 1) : null;
        // A blank line beside the space goes first: before it when the deletion runs backwards into it.
        let blank: number | null = null;
        if (joined && blankLine(before)) blank = pos - before!.nodeSize;
        else if (!joined && blankLine(after)) blank = pos + node.nodeSize;
        return { space: pos, blank };
      }
    }
    if (index > last + 1) break;
    pos += node.nodeSize;
  }
  return null;
}

/** Takes the blank line at `pos` out, leaving the caret where it was. */
function dropBlank(state: EditorState, pos: number, dispatch: ((tr: Transaction) => void) | undefined): boolean {
  const node = state.doc.nodeAt(pos);
  if (!node) return false;
  const tr = state.tr.delete(pos, pos + node.nodeSize);
  dispatch?.(tr.setSelection(state.selection.map(tr.doc, tr.mapping)).scrollIntoView());
  return true;
}

/** A deletion that would take a space's room selects the space (or takes a blank line beside it) instead. */
function guard(state: EditorState, stake: { space: number; blank: number | null } | null, dispatch: ((tr: Transaction) => void) | undefined): boolean {
  if (!stake) return false;
  if (stake.blank !== null) return dropBlank(state, stake.blank, dispatch);
  return selectSpace(state, stake.space, dispatch);
}

/** Backspace and its kin at the caret. */
function deleteBackward(state: EditorState, dispatch: ((tr: Transaction) => void) | undefined): boolean {
  const space = selectedSpace(state);
  if (space !== null) {
    const tr = removeSpace(state, space);
    if (tr) dispatch?.(tr);
    return Boolean(tr);
  }
  const { $from, empty } = state.selection;
  if (!empty || $from.depth !== 1 || $from.parentOffset > 0 || !isSpace($from.parent)) return false;
  const pos = $from.before(1);
  const before = $from.index(0) > 0 ? state.doc.child($from.index(0) - 1) : null;
  return guard(state, { space: pos, blank: blankLine(before) ? pos - before!.nodeSize : null }, dispatch);
}

/** Delete and its kin at the caret. */
function deleteForward(state: EditorState, dispatch: ((tr: Transaction) => void) | undefined): boolean {
  const space = selectedSpace(state);
  if (space !== null) {
    const tr = removeSpace(state, space);
    if (tr) dispatch?.(tr);
    return Boolean(tr);
  }
  const { $from, empty } = state.selection;
  if (!empty || $from.depth < 1 || $from.parentOffset < $from.parent.content.size) return false;
  // An empty space the caret is in would go whole.
  if ($from.depth === 1 && isSpace($from.parent) && !$from.parent.content.size) {
    const pos = $from.before(1);
    const after = state.doc.nodeAt(pos + $from.parent.nodeSize);
    return guard(state, { space: pos, blank: blankLine(after) ? pos + $from.parent.nodeSize : null }, dispatch);
  }
  // At the very end of a top-level block (a line, or the last line of a list, quote or toggle), the space
  // after it would be pulled up into it. A blank line there goes the usual way.
  for (let depth = $from.depth - 1; depth >= 1; depth -= 1) if ($from.index(depth) !== $from.node(depth).childCount - 1) return false;
  const after = $from.after(1);
  if (!isSpace(state.doc.nodeAt(after))) return false;
  if ($from.depth === 1 && blankLine($from.parent)) return false;
  return selectSpace(state, after, dispatch);
}

/** Every binding ProseMirror and TipTap give a deletion (TipTap's own keymap), each guarded the same way. */
const MAC = typeof navigator !== "undefined" && /Mac|iP(hone|[oa]d)/.test(navigator.platform);
const BACKWARD_KEYS = ["Backspace", "Mod-Backspace", "Shift-Backspace", ...(MAC ? ["Ctrl-h", "Alt-Backspace"] : [])];
const FORWARD_KEYS = ["Delete", "Mod-Delete", ...(MAC ? ["Ctrl-d", "Ctrl-Alt-Backspace", "Alt-Delete", "Alt-d"] : [])];

/** A deletion the browser is about to make itself (`beforeinput`), as document positions. */
function targetRange(view: EditorView, event: InputEvent): { from: number; to: number } | null {
  const range = event.getTargetRanges?.()[0];
  if (!range) return null;
  try {
    const a = view.posAtDOM(range.startContainer, range.startOffset);
    const b = view.posAtDOM(range.endContainer, range.endOffset);
    return { from: Math.min(a, b), to: Math.max(a, b) };
  } catch {
    return null;
  }
}

export const WritingSpace = Extension.create<WritingSpaceOptions>({
  name: "writingSpace",
  // Before block selection (1000), whose Backspace and Delete take selected blocks whole: a space selected
  // alone is removed the way Remove space does it. Every other key falls through.
  priority: 1001,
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
          // A space already there keeps its height.
          if (empty && $from.depth === 1 && isSpace($from.parent) && !$from.parent.content.size) return true;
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
    const shortcuts: Record<string, () => boolean> = {};
    for (const key of BACKWARD_KEYS) shortcuts[key] = () => deleteBackward(this.editor.state, this.editor.view.dispatch);
    for (const key of FORWARD_KEYS) shortcuts[key] = () => deleteForward(this.editor.state, this.editor.view.dispatch);
    return shortcuts;
  },
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: WRITING_SPACE_KEY,
        props: {
          handleDOMEvents: {
            // The browser's own deletions (a key the keymap left alone, or one pressed before the editor saw
            // the caret move, as Home then Backspace): a caret's deletion that would take a space's room.
            beforeinput(view, event) {
              const input = event as InputEvent;
              if (!input.inputType.startsWith("delete") || !view.editable) return false;
              const selection = view.dom.ownerDocument.getSelection();
              if (selection && !selection.isCollapsed) return false;
              const range = targetRange(view, input);
              const stake = range && spaceAtStake(view.state.doc, range.from, range.to);
              if (!stake) return false;
              input.preventDefault();
              return guard(view.state, stake, view.dispatch);
            },
          },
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
