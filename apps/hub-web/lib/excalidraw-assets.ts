import manifest from "../public/excalidraw-assets/manifest.json";

/**
 * The files `scripts/excalidraw-assets.mjs` copied under public/excalidraw-assets. Any other path there answers a
 * plain 404 (middleware.ts) rather than the Hub's page, so a font Ensemble does not ship (Liberation Sans) fails
 * as missing at once instead of loading an HTML page as a font.
 */
const KNOWN = new Set(["/excalidraw-assets/manifest.json", ...manifest.paths.map((path) => `/excalidraw-assets/fonts/${path}`)]);

export function isExcalidrawAsset(pathname: string): boolean {
  return KNOWN.has(pathname);
}
