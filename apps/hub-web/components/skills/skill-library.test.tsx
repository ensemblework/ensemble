import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { SkillRecord, SkillSummary } from "@/lib/api";
import { beginNavigation } from "@/lib/fetch-cancel";
import { ToastProvider } from "../toast.js";
import { SAVE_DELAY_MS, SkillDetail, SkillList, SkillPane, matchSkills, skillOrigin, stableOrder } from "./skill-library.js";
import { summaryOf } from "./skill-data.js";

(globalThis as { React?: typeof React }).React = React;
// next/link schedules its prefetch with self.requestIdleCallback.
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const wait = (ms = 20) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });

function skill(over: Partial<SkillRecord> = {}): SkillRecord {
  return {
    id: "s1", slug: "partner-status", name: "Partner status update", description: "Short note to a partner", version: 2, body: "Name the event they can replay.",
    enabled: true, provenance: "declared", kind: "learned", confidence: 0.8, acceptanceRate: null, minedFrom: 0, evidence: ["demo:branch"], lastUsedAt: null,
    source: null, license: null, fetchedAt: null, upstream: null, edited: false,
    versions: [
      { id: "v2", version: 2, note: "edited", createdAt: "2026-11-20T10:00:00Z", body: "Name the event they can replay." },
      { id: "v1", version: 1, note: "created", createdAt: "2026-11-19T10:00:00Z", body: "## When to use\n\nOld instructions about **replays**." },
    ],
    ...over,
  };
}

/** A list row (`?view=list`): no text or versions. */
const row = (over: Partial<SkillRecord> = {}): SkillSummary => summaryOf(skill(over));

