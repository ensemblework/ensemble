import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { diffLines } from "@ensemble/skill-library";
import type { SkillRecord } from "@/lib/api";
import { ToastProvider } from "../toast.js";
import { addedFlagCounts, diffHunks, fileChanges, flagsByLine, newLinesNote } from "./update-diff.js";
import { UpdateReviewDialog } from "./update-review.js";
import { fakeGithub, json, repoOf, stubFetch } from "./test-github.js";

(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const lines = (count: number, prefix = "Line") => Array.from({ length: count }, (_, index) => `${prefix} ${index + 1}`);
const OLD_TEXT = ["---", "name: writing-plans", "description: Use when writing a plan.", "---", "", "# Writing plans", "", ...lines(20), "Save the plan."].join("\n");
const NEW_TEXT = OLD_TEXT.replace("Line 4", "Line four, clearer").replace("Save the plan.", "Run `pnpm install` and check the plan.\nSave the plan.");

test("the diff: hunks with three lines of context, labelled by the new text's lines; flags only on added lines", () => {
  const diff = diffLines(OLD_TEXT, NEW_TEXT);
  assert.deepEqual([diff.added, diff.removed], [2, 1]);
  const hunks = diffHunks(diff.lines);
  assert.deepEqual(hunks.map((hunk) => hunk.label), ["Lines 8 to 14", "Lines 25 to 29"]);
  assert.equal(hunks[0]!.lines.filter((line) => line.kind === "same").length, 6);
  const flags = flagsByLine(NEW_TEXT);
  assert.deepEqual(addedFlagCounts(diff.lines, flags), [["commands", 1]]);
  assert.deepEqual(addedFlagCounts(diffLines(NEW_TEXT, OLD_TEXT).lines, flagsByLine(OLD_TEXT)), [], "a removed command is not a new one");
  assert.equal(newLinesNote("commands", 1), "1 new line asks the agent to run commands.");
  assert.equal(newLinesNote("network", 2), "2 new lines fetch or post to web addresses.");
  assert.equal(newLinesNote("secrets", 1), "1 new line reads keys, tokens or files outside the project.");
  assert.equal(newLinesNote("approvals", 3), "3 new lines tell the agent to skip confirmations.");
  const sha = (char: string) => char.repeat(40);
  assert.deepEqual(fileChanges(
    [{ path: "SKILL.md", size: 1, sha: sha("a") }, { path: "references/a.md", size: 1, sha: sha("b") }],
    [{ path: "SKILL.md", size: 1, sha: sha("c") }, { path: "references/a.md", size: 1, sha: sha("d") }, { path: "scripts/check.sh", size: 1, sha: sha("e"), exec: true }],
  ), { changed: 2, newScripts: ["scripts/check.sh"] });
});

function skill(over: Partial<SkillRecord>, commit: string): SkillRecord {
  return {
    id: "w1", slug: "writing-plans", name: "writing-plans", description: "Use when writing a plan.", version: 2, body: OLD_TEXT, enabled: true, provenance: "library", kind: "library",
    confidence: 0.5, acceptanceRate: null, minedFrom: 0, evidence: [], lastUsedAt: null, versions: [], license: "MIT", fetchedAt: "2026-12-01T09:00:00Z", edited: false,
    source: { kind: "github", repo: "obra/superpowers", ref: "main", commit: "4f2b8c10d9e8a7b6c5d4e3f2a1b0c9d8e7f6a5b4", path: "skills/writing-plans", url: "https://github.com/obra/superpowers", files: [] },
    upstream: { commit, checkedAt: "2026-12-02T10:00:00Z" },
    ...over,
  };
}

async function mount(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><ToastProvider>{node}</ToastProvider></QueryClientProvider>));
  return { async done() { await act(async () => root.unmount()); host.remove(); client.clear(); } };
}

const until = async (check: () => boolean, what: string) => {
  for (let i = 0; i < 100 && !check(); i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  assert.ok(check(), `waited for ${what}: ${document.body.textContent?.slice(0, 300)}`);
};
const dialogText = () => document.querySelector('[role="dialog"]')?.textContent ?? "";

test("an edited skill's review: the new text read from GitHub, the flagged line, the edits warning, and Update", async () => {
  const upstream = repoOf("obra/superpowers", { "skills/writing-plans/SKILL.md": NEW_TEXT });
  const fetch = stubFetch((call) => (call.path.endsWith("/update") ? json({ skill: skill({}, upstream.commit) }) : undefined), fakeGithub([upstream]));
  let closed = 0;
  const view = await mount(<UpdateReviewDialog skill={skill({ edited: true }, upstream.commit)} open onClose={() => { closed += 1; }} />);
  try {
    assert.match(dialogText(), /Update Writing plans/);
    const update = () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((node) => node.textContent?.trim() === "Update")!;
    await until(() => Boolean(document.querySelector('[role="region"][aria-label="Changes in SKILL.md"]')), "the diff");
    const text = dialogText();
    assert.match(text, new RegExp(`4f2b8c1 → ${upstream.commit.slice(0, 7)}`));
    assert.match(text, /\+2 −1 lines in SKILL\.md/);
    assert.match(text, /Files unchanged/);
    assert.match(text, /1 new line asks the agent to run commands\./);
    assert.match(text, /You edited this skill\. Your edits are replaced; your version stays in history\./);
    assert.doesNotMatch(text, /Your current text stays in version history\./, "the edited warning replaces the footer note");
    const flagged = document.querySelector('[data-flag="commands"]');
    assert.match(flagged?.textContent ?? "", /pnpm install.*Runs commands/);
    assert.equal(document.activeElement?.getAttribute("aria-label"), "Changes in SKILL.md", "focus starts on the diff");
    assert.equal(document.querySelector('a[aria-label="Compare on GitHub (opens in a new tab)"]')?.getAttribute("href"), `https://github.com/obra/superpowers/compare/4f2b8c10d9e8a7b6c5d4e3f2a1b0c9d8e7f6a5b4...${upstream.commit}`);
    await act(async () => update().click());
    await until(() => closed === 1, "the dialog to close");
    const sent = fetch.calls.find((call) => call.path === "/api/skills/w1/update")!.body as { body: string; source: { commit: string } };
    assert.equal(sent.body, NEW_TEXT);
    assert.equal(sent.source.commit, upstream.commit);
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("a review that cannot read GitHub says so and tries again; an unedited one keeps the history note", async () => {
  const upstream = repoOf("obra/superpowers", { "skills/writing-plans/SKILL.md": NEW_TEXT });
  const github = fakeGithub([upstream], { rateLimited: true });
  const fetch = stubFetch(() => undefined, github);
  const view = await mount(<UpdateReviewDialog skill={skill({}, upstream.commit)} open onClose={() => {}} />);
  try {
    await until(() => /Could not read the new version from GitHub\. Try again\./.test(dialogText()), "the failure");
    assert.match(dialogText(), /Your current text stays in version history\./);
    assert.equal([...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((node) => node.textContent?.trim() === "Update")?.disabled, true, "nothing to apply");
    assert.ok([...document.querySelectorAll('[role="dialog"] button')].some((node) => node.textContent === "Try again"));
  } finally {
    fetch.restore();
    await view.done();
  }
});
