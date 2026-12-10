import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createFreedraw } from "./element";
import { InkOverlay } from "./overlay";
import { strokeSvgPath } from "@ensemble/drawing";

(globalThis as { React?: typeof React }).React = React;

const element = createFreedraw({
  points: [{ x: 10, y: 10 }, { x: 40, y: 18 }, { x: 70, y: 12 }],
  pressures: [0.3, 0.6, 0.4],
  simulatePressure: false,
  strokeColor: "#1e1e1e",
  strokeWidth: 0.5,
  opacity: 100,
  index: "a0",
});

test("the overlay draws strokes on its own through a transform, with no ink layer around it", () => {
  const html = renderToStaticMarkup(<InkOverlay elements={[element]} transform="translate(5 6) scale(2)" />);
  assert.ok(html.includes('<g transform="translate(5 6) scale(2)">'));
  assert.ok(html.includes(`d="${strokeSvgPath(element)}"`), "the same path as the layer and Excalidraw");
  assert.ok(html.includes('fill="#1e1e1e"'));
});

test("strokes in progress draw without a finished end; dark pages and custom colours apply", () => {
  const finished = { ...element, lastCommittedPoint: [60, 2] as const };
  const live = renderToStaticMarkup(<InkOverlay elements={[finished]} inProgress />);
  assert.ok(live.includes(`d="${strokeSvgPath(finished, false)}"`));
  assert.notEqual(strokeSvgPath(finished, false), strokeSvgPath(finished));
  assert.ok(renderToStaticMarkup(<InkOverlay elements={[element]} scheme="dark" />).includes('fill="#d3d3d3"'));
  assert.ok(renderToStaticMarkup(<InkOverlay elements={[element]} color={() => "#ff0000"} />).includes('fill="#ff0000"'));
  assert.equal(renderToStaticMarkup(<InkOverlay elements={[{ ...element, isDeleted: true }]} />).includes("<path"), false);
});
