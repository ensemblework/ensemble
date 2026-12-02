import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CodeIde } from "./ide.js";

// next/link schedules its prefetch with self.requestIdleCallback.
Object.defineProperty(globalThis, "self", { configurable: true, value: window });
(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "Window", { configurable: true, value: window.Window });
let phone = false;
Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({
  matches: phone,
  addEventListener() {},
  removeEventListener() {},
}) });

const REVIEW = "5f1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f";
const START = ["export const name = 'old';", "export const kept = true;", "// end", ""].join("\n");
const AGENT = ["export const name = 'new';", "export const kept = true;", "// end", ""].join("\n");

type Call = { method: string; url: string; body: Record<string, unknown> | null };

function server(options: { conflictOnce?: boolean; notes?: number } = {}) {
  const calls: Call[] = [];
  let conflict = options.conflictOnce ?? false;
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ method, url, body });
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
    const path = url.split("?")[0]!;
    if (path.endsWith("/api/code/source")) {
      return json({ kind: "review", review: { id: REVIEW, completedAt: null, outside: false, runBranch: true, canPush: false }, repo: "/work/app", branch: "ensemble/job-1", title: "Rename the export", taskId: null, model: "claude-sonnet", createdAt: "2026-10-14T07:00:00Z", files: [{ path: "src/name.ts", status: "M", added: 1, removed: 1, binary: false }], unreviewable: [], planted: [], decisions: [] });
    }
    if (path.endsWith("/api/code/progress")) return json({ files: [{ path: "src/name.ts", total: 1, pending: 1, yours: 0 }], total: 1, pending: 1, filesLeft: 1 });
    if (path.endsWith("/api/code/versions")) {
      return json({ path: "src/name.ts", kind: "review", start: START, agent: AGENT, original: START, current: AGENT, exists: { start: true, agent: true, current: true }, binary: false, tooLarge: false, eol: "lf", bom: false, hash: "h1" });
    }
    if (path.endsWith("/api/code/tree")) {
      const notes = Array.from({ length: options.notes ?? 0 }, (_, index) => ({ name: `note-${index}.md`, kind: "file", size: 10 }));
      return json({ path: "", entries: [{ name: "src", kind: "dir", size: null }, { name: "README.md", kind: "file", size: 10 }, ...notes], truncated: false });
    }
    if (path.endsWith("/api/code/files")) return json({ files: ["src/name.ts", "README.md", "docs/guide.md"] });
    if (path.endsWith("/api/code/scm")) return json({ repo: "/work/app", name: "app", branch: "ensemble/job-1", upstream: null, ahead: 2, behind: 0, staged: [], unstaged: [], untracked: [], log: [], remote: "", github: null });
    if (path.endsWith("/api/code/file") && method === "PUT") {
      if (conflict) {
        conflict = false;
        return json({ error: "The file changed on disk since you opened it.", conflict: true, hash: "h9" }, 409);
      }
      return json({ ok: true, hash: "h2" });
    }
    if (path.endsWith("/api/settings")) return json({ settings: { ideTheme: { activeId: "builtin:ensemble-default", favourites: [] } } });
    return json({});
  }) as typeof fetch;
  return { calls, restore: () => void (globalThis.fetch = real) };
}

async function settle(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  }
}

async function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  const host = document.createElement("div");
  host.style.height = "700px";
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <CodeIde source={{ review: REVIEW }} />
      </QueryClientProvider>,
    );
  });
  await settle(20);
  return {
    host,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
    },
  };
}

function press(key: string, init: KeyboardEventInit = {}, target: EventTarget = window) {
  return act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
  });
}

