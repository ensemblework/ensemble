import { Extension, type Editor } from "@tiptap/core";
import { bodyUndoClaim, claimBodyUndo } from "@/lib/undo-ui";

/**
 * ⌘Z after a pen stroke undoes the stroke, not the typing before it. A pen never moves focus, so after writing
 * the caret is still in the page editor and its own undo would take the key. The page's ink layer registers its
 * undo here (`setInkUndo`) with how deep ink's history is; while ink claims the key (it was used last,
 * `claimBodyUndo`) and has steps made since the page's last typing, this shortcut, ahead of the editor's history,
 * gives the step to ink. Once those are taken back, or the page is typed in again (`releaseInkUndo`), ⌘Z is the
 * editor's: type, write, ⌘Z takes the writing back, and the next ⌘Z the typing.
 */
type InkUndoHandler = { undo: (redo: boolean) => void; depth: () => number };
type Entry = InkUndoHandler & { base: number };
const entries = new WeakMap<Editor, Entry>();

export function setInkUndo(editor: Editor, handler: InkUndoHandler | null): void {
  if (handler) entries.set(editor, { ...handler, base: handler.depth() });
  else entries.delete(editor);
}

/** The page's own typing: ⌘Z is the editor's from now on, and only ink made after this is ink's to take back. */
export function releaseInkUndo(editor: Editor): void {
  const entry = entries.get(editor);
  if (entry) entry.base = entry.depth();
  if (bodyUndoClaim()) claimBodyUndo(null);
}

/** Ink's history got shorter without an Undo (lost ink deleted, a reload): steps made after it still count. */
export function lowerInkUndoBase(editor: Editor, depth: number): void {
  const entry = entries.get(editor);
  if (entry && depth < entry.base) entry.base = depth;
}

export const InkUndo = Extension.create({
  name: "inkUndo",
  // Ahead of the editor's history and soft history (100, 20) and every other keymap.
  priority: 1200,
  addKeyboardShortcuts() {
    const run = (redo: boolean) => () => {
      const entry = entries.get(this.editor);
      const claim = bodyUndoClaim();
      if (!entry || !claim || !claim(redo)) return false;
      if (!redo && entry.depth() <= entry.base) return false;
      entry.undo(redo);
      return true;
    };
    return { "Mod-z": run(false), "Shift-Mod-z": run(true), "Mod-y": run(true) };
  },
});
