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
import { HumanDescription } from "./pages/human-description.js";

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
    ["BUTTON", "task", "missing", "Task unavailable", null, null],
    ["A", "task", "ready", "Task on app.ensemblework.com", `https://app.ensemblework.com/tasks/${TASK}`, "_blank"],
    ["A", "ensemble", "ready", "Settings", "/settings?tab=connections", null],
  ]);
  const task = chips(mounted.host)[0]!;
  assert.equal(task.dataset.status, "in_progress", "a task shows its status");
  assert.equal(task.getAttribute("aria-label"), "Draft the launch brief, Task, In progress");
  assert.match(task.title, /Draft the launch brief\nTask, In progress/);
  const words = chips(mounted.host)[2]!;
  assert.match(words.title, /^Draft the launch brief/, "the tooltip has the record's own title when the words differ");
  assert.equal(words.getAttribute("aria-label"), "the launch brief, Draft the launch brief, Task, In progress", "the name starts with the words on the chip");
  const gone = chips(mounted.host)[5]!;
  const reason = document.getElementById(gone.getAttribute("aria-describedby")!);
  assert.match(reason?.textContent ?? "", /Not in this space/, "why it is unavailable is the chip's description");
  await act(async () => gone.focus());
  assert.match(document.querySelector(".record-link-tip")?.textContent ?? "", /in Trash, in another space, or not shared/, "and on screen when it has focus");
  await act(async () => gone.blur());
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

test("while a message is written, links wait for the record list and are never called unavailable", async () => {
  const api = mockApi();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const draw = (streaming: boolean) => root.render(<QueryClientProvider client={client}><MarkdownText text={`Skipped ensemble://task/${GONE} and ensemble://task/${TASK}`} streaming={streaming} /></QueryClientProvider>);
  await act(async () => draw(true));
  await settle();
  assert.deepEqual(chips(host).map((chip) => [chip.dataset.state, chip.querySelector(".record-link-title")?.textContent]), [["loading", "Task 333333"], ["ready", "Draft the launch brief"]]);
  assert.equal(api.seen.urls.filter((url) => url.includes("/api/context/item")).length, 0, "no lookup while streaming");
  await act(async () => draw(false));
  await settle();
  assert.deepEqual(chips(host).map((chip) => chip.dataset.state), ["missing", "ready"]);
  assert.equal(api.seen.urls.filter((url) => url.includes("/api/context/item")).length, 1);
  await act(async () => root.unmount());
  host.remove();
  api.restore();
});

test("one message asks for at most twelve records by themselves", async () => {
  const api = mockApi();
  const ids = Array.from({ length: 15 }, (_, index) => `66666666-6666-4666-8666-${String(index).padStart(12, "0")}`);
  const mounted = await render(<MarkdownText text={ids.map((id) => `ensemble://task/${id}`).join(" ")} />);
  await settle(40);
  assert.equal(api.seen.urls.filter((url) => url.includes("/api/context/item")).length, 12);
  assert.deepEqual(chips(mounted.host).map((chip) => chip.dataset.state).filter((state) => state === "ready").length, 3, "the rest show the kind and the start of the id");
  await unmount(mounted);
  api.restore();
});

test("a plain web link asks nothing, and an odd id is never sent to the API", async () => {
  const api = mockApi();
  const mounted = await render(<MarkdownText text={"See https://example.com/a and ensemble://skill/..%5C..%5Centities and ensemble://diagram/x1%3Fformat%3Dsvg"} />);
  await settle();
  assert.deepEqual(api.seen.urls, [], "no shell, Node or record request for these");
  assert.equal(chips(mounted.host).length, 0);
  await unmount(mounted);
  api.restore();
});

test("a plot tile past the record list is found through its plot space", async () => {
  const original = globalThis.fetch;
  const space = "77777777-7777-4777-8777-777777777777";
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    if (url.includes("/api/entities")) return json({ entities: [] });
    if (url.includes(`/api/plots/${space}`)) return json({ plot: { id: space, title: "Growth", datasetId: null, config: { tiles: [{ id: "t1", title: "Weekly signups" }] }, code: "" }, spark: [] });
    return json({ error: "Not here" }, 404);
  }) as typeof fetch;
  const mounted = await render(<MarkdownText text={`Chart: ${window.location.origin}/plots?space=${space}&tile=t1`} />);
  await settle();
  const chip = chips(mounted.host)[0]!;
  assert.deepEqual([chip.dataset.state, chip.textContent, chip.getAttribute("href")], ["ready", "Weekly signups", `/plots?space=${space}&tile=t1`]);
  assert.ok(urls.some((url) => url.endsWith(`/api/plots/${space}`)));
  await unmount(mounted);
  globalThis.fetch = original;
});

