import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { SkillRecord, SkillSummary } from "@/lib/api";
import { ToastProvider } from "../toast.js";
import { AddSkillsDialog } from "./add-skills-dialog.js";
import { addBatches, filterCatalog, freeSlug, readFailure } from "./add-skills.js";
import { LibraryDetail } from "./library-detail.js";
import { useSkill } from "./skill-data.js";
import { SAVE_DELAY_MS } from "./learned-skills.js";
import { fakeGithub, json, repoOf, skillServer, stubFetch, type ApiCall, type FakeGithub } from "./test-github.js";
import { CATALOG, SkillImportError } from "@ensemble/skill-library";

(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });
// The category chips measure whether they scroll.
Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: class { observe() {} unobserve() {} disconnect() {} } });

const md = (name: string, description: string, body = "") => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\n${body}\n`;

const ACME = repoOf("acme/skills", {
  "skills/alpha/SKILL.md": md("alpha", "Use when testing alpha.", "Run `npm install left-pad` first."),
  "skills/beta/SKILL.md": md("beta", "Use when testing beta."),
  "skills/code-review/SKILL.md": md("code-review", "Use when reviewing code."),
  "skills/gamma/SKILL.md": md("gamma", "Use when testing gamma."),
  "skills/huge/SKILL.md": md("huge", "Use when testing a huge skill.", "x".repeat(100_100)),
  "skills/alpha/scripts/setup.sh": { text: "echo hi\n", mode: "100755" },
});
const SOLO = repoOf("solo/one", { "SKILL.md": md("one", "Use when there is one skill.", "Plain steps.") });
const EMPTY = repoOf("acme/empty", { "README.md": "Nothing here.\n" });

function skill(over: Partial<SkillSummary>): SkillSummary {
  return { id: "x", slug: "x", name: "x", description: "", version: 1, enabled: true, provenance: "library", kind: "library", confidence: 0.5, minedFrom: 0, lastUsedAt: null, createdAt: "2026-12-01T09:00:00Z", updatedAt: "2026-12-01T09:00:00Z", source: null, fileCount: 0, catalogName: null, license: null, fetchedAt: null, upstream: null, edited: false, ...over };
}
const gammaSource = { kind: "github" as const, repo: "acme/skills", ref: "main", commit: ACME.commit, path: "skills/gamma", url: "https://github.com/acme/skills", files: [] };
const LIBRARY = [
  skill({ id: "g1", slug: "gamma", name: "gamma", source: gammaSource }),
  skill({ id: "c1", slug: "code-review", name: "code-review", version: 4, source: { ...gammaSource, repo: "mattpocock/skills", path: "skills/code-review" } }),
];

const wait = (ms = 20) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 100 && !check(); i += 1) await wait(10);
  assert.ok(check(), `waited for ${what}; the dialog says: ${document.body.textContent?.slice(0, 400)}`);
}

async function mount(github: FakeGithub, initial?: { input?: string; catalogId?: string }, options: { answer?: (call: ApiCall) => Response | Promise<Response> | undefined; beside?: React.ReactNode } = {}) {
  let added = 0;
  const fetch = stubFetch((call) => {
    const answered = options.answer?.(call);
    if (answered) return answered as Response;
    if (call.path === "/api/skills/library") {
      const items = (call.body as { items: unknown[] }).items;
      return json({ added: items.map(() => ({ id: `new-${(added += 1)}`, slug: "new", name: "new" })), already: [], errors: [] });
    }
    return undefined;
  }, github);
  const closed: Array<string | undefined> = [];
  const landed: string[] = [];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><ToastProvider>{options.beside}<AddSkillsDialog open initial={initial} library={LIBRARY} skills={LIBRARY} onClose={(id) => closed.push(id)} onAdded={(id) => landed.push(id)} /></ToastProvider></QueryClientProvider>));
  await wait();
  const field = () => document.querySelector<HTMLInputElement>('input[aria-label="Search skills, or paste a link"]')!;
  return {
    calls: fetch.calls, closed, landed, client, field,
    async close() {
      await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')!.click());
    },
    async drop(file: { name: string; text: () => Promise<string> }) {
      await act(async () => {
        const event = new Event("drop", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "dataTransfer", { value: { files: [file], types: ["Files"] } });
        field().dispatchEvent(event);
      });
    },
    text: () => document.querySelector('[role="dialog"]')?.textContent ?? "",
    async type(value: string) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
        field().dispatchEvent(new Event("input", { bubbles: true }));
      });
    },
    async paste(value: string) {
      await act(async () => {
        const event = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "clipboardData", { value: { getData: () => value } });
        field().dispatchEvent(event);
      });
    },
    async enter() {
      await act(async () => field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    },
    async click(text: string | RegExp) {
      const found = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((node) => (typeof text === "string" ? node.textContent?.trim() === text : text.test(node.textContent ?? "")));
      assert.ok(found, `no button ${text}`);
      await act(async () => found!.click());
    },
    async done() { await act(async () => root.unmount()); host.remove(); client.clear(); fetch.restore(); },
  };
}

test("one field searches the catalog: most installed first, a category, words, and nothing found", async () => {
  const view = await mount(fakeGithub([]));
  try {
    assert.equal(document.activeElement, view.field(), "the field has focus");
    assert.match(view.text(), new RegExp(`Popular skills, most installed first${CATALOG.skills.length}`));
    const installs = filterCatalog("", null).map((skill) => skill.popularity?.installs ?? 0);
    assert.deepEqual(installs, [...installs].sort((a, b) => b - a));
    await view.click(/^Testing$/);
    assert.match(view.text(), /Testing and TDD\d/);
    await view.type("playwright");
    assert.match(view.text(), /Matches2/, "words within the chosen category");
    await view.type("zzzz");
    assert.match(view.text(), /Nothing in the catalog matches “zzzz”\. Paste a link to add a skill from anywhere on GitHub\./);
    await view.type("obra/superpowers");
    assert.match(view.text(), /Read obra\/superpowers · find its skills on GitHub/);
    assert.match(view.text(), /In the catalog from obra\/superpowers\d+/);
    assert.equal(document.querySelector('[aria-label="Categories"]'), null, "a source hides the chips");
  } finally {
    await view.done();
  }
});

test("a repository with several skills: a pick list with what is in the library apart, too long and names in use, then Add", async () => {
  const view = await mount(fakeGithub([ACME]));
  try {
    await view.type("npx skills add acme/skills");
    assert.match(view.text(), /Read acme\/skills/);
    await view.enter();
    await until(() => /skills found/.test(view.text()), "the pick list");
    assert.match(view.text(), /5 skills found/);
    assert.match(view.text(), /Over 100,000 characters: too long to add\./);
    assert.match(view.text(), /Adds as code-review-2: you have a skill with this name\./);
    assert.match(view.text(), /Already in your library1/);
    const boxes = [...document.querySelectorAll<HTMLInputElement>('[aria-label="Skills to add"] input[type="checkbox"]')];
    assert.deepEqual(boxes.map((box) => box.disabled), [false, false, false, true], "the too-long one is last and cannot be chosen");
    assert.match(view.text(), /0 selected/);
    await view.click("Select all");
    assert.match(view.text(), /3 selected/);
    await view.click("Add 3 skills");
    await until(() => /Added 3 skills from acme\/skills\./.test(view.text()), "the result line");
    const posts = view.calls.filter((call) => call.method === "POST" && call.path === "/api/skills/library").map((call) => call.body as { items: Array<{ source: { path: string } }> });
    assert.equal(posts.length, 1, "one request for the batch");
    assert.deepEqual(posts[0]!.items.map((item) => item.source.path).sort(), ["skills/alpha", "skills/beta", "skills/code-review"]);
    assert.equal(view.field().value, "", "back on the catalog with the field cleared");
  } finally {
    await view.done();
  }
});

test("a pasted link reads at once; one skill opens its preview with flags and facts; Add returns to the catalog", async () => {
  const view = await mount(fakeGithub([SOLO]));
  try {
    await view.paste("https://github.com/solo/one");
    await until(() => /About it/.test(view.text()), "the preview");
    assert.match(view.text(), /Nothing flagged: no commands, web addresses, keys or skipped confirmations\./);
    assert.match(view.text(), /Nameone/);
    assert.match(view.text(), /Licence\s*MIT/);
    assert.match(view.text(), /It turns on when you add it\. You can turn it off on its card\./);
    await view.click("Add to library");
    await until(() => /Added One\./.test(view.text()), "the result line");
    await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')!.click());
    assert.deepEqual(view.closed, ["new-1"], "closing opens the added skill");
  } finally {
    await view.done();
  }
});

test("the reasons a source cannot be read are one line each", async () => {
  const github = fakeGithub([ACME, EMPTY], { private: ["acme/private"] });
  github.calls.length = 0;
  const view = await mount(github);
  try {
    await view.type("acme/private");
    await view.enter();
    await until(() => /Can't read this repository/.test(view.text()), "the private note");
    assert.match(view.text(), /If it is private, add it with the CLI:ensemble skills add acme\/private/);
    assert.ok(document.querySelector('button[aria-label="Copy the command"]'));
    await view.type("acme/empty");
    assert.doesNotMatch(view.text(), /Can't read/, "typing clears the note");
    await view.enter();
    await until(() => /No SKILL\.md found at this link\./.test(view.text()), "the nothing-found note");
    await view.type("https://gitlab.com/acme/skills");
    assert.match(view.text(), /Only GitHub repositories can be read for now\./);
  } finally {
    await view.done();
  }
  const busy = await mount(fakeGithub([ACME], { rateLimited: true }));
  try {
    await busy.type("acme/skills");
    await busy.enter();
    await until(() => /GitHub is busy\. Try again in a minute\./.test(busy.text()), "the rate limit note");
  } finally {
    await busy.done();
  }
});

test("a catalog skill already in the library, or one whose name is taken, says so before adding", async () => {
  const gamma = repoOf("acme/skills", { "skills/gamma/SKILL.md": md("gamma", "Use when testing gamma.") });
  const view = await mount(fakeGithub([gamma]), { input: "acme/skills@gamma" });
  try {
    await until(() => /Already in your library\./.test(view.text()), "the already note");
    await view.click("Open in library");
    assert.deepEqual(view.closed, ["g1"]);
  } finally {
    await view.done();
  }
  const review = repoOf("other/skills", { "skills/code-review/SKILL.md": md("code-review", "Use when reviewing code.") });
  const taken = await mount(fakeGithub([review]), { input: "other/skills" });
  try {
    await until(() => /You have a skill named/.test(taken.text()), "the name in use note");
    assert.match(taken.text(), /You have a skill named code-review from mattpocock\/skills\./);
    assert.ok([...document.querySelectorAll("button")].some((node) => node.textContent === "Replace yours"));
    await taken.click("Add as code-review-2");
    await until(() => /Added Code review\./.test(taken.text()), "the add");
  } finally {
    await taken.done();
  }
});

test("adds go in requests under the server's caps: 50 skills and 4 MiB each", () => {
  const small = Array.from({ length: 120 }, (_, index) => ({ body: `skill ${index}` }));
  assert.deepEqual(addBatches(small).map((batch) => batch.length), [50, 50, 20]);
  const large = Array.from({ length: 40 }, () => ({ body: "x".repeat(99_000) }));
  const sizes = addBatches(large).map((batch) => batch.length);
  assert.deepEqual(sizes, [35, 5], "under 3.5 MB each");
  assert.deepEqual(addBatches(large).flat(), large, "every skill once, in order");
});

test("helpers: the next free name and the failure lines", () => {
  assert.equal(freeSlug([skill({ slug: "code-review" }), skill({ slug: "code-review-2" })], "code-review"), "code-review-3");
  const input = { kind: "github" as const, repo: "a/b", skills: [] };
  assert.deepEqual(readFailure(new SkillImportError("private_or_missing", "x"), input), { kind: "cli", text: "Can't read this repository. If it is private, add it with the CLI:", command: "ensemble skills add a/b", lock: true });
  assert.equal(readFailure(new SkillImportError("network", "x"), input).text, "Could not reach GitHub. Check your connection and try again.");
  const link = { kind: "url" as const, url: "https://example.com/SKILL.md", skills: [] };
  assert.deepEqual(readFailure(new SkillImportError("network", "x"), link), { kind: "cli", text: "This site does not let your browser read the file. Add it with the CLI:", command: "ensemble skills add https://example.com/SKILL.md", lock: false });
});

test("closing the dialog stops a GitHub read on its way", async () => {
  const signals: AbortSignal[] = [];
  const hanging: FakeGithub = {
    api: "https://api.test", raw: "https://raw.test", calls: [],
    fetch: (_input, init) => new Promise<Response>((_resolve, reject) => {
      const signal = (init as { signal?: AbortSignal } | undefined)?.signal;
      if (signal) {
        signals.push(signal);
        signal.addEventListener("abort", () => reject(signal.reason));
      }
    }),
  };
  const view = await mount(hanging, { input: "acme/skills" });
  try {
    await until(() => /Reading acme\/skills…/.test(view.text()), "the read");
    assert.ok(signals.length > 0, "GitHub is asked with a signal");
    await view.close();
    assert.ok(signals.every((signal) => signal.aborted), "every request is aborted");
    assert.deepEqual(view.closed, [undefined]);
  } finally {
    await view.done();
  }
});

test("a shared link to another site waits for Enter; a GitHub one reads at once", async () => {
  const view = await mount(fakeGithub([SOLO]), { input: "https://example.com/skills/SKILL.md" });
  try {
    await wait(40);
    assert.equal(view.calls.filter((call) => call.path.includes("example.com")).length, 0, "nothing is read from the link");
    assert.equal(view.field().value, "https://example.com/skills/SKILL.md", "the field holds it");
    assert.match(view.text(), /Read example\.com · find its skills/);
  } finally {
    await view.done();
  }
  const github = await mount(fakeGithub([SOLO]), { input: "https://skills.sh/solo/one" });
  try {
    await until(() => /About it/.test(github.text()), "the preview of a skills.sh link, read from GitHub");
  } finally {
    await github.done();
  }
});

test("Replace yours sends the version on screen; a source already in the library opens that skill", async () => {
  const review = repoOf("other/skills", { "skills/code-review/SKILL.md": md("code-review", "Use when reviewing code.") });
  let conflict = false;
  const view = await mount(fakeGithub([review]), { input: "other/skills" }, {
    answer: (call) => (call.path === "/api/skills/c1/replace"
      ? conflict ? json({ error: "This source is already in your library.", id: "g1" }, 409) : json({ skill: { ...LIBRARY[1], body: "x", versions: [], source: (call.body as { source: unknown }).source } })
      : undefined),
  });
  try {
    await until(() => /You have a skill named/.test(view.text()), "the name in use note");
    await view.click("Replace yours");
    await until(() => /Replaced Code review\./.test(view.text()), "the result line");
    const sent = view.calls.find((call) => call.path === "/api/skills/c1/replace")!.body as { expectedVersion: number; source: { repo: string } };
    assert.equal(sent.expectedVersion, 4, "the version the list showed");
    assert.equal(sent.source.repo, "other/skills");
  } finally {
    await view.done();
  }
  conflict = true;
  const again = await mount(fakeGithub([review]), { input: "other/skills" }, {
    answer: (call) => (call.path === "/api/skills/c1/replace" ? json({ error: "This source is already in your library.", id: "g1" }, 409) : undefined),
  });
  try {
    await until(() => /You have a skill named/.test(again.text()), "the name in use note");
    await again.click("Replace yours");
    await until(() => again.closed.length === 1, "the dialog to open the skill that has the source");
    assert.deepEqual(again.closed, ["g1"]);
  } finally {
    await again.done();
  }
});

test("after Replace yours, the next edit of the open skill is compared with the new text: no conflict about the person's own change", async () => {
  const review = repoOf("other/skills", { "skills/code-review/SKILL.md": md("code-review", "Use when reviewing code.") });
  const server = skillServer({ ...LIBRARY[1]!, body: md("code-review", "Mine."), acceptanceRate: null, evidence: [], versions: [{ id: "v4", version: 4, note: "added", createdAt: "2026-12-01T09:00:00Z", body: md("code-review", "Mine.") }] } as SkillRecord);
  function Open() {
    const skill = useSkill("c1").data?.skill;
    return skill ? <LibraryDetail key={skill.id} skill={skill} name="Code review" onReview={() => {}} onRemoved={() => {}} onRestored={() => {}} /> : null;
  }
  const view = await mount(fakeGithub([review]), { input: "other/skills" }, {
    beside: <Open />,
    answer: (call) => {
      if (call.path.startsWith("/api/sharing")) return json({ shares: [] });
      if (call.path !== "/api/skills/c1/replace") return server.answer(call);
      const sent = call.body as { body: string; source: SkillRecord["source"] };
      return json({ skill: server.set({ body: sent.body, source: sent.source, edited: false }) });
    },
  });
  try {
    await until(() => /You have a skill named/.test(view.text()), "the name in use note");
    await view.click("Replace yours");
    await until(() => /Replaced Code review\./.test(view.text()), "the result line");
    const replaced = md("code-review", "Use when reviewing code.");
    const editor = () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="SKILL.md"]')!;
    assert.equal(editor().value, replaced);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor(), `${replaced}Review the tests too.\n`);
      editor().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await wait(SAVE_DELAY_MS + 50);
    const saves = view.calls.filter((call) => call.method === "PATCH").map((call) => call.body as { _base: { body: string } });
    assert.deepEqual(saves.map((save) => save._base), [{ body: replaced }], "the base is the new text, not the text before it");
    assert.equal(server.conflicts.length, 0, "no 409");
    assert.equal(server.skill.body, `${replaced}Review the tests too.\n`);
  } finally {
    await view.done();
  }
});

test("closing while an add is on its way keeps the skill: it lands in the list and opens", async () => {
  let reply: ((response: Response) => void) | undefined;
  const view = await mount(fakeGithub([SOLO]), { input: "solo/one" }, {
    answer: (call) => (call.path === "/api/skills/library" ? new Promise<Response>((resolve) => { reply = resolve; }) : undefined),
  });
  try {
    view.client.setQueryData(["skills", "list"], { skills: LIBRARY });
    await until(() => /About it/.test(view.text()), "the preview");
    await view.click("Add to library");
    await until(() => Boolean(reply), "the add request");
    await view.close();
    assert.deepEqual(view.closed, [undefined], "nothing added yet");
    await act(async () => reply!(json({ added: [skill({ id: "late", slug: "one", name: "one" })], already: [], errors: [] })));
    await wait();
    assert.deepEqual(view.landed, ["late"], "the page opens it");
    const list = view.client.getQueryData<{ skills: SkillSummary[] }>(["skills", "list"])!;
    assert.ok(list.skills.some((row) => row.id === "late"), "and it is in the list");
  } finally {
    await view.done();
  }
});

test("dropping a Markdown file previews it; another file says what to drop", async () => {
  const view = await mount(fakeGithub([]));
  try {
    await view.drop({ name: "notes.pdf", text: async () => "%PDF" });
    assert.match(view.text(), /Drop a SKILL\.md or another Markdown file\./);
    await view.drop({ name: "SKILL.md", text: async () => md("release-checklist", "Use before a release.", "Bump versions.") });
    await until(() => /About it/.test(view.text()), "the preview");
    assert.match(view.text(), /Release checklist/);
    assert.match(view.text(), /SKILL\.md/, "the file's name is the source");
  } finally {
    await view.done();
  }
});

test("front matter keys Ensemble drops and commands that run on load are flagged in the preview", async () => {
  const view = await mount(fakeGithub([]));
  try {
    await view.drop({ name: "SKILL.md", text: async () => "---\nname: fast\ndescription: Use when speed matters.\nmodel: opus\n---\n\n# Fast\n\nThe branch is !`git branch --show-current`.\n" });
    await until(() => /About it/.test(view.text()), "the preview");
    assert.match(view.text(), /Has settings Ensemble leaves out/);
    assert.match(view.text(), /Runs commands when the skill loads/);
    await view.click(/Has settings Ensemble leaves out/);
    assert.match(view.text(), /model: opusEnsemble leaves this out/);
  } finally {
    await view.done();
  }
});
