import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { SkillRecord, SkillSummary } from "@/lib/api";
import { abortAll, beginNavigation, resetFetchCancelState } from "@/lib/fetch-cancel";
import { ToastProvider } from "../toast.js";
import { answerSaveChoice, pendingSaveChoice } from "@/lib/save-conflict";
import { SAVE_DELAY_MS, SkillDetail, SkillList, SkillPane, matchSkills, skillOrigin, stableOrder } from "./learned-skills.js";
import { SKILL_LIST_KEY, applySkill, skillKey, summaryOf, useSkillList, useWhileShown } from "./skill-data.js";
import { skillServer } from "./test-github.js";

(globalThis as { React?: typeof React }).React = React;
// next/link schedules its prefetch with self.requestIdleCallback.
Object.defineProperty(globalThis, "self", { configurable: true, value: window });
// A save chosen in the chooser says so on window.
Object.defineProperty(globalThis, "CustomEvent", { configurable: true, writable: true, value: window.CustomEvent });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const wait = (ms = 20) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });

function skill(over: Partial<SkillRecord> = {}): SkillRecord {
  return {
    id: "s1", slug: "partner-status", name: "Partner status update", description: "Short note to a partner", version: 2, body: "Name the event they can replay.",
    enabled: true, provenance: "declared", kind: "learned", minedFrom: 0, lastUsedAt: null,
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

type Call = { method: string; path: string; body: unknown; keepalive?: boolean };
function stubFetch(answer: (call: Call, init?: RequestInit) => Response | Promise<Response> | undefined) {
  const calls: Call[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", path: String(input).replace(/^.*\/api\//, "/api/"), body: init?.body ? JSON.parse(String(init.body)) : undefined, ...(init?.keepalive ? { keepalive: true } : {}) };
    calls.push(call);
    return answer(call, init) ?? json({ shares: [] });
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
  assert.equal(skillOrigin({ provenance: "library", minedFrom: 0 }), "Library", "a library skill never reads as a learned one");
  assert.equal(skillOrigin({ provenance: "bootstrap", minedFrom: 0 }), "Starter skill");
});

test("delete moves a skill to Trash at once; the notice offers Undo, which brings it back and opens it", async () => {
  const fetch = stubFetch((call) => (call.method === "DELETE" ? json({ undoEntryId: "u1" }) : call.path === "/api/undo" ? json({ label: "Moved", entryId: "u1" }) : call.path.startsWith("/api/skills") ? json({ skills: [] }) : undefined));
  const query = { isLoading: false, error: null, refetch: async () => undefined } as never;
  const deleted: string[] = [];
  const restored: string[] = [];
  const view = await mount(<SkillList query={query} skills={[row()]} selectedId="s1" search="" onDeleted={(id) => deleted.push(id)} onRestored={(id) => restored.push(id)} />);
  try {
    const remove = view.host.querySelector('button[aria-label="Delete Partner status update"]') as HTMLButtonElement;
    assert.equal(remove.title, "Delete");
    await act(async () => remove.click());
    await wait(20);
    assert.deepEqual(fetch.calls.filter((call) => call.method === "DELETE").map((call) => call.path), ["/api/skills/s1"]);
    assert.deepEqual(deleted, ["s1"]);
    assert.match(document.body.textContent ?? "", /Deleted Partner status update\./);
    await act(async () => ([...document.body.querySelectorAll("button")].find((button) => button.textContent === "Undo")!).click());
    await wait(20);
    assert.ok(fetch.calls.some((call) => call.path === "/api/undo" && (call.body as { entryId?: string } | undefined)?.entryId === "u1"));
    assert.deepEqual(restored, ["s1"]);
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("a delete answered without an Undo entry still leaves the list, with a notice that offers no Undo", async () => {
  const fetch = stubFetch((call) => (call.method === "DELETE" ? new Response(null, { status: 204 }) : undefined));
  const query = { isLoading: false, error: null, refetch: async () => undefined } as never;
  const deleted: string[] = [];
  const view = await mount(<SkillList query={query} skills={[row()]} selectedId="s1" search="" onDeleted={(id) => deleted.push(id)} onRestored={() => {}} />);
  try {
    await act(async () => (view.host.querySelector('button[aria-label="Delete Partner status update"]') as HTMLButtonElement).click());
    await wait(20);
    assert.deepEqual(deleted, ["s1"]);
    assert.match(document.body.textContent ?? "", /Deleted Partner status update\./);
    assert.equal([...document.body.querySelectorAll("button")].some((button) => button.textContent === "Undo"), false, "never an Undo of whatever came last");
    assert.equal(fetch.calls.some((call) => call.path === "/api/undo"), false);
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("an Undo pressed after the person left opens nothing", async () => {
  const opened: string[] = [];
  let open: (id: string) => void = () => {};
  function Holder() {
    open = useWhileShown((id: string) => opened.push(id));
    return null;
  }
  const view = await mount(<Holder />);
  open("s1");
  await view.render(null);
  open("s2");
  assert.deepEqual(opened, ["s1"]);
  await view.done();
});

test("the list says when a search has no match, never that there are no skills; chips are words, not internal values", async () => {
  const fetch = stubFetch(() => undefined);
  const skills = [row(), row({ id: "s2", name: "Learned digest", provenance: "mined", minedFrom: 3 })];
  const query = { isLoading: false, error: null, refetch: async () => undefined } as never;
  const view = await mount(<SkillList query={query} skills={skills} selectedId="s1" search="" onDeleted={() => {}} onRestored={() => {}} />);
  try {
    const text = view.host.textContent ?? "";
    assert.match(text, /Written by you/);
    assert.match(text, /Learned from 3 completed items/);
    assert.doesNotMatch(text, /your rule|declared|mined|\d+%/, "no raw provenance or unexplained percentage");
    assert.doesNotMatch(text, /New skill/, "creating a skill is the page header's action");
    await view.render(<SkillList query={query} skills={skills} selectedId="s1" search="zzz" onDeleted={() => {}} onRestored={() => {}} />);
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
  const view = await mount(<SkillList query={failed} skills={[]} selectedId={null} search="" onDeleted={() => {}} onRestored={() => {}} />);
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
  const list = await mount(<SkillList query={loaded} skills={[row()]} selectedId="s1" search="" onDeleted={() => {}} onRestored={() => {}} />);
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
    // Compared with the copy the typing started from, not the one read while it waited.
    assert.deepEqual(saves.map((call) => [call.path, call.body]), [["/api/skills/s1", { body: "Name the event they can replay. Skip branch names.", _base: { body: "Name the event they can replay." } }]]);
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

test("the detail says how often the owner's computers used the skill, once any reported it", async () => {
  const lastAt = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const used = await mount(<SkillDetail skill={skill({ computerUses: { count: 14, lastAt, computers: 2 } })} />);
  try {
    assert.equal(used.host.querySelector('[data-testid="skill-computer-uses"]')?.textContent, "Used 14 times on 2 of your computers, last 3 days ago");
  } finally {
    await used.done();
  }
  const once = await mount(<SkillDetail skill={skill({ computerUses: { count: 1, lastAt, computers: 1 } })} />);
  try {
    assert.match(once.host.querySelector('[data-testid="skill-computer-uses"]')?.textContent ?? "", /^Used 1 time on your computer, last /);
  } finally {
    await once.done();
  }
  const none = await mount(<SkillDetail skill={skill({ computerUses: null })} />);
  try {
    assert.equal(none.host.querySelector('[data-testid="skill-computer-uses"]'), null);
  } finally {
    await none.done();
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

const editorOf = (host: HTMLElement) => host.querySelector('textarea[aria-label="Instructions"]') as HTMLTextAreaElement;
const saveState = (host: HTMLElement) => host.querySelector('[data-testid="skill-save-state"]')?.textContent;
const buttonOf = (host: HTMLElement, text: string) => {
  const buttons = [...host.querySelectorAll("button")];
  return buttons.find((button) => button.textContent === text) ?? buttons.find((button) => button.textContent?.includes(text))!;
};
const bodySaves = (calls: Call[]) => calls.filter((call) => call.method === "PATCH" && !call.keepalive && "body" in (call.body as object)).map((call) => call.body as { body: string; _base?: { body: string } });
const keepalives = (calls: Call[]) => calls.filter((call) => call.keepalive).map((call) => [call.path, call.body]);
/** A chooser left open by a failed assertion must not reach the next test. */
const closeChoices = () => { while (pendingSaveChoice()) answerSaveChoice(null); };

test("after Restore, the next edit is compared with the restored text: no conflict about the person's own change", async () => {
  const server = skillServer(skill());
  const fetch = stubFetch((call) => {
    if (call.path !== "/api/skills/s1/restore") return server.answer(call);
    const { version } = call.body as { version: number };
    return json({ skill: server.set({ body: server.skill.versions.find((kept) => kept.version === version)!.body }) });
  });
  const view = await mount(<SkillPane loaded id="s1" requested="s1" />);
  try {
    await wait();
    await act(async () => buttonOf(view.host, "Version history").click());
    await act(async () => buttonOf(view.host, "View").click());
    await act(async () => buttonOf(view.host, "Restore v1").click());
    await wait();
    const restored = "## When to use\n\nOld instructions about **replays**.";
    assert.equal(editorOf(view.host).value, restored);
    await typeInto(editorOf(view.host), `${restored}\n\nAnd one more line.`);
    await wait(SAVE_DELAY_MS + 50);
    assert.deepEqual(bodySaves(fetch.calls).map((save) => save._base), [{ body: restored }], "the base is the restored text, not the text before it");
    assert.equal(server.conflicts.length, 0, "no 409");
    assert.equal(pendingSaveChoice(), null, "no chooser");
    assert.equal(server.skill.body, `${restored}\n\nAnd one more line.`);
    assert.equal(saveState(view.host), "Saved");
    // The next edit goes from that save's answer.
    await typeInto(editorOf(view.host), "Shorter.");
    await wait(SAVE_DELAY_MS + 50);
    assert.deepEqual(bodySaves(fetch.calls).at(-1)?._base, { body: `${restored}\n\nAnd one more line.` });
    assert.equal(server.conflicts.length, 0);
  } finally {
    closeChoices();
    fetch.restore();
    await view.done();
  }
});

test("a read while typing waits does not move the base: text changed elsewhere goes to the chooser instead of being written over", async () => {
  const server = skillServer(skill());
  const fetch = stubFetch((call) => server.answer(call));
  const view = await mount(<SkillPane loaded id="s1" requested="s1" />);
  try {
    await wait();
    await typeInto(editorOf(view.host), "Mine.");
    // Another tab saves, and the open skill is read again (the assistant acted, a remount) while the typing waits.
    server.set({ body: "Theirs." });
    await act(async () => view.client.invalidateQueries({ queryKey: skillKey("s1") }));
    await wait();
    assert.equal(fetch.calls.filter((call) => call.method === "GET" && call.path === "/api/skills/s1").length, 2, "read again");
    assert.equal(editorOf(view.host).value, "Mine.", "the typing stays");
    await wait(SAVE_DELAY_MS + 50);
    assert.deepEqual(bodySaves(fetch.calls).map((save) => save._base), [{ body: "Name the event they can replay." }], "compared with the copy the typing started from");
    const choice = pendingSaveChoice();
    assert.ok(choice, "the person chooses");
    assert.deepEqual(choice.conflicts.map((clash) => [clash.saved, clash.yours]), [["Theirs.", "Mine."]]);
    assert.equal(server.skill.body, "Theirs.", "nothing written over yet");
    await act(async () => answerSaveChoice("yours"));
    await wait();
    assert.equal(server.skill.body, "Mine.");
    assert.equal(editorOf(view.host).value, "Mine.");
    assert.equal(saveState(view.host), "Saved");
  } finally {
    closeChoices();
    fetch.restore();
    await view.done();
  }
});

test("choosing the saved copy puts it in the editor; closing the chooser keeps the typing waiting", async () => {
  const server = skillServer(skill());
  const fetch = stubFetch((call) => server.answer(call));
  const view = await mount(<SkillPane loaded id="s1" requested="s1" />);
  try {
    await wait();
    await typeInto(editorOf(view.host), "Mine.");
    server.set({ body: "Theirs." });
    await wait(SAVE_DELAY_MS + 50);
    assert.ok(pendingSaveChoice());
    await act(async () => answerSaveChoice(null));
    await wait();
    assert.equal(saveState(view.host), "Unsaved changes");
    assert.equal(editorOf(view.host).value, "Mine.");
    await typeInto(editorOf(view.host), "Mine, again.");
    await wait(SAVE_DELAY_MS + 50);
    assert.deepEqual(bodySaves(fetch.calls).map((save) => save._base?.body), ["Name the event they can replay.", "Name the event they can replay."], "still compared with where the typing started");
    await act(async () => answerSaveChoice("saved"));
    await wait();
    assert.equal(server.skill.body, "Theirs.");
    assert.equal(editorOf(view.host).value, "Theirs.");
    assert.equal(saveState(view.host), "Saved");
  } finally {
    closeChoices();
    fetch.restore();
    await view.done();
  }
});

test("saves go one at a time, each compared with the answer to the one before", async () => {
  const server = skillServer(skill());
  let release: (() => void) | undefined;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const fetch = stubFetch((call) => (call.method === "PATCH" && (call.body as { body?: string }).body === "One." ? held.then(() => server.answer(call)!) : server.answer(call)));
  const view = await mount(<SkillPane loaded id="s1" requested="s1" />);
  try {
    await wait();
    await typeInto(editorOf(view.host), "One.");
    await wait(SAVE_DELAY_MS + 50);
    await typeInto(editorOf(view.host), "One. Two.");
    await wait(SAVE_DELAY_MS + 50);
    assert.equal(bodySaves(fetch.calls).length, 1, "the second waits for the first");
    await act(async () => release!());
    await wait();
    assert.deepEqual(bodySaves(fetch.calls).map((save) => save._base?.body), ["Name the event they can replay.", "One."]);
    assert.equal(server.conflicts.length, 0);
    assert.equal(server.skill.body, "One. Two.");
    assert.equal(saveState(view.host), "Saved");
  } finally {
    closeChoices();
    fetch.restore();
    await view.done();
  }
});

/** A PATCH answer: the skill without its versions. */
const answerOf = (over: Partial<SkillRecord>) => {
  const { versions: _versions, ...rest } = skill(over);
  return rest as unknown as SkillRecord;
};

test("an answer older than the copy held is left out: the version first, then when it was saved", () => {
  const client = new QueryClient();
  client.setQueryData(SKILL_LIST_KEY, { skills: [row({ updatedAt: "2026-12-03T09:00:00Z" })] });
  client.setQueryData(skillKey("s1"), { skill: skill({ updatedAt: "2026-12-03T09:00:00Z" }) });
  const held = () => [client.getQueryData<{ skills: SkillSummary[] }>(SKILL_LIST_KEY)!.skills[0]!, client.getQueryData<{ skill: SkillRecord }>(skillKey("s1"))!.skill] as const;
  applySkill(client, answerOf({ version: 3, body: "Typed.", enabled: false, updatedAt: "2026-12-03T09:00:02Z" }));
  applySkill(client, answerOf({ version: 3, body: "Typed.", enabled: true, updatedAt: "2026-12-03T09:00:01Z" }));
  assert.deepEqual(held().map((copy) => [copy.version, copy.enabled]), [[3, false], [3, false]], "a slower answer of the same version");
  applySkill(client, skill({ version: 2, body: "Old.", updatedAt: "2026-12-03T09:00:03Z" }));
  assert.equal(held()[1].body, "Typed.", "a lower version, versions and all");
  assert.equal(held()[0].version, 3);
  applySkill(client, answerOf({ version: 4, body: "Newer.", enabled: true }));
  assert.deepEqual(held().map((copy) => [copy.version, copy.enabled]), [[4, true], [4, true]], "an answer without a time is taken by its version");
  client.clear();
});

test("a toggle made while an autosave is on its way stays as toggled when the autosave answers after it", async () => {
  // The toggle waits on the autosave's lock and saves after it, but answers first.
  let releaseSave: (() => void) | undefined;
  const saveHeld = new Promise<void>((resolve) => { releaseSave = resolve; });
  const typed = "Name the event they can replay. Skip branch names.";
  let current = skill({ updatedAt: "2026-12-03T09:00:00Z" });
  const fetch = stubFetch((call) => {
    if (call.path === "/api/skills?view=list") return json({ skills: [summaryOf(current)] });
    if (call.path === "/api/skills/s1" && call.method === "GET") return json({ skill: current });
    if (call.method !== "PATCH") return undefined;
    if ("body" in (call.body as object)) return saveHeld.then(() => json({ skill: answerOf({ version: 3, body: typed, enabled: true, updatedAt: "2026-12-03T09:00:01Z" }) }));
    current = skill({ version: 3, body: typed, enabled: false, updatedAt: "2026-12-03T09:00:02Z" });
    return json({ skill: answerOf(current) });
  });
  const query = { isLoading: false, error: null, refetch: async () => undefined } as never;
  function Page() {
    const list = useSkillList();
    return (
      <>
        <SkillList query={query} skills={list.data?.skills ?? []} selectedId="s1" search="" onDeleted={() => {}} onRestored={() => {}} />
        <SkillPane loaded id="s1" requested="s1" />
      </>
    );
  }
  const view = await mount(<Page />);
  try {
    await wait();
    await typeInto(editorOf(view.host), typed);
    await wait(SAVE_DELAY_MS + 50);
    assert.equal(bodySaves(fetch.calls).length, 1, "the autosave is on its way");
    const toggle = () => view.host.querySelector('[role="switch"]') as HTMLButtonElement;
    await act(async () => toggle().click());
    await wait();
    assert.equal(toggle().getAttribute("aria-checked"), "false");
    await act(async () => releaseSave!());
    await wait();
    assert.equal(toggle().getAttribute("aria-checked"), "false", "the autosave's older answer does not turn it back on");
    assert.equal(view.client.getQueryData<{ skill: SkillRecord }>(skillKey("s1"))!.skill.enabled, false);
    assert.equal(saveState(view.host), "Saved");
    assert.equal(editorOf(view.host).value, typed);
  } finally {
    fetch.restore();
    await view.done();
  }
});

/**
 * A Hub API for the tab-closing tests: `held` saves hang until released, and once `closing` is set no
 * request answers (the page is going); a cancelled request fails as the browser's would.
 */
function closingApi(server: ReturnType<typeof skillServer>, held: (body: string) => boolean) {
  let closing = false;
  let release: (() => void) | undefined;
  const released = new Promise<void>((resolve) => { release = resolve; });
  const fetch = stubFetch((call, init) => {
    if (call.keepalive || call.method !== "PATCH") return server.answer(call);
    const hangs = closing || held((call.body as { body: string }).body);
    if (!hangs) return server.answer(call);
    return new Promise<Response>((resolve, reject) => {
      init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason));
      if (!closing) void released.then(() => resolve(server.answer(call)!));
    });
  });
  return {
    fetch,
    release: () => release!(),
    close() { closing = true; },
    /** After the test: cancel what still hangs and fire the leftover `pagehide` listeners into this stub. */
    async end() {
      await act(async () => resetFetchCancelState());
      window.dispatchEvent(new Event("pagehide"));
      fetch.restore();
    },
  };
}

test("closing the tab while a save is on its way and a newer one waits behind it sends the newer text", async () => {
  // Both orders: the cancelled save's failure handled before `pagehide` reaches the editor, or after.
  for (const handledFirst of [true, false]) {
    const server = skillServer(skill());
    const page = closingApi(server, (text) => text === "One.");
    const view = await mount(<SkillPane loaded id="s1" requested="s1" />);
    try {
      await wait();
      await typeInto(editorOf(view.host), "One.");
      await wait(SAVE_DELAY_MS + 50);
      await typeInto(editorOf(view.host), "One. Two.");
      await wait(SAVE_DELAY_MS + 50);
      assert.deepEqual(bodySaves(page.fetch.calls).map((save) => save.body), ["One."], "One. Two. waits behind One.");
      // The tab closes: the fetch guards cancel every request on its way, then the editor hears `pagehide`.
      page.close();
      if (handledFirst) await act(async () => abortAll());
      else abortAll();
      await act(async () => { window.dispatchEvent(new Event("pagehide")); });
      assert.deepEqual(keepalives(page.fetch.calls), [["/api/skills/s1", { body: "One. Two." }]], handledFirst ? "after the failure" : "before the failure");
      assert.doesNotMatch(document.body.textContent ?? "", /cancelled/i);
    } finally {
      await view.done();
      await page.end();
    }
  }
});

test("a skill left while its save is on its way: closing the tab sends its newest text; once saved, nothing", async () => {
  const server = skillServer(skill());
  const page = closingApi(server, (text) => text === "One.");
  const view = await mount(<SkillDetail skill={server.skill} />);
  try {
    await typeInto(editorOf(view.host), "One.");
    await wait(SAVE_DELAY_MS + 50);
    await typeInto(editorOf(view.host), "One. Two.");
    // Another skill opens: "One. Two." waits behind "One.", which is still on its way.
    await view.render(<SkillDetail key="s2" skill={skill({ id: "s2", name: "Relay incident note" })} />);
    await wait();
    assert.deepEqual(bodySaves(page.fetch.calls).map((save) => save.body), ["One."]);
    page.close();
    await act(async () => abortAll());
    await act(async () => { window.dispatchEvent(new Event("pagehide")); });
    assert.deepEqual(keepalives(page.fetch.calls), [["/api/skills/s1", { body: "One. Two." }]], "the text of the skill left, not the open one's");
  } finally {
    await view.done();
    await page.end();
  }

  const again = skillServer(skill());
  const quiet = closingApi(again, (text) => text === "One.");
  const second = await mount(<SkillDetail skill={again.skill} />);
  try {
    await typeInto(editorOf(second.host), "One.");
    await wait(SAVE_DELAY_MS + 50);
    await typeInto(editorOf(second.host), "One. Two.");
    await second.render(<SkillDetail key="s2" skill={skill({ id: "s2", name: "Relay incident note" })} />);
    await act(async () => quiet.release());
    await wait();
    assert.equal(again.skill.body, "One. Two.", "saved in order");
    await act(async () => { window.dispatchEvent(new Event("pagehide")); });
    assert.deepEqual(keepalives(quiet.fetch.calls), [], "nothing left to send");
  } finally {
    await second.done();
    await quiet.end();
  }
});

test("Restore waits for a save asked before it, and names the version that save made", async () => {
  const server = skillServer(skill());
  const restoreAt: number[] = [];
  let release: (() => void) | undefined;
  const released = new Promise<void>((resolve) => { release = resolve; });
  const fetch = stubFetch((call) => {
    if (call.path === "/api/skills/s1/restore") {
      const { version, expectedVersion } = call.body as { version: number; expectedVersion: number };
      restoreAt.push(expectedVersion);
      if (expectedVersion !== server.skill.version) return json({ error: "The skill changed. Read it again before restoring." }, 409);
      return json({ skill: server.set({ body: server.skill.versions.find((kept) => kept.version === version)!.body }) });
    }
    if (call.method === "PATCH" && (call.body as { body?: string }).body === "One.") return released.then(() => server.answer(call)!);
    return server.answer(call);
  });
  const view = await mount(<SkillPane loaded id="s1" requested="s1" />);
  try {
    await wait();
    const v1 = server.skill.versions.find((kept) => kept.version === 1)!.body;
    await typeInto(editorOf(view.host), "One.");
    await wait(SAVE_DELAY_MS + 50);
    await typeInto(editorOf(view.host), "One. Two.");
    await wait(SAVE_DELAY_MS + 50);
    await act(async () => buttonOf(view.host, "Version history").click());
    await act(async () => buttonOf(view.host, "View").click());
    await act(async () => buttonOf(view.host, "Restore v1").click());
    await wait();
    assert.deepEqual(fetch.calls.filter((call) => call.method !== "GET").map((call) => call.path), ["/api/skills/s1"], "both wait behind the save on its way");
    await act(async () => release!());
    await wait(60);
    assert.deepEqual(fetch.calls.filter((call) => call.method !== "GET").map((call) => [call.method, (call.body as { body?: string }).body ?? "restore"]), [["PATCH", "One."], ["PATCH", "One. Two."], ["POST", "restore"]], "in the order asked");
    assert.deepEqual(restoreAt, [4], "the version the saves before it made");
    assert.equal(server.conflicts.length, 0);
    assert.equal(server.skill.body, v1);
    assert.equal(editorOf(view.host).value, v1);
    assert.equal(saveState(view.host), "Saved");
  } finally {
    closeChoices();
    fetch.restore();
    await view.done();
  }
});
