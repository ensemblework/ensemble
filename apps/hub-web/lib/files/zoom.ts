/** Zoom levels an image steps through. */
export const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];

/**
 * The next zoom from the current one, which is "fit" or a scale. From Fit it steps from the scale the
 * picture is drawn at (`drawn`), so Zoom out never makes it bigger. Stays put at either end.
 */
export function stepZoom(zoom: number | "fit", drawn: number | null, direction: 1 | -1): number {
  const current = zoom === "fit" ? (drawn || 1) : zoom;
  const next = direction > 0 ? ZOOM_STEPS.find((value) => value > current + 0.001) : [...ZOOM_STEPS].reverse().find((value) => value < current - 0.001);
  return next ?? current;
}
