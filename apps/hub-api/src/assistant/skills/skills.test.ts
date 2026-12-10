/**
 * The assistant's playbooks: every file parses, every tool it names exists, routing picks the
 * right playbook for real requests, a turn advertises the core tools plus the playbooks' tools,
 * and loading a playbook with hub_how_to brings its tools into the next step. No database.
 */
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import "../../runtime/test-env.js";
import { SKILLS } from "@ensemble/prompts";
import { DEFAULT_SETTINGS, catalogEntry, type Settings } from "@ensemble/shared-types";
import type { FastifyInstance } from "fastify";
import { setAskRuntimeStreamForTests, type RuntimeTurn } from "../../lib/model-turn.js";
import { runAssistantTurn } from "../agent.js";
import { appNames } from "../connections.js";
import { APP_TOOL_LIST, TOOLS, TOOL_NAMES, getTool, toolsFor } from "../registry.js";
import { assistantInstructions } from "../state.js";
import type { AnyHubTool } from "../types.js";
import { CONTEXT_TOOLS, RUN_ACTION_TOOLS } from "../../workspace/context-tools.js";
import { CORE_TOOLS, advertisedTools, allPlaybooks, appMap, findPlaybook, playbooksFor, routePlaybooks, setToolCatalog, shownPlaybooks } from "./index.js";

const KNOWN = new Set([...TOOL_NAMES, ...APP_TOOL_LIST.map((tool) => tool.name), "apps_search", "apps_read", "apps_post_update"]);

