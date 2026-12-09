/** "Undo: Deleted “Roadmap”". The API's labels name the action in the past tense. */
export function undoButtonLabel(verb: "Undo" | "Redo", label: string | null | undefined): string {
  const text = label?.trim();
  return text ? `${verb}: ${text.length > 80 ? `${text.slice(0, 79)}…` : text}` : verb;
}

/** The ink layer's own controls: its tool row and selection bar, never the host content under the ink. */
export const INK_CHROME = "[data-ink-chrome]";

/**
 * Focus is where typing goes, or in the ink layer's controls: there, Ctrl/Cmd+Z belongs to the field, editor,
 * or ink, not the app's undo. A host's button inside the ink surface keeps the app's undo.
 */
export function editingText(target: EventTarget | null): boolean {
  const element = target as Element | null;
  return Boolean(element?.closest?.(`input, textarea, select, [contenteditable]:not([contenteditable=false]), .cm-editor, .ProseMirror, [data-diagram-editor], .xterm, ${INK_CHROME}`));
}

/** Whether the claimant has a step to undo (`redo` false) or redo (`redo` true) now. */
export type UndoWanted = (redo: boolean) => boolean;

let bodyUndo: UndoWanted | null = null;

/**
 * A surface the person used last claims Ctrl/Cmd+Z while focus is nowhere in particular (a pen stroke never
 * moves focus, so after drawing it is the page). Null lets go. The ink layer claims when an ink gesture starts
 * (a stroke, an erase, a lasso, a move) or on a press in its controls, and lets go on every other pointer-down,
 * a press it passes to the host included.
 */
export function claimBodyUndo(wants: UndoWanted | null): void {
  bodyUndo = wants;
}

export function bodyUndoClaim(): UndoWanted | null {
  return bodyUndo;
}

function onPage(target: EventTarget | null): boolean {
  return !(target instanceof Element) || target === document.body || target === document.documentElement;
}

/**
 * Ctrl/Cmd+Z (`redo` for ⇧⌘Z or Ctrl+Y) is the ink's: focus is in its controls, or on the page while ink was
 * used last and has a step that way.
 */
export function inkOwnsUndo(target: EventTarget | null, redo: boolean): boolean {
  if (target instanceof Element && target.closest(INK_CHROME)) return true;
  return onPage(target) && (bodyUndo?.(redo) ?? false);
}

/** Ctrl/Cmd+Z is not the app's: focus is in a field, an editor, or ink's controls, or ink was used last and has a step. */
export function undoBelongsElsewhere(target: EventTarget | null, redo = false): boolean {
  if (editingText(target)) return true;
  return onPage(target) && (bodyUndo?.(redo) ?? false);
}