test("a run's review opens its first changed file in the editor, with the review bar and its progress, the sessions and the right panel", async () => {
  const fake = server();
  const view = await mount();
  try {
    assert.match(view.host.querySelector('[data-testid="ide-review-bar"]')?.textContent ?? "", /Rename the export/);
    assert.ok(view.host.querySelector('[data-tab-path][aria-selected="true"]')?.textContent?.includes("name.ts"));
    assert.ok(view.host.querySelector('[data-testid="review-editor"]'), "the editor");
    assert.ok(view.host.querySelector(".cm-chunkBar-agent"), "the agent's change, with its actions");
    assert.ok(view.host.querySelector('aside[aria-label="Sessions"] [data-testid="agent-sessions"]'), "the sessions on the left");
    const panel = view.host.querySelector('aside[aria-label="Side panel"]')!;
    assert.match(view.host.querySelector('aside[aria-label="Sessions"]')?.textContent ?? "", /This server/);
    assert.doesNotMatch(panel.textContent ?? "", /This server/);
    assert.match(panel.querySelector('[title="/work/app"]')?.textContent ?? "", /app.*ensemble\/job-1/);
    await act(async () => view.host.querySelector<HTMLButtonElement>('aside[aria-label="Side panel"] [aria-label^="Explorer"]')!.click());
    await settle(4);
    assert.ok(view.host.textContent?.includes("README.md"), "the folder, from the computer");
    assert.match(view.host.querySelector('[data-testid="ide-review-count"]')?.textContent ?? "", /0 \/ 1 decided/);
    assert.ok(fake.calls.some((call) => call.url.includes("/api/code/versions") && call.url.includes("path=src%2Fname.ts")));
  } finally {
    await view.done();
    fake.restore();
  }
});

test("Reject puts the old line back and saves it, naming the version it read; a file changed on disk asks Keep mine or Use the version on disk", async () => {
  const fake = server({ conflictOnce: true });
  const view = await mount();
  try {
    const reject = view.host.querySelector(".cm-chunkBar-agent .cm-chunkBar-reject") as HTMLElement;
    await act(async () => {
      reject.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    assert.match(view.host.querySelector('[data-testid="ide-save-state"]')?.textContent ?? "", /Unsaved/);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 800));
    });
    await settle();
    const first = fake.calls.find((call) => call.method === "PUT");
    assert.ok(first, "saved by itself after typing stops");
    assert.equal(first.body?.expectedHash, "h1", "the save names the version it read");
    assert.match(String(first.body?.content), /name = 'old'/);
    const bar = view.host.querySelector('[data-testid="ide-conflict"]');
    assert.ok(bar, "the conflict bar");
    const keep = [...bar.querySelectorAll("button")].find((button) => button.textContent?.includes("Keep mine")) as HTMLElement;
    await act(async () => keep.click());
    await settle();
    const second = fake.calls.filter((call) => call.method === "PUT")[1];
    assert.ok(second, "Keep mine saves again");
    assert.equal("expectedHash" in (second.body ?? {}), false, "and overwrites what is on disk");
    assert.match(view.host.querySelector('[data-testid="ide-save-state"]')?.textContent ?? "", /Saved/);
  } finally {
    await view.done();
    fake.restore();
  }
});

