/**
 * The sidebar toggles only show when they can do something. Auto-collapse and a Pages panel docked on
 * the left keep the sidebar a rail, so the top bar's toggle (on a computer) and the rail's Expand
 * button are hidden then, by CSS keyed on the attributes the boot script and the shell set.
 */
import "../components/ui-test-dom.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { sidebarRailForced } from "./sidebar-rail";
import { DEFAULT_PINS, shelfPins } from "./shelf-pins";
import { usePersistentState } from "./prefs";
import { act, createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";

const root = fileURLToPath(new URL("..", import.meta.url));
const css = readFileSync(join(root, "app/globals.css"), "utf8");

test("shelf pins preserve order and an empty shelf, excluding duplicates and unknown routes", () => {
  const known = [...DEFAULT_PINS, "/code", "/shared"];
  assert.deepEqual(shelfPins(null, known), DEFAULT_PINS);
  assert.deepEqual(shelfPins([], known), []);
  assert.deepEqual(shelfPins(["/code", "/files", "/shared", "/code", "/gone", {}], known), ["/code", "/files", "/shared"]);
});

test("the drawer and the shelf observe successive pin changes in the same event", async () => {
  const key = "ensemble.shelf.pins.example";
  function Surface() {
    const [pins, setPins] = usePersistentState<string[]>(key, []);
    return createElement("button", { onClick() {
      setPins(["/files"]);
      setPins(current => [...current, "/code"]);
    } }, pins.join(","));
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(Fragment, null, createElement(Surface), createElement(Surface))));
    await act(async () => host.querySelector("button")!.click());
    assert.deepEqual([...host.querySelectorAll("button")].map(button => button.textContent), ["/files,/code", "/files,/code"]);
    assert.deepEqual(JSON.parse(window.localStorage.getItem(key)!), ["/files", "/code"]);
  } finally {
    await act(async () => root.unmount());
    window.localStorage.removeItem(key);
  }
});

test("auto-collapse, a left Pages panel or an open Code panel forces the rail; a rail you chose does not", () => {
  const html = document.createElement("html");
  assert.equal(sidebarRailForced(html), false);
  html.dataset.sidebar = "rail";
  assert.equal(sidebarRailForced(html), false, "the toggle can expand a rail you chose");
  html.dataset.sidebarAuto = "true";
  assert.equal(sidebarRailForced(html), true);
  html.dataset.sidebarAuto = "false";
  html.dataset.pagesPanel = "right";
  assert.equal(sidebarRailForced(html), false);
  html.dataset.pagesPanel = "left";
  assert.equal(sidebarRailForced(html), true);
  delete html.dataset.pagesPanel;
  html.dataset.codePanel = "open";
  assert.equal(sidebarRailForced(html), true);
  delete html.dataset.codePanel;
  assert.equal(sidebarRailForced(html), false);
});

test("the top bar toggle hides on a computer when the rail is forced, and stays on phones for the drawer", () => {
  const block = css.match(/@media \(min-width: 768px\) \{\s*([^{}]*\.topbar-sidebar-toggle[^{}]*)\{\s*display: none;\s*\}\s*\}/);
  assert.ok(block, "a min-width: 768px rule hides .topbar-sidebar-toggle");
  assert.match(block[1], /\[data-sidebar-auto="true"\]/);
  assert.match(block[1], /\[data-pages-panel="left"\]/);
  assert.match(block[1], /\[data-code-panel="open"\]/);
  const topbar = readFileSync(join(root, "components/shell/topbar.tsx"), "utf8");
  assert.match(topbar, /className="topbar-sidebar-toggle[^"]*"[^>]*aria-label="Toggle sidebar"/);
});

test("the rail's Expand button shows only for a rail you chose", () => {
  const shown = css.split("\n").filter((line) => /\.sidebar-expand \{ display: flex; \}/.test(line));
  assert.equal(shown.length, 1);
  assert.match(shown[0]!, /^html\[data-sidebar="rail"\]:not\(\[data-sidebar-auto="true"\], \[data-pages-panel="left"\]\)/);
});
