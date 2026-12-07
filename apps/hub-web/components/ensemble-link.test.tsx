import "./ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import { LinkifiedText } from "./linkified-text.js";
import { MarkdownText, soloLink } from "./markdown-text.js";

// next/link schedules its prefetch with self.requestIdleCallback.
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const TASK = "11111111-1111-4111-8111-111111111111";
const PAGE = "22222222-2222-4222-8222-222222222222";
const GONE = "33333333-3333-4333-8333-333333333333";
const OLD = "44444444-4444-4444-8444-444444444444";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

type Seen = { urls: string[]; inFlight: number; most: number };

function mockApi(delay = 0): { seen: Seen; restore: () => void } {
  const seen: Seen = { urls: [], inFlight: 0, most: 0 };
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = decodeURIComponent(String(input));
    seen.urls.push(url);
    const single = url.includes("/api/context/item");
    if (single) seen.inFlight += 1;
    seen.most = Math.max(seen.most, seen.inFlight);
    try {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (url.includes("/api/entities")) {
        return json({
          entities: [
            { kind: "task", id: TASK, label: "Draft the launch brief", detail: "in_progress" },
            { kind: "page", id: PAGE, label: "Launch notes", detail: "" },
          ],
        });
      }
      if (url.includes("/api/context/item")) {
        if (url.includes(OLD)) return json({ item: { kind: "page", id: OLD, title: "Field study, 2025", ref: null, path: null, summary: "", facts: {} }, groups: [], relations: [] });
        return json({ error: "Not found, or it is in Trash." }, 404);
      }
      return json({ error: "Not here" }, 404);
    } finally {
      if (single) seen.inFlight -= 1;
    }
  }) as typeof fetch;
  return { seen, restore: () => (globalThis.fetch = original) };
}

type Mounted = { root: Root; host: HTMLDivElement; pushed: string[] };

async function render(node: React.ReactNode): Promise<Mounted> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const pushed: string[] = [];
  const router = { push: (href: string) => pushed.push(href), replace() {}, back() {}, forward() {}, refresh() {}, prefetch() {} };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await act(async () =>
    root.render(
      // Outside a Next build `next/link` is the pages router's Link, which navigates with RouterContext.
      <RouterContext.Provider value={router as never}>
        <AppRouterContext.Provider value={router as never}>
          <QueryClientProvider client={client}>{node}</QueryClientProvider>
        </AppRouterContext.Provider>
      </RouterContext.Provider>,
    ),
  );
  return { root, host, pushed };
}

async function settle(ms = 30) {
  for (let i = 0; i < 6; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
}

async function unmount(mounted: Mounted) {
  await act(async () => mounted.root.unmount());
  mounted.host.remove();
}

const chips = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>(".record-link, .record-card")];

test("every form of Ensemble link becomes a chip with the record's title; other links stay as they are", async () => {
  const api = mockApi();
  const mounted = await render(
    <MarkdownText
      text={[
        `Handle ensemble://task/${TASK}, address ${window.location.origin}/pages/${PAGE}.`,
        `I updated [the launch brief](/tasks/${TASK}) and [@Launch notes](ensemble://page/${PAGE}).`,
        `Older: [link](ensemble://page/${OLD}). Removed: ensemble://task/${GONE}`,
        `Docs https://example.com/guide and production https://app.ensemblework.com/tasks/${TASK} and settings ${window.location.origin}/settings?tab=connections`,
      ].join("\n")}
    />,
  );
  await settle();
  const shown = chips(mounted.host).map((chip) => [chip.tagName, chip.dataset.kind, chip.dataset.state, chip.textContent, chip.getAttribute("href"), chip.getAttribute("target")]);
  assert.deepEqual(shown, [
    ["A", "task", "ready", "Draft the launch brief", `/tasks/${TASK}`, null],
    ["A", "page", "ready", "Launch notes", `/pages/${PAGE}`, null],
    ["A", "task", "ready", "the launch brief", `/tasks/${TASK}`, null],
    ["A", "page", "ready", "Launch notes", `/pages/${PAGE}`, null],
    ["A", "page", "ready", "Field study, 2025", `/pages/${OLD}`, null],
    ["SPAN", "task", "missing", "Task unavailable", null, null],
    ["A", "task", "ready", "Task on app.ensemblework.com", `https://app.ensemblework.com/tasks/${TASK}`, "_blank"],
    ["A", "ensemble", "ready", "Settings", "/settings?tab=connections", null],
  ]);
  const task = chips(mounted.host)[0]!;
  assert.equal(task.dataset.status, "in_progress", "a task shows its status");
  assert.equal(task.getAttribute("aria-label"), "Task, In progress: Draft the launch brief");
  assert.match(task.title, /Draft the launch brief\nTask, In progress/);
  const words = chips(mounted.host)[2]!;
  assert.match(words.title, /^Draft the launch brief/, "the tooltip has the record's own title when the words differ");
  const external = mounted.host.querySelector<HTMLAnchorElement>('a[href="https://example.com/guide"]')!;
  assert.equal(external.className.includes("record-link"), false, "an outside link is not a chip");
  assert.equal(external.getAttribute("target"), "_blank");
  assert.equal(mounted.host.textContent?.includes("ensemble://"), false, "no handle is shown as text");
  assert.equal(api.seen.urls.filter((url) => url.includes("/api/entities")).length, 1, "one list answers every link it has");
  assert.deepEqual(api.seen.urls.filter((url) => url.includes("/api/context/item")).map((url) => url.match(/ensemble:\/\/(\w+)\/([\w-]+)/)?.[2]).sort(), [GONE, OLD], "only records not in the list are asked for");
  await unmount(mounted);
  api.restore();
});

