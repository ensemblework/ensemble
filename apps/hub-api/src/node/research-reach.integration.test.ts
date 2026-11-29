/**
 * A node reaches the research tools (assistant/tools/research.ts) in a conversation turn: shown when the owner's
 * words are about papers, a paper's code or stock quotes (the `research` tier, context/config.ts), otherwise held
 * back and named by hub_use_tool, which runs them, on Ensemble's own loop and on the owner's AI plan. The model, the
 * owner's agent and the research services are faked; the database is in memory.
 */
import assert from "node:assert/strict";
import test, { after, afterEach } from "node:test";
import type { LightMyRequestResponse } from "fastify";
import { createHttpHarness, type HttpUser } from "../test/http.js";
import type { RuntimeTurn } from "../lib/model-turn.js";
import { atomFeed, fakeNetwork, json, type FakeNetwork } from "../research/testing.js";

const h = await createHttpHarness();
const { setAskRuntimeStreamForTests } = await import("../lib/model-turn.js");
const { settleTurns } = await import("./queue.js");
const { sseHub } = await import("../lib/sse.js");
after(() => h.close());

const RESEARCH = ["hub_search_papers", "hub_paper_code", "hub_related_papers", "hub_github_repo", "hub_stock_quote"];

type Spec = { name: string; description: string };
type Call = { name: string; arguments: Record<string, unknown> };
/** Every model request's tools, the follow-ups after tool results too. */
const requests: Spec[][] = [];
let script: (transcript: string) => Call[] = () => [];

setAskRuntimeStreamForTests(async (args) => {
  const messages = args.messages as Array<{ role?: string; content?: unknown }>;
  const last = messages.filter((row) => row.role === "user").at(-1)?.content;
  const transcript = Array.isArray(last) ? last.map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text: unknown }).text) : "")).join("\n") : String(last ?? "");
  const second = messages.at(-1)?.role === "tool";
  requests.push(((args.chatTools ?? []) as Array<{ function: Spec }>).map((spec) => ({ name: spec.function.name, description: spec.function.description })));
  const calls = second ? [] : script(transcript);
  const turn: RuntimeTurn = {
    text: calls.length ? "" : "Here it is.",
    toolCalls: calls.map((call, index) => ({ id: `call-${index}-${Date.now()}`, name: call.name, arguments: JSON.stringify(call.arguments) })),
    model: "test-model",
    credits: 0,
    tokensIn: 10,
    tokensOut: 5,
    reasoning: "",
    raw: {},
    finishReason: "stop",
    cutOff: false,
  };
  if (turn.text) args.onDelta?.(turn.text);
  return turn;
});

let network: FakeNetwork | null = null;
afterEach(async () => {
  await settleTurns();
  requests.length = 0;
  script = () => [];
  network?.restore();
});

const NVDA = { currency: "USD", symbol: "NVDA", fullExchangeName: "NasdaqGS", regularMarketTime: 1795813200, gmtoffset: -18000, exchangeTimezoneName: "America/New_York", regularMarketPrice: 181.42, previousClose: 178.88, currentTradingPeriod: { regular: { start: 1795789800, end: 1795813200 } } };
const services = () =>
  fakeNetwork([
    { at: "query1.finance.yahoo.com", replies: [json({ chart: { result: [{ meta: NVDA }], error: null } })] },
    { at: "export.arxiv.org", replies: [atomFeed([{ id: "2611.34776v1", title: "DFly2: Long-Context Speculative Decoding", published: "2026-11-25T17:37:49Z" }])] },
    { at: "api.semanticscholar.org", replies: [json({ data: [] })] },
  ]);

const json200 = (response: LightMyRequestResponse) => response.json() as any;

async function person(name: string): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { name, emailVerifiedAt: new Date() } });
  return user;
}

async function createNode(user: HttpUser) {
  const response = await user.inject({ method: "POST", url: "/api/node/nodes", payload: { templateId: "assistant" } });
  assert.equal(response.statusCode, 201, response.body);
  return json200(response) as { node: { id: string; slug: string }; room: { id: string } };
}

async function say(user: HttpUser, roomId: string, body: string) {
  const response = await user.inject({ method: "POST", url: `/api/node/rooms/${roomId}/messages`, payload: { body } });
  assert.equal(response.statusCode, 201, response.body);
  await settleTurns();
}

const latestTurn = (nodeId: string) => h.prisma.nodeTurn.findFirstOrThrow({ where: { nodeId }, orderBy: { createdAt: "desc" }, include: { trace: true } });
type Tier = { tier: string; shown: boolean; why: string | null; opened?: string };
const tiersOf = (trace: { selected: unknown } | null) => (trace?.selected as { tiers: Tier[] }).tiers;

