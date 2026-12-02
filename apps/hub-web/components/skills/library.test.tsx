import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { SkillRecord } from "@/lib/api";
import { AskHost } from "../ask-dialog.js";
import { ToastProvider } from "../toast.js";
import { groupLibrary, hasUpdate, humanSkillName, libraryName, matchLibrary, skillFiles } from "./library.js";
import { LibraryDetail } from "./library-detail.js";
import { dueSkills, readChecks } from "./update-check.js";
import { json, stubFetch } from "./test-github.js";

(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const OLD = "4f2b8c10d9e8a7b6c5d4e3f2a1b0c9d8e7f6a5b4";
const NEW = "9c1e7a2d0f3b4c5a6e7d8c9b0a1f2e3d4c5b6a79";
const SHA = "a".repeat(40);

function skill(over: Partial<SkillRecord> = {}): SkillRecord {
  return {
    id: "b1", slug: "systematic-debugging", name: "systematic-debugging", description: "Find the root cause first.", version: 1,
    body: "---\nname: systematic-debugging\ndescription: Find the root cause first.\nlicense: MIT\n---\n\n# Systematic debugging\n\nRun `scripts/find-polluter.sh`.",
    enabled: true, provenance: "library", confidence: 0.5, acceptanceRate: null, minedFrom: 0, evidence: [], lastUsedAt: null,
    source: {
      kind: "github", repo: "obra/superpowers", ref: "main", commit: OLD, path: "skills/systematic-debugging", url: "https://github.com/obra/superpowers",
      files: [
        { path: "SKILL.md", size: 3912, sha: SHA },
        { path: "references/root-cause-tracing.md", size: 4900, sha: SHA },
        { path: "references/defense-in-depth.md", size: 2200, sha: SHA },
        { path: "scripts/find-polluter.sh", size: 1400, sha: SHA, exec: true },
      ],
      catalogId: "systematic-debugging",
    },
    license: "MIT", fetchedAt: "2026-12-02T09:00:00Z", upstream: null, edited: false,
    versions: [{ id: "v1", version: 1, note: "Added from obra/superpowers · 4f2b8c1", createdAt: "2026-12-02T09:00:00Z", body: "Body" }],
    ...over,
  };
}

test("names, chips and grouping: the catalog's name, update by folder, sources biggest first", () => {
  assert.equal(humanSkillName("systematic-debugging"), "Systematic debugging");
  assert.equal(humanSkillName("code_review"), "Code review");
  assert.equal(libraryName(skill()), "Systematic debugging");
  assert.equal(libraryName(skill({ name: "release-checklist", source: { kind: "text" } })), "Release checklist");

  const github = skill().source as Extract<NonNullable<SkillRecord["source"]>, { kind: "github" }>;
  assert.equal(hasUpdate(skill()), false, "nothing seen upstream");
  assert.equal(hasUpdate(skill({ upstream: { commit: NEW, checkedAt: "2026-12-02T10:00:00Z" } })), true, "a new commit, no folder ids");
  assert.equal(hasUpdate(skill({ source: { ...github, treeSha: SHA }, upstream: { commit: NEW, treeSha: SHA, checkedAt: "2026-12-02T10:00:00Z" } })), false, "the repository moved, the folder did not");
  assert.equal(hasUpdate(skill({ source: { kind: "text" }, upstream: { commit: NEW, checkedAt: "2026-12-02T10:00:00Z" } })), false);

  const files = skillFiles(skill().source);
  assert.deepEqual(files.references.map((file) => file.path), ["references/root-cause-tracing.md", "references/defense-in-depth.md"]);
  assert.deepEqual(files.scripts.map((file) => file.path), ["scripts/find-polluter.sh"]);

  const rows = [
    skill({ id: "a" }), skill({ id: "b", source: { ...github, repo: "mattpocock/skills" } }), skill({ id: "c", source: { ...github, repo: "mattpocock/skills" } }),
    skill({ id: "d", source: { kind: "url", url: "https://example.com/SKILL.md", sha256: "b".repeat(64) } }), skill({ id: "e", source: { kind: "text" } }),
  ];
  assert.deepEqual(groupLibrary(rows).map((group) => [group.source.label, group.skills.map((row) => row.id).join("")]), [
    ["mattpocock/skills", "bc"], ["obra/superpowers", "a"], ["example.com", "d"], ["From a file", "e"],
  ]);
  assert.deepEqual(matchLibrary(rows, "mattpocock").map((row) => row.id), ["b", "c"], "search reads the source repository");
});

test("the daily check: due skills, a moved folder saved, a gone source remembered, a busy GitHub retried", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  const rows = [skill({ id: "fresh" }), skill({ id: "old" }), skill({ id: "file", source: { kind: "text" } })];
  assert.deepEqual(dueSkills(rows, { fresh: { at: now - 3_600_000 }, old: { at: now - 25 * 3_600_000 } }, now).map((row) => row.id), ["old"]);
  const upstream = { commit: NEW, checkedAt: "2026-12-02T12:00:00Z" };
  const read = readChecks([
    { id: "a", commit: NEW, changed: true, upstream },
    { id: "b", commit: OLD, changed: false, upstream: { ...upstream, commit: OLD } },
    { id: "c", commit: NEW, changed: true, missing: true, upstream },
    { id: "d", error: "private_or_missing", message: "gone" },
    { id: "e", error: "rate_limited", message: "GitHub is busy. Try again in a minute." },
  ], now);
  assert.deepEqual(read.changed.map((row) => row.id), ["a"]);
  assert.deepEqual(read.seen, { a: { at: now }, b: { at: now }, c: { at: now, unreachable: true }, d: { at: now, unreachable: true } });
  assert.equal(read.failure, "GitHub is busy. Try again in a minute.", "a busy GitHub is not remembered as checked");
});