test("F4 shows the whole file, Ctrl+B hides the sessions and Ctrl+Alt+B the panel, ? lists the shortcuts, and full screen fills the window", async () => {
  const fake = server();
  const view = await mount();
  try {
    await press("F4");
    assert.equal(view.host.querySelector('[data-testid="review-editor"]')?.getAttribute("data-mode"), "file");
    assert.ok(view.host.querySelector('aside[aria-label="Sessions"]'));
    await press("b", { ctrlKey: true, code: "KeyB" });
    assert.equal(view.host.querySelector('aside[aria-label="Sessions"]'), null);
    assert.ok(view.host.querySelector('button[aria-label="Show the sessions · This server"]'), "a button at the tab row brings them back");
    assert.ok(view.host.querySelector('aside[aria-label="Side panel"]'));
    await press("b", { ctrlKey: true, altKey: true, code: "KeyB" });
    assert.equal(view.host.querySelector('aside[aria-label="Side panel"]'), null);
    await press("?");
    const sheet = document.querySelector('[role="dialog"][aria-label="Keyboard shortcuts"]');
    assert.ok(sheet);
    assert.match(sheet.textContent ?? "", /Alt\+Y/);
    assert.match(sheet.textContent ?? "", /bare letter/);
    await press("?");
    const fullButton = view.host.querySelector('button[aria-label="Full screen"]') as HTMLElement;
    await act(async () => fullButton.click());
    assert.ok(view.host.firstElementChild?.className.includes("fixed inset-0") || view.host.querySelector(".fixed.inset-0"), "full screen");
    await press("Escape");
    assert.ok(view.host.querySelector('button[aria-label="Full screen"]'), "Esc leaves full screen");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("at most ten files stay open: the eleventh closes the oldest saved one", async () => {
  // An earlier test hid the explorer (Ctrl+B), which the IDE remembers.
  window.localStorage.clear();
  const fake = server({ notes: 10 });
  const view = await mount();
  try {
    await act(async () => view.host.querySelector<HTMLButtonElement>('aside[aria-label="Side panel"] [aria-label^="Explorer"]')!.click());
    for (let index = 0; index < 10; index += 1) {
      let entry = view.host.querySelector<HTMLButtonElement>(`button[title="note-${index}.md"]`);
      for (let round = 0; !entry && round < 40; round += 1) {
        await settle(1);
        entry = view.host.querySelector<HTMLButtonElement>(`button[title="note-${index}.md"]`);
      }
      assert.ok(entry, `note-${index}.md in the explorer`);
      await act(async () => entry.click());
      await settle(2);
    }
    const tabs = [...view.host.querySelectorAll("[data-tab-path]")].map((tab) => tab.textContent ?? "");
    assert.equal(tabs.length, 10);
    assert.ok(!tabs.some((tab) => tab.includes("name.ts")), "the run's file, opened first and saved, was closed");
    assert.ok(tabs.at(-1)?.includes("note-9.md"));
  } finally {
    await view.done();
    fake.restore();
  }
});

test("on a phone the editor opens unobstructed, and choosing a file closes the panel without changing the desktop preference", async () => {
  window.localStorage.clear();
  phone = true;
  const fake = server();
  const view = await mount();
  try {
    assert.equal(view.host.querySelector('aside[aria-label="Side panel"]'), null);
    assert.equal(view.host.querySelector('aside[aria-label="Sessions"]'), null);
    const computer = view.host.querySelector<HTMLButtonElement>('[aria-label="Show the sessions · This server"]')!;
    assert.equal(computer.textContent?.trim(), "This server");
    await act(async () => computer.click());
    assert.match(view.host.querySelector('aside[aria-label="Sessions"]')?.textContent ?? "", /This server/);
    await act(async () => view.host.querySelector<HTMLButtonElement>('[aria-label="Hide the sessions"]')!.click());
    await act(async () => view.host.querySelector<HTMLButtonElement>('button[aria-label="Show the panel"]')!.click());
    await settle();
    assert.ok(view.host.querySelector('aside[aria-label="Side panel"]'));
    await act(async () => view.host.querySelector<HTMLButtonElement>('aside[aria-label="Side panel"] [aria-label^="Explorer"]')!.click());
    await settle();
    const file = [...view.host.querySelectorAll<HTMLButtonElement>("aside button")].find(button => button.textContent?.includes("name.ts"))!;
    await act(async () => file.click());
    assert.equal(view.host.querySelector('aside[aria-label="Side panel"]'), null);
    assert.notEqual(window.localStorage.getItem("ensemble.code.panel"), "false");
  } finally {
    await view.done();
    fake.restore();
    phone = false;
  }
});

test("a terminal opens as a tab beside the files: Ctrl+` opens one and goes back, the + menu opens another, and closing its tab closes it", async () => {
  window.localStorage.clear();
  const fake = server();
  const view = await mount();
  try {
    const shown = () => [...view.host.querySelectorAll<HTMLElement>('[data-testid="ide-terminal-tab"]')].filter((tab) => !tab.classList.contains("hidden")).length;
    await press("`", { ctrlKey: true });
    await settle(2);
    assert.equal(shown(), 1, "the terminal shows");
    assert.match(view.host.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? "", /^Terminal/);
    await press("`", { ctrlKey: true });
    assert.equal(shown(), 0, "back to the file");
    assert.ok(view.host.querySelector('[data-tab-path][aria-selected="true"]'), "the file's tab is selected again");

    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-testid="code-new-tab"]')!.click());
    const item = [...document.querySelectorAll<HTMLElement>('[role="menu"][aria-label="New tab"] button')].find((button) => button.textContent?.includes("New terminal"))!;
    await act(async () => item.click());
    await settle(2);
    assert.equal(view.host.querySelectorAll('[data-testid="ide-terminal-tab"]').length, 2);
    assert.match(view.host.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? "", /Terminal 2/);
    await act(async () => view.host.querySelector<HTMLButtonElement>('button[aria-label="Close Terminal 2"]')!.click());
    assert.equal(view.host.querySelectorAll('[data-testid="ide-terminal-tab"]').length, 1);
    assert.equal(shown(), 1, "the one before shows");
  } finally {
    await view.done();
    fake.restore();
    window.localStorage.clear();
  }
});

/** Types into the quick open box as a person would (React reads the native value setter). */
async function typeQuick(text: string) {
  const input = document.querySelector<HTMLInputElement>('[role="dialog"][aria-label="Quick open"] input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}

test("Ctrl+P finds a file by name and opens it; Ctrl+Shift+P runs a command; closing every file leaves the editor empty with its keys", async () => {
  window.localStorage.clear();
  const fake = server();
  const view = await mount();
  try {
    await press("p", { ctrlKey: true });
    const box = () => document.querySelector('[role="dialog"][aria-label="Quick open"]');
    assert.ok(box(), "quick open");
    assert.match(box()?.textContent ?? "", /name\.ts/, "the file opened last, before anything is typed");
    const input = await typeQuick("readme");
    await settle(4);
    assert.match(box()?.querySelector('[role="option"][aria-selected="true"]')?.textContent ?? "", /README\.md/);
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await settle(4);
    assert.equal(box(), null, "it closes");
    assert.ok(view.host.querySelector('[data-tab-path][aria-selected="true"]')?.textContent?.includes("README.md"), "the file opened");

    await press("p", { ctrlKey: true, shiftKey: true });
    assert.equal(document.querySelector<HTMLInputElement>('[role="dialog"][aria-label="Quick open"] input')?.value, ">");
    const commands = await typeQuick(">close all");
    assert.match(box()?.querySelector('[role="option"][aria-selected="true"]')?.textContent ?? "", /Close all files/);
    await act(async () => {
      commands.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await settle(6);
    assert.equal(view.host.querySelectorAll("[data-tab-path]").length, 0, "every file closed, and the first changed file does not open again");
    const watermark = view.host.querySelector('[data-testid="ide-watermark"]');
    assert.ok(watermark);
    assert.match(watermark.textContent ?? "", /Show all commands.*Ctrl\+Shift\+P/);
  } finally {
    await view.done();
    fake.restore();
  }
});

test("offline, an edit waits on the page, marked unsaved, and is saved when the connection is back", async () => {
  window.localStorage.clear();
  const fake = server();
  const view = await mount();
  const setOnline = (value: boolean) => Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => value });
  try {
    setOnline(false);
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
    assert.match(view.host.querySelector('[data-testid="ide-offline"]')?.textContent ?? "", /You are offline/);
    const reject = view.host.querySelector(".cm-chunkBar-agent .cm-chunkBar-reject") as HTMLElement;
    await act(async () => {
      reject.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 800));
    });
    assert.equal(fake.calls.filter((call) => call.method === "PUT").length, 0, "nothing is sent while offline");
    assert.match(view.host.querySelector('[data-testid="ide-save-state"]')?.textContent ?? "", /Unsaved, offline/);
    setOnline(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await settle();
    assert.equal(fake.calls.filter((call) => call.method === "PUT").length, 1, "saved once back online");
    assert.equal(view.host.querySelector('[data-testid="ide-offline"]'), null);
  } finally {
    setOnline(true);
    await view.done();
    fake.restore();
  }
});

test("a thread from the sessions opens beside the files in its folder; a message continues the thread's session there", async () => {
  const fake = server();
  const base = globalThis.fetch;
  const THREAD = "7b2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
  const assigned: Array<Record<string, unknown>> = [];
  const at = "2026-10-14T07:00:00Z";
  const turn = {
    id: "j1", taskId: THREAD, title: "Fix the export", priority: "p1", kind: "code", status: "succeeded", position: null, executionMode: "sandbox", delivery: "push",
    useCredentials: false, askBeforePublish: false, folder: "/work/app", repoUrl: null, branch: "", provider: "codex", model: "gpt-6-luna", progress: null,
    summary: "Done: the export keeps dates.", error: null, turns: 1, toolCalls: 3, tokensIn: 0, tokensOut: 0, maxToolCalls: 80, maxMinutes: 30, continueFromJobId: null,
    instructions: "Fix the export", runId: null, files: [{ path: "src/name.ts", added: 1, removed: 1 }], reviewId: REVIEW, createdAt: at, startedAt: at, finishedAt: "2026-10-14T07:02:05Z",
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = url.split("?")[0]!;
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });
    const place = { deviceId: null, deviceName: null, folder: "/work/app", workdir: "/work/app" };
    if (path.endsWith("/api/agent/threads")) {
      return json({
        threads: [
          { id: THREAD, title: "Fix the export", createdAt: at, updatedAt: at, turns: 1, last: { id: "j1", status: "succeeded", engine: "codex", model: "gpt-6-luna" }, place },
          { id: "8c3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f60", title: "Plan the launch page", createdAt: at, updatedAt: "2026-10-13T07:00:00Z", turns: 1, last: null, place: { ...place, folder: null, workdir: null } },
        ],
      });
    }
    if (path.endsWith(`/api/agent/threads/${THREAD}`)) return json({ thread: { id: THREAD, title: "Fix the export", place }, turns: [turn] });
    if (path.endsWith("/api/subscriptions")) return json({ computers: [{ id: "c1", name: "This Mac", local: true, online: true, agents: [{ id: "codex", via: "cli", version: "1", signedIn: true, models: [{ id: "gpt-6-luna", label: "GPT-6 Luna", isDefault: true }], checkedAt: at }] }] });
    if (path.endsWith("/api/agent/assign")) {
      assigned.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return json({ jobId: "j2" });
    }
    return base(input, init);
  }) as typeof fetch;
  const view = await mount();
  try {
    await settle(6);
    const sessions = view.host.querySelector('[data-testid="agent-sessions"]')!;
    assert.ok(sessions, "the agent's sessions on the left");
    assert.match(sessions.textContent ?? "", /app/);
    assert.match(sessions.textContent ?? "", /No folder/);
    assert.match(sessions.textContent ?? "", /Plan the launch page/);
    await act(async () => [...sessions.querySelectorAll<HTMLButtonElement>('[data-testid="agent-session"]')].find((row) => row.textContent?.includes("Fix the export"))!.click());
    await settle(12);
    const agent = view.host.querySelector('[data-testid="agent-view"]')!;
    assert.match(agent.textContent ?? "", /Fix the export/);
    assert.match(agent.querySelector('[data-testid="agent-reply"]')?.textContent ?? "", /the export keeps dates/);
    assert.match(view.host.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? "", /Fix the export/);
    assert.match(agent.querySelector('[data-testid="agent-placebar"]')?.textContent ?? "", /app/);
    const work = view.host.querySelector('[data-testid="session-panel"]')!;
    assert.match(work.querySelector('[data-testid="session-changes"]')?.textContent ?? "", /name\.ts/, "what the agent changed, on the right");
    assert.match(work.querySelector('[data-testid="session-calls"]')?.textContent ?? "", /gpt-6-luna/, "each model call");
    const review = agent.querySelector('[data-testid="agent-files"] a')?.getAttribute("href") ?? "";
    assert.match(review, new RegExp(`review=${REVIEW}`));
    assert.match(review, /view=editor/);

    const box = agent.querySelector<HTMLTextAreaElement>('[data-testid="agent-composer"] textarea')!;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      box.focus();
      setter.call(box, "Now run the tests");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await settle(6);
    assert.equal(assigned.length, 1);
    const sent = assigned[0]!;
    assert.deepEqual(
      { taskId: sent.taskId, chat: sent.chat, surface: sent.surface, engine: sent.engine, folder: sent.folder, continueFromJobId: sent.continueFromJobId, markDone: sent.markDone, branchMode: sent.branchMode, instructions: sent.instructions },
      { taskId: THREAD, chat: true, surface: "code", engine: "codex", folder: "/work/app", continueFromJobId: "j1", markDone: false, branchMode: "as-is", instructions: "Now run the tests" },
    );

    await act(async () => view.host.querySelector<HTMLElement>('[data-tab-path="src/name.ts"]')!.click());
    await settle(4);
    assert.ok(view.host.querySelector('[data-testid="agent-view"]')!.parentElement!.classList.contains("hidden"), "the thread stays, hidden");
    assert.ok(view.host.querySelector('[data-testid="review-editor"]'), "the editor is back");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("code picked in a file goes to the folder's thread: Ctrl+L adds it to the message box beside the file, and Ask the agent sends it with the question at once", async () => {
  window.localStorage.clear();
  const fake = server();
  const base = globalThis.fetch;
  const THREAD = "7b2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
  const assigned: Array<Record<string, unknown>> = [];
  const at = "2026-10-14T07:00:00Z";
  const place = { deviceId: null, deviceName: null, folder: "/work/app", workdir: "/work/app" };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = url.split("?")[0]!;
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });
    if (path.endsWith("/api/agent/threads")) return json({ threads: [{ id: THREAD, title: "Fix the export", createdAt: at, updatedAt: at, turns: 0, last: null, place }] });
    if (path.endsWith(`/api/agent/threads/${THREAD}`)) return json({ thread: { id: THREAD, title: "Fix the export", place }, turns: [] });
    if (path.endsWith("/api/subscriptions")) return json({ computers: [{ id: "c1", name: "This Mac", local: true, online: true, agents: [{ id: "codex", via: "cli", version: "1", signedIn: true, models: [{ id: "gpt-6-luna", label: "GPT-6 Luna", isDefault: true }], checkedAt: at }] }] });
    if (path.endsWith("/api/agent/assign")) {
      assigned.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return json({ jobId: `j${assigned.length}` });
    }
    return base(input, init);
  }) as typeof fetch;
  const view = await mount();
  try {
    const { EditorView } = await import("@codemirror/view");
    const content = view.host.querySelector<HTMLElement>(".cm-content")!;
    const editor = EditorView.findFromDOM(content)!;
    await act(async () => {
      editor.dispatch({ selection: { anchor: 0, head: editor.state.doc.line(1).to } });
      editor.focus();
    });
    await act(async () => {
      content.dispatchEvent(new KeyboardEvent("keydown", { key: "l", code: "KeyL", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    await settle(10);
    const pane = view.host.querySelector('[data-testid="ide-agent-pane"]')!;
    assert.ok(pane.classList.contains("ide-agent-side") && !pane.classList.contains("hidden"), "the thread shows beside the file");
    assert.ok(view.host.querySelector('[data-testid="review-editor"]'), "the file stays in view");
    assert.match(pane.querySelector('[data-testid="agent-quotes"]')?.textContent ?? "", /name\.ts.*:1/, "the lines as a chip in the box");

    const box = pane.querySelector<HTMLTextAreaElement>('[data-testid="agent-composer"] textarea')!;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      box.focus();
      setter.call(box, "Why this name?");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await settle(6);
    assert.equal(assigned.length, 1);
    assert.equal(assigned[0]!.taskId, THREAD, "the folder's thread");
    assert.equal(assigned[0]!.instructions, "`src/name.ts` line 1:\n```ts\nexport const name = 'new';\n```\n\nWhy this name?");
    assert.equal(pane.querySelector('[data-testid="agent-quotes"]'), null, "the chip went with the message");

    await act(async () => {
      editor.dispatch({ selection: { anchor: 0, head: editor.state.doc.line(1).to } });
    });
    await press("p", { ctrlKey: true, shiftKey: true });
    await typeQuick(">ask the agent: find bugs");
    const input = document.querySelector<HTMLInputElement>('[role="dialog"][aria-label="Quick open"] input')!;
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await settle(8);
    assert.equal(assigned.length, 2, "Ask sends at once");
    assert.match(String(assigned[1]!.instructions), /^`src\/name\.ts` line 1:\n```ts\nexport const name = 'new';\n```\n\nLook for bugs/);
  } finally {
    globalThis.fetch = base;
    await view.done();
    fake.restore();
    window.localStorage.clear();
  }
});
