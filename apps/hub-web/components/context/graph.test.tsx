/** @jsxRuntime automatic */
/** @jsxImportSource react */
import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { api, type ContextItemResponse } from "@/lib/api";
import { GraphSidePanel } from "./graph";
import { GRAPH_PANEL_WIDTH, graphPanelBounds, useGraphPanelWidth } from "./graph-panel-width";

(globalThis as { React?: typeof React }).React = React;
let available = 1000;
const measurements = new Set<() => void>();
globalThis.ResizeObserver = class {
  constructor(private callback: () => void) {}
  observe() { measurements.add(this.callback); }
  unobserve() {}
  disconnect() { measurements.delete(this.callback); }
} as unknown as typeof ResizeObserver;
const rect = HTMLElement.prototype.getBoundingClientRect;
HTMLElement.prototype.getBoundingClientRect = function () {
  return this.hasAttribute("data-panel-body") ? { ...rect.call(this), width: available } : rect.call(this);
};
HTMLElement.prototype.setPointerCapture = () => {};
HTMLElement.prototype.hasPointerCapture = () => false;

const key = (node: HTMLElement, value: string) => act(async () => {
  node.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }));
});
const resize = (width: number) => act(async () => { available = width; measurements.forEach((measure) => measure()); });
const saved = () => window.localStorage.getItem(GRAPH_PANEL_WIDTH.storageKey);
const pointer = (node: HTMLElement, type: string, x: number) => act(async () => {
  const event = new MouseEvent(type, { clientX: x, button: 0, bubbles: true, cancelable: true });
  Object.defineProperty(event, "pointerId", { value: 1 });
  node.dispatchEvent(event);
});

function WidthHarness() {
  const panel = useRef<HTMLDivElement>(null);
  const size = useGraphPanelWidth(panel);
  return <div data-panel-body><div ref={panel} style={size.style}>
    {size.enabled && <div {...size.handleProps} />}
    <button onClick={size.narrower}>Narrower</button><button onClick={size.wider}>Wider</button>
  </div></div>;
}

async function mount(element: React.ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(element));
  return { host, close: async () => { await act(async () => root.unmount()); host.remove(); } };
}
const handle = (host: HTMLElement) => host.querySelector<HTMLElement>('[role="separator"]')!;

test("drawer bounds leave 240px for the canvas and cap the preferred width at 560px", () => {
  assert.deepEqual(graphPanelBounds(1400), { min: 240, max: 560 });
  assert.deepEqual(graphPanelBounds(600), { min: 240, max: 360 });
  assert.deepEqual(graphPanelBounds(471), { min: 231, max: 231 });
});

test("keyboard and button resizing persist; Home and double-click restore the default", async () => {
  available = 1000;
  window.localStorage.removeItem(GRAPH_PANEL_WIDTH.storageKey);
  const view = await mount(<WidthHarness />);
  try {
    const edge = handle(view.host);
    assert.equal(edge.getAttribute("aria-valuenow"), "320");
    assert.equal(edge.getAttribute("aria-orientation"), "vertical");
    await key(edge, "ArrowLeft");
    assert.equal(saved(), "336");
    assert.equal(edge.getAttribute("aria-valuenow"), "336");
    await key(edge, "ArrowRight");
    assert.equal(saved(), "320");
    await key(edge, "End");
    assert.equal(saved(), "560");
    await act(async () => view.host.querySelectorAll("button")[0]!.click());
    assert.equal(saved(), "528");
    await key(edge, "Home");
    assert.equal(saved(), null);
    assert.equal(edge.getAttribute("aria-valuenow"), "320");
    await act(async () => view.host.querySelectorAll("button")[1]!.click());
    assert.equal(saved(), "352");
    await act(async () => edge.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    assert.equal(saved(), null);
    assert.equal(edge.getAttribute("aria-valuenow"), "320");
  } finally { await view.close(); }
});

test("a restored width fits the container and returns after narrowing or stacking on a phone", async () => {
  available = 1000;
  window.localStorage.setItem(GRAPH_PANEL_WIDTH.storageKey, "512");
  const view = await mount(<WidthHarness />);
  try {
    assert.equal(handle(view.host).getAttribute("aria-valuenow"), "512");
    await resize(600);
    assert.equal(handle(view.host).getAttribute("aria-valuemax"), "360");
    assert.equal(handle(view.host).getAttribute("aria-valuenow"), "360");
    assert.equal(saved(), "512");
    await resize(390);
    assert.equal(handle(view.host), null);
    await resize(1000);
    assert.equal(handle(view.host).getAttribute("aria-valuenow"), "512");
    assert.equal(saved(), "512");
  } finally { await view.close(); }
});

test("drag commits once on release; cancellation, Escape, container resize and unmount discard a live drag", async () => {
  available = 1000;
  window.localStorage.setItem(GRAPH_PANEL_WIDTH.storageKey, "320");
  const view = await mount(<WidthHarness />);
  const edge = handle(view.host);
  await pointer(edge, "pointerdown", 700);
  assert.equal(document.activeElement, edge);
  await pointer(edge, "pointermove", 610);
  assert.equal(saved(), "320");
  await pointer(edge, "pointerup", 600);
  assert.equal(saved(), "420");
  assert.equal(edge.getAttribute("aria-valuenow"), "420");
  for (const cancel of ["pointercancel", "Escape", "resize"]) {
    await pointer(edge, "pointerdown", 700);
    await pointer(edge, "pointermove", 500);
    if (cancel === "Escape") await key(edge, "Escape");
    else if (cancel === "resize") await resize(900);
    else await pointer(edge, cancel, 500);
    assert.equal(saved(), "420");
    assert.equal(edge.getAttribute("aria-valuenow"), "420");
  }
  await pointer(edge, "pointerdown", 700);
  await pointer(edge, "pointermove", 500);
  await view.close();
  assert.equal(saved(), "420");
  assert.equal(measurements.size, 0);
});

test("malformed saved widths are ignored and unavailable storage still permits resizing", async () => {
  available = 1000;
  for (const invalid of ["", "NaN", "Infinity", "-1", "320px", "99999"]) {
    window.localStorage.setItem(GRAPH_PANEL_WIDTH.storageKey, invalid);
    const view = await mount(<WidthHarness />);
    assert.equal(handle(view.host).getAttribute("aria-valuenow"), "320", invalid);
    await view.close();
  }
  const descriptor = Object.getOwnPropertyDescriptor(window, "localStorage")!;
  Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new Error("Storage disabled"); } });
  try {
    const view = await mount(<WidthHarness />);
    await key(handle(view.host), "ArrowLeft");
    assert.equal(handle(view.host).getAttribute("aria-valuenow"), "336");
    await key(handle(view.host), "Home");
    assert.equal(handle(view.host).getAttribute("aria-valuenow"), "320");
    await view.close();
  } finally { Object.defineProperty(window, "localStorage", descriptor); }
});

