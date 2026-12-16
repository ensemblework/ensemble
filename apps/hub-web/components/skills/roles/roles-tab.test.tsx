import "../../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CATALOG, catalogRole, catalogSkill } from "@ensemble/skill-library";
import { fakeGithub, repoOf } from "../../../../../packages/skill-library/src/fixtures.js";
import { clearPending, pendingSkills } from "@/lib/role-skill-adds";
import type { RoleRecord } from "@/lib/roles";
import { ToastProvider } from "../../toast.js";
import { SAVE_DELAY_MS } from "../learned-skills.js";
import { SkillsPageProvider, type SkillsPageState } from "../skills-page.js";
import { RolesAction, RolesTab } from "./roles-tab.js";

(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const at = "2026-12-02T10:00:00Z";
function role(id: string, name: string, over: Partial<RoleRecord> = {}): RoleRecord {
  return { id, slug: id, name, summary: "", instructions: "", skillIds: [], skills: [], agent: null, model: null, effort: null, mode: "prefer", canEdit: true, leads: false, templateId: null, position: 0, createdAt: at, updatedAt: at, ...over };
}
const REVIEWER = role("r1", "Reviewer", {
  summary: "Reviews a diff or PR against the plan and repo standards.",
  templateId: "reviewer",
  mode: "always",
  canEdit: false,
  skillIds: ["s1", "s2"],
  skills: [{ id: "s1", name: "code-review", kind: "library", enabled: true }, { id: "s2", name: "Ensemble UI rules", kind: "learned", enabled: false }],
});
const LEAD = role("lead", "Orchestrator", { leads: true, templateId: "orchestrator", summary: "Plans the work." });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const wait = (ms = 20) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });

type Call = { method: string; path: string; body: Record<string, unknown> | undefined };
function stubFetch(answer: (call: Call) => Response | undefined) {
  const calls: Call[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", path: String(input).replace(/^.*\/api\//, "/api/"), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    return answer(call) ?? json({});
  }) as typeof fetch;
  const sent = (method: string) => calls.filter((call) => call.method === method).map((call) => { const { _base, ...fields } = call.body ?? {}; return [call.path, fields] as const; });
  return { calls, sent, restore: () => { globalThis.fetch = original; } };
}

/** `skills`: the Library and Learned skills as `GET /api/skills?view=list` gives them; null leaves them to be fetched. */
async function mount(roles: RoleRecord[], selectedId: string | null, skills: unknown[] | null = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity }, mutations: { retry: false } } });
  client.setQueryData(["shell"], { modules: "code,skills,workspace", hostCode: true });
  client.setQueryData(["roles"], { roles });
  if (skills) client.setQueryData(["skills", "list"], { skills });
  client.setQueryData(["subscriptions"], { computers: [], preferred: null });
  const selected: Array<string | null> = [];
  let state: SkillsPageState = { tab: "roles", query: "", selectedId, hrefFor: (id) => `/skills?tab=roles&role=${id}`, select: (id) => void selected.push(id), openAdd: () => undefined };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = () => act(async () => root.render(<QueryClientProvider client={client}><ToastProvider><SkillsPageProvider value={state}><RolesAction /><RolesTab /></SkillsPageProvider></ToastProvider></QueryClientProvider>));
  await render();
  return {
    host,
    client,
    selected,
    async open(id: string | null) {
      state = { ...state, selectedId: id };
      await render();
    },
    async done() {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
    },
  };
}

const typeInto = (element: HTMLTextAreaElement | HTMLInputElement, value: string) => act(async () => {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!;
  setter.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
});
const button = (root: ParentNode, text: string | RegExp) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((row) => (typeof text === "string" ? row.textContent?.trim() === text : text.test(row.textContent ?? "")));

