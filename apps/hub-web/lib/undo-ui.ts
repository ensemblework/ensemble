/** "Undo: Deleted “Roadmap”". The API's labels name the action in the past tense. */
export function undoButtonLabel(verb: "Undo" | "Redo", label: string | null | undefined): string {
  const text = label?.trim();
  return text ? `${verb}: ${text.length > 80 ? `${text.slice(0, 79)}…` : text}` : verb;
}

/**
 * Focus is where typing goes, or in the ink layer: there, Ctrl/Cmd+Z belongs to the field, editor, or ink,
 * not the app's undo.
 */
export function editingText(target: EventTarget | null): boolean {
  const element = target as Element | null;
  return Boolean(element?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=false]), .cm-editor, .ProseMirror, [data-diagram-editor], .xterm, [data-ink-keys]"));
}

let bodyUndo: (() => boolean) | null = null;

/**
 * A surface the person used last claims Ctrl/Cmd+Z while focus is nowhere in particular (a pen stroke never
 * moves focus, so after drawing it is the page). `wants` says whether it has a step to undo or redo now; null
 * lets go. The ink layer claims on each pointer-down in its parts and lets go on one anywhere else.
 */
export function claimBodyUndo(wants: (() => boolean) | null): void {
  bodyUndo = wants;
}

export function bodyUndoClaim(): (() => boolean) | null {
  return bodyUndo;
}

/** Ctrl/Cmd+Z is not the app's: focus is in a field, an editor, or ink, or ink was used last and has a step. */
export function undoBelongsElsewhere(target: EventTarget | null): boolean {
  if (editingText(target)) return true;
  const onPage = !(target instanceof Element) || target === document.body || target === document.documentElement;
  return onPage && (bodyUndo?.() ?? false);
}
