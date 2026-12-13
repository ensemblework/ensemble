"use client";

import { useLayoutEffect } from "react";
import type { DrawingTarget } from "@/lib/api-draw";
import { useDrawingBackground } from "@/lib/draw/background";
import { paperStyle, ruled } from "@/lib/draw/paper";
import { usePaperTheme } from "@/lib/draw/paper-theme";

const PROPS = ["background-image", "background-size", "background-position", "background-repeat", "--paper-lh", "--paper-fs"] as const;

/**
 * The page's background (docs/stylus-drawing-build.md, "Backgrounds"), drawn as the editor wrapper's own CSS
 * background: the wrapper already reaches into the side margins and above the first line for ink
 * (`PageInkBody`), and a background is always under the text, writing spaces included. Ruled patterns take
 * the text's line height and put a rule under the first line; `data-paper` lets the page's styles keep paragraphs
 * on the rules (globals.css).
 */
export function PagePaper({ target, wrapper }: { target: DrawingTarget; wrapper: HTMLElement }) {
  const kind = useDrawingBackground(target);
  const theme = usePaperTheme();
  useLayoutEffect(() => {
    if (kind === "none") return;
    wrapper.dataset.paper = kind;
    if (ruled(kind)) wrapper.dataset.paperRuled = "";
    const prose = wrapper.querySelector<HTMLElement>(".ProseMirror");
    let live = true;
    const draw = () => {
      if (!live) return;
      const box = wrapper.getBoundingClientRect();
      const text = prose?.getBoundingClientRect() ?? box;
      const style = prose ? getComputedStyle(prose) : null;
      const size = style ? parseFloat(style.fontSize) || 16 : 16;
      const lineHeight = style ? parseFloat(style.lineHeight) || size * 1.65 : size * 1.65;
      const first = prose?.firstElementChild?.getBoundingClientRect().top ?? text.top;
      // A rule just under the first line's baseline: the line's middle plus half the text's size.
      const rule = first - box.top + (lineHeight + size) / 2 + size * 0.1;
      const paper = paperStyle(kind, {
        theme,
        x: text.left - box.left,
        y: ruled(kind) ? rule - lineHeight : first - box.top,
        lineHeight: ruled(kind) ? lineHeight : undefined,
        // The cue column is the page's left margin; its rule stands just off the text.
        cue: kind === "cornell" ? Math.max(4, text.left - box.left - 10) : undefined,
      });
      if (!paper) return;
      wrapper.style.backgroundImage = paper.backgroundImage;
      wrapper.style.backgroundSize = paper.backgroundSize;
      wrapper.style.backgroundPosition = paper.backgroundPosition;
      wrapper.style.backgroundRepeat = paper.backgroundRepeat;
      wrapper.style.setProperty("--paper-lh", `${lineHeight}px`);
      wrapper.style.setProperty("--paper-fs", `${size}px`);
    };
    draw();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(draw);
    observer?.observe(wrapper);
    if (prose) observer?.observe(prose);
    void document.fonts?.ready.then(draw);
    return () => {
      live = false;
      observer?.disconnect();
      for (const name of PROPS) wrapper.style.removeProperty(name);
      delete wrapper.dataset.paper;
      delete wrapper.dataset.paperRuled;
    };
  }, [wrapper, kind, theme]);
  return null;
}