test("the list says where each role runs and how many skills it has; the lead's says it leads", async () => {
  const fetch = stubFetch(() => undefined);
  const view = await mount([LEAD, REVIEWER, role("b", "Builder", { agent: "codex", model: "gpt-6.1-terra" })], "r1");
  try {
    const cards = [...view.host.querySelectorAll<HTMLElement>("[data-item-id]")];
    assert.deepEqual(cards.map((card) => card.dataset.itemId), ["lead", "r1", "b"]);
    assert.match(cards[0]!.textContent ?? "", /Leads the team\s*·\s*0 skills/);
    assert.match(cards[1]!.textContent ?? "", /Always/);
    assert.match(cards[1]!.textContent ?? "", /Same as the lead\s*·\s*2 skills/);
    assert.match(cards[2]!.textContent ?? "", /Codex · gpt-6\.1-terra\s*·\s*0 skills/);
    assert.doesNotMatch(cards[0]!.textContent ?? "", /Always/, "the lead is never Always");
    assert.equal(cards[1]!.querySelector("a")?.getAttribute("aria-current"), "true");
    assert.match(view.host.textContent ?? "", /3 roles/);
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("each role card says how many threads used it this week, and nothing when the list has no counts", async () => {
  const fetch = stubFetch(() => undefined);
  const view = await mount([{ ...LEAD, threadsThisWeek: 3 }, { ...REVIEWER, threadsThisWeek: 1 }, role("b", "Builder", { threadsThisWeek: 0 }), role("g", "Guest's view")], null);
  try {
    const lines = [...view.host.querySelectorAll<HTMLElement>("[data-item-id]")].map((card) => card.querySelector("[data-testid=role-threads-week]")?.textContent ?? null);
    assert.deepEqual(lines, ["Used by 3 threads this week", "Used by 1 thread this week", "Not used this week", null]);
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("the editor saves the name on blur (Escape puts it back), and Hand-off and Can change files at once", async () => {
  const fetch = stubFetch((call) => (call.method === "PATCH" ? json({ role: { ...REVIEWER, ...call.body } }) : undefined));
  const view = await mount([REVIEWER], "r1");
  try {
    const editor = view.host.querySelector<HTMLElement>('[data-role-editor="r1"]')!;
    assert.match(editor.textContent ?? "", /From the Reviewer template/);
    const name = editor.querySelector<HTMLTextAreaElement>('[aria-label="Role name"]')!;
    await act(async () => name.focus());
    await typeInto(name, "Careful reviewer");
    await act(async () => name.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    assert.equal(name.value, "Reviewer", "Escape puts back the saved name");
    await typeInto(name, "   ");
    await act(async () => name.blur());
    assert.equal(name.value, "Reviewer", "an empty name keeps the old one");
    await act(async () => name.focus());
    await typeInto(name, "Careful reviewer");
    await act(async () => name.blur());
    await wait();
    const summary = editor.querySelector<HTMLTextAreaElement>('[aria-label="What it does"]')!;
    assert.equal(summary.placeholder, "What it does, in one line");
    assert.equal(summary.tagName, "TEXTAREA", "a long line wraps instead of being cut off");
    await act(async () => summary.focus());
    await typeInto(summary, "Reviews diffs\nand PRs");
    assert.equal(summary.value, "Reviews diffs and PRs", "it stays one line of text");
    await act(async () => summary.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await act(async () => summary.blur());

    await act(async () => button(editor, "Prefer")!.click());
    await act(async () => editor.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Can change files"]')!.click());
    await wait();
    assert.deepEqual(fetch.sent("PATCH"), [
      ["/api/roles/r1", { name: "Careful reviewer" }],
      ["/api/roles/r1", { mode: "prefer" }],
      ["/api/roles/r1", { canEdit: true }],
    ]);
    assert.equal(editor.querySelector('[data-testid="role-save-state"]')?.textContent, "Saved");
    // A chip per skill: a Learned one says so, one that is off says so.
    const chips = editor.querySelector('[data-testid="role-skills"]')!;
    assert.match(chips.textContent ?? "", /code-review/);
    assert.match(chips.textContent ?? "", /Ensemble UI rulesLearnedOff/);
    await act(async () => chips.querySelector<HTMLButtonElement>('button[aria-label="Remove code-review"]')!.click());
    await wait();
    assert.deepEqual(fetch.sent("PATCH").at(-1), ["/api/roles/r1", { skillIds: ["s2"] }]);
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("instructions save after typing stops, start from the template text, and typing waiting is saved when another role opens", async () => {
  const builder = role("b", "Builder", { templateId: "builder" });
  const fetch = stubFetch((call) => (call.method === "PATCH" ? json({ role: { ...builder, ...call.body } }) : undefined));
  const view = await mount([builder, REVIEWER], "b");
  try {
    const editor = () => view.host.querySelector<HTMLElement>("[data-role-editor]")!;
    const disclosure = button(editor(), /^Instructions/)!;
    assert.match(disclosure.textContent ?? "", /None/);
    await act(async () => disclosure.click());
    const start = button(editor(), "Start from the template text")!;
    await act(async () => start.click());
    const box = editor().querySelector<HTMLTextAreaElement>('textarea[aria-label="Instructions"]')!;
    assert.equal(box.value, catalogRole("builder")!.instructions);
    assert.equal(button(editor(), "Start from the template text"), undefined, "offered only while the box is empty");
    assert.equal(editor().querySelector('[data-testid="role-save-state"]')?.textContent, "Unsaved changes");
    await wait(SAVE_DELAY_MS + 50);
    assert.deepEqual(fetch.sent("PATCH"), [["/api/roles/b", { instructions: catalogRole("builder")!.instructions }]]);
    assert.equal(editor().querySelector('[data-testid="role-save-state"]')?.textContent, "Saved");

    await typeInto(editor().querySelector<HTMLTextAreaElement>('textarea[aria-label="Instructions"]')!, "Keep each slice small.");
    await view.open("r1");
    await wait();
    assert.deepEqual(fetch.sent("PATCH").at(-1), ["/api/roles/b", { instructions: "Keep each slice small." }], "saved, not dropped");
    assert.equal(view.host.querySelector("[data-role-editor]")?.getAttribute("data-role-editor"), "r1");
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("the lead's role runs on the thread's agent unless it names its own: a Runs on picker, no Hand-off or Can change files", async () => {
  const fetch = stubFetch((call) => (call.method === "PATCH" ? json({ role: { ...LEAD, agent: "codex", model: "gpt-6.1-terra" } }) : undefined));
  const view = await mount([LEAD, REVIEWER], "lead");
  try {
    await act(async () => view.client.setQueryData(["subscriptions"], { computers: [{ id: "c1", name: "Studio", local: true, online: true, agents: [{ id: "codex", via: "cli", version: "1", signedIn: true, models: [{ id: "gpt-6.1-terra", label: "GPT-6.1 Terra", isDefault: true }], checkedAt: at }] }], preferred: null }));
    const editor = view.host.querySelector<HTMLElement>('[data-role-editor="lead"]')!;
    const picker = editor.querySelector<HTMLButtonElement>('[data-testid="role-lead-runs-on"] [data-picker="agent"]')!;
    assert.match(picker.textContent ?? "", /The thread's agent · as picked where you write/);
    assert.doesNotMatch(editor.textContent ?? "", /Hand-off|Can change files|When it is out of usage/);
    await act(async () => picker.click());
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((node) => node.textContent?.includes("GPT-6.1 Terra"))!.click());
    await wait();
    assert.deepEqual(fetch.sent("PATCH").at(-1), ["/api/roles/lead", { agent: "codex", model: "gpt-6.1-terra", effort: null }]);
    // The list says where it leads.
    assert.match(view.host.textContent ?? "", /Leads on Codex · GPT-6\.1 Terra/);
  } finally {
    fetch.restore();
    await view.done();
  }

  const other = stubFetch(() => undefined);
  const plain = await mount([REVIEWER], "r1");
  try {
    const picker = plain.host.querySelector<HTMLButtonElement>('[data-picker="agent"]')!;
    assert.match(picker.textContent ?? "", /Same as the lead · the thread's agent and model/);
  } finally {
    other.restore();
    await plain.done();
  }
});

test("a role's backup for when its agent is out of usage: none at first, picked with its own picker, and saved apart from Runs on", async () => {
  const fetch = stubFetch((call) => (call.method === "PATCH" ? json({ role: { ...REVIEWER, backupAgent: "codex", backupModel: "gpt-6.1-terra", backupEffort: null } }) : undefined));
  const view = await mount([REVIEWER], "r1");
  try {
    await act(async () => view.client.setQueryData(["subscriptions"], { computers: [{ id: "c1", name: "Studio", local: true, online: true, agents: [{ id: "codex", via: "cli", version: "1", signedIn: true, models: [{ id: "gpt-6.1-terra", label: "GPT-6.1 Terra", isDefault: true }], checkedAt: at }] }], preferred: null }));
    const picker = view.host.querySelector<HTMLButtonElement>('[data-testid="role-backup"] [data-picker="agent"]')!;
    assert.match(picker.textContent ?? "", /No backup · the step fails and says why/);
    await act(async () => picker.click());
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((node) => node.textContent?.includes("GPT-6.1 Terra"))!.click());
    await wait();
    assert.deepEqual(fetch.sent("PATCH").at(-1), ["/api/roles/r1", { backupAgent: "codex", backupModel: "gpt-6.1-terra", backupEffort: null }]);
    const runsOn = view.host.querySelector<HTMLButtonElement>('[data-picker="agent"]')!;
    assert.match(runsOn.textContent ?? "", /Same as the lead/, "the role's own agent is left as it was");
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("deleting a role opens the next one and offers Undo; Duplicate makes a copy and opens it", async () => {
  const builder = role("b", "Builder");
  const fetch = stubFetch((call) => {
    if (call.method === "DELETE") return json({ undoEntryId: "u1" });
    if (call.method === "POST" && call.path === "/api/roles") return json({ role: role("copy", String(call.body?.name), { templateId: "reviewer" }) }, 201);
    if (call.path === "/api/undo") return json({ label: "Moved", entryId: "u1" });
    if (call.path === "/api/roles") return json({ roles: [REVIEWER, builder] });
    return undefined;
  });
  const view = await mount([REVIEWER, builder], "r1");
  try {
    const editor = view.host.querySelector<HTMLElement>('[data-role-editor="r1"]')!;
    await act(async () => editor.querySelector<HTMLButtonElement>('button[aria-label="More for Reviewer"]')!.click());
    await act(async () => button(document.body, "Duplicate")!.click());
    await wait();
    const made = fetch.calls.find((call) => call.method === "POST" && call.path === "/api/roles")!;
    assert.equal(made.body?.name, "Reviewer copy");
    assert.deepEqual(made.body?.skillIds, ["s1", "s2"]);
    assert.equal(made.body?.leads, false);
    assert.equal(view.selected.at(-1), "copy");

    await act(async () => editor.querySelector<HTMLButtonElement>('button[aria-label="More for Reviewer"]')!.click());
    await act(async () => button(document.body, "Delete")!.click());
    await wait();
    assert.equal(view.selected.at(-1), "b", "the next role opens");
    assert.ok(fetch.calls.some((call) => call.method === "DELETE" && call.path === "/api/roles/r1"));
    assert.match(document.body.textContent ?? "", /Deleted Reviewer\./);
    await act(async () => button(document.body, "Undo")!.click());
    await wait();
    assert.ok(fetch.calls.some((call) => call.path === "/api/undo" && call.body?.entryId === "u1"));
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("no roles: a blank role or a template in one click; a blank one opens with its name selected", async () => {
  const blank = role("new", "New role");
  const fetch = stubFetch((call) => (call.method === "POST" && call.path === "/api/roles" ? json({ role: blank }, 201) : undefined));
  const view = await mount([], null);
  try {
    const empty = view.host.querySelector('[data-testid="roles-empty"]')!;
    assert.match(empty.textContent ?? "", /No roles yet/);
    assert.equal(empty.querySelectorAll("[data-template-id]").length, CATALOG.roles.length);
    assert.match(empty.querySelector('[data-template-id="orchestrator"]')?.textContent ?? "", /Orchestrator.*4 skills/);
    await act(async () => button(empty, "Blank role")!.click());
    await wait();
    assert.deepEqual(fetch.sent("POST"), [["/api/roles", { name: "New role" }]]);
    assert.equal(view.selected.at(-1), "new");
    await view.open("new");
    await wait();
    const name = view.host.querySelector<HTMLTextAreaElement>('[data-role-editor="new"] [aria-label="Role name"]')!;
    assert.equal(document.activeElement, name, "the name is focused to type over");
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("New role lists Blank role first, then every template, marking ones already made", async () => {
  const fetch = stubFetch(() => undefined);
  const view = await mount([REVIEWER], "r1");
  try {
    await act(async () => button(view.host, /New role/)!.click());
    const menu = document.querySelector('[data-testid="new-role-menu"]')!;
    const items = [...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent ?? "");
    assert.equal(items.length, CATALOG.roles.length + 1);
    assert.match(items[0]!, /Blank role/);
    assert.match(items.find((text) => text.startsWith("Reviewer")) ?? "", /Added$/);
    assert.match(items.find((text) => text.startsWith("Builder")) ?? "", new RegExp(`${catalogRole("builder")!.skills.length} skills$`));
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("a template's role is made with its skills already in the Library; the rest are read from GitHub, added, then join it, and one that fails waits with Retry", async () => {
  clearPending();
  const skill = (id: string) => catalogSkill(id)!;
  const folder = (id: string) => `${skill(id).source.path}/SKILL.md`;
  const md = (name: string) => `---\nname: ${name}\ndescription: Use when testing ${name}.\nlicense: MIT\n---\n\n# ${name}\n`;
  const github = fakeGithub([
    repoOf("obra/superpowers", { [folder("verification-before-completion")]: md("verification-before-completion") }, { commit: skill("verification-before-completion").source.commit }),
    repoOf("anthropics/skills", { [folder("webapp-testing")]: md("webapp-testing") }, { commit: skill("webapp-testing").source.commit }),
  ]);
  const inLibrary = { id: "own-tdd", name: "tdd", provenance: "library", kind: "library", enabled: true, source: { kind: "github", repo: "mattpocock/skills", ref: "main", commit: skill("tdd").source.commit, path: skill("tdd").source.path, url: "https://github.com/mattpocock/skills", files: [], catalogId: "tdd" } };
  let made: RoleRecord | null = null;
  const fetch = stubFetch((call) => {
    if (call.method === "POST" && call.path === "/api/roles") {
      made = role("t1", "Tester", { templateId: "tester", skillIds: call.body?.skillIds as string[] });
      return json({ role: made }, 201);
    }
    if (call.method === "POST" && call.path === "/api/skills/library") {
      const items = call.body?.items as Array<{ source: { catalogId: string } }>;
      return json({ added: items.map((item) => ({ id: `lib-${item.source.catalogId}`, name: item.source.catalogId, source: item.source })), already: [], errors: [] });
    }
    if (call.method === "PATCH" && call.path === "/api/roles/t1") return json({ role: { ...made!, ...call.body } });
    return undefined;
  });
  const stubbed = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://api.github.com")) return github.fetch(url.replace("https://api.github.com", github.api));
    if (url.startsWith("https://raw.githubusercontent.com")) return github.fetch(url.replace("https://raw.githubusercontent.com", github.raw));
    return stubbed(input, init);
  }) as typeof globalThis.fetch;
  const view = await mount([REVIEWER], "r1", [inLibrary]);
  try {
    await act(async () => button(view.host, /New role/)!.click());
    await act(async () => button(document.querySelector('[data-testid="new-role-menu"]')!, /^Tester/)!.click());
    for (let i = 0; i < 20; i += 1) await wait(20);
    const posts = fetch.sent("POST");
    assert.deepEqual(posts[0], ["/api/roles", { templateId: "tester", skillIds: ["own-tdd"] }], "made at once with the skill already in the Library");
    const added = (fetch.calls.find((call) => call.path === "/api/skills/library")!.body!.items as Array<{ source: { catalogId: string; repo: string } }>).map((item) => item.source.catalogId);
    assert.deepEqual(added, ["webapp-testing", "verification-before-completion"], "read from GitHub and added to the Library");
    assert.deepEqual(fetch.sent("PATCH"), [["/api/roles/t1", { skillIds: ["own-tdd", "lib-webapp-testing", "lib-verification-before-completion"] }]], "then they join the role");
    assert.equal(view.selected.at(-1), "t1");
    assert.match(document.body.textContent ?? "", /Added Tester and 2 skills to your library\./);

    await view.open("t1");
    const chips = view.host.querySelector('[data-testid="role-skills"]')!;
    const failed = chips.querySelector('[data-pending="failed"]')!;
    assert.match(failed.textContent ?? "", /Playwright best practices/);
    assert.ok(failed.querySelector('button[aria-label="Retry adding Playwright best practices"]'));
  } finally {
    globalThis.fetch = stubbed;
    fetch.restore();
    clearPending();
    await view.done();
  }
});

test("the editor and its skills picker read the skills list without bodies", async () => {
  const learned = { id: "s9", name: "Ensemble UI rules", description: "", provenance: "declared", kind: "learned", enabled: true, source: null };
  const fetch = stubFetch((call) => (call.path === "/api/skills?view=list" ? json({ skills: [learned] }) : undefined));
  const view = await mount([REVIEWER], "r1", null);
  try {
    await act(async () => button(view.host, "Add skill")!.click());
    await wait();
    const picker = document.querySelector('[data-testid="role-skills-picker"]')!;
    const menu = picker.querySelector('[role="menu"]')!;
    assert.ok(menu, "the rows are a menu");
    assert.equal(menu.contains(picker.querySelector('input[aria-label="Find a skill"]')), false, "the search box is outside it");
    assert.ok(menu.querySelector('[role="group"][aria-label="Learned"] [role="menuitemcheckbox"]'));
    const reads = fetch.calls.filter((call) => call.method === "GET" && call.path.startsWith("/api/skills")).map((call) => call.path);
    assert.deepEqual([...new Set(reads)], ["/api/skills?view=list"]);
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("deleting a role drops its waiting instructions and the catalog skills on their way, quietly", async () => {
  clearPending();
  const builder = role("b", "Builder");
  const tdd = catalogSkill("tdd")!;
  const github = fakeGithub([repoOf(tdd.source.repo, { [`${tdd.source.path}/SKILL.md`]: "---\nname: tdd\ndescription: Use when testing tdd.\nlicense: MIT\n---\n\n# tdd\n" }, { commit: tdd.source.commit })]);
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const fetch = stubFetch((call) => {
    if (call.method === "DELETE") return json({ undoEntryId: "u1" });
    if (call.method === "PATCH") return json({ error: "That role is gone." }, 404);
    if (call.method === "POST" && call.path === "/api/skills/library") return json({ added: [{ id: "lib-tdd", name: "tdd", source: { kind: "github", catalogId: "tdd" } }], already: [], errors: [] });
    if (call.path === "/api/roles") return json({ roles: [REVIEWER] });
    return undefined;
  });
  const stubbed = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://api.github.com") || url.startsWith("https://raw.githubusercontent.com")) {
      await gate;
      return github.fetch(url.replace("https://api.github.com", github.api).replace("https://raw.githubusercontent.com", github.raw));
    }
    return stubbed(input, init);
  }) as typeof globalThis.fetch;
  const view = await mount([builder, REVIEWER], "b");
  try {
    const editor = view.host.querySelector<HTMLElement>('[data-role-editor="b"]')!;
    await act(async () => button(editor, /^Instructions/)!.click());
    await typeInto(editor.querySelector<HTMLTextAreaElement>('textarea[aria-label="Instructions"]')!, "Keep each slice small.");
    await act(async () => button(editor, "Add skill")!.click());
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')].find((row) => row.textContent?.includes(tdd.name))!.click());
    assert.deepEqual(pendingSkills("b").map((row) => [row.catalogId, row.state]), [["tdd", "adding"]]);

    await act(async () => editor.querySelector<HTMLButtonElement>('button[aria-label="More for Builder"]')!.click());
    await act(async () => button(document.body, "Delete")!.click());
    await wait();
    assert.deepEqual(pendingSkills("b"), [], "its chips go with it");
    release();
    for (let i = 0; i < 10; i += 1) await wait();
    assert.ok(fetch.calls.some((call) => call.method === "POST" && call.path === "/api/skills/library"), "the skill still joins the Library");
    assert.deepEqual(fetch.sent("PATCH"), [], "nothing is saved to the deleted role");
    assert.deepEqual(pendingSkills("b"), []);
    assert.doesNotMatch(document.body.textContent ?? "", /That role is gone/);
    assert.match(document.body.textContent ?? "", /Deleted Builder\./);
  } finally {
    release();
    globalThis.fetch = stubbed;
    fetch.restore();
    clearPending();
    await view.done();
  }
});

test("on the empty tab one role is made at a time: while a template card works, New role waits", async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const fetch = stubFetch(() => undefined);
  const stubbed = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST" && String(input).endsWith("/api/roles")) {
      await stubbed(input, init);
      await gate;
      return json({ role: role("rv", "Reviewer", { templateId: "reviewer" }) }, 201);
    }
    return stubbed(input, init);
  }) as typeof globalThis.fetch;
  const view = await mount([], null, [{ id: "own", name: "code-review", description: "", provenance: "library", kind: "library", enabled: true, source: null }]);
  try {
    const empty = view.host.querySelector('[data-testid="roles-empty"]')!;
    await act(async () => empty.querySelector<HTMLButtonElement>('[data-template-id="reviewer"]')!.click());
    await wait();
    const header = button(view.host, /New role/)!;
    assert.equal(header.disabled, true, "the header's New role waits");
    assert.ok([...empty.querySelectorAll<HTMLButtonElement>("[data-template-id]")].every((card) => card.disabled));
    await act(async () => empty.querySelector<HTMLButtonElement>('[data-template-id="reviewer"]')!.click());
    release();
    for (let i = 0; i < 5; i += 1) await wait();
    assert.equal(fetch.sent("POST").filter(([path]) => path === "/api/roles").length, 1, "made once");
  } finally {
    release();
    globalThis.fetch = stubbed;
    fetch.restore();
    clearPending();
    await view.done();
  }
});
