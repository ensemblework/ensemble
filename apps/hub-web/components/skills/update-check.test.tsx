import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { SkillSummary } from "@/lib/api";
import { MANUAL_EVERY_MS, readCheckedRepos, useUpdateCheck, waitNote, type UpdateCheck } from "./update-check.js";
import { fakeGithub, json, repoOf, stubFetch, type FakeGithub } from "./test-github.js";

(globalThis as { React?: typeof React }).React = React;

const md = (name: string) => `---\nname: ${name}\ndescription: Use when testing ${name}.\n---\n\n# ${name}\n`;
const ACME = repoOf("acme/skills", { "skills/alpha/SKILL.md": md("alpha") });
const OTHER = repoOf("other/skills", { "skills/beta/SKILL.md": md("beta") });
const OLD = "4f2b8c10d9e8a7b6c5d4e3f2a1b0c9d8e7f6a5b4";

function row(id: string, repo: string, path: string): SkillSummary {
  const folder = (repo === "acme/skills" ? ACME : OTHER).tree.find((entry) => entry.path === path)!;
  return {
    id, slug: id, name: id, description: "", version: 1, enabled: true, provenance: "library", kind: "library", confidence: 0.5, minedFrom: 0,
    lastUsedAt: null, createdAt: "2026-12-01T09:00:00Z", updatedAt: "2026-12-01T09:00:00Z", fileCount: 1, catalogName: null, license: "MIT",
    fetchedAt: "2026-12-01T09:00:00Z", upstream: null, edited: false,
    source: { kind: "github", repo, ref: "main", commit: OLD, path, treeSha: folder.sha, url: `https://github.com/${repo}`, files: [] },
  };
}
const SKILLS = [row("s1", "acme/skills", "skills/alpha"), row("s2", "other/skills", "skills/beta")];

const wait = (ms = 20) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });

async function mount(github: FakeGithub, skills: SkillSummary[]) {
  const fetch = stubFetch((call) => (call.method === "PATCH" ? json({ skill: { ...SKILLS.find((skill) => call.path.includes(`/${skill.id}/`))!, upstream: (call.body as { upstream: unknown }).upstream } }) : undefined), github);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const seen: { check: UpdateCheck | null } = { check: null };
  function Probe({ rows }: { rows: SkillSummary[] }) {
    seen.check = useUpdateCheck(rows);
    return null;
  }
  const host = document.createElement("div");
  let root: ReturnType<typeof createRoot> | null = null;
  // After `unmount`, the next render opens the Library again (switching tabs back).
  const render = (rows: SkillSummary[]) => act(async () => {
    root ??= createRoot(host);
    root.render(<QueryClientProvider client={client}><Probe rows={rows} /></QueryClientProvider>);
  });
  await render(skills);
  return {
    seen, render, calls: fetch.calls,
    async unmount() {
      await act(async () => root?.unmount());
      root = null;
    },
    done() { client.clear(); fetch.restore(); },
  };
}

const lookups = (github: FakeGithub, repo: string) => github.calls.filter((url) => url.includes(`/repos/${repo}/commits/`)).length;
const forget = () => {
  window.localStorage.removeItem("ensemble.skills.checked");
  window.localStorage.removeItem("ensemble.skills.checked-repos");
};

test("the check runs once when the Library opens, skips skills checked today, and saves newer commits", async () => {
  window.localStorage.setItem("ensemble.skills.checked", JSON.stringify({ s2: { at: Date.now() - 3_600_000 } }));
  const github = fakeGithub([ACME, OTHER]);
  const view = await mount(github, SKILLS);
  try {
    await wait(60);
    assert.equal(lookups(github, "acme/skills"), 1, "a skill not checked today is checked");
    assert.equal(lookups(github, "other/skills"), 0, "a skill checked today is not");
    assert.deepEqual(view.calls.filter((call) => call.method === "PATCH").map((call) => call.path), ["/api/skills/s1/upstream"], "the newer commit is saved");
    await view.render(SKILLS.map((skill) => ({ ...skill })));
    await wait(60);
    assert.equal(lookups(github, "acme/skills"), 1, "a new list does not check again");
    const checked = JSON.parse(window.localStorage.getItem("ensemble.skills.checked")!) as Record<string, { at: number }>;
    assert.ok(checked.s1 && checked.s2, "both are remembered");
    await view.unmount();
  } finally {
    view.done();
    forget();
  }
});

