"use client";

import { useMemo } from "react";

/**
 * A held write's picture of what it will do: SVG markup Ensemble drew (writing in the person's hand, a diagram), shown
 * as an image so nothing in it runs. Its alt text is the call's text preview, which says the same in words.
 */
export function HeldPicture({ svg, alt, className }: { svg: string; alt: string; className?: string }) {
  const src = useMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, [svg]);
  return (
    <figure className={className ? `held-picture ${className}` : "held-picture"}>
      <img src={src} alt={alt} decoding="async" draggable={false} />
    </figure>
  );
}
