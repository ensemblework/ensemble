"use client";

/**
 * The bar over text picked with the mouse or the keyboard in a page you can edit (pages, tasks, meeting
 * notes, board pages: wherever `BlockEditor` is): the highlight colours, Remove highlight when some of the
 * text is highlighted, and Comment where the page takes comments (code takes no highlight, so there the bar is
 * Comment alone). It waits until the mouse button is up,
 * sits above the text (below it on touch, where the phone's own menu goes above), and Alt+F10 moves focus
 * into it; arrow keys move along it and Escape goes back to the text.
 */
import type { Editor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import { MessageSquare } from "lucide-react";
import { forwardRef, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import type { LucideIcon, LucideProps } from "lucide-react";
import { BlockSelection } from "./block-selection";
import { COMMENT_BLOCK_EVENT } from "./block-controls";
import { HIGHLIGHT_COLORS, HIGHLIGHT_LABELS, hasHighlight, selectionHighlight } from "./highlight";
import type { HighlightColor } from "@ensemble/shared-types";

const MARGIN = 8;
const GAP = 8;
const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** A colour dot drawn where a menu draws an icon, so the right-click menu can list the colours. */
function swatch(color: HighlightColor | "none"): LucideIcon {
  const Swatch = forwardRef<SVGSVGElement, LucideProps>(function Swatch({ size = 14, className }, _ref) {
    return <span className={`highlight-swatch ${className ?? ""}`} data-color={color} style={{ width: Number(size), height: Number(size) }} aria-hidden />;
  });
  return Swatch as unknown as LucideIcon;
}
export const HIGHLIGHT_SWATCHES = Object.fromEntries([...HIGHLIGHT_COLORS, "none" as const].map((color) => [color, swatch(color)])) as Record<HighlightColor | "none", LucideIcon>;

/** Whether text is picked (not blocks, not only spaces): what a comment can go on. */
export function textPicked(editor: Editor): boolean {
  const selection = editor.state.selection;
  if (!(selection instanceof TextSelection) || selection.empty || selection instanceof BlockSelection) return false;
  return Boolean(editor.state.doc.textBetween(selection.from, selection.to, " ").trim());
}

/** Whether the picked text can take a highlight: real text, not only code or picked blocks. */
export function canHighlight(editor: Editor): boolean {
  if (!textPicked(editor)) return false;
  const selection = editor.state.selection;
  const type = editor.schema.marks.highlight;
  let allowed = false;
  editor.state.doc.nodesBetween(selection.from, selection.to, (node, _pos, parent) => {
    if (allowed) return false;
    if (node.isText && parent?.type.allowsMarkType(type!) && !node.marks.some((mark) => mark.type.name === "code")) allowed = true;
    return !allowed;
  });
  return allowed;
}

type Place = { top: number; left: number };

export function SelectionBar({ editor, comment }: { editor: Editor; comment: boolean }) {
  const bar = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<Place | null>(null);
  const [, setFrame] = useState(0);
  const pressed = useRef(false);
  const touch = useRef(false);
  const commentRef = useRef(comment);
  commentRef.current = comment;

  useEffect(() => {
    if (editor.isDestroyed) return;
    const dom = editor.view.dom;
    const check = () => {
      if (editor.isDestroyed) return;
      const inBar = bar.current?.contains(document.activeElement) ?? false;
      // Code takes no highlight, but a comment still goes on it.
      setOpen(!pressed.current && (editor.isFocused || inBar) && (canHighlight(editor) || (commentRef.current && textPicked(editor))));
      setFrame((value) => value + 1);
    };
    const down = (event: PointerEvent) => {
      if (event.button !== 0) return;
      pressed.current = true;
      touch.current = event.pointerType === "touch";
      setOpen(false);
    };
    const up = () => {
      if (!pressed.current) return;
      pressed.current = false;
      // After ProseMirror has read the mouse-up's selection.
      window.setTimeout(check, 0);
    };
    const blur = ({ event }: { event: FocusEvent }) => {
      const next = event.relatedTarget instanceof Node ? event.relatedTarget : null;
      if (!next || !bar.current?.contains(next)) setOpen(false);
    };
    const keys = (event: KeyboardEvent) => {
      if (event.altKey && event.key === "F10" && bar.current) {
        const first = bar.current.querySelector<HTMLButtonElement>("button");
        if (first) {
          event.preventDefault();
          first.focus();
        }
      } else if (event.key === "Escape" && open) setOpen(false);
    };
    const moved = () => setFrame((value) => value + 1);
    dom.addEventListener("pointerdown", down);
    dom.addEventListener("keydown", keys);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("scroll", moved, true);
    window.addEventListener("resize", moved);
    editor.on("selectionUpdate", check);
    editor.on("transaction", moved);
    editor.on("focus", check);
    editor.on("blur", blur);
    return () => {
      dom.removeEventListener("pointerdown", down);
      dom.removeEventListener("keydown", keys);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", moved);
      editor.off("selectionUpdate", check);
      editor.off("transaction", moved);
      editor.off("focus", check);
      editor.off("blur", blur);
    };
  }, [editor, open]);

  useLayoutEffect(() => {
    if (!open || editor.isDestroyed || !bar.current) {
      if (place) setPlace(null);
      return;
    }
    const { from, to } = editor.state.selection;
    let start: { top: number; left: number; bottom: number };
    let end: { bottom: number };
    try {
      start = editor.view.coordsAtPos(from, 1);
      end = editor.view.coordsAtPos(to, -1);
    } catch {
      return;
    }
    const width = bar.current.offsetWidth;
    const height = bar.current.offsetHeight;
    const left = Math.max(MARGIN, Math.min(start.left - 6, window.innerWidth - width - MARGIN));
    const above = start.top - height - GAP;
    const below = end.bottom + GAP;
    const top = !touch.current && above >= MARGIN ? above : Math.min(below, window.innerHeight - height - MARGIN);
    if (!place || place.top !== top || place.left !== left) setPlace({ top, left });
  });

  if (!open || typeof document === "undefined") return null;
  const highlightable = canHighlight(editor);
  const current = selectionHighlight(editor);
  const removable = highlightable && hasHighlight(editor);
  // The mouse never takes focus from the text, so the selection stays picked; a highlight keeps the text focused.
  const act = (run: () => void, refocus = true) => ({
    onMouseDown: (event: ReactMouseEvent) => event.preventDefault(),
    onClick: () => {
      run();
      if (refocus && !editor.isDestroyed) editor.view.focus();
    },
  });
  const roam = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(bar.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault();
      editor.view.focus();
      return;
    }
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step || at < 0) return;
    event.preventDefault();
    buttons[(at + step + buttons.length) % buttons.length]?.focus();
  };

  return createPortal(
    <div
      ref={bar}
      role="toolbar"
      aria-label="Format the selected text"
      className="selection-bar"
      style={place ? { top: place.top, left: place.left } : { top: -1000, left: -1000, visibility: "hidden" }}
      onKeyDown={roam}
    >
      {highlightable && HIGHLIGHT_COLORS.map((color) => (
        <button key={color} type="button" className="selection-bar-button" aria-label={`Highlight ${HIGHLIGHT_LABELS[color].toLowerCase()}`} aria-pressed={current === color} title={`Highlight ${HIGHLIGHT_LABELS[color].toLowerCase()}`} {...act(() => editor.chain().focus().setHighlight(color).run())}>
          <span className="highlight-swatch" data-color={color} aria-hidden />
        </button>
      ))}
      {removable ? (
        <button type="button" className="selection-bar-button" aria-label="Remove highlight" title="Remove highlight" {...act(() => editor.chain().focus().unsetHighlight().run())}>
          <span className="highlight-swatch" data-color="none" aria-hidden />
        </button>
      ) : null}
      {comment ? (
        <>
          {highlightable ? <span className="selection-bar-divider" aria-hidden /> : null}
          <button
            type="button"
            className="selection-bar-button"
            aria-label="Comment on the selected text"
            title={`Comment (${MAC ? "⌘⇧M" : "Ctrl+Shift+M"})`}
            {...act(() => {
              const { from, to } = editor.state.selection;
              editor.view.dom.dispatchEvent(new CustomEvent(COMMENT_BLOCK_EVENT, { detail: { from, to } }));
            }, false)}
          >
            <MessageSquare size={15} aria-hidden />
          </button>
        </>
      ) : null}
    </div>,
    document.body,
  );
}