test("Check for updates asks at most once a minute and says when nothing is new", async () => {
  window.localStorage.setItem("ensemble.skills.checked", JSON.stringify({ s1: { at: Date.now() }, s2: { at: Date.now() } }));
  const github = fakeGithub([ACME, OTHER]);
  const view = await mount(github, SKILLS);
  try {
    await wait();
    assert.equal(github.calls.length, 0, "nothing is due");
    await act(async () => view.seen.check!.check());
    await wait(60);
    assert.equal(lookups(github, "acme/skills") + lookups(github, "other/skills"), 2, "one lookup per repository");
    assert.equal(view.seen.check!.note, "Up to date");
    await act(async () => view.seen.check!.check());
    await wait(60);
    assert.equal(lookups(github, "acme/skills") + lookups(github, "other/skills"), 2, "a second click within the minute asks nothing");
    assert.match(view.seen.check!.note ?? "", /^Try again in \d+ s$/, "and says when it can");
    await view.unmount();
    // Opening the Library again: the minute is kept per repository.
    await view.render(SKILLS);
    await act(async () => view.seen.check!.check());
    await wait(60);
    assert.equal(lookups(github, "acme/skills") + lookups(github, "other/skills"), 2, "switching tabs does not start the minute again");
    assert.match(view.seen.check!.note ?? "", /^Try again in \d+ s$/);
    await view.unmount();
  } finally {
    view.done();
    forget();
  }
});

test("leaving the Library stops a check on its way", async () => {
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
  const view = await mount(hanging, SKILLS);
  try {
    await wait(40);
    assert.ok(signals.length > 0, "GitHub is asked with a signal");
    assert.equal(view.seen.check!.checking, true);
    await view.unmount();
    assert.ok(signals.every((signal) => signal.aborted), "the check is aborted");
  } finally {
    view.done();
    forget();
  }
});

test("the wait note counts whole seconds", () => {
  assert.equal(waitNote(MANUAL_EVERY_MS - 1), "Try again in 60 s");
  assert.equal(waitNote(12_300), "Try again in 13 s");
  assert.equal(waitNote(400), "Try again in 1 s");
});

test("leaving the Library keeps what the check found so far; opening it again asks only what was left", async () => {
  forget();
  const github = fakeGithub([ACME, OTHER]);
  let hold = true;
  const hanging: FakeGithub = {
    ...github,
    fetch: (input, init) => {
      const signal = (init as { signal?: AbortSignal } | undefined)?.signal;
      if (!hold || !String(input).includes("/repos/other/skills/")) return github.fetch(input, init);
      github.calls.push(String(input));
      return new Promise<Response>((_resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason)));
    },
  };
  const view = await mount(hanging, SKILLS);
  try {
    await wait(60);
    assert.equal(view.seen.check!.checking, true, "other/skills is still on its way");
    assert.deepEqual(view.calls.filter((call) => call.method === "PATCH").map((call) => call.path), ["/api/skills/s1/upstream"], "acme/skills' newer commit is saved at once");
    await view.unmount();
    const checked = JSON.parse(window.localStorage.getItem("ensemble.skills.checked")!) as Record<string, { at: number }>;
    assert.ok(checked.s1, "acme/skills' skill is remembered");
    assert.equal(checked.s2, undefined, "other/skills' is not: it was cut short");
    assert.deepEqual(Object.keys(readCheckedRepos()), ["acme/skills#main"]);
    hold = false;
    await view.render(SKILLS);
    await wait(60);
    assert.equal(lookups(github, "acme/skills"), 1, "acme/skills is not asked again");
    assert.equal(lookups(github, "other/skills"), 2, "other/skills is asked again");
    assert.deepEqual(Object.keys(readCheckedRepos()).sort(), ["acme/skills#main", "other/skills#main"]);
    await view.unmount();
  } finally {
    view.done();
    forget();
  }
});

test("a repository whose check failed is not asked again on opening within the hour", async () => {
  forget();
  const github = fakeGithub([ACME, OTHER], { rateLimited: true });
  const view = await mount(github, SKILLS);
  try {
    await wait(60);
    assert.equal(lookups(github, "acme/skills") + lookups(github, "other/skills"), 2);
    await view.unmount();
    for (let open = 0; open < 3; open += 1) {
      await view.render(SKILLS);
      await wait(40);
      await view.unmount();
    }
    assert.equal(lookups(github, "acme/skills") + lookups(github, "other/skills"), 2, "switching tabs asks GitHub nothing more");
    await view.render(SKILLS);
    await act(async () => view.seen.check!.check());
    assert.match(view.seen.check!.note ?? "", /^Try again in \d+ s$/, "Check for updates says when it can run");
    await view.unmount();
  } finally {
    view.done();
    forget();
  }
});
