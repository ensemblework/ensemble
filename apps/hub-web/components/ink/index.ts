"use client";

import { InkFrame } from "./frame";
import { InkRoot } from "./root";
import { InkSurface } from "./surface";
import { InkToolRow } from "./tool-row";

/**
 * The Ensemble ink layer. A host composes it around its own content:
 *
 *   <InkLayer.Root>
 *     <InkLayer.ToolRow />
 *     <InkLayer.Surface>
 *       …host content…
 *         <InkLayer.Frame id={pageId} elements={elements} onChange={send} />
 *     </InkLayer.Surface>
 *   </InkLayer.Root>
 *
 * See docs/stylus-drawing-build.md, "Ink layer API".
 */
export const InkLayer = {
  Root: InkRoot,
  Surface: InkSurface,
  Frame: InkFrame,
  ToolRow: InkToolRow,
};

export { useInk, useInkBusy, useInkOutlet, useLostInk } from "./context";
export { useInkSurface } from "./surface";
export { defaultInkTap } from "./driver";
export { FINE_POINTER, useFinePointer } from "./fine-pointer";
export { InkOverlay } from "./overlay";
export type { InkOverlayProps } from "./overlay";
export { darkInk } from "./theme";
export type { InkActions, InkHostHistory } from "./context";
export type { InkFrameProps } from "./frame";
export type { InkRootProps } from "./root";
export type { InkSurfaceProps } from "./surface";
export type { InkToolRowProps } from "./tool-row";
export type { InkMode } from "./input";
export type { InkAnchorFrame, InkChangeMeta, InkStepResult, InkStrokeShape, InkUiState } from "./store";
export type { Placement } from "./geometry";
export type { EnsembleData } from "./element";
export type { Bounds, FreedrawElement, InkAnchor, InkElement, Point } from "./element";
export type { EraseMode, EraserSize, InkTool } from "./theme";
