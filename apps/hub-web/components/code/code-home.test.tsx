import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CodeHome } from "./code-home.js";

// next/link schedules its prefetch with self.requestIdleCallback.
Object.defineProperty(globalThis, "self", { configurable: true, value: window });
(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });

const RUN = "/home/me/ensemble-workspace/runs/082db2b5-7f47-467a-ae2a-d3c265595b70";

function server(answers: Record<string, unknown>) {
  const asked: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    asked.push(url);
    const path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0]!;
    const route = path.endsWith("/code") && init?.body ? `${path}:${JSON.parse(String(init.body)).path}` : path;
    const answer = answers[route] ?? (path === "/api/settings" ? { settings: { ideTheme: { activeId: "builtin:ensemble-default", favourites: [] } } } : {});
    return new Response(JSON.stringify(answer), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { asked, restore: () => void (globalThis.fetch = real) };
}

async function mount(shell?: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // The Hub's frame has loaded the shell before a page opens.
  if (shell) client.setQueryData(["shell"], shell);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <CodeHome jobId={null} file={null} onCloseRun={() => undefined} />
      </QueryClientProvider>,
    );
  });
  for (let i = 0; i < 12; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  return {
    host,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
      window.localStorage.clear();
    },
  };
}

test("Code's home is agent first: a new chat in the middle, only folders with threads on the left (never a run's folder id), the changes to review on the right, no status bar", async () => {
  const fake = server({
    "/api/shell": { hostCode: true },
    "/api/version": { version: "0.4.23" },
    "/api/code/reviews": { reviews: [{ id: "r1", title: "Tidy the widgets", taskId: "t1", repoPath: RUN, branch: "ensemble/tidy", delivery: "local", model: "claude-sonnet", createdAt: "2026-10-28T07:00:00Z", completedAt: null, expiresAt: "2026-11-10T00:00:00Z", decisions: 0, files: 3, added: 12, removed: 4, reachable: true }], ttlDays: 14 },
    "/api/code/repos": { repos: ["/home/me/codes/widgets", RUN], roots: ["/home/me/ensemble-workspace"] },
    "/api/workspace": { root: "/home/me/ensemble-workspace", running: [], waiting: [], queued: [], stopped: [], completed: [{ id: "j1", kind: "code", status: "succeeded", title: "Fix the login form", runId: "run1", folder: "", folderLabel: "widgets", repoUrl: null, createdAt: "2026-10-28T06:00:00Z", startedAt: null, finishedAt: "2026-10-28T06:30:00Z", files: [] }] },
  });
  const view = await mount();
  try {
    assert.ok(view.host.querySelector('[data-testid="agent-view"].is-empty [data-testid="agent-empty"]'), "a new thread, as a new chat");
    assert.match(view.host.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? "", /New thread/);
    const sessions = view.host.querySelector('[data-testid="agent-sessions"]')!;
    assert.doesNotMatch(sessions.textContent ?? "", /widgets/, "a repository with no thread is not listed");
    assert.match(sessions.textContent ?? "", /Projects/);
    assert.ok(sessions.querySelector('[data-testid="code-worktrees"]'), "run checkouts fold under Agent worktrees");
    assert.doesNotMatch(view.host.textContent ?? "", /082db2b5/, "no folder id anywhere");

    const reviews = [...view.host.querySelectorAll<HTMLButtonElement>('[data-testid="code-panel"] [role="tab"]')].find((button) => button.getAttribute("aria-label")?.startsWith("Changes to review"))!;
    assert.equal(reviews.getAttribute("aria-label"), "Changes to review (1)");
    await act(async () => reviews.click());
    const review = view.host.querySelector('[data-testid="code-panel"] a[href="/code/review?review=r1"]');
    assert.match(review?.textContent ?? "", /Tidy the widgets/);
    // The window's controls: one panel button with full screen beside it at the end of the tab row, the theme and the shortcuts at the foot of the sessions.
    const tabs = view.host.querySelector('[data-testid="code-home-tabs"]')!;
    assert.equal(tabs.querySelectorAll('[data-testid="code-panel-toggle"]').length, 1);
    assert.equal(tabs.lastElementChild?.getAttribute("data-testid"), "code-panel-toggle");
    assert.equal(tabs.lastElementChild?.previousElementSibling?.getAttribute("data-testid"), "code-fullscreen");
    assert.equal(view.host.querySelectorAll('[aria-label="Hide the panel"], [aria-label="Show the panel"]').length, 1, "one button for the right panel");
    const foot = view.host.querySelector('[data-testid="code-sessions"] .code-sessions-foot')!;
    assert.deepEqual([...foot.querySelectorAll(".code-foot-tools button")].map((button) => button.getAttribute("aria-label")), ["Color theme", "Fonts", "Keyboard shortcuts"]);
    // A popover opened in the window is drawn outside it, yet takes its colours (no Hub theme leaking in).
    await act(async () => foot.querySelector<HTMLButtonElement>('[data-testid="code-fonts-button"]')!.click());
    assert.ok(document.querySelector('[data-popover][data-code-layer] [data-testid="code-fonts"]'), "the fonts popover is a Code layer");
    assert.match(document.getElementById("code-layer-theme")?.textContent ?? "", /^\[data-code-layer\]\{color-scheme:/);
  } finally {
    await view.done();
    fake.restore();
  }
});

test("Ctrl+Shift+= scales the threads, as in a repository's window", async () => {
  const fake = server({ "/api/shell": { hostCode: true }, "/api/code/reviews": { reviews: [], ttlDays: 14 }, "/api/code/repos": { repos: [], roots: [] } });
  const view = await mount();
  try {
    const scaled = () => view.host.querySelector<HTMLElement>('[data-testid="agent-view"]')?.closest<HTMLElement>('[style*="--code-zoom"]')?.style.getPropertyValue("--code-zoom");
    assert.equal(scaled(), "1");
    for (let i = 0; i < 2; i += 1) {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", code: "Equal", ctrlKey: true, shiftKey: true, bubbles: true }));
      });
    }
    assert.equal(scaled(), "1.15");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("the selected computer appears once on the left, switches its reviews, and can be found with the sessions collapsed", async () => {
  const devices = [
    { id: "studio", name: "Studio Mac", online: true, capabilities: { code: true } },
    { id: "lab", name: "Lab workstation", online: true, capabilities: { code: true } },
  ];
  const thread = { id: "t-studio", title: "Plan the sampler", createdAt: "2026-10-28T07:00:00Z", updatedAt: "2026-10-28T07:00:00Z", turns: 0, last: null, place: { deviceId: "studio", deviceName: "Studio Mac", folder: null, workdir: null } };
  const review = { id: "r1", title: "Check the sampler", repoPath: "/work/sampler", branch: "audio", createdAt: "2026-10-28T07:00:00Z", completedAt: null, added: 2, removed: 1 };
  const fake = server({
    "/api/shell": { hostCode: false },
    "/api/devices": { devices },
    "/api/agent/threads": { threads: [thread] },
    "/api/agent/threads/t-studio": { thread, turns: [] },
    "/api/devices/studio/code:/api/code/reviews": { reviews: [review] },
    "/api/devices/lab/code:/api/code/reviews": { reviews: [] },
  });
  const view = await mount({ hostCode: false });
  try {
    const sessions = view.host.querySelector('[aria-label="Sessions"]')!;
    const panel = view.host.querySelector('[aria-label="Side panel"]')!;
    const switcher = sessions.querySelector<HTMLButtonElement>('[data-testid="machine-switch"]')!;
    assert.equal(switcher.textContent?.trim(), "Studio Mac");
    assert.doesNotMatch(sessions.textContent ?? "", /Agents/);
    assert.doesNotMatch(panel.textContent ?? "", /Studio Mac/);
    await act(async () => panel.querySelector<HTMLButtonElement>('[aria-label^="Changes to review"]')!.click());
    const link = panel.querySelector('a[href="/code/review?device=studio&review=r1"]')!;
    assert.match(link.textContent ?? "", /sampler · audio/);
    assert.doesNotMatch(panel.textContent ?? "", /Studio Mac/);
    await act(async () => sessions.querySelector<HTMLButtonElement>('[data-testid="agent-session"]')!.click());
    const threadPlace = view.host.querySelector(':not(.hidden) > [data-testid="agent-view"] [data-testid="agent-placebar"]')!;
    assert.doesNotMatch(threadPlace.textContent ?? "", /Studio Mac/);
    await act(async () => switcher.click());
    const options = document.querySelectorAll<HTMLButtonElement>('[aria-label="Computers"] [role="option"]');
    assert.equal(options[0]?.getAttribute("aria-selected"), "true");
    assert.match(options[1]?.textContent ?? "", /Lab workstation/);
    await act(async () => options[1]!.click());
    assert.match(switcher.textContent ?? "", /Lab workstation/);
    assert.ok(view.host.querySelector('[data-thread-tab="t-studio"][aria-selected="true"]'), "switching computers keeps the open thread");
    assert.match(threadPlace.textContent ?? "", /Thread on Studio Mac/);
    assert.equal(panel.querySelector('a[href*="review=r1"]'), null);
    assert.ok(view.host.querySelector('[data-testid="agent-folder"]'), "the working folder control is separate");

    await act(async () => sessions.querySelector<HTMLButtonElement>('[aria-label="Hide the sessions"]')!.click());
    const reopen = view.host.querySelector<HTMLButtonElement>('[aria-label="Show the sessions · Lab workstation"]')!;
    assert.equal(reopen.textContent?.trim(), "Lab workstation");
    await act(async () => reopen.click());
    assert.equal(view.host.querySelector('[aria-label="Sessions"] [data-testid="machine-switch"]')?.textContent?.trim(), "Lab workstation");
    const reopened = view.host.querySelector<HTMLButtonElement>('[data-testid="machine-switch"]')!;
    await act(async () => reopened.click());
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Computers"] [role="option"]')!.click());
    assert.ok(view.host.querySelector('[data-thread-tab="t-studio"][aria-selected="true"]'));
    assert.doesNotMatch(threadPlace.textContent ?? "", /Studio Mac/);
  } finally {
    await view.done();
    fake.restore();
  }
});

test("on Ensemble on the web with no paired computer the sessions say so in one line and offer to pair one, asking nothing of this server's folders", async () => {
  const fake = server({ "/api/shell": { hostCode: false }, "/api/devices": { serverRunner: false, devices: [] } });
  const view = await mount({ hostCode: false });
  try {
    const sessions = view.host.querySelector('[data-testid="agent-sessions"]')!;
    assert.match(sessions.textContent ?? "", /No paired computer yet/);
    assert.equal(sessions.querySelector('a[href="/settings#devices"]')?.textContent?.trim(), "Pair a computer");
    assert.equal(fake.asked.some((url) => url.includes("/api/code/")), false);
  } finally {
    await view.done();
    fake.restore();
  }
});

test("a thread needs no repository: a new one starts with No folder, and the folders are there to pick", async () => {
  const thread = { id: "6d1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f", title: "Make a page that plans next week", createdAt: "2026-10-28T07:00:00Z", updatedAt: "2026-10-28T07:00:00Z", turns: 0, last: null, place: { deviceId: null, deviceName: null, folder: null, workdir: null } };
  const fake = server({
    "/api/shell": { hostCode: true },
    "/api/code/reviews": { reviews: [], ttlDays: 14 },
    "/api/code/repos": { repos: ["/home/me/codes/widgets"], roots: ["/home/me/ensemble-workspace"] },
    "/api/workspace": { root: "/home/me/ensemble-workspace", running: [], waiting: [], queued: [], stopped: [], completed: [] },
    "/api/agent/threads": { threads: [], thread },
    [`/api/agent/threads/${thread.id}`]: { thread: { id: thread.id, title: thread.title, place: thread.place }, turns: [] },
    "/api/agent/assign": { jobId: "j9" },
    "/api/subscriptions": { computers: [{ id: "c1", name: "This Mac", local: true, online: true, agents: [{ id: "claude-code", via: "cli", version: "1", signedIn: true, models: [{ id: "sonnet", label: "Sonnet", isDefault: true }], checkedAt: "2026-10-28T07:00:00Z" }] }] },
  });
  const sent: Array<{ url: string; body: Record<string, unknown> }> = [];
  const answer = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (init?.method === "POST") sent.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return answer(input, init);
  }) as typeof fetch;
  const view = await mount();
  const wait = async () => {
    for (let i = 0; i < 8; i += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))));
  };
  try {
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-testid="code-new-thread"]')!.click());
    await wait();
    const agent = view.host.querySelector('[data-testid="agent-view"]')!;
    assert.ok(agent, "the agent, without opening a repository");
    assert.match(agent.querySelector('[data-testid="agent-placebar"]')?.textContent ?? "", /No folder/);
    assert.ok(agent.querySelector('[data-testid="agent-empty"] h2')?.textContent, "a greeting over the box");
    // Where it works in a strip tucked over the box, as Codex's, with the project to pick; what to try over that.
    const composer = agent.querySelector('[data-testid="agent-composer"] .agent-composer')!;
    const strip = composer.previousElementSibling!;
    assert.equal(strip.getAttribute("data-testid"), "agent-placebar");
    assert.match(strip.querySelector('[data-testid="agent-project"]')?.textContent ?? "", /No project/);
    assert.equal(strip.previousElementSibling?.getAttribute("data-testid"), "agent-suggestions");
    assert.doesNotMatch(agent.querySelector('[data-testid="agent-placebar"]')?.textContent ?? "", /This (Mac|server)/, "no computer chip: the sessions show the computer");
    assert.ok(view.host.querySelector('[data-testid="agent-sessions"]'), "its sessions on the left");

    const box = agent.querySelector<HTMLTextAreaElement>('[data-testid="agent-composer"] textarea')!;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      box.focus();
      setter.call(box, "Make a page that plans next week");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await wait();
    const made = sent.find((row) => row.url.endsWith("/api/agent/threads"));
    assert.equal(made?.body.folder, null, "a thread with no folder");
    const turn = sent.find((row) => row.url.endsWith("/api/agent/assign"))!.body;
    assert.equal(turn.folder, undefined, "the agent works in a new workspace folder");
    assert.deepEqual({ taskId: turn.taskId, chat: turn.chat, surface: turn.surface, engine: turn.engine }, { taskId: thread.id, chat: true, surface: "code", engine: "claude-code" });
  } finally {
    globalThis.fetch = answer;
    await view.done();
    fake.restore();
  }
});

