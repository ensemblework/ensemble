import { Mark, markInputRule, type Editor } from "@tiptap/core";
import { DEFAULT_HIGHLIGHT, HIGHLIGHT_COLORS, highlightColor, type HighlightColor } from "@ensemble/shared-types";

/**
 * Highlighted text (`highlight` mark, colours in shared-types `page-highlight.ts`). The page stores the
 * colour's name; `globals.css` draws each name as a tint that reads in every theme, light and dark.
 * Ctrl+Shift+H (⌘⇧H) highlights the selection in the last colour picked, or takes the highlight off.
 * Typing `==words==` highlights them in yellow.
 */

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    highlight: {
      setHighlight: (color: HighlightColor) => ReturnType;
      unsetHighlight: () => ReturnType;
      toggleHighlight: () => ReturnType;
    };
  }
}

export const HIGHLIGHT_LABELS: Record<HighlightColor, string> = { yellow: "Yellow", green: "Green", blue: "Blue", pink: "Pink" };
export { HIGHLIGHT_COLORS };

const LAST_KEY = "ensemble.highlight";
let last: HighlightColor | null = null;

/** The colour the shortcut and the highlighter button use: the last one picked on this device. */
export function lastHighlight(): HighlightColor {
  if (last) return last;
  try {
    last = highlightColor(window.localStorage.getItem(LAST_KEY));
  } catch {
    last = DEFAULT_HIGHLIGHT;
  }
  return last;
}

function remember(color: HighlightColor) {
  last = color;
  try {
    window.localStorage.setItem(LAST_KEY, color);
  } catch {
    // Private windows can refuse storage; the colour is kept for this visit.
  }
}

/** The highlight colour over all of the selection, null when some or none of it is highlighted (or in several colours). */
export function selectionHighlight(editor: Editor): HighlightColor | null {
  const type = editor.schema.marks.highlight;
  const { from, to, empty } = editor.state.selection;
  if (!type) return null;
  if (empty) {
    const mark = type.isInSet(editor.state.storedMarks ?? editor.state.selection.$from.marks());
    return mark ? highlightColor(mark.attrs.color) : null;
  }
  let color: HighlightColor | null = null;
  let mixed = false;
  editor.state.doc.nodesBetween(from, to, (node) => {
    if (mixed || !node.isText) return;
    const mark = type.isInSet(node.marks);
    const next = mark ? highlightColor(mark.attrs.color) : null;
    if (!next || (color && next !== color)) mixed = true;
    else color = next;
  });
  return mixed ? null : color;
}

/** Whether any of the selection is highlighted, so "Remove highlight" has something to do. */
export function hasHighlight(editor: Editor): boolean {
  const type = editor.schema.marks.highlight;
  if (!type) return false;
  const { from, to, empty } = editor.state.selection;
  if (empty) return Boolean(type.isInSet(editor.state.storedMarks ?? editor.state.selection.$from.marks()));
  return editor.state.doc.rangeHasMark(from, to, type);
}

export const Highlight = Mark.create({
  name: "highlight",
  // Typing right after a highlight does not carry it on, as with links.
  inclusive: false,
  addAttributes() {
    return {
      color: {
        default: DEFAULT_HIGHLIGHT,
        parseHTML: (element) => highlightColor(element.getAttribute("data-color")),
        renderHTML: (attributes) => ({ "data-color": highlightColor(attributes.color) }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "mark" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["mark", { ...HTMLAttributes, class: "page-highlight" }, 0];
  },
  addCommands() {
    return {
      setHighlight:
        (color) =>
        ({ commands }) => {
          const name = highlightColor(color);
          remember(name);
          return commands.setMark(this.name, { color: name });
        },
      unsetHighlight:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name, { extendEmptyMarkRange: true }),
      toggleHighlight:
        () =>
        ({ editor, commands }) =>
          hasHighlight(editor) ? commands.unsetMark(this.name, { extendEmptyMarkRange: true }) : commands.setMark(this.name, { color: lastHighlight() }),
    };
  },
  addKeyboardShortcuts() {
    return { "Mod-Shift-h": () => this.editor.commands.toggleHighlight() };
  },
  addInputRules() {
    return [markInputRule({ find: /(?:^|\s)(==([^=\s](?:[^=]*[^=\s])?)==)$/, type: this.type, getAttributes: () => ({ color: DEFAULT_HIGHLIGHT }) })];
  },
});
