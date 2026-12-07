/**
 * The desktop app's script in every page's top frame (apps/desktop/src-tauri/src/frame.js, docs/DESKTOP.md §3.1),
 * run in a page: the zoom keys go to the app only when the page's own listeners leave them alone.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const script = readFileSync(fileURLToPath(new URL("../../../desktop/src-tauri/src/frame.js", import.meta.url)), "utf8");

type Page = Window & typeof globalThis & { eval(code: string): unknown; __TAURI__?: unknown; __ENSEMBLE_DESKTOP__?: unknown };

function page(platform: "macos" | "windows" | "linux") {
  const dom = new JSDOM("<!doctype html><html><body><input id=field></body></html>", { url: "http://127.0.0.1:4321/today", runScripts: "outside-only" });
  const win = dom.window as unknown as Page;
  const zooms: string[] = [];
  win.__ENSEMBLE_DESKTOP__ = { platform, titleBar: platform === "macos" ? "overlay" : "custom" };
  win.__TAURI__ = { core: { invoke: (command: string, args?: { change?: string }) => {
    if (command === "zoom") zooms.push(args?.change ?? "");
    return Promise.resolve();
  } } };
  win.eval(script);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
  async function press(init: KeyboardEventInit, target: EventTarget = win.document.body) {
    zooms.length = 0;
    target.dispatchEvent(new win.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
    await settle();
    return [...zooms];
  }
  async function wheel(init: WheelEventInit, target: EventTarget = win.document.body) {
    zooms.length = 0;
    const event = new win.WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    await settle();
    return { zooms: [...zooms], prevented: event.defaultPrevented };
  }
  return { win, press, wheel };
}

test("Windows and Linux: Ctrl with =, +, - or 0 zooms a step, wherever the focus is", async () => {
  for (const platform of ["windows", "linux"] as const) {
    const { win, press } = page(platform);
    assert.deepEqual(await press({ key: "=", code: "Equal", ctrlKey: true }), ["in"], platform);
    assert.deepEqual(await press({ key: "+", code: "Equal", ctrlKey: true, shiftKey: true }), ["in"]);
    assert.deepEqual(await press({ key: "+", code: "NumpadAdd", ctrlKey: true }), ["in"]);
    assert.deepEqual(await press({ key: "-", code: "Minus", ctrlKey: true }), ["out"]);
    assert.deepEqual(await press({ key: "-", code: "NumpadSubtract", ctrlKey: true }), ["out"]);
    assert.deepEqual(await press({ key: "0", code: "Digit0", ctrlKey: true }), ["reset"]);
    assert.deepEqual(await press({ key: "=", code: "Equal", ctrlKey: true }, win.document.getElementById("field")!), ["in"], "in a text field too");
  }
});

test("the key as typed: Ctrl+Insert stays Copy, and other keys and modifiers are not zoom", async () => {
  const { press } = page("windows");
  assert.deepEqual(await press({ key: "Insert", code: "Numpad0", ctrlKey: true }), [], "the keypad's 0 with Num Lock off");
  assert.deepEqual(await press({ key: "ß", code: "Minus", ctrlKey: true }), [], "a German layout's ß");
  assert.deepEqual(await press({ key: ")", code: "Digit0", ctrlKey: true, shiftKey: true }), []);
  assert.deepEqual(await press({ key: "0", code: "Digit0", ctrlKey: true, shiftKey: true }), [], "0 with Shift is not a reset");
  assert.deepEqual(await press({ key: "=", code: "Equal", ctrlKey: true, altKey: true }), []);
  assert.deepEqual(await press({ key: "=", code: "Equal", metaKey: true }), []);
  assert.deepEqual(await press({ key: "=", code: "Equal" }), []);
  assert.deepEqual(await press({ key: "=", code: "Equal", ctrlKey: true, isComposing: true }), []);
});

test("a page's own listeners come first: one that takes the key keeps it, even on the window after the script", async () => {
  const { win, press } = page("windows");
  // Code's font size (components/code/ide-chrome.tsx): Ctrl+Shift with = or -, on the window, in the bubble phase.
  const seen: string[] = [];
  const ide = (event: KeyboardEvent) => {
    if (event.defaultPrevented || !event.ctrlKey || !event.shiftKey) return;
    if (event.key === "+" || event.key === "_") {
      event.preventDefault();
      seen.push(event.key);
    }
  };
  win.addEventListener("keydown", ide);
  assert.deepEqual(await press({ key: "+", code: "Equal", ctrlKey: true, shiftKey: true }), [], "Code's font grows; the window does not zoom");
  assert.deepEqual(await press({ key: "_", code: "Minus", ctrlKey: true, shiftKey: true }), []);
  assert.deepEqual(seen, ["+", "_"]);
  assert.deepEqual(await press({ key: "=", code: "Equal", ctrlKey: true }), ["in"], "a key the page leaves alone still zooms");
  win.removeEventListener("keydown", ide);
  // An element's own handler (a diagram that zooms itself).
  const field = win.document.getElementById("field")!;
  field.addEventListener("keydown", (event) => event.preventDefault());
  assert.deepEqual(await press({ key: "-", code: "Minus", ctrlKey: true }, field), []);
});

test("macOS: the View menu answers Cmd =, - and 0; the script takes + and the Shift forms", async () => {
  const { press } = page("macos");
  assert.deepEqual(await press({ key: "=", code: "Equal", metaKey: true }), [], "the menu's");
  assert.deepEqual(await press({ key: "-", code: "Minus", metaKey: true }), []);
  assert.deepEqual(await press({ key: "0", code: "Digit0", metaKey: true }), []);
  // A German keyboard types = with Shift and 0, which the menu does not answer: the script does (the app counts one
  // step should both, `same_press`).
  assert.deepEqual(await press({ key: "=", code: "Digit0", metaKey: true, shiftKey: true }), ["in"], "German Cmd =");
  assert.deepEqual(await press({ key: "0", code: "Digit0", metaKey: true, shiftKey: true }), [], "never a reset for that key");
  assert.deepEqual(await press({ key: "+", code: "BracketRight", metaKey: true }), ["in"], "German Cmd +, a key of its own");
  assert.deepEqual(await press({ key: "-", code: "Slash", metaKey: true }), [], "German Cmd -: the menu's");
  assert.deepEqual(await press({ key: "+", code: "Equal", metaKey: true, shiftKey: true }), ["in"]);
  assert.deepEqual(await press({ key: "+", code: "NumpadAdd", metaKey: true }), ["in"]);
  assert.deepEqual(await press({ key: "_", code: "Minus", metaKey: true, shiftKey: true }), ["out"]);
  assert.deepEqual(await press({ key: "+", code: "Equal", ctrlKey: true, shiftKey: true }), [], "Ctrl is not the Mac's shortcut");
});

test("Ctrl with the wheel steps once a notch adds up, after the page's own elements", async () => {
  const { win, wheel } = page("linux");
  const up = await wheel({ deltaY: -100, ctrlKey: true });
  assert.deepEqual(up, { zooms: ["in"], prevented: true });
  await new Promise((resolve) => setTimeout(resolve, 130));
  assert.deepEqual((await wheel({ deltaY: 100, ctrlKey: true })).zooms, ["out"]);
  assert.deepEqual(await wheel({ deltaY: 100 }), { zooms: [], prevented: false }, "a plain scroll");
  const canvas = win.document.getElementById("field")!;
  canvas.addEventListener("wheel", (event) => event.preventDefault());
  await new Promise((resolve) => setTimeout(resolve, 130));
  assert.deepEqual((await wheel({ deltaY: -100, ctrlKey: true }, canvas)).zooms, [], "the canvas zooms itself");
});