test("an address that leads off this Hub never becomes a chip, and no link points at another site's root", async () => {
  const api = mockApi();
  const text = [
    `[Q3 budget](/x/..//evil.com/?peek=${TASK})`,
    `Bare ${window.location.origin}//evil.com/?peek=${TASK}&kind=page and ${window.location.origin}/x/..//evil.com/?peek=${TASK}`,
    `[here](/tasks/..//evil.com?peek=1) and ensemble://task/..%2F..%2F%2Fevil.com`,
  ].join("\n\n");
  const mounted = await render(<MarkdownText text={text} />);
  await settle();
  assert.equal(chips(mounted.host).length, 0);
  for (const anchor of mounted.host.querySelectorAll("a")) {
    const href = anchor.getAttribute("href") ?? "";
    assert.ok(!href.startsWith("//") && !href.startsWith("/\\"), href);
    assert.equal(new URL(href, window.location.origin).origin, window.location.origin, href);
  }
  const plain = await render(<pre><LinkifiedText text={`GET ${window.location.origin}//evil.com/?peek=${TASK}`} plain /></pre>);
  assert.equal(plain.host.querySelector("a")?.getAttribute("target"), "_blank", "a log keeps it as an ordinary address");
  await unmount(plain);
  await unmount(mounted);
  api.restore();
});

test("the unavailable chip shows why on a tap and stays open on a click; Escape or a tap elsewhere closes it", async () => {
  const api = mockApi();
  const mounted = await render(<MarkdownText text={`Gone: ensemble://task/${GONE}`} />);
  await settle();
  const chip = mounted.host.querySelector<HTMLButtonElement>("button.record-link")!;
  const tip = () => document.querySelector("[data-record-tip]")?.textContent ?? null;
  assert.equal(chip.hasAttribute("aria-expanded"), false, "a description, not a disclosure");
  assert.match(document.getElementById(chip.getAttribute("aria-describedby")!)?.textContent ?? "", /Not in this space/);
  // A tap: the button may or may not take focus, then a click. The reason shows and stays.
  await act(async () => chip.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true })));
  assert.match(tip() ?? "", /Not in this space/);
  await act(async () => chip.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true })));
  assert.match(tip() ?? "", /Not in this space/, "a second click does not toggle it shut");
  await act(async () => document.body.dispatchEvent(new window.Event("pointerdown", { bubbles: true })));
  assert.equal(tip(), null, "a tap elsewhere closes it");
  // Hover, then a click: still open, and still after the pointer leaves.
  await act(async () => chip.dispatchEvent(new window.MouseEvent("mouseover", { bubbles: true, relatedTarget: document.body })));
  assert.match(tip() ?? "", /Not in this space/);
  await act(async () => chip.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true })));
  await act(async () => chip.dispatchEvent(new window.MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body })));
  assert.match(tip() ?? "", /Not in this space/, "a click keeps it open after the pointer leaves");
  await act(async () => chip.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  assert.equal(tip(), null, "Escape closes it");
  await unmount(mounted);
  api.restore();
});

test("Enter, Space or a click on any chip in a task's short description never starts an edit", async () => {
  const api = mockApi();
  const edits: boolean[] = [];
  const mounted = await render(<HumanDescription value={`Old: ensemble://task/${GONE} and now ensemble://task/${TASK}`} editing={false} onEditing={(value) => edits.push(value)} onSave={() => undefined} />);
  await settle();
  const gone = mounted.host.querySelector<HTMLElement>("button.record-link")!;
  const live = mounted.host.querySelector<HTMLAnchorElement>("a.record-link")!;
  assert.ok(gone && live);
  live.addEventListener("click", (event) => event.preventDefault());
  for (const chip of [gone, live]) {
    for (const key of ["Enter", " "]) await act(async () => chip.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
    await act(async () => chip.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true })));
  }
  assert.deepEqual(edits, []);
  const field = mounted.host.querySelector<HTMLElement>("[aria-label='Edit short description']")!;
  await act(async () => field.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  assert.deepEqual(edits, [true], "Enter on the text itself still edits");
  await unmount(mounted);
  api.restore();
});
