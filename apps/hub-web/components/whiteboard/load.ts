/**
 * Excalidraw's globals, set before its module is first evaluated: it reads them at import time. Fonts load from
 * Ensemble's own copy (public/excalidraw-assets, scripts/excalidraw-assets.mjs), never a CDN, so the desktop app
 * draws offline; exported files name Ensemble as their source.
 */
export const EXCALIDRAW_ASSET_PATH = "/excalidraw-assets/";
export const EXCALIDRAW_EXPORT_SOURCE = "https://app.ensemblework.com";

type ExcalidrawWindow = Window & { EXCALIDRAW_ASSET_PATH?: string | string[]; EXCALIDRAW_EXPORT_SOURCE?: string };

export function prepareExcalidraw(): void {
  if (typeof window === "undefined") return;
  const host = window as ExcalidrawWindow;
  host.EXCALIDRAW_ASSET_PATH = EXCALIDRAW_ASSET_PATH;
  host.EXCALIDRAW_EXPORT_SOURCE = EXCALIDRAW_EXPORT_SOURCE;
}

/** The adapter module: the only code that imports @excalidraw/excalidraw. Loaded on demand, never on another route. */
export function loadAdapter() {
  prepareExcalidraw();
  return import("./excalidraw-canvas");
}

/** Starts loading the editor before it is needed (hovering the Whiteboard link, a list card). */
export function preloadWhiteboard(): void {
  if (typeof window === "undefined") return;
  void loadAdapter().catch(() => undefined);
}
