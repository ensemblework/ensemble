import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { FileRecord } from "@ensemble/shared-types";
import { bindToast } from "@/lib/toast-bus";
import { FileScreen } from "./file-screen.js";
import { setDeviceDrawingTools } from "@/lib/drawing-tools";

Object.defineProperty(globalThis, "self", { configurable: true, value: window });
// The ink layer (annotation) is compiled with the classic JSX runtime here, as its own tests are.
(globalThis as { React?: typeof React }).React = React;
class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: Observer });

type Call = { method: string; path: string; body: unknown };

function record(id: string, filename: string, more: Partial<FileRecord> = {}): FileRecord {
  return {
    id,
    filename,
    mediaType: "text/csv",
    byteSize: 40,
    format: filename.split(".").pop() ?? "",
    kind: "sheet",
    sha256: `sha-${id}`,
    textStatus: "ready",
    textCharacters: 40,
    pageCount: 1,
    warnings: [],
    summary: null,
    source: null,
    hasStyle: false,
    createdAt: "2026-10-10T09:00:00.000Z",
    updatedAt: "2026-10-10T09:00:00.000Z",
    ...more,
  };
}

const SHELL_VIEWER = { user: { id: "u2", name: "Ben Ortiz" }, space: { id: "s1", name: "Mira's space", icon: null, primary: true, shared: { owner: { id: "u1", name: "Mira Chen" }, role: "viewer" } } };

async function mount(id: string, entry: { file: FileRecord; bytes: Uint8Array; pages?: Array<{ id: string; title: string }> }, options: { shell?: unknown } = {}) {
  const calls: Call[] = [];
  const pushed: string[] = [];
  const router = { push: (href: string) => void pushed.push(href), replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), "http://localhost").pathname;
    calls.push({ method: init?.method ?? "GET", path, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (path === "/api/shell") return new Response(JSON.stringify(options.shell ?? { user: { id: "u1", name: "Mira Chen" }, space: null }), { status: 200 });
    if (path === `/api/documents/${id}/original`) return new Response(entry.bytes.slice().buffer as ArrayBuffer, { status: 200 });
    if (path === `/api/documents/${id}` && (init?.method ?? "GET") === "GET") return new Response(JSON.stringify({ file: entry.file, pages: entry.pages ?? [] }), { status: 200 });
    if (path === `/api/documents/${id}/page`) return new Response(JSON.stringify({ pageId: "p-new" }), { status: 201 });
    return new Response(JSON.stringify({ error: `not mocked: ${path}` }), { status: 404 });
  }) as typeof fetch;
  bindToast(() => undefined);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <AppRouterContext.Provider value={router as never}>
        <QueryClientProvider client={client}>
          <FileScreen id={id} />
        </QueryClientProvider>
      </AppRouterContext.Provider>,
    );
  });
  return {
    calls,
    pushed,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
      globalThis.fetch = realFetch;
      bindToast(null);
    },
  };
}

const text = () => document.body.textContent ?? "";

async function waitFor(check: () => boolean, label: string, timeout = 4000) {
  const until = Date.now() + timeout;
  while (!check()) {
    if (Date.now() > until) throw new Error(`Timed out waiting for ${label}; page says: ${text().slice(0, 500)}`);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
  }
}

const find = (label: RegExp) => Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((node) => label.test((node.textContent ?? "").trim()) || label.test(node.getAttribute("aria-label") ?? ""));

