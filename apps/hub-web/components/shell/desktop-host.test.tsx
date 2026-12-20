import assert from "node:assert/strict";
import test from "node:test";
import type { ToastOptions } from "@/lib/toast-bus";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { desktopHub, ZoomLevel } from "./desktop-host";

(globalThis as { React?: typeof React }).React = React;

function setup(where = { pathname: "/today", search: "", hash: "" }, nodes = true, platform: string | null = "macos") {
  const pushed: string[] = [];
  const toasts: Array<[string, ToastOptions | undefined]> = [];
  const revealed: number[] = [];
  let reveal: "shown" | "missing" | "failed" = "shown";
  const zoomed: number[] = [];
  const hub = desktopHub({ push: (href) => pushed.push(href), where: () => where, nodes, toast: (text, options) => toasts.push([text, options]), reveal: async (id) => { revealed.push(id); return reveal; }, platform, zoom: (level) => zoomed.push(level) });
  return { hub, pushed, toasts, revealed, zoomed, revealWith: (next: typeof reveal) => { reveal = next; } };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("openNode: a Node page goes to the Nodes tab through the router, keeping the Hub's own keys", () => {
  const { hub, pushed } = setup({ pathname: "/today", search: "?peek=t1", hash: "" });
  assert.equal(hub.openNode("/r/abc?embed=ensemble&theme=dark#m-2"), true);
  assert.deepEqual(pushed, ["/nodes/r/abc?peek=t1#m-2"], "the peek stays open");
  assert.equal(hub.openNode("/settings?embed=ensemble"), true);
  assert.equal(pushed[1], "/settings?tab=nodes&peek=t1");
});

test("openNode: the page already shown is left alone; anything that is not a Node path is refused", () => {
  const { hub, pushed } = setup({ pathname: "/nodes/r/abc", search: "", hash: "" });
  assert.equal(hub.openNode("/r/abc?embed=ensemble"), true);
  assert.deepEqual(pushed, []);
  for (const bad of ["//evil.example/r", "https://evil.example/r", "r/abc", "/r\\abc", "/r/\u0000", `/${"x".repeat(2100)}`, 42, null, undefined, { path: "/r" }]) {
    assert.equal(hub.openNode(bad), false, String(bad));
  }
  assert.deepEqual(pushed, []);
  assert.equal(setup(undefined, false).hub.openNode("/r/abc"), false, "local-only has no Nodes tab");
});

test("downloaded: a saved file says where, with a button that shows it; a failure says so", async () => {
  const { hub, toasts, revealed, revealWith } = setup();
  assert.equal(hub.downloaded({ id: 3, name: "figure.png", folder: "Downloads", ok: true }), true);
  const [text, options] = toasts[0];
  assert.equal(text, "Saved figure.png to Downloads");
  assert.equal(options?.tone, "ok");
  assert.equal(options?.action?.label, "Show in Finder");
  options?.action?.run();
  await settle();
  assert.deepEqual(revealed, [3]);
  assert.equal(toasts.length, 1, "shown: nothing more to say");
  revealWith("missing");
  options?.action?.run();
  await settle();
  assert.deepEqual(toasts[1], ["Could not find figure.png", { tone: "error" }], "moved or renamed since");
  revealWith("failed");
  options?.action?.run();
  await settle();
  assert.deepEqual(toasts[2], ["Could not show figure.png", { tone: "error" }]);
  assert.equal(hub.downloaded({ id: null, name: "notes.md", ok: false }), true);
  assert.deepEqual(toasts[3], ["Could not save notes.md", { tone: "error" }]);
  assert.equal(setup(undefined, true, "windows").hub.downloaded({ id: 1, name: "a.txt", ok: true }), true);
  for (const bad of [null, "a.txt", { id: 1, name: "a.txt" }, { name: "a.txt", ok: "yes" }]) assert.equal(hub.downloaded(bad), false, JSON.stringify(bad));
});

test("downloaded: a file without a name says so plainly, and has no button", () => {
  const { hub, toasts } = setup();
  assert.equal(hub.downloaded({ id: null, name: null, ok: false }), true);
  assert.deepEqual(toasts[0], ["Could not save the file", { tone: "error" }]);
  assert.equal(hub.downloaded({ id: 4, name: null, folder: "Downloads", ok: true }), true);
  assert.deepEqual(toasts[1], ["Saved a file to Downloads", { tone: "ok" }]);
});

test("downloaded: no button without a valid number, and the name is plain text", () => {
  const { hub, toasts } = setup(undefined, true, "linux");
  hub.downloaded({ id: -1, name: "a\u0007b.txt", folder: "Téléchargements", ok: true });
  assert.deepEqual(toasts[0], ["Saved ab.txt to Téléchargements", { tone: "ok" }]);
  hub.downloaded({ id: 2, name: "c.txt", ok: true });
  assert.equal(toasts[1][1]?.action?.label, "Show in folder");
  assert.equal(toasts[1][0], "Saved c.txt to Downloads");
});

test("zoomed: the window's level shows, and the Settings control hears it; anything else is refused", () => {
  const { hub, zoomed } = setup();
  assert.equal(hub.zoomed(125), true);
  assert.equal(hub.zoomed(200), true, "at the bound the level still shows");
  assert.equal(hub.zoomed(200), true);
  assert.deepEqual(zoomed, [125, 200, 200]);
  for (const bad of [300, 10, 124.5, "125", null]) assert.equal(hub.zoomed(bad), false, String(bad));
  assert.deepEqual(zoomed, [125, 200, 200]);
});

test("the zoom label keeps one size at every level", () => {
  assert.match(renderToStaticMarkup(createElement(ZoomLevel, { level: 200 })), /scale\(0\.5000\)/);
  assert.match(renderToStaticMarkup(createElement(ZoomLevel, { level: 50 })), /scale\(2\.0000\)/);
  assert.match(renderToStaticMarkup(createElement(ZoomLevel, { level: 125 })), />125%</);
});

test("openSettings: only keep awake, through the router", () => {
  const { hub, pushed } = setup();
  assert.equal(hub.openSettings("keep-awake"), true);
  assert.deepEqual(pushed, ["/settings?tab=account#keep-awake"]);
  assert.equal(hub.openSettings("danger"), false);
  assert.equal(hub.openSettings("toString"), false);
  assert.equal(hub.openSettings({ section: "keep-awake" }), false);
  assert.deepEqual(pushed, ["/settings?tab=account#keep-awake"]);
});
