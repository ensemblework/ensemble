/**
 * The desktop window without an OS title bar (docs/DESKTOP.md §3.1). The Hub draws the window's top row
 * only when the app says it is frameless: browsers and desktop builds with the OS title bar are unchanged.
 */
import "../ui-test-dom.js";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { frameOf, TITLE_BAR_BOOT, windowFrame } from "@/lib/window-frame";
import { browserFullscreenAllowed, requestDocumentFullscreen } from "@/lib/fullscreen";
import { useTitleRow, WindowFrameChrome } from "./window-frame";

type Call = [string, Record<string, unknown> | undefined];
type TestWindow = Window & { __ENSEMBLE_DESKTOP__?: Record<string, unknown>; __TAURI__?: unknown };

const here = fileURLToPath(new URL(".", import.meta.url));
const web = join(here, "../..");
const css = readFileSync(join(here, "window-frame.css"), "utf8");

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
  for (const name of ["--title-room", "--window-zoom"]) root.style.removeProperty(name);
  delete (window as TestWindow & { __ensembleWindowState?: unknown }).__ensembleWindowState;
}

// The app's script in every page (src-tauri/src/window-state.js), and what the app tells it.
const stateScript = readFileSync(join(web, "../desktop/src-tauri/src/window-state.js"), "utf8");
function runStateScript() {
  new Function("window", "document", "MutationObserver", "CustomEvent", stateScript)(window, document, window.MutationObserver, window.CustomEvent);
}
type Told = { zoom: number; fullscreen: boolean; maximized: boolean; room: number };
async function tell(state: Told) {
  await act(async () => { (window as unknown as { __ensembleWindowState: (state: Told) => void }).__ensembleWindowState(state); });
}
async function settle(ms = 200) {
  await act(async () => { await new Promise((done) => setTimeout(done, ms)); });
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
  // An older desktop build tells the page nothing: it asks the window.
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

test("macOS at 150%: in and out of full screen, the page takes the app's word, and gives the lights their room back", async () => {
  reset();
  // The window would still say "full screen" while macOS animates out of it: the page never asks.
  const calls = desktop({ titleBar: "overlay", platform: "macos" }, { "plugin:window|is_fullscreen": true });
  document.documentElement.setAttribute("data-title-bar", "overlay");
  runStateScript();
  const root = document.documentElement;
  await tell({ zoom: 150, fullscreen: false, maximized: false, room: 62 });
  const { unmount } = await render(createElement("div", null, createElement(Bar), createElement(WindowFrameChrome)));
  assert.equal(root.style.getPropertyValue("--title-room"), "62px");
  assert.equal(root.style.getPropertyValue("--window-zoom"), "1.5");
  assert.equal(root.hasAttribute("data-window-fullscreen"), false);
  await tell({ zoom: 150, fullscreen: true, maximized: false, room: 62 });
  assert.ok(root.hasAttribute("data-window-fullscreen"), "full screen: no lights, no room for them");
  await tell({ zoom: 150, fullscreen: false, maximized: false, room: 62 });
  // The resize that ends the way out of full screen comes late; it changes nothing now.
  await act(async () => { window.dispatchEvent(new window.Event("resize")); });
  await settle();
  assert.equal(root.hasAttribute("data-window-fullscreen"), false, "out of full screen: the top bar starts after the lights again");
  assert.equal(root.style.getPropertyValue("--title-room"), "62px");
  assert.deepEqual(calls.filter(([command]) => command.startsWith("plugin:window|is_")), [], "the page asks the window nothing");
  await unmount();
  assert.equal(root.hasAttribute("data-window-fullscreen"), false);
  reset();
});

test("Windows at 150%: maximised, restored and full screen as the app says", async () => {
  reset();
  const calls = desktop({ titleBar: "custom", platform: "windows" }, { "plugin:window|is_maximized": false });
  runStateScript();
  await tell({ zoom: 150, fullscreen: false, maximized: true, room: 62 });
  const { host, unmount } = await render(createElement("div", null, createElement(Bar), createElement(WindowFrameChrome)));
  const labels = () => [...host.querySelectorAll(".window-controls button")].map((button) => button.getAttribute("aria-label"));
  assert.deepEqual(labels(), ["Ensemble menu", "Minimize", "Restore", "Close"]);
  await tell({ zoom: 150, fullscreen: false, maximized: false, room: 62 });
  assert.deepEqual(labels(), ["Ensemble menu", "Minimize", "Maximize", "Close"]);
  await tell({ zoom: 150, fullscreen: true, maximized: false, room: 62 });
  assert.equal(document.documentElement.hasAttribute("data-window-fullscreen"), false, "the window's buttons stay over the top: so does the title row");
  await act(async () => { window.dispatchEvent(new window.Event("resize")); });
  await settle();
  assert.deepEqual(calls.filter(([command]) => command.startsWith("plugin:window|is_")), []);
  await unmount();
  reset();
});

test("a screen without a top row still moves the window; macOS draws no buttons of its own", async () => {
  reset();
  // An older desktop build tells the page nothing: it asks the window, and again when the window gets the focus.
  const answers: Record<string, unknown> = { "plugin:window|is_fullscreen": true };
  desktop({ titleBar: "overlay", platform: "macos" }, answers);
  document.documentElement.setAttribute("data-title-bar", "overlay");
  const { host, unmount } = await render(createElement(WindowFrameChrome));
  assert.ok(host.querySelector(".window-drag-strip[data-tauri-drag-region]"));
  assert.equal(host.querySelector(".window-controls"), null);
  assert.ok(document.documentElement.hasAttribute("data-window-fullscreen"), "full screen hides the traffic lights and their room");
  answers["plugin:window|is_fullscreen"] = false;
  await act(async () => { window.dispatchEvent(new window.Event("focus")); });
  await settle(10);
  assert.equal(document.documentElement.hasAttribute("data-window-fullscreen"), false, "out of full screen by the time it has the focus");
  answers["plugin:window|is_fullscreen"] = true;
  await act(async () => { window.dispatchEvent(new window.Event("focus")); });
  await settle(10);
  assert.ok(document.documentElement.hasAttribute("data-window-fullscreen"));
  await unmount();
  assert.equal(document.documentElement.hasAttribute("data-window-fullscreen"), false);
  reset();
});

test("every layout rule waits for the frameless window", () => {
  // A media query only narrows its rules: its own selectors are the ones checked.
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@media[^{]*\{/g, "").split("}").map((rule) => rule.split("{")[0]!.trim()).filter(Boolean);
  for (const rule of rules) {
    for (const selector of rule.split(/,(?![^(]*\))/).map((part) => part.trim())) {
      if (selector.startsWith("html[data-title-bar")) continue;
      // Outside the frame only the frame's own parts are styled; they are drawn only in it.
      assert.match(selector, /^(:root|\.window-drag-strip|\.window-band|\.titlebar-strip|\.window-controls?\b)/, selector);
    }
  }
  assert.match(css, /:root \{ --titlebar-h: 44px; --window-controls-w: 0px; \}/);
});

test("macOS: the title row zooms with the page, and the room for the traffic lights is the app's", () => {
  // The app moves the lights with the zoom (src-tauri/src/lights.rs) and says how much room they take.
  assert.doesNotMatch(css, /--title-zoom|--title-scale|transform/, "nothing scales the title row back");
  assert.match(css, /html\[data-title-bar="overlay"\]:not\(\[data-window-fullscreen\]\) \.topbar \{ padding-left: var\(--title-room, 80px\); \}/);
  assert.match(css, /\.app-sidebar:not\(\.sidebar-mobile\) \{ width: max\(56px, var\(--title-room, 80px\)\); \}/);
  assert.doesNotMatch(css, /:root[^}]*--titlebar-h: calc/, "the row is 44px of the page at every level");
});

test("Windows and Linux: zoomed out, the title row and the window's buttons keep 32px on screen", () => {
  assert.match(css, /html\[data-title-bar="custom"\] \{ --titlebar-h: max\(44px, calc\(32px \/ var\(--window-zoom, 1\)\)\); --window-control: max\(32px, calc\(32px \/ var\(--window-zoom, 1\)\)\); \}/);
  assert.match(css, /html\[data-title-bar="custom"\] \.topbar \{ height: var\(--titlebar-h\); \}/);
  assert.match(css, /\.window-controls\[data-os="windows"\] \.window-control \{ width: max\(46px, var\(--window-control, 46px\)\);/);
  assert.match(css, /\.window-controls\[data-os="linux"\] \.window-control \{ width: var\(--window-control, 32px\); height: var\(--window-control, 32px\);/);
});

/*
 * Every fixed layer that covers the window's top edge, found in the source. A layer whose own controls
 * reach the top corners carries `data-window-layer` (window-frame.css moves it below the title row and
 * the frame draws a band there); the rest say why they need not. A new layer fails here until it is listed.
 */
const WINDOW_LAYERS: Record<string, string[]> = {
  "components/files/file-screen.tsx": ["components/files/file-screen.tsx"],
  "components/files/viewers/present.tsx": ["components/files/viewers/present.tsx"],
  "components/runs/run-preview.tsx": ["components/runs/run-preview.tsx"],
  "components/code/run-code.tsx": ["components/code/run-code.tsx"],
  "components/code/ide-chrome.tsx#code-frame": ["components/code/ide-chrome.tsx", "components/code/ide-theme.tsx"],
  "components/plots/focus-editor.tsx": ["components/plots/focus-editor.tsx"],
  "components/pages/page-focus.tsx": ["components/pages/note-page.tsx", "components/task/task-page.tsx"],
  "components/context/graph.tsx": ["components/context/graph.tsx"],
  "components/active-place-gate.tsx": ["components/active-place-gate.tsx"],
  ".diagram-stage.is-focus": ["components/diagrams/editor.tsx"],
  // The navigation drawer: a phone's, and the desktop app's when the zoom makes the page narrow.
  "app/(hub)/layout.tsx": ["app/(hub)/layout.tsx"],
};
const NOT_LAYERS: Record<string, string> = {
  "components/code/ide-chrome.tsx#Keyboard shortcuts": "a dialog centred on a backdrop; the window's buttons stay above the backdrop",
  "components/features/tour.tsx": "a dialog centred on a backdrop",
  "components/files/files-screen.tsx": "the drop overlay takes no pointer",
  "components/pages/pages-panel.tsx": "the phone sheet; on a computer the panel is a column (window-frame.css)",
  "components/plots/plot-dialog.tsx": "a dialog below the top of a backdrop",
  "components/settings/modal.tsx": "a dialog centred on a backdrop",
  "components/sharing/people.tsx": "the following outline takes no pointer",
  "components/shell/command-palette.tsx": "dialogs below the top of a backdrop",
  "components/shell/quick-capture.tsx": "a dialog below the top of a backdrop",
  "components/ui.tsx": "the shared dialog, below the top of its backdrop",
  ".comment-overlay": "a click catcher with nothing in it",
  ".peek-scrim": "a backdrop",
  ".ask-launcher": "the assistant's bubble, along the bottom or right edge below the top bar",
  ".pages-panel[data-sheet]": "the phone sheet",
  ".cm-sheet-layer": "the context menu's phone sheet",
  ".desk-drag-ghost": "follows the pointer while dragging a tile",
  ".desk-resize-outline": "an outline while resizing a tile",
  ".bdg-layer": "the board's drag layer takes no pointer",
  ".m-splash": "the opening splash takes no pointer",
  ".guided-tour": "the tour's card is centred",
  ".notification-overlay": "the bell's click catcher with its panel below the top bar",
  ".window-drag-strip": "the frame's own",
  ".window-band": "the frame's own",
  ".window-controls": "the frame's own",
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name.startsWith(".next")) return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : [path];
  });
}