test("a plain click opens the record in this window; a modified click is the browser's", async () => {
  const api = mockApi();
  const mounted = await render(<MarkdownText text={`Open ensemble://task/${TASK} now.`} />);
  await settle();
  const chip = mounted.host.querySelector<HTMLAnchorElement>("a.record-link")!;
  const click = (init: MouseEventInit) => {
    const event = new window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init });
    chip.dispatchEvent(event);
    return event;
  };
  let event!: MouseEvent;
  await act(async () => void (event = click({})));
  assert.deepEqual(mounted.pushed, [`/tasks/${TASK}`]);
  assert.equal(event.defaultPrevented, true, "no full page load");
  for (const init of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }]) {
    let modified!: MouseEvent;
    await act(async () => void (modified = click(init)));
    assert.equal(modified.defaultPrevented, false, JSON.stringify(init));
  }
  assert.equal(mounted.pushed.length, 1, "Cmd, Ctrl and Shift clicks leave the router alone");
  assert.equal(chip.getAttribute("target"), null);
  await unmount(mounted);
  api.restore();
});

test("a paragraph that is only one record link is a card; in a sentence it is a chip", async () => {
  assert.deepEqual(soloLink(`[Launch notes](ensemble://page/${PAGE}).`), { href: `ensemble://page/${PAGE}`, label: "Launch notes" });
  assert.deepEqual(soloLink(` ${window.location.origin}/tasks/${TASK} `), { href: `${window.location.origin}/tasks/${TASK}`, label: null });
  assert.equal(soloLink(`See [Launch notes](ensemble://page/${PAGE})`), null);
  const api = mockApi();
  const mounted = await render(<MarkdownText text={`Here it is:\n\n[Launch notes](ensemble://page/${PAGE})\n\nAnd ensemble://task/${TASK}\n\nensemble://task/${TASK}`} />);
  await settle();
  const cards = [...mounted.host.querySelectorAll<HTMLAnchorElement>("a.record-card")];
  assert.deepEqual(cards.map((card) => [card.querySelector(".record-card-title")?.textContent, card.querySelector(".record-card-meta")?.textContent]), [
    ["Launch notes", "Page"],
    ["Draft the launch brief", "Task · In progress"],
  ]);
  assert.equal(mounted.host.querySelectorAll("a.record-link").length, 1);
  await unmount(mounted);
  api.restore();
});

test("many links ask for each missing record once, a few at a time", async () => {
  const api = mockApi(15);
  const ids = Array.from({ length: 10 }, (_, index) => `55555555-5555-4555-8555-${String(index).padStart(12, "0")}`);
  const text = [...ids, ...ids].map((id) => `ensemble://task/${id}`).join(", ");
  const mounted = await render(<MarkdownText text={text} />);
  await settle(40);
  const single = api.seen.urls.filter((url) => url.includes("/api/context/item"));
  assert.equal(single.length, 10, "twenty links to ten records: ten requests");
  assert.ok(api.seen.most <= 3, `at most three lookups at once, saw ${api.seen.most}`);
  assert.equal(chips(mounted.host).filter((chip) => chip.dataset.state === "missing").length, 20);
  await unmount(mounted);
  api.restore();
});

test("log text keeps its exact characters; an in-app address still opens in this window", async () => {
  const api = mockApi();
  const log = `GET ${window.location.origin}/tasks/${TASK} 200\nsee https://example.com/x`;
  const mounted = await render(
    <pre>
      <LinkifiedText text={log} plain />
    </pre>,
  );
  await settle();
  assert.equal(mounted.host.querySelector("pre")!.textContent, log);
  const anchors = [...mounted.host.querySelectorAll("a")].map((anchor) => [anchor.getAttribute("href"), anchor.getAttribute("target")]);
  assert.deepEqual(anchors, [
    [`/tasks/${TASK}`, null],
    ["https://example.com/x", "_blank"],
  ]);
  assert.equal(chips(mounted.host).length, 0);
  assert.equal(api.seen.urls.length, 0, "a log looks nothing up");
  await unmount(mounted);
  api.restore();
});
