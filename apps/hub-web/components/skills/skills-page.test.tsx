import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { catalogSkill } from "@ensemble/skill-library/catalog";
import SkillsPage from "@/app/(hub)/skills/page";
import type { SkillRecord, SkillSummary } from "@/lib/api";
import { ToastProvider } from "../toast.js";
import { SAVE_DELAY_MS } from "./learned-skills.js";
import { summaryOf } from "./skill-data.js";
import { skillFolderHref, skillsHref } from "./skills-page.js";
import { json, stubFetch, type ApiCall } from "./test-github.js";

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

/** A skill as `GET /api/skills?view=list` sends it: no text or versions, the catalog's name. */
function row(skill: SkillRecord): SkillSummary {
  const catalogId = skill.source?.kind === "github" ? skill.source.catalogId : undefined;
  return { ...summaryOf(skill), createdAt: "2026-12-01T09:00:00Z", updatedAt: "2026-12-01T09:00:00Z", catalogName: (catalogId && catalogSkill(catalogId)?.name) || null };
}

type Answer = (call: ApiCall) => Response | undefined;

/** The page against a stubbed API: the list view, each skill by id, the text search (`search`), and `answer` first. */
async function mount(search: string, skills: SkillRecord[], options: { answer?: Answer; textHits?: string[]; client?: QueryClient } = {}) {
  const replaced: string[] = [];
  const router = { push() {}, replace: (href: string) => void replaced.push(href), prefetch() {}, back() {}, forward() {}, refresh() {} };
  const fetch = stubFetch((call) => {
    const answered = options.answer?.(call);
    if (answered) return answered;
    if (call.path === "/api/skills?view=list") return json({ skills: skills.map(row) });
    const one = /^\/api\/skills\/([^/?]+)$/.exec(call.path);
    if (one && call.method === "GET") {
      const found = skills.find((skill) => skill.id === one[1]);
      return found ? json({ skill: found }) : json({ error: "Skill not found." }, 404);
    }
    if (call.path.startsWith("/api/context/search?")) {
      const q = new URL(`http://x${call.path}`).searchParams.get("q") ?? "";
      return json({ query: q, results: [], terms: q.split(/\s+/), hits: (options.textHits ?? []).map((id) => ({ kind: "skill", id, why: ["every word"] })) });
    }
    return json({ shares: [] });
  });
  const client = options.client ?? new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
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
    host, replaced, render, client, calls: fetch.calls,
    buttons: () => [...host.querySelectorAll("button")].map((button) => button.textContent?.trim() ?? ""),
    reads: (path: string) => fetch.calls.filter((call) => call.method === "GET" && call.path === path).length,
    tab: (name: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((tab) => tab.textContent?.startsWith(name)),
    async type(value: string) {
      const box = host.querySelector<HTMLInputElement>('input[aria-label^="Search"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, value);
        box.dispatchEvent(new Event("input", { bubbles: true }));
      });
    },
    async done() { await act(async () => root.unmount()); host.remove(); client.clear(); fetch.restore(); },
  };
}

