"use client";

import { useMemo, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Check, ChevronDown, Grid2x2 } from "lucide-react";
import { DRAWING_BACKGROUNDS, DRAWING_BACKGROUND_LABELS, type DrawingBackground } from "@ensemble/shared-types/drawing-backgrounds";
import type { DrawingTarget } from "@/lib/api-draw";
import { chooseBackground, useDrawingBackground } from "@/lib/draw/background";
import { paperStyle } from "@/lib/draw/paper";
import { usePaperTheme } from "@/lib/draw/paper-theme";
import { useOpenModuleState } from "@/lib/module-flag";
import { useToast } from "../toast";
import { Popover, cx } from "../ui";
import "./paper.css";

/**
 * A swatch of a pattern on the page's surface: at its own size, except writing lines at half size so a swatch
 * shows several, a whole staff, and Cornell's margin rule near its left edge.
 */
export function PaperPreview({ kind, className }: { kind: DrawingBackground; className?: string }) {
  const theme = usePaperTheme();
  const lines = kind === "ruled-narrow" || kind === "ruled-wide" || kind === "cornell";
  const style = paperStyle(kind, { theme, zoom: lines ? 0.5 : 1, x: 6, y: kind === "staff" ? -14 : 6, cue: kind === "cornell" ? 14 : undefined, contrast: 2.4 });
  return <span aria-hidden className={cx("paper-preview", className)} style={style ?? undefined} />;
}

/**
 * The backgrounds as a grid of previews, one radio group: arrow keys move, Enter or Space picks.
 * Picking sets it at once for every device (`chooseBackground`).
 */
export function BackgroundGrid({ target, onPicked }: { target: DrawingTarget; onPicked?: () => void }) {
  const value = useDrawingBackground(target);
  const toast = useToast();
  const pick = (kind: DrawingBackground) => {
    onPicked?.();
    if (kind === value) return;
    void chooseBackground(target, kind).catch((error: Error) => toast(error.message || "Could not change the background.", { tone: "error" }));
  };
  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const columns = 4;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = Math.min(DRAWING_BACKGROUNDS.length - 1, Math.max(0, index + step));
    (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
  };
  return (
    <div role="radiogroup" aria-label="Background" className="paper-grid">
      {DRAWING_BACKGROUNDS.map((kind, index) => {
        const chosen = kind === value;
        return (
          <button
            key={kind}
            type="button"
            role="radio"
            aria-checked={chosen}
            tabIndex={chosen ? 0 : -1}
            className="paper-option"
            data-paper-option={kind}
            onClick={() => pick(kind)}
            onKeyDown={(event) => move(event, index)}
          >
            <span className="paper-swatch">
              <PaperPreview kind={kind} />
              {chosen ? <Check size={13} className="paper-check" aria-hidden /> : null}
            </span>
            <span className="paper-label">{DRAWING_BACKGROUND_LABELS[kind]}</span>
          </button>
        );
      })}
    </div>
  );
}

/** A toolbar's Background button: the grid in a popover. Nothing while the space has no drawings. */
export function BackgroundButton({ target, className, align = "left" }: { target: DrawingTarget; className?: string; align?: "left" | "right" }) {
  const drawings = useOpenModuleState("drawings") === true;
  const value = useDrawingBackground(target);
  if (!drawings) return null;
  return (
    <Popover
      align={align}
      width={300}
      maxHeight={420}
      trigger={(open, toggle) => (
        <button
          type="button"
          className={cx("icon-btn", className)}
          aria-label={`Background: ${DRAWING_BACKGROUND_LABELS[value]}`}
          title="Background"
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={toggle}
        >
          <Grid2x2 size={15} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <div className="paper-panel">
          <div className="paper-panel-title">Background</div>
          <BackgroundGrid target={target} onPicked={close} />
        </div>
      )}
    </Popover>
  );
}

const LOOKS = {
  /** A menu of text-only items (the page's ••• menu). */
  plain: { button: "menu-item w-full text-left", icon: 0, iconClass: "" },
  /** `MenuItem` rows with icons (task and project menus). */
  row: { button: "row-tile flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px]", icon: 13, iconClass: "" },
  /** The diagram's More menu. */
  diagram: { button: "dg-pop-item", icon: 15, iconClass: "dg-pop-icon" },
} as const;

/**
 * A menu's Background item: it opens the grid in the menu itself, and a pick closes the menu. Nothing while the
 * space has no drawings.
 */
export function BackgroundMenuItem({ target, close, look = "row" }: { target: DrawingTarget; close: () => void; look?: keyof typeof LOOKS }) {
  const drawings = useOpenModuleState("drawings") === true;
  const value = useDrawingBackground(target);
  const [open, setOpen] = useState(false);
  if (!drawings) return null;
  const style = LOOKS[look];
  // A menu that closes on any click inside (a project's) must not close on this one.
  const toggle = (event: MouseEvent) => {
    event.stopPropagation();
    setOpen(!open);
  };
  return (
    <div className="paper-menu-item">
      <button type="button" role={look === "diagram" ? "menuitem" : undefined} className={style.button} aria-expanded={open} onClick={toggle}>
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {style.icon ? <Grid2x2 size={style.icon} aria-hidden className={style.iconClass} /> : null}
          <span className="min-w-0 flex-1 truncate">Background: {DRAWING_BACKGROUND_LABELS[value]}</span>
          <ChevronDown size={13} aria-hidden className={cx("shrink-0 text-faint transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {open ? (
        <div className="paper-menu-grid" onClick={(event) => event.stopPropagation()}>
          <BackgroundGrid target={target} onPicked={close} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * The ink tool row's Background item (its `menuExtra`), for a host whose target has a background (pages and
 * diagrams; files keep their own look). Spread onto `InkLayer.ToolRow`; `className` is the row's own prop.
 */
export function useInkRowBackground(target: DrawingTarget | null): { className?: string; menuExtra?: ReactNode } {
  const kind = target?.kind;
  const id = target?.id;
  return useMemo(() => (kind && id ? { menuExtra: <BackgroundMenuItem target={{ kind, id }} close={() => undefined} /> } : {}), [kind, id]);
}
