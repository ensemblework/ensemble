import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { catalogSkill } from "@ensemble/skill-library/catalog";
import type { SkillRecord, SkillSummary } from "@/lib/api";
import { AskHost } from "../ask-dialog.js";
import { ToastProvider } from "../toast.js";
import { busyNote, groupLibrary, humanSkillName, libraryName, matchLibrary, skillFiles } from "./library.js";
import { LibraryDetail } from "./library-detail.js";
import { summaryOf } from "./skill-data.js";
import { dueSkills, manualCheck, readChecks } from "./update-check.js";
import { json, stubFetch } from "./test-github.js";

(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const OLD = "4f2b8c10d9e8a7b6c5d4e3f2a1b0c9d8e7f6a5b4";
const NEW = "9c1e7a2d0f3b4c5a6e7d8c9b0a1f2e3d4c5b6a79";
/** The commit Ensemble reviewed for the catalog's systematic-debugging, the fixture's entry. */
const REVIEWED = catalogSkill("systematic-debugging")!.source.commit!;
const SHA = "a".repeat(40);

function skill(over: Partial<SkillRecord> = {}): SkillRecord {
  return {
    id: "b1", slug: "systematic-debugging", name: "systematic-debugging", description: "Find the root cause first.", version: 1,
    body: "---\nname: systematic-debugging\ndescription: Find the root cause first.\nlicense: MIT\n---\n\n# Systematic debugging\n\nRun `scripts/find-polluter.sh`.",
    enabled: true, provenance: "library", kind: "library", confidence: 0.5, acceptanceRate: null, minedFrom: 0, evidence: [], lastUsedAt: null,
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

/** A list row (`?view=list`) of a skill. */
const row = (over: Partial<SkillRecord> = {}, catalogName: string | null = null): SkillSummary => ({ ...summaryOf(skill(over)), catalogName });

test("names, files and grouping: the catalog's name, references and scripts, sources biggest first", () => {
  assert.equal(humanSkillName("systematic-debugging"), "Systematic debugging");
  assert.equal(humanSkillName("code_review"), "Code review");
  assert.equal(libraryName(row({ name: "systematic-debugging" }, "Systematic debugging")), "Systematic debugging", "the catalog's name, from the list row");
  assert.equal(libraryName(row({ name: "release-checklist", source: { kind: "text" } })), "Release checklist");

  const github = skill().source as Extract<NonNullable<SkillRecord["source"]>, { kind: "github" }>;

  const files = skillFiles(skill().source);
  assert.deepEqual(files.references.map((file) => file.path), ["references/root-cause-tracing.md", "references/defense-in-depth.md"]);
  assert.deepEqual(files.scripts.map((file) => file.path), ["scripts/find-polluter.sh"]);

  const rows = [
    row({ id: "a" }), row({ id: "b", source: { ...github, repo: "mattpocock/skills" } }), row({ id: "c", source: { ...github, repo: "mattpocock/skills" } }),
    row({ id: "d", source: { kind: "url", url: "https://example.com/SKILL.md", sha256: "b".repeat(64) } }), row({ id: "e", source: { kind: "text" } }),
  ];
  assert.deepEqual(groupLibrary(rows).map((group) => [group.source.label, group.skills.map((row) => row.id).join("")]), [
    ["mattpocock/skills", "bc"], ["obra/superpowers", "a"], ["example.com", "d"], ["From a file", "e"],
  ]);
  assert.deepEqual(matchLibrary(rows, "mattpocock").map((row) => row.id), ["b", "c"], "search reads the source repository");
  assert.deepEqual(matchLibrary(rows, "polluter").map((row) => row.id), [], "the list rows carry no text");
  assert.deepEqual(matchLibrary(rows, "polluter", new Set(["d"])).map((row) => row.id), ["d"], "text matches come from the open skill and the server");
});

test("each row's search text is made once, not on every keystroke", () => {
  let reads = 0;
  const counted = row({ id: "x", description: "Find the root cause first." });
  const description = counted.description;
  Object.defineProperty(counted, "description", { get: () => { reads += 1; return description; } });
  for (const search of ["r", "ro", "roo", "root", "root c"]) matchLibrary([counted], search);
  assert.equal(reads, 1);
  // A changed skill is a new row: its text is made again.
  assert.equal(matchLibrary([{ ...counted, description: "Other words." }], "root").length, 0);
});

test("the daily check: due skills, newer commits saved, a gone source remembered, a busy GitHub retried", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  const rows = [row({ id: "fresh" }), row({ id: "old" }), row({ id: "file", source: { kind: "text" } })];
  assert.deepEqual(dueSkills(rows, { fresh: { at: now - 3_600_000 }, old: { at: now - 25 * 3_600_000 } }, now).map((row) => row.id), ["old"]);
  assert.deepEqual(dueSkills(rows, { old: { at: now - 25 * 3_600_000 } }, now, { "obra/superpowers#main": now - 30 * 60_000 }).map((row) => row.id), [], "a repository whose check ended in the last hour waits");
  assert.deepEqual(dueSkills(rows, { old: { at: now - 25 * 3_600_000 } }, now, { "obra/superpowers#main": now - 61 * 60_000 }).map((row) => row.id), ["fresh", "old"]);
  assert.deepEqual(manualCheck(rows, { "obra/superpowers#main": now - 20_000 }, now), { due: [], waitMs: 40_000 }, "Check for updates waits out the minute");
  assert.deepEqual(manualCheck(rows, { "obra/superpowers#main": now - 61_000 }, now).due.map((row) => row.id), ["fresh", "old"]);
  const upstream = { commit: NEW, checkedAt: "2026-12-02T12:00:00Z" };
  const read = readChecks([
    { id: "a", commit: NEW, changed: true, record: true, upstream },
    { id: "b", commit: OLD, changed: false, record: false, upstream: { ...upstream, commit: OLD } },
    { id: "f", commit: NEW, changed: false, record: true, upstream },
    { id: "c", commit: NEW, changed: true, missing: true, record: true, upstream },
    { id: "d", error: "private_or_missing", message: "gone" },
    { id: "e", error: "rate_limited", message: "GitHub is busy. Try again in a minute.", resetAt: new Date(now + 40 * 60_000).toISOString() },
  ], now);
  assert.deepEqual(read.record.map((row) => row.id), ["a", "f", "c"], "every newer commit is saved, changed or not");
  assert.equal(read.changed, 1);
  assert.deepEqual(read.seen, { a: { at: now }, b: { at: now }, f: { at: now }, c: { at: now, unreachable: true }, d: { at: now, unreachable: true } });
  assert.equal(read.failure, "GitHub is busy. Try again in 40 minutes.", "a busy GitHub says when, and is not remembered as checked");
  assert.equal(busyNote(undefined, now), "GitHub is busy. Try again in a minute.");
  assert.equal(busyNote(new Date(now + 30_000).toISOString(), now), "GitHub is busy. Try again in a minute.");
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

test("the detail reads from SKILL.md: source line, files by kind, history, and Remove goes to Trash naming the roles it leaves, with Undo", async () => {
  const fetch = stubFetch((call) => (call.method === "DELETE" ? json({ undoEntryId: "u1" })
    : call.path === "/api/undo" ? json({ label: "Moved", entryId: "u1" })
    : call.path === "/api/roles" ? json({ roles: [{ id: "r1", name: "Builder", skillIds: ["b1", "x"] }, { id: "r2", name: "Reviewer", skillIds: ["b1"] }, { id: "r3", name: "Tester", skillIds: ["x"] }] })
      : json({ shares: [] })));
  const removed: string[] = [];
  const restored: string[] = [];
  let reviewed = 0;
  const view = await mount(<LibraryDetail skill={skill()} name="Systematic debugging" onReview={() => { reviewed += 1; }} onRemoved={(id) => removed.push(id)} onRestored={(id) => restored.push(id)} />);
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
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    assert.equal(document.body.querySelector('[role="dialog"]'), null, "no question first: Undo is in the notice");
    assert.deepEqual(fetch.calls.filter((call) => call.method === "DELETE").map((call) => call.path), ["/api/skills/b1"]);
    assert.deepEqual(removed, ["b1"]);
    assert.match(document.body.textContent ?? "", /Removed Systematic debugging\. Builder and Reviewer no longer use it\./);
    await act(async () => button(document.body, "Undo")!.click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    assert.ok(fetch.calls.some((call) => call.path === "/api/undo"));
    assert.deepEqual(restored, ["b1"]);

    // Added from the catalog: where main moved since is no update; the commit Ensemble reviewed is.
    await view.render(<LibraryDetail key="h" skill={skill({ upstream: { commit: NEW, checkedAt: "2026-12-02T10:00:00Z" } })} name="Systematic debugging" onReview={() => {}} onRemoved={() => {}} onRestored={() => {}} />);
    assert.equal([...view.host.querySelectorAll('[role="status"]')].some((node) => node.textContent?.includes("Update available")), false);
    // ...and only while the skill holds text the catalog reviewed: here a commit its entry was pinned to before.
    const atReviewed = skill({ edited: true, upstream: { commit: REVIEWED, checkedAt: "2026-12-02T10:00:00Z" } });
    await view.render(<LibraryDetail key="o" skill={atReviewed} name="Systematic debugging" onReview={() => {}} onRemoved={() => {}} onRestored={() => {}} />);
    assert.equal([...view.host.querySelectorAll('[role="status"]')].some((node) => node.textContent?.includes("Update available")), false, "not from a commit the catalog never pinned");
    const entry = catalogSkill("systematic-debugging")!;
    entry.source.earlier = [OLD];
    try {
      await view.render(<LibraryDetail key="u" skill={atReviewed} name="Systematic debugging" onReview={(id) => { reviewed += id === "b1" ? 1 : 0; }} onRemoved={() => {}} onRestored={() => {}} />);
      const banner = [...view.host.querySelectorAll('[role="status"]')].find((node) => node.textContent?.includes("Update available"));
      assert.match(banner?.textContent ?? "", new RegExp(`Update available·${REVIEWED.slice(0, 7)}`));
      assert.match(view.host.querySelector('[data-testid="skill-source"]')?.textContent ?? "", /Edited by you/);
      await act(async () => button(view.host, "Review update")!.click());
      assert.equal(reviewed, 1);
    } finally {
      delete entry.source.earlier;
    }

    await view.render(<LibraryDetail key="g" skill={skill({ license: null })} name="Systematic debugging" unreachable onReview={() => {}} onRemoved={() => {}} onRestored={() => {}} />);
    assert.match(view.host.textContent ?? "", /Its source can't be reached\. It keeps working as it is\./);
    assert.match(view.host.querySelector('[data-testid="skill-source"]')?.textContent ?? "", /No licence/);
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("a skill added from a file says so, with no source link; Remove names no roles when none use it", async () => {
  const fetch = stubFetch((call) => (call.method === "DELETE" ? json({ undoEntryId: "u2" }) : call.path === "/api/roles" ? json({ roles: [] }) : json({ shares: [] })));
  const view = await mount(<LibraryDetail skill={skill({ name: "release-checklist", source: { kind: "text" }, license: null, fetchedAt: "2026-11-20T09:00:00Z" })} name="Release checklist" onReview={() => {}} onRemoved={() => {}} onRestored={() => {}} />);
  try {
    assert.match(view.host.querySelector('[data-testid="skill-source"]')?.textContent ?? "", /Added from a file·Added 20 Nov/);
    assert.equal(view.host.querySelector('a[aria-label^="View source"]'), null);
    assert.equal(button(view.host, /^Files/), undefined);
    await act(async () => button(view.host, /Remove from library/)!.click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    assert.match(document.body.textContent ?? "", /Removed Release checklist\./);
    assert.doesNotMatch(document.body.textContent ?? "", /no longer uses?/);
    assert.ok(button(document.body, "Undo"));
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("the source line: each dot travels with the part after it, so no line ends with one; no wider gap after the licence ⓘ", async () => {
  const view = await mount(<LibraryDetail skill={skill({ edited: true })} name="Systematic debugging" onReview={() => {}} onRemoved={() => {}} onRestored={() => {}} />);
  try {
    const line = view.host.querySelector('[data-testid="skill-source"]')!;
    const parts = [...line.querySelectorAll("[data-source-part]")];
    assert.deepEqual(parts.map((part) => part.textContent), ["obra/superpowers", "·4f2b8c1", "·MIT", "·3 files · 1 script", "·Edited by you"], "the line wraps only between parts");
    for (const part of parts.slice(1)) assert.equal(part.firstElementChild?.getAttribute("aria-hidden"), "true", "the dot leads its part");
    assert.match(parts[0]!.className, /\bml-4\b/, "the first part has no dot, in the dot's place");
    // A dot that starts a line sits in the space the line is moved left by, which is clipped.
    assert.match(line.className, /clip-path:inset\(-12px_-12px_-12px_0\)/);
    assert.match(line.firstElementChild!.className, /-ml-4\b/);
    const tip = line.querySelector('button[aria-label="About the licence"]')!;
    assert.ok(parts[2]!.contains(tip));
    assert.match(parts[2]!.className, /-mr-1\.5\b/, "the ⓘ keeps its own space before the next dot");
  } finally {
    await view.done();
  }
});
