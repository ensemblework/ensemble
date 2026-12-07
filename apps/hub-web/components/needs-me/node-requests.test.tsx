import "../ui-test-dom.js";
import React, { act } from "react";
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, ApiError, type AgentDecisionRecord, type NodeApprovalCard } from "@/lib/api";
import { INVALIDATES } from "@/components/live";
import { ToastProvider } from "@/components/toast";
(globalThis as { React?: typeof React }).React = React;
// Next's Link schedules its prefetch with `self.requestIdleCallback`.
(globalThis as { self?: unknown }).self ??= globalThis;

const NODE = "https://node.example.com";
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const computerAsk = (over: Partial<AgentDecisionRecord> = {}): AgentDecisionRecord => ({
  id: "d-computer",
  source: "ensemble",
  event: "question",
  toolName: "Computer tools",
  title: "@web wants to run commands in live-test on Studio",
  detail: {
    options: ["Once", "This mission", "Always for this folder"],
    allowCustom: false,
    recommended: null,
    command: "Run: npm test",
    nodeTool: { nodeSlug: "web", roomId: "room-1", deviceName: "Studio", capability: "run", label: "live-test", scope: "folder" },
  },
  sessionId: null,
  cwd: "live-test",
  canAnswer: true,
  runnerAccountId: null,
  status: "pending",
  decision: null,
  scope: null,
  reason: null,
  requestedAt: minutesAgo(3),
  surfacedAt: minutesAgo(2),
  decidedAt: null,
  expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  origin: { agent: null, folder: null, computer: "Studio", task: null, node: { slug: "web", name: "Web", roomId: "room-1", room: "Launch site", url: `${NODE}/r/room-1#m-card-1` } },
  ...over,
});

const nodeCard = (id: string, data: NodeApprovalCard["data"], over: Partial<NodeApprovalCard> = {}): NodeApprovalCard => ({
  id,
  roomId: "room-1",
  body: "",
  createdAt: minutesAgo(1),
  url: `${NODE}/r/room-1#m-${id}`,
  data: { status: "pending", ...data },
  node: { id: "n1", slug: "lead", name: "Lead", role: "lead" },
  room: { id: "room-1", title: "Launch site", kind: "crew" },
  origin: null,
  ...over,
});

type ChatMessage = { id: string; roomId: string; body: string; data: Record<string, unknown> };
type Fakes = {
  decisions: AgentDecisionRecord[];
  cards: NodeApprovalCard[];
  decide?: (id: string) => Promise<unknown>;
  settle?: (id: string) => Promise<unknown>;
  /** Node messages by id (a computer question's chat card); any other is not available. */
  messages?: Record<string, ChatMessage>;
  secretTarget?: () => Promise<unknown>;
  saveSecret?: () => Promise<unknown>;
};