test("tabs live in the address: Learned by default, the Library's own action, counts, and Roles hidden until it is built", async () => {
  const view = await mount("", [...LEARNED, ...LIBRARY]);
  try {
    const tabs = [...view.host.querySelectorAll('[role="tab"]')].map((tab) => tab.getAttribute("aria-label") ?? tab.textContent);
    assert.deepEqual(tabs, ["Learned 2", "Library 4"], "no Roles tab yet");
    assert.equal(view.tab("Learned")?.getAttribute("aria-selected"), "true");
    assert.equal(view.host.querySelector("h1")?.textContent, "Skills");
    assert.ok(view.buttons().includes("New skill"), "Learned's action");
    assert.ok(!view.buttons().includes("Add skills"));
    assert.match(view.host.textContent ?? "", /Release notes/);
    assert.doesNotMatch(view.host.textContent ?? "", /Systematic debugging/, "Learned lists no Library skill");
    assert.deepEqual(view.replaced, ["/skills?skill=l1"], "a wide screen opens the first skill");

    await act(async () => view.tab("Library")!.click());
    assert.equal(view.replaced.at(-1), "/skills?tab=library");
    await view.render("tab=library&skill=b2");
    assert.equal(view.tab("Library")?.getAttribute("aria-selected"), "true");
    assert.ok(view.buttons().includes("Add skills"), "the Library's action");
    assert.ok(!view.buttons().includes("New skill"));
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
    await view.type("plan");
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

test("an empty Library suggests popular catalog skills, with the catalog loaded only then", async () => {
  const view = await mount("tab=library", LEARNED);
  try {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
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

const wait = (ms = 20) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 100 && !check(); i += 1) await wait(10);
  assert.ok(check(), `waited for ${what}`);
}

test("lists and counts read the list view; the open skill reads its own text and versions", async () => {
  const view = await mount("tab=library&skill=b1", [...LEARNED, ...LIBRARY]);
  try {
    assert.equal(view.reads("/api/skills?view=list"), 1);
    assert.equal(view.reads("/api/skills"), 0, "never every skill with its text");
    assert.equal(view.reads("/api/skills/b1"), 1);
    assert.match(view.host.querySelector('[data-skill-detail="b1"] h2')?.textContent ?? "", /Systematic debugging/, "the detail shows its row's name");
    assert.match(view.host.querySelector('[data-testid="skill-source"]')?.textContent ?? "", /obra\/superpowers/);
    await view.render("tab=library&skill=b2");
    await wait();
    assert.equal(view.reads("/api/skills/b2"), 1);
    assert.equal(view.reads("/api/skills?view=list"), 1, "opening another skill reads only that one");
  } finally {
    await view.done();
  }
});

test("a toggle and an autosave change their row from the answer; only the open skill is read again", async () => {
  const b1 = LIBRARY[0]!;
  const view = await mount("tab=library&skill=b1", LIBRARY, {
    answer: (call) => {
      if (call.method !== "PATCH") return undefined;
      const body = call.body as { enabled?: boolean; body?: string };
      return json({ skill: { ...b1, versions: undefined, ...(body.enabled !== undefined ? { enabled: body.enabled } : {}), ...(body.body !== undefined ? { body: body.body, version: 2, edited: true } : {}) } });
    },
  });
  try {
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-item-id="b1"] [role="switch"]')!.click());
    await wait();
    assert.match(view.host.querySelector('[data-item-id="b1"]')?.textContent ?? "", /Off/, "the row is off");
    assert.equal(view.reads("/api/skills?view=list"), 1);
    assert.equal(view.reads("/api/skills/b1"), 1, "a toggle makes no new version: nothing is read");

    const editor = view.host.querySelector<HTMLTextAreaElement>('[data-skill-detail="b1"] textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, "Changed text");
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await wait(SAVE_DELAY_MS + 60);
    assert.equal(view.calls.filter((call) => call.method === "PATCH" && (call.body as { body?: string }).body === "Changed text").length, 1);
    assert.match(view.host.querySelector('[data-item-id="b1"]')?.textContent ?? "", /Edited/, "the row says Edited, from the answer");
    assert.equal(view.reads("/api/skills?view=list"), 1, "the list is not read again");
    assert.equal(view.reads("/api/skills/b1"), 2, "the open skill is read again for its new version");
  } finally {
    await view.done();
  }
});

test("typing in the search never re-renders the open skill", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  // Every render of the detail reads `lastUsedAt` (its save line): count the reads.
  let renders = 0;
  const counted = { ...LIBRARY[0]! };
  Object.defineProperty(counted, "lastUsedAt", { enumerable: true, get: () => { renders += 1; return null; } });
  client.setQueryData(["skill", "b1"], { skill: counted });
  const view = await mount("tab=library&skill=b1", LIBRARY, { client });
  try {
    assert.ok(view.host.querySelector('[data-skill-detail="b1"]'));
    await wait(60);
    const before = renders;
    for (const text of ["p", "pl", "pla", "plan"]) await view.type(text);
    assert.match(view.host.textContent ?? "", /1 of 4 skills/);
    assert.equal(renders, before, "the detail did not render again");
  } finally {
    await view.done();
  }
});

test("search: names, descriptions and sources on the list; text through the open skill and the server's search", async () => {
  const learned = [
    skill({ id: "l1", slug: "release-notes", name: "Release notes", description: "Group merged PRs", body: "Mention every replay event." }),
    skill({ id: "l2", slug: "review-migrations", name: "Review migrations", body: "Check the replay window too." }),
    skill({ id: "l3", slug: "weekly-recap", name: "Weekly recap", body: "Short." }),
  ];
  const view = await mount("skill=l1", learned, { textHits: ["l2"] });
  try {
    await view.type("merged");
    assert.match(view.host.textContent ?? "", /1 of 3 skills/, "a description word");
    await view.type("rep");
    assert.match(view.host.textContent ?? "", /1 of 3 skills/, "the open skill's text matches at once");
    assert.ok(view.host.querySelector('[data-item-id="l1"]'));
    await until(() => /2 of 3 skills/.test(view.host.textContent ?? ""), "the server's answer");
    assert.ok(view.calls.some((call) => call.path.startsWith("/api/context/search?") && call.path.includes("q=rep")), "3 characters ask the server");
    assert.ok(view.host.querySelector('[data-item-id="l2"]'));
    assert.equal(view.host.querySelector('[data-item-id="l3"]'), null);
    await view.type("re");
    await wait(300);
    assert.equal(view.calls.filter((call) => call.path.startsWith("/api/context/search?") && call.path.includes("q=re&")).length, 0, "under 3 characters stays on the list");
  } finally {
    await view.done();
  }
});
