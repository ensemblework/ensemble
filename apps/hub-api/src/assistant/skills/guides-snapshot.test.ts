/**
 * The assistant's guides (its playbooks and the map of Ensemble) as every turn gets them, pinned: the system prompt,
 * the message with its routed <guide> blocks, the tools the turn lists, hub_how_to's description and input, and what
 * hub_how_to answers, for everyday requests with every module on and with plots, skills or diagrams off; the same
 * for an Ensemble Node turn its owner started (routed by the owner's words, with Node's core tools and instructions);
 * and each guide file byte for byte. Their text reaches Node turns too and is evaluated as it is: where it is stored
 * may change, what a model is given may not without its evals (docs/42).
 *
 * `UPDATE_GUIDES_SNAPSHOT=1` writes guides.snapshot.json again. No database.
 */
import "../../runtime/test-env.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import test, { mock } from "node:test";
import { SKILLS } from "@ensemble/prompts";
import { DEFAULT_SETTINGS, OPTIONAL_MODULES, serializeModules, type Settings } from "@ensemble/shared-types";
import type { FastifyInstance } from "fastify";
import { setAskRuntimeStreamForTests, type RuntimeTurn } from "../../lib/model-turn.js";
import { NODE_CORE_TOOLS, NODE_REPLACED_TOOLS } from "../../node/brain.js";
import { runAssistantTurn } from "../agent.js";

const SNAPSHOT = new URL("./guides.snapshot.json", import.meta.url);
/** The guides' files: the `ensemble` skill's references in the registry. */
const GUIDES = new URL("../../../../../skills/ensemble/references/", import.meta.url);
const sha = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");

// Today's date is in every message's context.
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-10T09:30:00Z") });

const ALL = serializeModules(OPTIONAL_MODULES);
const without = (module: string) => serializeModules(OPTIONAL_MODULES.filter((id) => id !== module));
const MODULES: Record<string, string> = { all: ALL, "plots off": without("plots"), "skills off": without("skills"), "diagrams off": without("diagrams") };

/** A request, and the guide the model then asks hub_how_to for. */
const REQUESTS: Array<[string, string]> = [
  ["Add a todo to call Ana about the contract tomorrow", "tasks"],
  ["Write a page with our Q3 launch plan", "pages"],
  ["Draw a block diagram of the login flow", "diagrams"],
  ["What's on my calendar tomorrow afternoon?", "calendar"],
  ["Save the PDF at https://example.com/report.pdf to my files", "web-files"],
  ["Plot monthly revenue as a bar chart", "plots"],
  ["Show me my skills and what each one is for", "personal-skills"],
  ["Where do I change my notification settings?", "map"],
];

function fakeApp(): FastifyInstance {
  const sets = new Map<string, Set<string>>();
  const empty = () => ({ findMany: async () => [], findFirst: async () => null, findUnique: async () => null, count: async () => 0, create: async () => ({}) });
  const prisma = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "authToken") return { findMany: async () => [], findUnique: async () => null };
        if (prop === "user") return { findUnique: async () => ({ name: "Mira Chen", onboardingRole: null, spaceName: "Lab notebook", ownerId: "account-mira" }) };
        return empty();
      },
    },
  );
  return {
    prisma,
    redis: {
      get: async () => null,
      set: async () => "OK",
      del: async () => 1,
      mget: async (...keys: string[]) => keys.map(() => null),
      sadd: async (key: string, value: string) => (sets.get(key) ?? sets.set(key, new Set()).get(key)!).add(value).size,
      srem: async () => 1,
      smembers: async (key: string) => [...(sets.get(key) ?? [])],
      expire: async () => 1,
    },
    log: { error() {}, info() {}, warn() {} },
  } as unknown as FastifyInstance;
}

type Message = { role: string; content?: unknown };
type Spec = { function: { name: string; description: string; parameters: unknown } };
const textOf = (message: Message | undefined) => (typeof message?.content === "string" ? message.content : JSON.stringify(message?.content ?? null));

