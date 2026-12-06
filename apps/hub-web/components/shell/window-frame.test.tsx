/**
 * The desktop window without an OS title bar (docs/DESKTOP.md §3.1). The Hub draws the window's top row
 * only when the app says it is frameless: browsers and desktop builds with the OS title bar are unchanged.
 */
import "../ui-test-dom.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { frameOf, TITLE_BAR_BOOT, windowFrame } from "@/lib/window-frame";
import { useTitleRow, WindowFrameChrome } from "./window-frame";

type Call = [string, Record<string, unknown> | undefined];
type TestWindow = Window & { __ENSEMBLE_DESKTOP__?: Record<string, unknown>; __TAURI__?: unknown };

const css = readFileSync(join(fileURLToPath(new URL(".", import.meta.url)), "window-frame.css"), "utf8");

// jsdom has no layout: every observed element counts as on screen once it is in the document.
class FakeResizeObserver {
  constructor(private callback: () => void) {}
  observe() { this.callback(); }
  disconnect() {}
}
Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, writable: true, value: FakeResizeObserver });
Object.defineProperty(window.HTMLElement.prototype, "getClientRects", { configurable: true, value() { return this.isConnected ? [{}] : []; } });
window.HTMLElement.prototype.getBoundingClientRect = function () {
  const height = this.isConnected ? 43 : 0;
  return { x: 1100, y: 0, left: 1100, top: 0, right: 1146, bottom: height, width: 46, height, toJSON() { return this; } } as DOMRect;
};

function desktop(info: Record<string, unknown> | null, answers: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const win = window as TestWindow;
  if (info) {
    win.__ENSEMBLE_DESKTOP__ = info;
    win.__TAURI__ = { core: { invoke: (command: string, args?: Record<string, unknown>) => { calls.push([command, args]); return Promise.resolve(answers[command] ?? null); } } };
  } else {
    delete win.__ENSEMBLE_DESKTOP__;
    delete win.__TAURI__;
  }
  return calls;
}

function reset() {
  desktop(null);
  const root = document.documentElement;
  for (const name of ["data-title-bar", "data-title-bar-os", "data-window-fullscreen"]) root.removeAttribute(name);
}

async function render(node: Parameters<ReturnType<typeof createRoot>["render"]>[0]) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  return { host, unmount: async () => { await act(async () => root.unmount()); host.remove(); } };
}

test("only a frameless desktop window reports a frame", () => {
  assert.deepEqual(frameOf({ titleBar: "overlay", platform: "macos" }, true), { titleBar: "overlay", os: "macos" });
  assert.deepEqual(frameOf({ titleBar: "custom", platform: "windows" }, true), { titleBar: "custom", os: "windows" });
  assert.deepEqual(frameOf({ titleBar: "custom", platform: "linux" }, true), { titleBar: "custom", os: "linux" });
  // A desktop build with the OS title bar sends no titleBar.
  assert.equal(frameOf({ platform: "windows", version: "0.9.3" } as never, true), null);
  assert.equal(frameOf({ titleBar: null, platform: "linux" }, true), null);
  assert.equal(frameOf({ titleBar: "overlay", platform: "windows" }, true), null);
  assert.equal(frameOf({ titleBar: "custom", platform: "macos" }, true), null);
  assert.equal(frameOf({ titleBar: "custom", platform: "freebsd" }, true), null);
  // Without the app's bridge nothing can move the window, so nothing is drawn for it.
  assert.equal(frameOf({ titleBar: "custom", platform: "windows" }, false), null);
  assert.equal(frameOf(undefined, true), null);
});

