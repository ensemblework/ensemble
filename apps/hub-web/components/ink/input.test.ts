import assert from "node:assert/strict";
import test from "node:test";
import { PenSense } from "./input";
import { DEFAULT_STYLES, HIGHLIGHTER_COLORS, PEN_COLORS, darkInk, displayColor } from "./theme";

const pen = (timeStamp = 0, buttons = 1, button = 0) => ({ pointerType: "pen", buttons, button, timeStamp });
const touch = (timeStamp = 0) => ({ pointerType: "touch", buttons: 1, button: 0, timeStamp });
const mouse = (button = 0) => ({ pointerType: "mouse", buttons: 1, button, timeStamp: 0 });

test("before a pen: mouse and touch belong to the host until Draw is on", () => {
  const sense = new PenSense();
  assert.deepEqual(sense.down(mouse(), "pen"), { action: "pass" });
  assert.deepEqual(sense.down(touch(), "pen"), { action: "pass" });
  assert.deepEqual(sense.down(mouse(), "draw"), { action: "draw", erase: false });
  assert.deepEqual(sense.down(mouse(2), "draw"), { action: "pass" }, "right button");
  assert.deepEqual(sense.down(touch(), "draw"), { action: "draw", erase: false }, "no pen yet: a finger draws in Draw mode");
  assert.equal(sense.penSeen, false);
});

test("a pen draws without a mode switch and is remembered; touch never draws after it", () => {
  const sense = new PenSense();
  assert.deepEqual(sense.down(pen(), "pen"), { action: "draw", erase: false });
  assert.equal(sense.penSeen, true);
  assert.deepEqual(sense.down(touch(5_000), "draw"), { action: "pass" }, "a finger scrolls, even in Draw mode");
  sense.fingerDraws = true;
  assert.deepEqual(sense.down(touch(5_000), "pen"), { action: "draw", erase: false }, "Draw with finger");
});

test("pen hover never starts a stroke; the eraser end erases", () => {
  const sense = new PenSense();
  assert.deepEqual(sense.down(pen(0, 0), "pen"), { action: "pass" }, "hover: no contact button");
  assert.deepEqual(sense.down(pen(0, 32, 5), "pen"), { action: "draw", erase: true });
  assert.deepEqual(sense.down(pen(0, 2, 2), "pen"), { action: "pass" }, "barrel button without contact");
});

test("palms: touches during a pen stroke and just after it are swallowed", () => {
  const sense = new PenSense(true);
  sense.fingerDraws = true;
  sense.begin("pen");
  assert.deepEqual(sense.down(touch(10), "pen"), { action: "swallow" });
  assert.equal(sense.palmGuard(10), true);
  sense.end("pen", 1_000);
  assert.deepEqual(sense.down(touch(1_200), "pen"), { action: "swallow" }, "inside the cooldown");
  assert.equal(sense.palmGuard(1_200), true);
  assert.deepEqual(sense.down(touch(1_400), "pen"), { action: "draw", erase: false }, "after the cooldown, a finger draws again when allowed");
  assert.equal(sense.palmGuard(1_400), false);
});

test("read-only mode draws nothing", () => {
  const sense = new PenSense(true);
  assert.deepEqual(sense.down(pen(), "off"), { action: "pass" });
  assert.deepEqual(sense.down(mouse(), "off"), { action: "pass" });
});

test("dark pages show Excalidraw's dark-theme colours; highlighters keep theirs", () => {
  assert.equal(darkInk("#1e1e1e"), "#d3d3d3");
  assert.equal(darkInk("#ffffff"), "#121212", "Excalidraw's dark canvas colour");
  assert.equal(darkInk("#e03131"), "#ff8383");
  assert.equal(darkInk("rgb(1 2 3)"), "rgb(1 2 3)", "unknown syntax is kept");
  assert.equal(displayColor("#1e1e1e", "light", false), "#1e1e1e");
  assert.equal(displayColor("#ffd43b", "dark", true), "#ffd43b");
  assert.equal(displayColor("#1e1e1e", "dark", false), "#d3d3d3");
});

test("palettes and defaults are Excalidraw colours", () => {
  assert.equal(PEN_COLORS[0]!.color, "#1e1e1e");
  assert.ok(PEN_COLORS.some((swatch) => swatch.color === "#1971c2"));
  assert.equal(HIGHLIGHTER_COLORS[0]!.color, "#ffd43b");
  assert.ok(DEFAULT_STYLES.highlighter.width > DEFAULT_STYLES.pen.width * 3);
});

test("Pencil types text here: a pen in pen mode is left to the system's handwriting; Draw mode still draws", () => {
  const sense = new PenSense();
  assert.equal(sense.penDraws("pen"), true);
  assert.equal(sense.penDraws("off"), false);
  sense.penTypes = true;
  assert.deepEqual(sense.down(pen(), "pen"), { action: "pass" });
  assert.equal(sense.penSeen, true, "the pen is still seen, so the tool row offers the switch back");
  assert.equal(sense.penDraws("pen"), false);
  assert.deepEqual(sense.down(pen(), "draw"), { action: "draw", erase: false }, "the host's Draw is an explicit ask to draw");
  assert.equal(sense.penDraws("draw"), true);
});