async function fire(node: Element, event: Event) {
  await act(async () => {
    node.dispatchEvent(event);
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}
const click = (node: Element) => fire(node, new MouseEvent("click", { bubbles: true, cancelable: true }));

const CSV = new TextEncoder().encode("Name,Hours\nMira,12\nSam,8\n");
const MARKDOWN = new TextEncoder().encode("# Retry budget\n\nTwo tries, then wait.\n");

test("with view-only access a file opens with nothing to change: no Make a page, Attach, Move to Trash or Edit", async () => {
  const view = await mount("v1", { file: record("v1", "Hours.csv"), bytes: CSV }, { shell: SHELL_VIEWER });
  try {
    await waitFor(() => Boolean(document.querySelector("[data-sheet-viewer]")) && view.calls.some((call) => call.path === "/api/shell"), "the file");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    for (const label of [/^(Make a page|Convert to a page)$/, /^Attach to a page$/, /^Delete Hours\.csv$/, /^Edit$/]) assert.equal(find(label), undefined, String(label));
    assert.ok(find(/^Download/), "download stays");
  } finally {
    await view.done();
  }
});

test("Make a page on a file that already has pages offers them first, and makes another only when asked", async () => {
  const view = await mount("m1", { file: record("m1", "retry-budget.md", { kind: "text", mediaType: "text/markdown" }), bytes: MARKDOWN, pages: [{ id: "p1", title: "Retry budget" }] });
  try {
    await waitFor(() => Boolean(find(/^Make a page$/)), "the file");
    await click(find(/^Make a page$/)!);
    const dialog = document.querySelector("[data-made-pages]");
    assert.ok(dialog, "the question");
    assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /You made a page from this file.*Retry budget.*Open page/);
    assert.equal(dialog!.querySelector("a")?.getAttribute("href"), "/pages/p1");
    assert.ok(!view.calls.some((call) => call.path.endsWith("/page")), "nothing is made by the first click");
    await click(find(/^Make another page$/)!);
    await waitFor(() => view.pushed.includes("/pages/p-new"), "the new page");
    const made = view.calls.find((call) => call.path === "/api/documents/m1/page")!;
    assert.deepEqual(made.body, {}, "the server names the page from the document's own heading");
  } finally {
    await view.done();
  }
});

test("while a sheet has unsaved edits, Make a page, Attach and Move to Trash wait", async () => {
  const view = await mount("s1", { file: record("s1", "Hours.csv"), bytes: CSV });
  try {
    await waitFor(() => Boolean(document.querySelector("[data-sheet-viewer]")), "the sheet");
    await click(find(/^Edit$/)!);
    const cell = document.querySelectorAll('[data-row="1"] td')[1]!;
    await fire(cell, new MouseEvent("mousedown", { bubbles: true }));
    await fire(document.querySelector("[data-sheet-grid]")!, new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
    await waitFor(() => /Unsaved changes/.test(text()), "the edit");
    for (const label of [/^Make a page$/, /^Attach to a page$/, /^Delete Hours\.csv$/]) {
      const node = find(label);
      assert.ok(node, String(label));
      assert.equal(node!.disabled, true, `${label} waits`);
      assert.equal(node!.title, "Save or discard your changes first");
    }
    await click(find(/^Discard$/)!);
    await waitFor(() => find(/^Make a page$/)?.disabled === false, "the actions back");
  } finally {
    await view.done();
  }
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SHELL_DRAWING = { user: { id: "u1", name: "Mira Chen" }, space: null, modules: "drawings" };

test("Annotate is on the bar of a picture, a PDF and a deck when drawing is on in the space, for people who can edit", async () => {
  for (const [name, kind, mediaType] of [
    ["Site plan.png", "image", "image/png"],
    ["Contract.pdf", "pdf", "application/pdf"],
    ["Review.pptx", "slides", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  ] as const) {
    const view = await mount("a1", { file: record("a1", name, { kind, mediaType }), bytes: PNG }, { shell: SHELL_DRAWING });
    try {
      if (kind !== "image") {
        // These bytes are a PNG: the PDF and the deck do not open, and Annotate goes, as on any failed preview.
        await waitFor(() => Boolean(document.querySelector("[data-file-screen]")) && /stopped working|could not|couldn't|can read/i.test(text()), `${name}'s failed preview`);
        await waitFor(() => !find(/^Annotate$/), `Annotate gone from ${name}'s failed preview`);
        continue;
      }
      await waitFor(() => Boolean(find(/^Annotate$/)), `Annotate on ${name}`);
      const button = document.querySelector("[data-annotate]")!;
      assert.equal(button.getAttribute("aria-pressed"), "false");
      await click(button);
      assert.equal(button.getAttribute("aria-pressed"), "true", "Annotate lets a mouse draw until it is pressed again");
      await fire(button, new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      assert.equal(button.getAttribute("aria-pressed"), "false", "Esc on the button turns it off");
      assert.ok(!view.calls.some((call) => call.method !== "GET"), "turning it on writes nothing");
      assert.ok(!view.calls.some((call) => call.path.startsWith("/api/documents") && call.method !== "GET"), "no file is made or changed");
    } finally {
      await view.done();
    }
  }
});

test("Full screen lifts the preview out of the page: the container is fixed, never relative and fixed at once", async () => {
  for (const shell of [undefined, SHELL_DRAWING]) {
    const view = await mount("f1", { file: record("f1", "Site plan.png", { kind: "image", mediaType: "image/png" }), bytes: PNG }, { shell });
    try {
      await waitFor(() => Boolean(find(/^Full screen$/)), "Full screen");
      const container = () => document.querySelector<HTMLElement>("[data-file-screen] [data-window-layer], [data-file-screen] .min-h-\\[420px\\]")!;
      const classes = () => container().className.split(/\s+/);
      assert.ok(classes().includes("relative") && !classes().includes("fixed"), `in the page: ${container().className}`);
      await click(find(/^Full screen$/)!);
      await waitFor(() => document.querySelector("[data-file-full-screen]") !== null, "full screen");
      const full = document.querySelector<HTMLElement>("[data-file-full-screen]")!.className.split(/\s+/);
      assert.ok(full.includes("fixed") && full.includes("inset-0"), "fixed over the window");
      assert.ok(!full.includes("relative"), "relative would win over fixed and keep it in the page");
    } finally {
      await view.done();
    }
  }
});

test("Annotate is absent with drawing off, on files it does not apply to, and for view-only access", async () => {
  const cases: Array<[string, Partial<FileRecord>, unknown]> = [
    ["Site plan.png", { kind: "image", mediaType: "image/png" }, { user: { id: "u1", name: "Mira Chen" }, space: null }],
    ["Logo.svg", { kind: "image", mediaType: "image/svg+xml" }, SHELL_DRAWING],
    ["Hours.csv", {}, SHELL_DRAWING],
    ["Site plan.png", { kind: "image", mediaType: "image/png" }, { ...SHELL_VIEWER, modules: "drawings" }],
  ];
  for (const [name, more, shell] of cases) {
    const view = await mount("b1", { file: record("b1", name, more), bytes: name.endsWith(".csv") ? CSV : PNG }, { shell });
    try {
      await waitFor(() => view.calls.some((call) => call.path === "/api/shell") && Boolean(document.querySelector("[data-file-screen]")), name);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 60));
      });
      assert.equal(find(/^Annotate$/), undefined, name);
    } finally {
      await view.done();
    }
  }
});


test("with drawing tools hidden on this device a file has no Annotate, and its marks are still read", async () => {
  setDeviceDrawingTools(false);
  const view = await mount("h1", { file: record("h1", "Site plan.png", { kind: "image", mediaType: "image/png" }), bytes: PNG }, { shell: SHELL_DRAWING });
  try {
    await waitFor(() => view.calls.some((call) => call.path.startsWith("/api/drawings/file/h1")), "the file's marks read");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    assert.equal(find(/^Annotate$/), undefined, "no Annotate on this device");
    assert.ok(!view.calls.some((call) => call.path.startsWith("/api/drawings") && call.method !== "GET"), "nothing is written");
  } finally {
    await view.done();
    setDeviceDrawingTools(true);
  }
});