/** One turn: the model asks hub_how_to for `load` first, then answers. What it was given at each step. */
async function turn(message: string, modules: string, load: string, node: boolean) {
  const steps: Array<{ messages: Message[]; tools: Spec[] }> = [];
  setAskRuntimeStreamForTests(async (args) => {
    steps.push({ messages: structuredClone(args.messages) as Message[], tools: structuredClone(args.chatTools ?? []) as Spec[] });
    const first = steps.length === 1;
    const reply: RuntimeTurn = {
      text: first ? "" : "Done.",
      toolCalls: first ? [{ id: "call-0", name: "hub_how_to", arguments: JSON.stringify({ name: load }) }] : [],
      model: "test-model",
      credits: 0,
      tokensIn: 1,
      tokensOut: 1,
      reasoning: "",
      raw: {},
      finishReason: "stop",
      cutOff: false,
    };
    if (reply.text) args.onDelta?.(reply.text);
    return reply;
  });
  const settings: Settings = { ...DEFAULT_SETTINGS, timezone: "Europe/London" };
  await runAssistantTurn({
    app: fakeApp(),
    userId: "space-lab",
    conversationId: `guides-${node ? "node" : "hub"}-${load}`,
    message,
    settings,
    model: "test-model",
    modules,
    emit: () => undefined,
    ...(node
      ? { routeBy: message, coreTools: NODE_CORE_TOOLS, withoutTools: [...NODE_REPLACED_TOOLS], nodeInstructions: { stable: "The node's stable instructions.", context: "The node's context for this turn." } }
      : {}),
  });
  const [first, second] = steps;
  assert.ok(first && second, `${message}: the model was asked twice`);
  const howTo = first.tools.find((spec) => spec.function.name === "hub_how_to");
  return {
    system: first.messages.filter((row) => row.role === "system").map(textOf).join("\n\n=====\n\n"),
    message: textOf(first.messages.at(-1)),
    tools: first.tools.map((spec) => spec.function.name),
    howTo: howTo ? JSON.stringify({ description: howTo.function.description, parameters: howTo.function.parameters }) : "",
    answer: second.messages.filter((row) => row.role === "tool").map(textOf).join("\n\n=====\n\n"),
  };
}

/** Every pinned value; long texts once each, by their SHA-256. */
async function current() {
  const texts: Record<string, string> = {};
  const keep = (text: string) => {
    const key = sha(text);
    texts[key] = text;
    return key;
  };
  const cases: Record<string, unknown> = {};
  for (const node of [false, true]) {
    for (const [label, modules] of Object.entries(MODULES)) {
      if (node && !["all", "diagrams off"].includes(label)) continue;
      for (const [message, load] of REQUESTS) {
        const seen = await turn(message, modules, load, node);
        cases[`${node ? "node" : "assistant"} · ${label} · ${load}`] = {
          system: keep(seen.system),
          message: keep(seen.message),
          tools: seen.tools,
          howTo: keep(seen.howTo),
          answer: keep(seen.answer),
        };
      }
    }
  }
  const files = Object.fromEntries(
    readdirSync(GUIDES)
      .filter((file) => file.endsWith(".md"))
      .sort()
      .map((file) => [file, sha(readFileSync(new URL(file, GUIDES)))]),
  );
  return { files, cases, texts: Object.fromEntries(Object.entries(texts).sort(([a], [b]) => a.localeCompare(b))) };
}

test("the guides every assistant and Node turn gets stay byte for byte as pinned", async () => {
  const now = await current();
  if (process.env.UPDATE_GUIDES_SNAPSHOT === "1") {
    writeFileSync(SNAPSHOT, `${JSON.stringify(now, null, 2)}\n`);
    return;
  }
  const pinned = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as typeof now;
  assert.deepEqual(now.files, pinned.files, "every guide file, byte for byte");
  // The compiled module holds each file's text as written: the turns above read nothing else.
  const compiled = Object.fromEntries(SKILLS.ensemble.references.map((ref) => [ref.path.slice("references/".length), sha(ref.text)]));
  assert.deepEqual(compiled, pinned.files, "the compiled guides, byte for byte");
  for (const [name, seen] of Object.entries(now.cases)) assert.deepEqual(seen, pinned.cases[name], name);
  assert.deepEqual(Object.keys(now.cases), Object.keys(pinned.cases));
  assert.deepEqual(now.texts, pinned.texts);
});
