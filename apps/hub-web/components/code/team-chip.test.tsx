import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { CodeTurn } from "@/lib/api";
import type { RoleRecord } from "@/lib/roles";
import { ToastProvider } from "../toast.js";
import { CodeHome } from "./code-home.js";

Object.defineProperty(globalThis, "self", { configurable: true, value: window });
(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });

const at = "2026-12-02T10:00:00Z";
function role(id: string, name: string, over: Partial<RoleRecord> = {}): RoleRecord {
  return { id, slug: id, name, summary: "", instructions: "", skillIds: [], skills: [], agent: null, model: null, effort: null, mode: "prefer", canEdit: true, leads: false, templateId: null, position: 0, createdAt: at, updatedAt: at, ...over };
}
const ROLES = [role("lead", "Orchestrator", { leads: true }), role("b", "Builder"), role("r", "Reviewer")];
const BILLING = { id: "8f1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f", name: "Billing" };
const PLACE = { deviceId: null, deviceName: null, folder: null, workdir: null };
const row = (id: string, title: string, turns = 1) => ({ id, title, createdAt: at, updatedAt: at, turns, last: null, place: PLACE, project: BILLING });
const MADE = row("9a1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f", "Plan the invoices", 0);
const OLD = row("7b1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f", "Fix the totals");
function turn(id: string, extra: Partial<CodeTurn> = {}): CodeTurn {
  return {
    id, taskId: id, title: "Fix the totals", priority: "p1", kind: "code", status: "succeeded", position: null, executionMode: "native", delivery: "local",
    useCredentials: false, askBeforePublish: false, folder: "", repoUrl: null, branch: "", provider: "claude-code", model: "sonnet", progress: null, summary: "Done.",
    error: null, turns: 1, toolCalls: 0, tokensIn: 0, tokensOut: 0, maxToolCalls: 80, maxMinutes: null, continueFromJobId: null, instructions: "Fix the totals", runId: null, files: [], reviewId: null,
    createdAt: at, startedAt: at, finishedAt: at, ...extra,
  } as CodeTurn;
}

type Sent = { method: string; path: string; body: Record<string, unknown> };

function server(answers: Record<string, unknown>, failing: string[] = []) {
  const sent: Sent[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0]!;
    const method = init?.method ?? "GET";
    if (method !== "GET") sent.push({ method, path, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    if (failing.includes(`${method} ${path}`)) return new Response(JSON.stringify({ error: "The settings could not be saved." }), { status: 500, headers: { "Content-Type": "application/json" } });
    const answer = answers[`${method} ${path}`] ?? answers[path] ?? (path === "/api/settings" ? { settings: { ideTheme: { activeId: "builtin:ensemble-default", favourites: [] } } } : {});
    return new Response(JSON.stringify(answer), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { sent, restore: () => void (globalThis.fetch = real) };
}

const ANSWERS = (team: unknown) => ({
  "/api/shell": { hostCode: true, modules: "code,skills,workspace", user: { name: "Mira Chen" } },
  "/api/code/reviews": { reviews: [], ttlDays: 14 },
  "/api/code/repos": { repos: [], roots: [] },
  "/api/roles": { roles: ROLES },
  "/api/agent/threads": { threads: [OLD], thread: MADE },
  "/api/agent/projects": { projects: [{ ...BILLING, folder: null, deviceId: null, team, threads: 1, at }] },
  [`/api/agent/threads/${MADE.id}`]: { thread: { id: MADE.id, title: MADE.title, place: PLACE }, turns: [] },
  [`/api/agent/threads/${OLD.id}`]: { thread: { id: OLD.id, title: OLD.title, place: PLACE, team: { on: true, roleIds: ["lead", "r"] } }, turns: [turn("j-old")] },
  [`PATCH /api/agent/projects/${BILLING.id}`]: { project: { ...BILLING, folder: null, deviceId: null, team: null, threads: 1, at } },
  "/api/agent/assign": { jobId: "j9" },
  "/api/subscriptions": { computers: [{ id: "c1", name: "This Mac", local: true, online: true, agents: [{ id: "claude-code", via: "cli", version: "1", signedIn: true, models: [{ id: "sonnet", label: "Sonnet", isDefault: true }], checkedAt: at }] }] },
});

/** This Mac with Claude Code and Codex signed in; Codex's model takes low to high thinking. */
const LEAD_COMPUTER = () => ({
  computers: [{
    id: "c1", name: "This Mac", local: true, online: true,
    agents: [
      { id: "claude-code", via: "cli", version: "1", signedIn: true, models: [{ id: "sonnet", label: "Sonnet", isDefault: true }], checkedAt: at },
      { id: "codex", via: "cli", version: "1", signedIn: true, models: [{ id: "gpt-6.1-terra", label: "GPT-6.1 Terra", isDefault: true, efforts: ["low", "medium", "high"] }], checkedAt: at },
    ],
  }],
});

async function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><ToastProvider><CodeHome jobId={null} file={null} onCloseRun={() => undefined} /></ToastProvider></QueryClientProvider>));
  const view = {
    host,
    async settle() {
      for (let i = 0; i < 10; i += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))));
    },
    chip: () => [...host.querySelectorAll<HTMLButtonElement>('[data-testid="team-picker"]')].find((node) => !node.closest(".hidden")) ?? null,
    async send(text: string) {
      const box = [...host.querySelectorAll<HTMLTextAreaElement>('[data-testid="agent-composer"] textarea')].find((node) => !node.closest(".hidden"))!;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
      await act(async () => {
        box.focus();
        setter.call(box, text);
        box.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      await view.settle();
    },
    async done() {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
      window.localStorage.clear();
    },
  };
  await view.settle();
  return view;
}

