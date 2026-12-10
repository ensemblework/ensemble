/**
 * What an assistant message carries of the person's learned skills, and the tools its instructions name
 * (assistant/state.ts skillsForMessage, assistant/agent.ts): the skills that fit the message come with it, ranked by
 * the shared ranker over their names, descriptions and when_to_use, at most five, never in the instructions; a node's
 * turn lists its owner's in its own catalogue instead; and every tool the instructions or those skills name is listed,
 * on the narrow simple-todo path too. No database.
 */
import "../runtime/test-env.js";
import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS, OPTIONAL_MODULES, serializeModules, type Settings } from "@ensemble/shared-types";
import type { FastifyInstance } from "fastify";
import { setAskRuntimeStreamForTests, type RuntimeTurn } from "../lib/model-turn.js";
import { NODE_CORE_TOOLS, NODE_REPLACED_TOOLS } from "../node/brain.js";
import { runAssistantTurn } from "./agent.js";
import { skillsBlock, skillsForMessage, SKILLS_LISTED } from "./state.js";

type Row = { id: string; name: string; slug: string; description: string; scope: unknown; head: string | null };
const skill = (id: string, name: string, description: string, head: string | null = null): Row => ({ id, name, slug: name.toLowerCase().replace(/\s+/g, "-"), description, scope: {}, head });

const SKILLS: Row[] = [
  skill("s-release", "Release notes", "How I like release notes written: grouped by area, newest first."),
  skill("s-changelog", "House style", "", "---\nname: house-style\nwhen_to_use: when drafting a changelog or a launch post\n---\n"),
  skill("s-review", "Code review", "Read the diff first, then the tests."),
  skill("s-invoices", "Invoices", "Every invoice gets a PO number."),
  skill("s-travel", "Travel", "Aisle seats, no red-eyes."),
  skill("s-hiring", "Hiring", "Two interviewers per candidate."),
  skill("s-brief", "Morning brief", "x", null),
];

function fakeApp(rows: Row[]): FastifyInstance {
  const empty = () => ({ findMany: async () => [], findFirst: async () => null, findUnique: async () => null, count: async () => 0, create: async () => ({}) });
  const prisma = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "$queryRaw") return async () => rows;
        if (prop === "user") return { findUnique: async () => ({ name: "Mira Chen", onboardingRole: null, spaceName: "Lab notebook", ownerId: "account-mira" }) };
        return empty();
      },
    },
  );
  const sets = new Map<string, Set<string>>();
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
const textOf = (message: Message | undefined) => (typeof message?.content === "string" ? message.content : JSON.stringify(message?.content ?? null));

/** One turn the model answers at once: its system text, its message and the tools it was shown. */
async function turn(message: string, options: { rows?: Row[]; node?: boolean } = {}) {
  type Seen = { system: string; message: string; tools: string[] };
  const first: { seen?: Seen } = {};
  const refs: Array<{ id: string }> = [];
  setAskRuntimeStreamForTests(async (args) => {
    const messages = args.messages as Message[];
    first.seen ??= { system: messages.filter((row) => row.role === "system").map(textOf).join("\n\n"), message: textOf(messages.at(-1)), tools: ((args.chatTools ?? []) as Array<{ function: { name: string } }>).map((spec) => spec.function.name) };
    args.onDelta?.("Done.");
    return { text: "Done.", toolCalls: [], model: "test-model", credits: 0, tokensIn: 1, tokensOut: 1, reasoning: "", raw: {}, finishReason: "stop", cutOff: false } satisfies RuntimeTurn;
  });
  const settings: Settings = { ...DEFAULT_SETTINGS, timezone: "Europe/London" };
  await runAssistantTurn({
    app: fakeApp(options.rows ?? SKILLS),
    userId: "space-lab",
    conversationId: `skills-${message.length}`,
    message,
    settings,
    model: "test-model",
    modules: serializeModules(OPTIONAL_MODULES),
    emit: (frame) => {
      if (frame.type === "refs") refs.push(...frame.refs);
    },
    ...(options.node ? { routeBy: message, coreTools: NODE_CORE_TOOLS, withoutTools: [...NODE_REPLACED_TOOLS], nodeInstructions: { stable: "The node's stable instructions.", context: "The node's context." } } : {}),
  });
  assert.ok(first.seen, message);
  return { ...first.seen, refs: refs.map((ref) => ref.id) };
}

