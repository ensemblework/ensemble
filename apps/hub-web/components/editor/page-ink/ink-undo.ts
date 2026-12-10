import { Extension, type Editor } from "@tiptap/core";
import { bodyUndoClaim, claimBodyUndo } from "@/lib/undo-ui";

/**
 * ⌘Z after a pen stroke undoes the stroke, not the typing before it. A pen never moves focus, so after writing
 * the caret is still in the page editor and its own undo would take the key. The page's ink layer registers its
 * undo here (`setInkUndo`); while ink claims the key (it was used last, `claimBodyUndo`) and has a step that way,
 * this shortcut, ahead of the editor's history, gives the step to ink. The next change typed in the page lets
 * the claim go (`releaseInkUndo`), so ⌘Z is the editor's again.
 */
const undoers = new WeakMap<Editor, (redo: boolean) => boolean>();

export function setInkUndo(editor: Editor, undo: ((redo: boolean) => boolean) | null): void {
  if (undo) undoers.set(editor, undo);
  else undoers.delete(editor);
}

/** The page's own typing: ⌘Z is the editor's from now on. */
export function releaseInkUndo(): void {
  if (bodyUndoClaim()) claimBodyUndo(null);
}

export const InkUndo = Extension.create({
  name: "inkUndo",
  // Ahead of the editor's history and soft history (100, 20) and every other keymap.
  priority: 1200,
  addKeyboardShortcuts() {
    const run = (redo: boolean) => () => {
      const undo = undoers.get(this.editor);
      const claim = bodyUndoClaim();
      if (!undo || !claim || !claim(redo)) return false;
      return undo(redo);
    };
    return { "Mod-z": run(false), "Shift-Mod-z": run(true), "Mod-y": run(true) };
  },
});
