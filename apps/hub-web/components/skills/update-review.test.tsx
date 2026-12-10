import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { diffLines } from "@ensemble/skill-library/import";
import type { SkillRecord } from "@/lib/api";
import { ToastProvider } from "../toast.js";
import { addedFlagCounts, diffHunks, fileChanges, flagsByLine, newLinesNote } from "./update-diff.js";
import { LineCounts, UpdateReviewDialog } from "./update-review.js";
import { LibraryDetail } from "./library-detail.js";
import { useSkill } from "./skill-data.js";
import { SAVE_DELAY_MS } from "./learned-skills.js";
import { fakeGithub, json, repoOf, skillServer, stubFetch } from "./test-github.js";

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
  assert.equal(newLinesNote("loadCommands", 1), "1 new line runs a command when the skill loads.");
  assert.equal(newLinesNote("loadCommands", 2), "2 new lines run commands when the skill loads.");
  const loads = flagsByLine("Intro\nThe branch is !`git branch --show-current` now.");
  assert.deepEqual(loads.get(2), ["loadCommands"], "a command that runs as the skill loads is a line flag");
  const sha = (char: string) => char.repeat(40);
  assert.deepEqual(fileChanges(
    [{ path: "SKILL.md", size: 1, sha: sha("a") }, { path: "references/a.md", size: 1, sha: sha("b") }],
    [{ path: "SKILL.md", size: 1, sha: sha("c") }, { path: "references/a.md", size: 1, sha: sha("d") }, { path: "scripts/check.sh", size: 1, sha: sha("e"), exec: true }],
  ), { changed: 2, newScripts: ["scripts/check.sh"] });
});

test("hunk labels count lines of the new text only, also where a hunk starts or ends with removed lines", () => {
  const before = ["Gone one", "Gone two", ...lines(12), "Tail one", "Tail two"].join("\n");
  const after = [...lines(12)].join("\n");
  const hunks = diffHunks(diffLines(before, after).lines);
  assert.deepEqual(hunks.map((hunk) => hunk.label), ["Lines 1 to 3", "Lines 10 to 12"], "removed lines sit at the new line in their place");
  const many = diffHunks(diffLines(["a", ...lines(10), "b", ...lines(10, "More"), "c"].join("\n"), ["A", ...lines(10), "B", ...lines(10, "More"), "C"].join("\n")).lines);
  assert.equal(new Set(many.map((hunk) => hunk.label)).size, many.length, "labels do not repeat");
});

test("the header leaves out a side that is zero", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    for (const [added, removed, text] of [[7, 0, "+7 lines in SKILL.md"], [0, 3, "−3 lines in SKILL.md"], [5, 1, "+5 −1 lines in SKILL.md"], [1, 0, "+1 line in SKILL.md"], [0, 0, "SKILL.md unchanged"]] as const) {
      await act(async () => root.render(<LineCounts added={added} removed={removed} />));
      assert.equal(host.textContent, text);
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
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
  const view = await mount(<UpdateReviewDialog skill={skill({ edited: true }, upstream.commit)} name="Writing plans" open onClose={() => { closed += 1; }} />);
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
    const sent = fetch.calls.find((call) => call.path === "/api/skills/w1/update")!.body as { body: string; source: { commit: string }; expectedVersion: number };
    assert.equal(sent.body, NEW_TEXT);
    assert.equal(sent.expectedVersion, 2, "the version on screen");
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
  const view = await mount(<UpdateReviewDialog skill={skill({}, upstream.commit)} name="Writing plans" open onClose={() => {}} />);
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

test("after Update, the next edit of SKILL.md is compared with the new text: no conflict about the person's own change", async () => {
  const upstream = repoOf("obra/superpowers", { "skills/writing-plans/SKILL.md": NEW_TEXT });
  const server = skillServer(skill({ versions: [{ id: "v2", version: 2, note: "added", createdAt: "2026-12-01T09:00:00Z", body: OLD_TEXT }] }, upstream.commit));
  const fetch = stubFetch((call) => {
    if (call.path.startsWith("/api/sharing")) return json({ shares: [] });
    if (call.path !== "/api/skills/w1/update") return server.answer(call);
    const sent = call.body as { body: string; source: SkillRecord["source"] };
    return json({ skill: server.set({ body: sent.body, source: sent.source, edited: false }) });
  }, fakeGithub([upstream]));
  function Open() {
    const skill = useSkill("w1").data?.skill;
    const [reviewing, setReviewing] = useState(true);
    if (!skill) return null;
    return (
      <>
        <LibraryDetail key={skill.id} skill={skill} name="Writing plans" onReview={() => {}} onRemoved={() => {}} onRestored={() => {}} />
        {reviewing ? <UpdateReviewDialog skill={skill} name="Writing plans" open onClose={() => setReviewing(false)} /> : null}
      </>
    );
  }
  const view = await mount(<Open />);
  try {
    const update = () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((node) => node.textContent?.trim() === "Update");
    await until(() => Boolean(update() && !update()!.disabled), "the review");
    await act(async () => update()!.click());
    await until(() => !document.querySelector('[role="dialog"]'), "the dialog to close");
    const editor = () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="SKILL.md"]')!;
    assert.equal(editor().value, NEW_TEXT);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor(), `${NEW_TEXT}\nKeep plans short.`);
      editor().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, SAVE_DELAY_MS + 50)); });
    const saves = fetch.calls.filter((call) => call.method === "PATCH").map((call) => call.body as { body: string; _base: { body: string } });
    assert.deepEqual(saves.map((save) => save._base), [{ body: NEW_TEXT }], "the base is the updated text, not the text before it");
    assert.equal(server.conflicts.length, 0, "no 409");
    assert.equal(server.skill.body, `${NEW_TEXT}\nKeep plans short.`);
    assert.equal(document.querySelector('[data-testid="skill-save-state"]')?.textContent, "Saved");
  } finally {
    fetch.restore();
    await view.done();
  }
});