test("the skills that fit a message are ranked by their names, descriptions and when_to_use, at most five, and say when there are more", () => {
  const candidates = SKILLS.map((row) => ({ id: row.id, name: row.name, slug: row.slug, description: row.description, ...(row.head ? { whenToUse: "when drafting a changelog or a launch post" } : {}) }));
  assert.deepEqual(skillsForMessage(candidates, "write the release notes for 0.9").listed.map((row) => row.id)[0], "s-release");
  assert.deepEqual(skillsForMessage(candidates, "draft the changelog").listed.map((row) => row.id), ["s-changelog"], "found by its when_to_use alone");
  assert.deepEqual(skillsForMessage(candidates, "hello"), { listed: [], more: true }, "nothing fits: nothing listed");
  const words = ["invoices", "travel", "hiring", "budgets", "onboarding", "offsites", "payroll", "contracts"];
  const many = words.map((word) => ({ id: `n-${word}`, name: `${word[0]!.toUpperCase()}${word.slice(1)}`, description: `How I handle ${word}.` }));
  const fit = skillsForMessage(many, words.join(" "));
  assert.equal(fit.listed.length, SKILLS_LISTED, "eight fit; five are listed");
  assert.match(skillsBlock(fit), /^The person's own skills that fit this message[^\n]*\n(- [A-Z][a-z]+ \(n-[a-z]+\): How I handle [a-z]+\.\n){5}hub_list_skills finds more\.$/);
  assert.equal(skillsBlock({ listed: [], more: true }), "");
});

test("a message gets its fitting skills after its context; the instructions name none, and stay the same", async () => {
  const notes = await turn("Write the release notes for 0.9");
  assert.match(notes.message, /<\/context>\n\nThe person's own skills that fit this message[^\n]*hub_read_skill and its id:\n- Release notes \(s-release\): How I like release notes written/);
  assert.match(notes.message, /\nhub_list_skills finds more\./);
  assert.doesNotMatch(notes.system, /Release notes|Standing preferences|hub_read_skill/, "the instructions list no skills");
  assert.ok(notes.tools.includes("hub_read_skill") && notes.tools.includes("hub_list_skills"), `the tools it names are listed: ${notes.tools.join(", ")}`);
  assert.ok(notes.refs.includes("s-release") && !notes.refs.includes("s-hiring"), "only the skills it lists are shown by id");
  const hello = await turn("Hello there");
  assert.equal(hello.system, notes.system, "the same instructions for every message");
  assert.doesNotMatch(hello.message, /own skills that fit/);
});

test("a simple todo lists the tools the instructions name, and stays a small list", async () => {
  const todo = await turn("Add a todo to buy oat milk", { rows: [] });
  for (const name of ["hub_create_tasks", "hub_web_search", "hub_read_web_page", "hub_how_to"]) assert.ok(todo.tools.includes(name), `${name}: ${todo.tools.join(", ")}`);
  assert.ok(todo.tools.length <= 10, `${todo.tools.length} tools`);
  for (const name of new Set(todo.system.match(/\bhub_[a-z_]+\b/g) ?? [])) assert.ok(todo.tools.includes(name), `${name} is named in the instructions, so it is listed`);
});

test("a node's turn gets none of this: its owner's skills are in its own catalogue, and its tools are its own", async () => {
  const node = await turn("Write the release notes for 0.9", { node: true });
  assert.doesNotMatch(node.message, /own skills that fit/);
  assert.doesNotMatch(node.system, /Release notes/);
  assert.ok(!node.tools.includes("hub_list_skills"));
});