async function mount(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (next: React.ReactNode) => act(async () => root.render(<QueryClientProvider client={client}><ToastProvider><AskHost />{next}</ToastProvider></QueryClientProvider>));
  await render(node);
  return { host, render, async done() { await act(async () => root.unmount()); host.remove(); client.clear(); } };
}

const button = (root: ParentNode, text: string | RegExp) => [...root.querySelectorAll("button")].find((node) => (typeof text === "string" ? node.textContent?.trim() === text : text.test(node.textContent ?? "")));

test("the detail reads from SKILL.md: source line, files by kind, history, and Remove names the roles it leaves", async () => {
  const fetch = stubFetch((call) => (call.method === "DELETE" ? new Response(null, { status: 204 }) : json({ shares: [] })));
  const removed: string[] = [];
  let reviewed = 0;
  const view = await mount(<LibraryDetail skill={skill({ roles: ["Builder", "Reviewer"] })} onReview={() => { reviewed += 1; }} onRemoved={(id) => removed.push(id)} />);
  try {
    assert.equal(view.host.querySelector("h2")?.textContent, "Systematic debugging");
    assert.equal(view.host.querySelector('input[aria-label="Skill name"]'), null, "the name is text, not a field");
    const source = view.host.querySelector('[data-testid="skill-source"]')?.textContent ?? "";
    assert.match(source, /obra\/superpowers·4f2b8c1·MIT/);
    assert.match(source, /3 files · 1 script/);
    assert.match(source, /Fetched 2 Dec/);
    assert.equal(view.host.querySelector('a[aria-label="View source (opens in a new tab)"]')?.getAttribute("href"), `https://github.com/obra/superpowers/tree/${OLD}/skills/systematic-debugging`);
    assert.equal(view.host.querySelector('[role="status"]')?.textContent?.includes("Update available"), undefined, "no banner without a newer version");

    await act(async () => button(view.host, /^Files/)!.click());
    assert.match(view.host.textContent ?? "", /Reference files/);
    assert.match(view.host.textContent ?? "", /Scripts the agent may run/);
    assert.equal(view.host.querySelector('a[aria-label="scripts/find-polluter.sh (opens in a new tab)"]')?.getAttribute("href"), `https://github.com/obra/superpowers/blob/${OLD}/skills/systematic-debugging/scripts/find-polluter.sh`);
    await act(async () => button(view.host, "Version history")!.click());
    assert.match(view.host.textContent ?? "", /v1 · Added from obra\/superpowers · 4f2b8c1/);

    await act(async () => button(view.host, /Remove from library/)!.click());
    assert.match(document.body.textContent ?? "", /Remove Systematic debugging\?/);
    assert.match(document.body.textContent ?? "", /Builder and Reviewer use it\. It leaves them too\./);
    await act(async () => button(document.body, "Remove")!.click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    assert.deepEqual(fetch.calls.filter((call) => call.method === "DELETE").map((call) => call.path), ["/api/skills/b1"]);
    assert.deepEqual(removed, ["b1"]);

    await view.render(<LibraryDetail key="u" skill={skill({ edited: true, upstream: { commit: NEW, checkedAt: "2026-12-02T10:00:00Z" } })} onReview={() => { reviewed += 1; }} onRemoved={() => {}} />);
    const banner = [...view.host.querySelectorAll('[role="status"]')].find((node) => node.textContent?.includes("Update available"));
    assert.match(banner?.textContent ?? "", /Update available·9c1e7a2/);
    assert.match(view.host.querySelector('[data-testid="skill-source"]')?.textContent ?? "", /Edited by you/);
    await act(async () => button(view.host, "Review update")!.click());
    assert.equal(reviewed, 1);

    await view.render(<LibraryDetail key="g" skill={skill({ license: null })} unreachable onReview={() => {}} onRemoved={() => {}} />);
    assert.match(view.host.textContent ?? "", /Its source can't be reached\. It keeps working as it is\./);
    assert.match(view.host.querySelector('[data-testid="skill-source"]')?.textContent ?? "", /No licence/);
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("a skill added from a file says so, with no source link", async () => {
  const view = await mount(<LibraryDetail skill={skill({ name: "release-checklist", source: { kind: "text" }, license: null, fetchedAt: "2026-11-20T09:00:00Z" })} onReview={() => {}} onRemoved={() => {}} />);
  try {
    assert.match(view.host.querySelector('[data-testid="skill-source"]')?.textContent ?? "", /Added from a file·Added 20 Nov/);
    assert.equal(view.host.querySelector('a[aria-label^="View source"]'), null);
    assert.equal(button(view.host, /^Files/), undefined);
  } finally {
    await view.done();
  }
});
