import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { RoleRecord } from "@/lib/roles";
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

type Sent = { method: string; path: string; body: Record<string, unknown> };

function server(answers: Record<string, unknown>) {
  const sent: Sent[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0]!;
    const method = init?.method ?? "GET";
    if (method !== "GET") sent.push({ method, path, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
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
  [`/api/agent/threads/${OLD.id}`]: { thread: { id: OLD.id, title: OLD.title, place: PLACE, team: { on: true, roleIds: ["lead", "r"] } }, turns: [] },
  [`PATCH /api/agent/projects/${BILLING.id}`]: { project: { ...BILLING, folder: null, deviceId: null, team: null, threads: 1, at } },
  "/api/agent/assign": { jobId: "j9" },
  "/api/subscriptions": { computers: [{ id: "c1", name: "This Mac", local: true, online: true, agents: [{ id: "claude-code", via: "cli", version: "1", signedIn: true, models: [{ id: "sonnet", label: "Sonnet", isDefault: true }], checkedAt: at }] }] },
});

async function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><CodeHome jobId={null} file={null} onCloseRun={() => undefined} /></QueryClientProvider>));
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

test("a new thread in a project starts with the project's team; a change there goes on the turn and becomes the project's default", async () => {
  const fake = server(ANSWERS({ on: true, roleIds: ["lead", "b"] }));
  const view = await mount();
  try {
    const group = view.host.querySelector<HTMLElement>('section[data-kind="project"][aria-label="Billing"]')!;
    await act(async () => group.querySelector<HTMLButtonElement>('button[aria-label="New thread in Billing"]')!.click());
    await view.settle();
    assert.equal(view.chip()?.getAttribute("aria-label"), "Team, 1 role", "the project's team");
    await act(async () => view.chip()!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="team-choices"] [role="switch"][aria-label="Reviewer"]')!.click());
    await view.settle();
    assert.equal(view.chip()?.getAttribute("aria-label"), "Team, 2 roles");
    assert.deepEqual(fake.sent.filter((call) => call.method === "PATCH").map((call) => [call.path, call.body.team]), [[`/api/agent/projects/${BILLING.id}`, { on: true, roleIds: ["lead", "b", "r"] }]], "the project's new threads start with it");
    await act(async () => document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    await view.send("Plan the invoices");
    const turn = fake.sent.find((call) => call.path === "/api/agent/assign")!.body;
    assert.deepEqual(turn.team, { on: true, roleIds: ["lead", "b", "r"] });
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
