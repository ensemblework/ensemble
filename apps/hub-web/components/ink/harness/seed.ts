import { keyBetween } from "@ensemble/drawing";
import { type InkElement, createFreedraw, withEnsemble } from "../element";

/**
 * Handwriting-like strokes for measuring the stroke budget (`/dev/ink?view=page&strokes=N`): word-sized
 * squiggles with real pressure, laid out in lines like a written page, anchored to the writing space block
 * the way W3 anchors ink in a space. Deterministic, so runs compare.
 */

/** The page column's width at a 1280 px window, which seeded ink is drawn at. */
export const SEED_COLUMN = 680;
export const SEED_WORD_W = 46;
export const SEED_LINE_H = 34;
export const SEED_PER_LINE = 12;

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

export function seededHeight(count: number): number {
  return Math.ceil(count / SEED_PER_LINE) * SEED_LINE_H + 24;
}

export function seedHandwriting(count: number, columnWidth: number, blockId: string): InkElement[] {
  const next = random(count * 7919);
  const elements: InkElement[] = [];
  let index: string | null = null;
  for (let i = 0; i < count; i += 1) {
    const col = i % SEED_PER_LINE;
    const row = Math.floor(i / SEED_PER_LINE);
    const left = 8 + col * (SEED_WORD_W + 6) + next() * 4;
    const top = 10 + row * SEED_LINE_H;
    // A word written with a 240 Hz Pencil read through coalesced events: about 100 to 150 points.
    const n = 90 + Math.floor(next() * 60);
    const waves = 2 + next() * 3;
    const points = Array.from({ length: n }, (_, k) => {
      const t = k / (n - 1);
      return { x: left + t * (SEED_WORD_W - 6) + Math.sin(t * Math.PI * 2 * waves) * 3, y: top + 9 + Math.cos(t * Math.PI * 2 * waves) * (5 + next() * 3) };
    });
    const pressures = points.map((_, k) => 0.25 + 0.35 * Math.sin((Math.PI * k) / (n - 1)));
    index = keyBetween(index, null);
    const element = createFreedraw({ points, pressures, simulatePressure: false, strokeColor: "#1e1e1e", strokeWidth: 0.5, opacity: 100, index });
    elements.push(withEnsemble(element, { anchor: { kind: "block", id: blockId }, w: columnWidth, at: { x: element.x, y: element.y } }));
  }
  return elements;
}
