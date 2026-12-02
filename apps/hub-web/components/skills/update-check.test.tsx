import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { SkillSummary } from "@/lib/api";
import { useUpdateCheck, type UpdateCheck } from "./update-check.js";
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
  const root = createRoot(host);
  const render = (rows: SkillSummary[]) => act(async () => root.render(<QueryClientProvider client={client}><Probe rows={rows} /></QueryClientProvider>));
  await render(skills);
  return {
    seen, render, calls: fetch.calls,
    async unmount() { await act(async () => root.unmount()); },
    done() { client.clear(); fetch.restore(); },
  };
}

const lookups = (github: FakeGithub, repo: string) => github.calls.filter((url) => url.includes(`/repos/${repo}/commits/`)).length;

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
    window.localStorage.removeItem("ensemble.skills.checked");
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
    await view.unmount();
  } finally {
    view.done();
    window.localStorage.removeItem("ensemble.skills.checked");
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
    window.localStorage.removeItem("ensemble.skills.checked");
  }
});