test("the boot script marks <html> before the first paint, and only in a frameless window", () => {
  for (const [info, expected] of [
    [null, [null, null]],
    [{ version: "0.9.3", platform: "windows", mode: "account" }, [null, null]],
    [{ titleBar: "overlay", platform: "macos" }, ["overlay", "macos"]],
    [{ titleBar: "custom", platform: "linux" }, ["custom", "linux"]],
  ] as const) {
    reset();
    desktop(info as Record<string, unknown> | null);
    new Function(TITLE_BAR_BOOT)();
    const root = document.documentElement;
    assert.deepEqual([root.getAttribute("data-title-bar"), root.getAttribute("data-title-bar-os")], expected, JSON.stringify(info));
    assert.deepEqual(windowFrame() && [windowFrame()!.titleBar, windowFrame()!.os], expected[0] ? expected : null);
  }
  reset();
});

function Bar() {
  const row = useTitleRow<HTMLElement>();
  return createElement("header", { ...row, className: "topbar" }, createElement("button", { type: "button" }, "Bell"));
}

test("in a browser and an older desktop build, nothing changes", async () => {
  for (const info of [null, { version: "0.9.3", platform: "windows", arch: "x86_64", mode: "account" }]) {
    reset();
    desktop(info);
    const { host, unmount } = await render(createElement("div", null, createElement(Bar), createElement(WindowFrameChrome)));
    assert.equal(host.querySelector("[data-tauri-drag-region]"), null);
    assert.equal(host.querySelector(".window-controls"), null);
    assert.equal(host.querySelector(".window-drag-strip"), null);
    await unmount();
  }
  reset();
});

test("Windows: the top bar moves the window and the window's buttons call the app", async () => {
  reset();
  const calls = desktop({ titleBar: "custom", platform: "windows" }, { "plugin:window|is_maximized": true });
  const { host, unmount } = await render(createElement("div", null, createElement(Bar), createElement(WindowFrameChrome)));
  assert.equal(host.querySelector("header")!.getAttribute("data-tauri-drag-region"), "deep");
  // The top bar is the window's top row, so no extra strip.
  assert.equal(host.querySelector(".window-drag-strip"), null);
  const controls = host.querySelector(".window-controls")!;
  assert.equal(controls.getAttribute("data-os"), "windows");
  const labels = [...controls.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"));
  assert.deepEqual(labels, ["Ensemble menu", "Minimize", "Restore", "Close"], "a maximised window offers Restore");
  for (const button of controls.querySelectorAll("button")) assert.equal(button.tabIndex, -1);
  calls.length = 0;
  await act(async () => {
    for (const button of controls.querySelectorAll("button")) button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  assert.deepEqual(calls.map(([command]) => command), ["app_menu", "plugin:window|minimize", "plugin:window|toggle_maximize", "plugin:window|close"]);
  assert.deepEqual(calls[0]![1], { x: 1100, y: 43 }, "the menu opens under its button");
  await unmount();
  reset();
});

test("a screen without a top row still moves the window; macOS draws no buttons of its own", async () => {
  reset();
  desktop({ titleBar: "overlay", platform: "macos" }, { "plugin:window|is_fullscreen": true });
  document.documentElement.setAttribute("data-title-bar", "overlay");
  const { host, unmount } = await render(createElement(WindowFrameChrome));
  assert.ok(host.querySelector(".window-drag-strip[data-tauri-drag-region]"));
  assert.equal(host.querySelector(".window-controls"), null);
  assert.ok(document.documentElement.hasAttribute("data-window-fullscreen"), "full screen hides the traffic lights and their room");
  await unmount();
  assert.equal(document.documentElement.hasAttribute("data-window-fullscreen"), false);
  reset();
});

test("every layout rule waits for the frameless window", () => {
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").split("}").map((rule) => rule.split("{")[0]!.trim()).filter(Boolean);
  for (const rule of rules) {
    for (const selector of rule.split(/,(?![^(]*\))/).map((part) => part.trim())) {
      if (selector.startsWith("html[data-title-bar")) continue;
      // Outside the frame only the frame's own parts are styled; they are drawn only in it.
      assert.match(selector, /^(:root|\.window-drag-strip|\.titlebar-strip|\.window-controls?\b)/, selector);
    }
  }
  assert.match(css, /:root \{ --titlebar-h: 44px; --window-controls-w: 0px; \}/);
});