test("Ensemble's own loop: a plain DM holds the research tools back, hub_use_tool names and runs them; the owner's research words show them from the start", async () => {
  const mira = await person("Mira");
  const { node, room } = await createNode(mira);
  network = services();
  script = (transcript) => (transcript.includes("hello there") ? [{ name: "hub_use_tool", arguments: { name: "hub_stock_quote", input: { symbols: ["NVDA"] } } }] : []);
  await say(mira, room.id, "hello there");
  const [first, second] = requests;
  const names = first!.map((spec) => spec.name);
  for (const name of RESEARCH) assert.ok(!names.includes(name), `${name} is held back`);
  const useTool = first!.find((spec) => spec.name === "hub_use_tool");
  assert.ok(useTool, "hub_use_tool is listed");
  for (const name of RESEARCH) assert.ok(useTool.description.includes(name), `hub_use_tool names ${name}`);
  assert.ok(second!.some((spec) => spec.name === "hub_stock_quote"), "listed once called");
  const turn = await latestTurn(node.id);
  const receipts = turn.receipts as Array<{ name: string; state?: string; summary?: string | null }>;
  assert.equal(receipts[0]?.name, "hub_stock_quote", "it ran as itself");
  assert.match(String(receipts[0]?.summary ?? ""), /NVDA 181\.42 USD/);
  assert.deepEqual(tiersOf(turn.trace).find((row) => row.tier === "research"), { tier: "research", shown: false, why: null, opened: "hub_use_tool" });

  requests.length = 0;
  await say(mira, room.id, "What are the current price and today's % change for NVIDIA (NVDA) and Reliance Industries (RELIANCE.NS)? Give the source and the time of each quote. Quotes only: no investment advice.");
  for (const name of RESEARCH) assert.ok(requests[0]!.some((spec) => spec.name === name), `${name} is offered for a quote`);
  assert.deepEqual(tiersOf((await latestTurn(node.id)).trace).find((row) => row.tier === "research"), { tier: "research", shown: true, why: "words" });

  requests.length = 0;
  await say(mira, room.id, "Find 3 papers on speculative decoding for LLMs first posted to arXiv in 2025 or 2026, each with its official GitHub repository.");
  assert.ok(["hub_search_papers", "hub_paper_code"].every((name) => requests[0]!.some((spec) => spec.name === name)), "offered for papers");
});

type PlanSpec = { prompt: string; tools?: Spec[] };
type PlanAnswer = { tools?: Array<{ name: string; input: Record<string, unknown> }>; text: string; resumed?: boolean };

/** A node on its owner's GitHub Copilot plan, on one paired computer whose Ensemble runs a turn's further message in its session. */
async function onPlan(name: string) {
  const owner = await person(name);
  const key = await h.asToken(owner, "device");
  const agent = { id: "copilot-cli", via: "cli", version: "1.0.200", signedIn: true, models: [{ id: "gpt-6.1-sol", label: "GPT-6.1 Sol" }], typedModels: true, checkedAt: new Date().toISOString() };
  const laptop = await h.prisma.device.create({ data: { userId: owner.id, name: `${name}'s laptop`, platform: "linux", appVersion: "cli-0.9.0", tokenId: key.id, lastSeenAt: new Date(), capabilities: { assistantTurns: 6, agents: [agent] } } });
  const { node, room } = await createNode(owner);
  await h.prisma.nodeAgent.update({ where: { id: node.id }, data: { provider: "copilot-cli", model: "gpt-6.1-sol" } });
  return { owner, key, laptop, node, room };
}

/** The owner's agent on the computer: each run the web hands it calls the tools `answer` names, then answers. */
function agentOn(plan: Awaited<ReturnType<typeof onPlan>>, answer: (spec: PlanSpec, index: number) => PlanAnswer) {
  const specs: PlanSpec[] = [];
  const failures: unknown[] = [];
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (userId !== `device:${plan.laptop.id}` || frame.event !== "assistant.turn") return;
    const id = String((frame.data as { id?: unknown }).id);
    setTimeout(
      () =>
        void (async () => {
          const spec = (json200(await plan.key.inject({ method: "GET", url: `/api/devices/self/assistant-turns/${id}` })) as { spec: PlanSpec }).spec;
          specs.push(spec);
          const said = answer(spec, specs.length - 1);
          for (const tool of said.tools ?? []) assert.equal((await plan.key.inject({ method: "POST", url: `/api/devices/self/assistant-turns/${id}/tool`, payload: tool })).statusCode, 200);
          const result = { text: said.text, model: "gpt-6.1-sol", tokensIn: 10, tokensOut: 2, costUsd: null, resumed: said.resumed ?? specs.length > 1 };
          assert.equal((await plan.key.inject({ method: "POST", url: `/api/devices/self/assistant-turns/${id}/done`, payload: { result } })).statusCode, 200);
        })().catch((error: unknown) => failures.push(error)),
      5,
    );
  });
  return { specs, failures, stop };
}

test("on the owner's AI plan, a plain DM turn reaches a held-back research tool through hub_use_tool, and it is listed for the rest of the turn", async () => {
  const { REPLY_PROMPT } = await import("../assistant/empty-reply.js");
  const plan = await onPlan("Ama");
  network = services();
  const listed = (spec: PlanSpec) => (spec.tools ?? []).map((tool) => tool.name);
  const agent = agentOn(plan, (spec) =>
    spec.prompt === REPLY_PROMPT ? { text: "DFly2 is the newest." } : { tools: [{ name: "hub_use_tool", input: { name: "hub_search_papers", input: { query: "speculative decoding", sort: "newest" } } }], text: "", resumed: false },
  );
  try {
    await say(plan.owner, plan.room.id, "anything new?");
  } finally {
    agent.stop();
  }
  assert.deepEqual(agent.failures, []);
  const first = agent.specs[0]!;
  for (const name of RESEARCH) assert.ok(!listed(first).includes(name), `${name} is left out of a turn its words did not call for`);
  const useTool = first.tools!.find((tool) => tool.name === "hub_use_tool");
  for (const name of RESEARCH) assert.ok(useTool?.description.includes(name), `hub_use_tool names ${name}`);
  assert.ok(listed(agent.specs[1]!).includes("hub_search_papers"), "called once, it is shown for the rest of the turn");
  const turn = await latestTurn(plan.node.id);
  const receipts = turn.receipts as Array<{ name: string; summary?: string | null }>;
  assert.equal(receipts[0]?.name, "hub_search_papers");
  assert.match(String(receipts[0]?.summary ?? ""), /^1 paper, newest first/);
  assert.ok(network!.hits("export.arxiv.org").length > 0, "it searched arXiv");
});