test("fallback links are grouped by relationship and distinguish graph traversal from opening", async () => {
  available = 1000;
  const picked: string[] = [];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const router = { push() {}, replace() {}, back() {}, forward() {}, refresh() {}, prefetch() {} };
  function Panel() {
    const title = useRef<HTMLHeadingElement>(null);
    return <div data-panel-body><GraphSidePanel node={{ id: "diagram", kind: "diagram", label: "Release map", sub: "A compact overview" }}
      edges={[{ source: "diagram", target: "task", kind: "mention" }, { source: "diagram", target: "task", kind: "mention" }, { source: "project", target: "diagram", kind: "project" }]}
      labelOf={(id) => id === "task" ? "Review release" : "Launch"} focused={false} titleRef={title}
      onClose={() => picked.push("close")} onOpen={() => picked.push("open")} onFocus={() => picked.push("focus")}
      onPick={(id) => picked.push(id)} isVisible={(id) => id === "task"} /></div>;
  }
  const view = await mount(<AppRouterContext.Provider value={router}><QueryClientProvider client={client}><Panel /></QueryClientProvider></AppRouterContext.Provider>);
  try {
    const nav = view.host.querySelector('nav[aria-label="Records linked to Release map"]')!;
    assert.equal(nav.querySelectorAll("section").length, 2);
    assert.equal(nav.querySelectorAll("li").length, 2, "duplicate edges in one relation do not repeat the record");
    assert.ok(nav.querySelector('[aria-label="Review release. Show linked records"]'));
    assert.ok(nav.querySelector('[aria-label="Launch. Open record"]'));
    for (const button of nav.querySelectorAll<HTMLButtonElement>("button")) await act(async () => button.click());
    for (const text of ["Open", "Focus here"]) {
      const button = [...view.host.querySelectorAll("button")].find((item) => item.textContent?.trim() === text)!;
      await act(async () => button.click());
    }
    await act(async () => view.host.querySelector<HTMLButtonElement>('[aria-label="Close record panel"]')!.click());
    assert.deepEqual(picked, ["task", "project", "open", "focus", "close"]);
    assert.ok(handle(view.host).getAttribute("aria-controls"));
  } finally { await view.close(); client.clear(); }
});

test("API relationships retain Show more and select visible linked records in place", async () => {
  available = 1000;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  const item: ContextItemResponse = { item: { ref: "ensemble://project/project", kind: "project", id: "project", title: "Launch", summary: "**Release** planning", facts: {}, path: null }, groups: [
    { rel: "tasks", label: "Tasks", more: true, items: [{ ref: "ensemble://task/task", path: null, id: "task", kind: "task", title: "Review release", role: "Owner" }] },
  ], relations: [] };
  client.setQueryData(["context-item", item.item.ref], item);
  const read = api.contextItem;
  api.contextItem = async () => ({ ...item, groups: [{ rel: "tasks", label: "Tasks", more: false, items: [{ ref: "ensemble://task/next", path: null, id: "next", kind: "task", title: "Write recap" }] }] });
  const picked: string[] = [];
  const router = { push() {}, replace() {}, back() {}, forward() {}, refresh() {}, prefetch() {} };
  function Panel() {
    const title = useRef<HTMLHeadingElement>(null);
    return <div data-panel-body><GraphSidePanel node={{ id: "project", kind: "project", label: "Launch", sub: "Active project" }} edges={[]} labelOf={() => null}
      focused titleRef={title} onClose={() => {}} onOpen={() => {}} onFocus={() => {}} onPick={(id) => picked.push(id)} isVisible={() => true} /></div>;
  }
  const view = await mount(<AppRouterContext.Provider value={router}><QueryClientProvider client={client}><Panel /></QueryClientProvider></AppRouterContext.Provider>);
  try {
    assert.equal(view.host.querySelector(".graph-details-summary")?.textContent, "Release planning");
    assert.equal(view.host.querySelector('[aria-pressed="true"]')?.hasAttribute("disabled"), true);
    const more = [...view.host.querySelectorAll("button")].find((item) => item.textContent === "Show more")!;
    await act(async () => more.click());
    const links = [...view.host.querySelectorAll<HTMLButtonElement>(".graph-related .linked-main")];
    assert.equal(links.length, 2);
    assert.equal(view.host.querySelector(".linked-action"), null);
    await act(async () => links[0]!.click());
    await act(async () => links[1]!.click());
    assert.deepEqual(picked, ["task", "next"]);
  } finally { api.contextItem = read; await view.close(); client.clear(); }
});
