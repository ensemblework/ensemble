import type { ArrowElement, DrawingElement, FrameElement, FreedrawElement, GenericElement, ImageElement, LinearElement, TextElement } from "./types.js";

// Elements with every field Excalidraw 0.18.1's element factories write (`element/newElement.ts` and its
// types), for tests.

function base(id: string) {
  return {
    id,
    x: 100,
    y: 200,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    fillStyle: "solid" as const,
    strokeWidth: 2,
    strokeStyle: "solid" as const,
    roundness: null,
    roughness: 1,
    opacity: 100,
    width: 80,
    height: 40,
    angle: 0,
    seed: 1_234_567,
    version: 3,
    versionNonce: 987_654_321,
    index: "a0",
    isDeleted: false,
    groupIds: [] as string[],
    frameId: null,
    boundElements: null,
    updated: 1_765_000_000_000,
    link: null,
    locked: false,
  };
}

export function rectangle(id = "rect1", changes: Partial<GenericElement> = {}): GenericElement {
  return { ...base(id), type: "rectangle", roundness: { type: 3 }, boundElements: [{ id: "arrow1", type: "arrow" }], ...changes };
}

export function text(id = "text1", changes: Partial<TextElement> = {}): TextElement {
  return {
    ...base(id),
    type: "text",
    fontSize: 20,
    fontFamily: 5,
    text: "Q3 goals",
    textAlign: "left",
    verticalAlign: "top",
    containerId: null,
    originalText: "Q3 goals",
    autoResize: true,
    lineHeight: 1.25,
    ...changes,
  };
}

export function freedraw(id = "ink1", changes: Partial<FreedrawElement> = {}): FreedrawElement {
  return {
    ...base(id),
    type: "freedraw",
    points: [
      [0, 0],
      [1.5, 2.25],
      [10, 12],
    ],
    pressures: [0.2, 0.45, 0.6],
    simulatePressure: false,
    lastCommittedPoint: [10, 12],
    ...changes,
  };
}

export function line(id = "line1", changes: Partial<LinearElement> = {}): LinearElement {
  return {
    ...base(id),
    type: "line",
    roundness: { type: 2 },
    points: [
      [0, 0],
      [80, 40],
    ],
    lastCommittedPoint: null,
    startBinding: null,
    endBinding: null,
    startArrowhead: null,
    endArrowhead: null,
    ...changes,
  };
}

export function arrow(id = "arrow1", changes: Partial<ArrowElement> = {}): ArrowElement {
  return {
    ...line(id),
    type: "arrow",
    startBinding: { elementId: "rect1", focus: 0.1, gap: 4 },
    endBinding: { elementId: "rect2", focus: -0.2, gap: 4, fixedPoint: [0.5, 1] },
    endArrowhead: "arrow",
    elbowed: false,
    ...changes,
  };
}

export function image(id = "img1", changes: Partial<ImageElement> = {}): ImageElement {
  return { ...base(id), type: "image", fileId: "a".repeat(64), status: "saved", scale: [1, 1], crop: null, ...changes };
}

export function frame(id = "frame1", changes: Partial<FrameElement> = {}): FrameElement {
  return { ...base(id), type: "frame", name: "Sketches", ...changes };
}

export const ALL_TYPES: DrawingElement[] = [rectangle(), rectangle("ell1", { type: "ellipse" } as never), rectangle("dia1", { type: "diamond" } as never), text(), freedraw(), line(), arrow(), image(), frame()];