test("an Ensemble project in the sessions holds its threads apart from their folder, and a new thread there is made in it", async () => {
  const at = "2026-10-28T07:00:00Z";
  const row = (id: string, title: string, project: { id: string; name: string } | null) => ({ id, title, createdAt: at, updatedAt: at, turns: 1, last: null, place: { deviceId: null, deviceName: null, folder: null, workdir: null }, project });
  const billing = { id: "8f1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f", name: "Billing" };
  const made = { ...row("9a1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f", "Plan the invoices", billing), turns: 0 };
  const fake = server({
    "/api/shell": { hostCode: true, user: { name: "Mira Chen" } },
    "/api/code/reviews": { reviews: [], ttlDays: 14 },
    "/api/code/repos": { repos: [], roots: [] },
    "/api/agent/threads": { threads: [row("t-in", "Fix the totals", billing), row("t-out", "Tidy the readme", null)], thread: made },
    "/api/agent/projects": { projects: [{ ...billing, folder: null, deviceId: null, threads: 1, at }] },
    [`/api/agent/threads/${made.id}`]: { thread: { id: made.id, title: made.title, place: made.place }, turns: [] },
    "/api/agent/assign": { jobId: "j9" },
    "/api/subscriptions": { computers: [{ id: "c1", name: "This Mac", local: true, online: true, agents: [{ id: "claude-code", via: "cli", version: "1", signedIn: true, models: [{ id: "sonnet", label: "Sonnet", isDefault: true }], checkedAt: at }] }] },
  });
  const sent: Array<{ url: string; body: Record<string, unknown> }> = [];
  const answer = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (init?.method === "POST") sent.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return answer(input, init);
  }) as typeof fetch;
  const view = await mount();
  const wait = async () => {
    for (let i = 0; i < 8; i += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))));
  };
  try {
    const group = view.host.querySelector<HTMLElement>('section[data-kind="project"][aria-label="Billing"]')!;
    assert.ok(group, "the project, under Projects");
    assert.match(group.textContent ?? "", /Fix the totals/);
    assert.doesNotMatch(group.textContent ?? "", /Tidy the readme/, "a thread outside the project stays with its folder");
    assert.match(view.host.querySelector('section[data-kind="chats"]')?.textContent ?? "", /Tidy the readme/);

    await act(async () => group.querySelector<HTMLButtonElement>('button[aria-label="New thread in Billing"]')!.click());
    await wait();
    const agent = [...view.host.querySelectorAll('[data-testid="agent-view"]')].find((el) => !el.closest(".hidden"))!;
    assert.match(view.host.querySelector('[data-testid="agent-project"]')?.textContent ?? "", /Billing/, "the new thread shows its project");
    assert.match(agent.querySelector('[data-testid="agent-empty"] h2')?.textContent ?? "", /Mira[?.]$/, "the greeting has the first name");

    const box = view.host.querySelector<HTMLTextAreaElement>('[data-testid="agent-composer"] textarea')!;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      box.focus();
      setter.call(box, "Plan the invoices");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await wait();
    assert.equal(sent.find((call) => call.url.endsWith("/api/agent/threads"))?.body.projectId, billing.id, "the thread is made in the project");
  } finally {
    globalThis.fetch = answer;
    await view.done();
    fake.restore();
  }
});