const projectPatches = (sent: Sent[]) => sent.filter((call) => call.method === "PATCH" && call.path === `/api/agent/projects/${BILLING.id}`).map((call) => call.body.team);
const close = () => act(async () => document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
const flip = (name: string) => act(async () => document.querySelector<HTMLButtonElement>(`[data-testid="team-choices"] [role="switch"][aria-label="${name}"]`)!.click());

test("a new thread in a project starts with the project's team; changes go on the turn and become the project's default once, when the picker closes", async () => {
  const fake = server(ANSWERS({ on: true, roleIds: ["lead", "b"] }));
  const view = await mount();
  try {
    const group = view.host.querySelector<HTMLElement>('section[data-kind="project"][aria-label="Billing"]')!;
    await act(async () => group.querySelector<HTMLButtonElement>('button[aria-label="New thread in Billing"]')!.click());
    await view.settle();
    assert.equal(view.chip()?.getAttribute("aria-label"), "Team, 1 role", "the project's team");
    await act(async () => view.chip()!.click());
    await flip("Reviewer");
    await flip("Builder");
    await flip("Builder");
    await view.settle();
    assert.equal(view.chip()?.getAttribute("aria-label"), "Team, 2 roles");
    assert.deepEqual(projectPatches(fake.sent), [], "nothing saved while the picker is open");
    await close();
    await view.settle();
    assert.deepEqual(projectPatches(fake.sent), [{ on: true, roleIds: ["lead", "b", "r"] }], "saved once, as it was left");
    await view.send("Plan the invoices");
    const turn = fake.sent.find((call) => call.path === "/api/agent/assign")!.body;
    assert.deepEqual(turn.team, { on: true, roleIds: ["lead", "b", "r"] });
    assert.equal(projectPatches(fake.sent).length, 1, "sending does not save it again");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("a change sent while the picker is open is saved as the project's default with the message, once", async () => {
  const fake = server(ANSWERS(null));
  const view = await mount();
  try {
    const group = view.host.querySelector<HTMLElement>('section[data-kind="project"][aria-label="Billing"]')!;
    await act(async () => group.querySelector<HTMLButtonElement>('button[aria-label="New thread in Billing"]')!.click());
    await view.settle();
    assert.equal(view.chip()?.getAttribute("aria-label"), "Team, off");
    await act(async () => view.chip()!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="team-choices"] [role="switch"][aria-label="Work as a team"]')!.click());
    await view.send("Plan the invoices");
    assert.deepEqual(fake.sent.find((call) => call.path === "/api/agent/assign")!.body.team, { on: true, roleIds: ["lead", "b", "r"] });
    assert.deepEqual(projectPatches(fake.sent), [{ on: true, roleIds: ["lead", "b", "r"] }]);
    await close();
    await view.settle();
    assert.equal(projectPatches(fake.sent).length, 1, "closing the picker after does not save it again");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("a new thread moved to another project starts from that project's team", async () => {
  const docs = { id: "6d1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f", name: "Docs" };
  const answers = ANSWERS({ on: true, roleIds: ["lead", "b"] });
  answers["/api/agent/projects"] = { projects: [...answers["/api/agent/projects"].projects, { ...docs, folder: null, deviceId: null, team: null, threads: 0, at }] };
  const fake = server(answers);
  const view = await mount();
  const start = async (name: string) => {
    const group = view.host.querySelector<HTMLElement>(`section[data-kind="project"][aria-label="${name}"]`)!;
    await act(async () => group.querySelector<HTMLButtonElement>(`button[aria-label="New thread in ${name}"]`)!.click());
    await view.settle();
  };
  try {
    await start("Billing");
    await act(async () => view.chip()!.click());
    await flip("Reviewer");
    await close();
    await view.settle();
    assert.equal(view.chip()?.getAttribute("aria-label"), "Team, 2 roles");
    await start("Docs");
    assert.equal(view.chip()?.getAttribute("aria-label"), "Team, off", "Docs' own default");
    await view.send("Write the guide");
    assert.deepEqual(fake.sent.find((call) => call.path === "/api/agent/assign")!.body.team, { on: false, roleIds: [] });
    assert.equal(fake.sent.some((call) => call.method === "PATCH" && call.path === `/api/agent/projects/${docs.id}`), false, "Docs' default stays");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("when the project's default cannot be saved, a notice says so", async () => {
  const fake = server(ANSWERS(null), [`PATCH /api/agent/projects/${BILLING.id}`]);
  const view = await mount();
  try {
    const group = view.host.querySelector<HTMLElement>('section[data-kind="project"][aria-label="Billing"]')!;
    await act(async () => group.querySelector<HTMLButtonElement>('button[aria-label="New thread in Billing"]')!.click());
    await view.settle();
    await act(async () => view.chip()!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="team-choices"] [role="switch"][aria-label="Work as a team"]')!.click());
    await close();
    await view.settle();
    assert.match(document.body.textContent ?? "", /New threads in Billing keep their old team: The settings could not be saved\./);
  } finally {
    await view.done();
    fake.restore();
  }
});

test("a thread keeps its own team, read back from its latest turn, whatever the project's default", async () => {
  const fake = server(ANSWERS(null));
  const view = await mount();
  try {
    const open = [...view.host.querySelectorAll<HTMLElement>("button, a")].find((node) => node.textContent?.includes("Fix the totals"))!;
    await act(async () => open.click());
    await view.settle();
    assert.equal(view.chip()?.getAttribute("aria-label"), "Team, 1 role", "Reviewer, from the thread");
    await view.send("Check the totals again");
    const turn = fake.sent.find((call) => call.path === "/api/agent/assign")!.body;
    assert.deepEqual(turn.team, { on: true, roleIds: ["lead", "r"] });
    assert.equal(fake.sent.some((call) => call.method === "PATCH"), false, "an unchanged team saves nothing");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("without roles there is no Team chip, and turns carry no team", async () => {
  const answers = { ...ANSWERS(null), "/api/roles": { roles: [] } };
  const fake = server(answers);
  const view = await mount();
  try {
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-testid="code-new-thread"]')!.click());
    await view.settle();
    assert.equal(view.chip(), null);
    await view.send("Make a page that plans next week");
    assert.equal(fake.sent.find((call) => call.path === "/api/agent/assign")?.body.team, undefined);
  } finally {
    await view.done();
    fake.restore();
  }
});

test("a thread with turns and no team on them stays off when its project's default is on: from before teams, its last turn in a cloud, or sent before the roles loaded", async () => {
  const EARLIER = row("6c1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f", "Older thread");
  const CLOUD = row("5d1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f", "Cloud thread");
  const EARLY = row("4e1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f", "Sent before roles");
  const answers = {
    ...ANSWERS({ on: true, roleIds: ["lead", "b"] }),
    "/api/agent/threads": { threads: [EARLIER, CLOUD, EARLY, MADE] },
    [`/api/agent/threads/${EARLIER.id}`]: { thread: { id: EARLIER.id, title: EARLIER.title, place: PLACE }, turns: [turn("j-earlier")] },
    [`/api/agent/threads/${CLOUD.id}`]: { thread: { id: CLOUD.id, title: CLOUD.title, place: PLACE, team: null }, turns: [turn("j-team", {}), turn("j-cloud", { cloudAgent: "claude-code" } as Partial<CodeTurn>)] },
    [`/api/agent/threads/${EARLY.id}`]: { thread: { id: EARLY.id, title: EARLY.title, place: PLACE, team: null }, turns: [turn("j-early")] },
  };
  const fake = server(answers);
  const view = await mount();
  try {
    for (const [index, thread] of [EARLIER, CLOUD, EARLY].entries()) {
      const open = [...view.host.querySelectorAll<HTMLElement>("button, a")].find((node) => node.textContent?.includes(thread.title))!;
      await act(async () => open.click());
      await view.settle();
      assert.equal(view.chip()?.getAttribute("aria-label"), "Team, off", thread.title);
      await view.send(`Carry on ${index}`);
      const turns = fake.sent.filter((call) => call.path === "/api/agent/assign");
      assert.deepEqual(turns.at(-1)?.body.team, { on: false, roleIds: [] }, thread.title);
    }
    assert.deepEqual(projectPatches(fake.sent), [], "nothing changed, nothing saved");

    // A thread made in the project with no turn yet still starts from the project's team.
    const made = [...view.host.querySelectorAll<HTMLElement>("button, a")].find((node) => node.textContent?.includes(MADE.title))!;
    await act(async () => made.click());
    await view.settle();
    assert.equal(view.chip()?.getAttribute("aria-label"), "Team, 1 role");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("a role's own thread, working for its lead, has no Team chip and its turns carry no team", async () => {
  const CHILD = { ...row("3f1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f", "Builder · Retry wrapper"), parentId: OLD.id, role: { id: "b", name: "Builder" } };
  const answers = {
    ...ANSWERS({ on: true, roleIds: ["lead", "b"] }),
    "/api/agent/threads": { threads: [CHILD, OLD] },
    [`/api/agent/threads/${CHILD.id}`]: { thread: { id: CHILD.id, title: CHILD.title, place: PLACE, parent: { id: OLD.id, title: OLD.title }, role: { id: "b", name: "Builder" } }, turns: [turn("j-child")] },
  };
  const fake = server(answers);
  const view = await mount();
  try {
    const open = [...view.host.querySelectorAll<HTMLElement>("button, a")].find((node) => node.textContent?.includes("Retry wrapper"))!;
    await act(async () => open.click());
    await view.settle();
    assert.equal(view.chip(), null);
    await view.send("Use three attempts");
    assert.equal(fake.sent.find((call) => call.path === "/api/agent/assign")?.body.team, undefined);
  } finally {
    await view.done();
    fake.restore();
  }
});

test("in a space shared with you the composer has no Team chip", async () => {
  const shared = { owner: { id: "owner-1", name: "Mira Chen", email: "mira@example.com", avatar: null }, role: "editor" };
  const fake = server({ ...ANSWERS({ on: true, roleIds: ["lead", "b"] }), "/api/shell": { hostCode: true, modules: "code,skills,workspace", user: { name: "Dev Patel" }, space: { id: "s1", name: "Mira's space", shared } } });
  const view = await mount();
  try {
    const open = [...view.host.querySelectorAll<HTMLElement>("button, a")].find((node) => node.textContent?.includes("Fix the totals"));
    if (open) await act(async () => open.click());
    await view.settle();
    assert.equal(view.chip(), null);
    assert.equal(fake.sent.some((call) => call.path === "/api/agent/assign" && "team" in call.body), false);
  } finally {
    await view.done();
    fake.restore();
  }
});

test("a new team thread starts on its lead role's agent, model and thinking, shown in the picker; turning the team off goes back; the person's own pick and other threads keep theirs", async () => {
  const answers = ANSWERS({ on: true, roleIds: ["lead", "b"] }) as Record<string, unknown>;
  answers["/api/roles"] = { roles: [role("lead", "Orchestrator", { leads: true, agent: "codex", model: "gpt-6.1-terra", effort: "high" }), role("b", "Builder"), role("r", "Reviewer")] };
  answers[`/api/agent/threads/${OLD.id}`] = { thread: { id: OLD.id, title: OLD.title, place: PLACE, team: { on: false, roleIds: [] } }, turns: [turn("j-old")] };
  answers["/api/subscriptions"] = {
    computers: [{
      id: "c1", name: "This Mac", local: true, online: true,
      agents: [
        { id: "claude-code", via: "cli", version: "1", signedIn: true, models: [{ id: "sonnet", label: "Sonnet", isDefault: true }], checkedAt: at },
        { id: "codex", via: "cli", version: "1", signedIn: true, models: [{ id: "gpt-6.1-terra", label: "GPT-6.1 Terra", isDefault: true, efforts: ["low", "medium", "high"] }], checkedAt: at },
      ],
    }],
  };
  const fake = server(answers);
  const view = await mount();
  const agent = () => [...view.host.querySelectorAll<HTMLButtonElement>('[data-picker="agent"]')].find((node) => !node.closest(".hidden"))!;
  const teamSwitch = async () => {
    await act(async () => view.chip()!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="team-choices"] [role="switch"][aria-label="Work as a team"]')!.click());
    await close();
    await view.settle();
  };
  try {
    window.localStorage.setItem("ensemble.code.agent", JSON.stringify({ provider: "claude-code", model: "sonnet", effort: "default" }));
    const group = view.host.querySelector<HTMLElement>('section[data-kind="project"][aria-label="Billing"]')!;
    await act(async () => group.querySelector<HTMLButtonElement>('button[aria-label="New thread in Billing"]')!.click());
    await view.settle();
    assert.match(agent().textContent ?? "", /GPT-6\.1 Terra/, "the lead role's agent, in the picker");
    await teamSwitch();
    assert.match(agent().textContent ?? "", /Sonnet/, "the team off: the person's own pick again");
    await teamSwitch();
    assert.match(agent().textContent ?? "", /GPT-6\.1 Terra/, "on again: the lead's");
    // The thread reads its first turn back: it ran on the lead's agent, with the team on.
    answers[`/api/agent/threads/${MADE.id}`] = { thread: { id: MADE.id, title: MADE.title, place: PLACE, team: { on: true, roleIds: ["lead", "b"] } }, turns: [turn("j-made", { title: MADE.title, instructions: "Plan the invoices", provider: "codex", model: "gpt-6.1-terra", reasoningEffort: "high" })] };
    await view.send("Plan the invoices");
    const assigned = () => fake.sent.filter((call) => call.path === "/api/agent/assign").map((call) => [call.body.engine, call.body.model, call.body.reasoningEffort ?? null]);
    assert.deepEqual(assigned(), [["codex", "gpt-6.1-terra", "high"]]);
    assert.deepEqual(JSON.parse(window.localStorage.getItem("ensemble.code.agent") ?? "null"), { provider: "claude-code", model: "sonnet", effort: "default" }, "the person's own pick stays as they left it");
    assert.match(agent().textContent ?? "", /GPT-6\.1 Terra/, "the thread's own, read from its turn");
    await view.send("Start with the totals");
    assert.deepEqual(assigned()[1], ["codex", "gpt-6.1-terra", "high"], "the thread's next message stays on it");

    // An existing thread with no team, its last turn on Claude Code, keeps its agent.
    const open = [...view.host.querySelectorAll<HTMLElement>("button, a")].find((node) => node.textContent?.includes("Fix the totals"))!;
    await act(async () => open.click());
    await view.settle();
    assert.match(agent().textContent ?? "", /Sonnet/);
    await view.send("Round the totals");
    assert.deepEqual(assigned()[2], ["claude-code", "sonnet", null], "no handoff to an agent the person never picked");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("cloud is the final execution toggle and preserves provider names, models and tuning", async () => {
  const answers = ANSWERS({ on: true, roleIds: ["lead", "b"] }) as Record<string, unknown>;
  answers["/api/roles"] = { roles: [role("lead", "Orchestrator", { leads: true, agent: "codex", model: "gpt-6.1-terra", effort: "high" }), role("b", "Builder")] };
  answers["/api/subscriptions"] = LEAD_COMPUTER();
  const fake = server(answers);
  const view = await mount();
  const composer = () => [...view.host.querySelectorAll<HTMLElement>('[data-testid="agent-composer"]')].find((node) => !node.closest(".hidden"))!;
  try {
    const group = view.host.querySelector<HTMLElement>('section[data-kind="project"][aria-label="Billing"]')!;
    await act(async () => group.querySelector<HTMLButtonElement>('button[aria-label="New thread in Billing"]')!.click());
    await view.settle();
    const cloud = composer().querySelector<HTMLButtonElement>('[data-testid="agent-cloud"]')!;
    const originalTeam = view.chip()!.getAttribute("aria-label");
    const pickerChoices = async () => {
      await act(async () => composer().querySelector<HTMLButtonElement>('[data-picker="agent"]')!.click());
      await view.settle();
      const picker = document.querySelector<HTMLElement>("[data-agent-picker]")!;
      const shown = {
        providers: [...picker.querySelectorAll('[role="radio"]')].map((node) => node.textContent?.trim()),
        models: [...picker.querySelectorAll('[role="option"]')].map((node) => node.textContent?.trim()),
      };
      await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
      return shown;
    };
    const before = await pickerChoices();
    assert.deepEqual(before.providers, ["Claude Code", "Codex"]);
    const tuningBefore = composer().querySelector('[data-picker="tuning"]')!.textContent;

    assert.equal(cloud.getAttribute("aria-label"), "Run in Codex cloud");
    assert.equal(cloud.textContent?.trim(), "", "the icon's name is accessible without a visible label");
    assert.equal(cloud.getAttribute("aria-pressed"), "false");
    assert.match(cloud.title, /keeps going when your computer is off/);
    assert.ok(composer().querySelector('[data-testid="tools-picker"]'));
    await act(async () => cloud.click());
    await view.settle();
    assert.equal(cloud.getAttribute("aria-pressed"), "true");
    assert.equal(cloud.textContent?.trim(), "Codex cloud");
    assert.deepEqual(await pickerChoices(), before, "cloud never relabels or changes the provider/model menu");
    assert.equal(composer().querySelector('[data-picker="tuning"]')!.textContent, tuningBefore);
    const modelControl = composer().querySelector('[data-picker="agent"]')!;
    const tuningControl = composer().querySelector('[data-picker="tuning"]')!;
    assert.ok(modelControl.compareDocumentPosition(tuningControl) & Node.DOCUMENT_POSITION_FOLLOWING);
    assert.ok(tuningControl.compareDocumentPosition(cloud) & Node.DOCUMENT_POSITION_FOLLOWING, "cloud follows model and thinking/context selection");
    assert.match(cloud.title, /Press to run on your computer/);
    assert.equal(view.chip(), null);
    assert.equal(composer().querySelector('[data-testid="tools-picker"]'), null);
    await act(async () => cloud.click());
    await view.settle();
    assert.equal(view.chip()!.getAttribute("aria-label"), originalTeam);
    assert.ok(composer().querySelector('[data-testid="tools-picker"]'));
    assert.match(composer().querySelector('[data-picker="agent"]')?.textContent ?? "", /GPT-6\.1 Terra/);
    assert.match(composer().querySelector('[data-picker="tuning"]')?.textContent ?? "", /High/);
    await view.send("Keep the lead's model and thinking");
    const input = fake.sent.find((call) => call.path === "/api/agent/assign")!.body;
    assert.deepEqual([input.engine, input.model, input.reasoningEffort, input.team], ["codex", "gpt-6.1-terra", "high", { on: true, roleIds: ["lead", "b"] }]);
  } finally {
    await view.done();
    fake.restore();
  }
});

test("stored turn errors stay readable when a thread is opened again, while actionable plain errors keep their detail", async () => {
  const cases = [
    { status: "failed", error: "<!DOCTYPE html><html><title>502 Bad Gateway</title><body>private proxy details</body></html>", expected: "Ensemble couldn’t complete the request. Try again." },
    { status: "interrupted", error: "Error: private connection details\n    at connect (/private/server/connection.ts:23:8)", expected: "Ensemble couldn’t complete the request. Try again." },
    { status: "blocked", error: "Sign in to Claude Code on This Mac, then try again.", expected: "Sign in to Claude Code on This Mac, then try again." },
  ] as const;
  for (const { status, error, expected } of cases) {
    const answers = ANSWERS(null) as Record<string, unknown>;
    answers[`/api/agent/threads/${OLD.id}`] = { thread: { ...OLD, team: null }, turns: [turn("failed-turn", { status, error, summary: null })] };
    const fake = server(answers);
    try {
      for (let reopen = 0; reopen < 2; reopen += 1) {
        const view = await mount();
        try {
          const entry = [...view.host.querySelectorAll<HTMLButtonElement>('[data-testid="agent-session"]')].find((node) => node.textContent?.includes(OLD.title))!;
          await act(async () => entry.click());
          await view.settle();
          const alert = view.host.querySelector('[data-testid="agent-turn"] [role="alert"]');
          assert.equal(alert?.textContent?.trim(), expected);
          assert.doesNotMatch(alert?.textContent ?? "", /DOCTYPE|<html|private|connection\.ts/);
        } finally {
          await view.done();
        }
      }
    } finally {
      fake.restore();
    }
  }
});

test("a new team thread whose lead role's agent is not signed in here says so and does not send, until another agent is picked", async () => {
  const answers = ANSWERS({ on: true, roleIds: ["lead", "b"] }) as Record<string, unknown>;
  answers["/api/roles"] = { roles: [role("lead", "Orchestrator", { leads: true, agent: "codex", model: "gpt-6.1-terra" }), role("b", "Builder"), role("r", "Reviewer")] };
  answers["/api/subscriptions"] = {
    computers: [{
      id: "c1", name: "This Mac", local: true, online: true,
      agents: [
        { id: "claude-code", via: "cli", version: "1", signedIn: true, models: [{ id: "sonnet", label: "Sonnet", isDefault: true }], checkedAt: at },
        { id: "codex", via: "cli", version: "1", signedIn: false, models: [{ id: "gpt-6.1-terra", label: "GPT-6.1 Terra", isDefault: true }], checkedAt: at },
      ],
    }],
  };
  const fake = server(answers);
  const view = await mount();
  try {
    const group = view.host.querySelector<HTMLElement>('section[data-kind="project"][aria-label="Billing"]')!;
    await act(async () => group.querySelector<HTMLButtonElement>('button[aria-label="New thread in Billing"]')!.click());
    await view.settle();
    const note = [...view.host.querySelectorAll<HTMLElement>(".agent-below-note")].find((node) => !node.closest(".hidden"));
    assert.match(note?.textContent ?? "", /^Orchestrator leads on Codex, which is not signed in on this (computer|server)\. Pick another agent here\./);
    await view.send("Plan the invoices");
    assert.equal(fake.sent.filter((call) => call.path === "/api/agent/assign").length, 0, "nothing goes on another agent unasked");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("a pick in the agent picker wins over the lead role's agent for the new thread", async () => {
  const answers = ANSWERS({ on: true, roleIds: ["lead", "b"] }) as Record<string, unknown>;
  answers["/api/roles"] = { roles: [role("lead", "Orchestrator", { leads: true, agent: "codex", model: "gpt-6.1-terra" }), role("b", "Builder"), role("r", "Reviewer")] };
  answers["/api/subscriptions"] = {
    computers: [{
      id: "c1", name: "This Mac", local: true, online: true,
      agents: [
        { id: "claude-code", via: "cli", version: "1", signedIn: true, models: [{ id: "sonnet", label: "Sonnet", isDefault: true }], checkedAt: at },
        { id: "codex", via: "cli", version: "1", signedIn: true, models: [{ id: "gpt-6.1-terra", label: "GPT-6.1 Terra", isDefault: true }], checkedAt: at },
      ],
    }],
  };
  const fake = server(answers);
  const view = await mount();
  const agent = () => [...view.host.querySelectorAll<HTMLButtonElement>('[data-picker="agent"]')].find((node) => !node.closest(".hidden"))!;
  try {
    const group = view.host.querySelector<HTMLElement>('section[data-kind="project"][aria-label="Billing"]')!;
    await act(async () => group.querySelector<HTMLButtonElement>('button[aria-label="New thread in Billing"]')!.click());
    await view.settle();
    assert.match(agent().textContent ?? "", /GPT-6\.1 Terra/);
    await act(async () => agent().click());
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((node) => node.textContent?.includes("Claude Code"))!.click());
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((node) => node.textContent?.includes("Sonnet"))!.click());
    await view.settle();
    assert.match(agent().textContent ?? "", /Sonnet/, "the person's pick, with the team still on");
    assert.equal(view.chip()?.getAttribute("aria-label"), "Team, 1 role");
    await view.send("Plan the invoices");
    const turn = fake.sent.find((call) => call.path === "/api/agent/assign")!.body;
    assert.deepEqual([turn.engine, turn.model], ["claude-code", "sonnet"]);
  } finally {
    await view.done();
    fake.restore();
  }
});

test("a pick made before the roles and the project's team have loaded is kept when they load", async () => {
  const answers = ANSWERS({ on: true, roleIds: ["lead", "b"] }) as Record<string, unknown>;
  answers["/api/roles"] = { roles: [role("lead", "Orchestrator", { leads: true, agent: "codex", model: "gpt-6.1-terra", effort: "high" }), role("b", "Builder"), role("r", "Reviewer")] };
  answers["/api/subscriptions"] = LEAD_COMPUTER();
  const fake = server(answers);
  // The roles and the projects wait until released.
  let release = () => undefined as void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (/\/api\/(roles|agent\/projects)(\?|$)/.test(url.replace(/^https?:\/\/[^/]+/, ""))) await held;
    return inner(input, init);
  }) as typeof fetch;
  const view = await mount();
  const agent = () => [...view.host.querySelectorAll<HTMLButtonElement>('[data-picker="agent"]')].find((node) => !node.closest(".hidden"))!;
  try {
    window.localStorage.setItem("ensemble.code.agent", JSON.stringify({ provider: "codex", model: "gpt-6.1-terra", effort: "default" }));
    // Billing shows from its thread before the projects load.
    const group = view.host.querySelector<HTMLElement>('section[data-kind="project"][aria-label="Billing"]')!;
    await act(async () => group.querySelector<HTMLButtonElement>('button[aria-label="New thread in Billing"]')!.click());
    await view.settle();
    assert.equal(view.chip(), null, "no roles yet");
    await act(async () => agent().click());
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((node) => node.textContent?.includes("Claude Code"))!.click());
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((node) => node.textContent?.includes("Sonnet"))!.click());
    await view.settle();
    assert.match(agent().textContent ?? "", /Sonnet/);
    release();
    await view.settle();
    assert.equal(view.chip()?.getAttribute("aria-label"), "Team, 1 role", "the project's team, with its lead on Codex");
    assert.match(agent().textContent ?? "", /Sonnet/, "still the person's pick once the lead role's agent is known");
    await view.send("Plan the invoices");
    const turn = fake.sent.find((call) => call.path === "/api/agent/assign")!.body;
    assert.deepEqual([turn.engine, turn.model], ["claude-code", "sonnet"]);
  } finally {
    release();
    globalThis.fetch = inner;
    await view.done();
    fake.restore();
  }
});

test("a new team thread whose lead role names a model or thinking that computer does not take says so and does not send", async () => {
  for (const [lead, said] of [
    [{ agent: "codex", model: "gpt-7-sol", effort: null }, /^Orchestrator runs on Codex with gpt-7-sol, which Codex on this (computer|server) does not offer\. Pick another agent here\./],
    [{ agent: "codex", model: "gpt-6.1-terra", effort: "xhigh" }, /^Orchestrator runs gpt-6\.1-terra at xhigh effort, which Codex on this (computer|server) does not take for it \(it takes low, medium, high\)\. Pick another agent here\./],
  ] as const) {
    const answers = ANSWERS({ on: true, roleIds: ["lead", "b"] }) as Record<string, unknown>;
    answers["/api/roles"] = { roles: [role("lead", "Orchestrator", { leads: true, ...lead }), role("b", "Builder"), role("r", "Reviewer")] };
    answers["/api/subscriptions"] = LEAD_COMPUTER();
    const fake = server(answers);
    const view = await mount();
    try {
      const group = view.host.querySelector<HTMLElement>('section[data-kind="project"][aria-label="Billing"]')!;
      await act(async () => group.querySelector<HTMLButtonElement>('button[aria-label="New thread in Billing"]')!.click());
      await view.settle();
      const note = [...view.host.querySelectorAll<HTMLElement>(".agent-below-note")].find((node) => !node.closest(".hidden"));
      assert.match(note?.textContent ?? "", said);
      await view.send("Plan the invoices");
      assert.equal(fake.sent.filter((call) => call.path === "/api/agent/assign").length, 0, "nothing goes with the model or thinking left out");
    } finally {
      await view.done();
      fake.restore();
    }
  }
});
