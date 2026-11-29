import assert from "node:assert/strict";
import test from "node:test";
import { stepZoom } from "./zoom";
import { looksNumeric } from "./sheet";

test("zooming from Fit steps from the scale the picture is drawn at", () => {
  // A wide picture that fits at 74%: Zoom out makes it smaller, Zoom in larger.
  assert.equal(stepZoom("fit", 0.74, -1), 0.5);
  assert.equal(stepZoom("fit", 0.74, 1), 0.75);
  assert.equal(stepZoom("fit", null, -1), 0.75, "before the picture is measured, Fit counts as 100%");
  assert.equal(stepZoom(2, 0.74, -1), 1.5);
  assert.equal(stepZoom(0.25, null, -1), 0.25, "stays at the smallest step");
});

test("numbers, and text that reads as one, are right-aligned in a sheet", () => {
  for (const value of [12, "12", "-3.5", "1,234,567", "45%", " 7 ", "+0.25"]) assert.equal(looksNumeric(value), true, String(value));
  for (const value of ["Mira", "12 apples", "1,23", "", null, true, "-", "%"]) assert.equal(looksNumeric(value), false, String(value));
});
