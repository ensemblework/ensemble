"use client";

import { Eraser, SquareX } from "lucide-react";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { radioKeyTarget } from "@/lib/radio-keys";

export type EraserKind = "object" | "pixel";

const KINDS: Array<{ id: EraserKind; label: string; name: string; hint: string; Icon: typeof Eraser }> = [
  { id: "object", label: "Object", name: "Object eraser", hint: "Object eraser: removes whole strokes and shapes", Icon: SquareX },
  { id: "pixel", label: "Pixel", name: "Pixel eraser", hint: "Pixel eraser: rubs out pen strokes only where it passes", Icon: Eraser },
];

/** Excalidraw's eraser button in its tool bar (its test id; checked on an Excalidraw upgrade). */
const ERASER_BUTTON = '[data-testid="toolbar-eraser"]';
/** Excalidraw's hint line under its tool bar (class name; checked on an Excalidraw upgrade). */
const HINT = ".excalidraw .HintViewer";
const GAP = 8;
const EDGE = 8;
/** Room Excalidraw's own buttons take along the right edge. */
const RIGHT_CLEAR = 72;

type Place = { left: number; top: number; above: boolean };

/**
 * The two erasers, beside Excalidraw's eraser button while either is in hand: Excalidraw's own, which removes
 * whole objects, and the pixel eraser (pixel-eraser.ts). Under the button when the tool bar is at the top, above
 * it when the bar is pinned to the bottom (a narrow screen).
 */
export function EraserChoice({ frame, kind, onChoose }: { frame: HTMLElement | null; kind: EraserKind; onChoose: (kind: EraserKind) => void }) {
  const self = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Place | null>(null);

  useLayoutEffect(() => {
    if (!frame) return;
    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const button = frame.querySelector(ERASER_BUTTON)?.closest<HTMLElement>(".ToolIcon");
        const rect = button?.getBoundingClientRect();
        if (!rect || rect.width === 0) {
          setPlace(null);
          return;
        }
        const box = frame.getBoundingClientRect();
        const width = self.current?.offsetWidth ?? 0;
        let centre = rect.left + rect.width / 2 - box.left;
        // Near the right edge (a phone), Excalidraw keeps its hand button there: end at the eraser button instead.
        if (width && centre + width / 2 > box.width - RIGHT_CLEAR) centre = rect.right - box.left - width / 2;
        const left = width ? Math.min(Math.max(centre, width / 2 + EDGE), box.width - width / 2 - EDGE) : centre;
        const above = rect.top - box.top > box.height / 2;
        let top = above ? rect.top - box.top - GAP : rect.bottom - box.top + GAP;
        // Excalidraw's hint under the tool bar ("Hold Alt to revert…" with its eraser) stays readable: the chooser goes below it.
        const hint = frame.querySelector<HTMLElement>(HINT)?.getBoundingClientRect();
        if (!above && hint && hint.height > 0 && hint.top - box.top < top + 40) top = Math.max(top, hint.bottom - box.top + 4);
        setPlace((last) => (last && last.left === left && last.top === top && last.above === above ? last : { left, top, above }));
      });
    };
    measure();
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    resize?.observe(frame);
    if (self.current) resize?.observe(self.current);
    // The tool bar moves between the top and the bottom with the editor's width, and redraws with the tools shown.
    const changes = typeof MutationObserver === "undefined" ? null : new MutationObserver(measure);
    changes?.observe(frame, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(raf);
      resize?.disconnect();
      changes?.disconnect();
    };
  }, [frame]);

  const choose = (next: EraserKind, focus = false) => {
    onChoose(next);
    if (focus) self.current?.querySelector<HTMLButtonElement>(`[data-eraser="${next}"]`)?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = KINDS.findIndex((item) => item.id === kind);
    const target = radioKeyTarget(event.key, index, KINDS.length);
    if (target === null) return;
    event.preventDefault();
    event.stopPropagation();
    choose(KINDS[target]!.id, true);
  };

  return (
    <div
      ref={self}
      role="radiogroup"
      aria-label="Eraser"
      className="wb-eraser-choice"
      data-above={place?.above || undefined}
      style={place ? { left: place.left, top: place.top } : { visibility: "hidden" }}
      onKeyDown={onKeyDown}
    >
      {KINDS.map(({ id, label, name, hint, Icon }) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={kind === id}
          aria-label={name}
          title={hint}
          tabIndex={kind === id ? 0 : -1}
          data-eraser={id}
          className="wb-eraser-option"
          onClick={() => choose(id)}
        >
          <Icon size={16} strokeWidth={1.75} aria-hidden />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}