test("every playbook parses and names only tools that exist", () => {
  const playbooks = allPlaybooks();
  assert.ok(playbooks.length >= 12, `found ${playbooks.length} playbooks`);
  const names = new Set<string>();
  for (const playbook of playbooks) {
    assert.match(playbook.name, /^[a-z][a-z-]+$/);
    assert.ok(!names.has(playbook.name), `duplicate ${playbook.name}`);
    names.add(playbook.name);
    assert.ok(playbook.body.length > 200, `${playbook.name} has steps`);
    assert.ok(playbook.when.length < 260, `${playbook.name}'s index line stays one line`);
    for (const tool of playbook.tools) assert.ok(KNOWN.has(tool) || playbook.requires.includes(tool), `${playbook.name} names unknown tool ${tool}`);
    for (const tool of playbook.requires) assert.ok(playbook.tools.includes(tool), `${playbook.name} uses what it requires`);
  }
  // A playbook whose tool this build does not have yet is not offered.
  for (const playbook of playbooksFor()) for (const tool of playbook.requires) assert.ok(KNOWN.has(tool), `${playbook.name} needs ${tool}`);
  assert.equal(playbooksFor().some((playbook) => playbook.name === "web-files"), KNOWN.has("hub_save_file"));
  for (const tool of CORE_TOOLS) assert.ok(KNOWN.has(tool), `core tool ${tool} exists`);
  assert.match(appMap(), /## What lives where[\s\S]*## Guides/, "the map is the ensemble skill's own instructions");
  assert.match(findPlaybook("diagrams")!.body, /^# Diagrams/, "the diagrams guide is the diagrams skill");
  assert.doesNotMatch(findPlaybook("diagrams")!.body, /## Worked examples/, "the full language is loaded on demand");
  assert.match(findPlaybook("diagram-language")!.body, /^# The diagram language[\s\S]*## Worked examples/);
  assert.equal(findPlaybook("diagram-language")!.match, undefined, "never routed: loaded with hub_how_to");
  for (const playbook of playbooks) assert.doesNotMatch(playbook.body, /\u2014|\u2013/, `${playbook.name}: no em or en dash`);
});

test("hub_how_to offers exactly the playbook names", () => {
  const tool = getTool("hub_how_to")!;
  assert.equal(tool.isWrite, false);
  const parsed = tool.input.safeParse({ name: "diagrams" });
  assert.ok(parsed.success);
  assert.equal(tool.input.safeParse({ name: "nonsense" }).success, false);
  for (const playbook of allPlaybooks()) {
    assert.ok(tool.input.safeParse({ name: playbook.name }).success, playbook.name);
    assert.ok(tool.description.includes(`${playbook.name}: `), `the description says what ${playbook.name} covers`);
  }
  assert.ok(tool.input.safeParse({ name: "map" }).success, "the map of Ensemble loads on demand");
});

test("hub_how_to offers only the guides a space can use: its modules, and the tools this build has", () => {
  // No diagrams, plots or skills module in this space.
  const modules = "code,metrics,runs,workspace";
  const offered = (tool: AnyHubTool, name: string) => tool.input.safeParse({ name }).success && tool.description.includes(`\n${name}: `);
  const turn = toolsFor(DEFAULT_SETTINGS.assistant.allowedWriteAreas, modules).find((tool) => tool.name === "hub_how_to")!;
  const editor = getTool("hub_how_to", modules)!;
  for (const tool of [turn, editor]) {
    for (const name of ["diagrams", "plots", "personal-skills"]) assert.equal(offered(tool, name), false, `${name} is off here`);
    for (const playbook of playbooksFor(modules)) assert.ok(offered(tool, playbook.name), playbook.name);
    assert.ok(tool.input.safeParse({ name: "map" }).success);
  }
  assert.ok(offered(getTool("hub_how_to", `${modules},diagrams`)!, "diagrams"), "on with its module");
  // A guide whose tool this build does not have (`requires`) is not offered either.
  setToolCatalog((name) => name !== "hub_save_file" && TOOLS.has(name));
  try {
    assert.equal(offered(getTool("hub_how_to", modules)!, "web-files"), false);
  } finally {
    setToolCatalog((name) => TOOLS.has(name) || APP_TOOL_LIST.some((tool) => tool.name === name));
  }
  assert.ok(offered(getTool("hub_how_to", modules)!, "web-files"));
});

const routed = (message: string, extra: { path?: string; mentions?: Array<{ kind: string }>; nodeTurn?: boolean } = {}, modules?: string | null) =>
  routePlaybooks({ message, ...extra }, playbooksFor(modules)).map((playbook) => playbook.name);

test("routing picks the playbook for the owner's example requests", () => {
  const cases: Array<[string, string]> = [
    ["Make a block diagram of the transformer architecture", "diagrams"],
    ["Turn this page into a flowchart", "diagrams"],
    ["Make a bar plot of revenue by region from sales.xlsx", "plots"],
    ["Filter my emails from Anureet in the past 4 days", "inbox"],
    ["Summarise my unread Slack messages", "inbox"],
    ["Find the PDF about the Q3 budget in my Google Drive", "apps"],
    ["Import all my Notion pages about pricing", "apps"],
    ["What meetings do I have tomorrow?", "calendar"],
    ["Write meeting notes for the design sync and list the action items", "meeting-notes"],
    ["Give me my weekly recap", "recap"],
    ["Which agents are running right now? Stop the one on the deck", "agents"],
    ["Where do I change my time zone?", "settings"],
    ["Move the onboarding task to in progress and mark the deck task done", "tasks"],
    ["Who is Mira and what parts are we testing?", "context"],
    ["Create a page with an outline for the launch plan", "pages"],
    ["Summarise the contract PDF I uploaded", "files"],
    ["Look up the latest reviews of the Pixel 10 and cite your sources", "research"],
    ["Open every link in the brief and check that it works", "research"],
  ];
  for (const [message, expected] of cases) assert.ok(routed(message).includes(expected), `${message} → ${routed(message).join(", ")}`);
  assert.deepEqual(routed("What is 17 times 23?"), [], "a plain question loads nothing");
  assert.deepEqual(routed("hello", { path: "/diagrams/abc" }), [], "the open page alone loads nothing");
  assert.deepEqual(routed("what tasks are left?", { path: "/board" }), ["tasks"]);
  assert.ok(routed("make it bigger", { mentions: [{ kind: "plot" }] }).includes("plots"), "a mention routes");
  assert.ok(routed("@task:Clone a repo do this on my machine", { mentions: [{ kind: "task" }] }).includes("agents"), "a task to run on their computer");
  assert.ok(routed("assign this task to an agent with my Careful profile").includes("agents"));
  assert.ok(routed("delete all tasks from the board").includes("tasks"));
  assert.ok(routed("x".repeat(10) + " diagram chart meeting email task recap").length <= 2, "at most two");
});

test("papers, a paper's code and licence route to the papers playbook, and stock quotes and news to research, with their tools", () => {
  for (const message of [
    "Find 3 papers on speculative decoding for LLMs first posted to arXiv in 2025 or 2026. For each: its title, its arXiv link, its official GitHub repository (or \"none\" if it has none), and one line on its idea.",
    "For the FlashAttention-3 paper: what is its official GitHub repository, what is that repository's license, and what are 2 closely related papers? Give a link for each paper and for the repository.",
    "any recent preprints on KV cache compression?",
  ])
    assert.equal(routed(message)[0], "papers", `${message} → ${routed(message).join(", ")}`);
  assert.ok(routed("fetch the BMD-45 CVPR paper from CVF and add it to my Ensemble files").includes("web-files"), "saving a paper stays with web-files");
  for (const message of ["What are the current price and today's % change for NVIDIA (NVDA) and Reliance Industries (RELIANCE.NS)? Give the source and the time of each quote.", "what's the Nvidia stock price?", "What are the 3 biggest tech news stories today?"])
    assert.ok(routed(message).includes("research"), `${message} → ${routed(message).join(", ")}`);
  for (const message of ["Is the PS5 in stock at Croma?", "Draft a white paper on our pricing.", "My driver's licence expires next month, remind me."])
    assert.ok(!routed(message).some((name) => name === "research" || name === "papers"), `${message} → ${routed(message).join(", ")}`);
  const papers = findPlaybook("papers")!;
  for (const name of ["hub_search_papers", "hub_paper_code", "hub_related_papers", "hub_github_repo", "hub_read_web_page"]) assert.ok(papers.tools.includes(name), name);
  assert.match(papers.body, /Only high is the official code/);
  assert.match(papers.body, /candidate/);
  assert.match(papers.body, /sort newest/);
  assert.match(papers.body, /confidence/);
  const research = findPlaybook("research")!;
  assert.ok(research.tools.includes("hub_stock_quote"));
  assert.match(research.body, /news: true/);
  assert.match(research.body, /no advice/i);
  assert.ok(research.body.endsWith(SKILLS.research.body), "the research guide is Node's research skill, after the assistant's own lines");
});

test("a custom board, by its name or a pasted link, routes to the boards playbook; the Ensemble board stays with tasks", () => {
  for (const message of [
    "work on my EnsembleWork board",
    "can you work on my custom board EnsembleWork?",
    "https://app.ensemblework.com/board?board=71182e17-5c4e-4b1a-9d2e-0a1b2c3d4e5f take the next card",
    "add a Review column to the Launch board",
    "make a new board for hiring with three columns",
    "move the deck note to Done on my research board",
  ]) assert.ok(routed(message).includes("boards"), `${message} → ${routed(message).join(", ")}`);
  assert.deepEqual(routed("delete all tasks from the board"), ["tasks"]);
  assert.deepEqual(routed("what tasks are left?", { path: "/board" }), ["tasks"]);
  const onBoard = (message: string) => routePlaybooks({ message, path: "/board", customBoard: true }, playbooksFor(undefined)).map((playbook) => playbook.name);
  for (const message of ["mark the onboarding task done", "move the onboarding task to in progress"]) {
    assert.ok(onBoard(message).includes("tasks") && onBoard(message).includes("boards"), `on a custom board, task work is about its cards: ${onBoard(message).join(", ")}`);
    assert.equal(routed(message, { path: "/board" }).includes("boards"), false, "not on the Ensemble board");
  }
  assert.deepEqual(onBoard("hello"), [], "the open board alone loads nothing");
  const boards = findPlaybook("boards")!;
  for (const name of ["hub_list_boards", "hub_read_board", "hub_move_to_board", "hub_update_task"]) assert.ok(boards.tools.includes(name), name);
  assert.match(boards.body, /hub_read_board with board exactly as given/);
  assert.match(boards.body, /never open a board's link in a browser or ask the person to sign in/);
  assert.match(findPlaybook("tasks")!.body, /A custom board .*hub_how_to boards/);
  assert.match(getTool("hub_how_to")!.description, /\nboards: the person's own boards beside the Ensemble board/);
});

test("a message naming a connected app, or a meeting while a meeting app is connected, also loads the apps playbook", () => {
  const app = (id: string, meetings = false) => ({ names: appNames(catalogEntry(id)!), meetings });
  const route = (message: string, apps: Array<{ names: string[]; meetings?: boolean }>) => routePlaybooks({ message, apps }, playbooksFor(undefined)).map((playbook) => playbook.name);
  const hf = [app("huggingface")];
  assert.ok(route("Search Hugging Face for small speech models", hf).includes("apps"));
  assert.ok(route("what does huggingface say about whisper?", hf).includes("apps"), "its id works too");
  assert.equal(route("Search Hugging Face for small speech models", []).includes("apps"), false, "not when it is not connected");
  const vercel = route("can you see that Vercel is connected? can you list the projects on Vercel?", [app("vercel")]);
  assert.ok(vercel.includes("apps") && vercel.includes("tasks"), vercel.join(", "));
  const crowded = route("Add a task from my diagram chart email recap in Hugging Face", hf);
  assert.equal(crowded.length, 3, "the app adds a third playbook rather than pushing one out");
  assert.equal(crowded.at(-1), "apps");
  const close = [app("close")];
  assert.equal(route("close the deck task", close).includes("apps"), false, "an everyday word needs its capital");
  assert.ok(route("show my open deals in Close", close).includes("apps"));
  const notes = route("Summarise yesterday's meeting notes", [app("granola", true)]);
  assert.ok(notes.includes("meeting-notes") && notes.includes("apps"), notes.join(", "));
  assert.equal(route("Summarise yesterday's meeting notes", [app("vercel")]).includes("apps"), false);
  for (const message of ["what's connected?", "Which apps are connected here?", "Is Asana connected?", "list my connections"]) assert.ok(routed(message).includes("apps"), message);
  assert.ok(findPlaybook("apps")!.tools.includes("hub_list_connections") && findPlaybook("settings")!.tools.includes("hub_list_connections"));
});

test("\"remember that…\" keeps a personal skill in Hub chat; in a Node turn it is the node's own note", () => {
  for (const message of ["Remember that I prefer bullet summaries", "remember how I like release notes written"]) {
    assert.ok(routed(message).includes("personal-skills"), `${message} → ${routed(message).join(", ")}`);
    assert.ok(!routed(message, { nodeTurn: true }).includes("personal-skills"), `a Node turn: ${message} → ${routed(message, { nodeTurn: true }).join(", ")}`);
  }
  assert.ok(routed("Show me my skills and what each one is for", { nodeTurn: true }).includes("personal-skills"), "other skill words still route it there");
});

test("a tie keeps the order the guides had before research was renamed", () => {
  assert.deepEqual(routed("news todo"), ["tasks", "research"]);
  assert.deepEqual(routed("online config"), ["settings", "research"]);
});

test("a guide includes a Node skill only when every tool it names is the assistant's", () => {
  const toolish = /\b(?:hub|node|browser|computer|desktop|capture|web|apps)_[a-z_]+\b/g;
  for (const playbook of allPlaybooks().filter((row) => row.include.length))
    for (const tool of playbook.body.match(toolish) ?? []) assert.ok(KNOWN.has(tool), `${playbook.name} names ${tool}, which the assistant does not have`);
  const files = findPlaybook("web-files")!;
  assert.deepEqual(files.include, [], "web-files is the assistant's own guide");
  assert.match(files.body, /hub_list_files with the title first; never save a file twice/);
  assert.match(files.body, /A web page instead of a file is refused/);
  assert.doesNotMatch(files.body, /browser_fetch|node_share_file|your owner/);
});

test("the map points an agent at a guide with text of its own, or at the skill itself, and keeps the write rules", () => {
  const map = appMap();
  assert.match(map, /change only what the person asked for/);
  const lines = map.slice(map.indexOf("## Guides")).split("\n").filter((line) => line.startsWith("- "));
  assert.ok(lines.length >= 20);
  for (const line of lines) {
    const pointer = /\(agents: the `([a-z-]+)` skill\)/.exec(line)?.[1];
    if (pointer) {
      assert.ok((SKILLS[pointer as keyof typeof SKILLS]?.audience as readonly string[] | undefined)?.includes("agent"), `${pointer} is a skill agents read`);
      continue;
    }
    for (const name of line.slice(2, line.indexOf(":")).split(",").map((part) => part.trim())) {
      const ref = SKILLS.ensemble.references.find((row) => row.path === `references/${name}.md`);
      assert.ok(ref && "guide" in ref && ref.guide, `${name} is a guide`);
      const own = ref.text.slice(ref.guide.bodyFrom).trim();
      assert.ok(own.length > 80 && !/^This assistant/.test(own), `${name}: an agent reading references/${name}.md gets text of its own`);
    }
  }
});

test("the map names an agent's Ensemble tools as every agent has them, and an editor's own only as the editor's", () => {
  const everyAgent = new Set<string>([...CONTEXT_TOOLS, ...RUN_ACTION_TOOLS]);
  const map = appMap();
  for (const sentence of map.split(/(?<=[.;:])\s+|\n/)) {
    for (const tool of sentence.match(/\bensemble_[a-z_]+\b/g) ?? [])
      assert.ok(everyAgent.has(tool) || /\beditor\b/.test(sentence), `the map names ${tool} for every agent, but the run server lacks it: ${sentence}`);
  }
  for (const tool of ["ensemble_context", "ensemble_search", "ensemble_actions", "ensemble_act"]) assert.ok(everyAgent.has(tool), `${tool} is the run server's`);
});

test("module playbooks follow the person's modules", () => {
  assert.equal(playbooksFor("tasks").some((playbook) => playbook.name === "diagrams"), false);
  assert.equal(routed("Draw a flowchart of signup", {}, "tasks").includes("diagrams"), false);
  assert.ok(playbooksFor("diagrams,plots").some((playbook) => playbook.name === "plots"));
  assert.equal(findPlaybook("plots", "tasks"), undefined);
});

test("a turn shows the core tools plus the tools of the playbooks in play", () => {
  const all = [...TOOL_NAMES.map((name) => getTool(name)!), ...APP_TOOL_LIST] as AnyHubTool[];
  const bare = advertisedTools(all, []).map((tool) => tool.name);
  assert.deepEqual(new Set(bare), new Set(CORE_TOOLS.filter((name) => all.some((tool) => tool.name === name))));
  assert.ok(bare.length < 25, `a plain turn shows ${bare.length} tools, not ${all.length}`);
  const diagrams = advertisedTools(all, [findPlaybook("diagrams")!]).map((tool) => tool.name);
  assert.ok(diagrams.includes("hub_create_diagram") && diagrams.includes("hub_validate_diagram"));
  assert.equal(diagrams.includes("gmail_search"), false);
  const inbox = advertisedTools(all, [findPlaybook("apps")!]).map((tool) => tool.name);
  assert.ok(inbox.includes("gmail_search") && inbox.includes("docs_create"), "appTools brings every connected-app tool");
  process.env.ENSEMBLE_ASSISTANT_TOOLSETS = "off";
  try {
    assert.equal(advertisedTools(all, []).length, all.length);
  } finally {
    delete process.env.ENSEMBLE_ASSISTANT_TOOLSETS;
  }
});

test("the instructions name the open space, leave the guides to hub_how_to, and stay the same for every message", () => {
  const state = { skills: [], user: { firstName: "Mira", onboardingRole: null, guestOf: null, spaceName: "Lab notebook" } };
  const prompt = assistantInstructions(state, {});
  assert.match(prompt, /in their space “Lab notebook”/);
  assert.match(prompt, /Only this space is reachable; for another one, they switch spaces in the sidebar/);
  assert.doesNotMatch(prompt, /hub_how_to|Map of Ensemble|## Playbook/, "the guides are indexed once, in hub_how_to's description");
  assert.ok(prompt.length < 2000, `instructions stay short (${prompt.length} chars)`);
});

// A whole turn with a scripted model --------------------------------------------------

afterEach(() => setAskRuntimeStreamForTests(null));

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

test("hub_how_to loads a playbook mid-turn and its tools are offered on the next step", async () => {
  const asked: Array<{ tools: string[]; system: string }> = [];
  let step = 0;
  setAskRuntimeStreamForTests(async (args) => {
    asked.push({
      tools: ((args.chatTools ?? []) as Array<{ function: { name: string } }>).map((spec) => spec.function.name),
      system: String((args.messages as Array<{ content?: unknown }>)[0]?.content ?? ""),
    });
    step += 1;
    const turn: RuntimeTurn = {
      text: step === 1 ? "" : "Here is how it fits together.",
      toolCalls: step === 1 ? [{ id: "call-0", name: "hub_how_to", arguments: JSON.stringify({ name: "diagrams" }) }] : [],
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
  const settings: Settings = { ...DEFAULT_SETTINGS, timezone: "Asia/Kolkata" };
  const result = await runAssistantTurn({
    app: fakeApp(),
    userId: "space-lab",
    conversationId: "conv-skills",
    message: "Help me understand our onboarding",
    settings,
    model: "test-model",
    emit: () => undefined,
  });
  assert.equal(result.toolCalls[0]?.name, "hub_how_to");
  assert.equal(result.toolCalls[0]?.state, "ok");
  assert.equal(asked[0]!.tools.includes("hub_create_diagram"), false, "not offered before the playbook is loaded");
  assert.ok(asked[0]!.tools.includes("hub_how_to"));
  assert.ok(asked[1]!.tools.includes("hub_create_diagram") && asked[1]!.tools.includes("hub_validate_diagram"), "offered after hub_how_to");
  assert.match(asked[0]!.system, /in their space “Lab notebook”/);
  assert.doesNotMatch(asked[0]!.system, /call hub_how_to with its name/, "hub_how_to's description is the only index");
});

test("a routed turn starts with the playbook's text, as a guide in the message, and its tools", async () => {
  const asked: Array<{ tools: string[]; system: string; message: string }> = [];
  setAskRuntimeStreamForTests(async (args) => {
    const messages = args.messages as Array<{ content?: unknown }>;
    asked.push({
      tools: ((args.chatTools ?? []) as Array<{ function: { name: string } }>).map((spec) => spec.function.name),
      system: String(messages[0]?.content ?? ""),
      message: String(messages[messages.length - 1]?.content ?? ""),
    });
    const turn: RuntimeTurn = { text: "Sure.", toolCalls: [], model: "test-model", credits: 0, tokensIn: 1, tokensOut: 1, reasoning: "", raw: {}, finishReason: "stop", cutOff: false };
    args.onDelta?.(turn.text);
    return turn;
  });
  await runAssistantTurn({
    app: fakeApp(),
    userId: "space-lab",
    conversationId: "conv-skills-2",
    message: "Draw a block diagram of the transformer architecture",
    settings: { ...DEFAULT_SETTINGS, timezone: "Asia/Kolkata" },
    model: "test-model",
    emit: () => undefined,
  });
  assert.ok(asked[0]!.tools.includes("hub_create_diagram"));
  assert.match(asked[0]!.message, /<guide name="Diagrams and flowcharts">/);
  assert.match(asked[0]!.message, /title Login/);
  assert.match(asked[0]!.message, /<\/guide>\n\nDraw a block diagram of the transformer architecture$/, "the message comes last");
  assert.doesNotMatch(asked[0]!.system, /Diagrams and flowcharts|Transformer/, "a guide never changes the instructions");
});

test("a Node turn keeps a guide's routing and tools, but not the text of a guide that is one of Node's own skills", async () => {
  const asked: Array<{ tools: string[]; message: string }> = [];
  setAskRuntimeStreamForTests(async (args) => {
    const messages = args.messages as Array<{ content?: unknown }>;
    asked.push({ tools: ((args.chatTools ?? []) as Array<{ function: { name: string } }>).map((spec) => spec.function.name), message: String(messages[messages.length - 1]?.content ?? "") });
    const turn: RuntimeTurn = { text: "Sure.", toolCalls: [], model: "test-model", credits: 0, tokensIn: 1, tokensOut: 1, reasoning: "", raw: {}, finishReason: "stop", cutOff: false };
    args.onDelta?.(turn.text);
    return turn;
  });
  const message = "What are the 3 biggest tech news stories today? Give the source of each, and check the links.";
  assert.deepEqual(routed(message), ["research", "calendar"]);
  for (const nodeInstructions of [undefined, { stable: "You are Node.", context: "" }])
    await runAssistantTurn({ app: fakeApp(), userId: "space-lab", conversationId: `conv-node-${asked.length}`, message, settings: DEFAULT_SETTINGS, model: "test-model", emit: () => undefined, ...(nodeInstructions ? { nodeInstructions } : {}) });
  const [assistant, node] = asked;
  assert.ok(assistant!.message.includes(SKILLS.research.body.slice(0, 80)), "the assistant gets Node's research skill as its research guide");
  assert.ok(!node!.message.includes(SKILLS.research.body.slice(0, 80)), "a Node turn does not get the same skill again");
  assert.doesNotMatch(node!.message, /<guide name="Web research and facts">|It has no browser/);
  assert.match(node!.message, /<guide name="Calendar/, "the other routed guide stays");
  assert.equal((node!.message.match(/<guide name=/g) ?? []).length, 1, "no other guide takes the left-out one's place");
  for (const name of ["hub_check_links", "hub_stock_quote", "hub_deep_research"]) assert.ok(node!.tools.includes(name) && assistant!.tools.includes(name), `${name} is offered in both`);
  assert.deepEqual(shownPlaybooks([findPlaybook("research")!, findPlaybook("web-files")!], true).map((playbook) => playbook.name), ["web-files"], "web-files is the assistant's own");
  assert.deepEqual(shownPlaybooks([findPlaybook("research")!, findPlaybook("web-files")!], false).map((playbook) => playbook.name), ["research", "web-files"]);
});

test("Ensemble Code keeps local tools while staying within the provider's schema limit", async () => {
 const asked: string[][] = [];
 setAskRuntimeStreamForTests(async args => {
  asked.push(((args.chatTools ?? []) as Array<{ function: { name: string } }>).map(tool => tool.function.name));
  return { text: "Ready.", toolCalls: [], model: "test-model", credits: 0, tokensIn: 1, tokensOut: 1, reasoning: "", raw: {}, finishReason: "stop", cutOff: false };
 });
 const app = fakeApp(); const original = app.prisma;
 app.prisma = new Proxy(original, { get(target, prop) {
  if (prop === "authToken") return { findMany: async () => [{ provider: "google", account: "mira@fieldnote.example", scopes: [] }, { provider: "microsoft", account: "mira@fieldnote.example", scopes: [] }], findUnique: async () => null };
  return Reflect.get(target, prop);
 } });
 process.env.ENSEMBLE_ASSISTANT_TOOLSETS = "off";
 try {
  await runAssistantTurn({ app, userId: "space-lab", conversationId: "code-catalog", message: "Hello", settings: DEFAULT_SETTINGS, model: "test-model", code: { folder: "/tmp/fictional-project" }, emit() {} });
  assert.ok(asked[0]!.length <= 128, `${asked[0]!.length} schemas`);
  assert.ok(asked[0]!.includes("ensemble_start_agent"));
  assert.ok(asked[0]!.includes("code_read_file"));
 } finally { delete process.env.ENSEMBLE_ASSISTANT_TOOLSETS; }
});

test("Ensemble Code can load another area's tools during a turn", async () => {
 const seen: string[][] = []; let step = 0;
 setAskRuntimeStreamForTests(async args => {
  seen.push(((args.chatTools ?? []) as Array<{ function: { name: string } }>).map(tool => tool.function.name)); step++;
  return { text: step === 1 ? "" : "Ready.", toolCalls: step === 1 ? [{ id: "load-pages", name: "hub_how_to", arguments: JSON.stringify({ name: "pages" }) }] : [], model: "test-model", credits: 0, tokensIn: 1, tokensOut: 1, reasoning: "", raw: {}, finishReason: "stop", cutOff: false };
 });
 await runAssistantTurn({ app: fakeApp(), userId: "space-lab", conversationId: "code-load", message: "Help me organize", settings: DEFAULT_SETTINGS, model: "test-model", code: { folder: "/tmp/fictional-project" }, emit() {} });
 assert.equal(seen[0]!.includes("hub_create_page"), false);
 assert.ok(seen[1]!.includes("hub_create_page"));
 assert.ok(seen[1]!.includes("ensemble_start_agent"));
});

test("a request to check links advertises hub_check_links, one call for all of them", () => {
  const offered = TOOL_NAMES.map((name) => getTool(name)!).filter(Boolean) as AnyHubTool[];
  for (const message of ["The reviewer opens every link to check that it works and supports the brief", "Are these 3 URLs still up?", "check the sources' links before you send it"]) {
    const names = advertisedTools(offered, routePlaybooks({ message }, playbooksFor()), message).map((tool) => tool.name);
    assert.ok(names.includes("hub_check_links"), message);
  }
  assert.match(findPlaybook("research")!.body, /checks several links at once with hub_check_links/);
});
