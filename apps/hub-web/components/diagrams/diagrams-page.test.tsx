/** @jsxRuntime automatic */
/** @jsxImportSource react */
import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import DiagramsPage from "@/app/(hub)/diagrams/page";
import { emptyModel, parseDiagram } from "@ensemble/block-diagrams";
import { DiagramMoreMenu } from "./diagram-more";
import { diagramConnection, diagramOverview } from "./diagram-explanation";

(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

type Call = { method: string; path: string };

const DIAGRAM = { id: "d1", title: "Fieldnote sync", updatedAt: "2026-10-15T09:00:00.000Z", version: 1 };

async function mount(handle: (call: Call) => Response | Promise<Response>, content: React.ReactNode = <DiagramsPage />) {
  const calls: Call[] = [];
  const pushed: string[] = [];
  const router = { push: (href: string) => void pushed.push(href), replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", path: new URL(String(input), "http://localhost").pathname };
    calls.push(call);
    return handle(call);
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <AppRouterContext.Provider value={router as never}>
        <QueryClientProvider client={client}>
          {content}
        </QueryClientProvider>
      </AppRouterContext.Provider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  return {
    calls,
    pushed,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
      globalThis.fetch = realFetch;
    },
  };
}

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const text = () => document.body.textContent ?? "";

function button(label: RegExp): HTMLButtonElement {
  const found = Array.from(document.querySelectorAll("button")).find((node) => label.test((node.textContent ?? "").trim()));
  assert.ok(found, `Missing button ${label}; page says: ${text().slice(0, 300)}`);
  return found as HTMLButtonElement;
}

async function settle(ms = 40) {
  await act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
}

test("a failed diagram list shows an error with Retry, not the empty state", async () => {
  let fail = true;
  const view = await mount((call) => (call.path === "/api/diagrams" ? (fail ? json({ error: "Database unavailable" }, 500) : json({ diagrams: [DIAGRAM] })) : json({}, 404)));
  try {
    await settle();
    assert.ok(document.querySelector("[data-load-error]"), text());
    assert.match(text(), /Couldn't load your diagrams/);
    assert.doesNotMatch(text(), /No diagrams yet/);
    fail = false;
    await act(async () => button(/^Retry$/).click());
    await settle(80);
    assert.equal(document.querySelector("[data-load-error]"), null);
    assert.match(text(), /Fieldnote sync/);
  } finally {
    await view.done();
  }
});

test("double-clicking a template in New diagram makes one diagram", async () => {
  let created = 0;
  const view = await mount(async (call) => {
    if (call.path === "/api/diagrams" && call.method === "POST") {
      created += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return json({ diagram: { ...DIAGRAM, id: `new-${created}`, source: "" } }, 201);
    }
    if (call.path === "/api/diagrams") return json({ diagrams: [] });
    return json({}, 404);
  });
  try {
    await settle();
    assert.match(text(), /No diagrams yet/);
    await act(async () => button(/^New diagram$/).click());
    const blank = button(/^BlankAn empty canvas$/);
    await act(async () => {
      blank.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      blank.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }));
    });
    await settle(80);
    assert.equal(created, 1);
    assert.deepEqual(view.pushed, ["/diagrams/new-1"]);
  } finally {
    await view.done();
  }
});

test("the list sorts by name or by last edit, and a search with no match offers Clear search", async () => {
  const older = { ...DIAGRAM, id: "d2", title: "api gateway", updatedAt: "2026-10-01T09:00:00.000Z" };
  const newest = { ...DIAGRAM, id: "d3", title: "Billing flow", updatedAt: "2026-10-20T09:00:00.000Z" };
  const view = await mount((call) => (call.path === "/api/diagrams" ? json({ diagrams: [DIAGRAM, older, newest] }) : json({}, 404)));
  const titles = () => Array.from(document.querySelectorAll(".dg-card-title")).map((node) => node.textContent);
  try {
    await settle();
    assert.deepEqual(titles(), ["Billing flow", "Fieldnote sync", "api gateway"]);
    await act(async () => button(/^Name$/).click());
    assert.deepEqual(titles(), ["api gateway", "Billing flow", "Fieldnote sync"]);
    const search = document.querySelector<HTMLInputElement>('input[aria-label="Search diagrams"]');
    assert.ok(search);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "roadmap");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.deepEqual(titles(), []);
    assert.match(text(), /No diagrams match “roadmap”/);
    await act(async () => button(/^Clear search$/).click());
    assert.equal(titles().length, 3);
  } finally {
    await view.done();
  }
});

const EXPLANATION_SOURCE = `title Order review
direction left
group app "Application" {
  node request "Request" shape browser
  group storage "Storage" {
    node store "Archive" shape cylinder
  }
}
node review "Review" shape diamond
text note "Check the retention policy."
edge request > review : "submit"
edge review > store : "approved"
`;

