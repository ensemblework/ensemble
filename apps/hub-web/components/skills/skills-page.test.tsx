import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import SkillsPage from "@/app/(hub)/skills/page";
import type { SkillRecord } from "@/lib/api";
import { ToastProvider } from "../toast.js";
import { skillFolderHref, skillsHref } from "./skills-page.js";
import { json, stubFetch } from "./test-github.js";

(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const COMMIT = "22f0b463e7a5e579904dd6211a520321035526f7";

function skill(over: Partial<SkillRecord>): SkillRecord {
  return {
    id: "s", slug: "s", name: "S", description: "", version: 1, body: "Body", enabled: true, provenance: "declared", confidence: 0.5,
    acceptanceRate: null, minedFrom: 0, evidence: [], lastUsedAt: null, versions: [], source: null, license: null, fetchedAt: null, upstream: null, edited: false, ...over,
    kind: (over.provenance ?? "declared") === "library" ? "library" : "learned",
  };
}

const github = (repo: string, path: string, over: Record<string, unknown> = {}) => ({
  kind: "github" as const, repo, ref: "main", commit: COMMIT, path, url: `https://github.com/${repo}/tree/${COMMIT}/${path}`, files: [], ...over,
});

const LEARNED = [
  skill({ id: "l1", slug: "release-notes", name: "Release notes", description: "Group merged PRs", provenance: "mined", minedFrom: 6 }),
  skill({ id: "l2", slug: "review-migrations", name: "Review migrations", provenance: "declared" }),
];
const LIBRARY = [
  skill({ id: "b1", slug: "systematic-debugging", name: "systematic-debugging", description: "Find the root cause first.", provenance: "library", source: github("obra/superpowers", "skills/systematic-debugging", { catalogId: "systematic-debugging" }), license: "MIT" }),
  skill({ id: "b2", slug: "writing-plans", name: "writing-plans", description: "Write a plan.", provenance: "library", edited: true, source: github("obra/superpowers", "skills/writing-plans", { commit: "4f2b8c10d9e8a7b6c5d4e3f2a1b0c9d8e7f6a5b4" }), upstream: { commit: COMMIT, checkedAt: "2026-12-01T10:00:00Z" }, license: "MIT" }),
  skill({ id: "b3", slug: "grill-me", name: "grill-me", description: "A relentless interview. Run by hand.", provenance: "library", enabled: false, source: github("mattpocock/skills", "skills/grill-me", { manualOnly: true }), license: "MIT" }),
  skill({ id: "b4", slug: "release-checklist", name: "release-checklist", description: "Check versions.", provenance: "library", source: { kind: "text" }, license: null }),
];

async function mount(search: string, skills: SkillRecord[]) {
  const replaced: string[] = [];
  const router = { push() {}, replace: (href: string) => void replaced.push(href), prefetch() {}, back() {}, forward() {}, refresh() {} };
  const fetch = stubFetch((call) => (call.path === "/api/skills" ? json({ skills }) : json({ shares: [] })));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (params: string) => act(async () => root.render(
    <AppRouterContext.Provider value={router as never}>
      <SearchParamsContext.Provider value={new URLSearchParams(params)}>
        <QueryClientProvider client={client}><ToastProvider><SkillsPage /></ToastProvider></QueryClientProvider>
      </SearchParamsContext.Provider>
    </AppRouterContext.Provider>,
  ));
  await render(search);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
  return {
    host, replaced, render, calls: fetch.calls,
    tab: (name: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((tab) => tab.textContent?.startsWith(name)),
    async done() { await act(async () => root.unmount()); host.remove(); client.clear(); fetch.restore(); },
  };
}

test("tabs live in the address: Learned by default, the Library's own action, counts, and Roles hidden until it is built", async () => {
  const view = await mount("", [...LEARNED, ...LIBRARY]);
  try {
    const tabs = [...view.host.querySelectorAll('[role="tab"]')].map((tab) => tab.getAttribute("aria-label") ?? tab.textContent);
    assert.deepEqual(tabs, ["Learned 2", "Library 4"], "no Roles tab yet");
    assert.equal(view.tab("Learned")?.getAttribute("aria-selected"), "true");
    assert.match(view.host.querySelector(".page-head")?.textContent ?? "", /Skills\s*New skill/);
    assert.match(view.host.textContent ?? "", /Release notes/);
    assert.doesNotMatch(view.host.textContent ?? "", /Systematic debugging/, "Learned lists no Library skill");
    assert.deepEqual(view.replaced, ["/skills?skill=l1"], "a wide screen opens the first skill");

    await act(async () => view.tab("Library")!.click());
    assert.equal(view.replaced.at(-1), "/skills?tab=library");
    await view.render("tab=library&skill=b2");
    assert.equal(view.tab("Library")?.getAttribute("aria-selected"), "true");
    assert.match(view.host.querySelector(".page-head")?.textContent ?? "", /Add skills/);
    // Back to Learned and again to the Library: each tab keeps the skill it had open.
    await act(async () => view.tab("Learned")!.click());
    assert.equal(view.replaced.at(-1), "/skills");
    await view.render("skill=l1");
    await act(async () => view.tab("Library")!.click());
    assert.equal(view.replaced.at(-1), "/skills?tab=library&skill=b2");
  } finally {
    await view.done();
  }
});

test("a link with only ?skill= opens the tab its skill is on, and the search is kept across tabs", async () => {
  const view = await mount("skill=b1", [...LEARNED, ...LIBRARY]);
  try {
    assert.equal(view.tab("Library")?.getAttribute("aria-selected"), "true");
    assert.ok(view.host.querySelector('[data-skill-detail="b1"]'), "the Library skill is open");
    const search = () => view.host.querySelector<HTMLInputElement>('input[aria-label^="Search"]')!;
    assert.equal(search().placeholder, "Search library…");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(search(), "plan");
      search().dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.match(view.host.textContent ?? "", /1 of 4 skills/);
    await view.render("skill=l1&tab=learned");
    assert.equal(search().value, "plan");
    assert.equal(search().placeholder, "Search skills…");
    assert.match(view.host.textContent ?? "", /No skills match “plan”\./);
  } finally {
    await view.done();
  }
});

test("the Library groups by source, biggest first, then files; cards carry only the chips that apply", async () => {
  const view = await mount("tab=library&skill=b1", LIBRARY);
  try {
    const groups = [...view.host.querySelectorAll("section[aria-label]")].map((section) => section.getAttribute("aria-label"));
    assert.deepEqual(groups, ["obra/superpowers", "mattpocock/skills", "From a file"]);
    assert.match(view.host.textContent ?? "", /4 skills · 3 sources/);
    const card = (id: string) => view.host.querySelector(`[data-item-id="${id}"]`)?.textContent ?? "";
    assert.match(card("b1"), /^Systematic debugging/, "the catalog's name");
    assert.doesNotMatch(card("b1"), /Update available|Edited|Off/);
    assert.match(card("b2"), /Writing plans.*Update available.*Edited/);
    assert.match(card("b3"), /Grill me.*Run by hand.*Off/);
    assert.doesNotMatch(card("b3"), /Run by hand\.$/, "the catalog's trailing note is a chip, not text");
    assert.match(view.host.textContent ?? "", /1 update/);
    assert.ok(view.host.querySelector('button[aria-label="Check for updates"]'));
  } finally {
    await view.done();
  }
});

test("an empty Library suggests popular catalog skills", async () => {
  const view = await mount("tab=library", LEARNED);
  try {
    assert.match(view.host.textContent ?? "", /Nothing in your library yet/);
    const starters = [...view.host.querySelectorAll("[data-catalog-id]")].map((card) => card.getAttribute("data-catalog-id"));
    assert.deepEqual(starters, ["systematic-debugging", "test-driven-development", "frontend-design", "code-review", "security-review", "pr-writer"]);
    assert.doesNotMatch(view.host.textContent ?? "", /installs/, "no footer on these cards");
  } finally {
    await view.done();
  }
});

test("below 1024 px the list comes first and nothing opens by itself; an open skill shows a way back", async () => {
  const realMatch = window.matchMedia;
  Object.defineProperty(window, "matchMedia", { configurable: true, value: (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) });
  try {
    const view = await mount("tab=library", LIBRARY);
    try {
      assert.deepEqual(view.replaced, [], "no skill is opened on a narrow screen");
      await view.render("tab=library&skill=b1");
      const back = [...view.host.querySelectorAll("button")].find((button) => button.textContent?.includes("All skills"));
      assert.ok(back, "a back row");
      await act(async () => back!.click());
      assert.equal(view.replaced.at(-1), "/skills?tab=library");
    } finally {
      await view.done();
    }
  } finally {
    Object.defineProperty(window, "matchMedia", { configurable: true, value: realMatch });
  }
});

test("addresses: tabs, items, and the skills an agent got in its folder", () => {
  assert.equal(skillsHref("learned"), "/skills");
  assert.equal(skillsHref("learned", "l1"), "/skills?skill=l1");
  assert.equal(skillsHref("library", "b1"), "/skills?tab=library&skill=b1");
  assert.equal(skillsHref("roles", "r1"), "/skills?tab=roles&role=r1");
  const skills = [...LEARNED, ...LIBRARY];
  assert.equal(skillFolderHref("owner-release-notes", skills), "/skills?skill=l1");
  assert.equal(skillFolderHref("library-systematic-debugging", skills), "/skills?tab=library&skill=b1");
  assert.equal(skillFolderHref("ensemble-debugging", skills), null, "bundled skills have no page");
  assert.equal(skillFolderHref("owner-gone", skills), null);
});