/** The Needs me page over a fake API, with Ensemble Node's tab offered; records every answer sent. */
async function page(fakes: Fakes) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const old = { waitingTasks: api.waitingTasks, decisions: api.decisions, nodeApprovals: api.nodeApprovals, decideAgent: api.decideAgent, settleNodeApproval: api.settleNodeApproval, shell: api.shell, nodeShelf: api.nodeShelf, decidedForYou: api.decidedForYou, nodeLoginTarget: api.nodeLoginTarget, nodeSecretTarget: api.nodeSecretTarget, nodeMessage: api.nodeMessage, saveNodeSecret: api.saveNodeSecret };
  const sent: string[] = [];
  let decisions = fakes.decisions;
  let cards = fakes.cards;
  api.waitingTasks = async () => ({ tasks: [] });
  api.decidedForYou = async () => ({ decisions: [] });
  api.nodeLoginTarget = async () => {
    throw new ApiError("No computer here.", 404);
  };
  // Where a secret goes is still being read unless a test says: the form shows, its Save waits.
  api.nodeSecretTarget = (() => (fakes.secretTarget ?? (() => new Promise<never>(() => {})))()) as typeof api.nodeSecretTarget;
  api.saveNodeSecret = (async (id: string) => {
    sent.push(`secret ${id}`);
    return (fakes.saveSecret ?? (async () => ({})))();
  }) as typeof api.saveNodeSecret;
  api.nodeMessage = async (id: string) => {
    const message = fakes.messages?.[id];
    if (!message) throw new ApiError("That message is not available.", 404);
    return { message };
  };
  api.decisions = async () => ({ decisions });
  api.nodeApprovals = async () => ({ approvals: cards, nodeUrl: NODE });
  api.shell = (async () => ({ user: { id: "u1" }, space: null })) as unknown as typeof api.shell;
  api.nodeShelf = (async () => ({ nodeUrl: NODE, needsYou: 0, working: 0 })) as unknown as typeof api.nodeShelf;
  api.decideAgent = (async (id: string, body: { decision: string; scope: string; reason?: string }) => {
    sent.push(`decide ${id} ${body.decision} ${body.scope}${body.reason ? ` ${body.reason}` : ""}`);
    return (fakes.decide ?? (async () => ({})))(id);
  }) as typeof api.decideAgent;
  api.settleNodeApproval = (async (id: string, decision: "approve" | "discard") => {
    sent.push(`settle ${id} ${decision}`);
    return (fakes.settle ?? (async () => ({})))(id);
  }) as typeof api.settleNodeApproval;
  const { default: NeedsMePage } = await import("@/app/(hub)/needs-me/page");
  const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  await act(async () => root.render(<QueryClientProvider client={client}><ToastProvider><NeedsMePage /></ToastProvider></QueryClientProvider>));
  await settle();
  await settle();
  return {
    host,
    sent,
    settle,
    /** What the next read of each list returns. */
    next: (rows: Partial<Pick<Fakes, "decisions" | "cards">>) => {
      if (rows.decisions) decisions = rows.decisions;
      if (rows.cards) cards = rows.cards;
    },
    /** The live stream says `event`: the queries it names are read again, as components/live.tsx does. */
    async live(event: "decision" | "approval") {
      await act(async () => {
        for (const queryKey of INVALIDATES[event] ?? []) await client.invalidateQueries({ queryKey });
      });
      await settle();
    },
    async done() {
      Object.assign(api, old);
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

const buttons = (root: Element) => [...root.querySelectorAll<HTMLButtonElement>("button")];
const button = (root: Element, label: RegExp) => buttons(root).find((item) => label.test(item.textContent ?? ""));
const section = (host: HTMLElement, title: RegExp) => [...host.querySelectorAll("section")].find((row) => title.test(row.querySelector("header, h2")?.textContent ?? ""));

test("a node's computer question is a permission card naming the node and its chat, with Node's answers and a link into its chat", async () => {
  const view = await page({ decisions: [computerAsk()], cards: [] });
  try {
    const nodes = section(view.host, /From your nodes/);
    assert.ok(nodes, "listed with the node's other asks");
    assert.equal(nodes.querySelector("header small")?.textContent, "1");
    assert.doesNotMatch(view.host.textContent ?? "", /Your agent is asking/, "not one of the agents' requests");
    const card = nodes.querySelector<HTMLElement>('[data-testid="computer-ask"]')!;
    const text = card.textContent ?? "";
    assert.match(text, /Web · Launch site/, "the node and its chat");
    assert.match(text, /@web wants to run commands in live-test on Studio/);
    assert.equal(card.querySelector('pre[aria-label="What it tried"]')?.textContent, "Run: npm test");
    assert.match(text, /Folder:\s*live-test/);
    assert.match(text, /Computer:\s*Studio/);
    const answers = buttons(card.querySelector('[role="group"]')!).map((row) => row.textContent?.trim());
    assert.deepEqual(answers, ["Allow in this folder from now on", "Only this mission", "Just once", "Don't allow"], "the same words and order as the chat's card");
    const link = [...card.querySelectorAll<HTMLAnchorElement>("a")].find((row) => /Open in chat/.test(row.textContent ?? ""));
    assert.equal(link?.getAttribute("href"), "/nodes/r/room-1#m-card-1", "opens the chat inside Ensemble's Nodes tab");
    view.next({ decisions: [] });
    await act(async () => button(card, /Allow in this folder from now on/)!.click());
    await view.settle();
    assert.deepEqual(view.sent, ["decide d-computer allow once Always for this folder"], "the option as the reason, scope once");
    assert.equal(view.host.querySelector('[data-testid="computer-ask"]'), null, "the card leaves at once");
    assert.match(view.host.textContent ?? "", /All caught up/);
  } finally {
    await view.done();
  }
});

test("Don't allow denies once; answered in the chat first (409), the card stays gone", async () => {
  const view = await page({ decisions: [computerAsk({ id: "d-own", title: "@web wants to run crontab on Studio", detail: { options: ["Allow once", "Allow for this run"], allowCustom: false, command: "crontab -e", nodeTool: { nodeSlug: "web", scope: "folder", label: "crontab", deviceName: "Studio", own: { what: "edit crontab", kind: "program" } } } })], cards: [], decide: async () => { throw new ApiError("Already answered in Ensemble Node.", 409); } });
  try {
    const card = view.host.querySelector<HTMLElement>('[data-testid="computer-ask"]')!;
    assert.deepEqual(buttons(card.querySelector('[role="group"]')!).map((row) => row.textContent?.trim()), ["Allow once", "Allow for this run", "Don't allow"], "the agent's own call: Ensemble's answers in its order");
    assert.match(card.textContent ?? "", /Program:\s*crontab/);
    view.next({ decisions: [] });
    await act(async () => button(card, /Don't allow/)!.click());
    await view.settle();
    assert.deepEqual(view.sent, ["decide d-own deny once"]);
    assert.equal(view.host.querySelector('[data-testid="computer-ask"]'), null);
    assert.ok([...view.host.querySelectorAll("[role=status]")].some((row) => /Already answered in Ensemble Node/.test(row.textContent ?? "")), "the server's one line");
  } finally {
    await view.done();
  }
});

test("a node's two-answer card is answered here with its own words; any other card opens its chat", async () => {
  const post = nodeCard("c-post", { type: "post" }, { body: "Shipped the pricing page.", createdAt: minutesAgo(5) });
  const tools = nodeCard("c-tools", { type: "tools", calls: [{ callId: "x1", name: "hub_create_tasks", summary: "Create 2 tasks in Launch" }] }, { createdAt: minutesAgo(4) });
  const secret = nodeCard("c-secret", { type: "secret", name: "OPENAI_API_KEY" }, { body: "For the eval run", createdAt: minutesAgo(2) });
  const sudo = nodeCard("c-sudo", { type: "sudo", deviceName: "Studio" }, { body: "apt-get install ffmpeg" });
  const view = await page({ decisions: [computerAsk()], cards: [post, tools, secret, sudo] });
  try {
    const nodes = section(view.host, /From your nodes/)!;
    assert.equal(nodes.querySelector("header small")?.textContent, "5");
    const titles = [...nodes.querySelectorAll('[data-testid^="node-card"], [data-testid="computer-ask"]')].map((row) => row.querySelector(".font-medium")?.textContent);
    assert.deepEqual(titles, ["Post this in “Launch site” for you?", "@lead wants to do this for you", "@web wants to run commands in live-test on Studio", "@lead needs a secret: OPENAI_API_KEY", "@lead wants to run a command as administrator on Studio"], "oldest first, whatever kind");
    const [postCard, toolsCard] = [...nodes.querySelectorAll<HTMLElement>('[data-testid="node-card"]')];
    assert.ok(button(postCard!, /^\s*Post$/) && button(postCard!, /Discard/), "a post: Post or Discard");
    assert.match(postCard!.textContent ?? "", /Shipped the pricing page/, "the draft it would post");
    assert.match(toolsCard!.querySelector('[data-testid="held-calls"]')?.textContent ?? "", /Create tasksCreate 2 tasks in Launch/);
    const names = [...nodes.querySelectorAll("a")].filter((row) => /Open in chat/.test(row.textContent ?? "")).map((row) => row.getAttribute("aria-label") ?? "");
    assert.equal(names.length, 5);
    assert.equal(new Set(names).size, names.length, "each Open in chat link is named apart");
    assert.ok(names.every((name) => name.startsWith("Open in chat: ")), names.join(" | "));
    assert.equal(nodes.querySelectorAll('[data-testid="node-card-chat"]').length, 1, "the command as administrator; the secret has its own form");
    for (const chat of nodes.querySelectorAll<HTMLElement>('[data-testid="node-card-chat"]')) {
      assert.equal(button(chat, /Approve|Discard|Save|Run as administrator/), undefined, "answered in its chat only");
      const link = [...chat.querySelectorAll("a")].find((row) => /Open in chat/.test(row.textContent ?? ""));
      assert.match(link?.getAttribute("href") ?? "", /^\/nodes\/r\/room-1#m-c-sudo$/);
    }
    view.next({ cards: [tools, secret, sudo] });
    await act(async () => button(postCard!, /^\s*Post$/)!.click());
    await view.settle();
    assert.deepEqual(view.sent, ["settle c-post approve"]);
    assert.doesNotMatch(view.host.textContent ?? "", /Shipped the pricing page/);
  } finally {
    await view.done();
  }
});

test("a listed secret card is answered here with the sealed secret form, or declined, and opens its chat too", async () => {
  const secret = nodeCard("c-secret", { type: "secret", name: "STRIPE_TEST_KEY", computer: "Studio" }, { body: "To run the checkout tests" });
  const view = await page({ decisions: [], cards: [secret] });
  try {
    const card = view.host.querySelector<HTMLElement>('[data-testid="node-card-secret"]')!;
    assert.ok(card, "listed");
    assert.match(card.querySelector(".font-medium")?.textContent ?? "", /@lead needs a secret: STRIPE_TEST_KEY/);
    const value = card.querySelector<HTMLInputElement>('input[aria-label="Value for STRIPE_TEST_KEY"]');
    assert.equal(value?.type, "password", "the value box");
    assert.ok(card.querySelector('input[aria-label="Where STRIPE_TEST_KEY may be sent"]'), "where it may be sent");
    assert.equal(card.querySelector("[data-secret-route]")?.getAttribute("data-secret-route"), "loading", "sealed for the computer once its key is read");
    assert.equal(button(card, /Save to/)?.disabled, true, "nothing to send yet");
    const link = [...card.querySelectorAll("a")].find((row) => /Open in chat/.test(row.textContent ?? ""));
    assert.equal(link?.getAttribute("href"), "/nodes/r/room-1#m-c-secret");
    view.next({ cards: [] });
    await act(async () => button(card, /Decline/)!.click());
    await view.settle();
    assert.deepEqual(view.sent, ["settle c-secret discard"]);
    assert.equal(view.host.querySelector('[data-testid="node-card-secret"]'), null);
  } finally {
    await view.done();
  }
});

test("a secret its computer is saving says so; a save stuck over 30 s is offered again; Decline waits while this page sends one", async () => {
  const saving = nodeCard("c-saving", { type: "secret", name: "OPENAI_API_KEY", computer: "Studio", status: "saving", savingAt: new Date(Date.now() - 5_000).toISOString() }, { body: "For the eval run" });
  const stuck = nodeCard("c-stuck", { type: "secret", name: "STRIPE_TEST_KEY", computer: "Studio", status: "saving", savingAt: new Date(Date.now() - 60_000).toISOString() }, { body: "For the checkout tests" });
  const view = await page({ decisions: [], cards: [saving, stuck] });
  try {
    const [busy, again] = [...view.host.querySelectorAll<HTMLElement>('[data-testid="node-card-secret"]')];
    assert.equal(busy!.querySelector('[data-testid="secret-saving"]')?.textContent, "Saving on Studio…");
    assert.equal(busy!.querySelector("input"), null, "no empty form");
    assert.equal(button(busy!, /Decline/), undefined, "no Decline");
    assert.equal(again!.querySelector('[data-testid="secret-saving"]'), null, "the server lost that save: it can be answered again");
    assert.ok(again!.querySelector('input[aria-label="Value for STRIPE_TEST_KEY"]'), "the form");
    assert.equal(button(again!, /Decline/)?.disabled, false);
  } finally {
    await view.done();
  }
  let finish: (value: unknown) => void = () => {};
  const target = { id: "c-secret", name: "STRIPE_TEST_KEY", status: "pending", computer: { id: "dev-1", name: "Studio", online: true }, route: { mode: "tls" }, ttlMs: 60_000, allow: [] };
  const sending = await page({ decisions: [], cards: [nodeCard("c-secret", { type: "secret", name: "STRIPE_TEST_KEY", computer: "Studio" })], secretTarget: async () => target, saveSecret: () => new Promise((resolve) => { finish = resolve; }) });
  try {
    const card = sending.host.querySelector<HTMLElement>('[data-testid="node-card-secret"]')!;
    const input = card.querySelector<HTMLInputElement>('input[aria-label="Value for STRIPE_TEST_KEY"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "sk_test_123");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.equal(button(card, /Decline/)?.disabled, false);
    await act(async () => button(card, /Save to Studio/)!.click());
    await sending.settle();
    assert.deepEqual(sending.sent, ["secret c-secret"]);
    assert.equal(button(card, /Decline/)?.disabled, true, "not while the value is on its way");
    await act(async () => { finish({}); await new Promise((resolve) => setTimeout(resolve, 0)); });
    assert.equal(input.value, "", "not kept in the page");
  } finally {
    await sending.done();
  }
});

test("a computer question shows its chat card's latest command and every node that asked", async () => {
  const card = { id: "card-1", roomId: "room-1", body: "@web and @qa want to run commands in live-test on Studio", data: { type: "computer", status: "pending", call: "Run: npm run e2e", askers: [{ nodeId: "n1", handle: "web", call: "Run: npm test" }, { nodeId: "n2", handle: "qa", call: "Run: npm run e2e" }] } };
  const view = await page({ decisions: [computerAsk()], cards: [], messages: { "card-1": card } });
  try {
    const ask = view.host.querySelector<HTMLElement>('[data-testid="computer-ask"]')!;
    assert.match(ask.textContent ?? "", /@web and @qa want to run commands in live-test on Studio/);
    assert.equal(ask.querySelector('pre[aria-label="What it tried"]')?.textContent, "Run: npm run e2e", "the latest command");
    assert.match(ask.textContent ?? "", /@web and @qa wait for your answer, then go on by themselves\./);
  } finally {
    await view.done();
  }
});

test("a card no longer waiting (409) says the server's reason; one whose action failed comes back with a notice", async () => {
  const left = nodeCard("c-ask", { type: "disclosure", mode: "answer", asker: { name: "Ben" } }, { body: "Ben asked about the launch date." });
  const gone = await page({ decisions: [], cards: [left], settle: async () => { throw new ApiError("They have left the room, so there is nothing to answer.", 409); } });
  try {
    gone.next({ cards: [] });
    await act(async () => button(gone.host, /^\s*Answer$/)!.click());
    await gone.settle();
    assert.ok([...gone.host.querySelectorAll("[role=status]")].some((row) => /They have left the room, so there is nothing to answer\./.test(row.textContent ?? "")));
    assert.doesNotMatch(gone.host.textContent ?? "", /answered elsewhere/);
  } finally {
    await gone.done();
  }
  const proposal = nodeCard("c-node", { type: "node_proposal" }, { body: "A node that watches the docs site." });
  const failed = await page({ decisions: [], cards: [proposal], settle: async () => ({ message: { id: "c-node", body: proposal.body, data: { type: "node_proposal", status: "pending", error: "A node named docs already exists." } } }) });
  try {
    failed.next({ cards: [{ ...proposal, data: { ...proposal.data, error: "A node named docs already exists." } }] });
    await act(async () => button(failed.host, /Make it/)!.click());
    await failed.settle();
    const notice = [...failed.host.querySelectorAll<HTMLElement>("[role=status]")].find((row) => /did not go through/.test(row.textContent ?? ""));
    assert.equal(notice?.textContent?.includes("That did not go through: A node named docs already exists."), true);
    assert.match(failed.host.querySelector('[data-testid="node-card"]')?.textContent ?? "", /A node named docs already exists\./, "back, with its error");
  } finally {
    await failed.done();
  }
});

test("after an answer, focus moves to the card that takes its place, not the page", async () => {
  const first = nodeCard("c-post", { type: "post" }, { body: "First draft", createdAt: minutesAgo(5) });
  const second = nodeCard("c-crew", { type: "crew_add", nodeSlug: "qa" }, { createdAt: minutesAgo(2) });
  const view = await page({ decisions: [], cards: [first, second] });
  try {
    const post = button(view.host.querySelector<HTMLElement>('[data-testid="node-card"]')!, /^\s*Post$/)!;
    post.focus();
    view.next({ cards: [second] });
    await act(async () => post.click());
    await view.settle();
    const active = document.activeElement as HTMLElement | null;
    assert.ok(active?.hasAttribute("data-focus-row"), `focus on ${active?.tagName}`);
    assert.match(active?.textContent ?? "", /@lead wants to add @qa to this crew/);
  } finally {
    await view.done();
  }
});

test("a card answered elsewhere first (409) stays gone and the list is read again", async () => {
  const proposal = nodeCard("c-node", { type: "node_proposal" }, { body: "A node that watches the docs site." });
  const view = await page({ decisions: [], cards: [proposal], settle: async () => { throw new ApiError("This was already settled.", 409); } });
  try {
    const card = view.host.querySelector<HTMLElement>('[data-testid="node-card"]')!;
    assert.ok(button(card, /Make it/) && button(card, /Discard/));
    view.next({ cards: [] });
    await act(async () => button(card, /Make it/)!.click());
    await view.settle();
    assert.deepEqual(view.sent, ["settle c-node approve"]);
    assert.equal(view.host.querySelector('[data-testid="node-card"]'), null);
    assert.match(view.host.textContent ?? "", /All caught up/);
  } finally {
    await view.done();
  }
});

test("a run's sign-in keeps its own card, named by the session's agent", async () => {
  const login = nodeCard("c-login", { type: "login", jobId: "j1", origin: "https://github.com/login", computer: "Studio" }, { body: "Sign in to GitHub to open the pull request", origin: { agent: "Claude Code", folder: "app", computer: "Studio", task: { id: "t1", title: "Fix the build" }, node: { slug: "lead", name: "Lead", roomId: "room-1", room: "Launch site", url: null } } });
  const view = await page({ decisions: [], cards: [login] });
  try {
    const card = view.host.querySelector<HTMLElement>('[data-testid="node-session-card"]')!;
    assert.match(card.textContent ?? "", /Claude Code needs you to sign in on your computer/);
    assert.ok(button(card, /Not now/), "its sign-in form");
    assert.ok([...card.querySelectorAll("a")].some((row) => /Open in Node/.test(row.textContent ?? "")));
  } finally {
    await view.done();
  }
});

test("answered in the chat, an ask leaves Needs me on the live stream; a held ask appears when it surfaces", async () => {
  const view = await page({ decisions: [computerAsk()], cards: [] });
  try {
    assert.ok(view.host.querySelector('[data-testid="computer-ask"]'));
    view.next({ decisions: [] });
    await view.live("decision");
    assert.equal(view.host.querySelector('[data-testid="computer-ask"]'), null, "`decision` reads the requests again");
    view.next({ cards: [nodeCard("c-crew", { type: "crew_add", nodeSlug: "qa" })] });
    await view.live("approval");
    assert.match(view.host.querySelector('[data-testid="node-card"]')?.textContent ?? "", /@lead wants to add @qa to this crew/, "`approval` reads the node cards again");
    view.next({ cards: [] });
    await view.live("approval");
    assert.equal(view.host.querySelector('[data-testid="node-card"]'), null);
  } finally {
    await view.done();
  }
});