function fixedTopLayers(): string[] {
  const found: string[] = [];
  const files = [...sourceFiles(join(web, "app")), ...sourceFiles(join(web, "components"))];
  for (const file of files.filter((name) => /\.tsx?$/.test(name) && !/\.test\./.test(name))) {
    const name = relative(web, file);
    const lines = readFileSync(file, "utf8").split("\n");
    // A file with layers of both kinds names each by a word on its line: `file#word`.
    const named = [...Object.keys(WINDOW_LAYERS), ...Object.keys(NOT_LAYERS)].filter((key) => key.startsWith(`${name}#`));
    for (const line of lines.filter((text) => /\bfixed (?:[^"`']*? )?(?:inset-0|inset-y-0|top-0)\b/.test(text))) {
      found.push(named.find((key) => line.includes(key.slice(name.length + 1))) ?? name);
    }
  }
  for (const file of files.filter((name) => name.endsWith(".css"))) {
    const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const rule of text.split("}")) {
      const [selector = "", body = ""] = rule.split("{").slice(-2);
      if (/position:\s*fixed/.test(body) && /(?:^|;)\s*(?:inset|top):\s*0\s*(?:;|$)/m.test(body)) found.push(selector.trim());
    }
  }
  return [...new Set(found)];
}

test("every fixed layer over the window's top edge is a window layer or says why not", () => {
  const found = fixedTopLayers();
  assert.ok(found.length >= 20, "the scan finds the layers");
  for (const layer of found) assert.ok(layer in WINDOW_LAYERS || layer in NOT_LAYERS, `${layer} covers the top of the window: give it data-window-layer (WINDOW_LAYERS) or say why not (NOT_LAYERS)`);
  for (const listed of [...Object.keys(WINDOW_LAYERS), ...Object.keys(NOT_LAYERS)]) assert.ok(found.includes(listed), `${listed} is listed but no longer found`);
  for (const [layer, files] of Object.entries(WINDOW_LAYERS)) {
    assert.ok(files.some((file) => /data-window-layer/.test(readFileSync(join(web, file), "utf8"))), `${layer} carries data-window-layer`);
  }
});

test("a layer that fills the window gets the band that moves it, and starts below it, with nothing watching the page", async () => {
  reset();
  desktop({ titleBar: "custom", platform: "linux" });
  const watched: unknown[] = [];
  const RealObserver = globalThis.MutationObserver;
  Object.defineProperty(globalThis, "MutationObserver", { configurable: true, writable: true, value: class { constructor() { watched.push(1); } observe() {} disconnect() {} takeRecords() { return []; } } });
  try {
    const { host, unmount } = await render(createElement("div", null, createElement(Bar), createElement(WindowFrameChrome)));
    assert.ok(host.querySelector(".window-band[data-tauri-drag-region]"), "the band is there for the stylesheet to show");
    assert.equal(watched.length, 0, "no observer runs on every change to the page");
    await unmount();
  } finally {
    Object.defineProperty(globalThis, "MutationObserver", { configurable: true, writable: true, value: RealObserver });
  }
  reset();
  assert.match(css, /\.window-band \{ display: none;/);
  assert.match(css, /html\[data-title-bar\]:not\(\[data-window-fullscreen\]\):has\(\[data-window-layer\]\) \.window-band \{ display: block; \}/);
  assert.match(css, /html\[data-title-bar\]:not\(\[data-window-fullscreen\]\) \[data-window-layer\] \{ top: var\(--titlebar-h\); \}/);
  // The connection notice (app/(hub)/layout.tsx) stays above the band.
  assert.match(css, /html\[data-title-bar\] \[data-motion-slot="net\.connection"\] \{ z-index: 2295; \}/);
  assert.match(readFileSync(join(web, "app/(hub)/layout.tsx"), "utf8"), /data-motion-slot="net\.connection"/);
});

test("the Activity panel inside the top bar does not move the window", () => {
  assert.match(readFileSync(join(web, "components/shell/activity-panel.tsx"), "utf8"), /data-activity-panel data-tauri-drag-region="false"/);
});

test("the desktop app on Linux never asks for the browser's full screen, which stops WebKitGTK", async () => {
  let asked = 0;
  Object.defineProperty(document.documentElement, "requestFullscreen", { configurable: true, value: async () => { asked += 1; } });
  Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
  try {
    for (const [info, allowed] of [[null, true], [{ platform: "windows", titleBar: "custom" }, true], [{ platform: "macos" }, true], [{ platform: "linux", titleBar: "custom" }, false], [{ platform: "linux", version: "0.9.3" }, false]] as const) {
      reset();
      desktop(info as Record<string, unknown> | null);
      assert.equal(browserFullscreenAllowed(), allowed, JSON.stringify(info));
      asked = 0;
      assert.equal(await requestDocumentFullscreen(), allowed, JSON.stringify(info));
      assert.equal(asked, allowed ? 1 : 0);
    }
  } finally {
    delete (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen;
    reset();
  }
});
