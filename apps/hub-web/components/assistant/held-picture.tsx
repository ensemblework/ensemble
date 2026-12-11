"use client";

import { useMemo } from "react";

/** What a held call's picture shows, by tool, said shortly: the text preview beside it says the rest. */
const PICTURE_ALT: Record<string, string> = {
  hub_write_like_me: "Picture of the writing in your hand",
  hub_draw_like_me: "Picture of the diagram",
};

export function pictureAlt(tool: string): string {
  return PICTURE_ALT[tool] ?? "Picture of the change";
}

/** The picture's own size from its SVG (`viewBox`, else `width` and `height`), so the card keeps its room before it loads. */
export function pictureSize(svg: string): { width: number; height: number } | null {
  const box = /viewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*"/.exec(svg);
  const sized = box ?? /<svg[^>]*?\swidth="([\d.]+)"[^>]*?\sheight="([\d.]+)"/.exec(svg);
  const width = Number(sized?.[1]);
  const height = Number(sized?.[2]);
  return width > 0 && height > 0 ? { width: Math.round(width), height: Math.round(height) } : null;
}

/**
 * A held write's picture of what it will do: SVG markup Ensemble drew (writing in the person's hand, a diagram), shown
 * as an image so nothing in it runs, at its own proportions. Drawn light; the dark theme turns it dark in CSS.
 */
export function HeldPicture({ svg, tool, className }: { svg: string; tool: string; className?: string }) {
  const src = useMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, [svg]);
  const size = useMemo(() => pictureSize(svg), [svg]);
  return (
    <figure className={className ? `held-picture ${className}` : "held-picture"}>
      <img src={src} alt={pictureAlt(tool)} decoding="async" draggable={false} {...(size ?? {})} />
    </figure>
  );
}