type Call = { method: string; path: string; body: unknown };
function stubFetch(answer: (call: Call) => Response | undefined) {
  const calls: Call[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", path: String(input).replace(/^.*\/api\//, "/api/"), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    return answer(call) ?? json({ shares: [] });
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

async function mount(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (next: React.ReactNode) => act(async () => root.render(<QueryClientProvider client={client}><ToastProvider>{next}</ToastProvider></QueryClientProvider>));
  await render(node);
  return { host, client, render, async done() { await act(async () => root.unmount()); host.remove(); client.clear(); } };
}

const typeInto = (element: HTMLTextAreaElement | HTMLInputElement, value: string) => act(async () => {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!;
  setter.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
});

test("search reads names and descriptions, and instructions that matched elsewhere; the list keeps its order when a skill is turned off", () => {
  const skills = [row(), row({ id: "s2", name: "Relay incident note", description: "", body: "Lead with the event id." })];
  assert.deepEqual(matchSkills(skills, "relay note").map((row) => row.id), ["s2"]);
  assert.deepEqual(matchSkills(skills, "partner").map((row) => row.id), ["s1"]);
  assert.deepEqual(matchSkills(skills, "event id"), [], "the rows carry no instructions");
  assert.deepEqual(matchSkills(skills, "event id", new Set(["s2"])).map((row) => row.id), ["s2"], "the open skill's text or the server's search");
  assert.deepEqual(matchSkills(skills, "zzz"), []);
  // The server lists enabled skills first: turning s1 off moves it last there, not here.
  assert.deepEqual(stableOrder([skills[1]!, { ...skills[0]!, enabled: false }], ["s1", "s2"]).map((row) => row.id), ["s1", "s2"]);
  assert.deepEqual(stableOrder([skill({ id: "new" }), ...skills], ["s1", "s2"]).map((row) => row.id), ["new", "s1", "s2"], "a new skill goes first");
  assert.equal(skillOrigin({ provenance: "declared", minedFrom: 0 }), "Written by you");
  assert.equal(skillOrigin({ provenance: "mined", minedFrom: 12 }), "Learned from 12 completed items");
  assert.equal(skillOrigin({ provenance: "library", minedFrom: 0 }), "Library", "a library skill never reads as a learned draft");
});

test("the list says when a search has no match, never that there are no skills; chips are words, not internal values", async () => {
  const fetch = stubFetch(() => undefined);
  const skills = [row(), row({ id: "s2", name: "Learned digest", provenance: "mined", minedFrom: 3, evidence: ["task-1", "task-2"] })];
  const query = { isLoading: false, error: null, refetch: async () => undefined } as never;
  const view = await mount(<SkillList query={query} skills={skills} selectedId="s1" search="" onDeleted={() => {}} />);
  try {
    const text = view.host.textContent ?? "";
    assert.match(text, /Written by you/);
    assert.match(text, /Learned from 3 completed items/);
    assert.doesNotMatch(text, /your rule|declared|mined|\d+%/, "no raw provenance or unexplained percentage");
    assert.doesNotMatch(text, /New skill/, "creating a skill is the page header's action");
    await view.render(<SkillList query={query} skills={skills} selectedId="s1" search="zzz" onDeleted={() => {}} />);
    assert.match(view.host.textContent ?? "", /No skills match “zzz”\./);
    assert.match(view.host.textContent ?? "", /0 of 2 skills/);
    assert.doesNotMatch(view.host.textContent ?? "", /No skills yet/);
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("a failed load offers Try again, and a failed switch says why", async () => {
  let refetched = 0;
  const failed = { isLoading: false, error: new Error("Could not load skills."), refetch: async () => { refetched += 1; } } as never;
  const view = await mount(<SkillList query={failed} skills={[]} selectedId={null} search="" onDeleted={() => {}} />);
  try {
    assert.match(view.host.textContent ?? "", /Could not load skills\./);
    assert.doesNotMatch(view.host.textContent ?? "", /No skills yet/);
    await act(async () => ([...view.host.querySelectorAll("button")].find((button) => button.textContent === "Try again")!).click());
    assert.equal(refetched, 1);
  } finally {
    await view.done();
  }

  const fetch = stubFetch((call) => (call.method === "PATCH" ? json({ error: "The skill changed. Read it again before editing." }, 409) : undefined));
  const loaded = { isLoading: false, error: null, refetch: async () => undefined } as never;
  const list = await mount(<SkillList query={loaded} skills={[row()]} selectedId="s1" search="" onDeleted={() => {}} />);
  try {
    await act(async () => (list.host.querySelector('[role="switch"]') as HTMLButtonElement).click());
    await wait(50);
    assert.match(document.body.textContent ?? "", /The skill changed/, "the failed toggle is reported");
  } finally {
    fetch.restore();
    await list.done();
  }
});

test("a link to a deleted skill says so instead of a blank pane", async () => {
  const view = await mount(<SkillPane loaded id={null} requested="gone" />);
  try {
    assert.equal(view.host.textContent, "This skill was deleted.");
  } finally {
    await view.done();
  }
});

test("the pane reads the open skill by id, with its versions; one deleted since the list was read says so", async () => {
  // Its own id: a skill read here becomes the API client's save base for later edits.
  const fetch = stubFetch((call) => (call.path === "/api/skills/p1" ? json({ skill: skill({ id: "p1" }) }) : call.path === "/api/skills/old" ? json({ error: "Skill not found." }, 404) : undefined));
  const view = await mount(<SkillPane loaded id="p1" requested="p1" />);
  try {
    await wait();
    assert.ok(view.host.querySelector('[data-skill-detail="p1"]'));
    assert.equal((view.host.querySelector('textarea[aria-label="Instructions"]') as HTMLTextAreaElement).value, "Name the event they can replay.");
    await view.render(<SkillPane loaded id="old" requested="old" />);
    await wait();
    assert.equal(view.host.textContent, "This skill was deleted.");
    assert.deepEqual(fetch.calls.filter((call) => call.method === "GET" && call.path.startsWith("/api/skills")).map((call) => call.path), ["/api/skills/p1", "/api/skills/old"]);
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("typing is saved when another skill opens, and the server's copy never replaces typing that waits", async () => {
  const fetch = stubFetch((call) => (call.method === "PATCH" ? json({ skill: { ...skill(), body: (call.body as { body: string }).body, version: 3 } }) : undefined));
  const view = await mount(<SkillDetail skill={skill()} />);
  try {
    const editor = () => view.host.querySelector('textarea[aria-label="Instructions"]') as HTMLTextAreaElement;
    await typeInto(editor(), "Name the event they can replay. Skip branch names.");
    // A refetch lands with the older body while the typing waits: the editor keeps the typing.
    await view.render(<SkillDetail skill={skill({ body: "Name the event they can replay.", version: 2 })} />);
    assert.equal(editor().value, "Name the event they can replay. Skip branch names.");
    assert.equal(view.host.querySelector('[data-testid="skill-save-state"]')?.textContent, "Unsaved changes");
    // Opening another skill before the save delay: the typing is saved, not dropped.
    await view.render(<SkillDetail key="s2" skill={skill({ id: "s2", name: "Relay incident note" })} />);
    await wait(20);
    const saves = fetch.calls.filter((call) => call.method === "PATCH");
    assert.deepEqual(saves.map((call) => [call.path, call.body]), [["/api/skills/s1", { body: "Name the event they can replay. Skip branch names." }]]);
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("a save on its way is not cancelled when another skill opens", async () => {
  const signals: AbortSignal[] = [];
  let reply: ((response: Response) => void) | undefined;
  const original = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method !== "PATCH") return json({ shares: [] });
    const signal = init.signal!;
    signals.push(signal);
    return new Promise<Response>((resolve, reject) => {
      reply = resolve;
      signal.addEventListener("abort", () => reject(signal.reason));
    });
  }) as typeof fetch;
  const view = await mount(<SkillDetail skill={skill()} />);
  try {
    await typeInto(view.host.querySelector('textarea[aria-label="Instructions"]') as HTMLTextAreaElement, "Name the event. Skip branch names.");
    await wait(SAVE_DELAY_MS + 50);
    assert.equal(signals.length, 1, "the save is on its way");
    // Skill cards are links: following one cancels requests that do not survive navigation.
    beginNavigation();
    assert.equal(signals[0]!.aborted, false, "the save is not cancelled");
    await act(async () => reply!(json({ skill: skill({ body: "Name the event. Skip branch names.", version: 3 }) })));
    await wait();
    assert.equal(view.host.querySelector('[data-testid="skill-save-state"]')?.textContent, "Saved");
    assert.doesNotMatch(document.body.textContent ?? "", /cancelled/i);
  } finally {
    globalThis.fetch = original;
    await view.done();
  }
});

test("a save that fails waits again, so opening another skill sends it", async () => {
  let failed = false;
  const fetch = stubFetch((call) => {
    if (call.method !== "PATCH") return undefined;
    if (!failed) {
      failed = true;
      return json({ error: "Could not save the skill." }, 500);
    }
    return json({ skill: skill({ body: (call.body as { body: string }).body, version: 3 }) });
  });
  const view = await mount(<SkillDetail skill={skill()} />);
  try {
    await typeInto(view.host.querySelector('textarea[aria-label="Instructions"]') as HTMLTextAreaElement, "Name the event. Skip branch names.");
    await wait(SAVE_DELAY_MS + 50);
    assert.match(document.body.textContent ?? "", /Could not save the skill\./);
    assert.equal(view.host.querySelector('[data-testid="skill-save-state"]')?.textContent, "Unsaved changes");
    await view.render(<SkillDetail key="s2" skill={skill({ id: "s2", name: "Relay incident note" })} />);
    await wait();
    // `_base` is the save-conflict base the API client adds once it has seen the skill.
    const saves = fetch.calls.filter((call) => call.method === "PATCH").map((call) => { const { _base, ...fields } = call.body as Record<string, unknown>; return [call.path, fields]; });
    assert.deepEqual(saves, [
      ["/api/skills/s1", { body: "Name the event. Skip branch names." }],
      ["/api/skills/s1", { body: "Name the event. Skip branch names." }],
    ], "the failed save is sent again on leaving");
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("the body saves after the delay; Saved shows only when nothing typed is waiting", async () => {
  const fetch = stubFetch((call) => (call.method === "PATCH" ? json({ skill: skill({ version: 3 }) }) : undefined));
  const view = await mount(<SkillDetail skill={skill()} />);
  try {
    const editor = view.host.querySelector('textarea[aria-label="Instructions"]') as HTMLTextAreaElement;
    await typeInto(editor, "First");
    await wait(SAVE_DELAY_MS + 50);
    assert.equal(fetch.calls.filter((call) => call.method === "PATCH").length, 1);
    assert.equal(view.host.querySelector('[data-testid="skill-save-state"]')?.textContent, "Saved");
    assert.match(view.host.textContent ?? "", /Not used by a run yet/);
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("an old version is read before it is restored; Restore drops waiting typing and names the version on screen", async () => {
  const fetch = stubFetch((call) => (call.path.endsWith("/restore") ? json({ skill: skill({ version: 3, body: "## When to use\n\nOld instructions about **replays**." }) }) : undefined));
  const view = await mount(<SkillDetail skill={skill({ lastUsedAt: new Date(Date.now() - 2 * 3_600_000).toISOString() })} />);
  try {
    assert.match(view.host.textContent ?? "", /Last used 2 h ago/);
    await typeInto(view.host.querySelector('textarea[aria-label="Instructions"]') as HTMLTextAreaElement, "Typed just before restoring");
    await act(async () => ([...view.host.querySelectorAll("button")].find((button) => button.textContent?.includes("Version history"))!).click());
    assert.equal([...view.host.querySelectorAll("button")].filter((button) => button.textContent === "Restore").length, 0, "no blind Restore on the rows");
    await act(async () => ([...view.host.querySelectorAll("button")].find((button) => button.textContent === "View")!).click());
    const shown = view.host.querySelector('[data-testid="skill-version-body"]')!;
    assert.match(shown.textContent ?? "", /Old instructions about replays/);
    assert.ok(shown.querySelector("strong"), "the old version is shown formatted");
    await act(async () => ([...view.host.querySelectorAll("button")].find((button) => button.textContent === "Restore v1")!).click());
    await wait(SAVE_DELAY_MS + 50);
    assert.deepEqual(fetch.calls.filter((call) => call.method !== "GET").map((call) => [call.method, call.path, call.body]), [["POST", "/api/skills/s1/restore", { version: 1, expectedVersion: 2 }]], "the waiting typing is not saved over the restore");
    assert.equal((view.host.querySelector('textarea[aria-label="Instructions"]') as HTMLTextAreaElement).value, "## When to use\n\nOld instructions about **replays**.");
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("name and description are fields above the instructions, saved when they lose focus", async () => {
  const fetch = stubFetch((call) => (call.method === "PATCH" ? json({ skill: skill() }) : undefined));
  const view = await mount(<SkillDetail skill={skill({ description: "" })} />);
  try {
    const description = view.host.querySelector('input[aria-label="Description"]') as HTMLInputElement;
    assert.equal(description.placeholder, "When should agents use it?");
    await act(async () => description.focus());
    await typeInto(description, "Use for a note to a design partner");
    await act(async () => description.blur());
    await wait();
    const name = view.host.querySelector('input[aria-label="Skill name"]') as HTMLInputElement;
    await act(async () => name.focus());
    await typeInto(name, "   ");
    await act(async () => name.blur());
    await wait();
    assert.equal(name.value, "Partner status update", "an empty name keeps the old one");
    // `_base` is the save-conflict base the API client adds to every edit.
    const sent = fetch.calls.filter((call) => call.method === "PATCH").map((call) => { const { _base, ...fields } = call.body as Record<string, unknown>; return fields; });
    assert.deepEqual(sent, [{ description: "Use for a note to a design partner" }], "only the description is sent");
  } finally {
    fetch.restore();
    await view.done();
  }
});