test("the overview separates layout from arrow direction, and describes topology without shape guesses", () => {
  const model = parseDiagram(EXPLANATION_SOURCE).model;
  assert.deepEqual(diagramOverview(model).facts, [
    { label: "Layout", value: "Right to left" },
    { label: "Groups", value: "“Application”, “Storage”" },
    { label: "No incoming arrows", value: "“Request”" },
    { label: "No outgoing arrows", value: "“Archive”" },
  ]);
  model.edges.e1!.arrow = { start: "arrow", end: "none" };
  assert.deepEqual(diagramConnection(model.edges.e1!), { from: model.edges.e1!.to, to: model.edges.e1!.from, relation: "points to" });
  assert.match(JSON.stringify(diagramOverview(model)), /No incoming arrows.*Review/);
  model.edges.e1!.arrow = { start: "arrow", end: "arrow" };
  assert.equal(diagramConnection(model.edges.e1!).relation, "has arrows to and from");
  assert.deepEqual(diagramOverview(model).facts.at(-1), { label: "Connections", value: "1 one-way, 1 two-way" });
  model.edges.e1!.arrow = { start: "none", end: "none" };
  assert.equal(diagramConnection(model.edges.e1!).relation, "is connected to");
  assert.deepEqual(diagramOverview(model).facts.at(-1), { label: "Connections", value: "1 one-way, 1 without arrows" });
});

test("the overview handles cycles, parallel edges, separate sections, isolated and empty diagrams", () => {
  const model = parseDiagram('node a "A"\nnode b "B"\nnode c "C"\nnode d "D"\nnode e "E"\nedge a > b\nedge b > a\nedge a > b : "again"\nedge c > d\nedge d > c').model;
  const overview = diagramOverview(model);
  assert.equal(overview.structure, "2 separate connected sections. 1 block has no connections.");
  assert.deepEqual(overview.facts.at(-1), { label: "Arrows", value: "Every connected block has incoming and outgoing arrows." });
  assert.equal(diagramOverview(emptyModel()).structure, "No blocks yet.");
  model.edges = {};
  assert.equal(diagramOverview(model).structure, "No connections yet.");
  const layouts = { up: "Bottom to top", down: "Top to bottom", left: "Right to left", right: "Left to right" } as const;
  for (const direction of Object.keys(layouts) as Array<keyof typeof layouts>) {
    model.meta.direction = direction;
    assert.equal(diagramOverview(model).facts[0]!.value, layouts[direction]);
  }
});

test("large overview lists stay bounded while all authored labels remain in the model", () => {
  const model = parseDiagram(Array.from({ length: 20 }, (_, i) => `group g${i} "${"Long group name ".repeat(20)}${i}" {\nnode n${i} "Block ${i}"\n}`).join("\n")).model;
  const groupFact = diagramOverview(model).facts.find((fact) => fact.label === "Groups")!;
  assert.ok(groupFact.value.length < 230);
  assert.match(groupFact.value, /and 17 more$/);
  assert.ok(model.groups.g0!.label.length > 230);
});

test("explanation opens compact, exposes complete authored details, and closes with Escape", async () => {
  const model = parseDiagram(EXPLANATION_SOURCE).model;
  model.texts.note!.text += "\nKeep this authored note intact.";
  const view = await mount(() => json({ revisions: [] }), <DiagramMoreMenu id="d1" model={model} onAdopt={() => {}} />);
  try {
    const more = document.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
    more.focus();
    await act(async () => more.click());
    assert.match(text(), /DuplicateVersion history/);
    await act(async () => button(/^Explain this diagram$/).click());
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    assert.ok(dialog);
    assert.equal(dialog.getAttribute("aria-modal"), "true");
    assert.equal(document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent, "About this diagram");
    assert.match(dialog.textContent ?? "", /3 blocks · 2 connections · 2 groups/);
    const disclosures = Array.from(dialog.querySelectorAll("details"));
    assert.equal(disclosures.length, 3);
    assert.ok(disclosures.every((details) => !details.open));
    const inventory = disclosures.find((details) => details.querySelector("summary")?.textContent?.startsWith("Blocks and groups"))!;
    await act(async () => inventory.querySelector("summary")!.click());
    assert.equal(inventory.open, true);
    assert.match(inventory.textContent ?? "", /Storagestorage · In Application/);
    assert.match(inventory.textContent ?? "", /Archivestore · cylinder · In Storage/);
    assert.match(disclosures[0]!.textContent ?? "", /Check the retention policy.\nKeep this authored note intact\./);
    const connections = disclosures.at(-1)!;
    await act(async () => connections.querySelector("summary")!.click());
    assert.equal(connections.open, true);
    assert.match(connections.textContent ?? "", /Request \(request\) points to Review \(review\)submit/);
    await act(async () => dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    assert.equal(document.querySelector('[role="dialog"]'), null);
    assert.equal(document.activeElement, more);
    assert.ok(view.calls.every((call) => call.method === "GET"));
  } finally {
    await view.done();
  }
});
