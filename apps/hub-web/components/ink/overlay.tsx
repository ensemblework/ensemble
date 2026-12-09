"use client";

import type { CSSProperties } from "react";
import { type FreedrawElement, isHighlighter } from "./element";
import { strokeSvgPath, strokeTransform } from "@ensemble/drawing";
import { type InkScheme, displayColor } from "./theme";

export type InkOverlayProps = {
  /** Freedraw elements, in the units `transform` maps from (scene or frame units). */
  elements: readonly FreedrawElement[];
  /**
   * The strokes are still being drawn (another person's live stroke): drawn without a finished end, as the
   * ink layer draws its own stroke in progress.
   */
  inProgress?: boolean;
  /** SVG transform from those units to the overlay's CSS pixels, for example `translate(x y) scale(zoom)`. */
  transform?: string;
  /** The page behind the strokes. Default light. */
  scheme?: InkScheme;
  /** Shown colour for a stroke, when the host colours differently (Excalidraw's dark theme inverts highlighters too). */
  color?: (color: string, element: FreedrawElement) => string;
  className?: string;
  style?: CSSProperties;
};

const BASE: CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%", overflow: "visible", pointerEvents: "none" };

/**
 * The ink renderer on its own: no InkLayer, no context, no measuring. It fills its positioned parent and
 * draws strokes through `transform`, exactly as the ink layer and Excalidraw draw them. The whiteboard uses
 * it inside Excalidraw's scroll and zoom for other people's strokes in progress.
 */
export function InkOverlay({ elements, inProgress = false, transform, scheme = "light", color, className, style }: InkOverlayProps) {
  return (
    <svg className={className} style={style ? { ...BASE, ...style } : BASE} aria-hidden="true" focusable="false">
      <g transform={transform}>
        {elements.map((element) =>
          element.isDeleted ? null : (
            <path
              key={element.id}
              d={strokeSvgPath(element, inProgress ? false : undefined)}
              transform={strokeTransform(element)}
              fill={color ? color(element.strokeColor, element) : displayColor(element.strokeColor, scheme, isHighlighter(element))}
              fillOpacity={element.opacity < 100 ? element.opacity / 100 : undefined}
            />
          ),
        )}
      </g>
    </svg>
  );
}
