/**
 * Skills and tool tiers for a node's turn (node/skills.ts): the request's words choose the catalogue from
 * Ensemble's bundled skills and the owner's own (only with their tools, within the budget), `node_skill`
 * reads one in full, and a conversation turn offers the advanced browser and capture tools only for app or
 * video work. No database.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { SKILLS } from "@ensemble/prompts";
import { DEFAULT_CONTEXT_CONFIG } from "../context/config.js";
import { ADVANCED_TOOLS, BUNDLED_SKILLS, chooseSkills, OWN_WEB_SEARCH, chooseTiers, inlineGuidance, skillTool, tieredTools, wantsAdvancedTools, withRoleSkills, type CatalogueSkill } from "./skills.js";

const config = DEFAULT_CONTEXT_CONFIG.skills;
const every = () => true;
const choose = (text: string, over: { has?: (tool: string) => boolean; skills?: readonly CatalogueSkill[]; recent?: Set<string>; config?: typeof config } = {}) =>
  chooseSkills({ text, skills: over.skills ?? BUNDLED_SKILLS, has: over.has ?? every, ...(over.recent ? { recent: over.recent } : {}), config: over.config ?? config });
const first = (text: string, has: (tool: string) => boolean = every) => choose(text, { has })[0]?.skill.name;

test("the request's words choose the skill that fits first: debugging for a failing build, shopping for prices", () => {
  assert.equal(first("the build fails with this error"), "debugging");
  assert.equal(first("npm test is failing with TypeError: cannot read properties of undefined"), "debugging");
  assert.equal(first("What's the going rate for a PS5?"), "shopping", "the lab's regex skills missed this one");
  assert.equal(first("how much does the Pixel 10 cost at Best Buy and Walmart?"), "shopping");
  assert.equal(first("compare the PS5 prices in Wisconsin at Amazon, Walmart and Best Buy"), "shopping");
  assert.equal(first("screenshot of the Google stock chart"), "screenshots");
  assert.equal(first("fetch the BMD-45 CVPR paper from CVF and add it to my Ensemble files"), "web-files");
  assert.equal(first("log in to my Azure console and check yesterday's resource usage"), "web-task");
  assert.ok(choose("log in to my Azure console and check yesterday's resource usage").some((choice) => choice.skill.name === "sign-in"));
  assert.equal(first("what's the latest news on the Fed and its sources?"), "research");
  assert.equal(first("plan my day"), "planning");
  assert.equal(first("from now on, always use Copilot for coding"), "memory-notes");
  assert.deepEqual(choose("hello"), [], "nothing for a hello");
  const debugging = choose("the build fails with this error")[0]!;
  assert.ok(debugging.score > 3 && debugging.why.some((why) => why.startsWith("keywords:")), JSON.stringify(debugging));
  assert.match(debugging.line, /^- debugging: Use when /);
});

test("the research skill leads for papers, a paper's code and licence, stock quotes and today's news, and names their tools", () => {
  for (const text of [
    "What are the current price and today's % change for NVIDIA (NVDA) and Reliance Industries (RELIANCE.NS)? Give the source and the time of each quote. Quotes only: no investment advice.",
    "Find 3 papers on speculative decoding for LLMs first posted to arXiv in 2025 or 2026. For each: its title, its arXiv link, its official GitHub repository (or \"none\" if it has none), and one line on its idea.",
    "For the FlashAttention-3 paper: what is its official GitHub repository, what is that repository's license, and what are 2 closely related papers? Give a link for each paper and for the repository.",
    "What are the 3 biggest tech news stories today? One line each, each with a link to its source.",
  ])
    assert.equal(first(text), "research", text);
  for (const tool of ["hub_search_papers", "hub_paper_code", "hub_related_papers", "hub_stock_quote", "news: true"]) assert.ok(SKILLS.research.body.includes(tool), tool);
  assert.ok(SKILLS.research.body.length <= config.inline.chars, "its guidance comes in full");
});

test("what happened recently brings recent-pulse; web-research is for coding agents, never a node's catalogue", () => {
  assert.equal(first("what's new with Bun in the last 30 days, and how did the community react?"), "recent-pulse");
  assert.equal(first("give me a roundup of the reaction to the Pixel 10 launch this month"), "recent-pulse");
  assert.ok(!BUNDLED_SKILLS.some((skill) => skill.name === "web-research"), "the node has the research skill");
  // With Ensemble's web beta off (node/web-beta.ts) it is listed where the agent searches the web itself
  // (`own:web_search`), and not in a turn with no web search at all.
  assert.deepEqual(SKILLS["recent-pulse"].tools, ["hub_web_search", "web_search", OWN_WEB_SEARCH]);
  const ensembleOff = (tool: string) => !["hub_web_search", "web_search", "hub_deep_research"].includes(tool);
  const pulse = "what's new with Bun in the last 30 days, and how did the community react?";
  assert.equal(choose(pulse, { has: ensembleOff })[0]?.skill.name, "recent-pulse", "the agent's own web search");
  const noWeb = (tool: string) => ensembleOff(tool) && tool !== OWN_WEB_SEARCH;
  assert.ok(!choose(pulse, { has: noWeb }).some((choice) => choice.skill.name === "recent-pulse"), "no web search at all");
  assert.match(SKILLS["recent-pulse"].body, /with your own web search, or hub_web_search \{news: true\} and web_search when listed/);
  assert.ok(SKILLS["recent-pulse"].body.length <= config.inline.chars, "its guidance comes in full");
});

test("a skill is listed only with its tools; an owner's skill joins the catalogue and hides a bundled one of the same name", () => {
  const noShop = (tool: string) => tool !== "browser_shop";
  assert.ok(!choose("how much does a PS5 cost?", { has: noShop }).some((choice) => choice.skill.name === "shopping"));
  assert.ok(!choose("log in to my Azure console", { has: (tool) => tool !== "web_task" }).some((choice) => choice.skill.name === "web-task"));

  const release: CatalogueSkill = { name: "Release notes style", source: "owner", id: "s1", description: "Short bullet points, newest first.", keywords: [], tools: [], priority: "p1", body: "Group changes by area." };
  const notes = choose("write the release notes for 0.9", { skills: [...BUNDLED_SKILLS, release] });
  const own = notes.find((choice) => choice.skill.source === "owner");
  assert.ok(own, JSON.stringify(notes.map((choice) => choice.skill.name)));
  assert.equal(own.line, "- Release notes style (your owner's skill): Short bullet points, newest first.");
  assert.ok(!choose("hello", { skills: [...BUNDLED_SKILLS, release] }).length, "not for words it does not share");

  const mine: CatalogueSkill = { ...release, name: "shopping", description: "Only Costco, and the member price." };
  const shopping = choose("how much is a PS5?", { skills: [...BUNDLED_SKILLS, mine] }).filter((choice) => choice.skill.name === "shopping");
  assert.deepEqual(shopping.map((choice) => choice.skill.source), ["owner"]);
});

test("a skill read lately in this conversation counts for more; the catalogue keeps to its count and characters", () => {
  const before = choose("can you check this again").map((choice) => choice.skill.name);
  const after = choose("can you check this again", { recent: new Set(["debugging"]) });
  assert.ok(!before.includes("debugging") || before.indexOf("debugging") > 0);
  assert.equal(after[0]?.skill.name, "debugging");
  assert.ok(after[0]!.why.includes("read in this conversation"));

  const busy = "plan, research, compare prices, take screenshots, fill in the form on the dashboard, sign in, save the paper to my files, record a video, remember it, and debug the failing build";
  const full = choose(busy);
  assert.equal(full.length, config.max);
  assert.ok(full.reduce((sum, choice) => sum + choice.line.length + 1, 0) <= config.budgetChars);
  for (const choice of full) assert.ok(choice.line.length <= config.lineChars + 40, choice.line);
  const small = choose(busy, { config: { ...config, budgetChars: 300 } });
  assert.ok(small.length >= 1 && small.reduce((sum, choice) => sum + choice.line.length + 1, 0) <= 300);
});

test("the six skills that were regexes are bundled skills with their guidance and their tools", () => {
  const guidance: Record<string, { tool: string | string[]; says: RegExp }> = {
    shopping: { tool: "browser_shop", says: /Markdown table: Store \| Product \| Price/ },
    screenshots: { tool: "browser_view", says: /“4 screenshots” is 4 calls/ },
    "web-files": { tool: "hub_save_file", says: /openaccess\.thecvf\.com/ },
    "sign-in": { tool: "browser_login_needed", says: /Never ask for passwords or codes in chat/ },
    "web-task": { tool: "web_task", says: /After a sign-in it goes on/ },
    research: { tool: ["hub_web_search", "hub_deep_research", "hub_search_papers", "hub_stock_quote"], says: /Search and read with the web tools you have: your own web search and page reading, or hub_web_search when listed/ },
  };
  for (const [name, { tool, says }] of Object.entries(guidance)) {
    const skill = SKILLS[name as keyof typeof SKILLS];
    assert.ok(skill, name);
    assert.deepEqual(skill.tools, Array.isArray(tool) ? tool : [tool], name);
    assert.match(skill.body, says, name);
  }
});

/** Every phrase the regexes of the old skills matched (node/skills.ts before the bundled skills), by skill. */
const OLD_PHRASES: Record<string, string[]> = {
  shopping: ["price", "prices", "pricing", "priced", "cost", "costs", "costing", "cheap", "cheapest", "cheaper", "deal", "deals", "discount", "discounts", "on sale", "for sale", "buy", "buying", "purchase", "shop", "shopping", "in stock", "out of stock", "msrp", "retailer", "retailers", "store", "stores"],
  screenshots: ["screenshot", "screenshots", "screen shot", "screen shots", "screengrab", "screengrabs", "screen grab", "screen grabs", "screen capture", "screen captures", "snapshot", "snapshots", "chart", "charts", "graph", "graphs"],
  "web-files": [
    ...["paper", "papers", "pdf", "pdfs", "arxiv", "cvpr", "iccv", "eccv", "wacv", "neurips", "icml", "iclr", "acl", "emnlp", "naacl", "whitepaper", "whitepapers", "datasheet", "datasheets", "manual", "manuals", "ebook", "ebooks"],
    ...["add the slides to my files", "save this in my ensemble files", "put the report into files", "upload it to files", "store the scan in my files", "save it into my ensemble files"],
  ],
  "sign-in": [
    ...["login", "logins", "log in", "log ins", "log into", "logged in", "logged into", "sign in", "signin", "sign into", "signed in", "signed into", "sign-in", "account", "password", "passcode"],
    ...["2fa", "two factor", "two-factor", "otp", "verification code", "captcha", "robot or human", "human check", "verify you am human", "verify i am human"],
  ],
  "web-task": ["dashboard", "dashboards", "console", "consoles", "portal", "portals", "admin", "fill in", "fill out", "form", "forms", "navigate", "click through", "billing", "usage", "invoice", "invoices", "order history", "my orders", "my account", "settings page"],
  research: ["research", "look up", "find out", "latest", "news", "fact", "facts", "compare", "comparison", "vs", "vs.", "versus", "review", "reviews", "spec", "specs", "source", "sources", "cite", "explain"],
};

test("every phrase the old regex skills matched still selects the same skill, by its own words", () => {
  for (const [skill, phrases] of Object.entries(OLD_PHRASES)) {
    for (const phrase of phrases) {
      for (const text of [phrase, `please ${phrase} for me`]) {
        const chosen = choose(text).find((choice) => choice.skill.name === skill);
        assert.ok(chosen, `${skill} for “${text}”: ${choose(text).map((choice) => choice.skill.name).join(", ")}`);
        assert.ok(chosen.strength > 0, `${skill} for “${text}” by its keywords: ${chosen.why.join("; ")}`);
      }
    }
  }
  // Written as people write them.
  assert.equal(first("log into my bank and download last month's statement"), "sign-in");
  assert.equal(first("I logged into Azure but the page is blank"), "sign-in");
  assert.equal(first("send me a screengrab of the pricing page"), "screenshots");
  // Flights are travel, not shopping, even when the cheapest is asked for.
  const flights = "Find the cheapest one-way economy flights from Bengaluru (BLR) to Delhi (DEL) for 1 adult next Friday, Friday 4 December 2026: the 3 cheapest options with airline, departure and arrival times, and price in ₹, and the site you got them from. Look only: don't book, sign in, or enter any details.";
  assert.equal(first(flights), "travel");
  assert.notEqual(first(flights, (tool) => tool !== "browser_flights"), "travel", "offered only with browser_flights");
  assert.equal(inlineGuidance(choose(flights), config)?.name, "travel", "its guidance comes in full");
  // The old tests' requests keep their skills, the strongest first.
  const old: Array<[string, string[]]> = [
    ["compare the PS5 prices in Wisconsin at Amazon, Walmart and Best Buy, with screenshots of each store and a table", ["shopping", "screenshots"]],
    ["screenshot of the Google stock chart", ["screenshots"]],
    ["4 screenshots: Microsoft, Amazon, Nvidia, Apple stock", ["screenshots"]],
    ["fetch the BMD-45 CVPR paper from CVF and add it to my Ensemble files", ["web-files"]],
    ["log in to my Azure console and check yesterday's resource usage", ["web-task", "sign-in"]],
    ["Walmart says Robot or human? can you get past it", ["sign-in"]],
    ["what's the latest news on the Fed and its sources?", ["research"]],
  ];
  for (const [text, names] of old) {
    const chosen = choose(text).map((choice) => choice.skill.name);
    assert.equal(chosen[0], names[0], `${text}: ${chosen.join(", ")}`);
    for (const name of names) assert.ok(chosen.includes(name), `${name} for “${text}”: ${chosen.join(", ")}`);
  }
});

test("the strongest skill's guidance comes in full when its own words call for it: one skill, within its budget", () => {
  const inline = (text: string, over: Partial<typeof config.inline> = {}, skills: readonly CatalogueSkill[] = BUNDLED_SKILLS) =>
    inlineGuidance(choose(text, { skills, config: { ...config, inline: { ...config.inline, ...over } } }), { ...config, inline: { ...config.inline, ...over } });
  const debugging = inline("the build fails with this error");
  assert.deepEqual(debugging && { name: debugging.name, text: debugging.text, cut: debugging.cut }, { name: "debugging", text: SKILLS.debugging.body, cut: false });
  assert.equal(inline("log in to my Azure console and check yesterday's resource usage")?.name, "web-task");
  assert.equal(inline("the cheapest PS5?")?.name, "shopping", "one of the old skills' words is enough, as before");
  assert.equal(inline("hello"), null);
  assert.equal(inline("would it change what we build?"), null, "words of a description alone are not enough");
  assert.equal(inline("the build fails with this error", { minScore: 100 }), null, "the threshold is the config's");

  const cut = inline("the build fails with this error", { chars: 300 })!;
  assert.ok(cut.cut && cut.text.length <= 300, `${cut.text.length} characters`);
  assert.ok(SKILLS.debugging.body.startsWith(cut.text.split("\n").slice(0, -1).join("\n")), "whole lines from the start");
  assert.match(cut.text, /node_skill “debugging”/);

  const mine: CatalogueSkill = { name: "Release notes style", source: "owner", id: "s1", description: "Short bullet points, newest first.", keywords: [], tools: [], priority: "p1", body: "Group changes by area.", text: "Group changes by area.\nNewest first." };
  assert.deepEqual(inline("use the release notes style for 0.9", {}, [...BUNDLED_SKILLS, mine]), { name: "Release notes style", source: "owner", text: "Group changes by area.\nNewest first.", cut: false });
  for (const skill of BUNDLED_SKILLS) assert.ok(skill.text!.length <= config.inline.chars, `${skill.name}'s guidance fits whole (${skill.text!.length})`);
});

test("node_skill reads a skill in full by its name, and refuses one that does not exist", async () => {
  const tool = skillTool({ prisma: {} as never, node: { userId: "owner" }, ownerOnly: false, lineage: { fromNonOwner: false } });
  const read = await tool.run({} as never, tool.input.parse({ name: "debugging" }));
  const data = read.data as { name: string; source: string; text: string };
  assert.equal(data.name, "debugging");
  assert.equal(data.source, "Ensemble");
  assert.equal(data.text, SKILLS.debugging.body);
  assert.equal(((await tool.run({} as never, { name: "“Verify before done”" })).data as { name: string }).name, "verify-before-done");
  await assert.rejects(tool.run({} as never, { name: "juggling" }), /There is no skill called “juggling”/);
  // A skill written for the coding agents a node starts is not the node's: not read by name, not listed.
  await assert.rejects(tool.run({} as never, { name: "web-research" }), (error: Error & { remedy?: string }) => {
    assert.match(error.message, /There is no skill called “web-research”/);
    assert.doesNotMatch(error.remedy ?? "", /web-research/);
    assert.match(error.remedy ?? "", /debugging/);
    return true;
  });
});

test("conversation turns offer the advanced browser and capture tools only for app or video work", () => {
  const tools = ["browser_open", "browser_screenshot", "web_task", "browser_tabs", "browser_close", ...ADVANCED_TOOLS].map((name) => ({ name }));
  const plain = tieredTools(tools, "send me a screenshot of the Google stock chart").map((tool) => tool.name);
  assert.deepEqual(plain, ["browser_open", "browser_screenshot", "web_task", "browser_tabs", "browser_close"]);
  // A popup a click opened, or "close it" after a live view: the tabs and closing are always there.
  for (const words of ["okay, close it", "the payment opened in a popup, use that tab"]) assert.deepEqual(tieredTools(tools, words).map((tool) => tool.name), plain, words);
  for (const words of ["test the sign-up page of my web app", "record a video of the demo", "check the console errors on localhost:3000", "what does the browser console say?", "capture_app_start {\"command\":\"npm start\"}"]) {
    assert.ok(wantsAdvancedTools(words), words);
    assert.equal(tieredTools(tools, words).length, tools.length, words);
  }
  for (const words of ["log in to my Azure console and check yesterday's resource usage", "compare PS5 prices in a table", "what are my medical records?"]) assert.ok(!wantsAdvancedTools(words), words);
  assert.ok(wantsAdvancedTools("and then?", ["browser_open", "capture_video"]), "the conversation's last tools stay");
});

test("the desktop, crew, session, terminal and maker tools come with their kind of work, a recent use or the node's situation", () => {
  const tools = ["browser_open", "computer_run", "node_session_start", "node_secret_request", "desktop_status", "desktop_act", "node_plan", "node_delegate", "node_session_adopt", "terminal_open", "live_view", "node_create", "node_routines"].map((name) => ({ name }));
  const names = (words: string, recent: string[] = [], situation: Parameters<typeof tieredTools>[3] = {}) => tieredTools(tools, words, recent, situation).map((tool) => tool.name);
  // Secrets are asked for and used by reference whatever the words ("I need STRIPE_KEY", "check my balance"): never tiered.
  const core = ["browser_open", "computer_run", "node_session_start", "node_secret_request"];
  // The eval's plain requests: none of them is sent these tools' descriptions.
  for (const words of [
    "What is the newest Node.js LTS release line, its latest version number, and the date its support ends? Cite your source with a link.",
    "Plan my day for today.",
    "Create three tasks for the launch: Book the venue, due Saturday 28 November. Then make a page called Launch checklist.",
    "Briefly compare SQLite and PostgreSQL for a small team's internal web app, and cite at least two sources.",
    "Find the official release date of Python 3.14 on the web and put it in the notes of my todo Draft the Q4 plan. Don't ask me anything.",
    "Write a one-page summary of the field trial report as a Markdown file and send the file here.",
  ])
    assert.deepEqual(names(words), core, words);
  for (const words of [
    "Open the Calculator app on my computer, compute 7 times 6 and send me a screenshot of it",
    "Record a short video of the Calculator app",
    "what is on my screen?",
    "take a screenshot",
    "open Figma",
    "close Slack",
    "is Spotify running?",
    "click the Save button in Photoshop",
    "check my Mac",
    "what is on my computer right now?",
  ])
    assert.ok(names(words).includes("desktop_act"), words);
  for (const words of ["Make me a new node.", "Please create a new crew."]) assert.ok(names(words).includes("node_create"), words);
  for (const words of ["Give this to my other node.", "Please create a new crew."]) assert.ok(names(words).includes("node_delegate"), words);
  assert.ok(!names("The Node.js docs say so.").includes("node_create"), "Node.js is no node");
  assert.ok(names("and then?", ["desktop_observe"]).includes("desktop_status"), "a recent desktop call keeps them");
  assert.ok(names("use desktop_act to press Enter").includes("desktop_act"), "a tool named in the words comes with its tier");
  assert.ok(names("ask @developer to fix the build").includes("node_plan"));
  assert.ok(names("hello", [], { crew: true }).includes("node_delegate"), "a crew's lead plans whatever the words");
  assert.ok(names("open a terminal and run htop").includes("terminal_open"));
  assert.ok(names("every morning send me the news").includes("node_routines"));
  assert.ok(names("adopt the Claude session I started").includes("node_session_adopt"));
  assert.ok(names("docs first after all", ["node_session_send"]).includes("node_session_adopt"), "a session the conversation just messaged keeps its other tools");
  assert.ok(!names("docs first after all", ["browser_open"]).includes("node_session_adopt"));
});

test("the research tools come with papers, a paper's code or licence, and stock quotes; a plain request is not sent them", () => {
  const research = ["hub_search_papers", "hub_paper_code", "hub_related_papers", "hub_github_repo", "hub_stock_quote"];
  const tools = ["computer_run", ...research].map((name) => ({ name }));
  const names = (words: string, recent: string[] = []) => tieredTools(tools, words, recent).map((tool) => tool.name);
  // The eval battery's research and stock messages (node-brain-lab eval-v2), and the ways people ask the same.
  for (const words of [
    "Find 3 papers on speculative decoding for LLMs first posted to arXiv in 2025 or 2026. For each: its title, its arXiv link, its official GitHub repository (or \"none\" if it has none), and one line on its idea.",
    "For the FlashAttention-3 paper: what is its official GitHub repository, what is that repository's license, and what are 2 closely related papers? Give a link for each paper and for the repository.",
    "What are the current price and today's % change for NVIDIA (NVDA) and Reliance Industries (RELIANCE.NS)? Give the source and the time of each quote. Quotes only: no investment advice.",
    "how is NSE:TCS doing today",
    "what's the Nvidia stock price?",
    "which licence does github.com/vllm-project/vllm have?",
    "any recent preprints on KV cache compression?",
  ])
    assert.deepEqual(names(words), tools.map((tool) => tool.name), words);
  for (const words of [
    "What is the newest Node.js LTS release line, its latest version number, and the date its support ends? Cite your source with a link.",
    "Plan my day for today.",
    "Briefly compare SQLite and PostgreSQL for a small team's internal web app, and cite at least two sources.",
    "What are the 3 biggest tech news stories today? One line each, each with a link to its source.",
    "In /tmp/textkit, add a function slugify(text) to textkit.py and run the tests.",
    // Words that only look like research: a white paper, a store's stock, a driver's licence, quotes from a meeting.
    "Draft a white paper on our pricing.",
    "Is the PS5 in stock at Croma?",
    "My driver's licence expires next month, remind me.",
    "Add some quotes from the meeting to the page.",
  ])
    assert.deepEqual(names(words), ["computer_run"], words);
  assert.ok(names("and then?", ["hub_search_papers"]).includes("hub_paper_code"), "a paper search just made keeps the others");
  assert.ok(names("use hub_stock_quote for AAPL").includes("hub_stock_quote"));
});

test("tool tiers are rules of the versioned context config: each decision says why, and an override changes them without a release", async () => {
  const { ContextConfig, contextConfigRef, DEFAULT_CONTEXT_CONFIG } = await import("../context/config.js");
  const tools = ["computer_run", "desktop_status", "node_plan", "terminal_open", "node_routines"].map((name) => ({ name }));
  const decided = (words: string, recent: string[] = [], situation = {}) => Object.fromEntries(chooseTiers(tools, words, recent, situation).tiers.map((row) => [row.tier, row.why]));
  assert.equal(decided("open Figma").desktop, "words");
  assert.equal(decided("use desktop_status please").desktop, "tool-name");
  assert.equal(decided("and then?", ["desktop_observe"]).desktop, "recent");
  assert.equal(decided("docs first after all", ["node_session_send"]).sessions, "recent", "a tier's `follows` used lately keeps it");
  assert.equal(decided("hello", [], { crew: true }).crew, "situation");
  assert.deepEqual(decided("hello"), { advanced: null, desktop: null, crew: null, sessions: null, terminal: null, maker: null, research: null, "deep-research": null });
  const custom = ContextConfig.parse({ tools: { tiers: [{ name: "desktop", tools: ["desktop_*"], words: ["\\bhello\\b"] }] } });
  assert.deepEqual(chooseTiers(tools, "hello", [], {}, custom.tools.tiers).kept.map((tool) => tool.name), tools.map((tool) => tool.name), "only the tiers the config names hold anything back");
  assert.notEqual(contextConfigRef(custom).hash, contextConfigRef(DEFAULT_CONTEXT_CONFIG).hash, "a turn's record names the rules it ran under");
  assert.equal(ContextConfig.safeParse({ tools: { tiers: [{ name: "x", tools: ["a"], words: ["(unclosed"] }] } }).success, false, "a rule that is no regular expression is refused");
});

test("research across several sources brings hub_deep_research alone; a quick fact does not", () => {
  const tools = ["computer_run", "hub_deep_research", "hub_search_papers", "hub_stock_quote"].map((name) => ({ name }));
  const names = (words: string) => tieredTools(tools, words, []).map((tool) => tool.name);
  for (const words of [
    "Team: the researcher finds 3 good sources on running small language models on phones; the writer writes a brief of about 150 words from them.",
    "Briefly compare SQLite and PostgreSQL for a small team's internal web app, and cite at least two sources.",
    "Do a deep dive on vector databases",
  ]) {
    assert.deepEqual(names(words), ["computer_run", "hub_deep_research"], words);
  }
  assert.deepEqual(names("What is the newest Node.js LTS release?"), ["computer_run"]);
  // Not research phrasing: slides, a form, a photo, a price check.
  for (const words of ["Make slides comparing the iPhone versus the Pixel", "Send the customer survey to the team", "Crop the landscape photo", "Compare these two prices for me", "What is the state of the art build?"]) {
    assert.deepEqual(names(words), ["computer_run"], words);
  }
});

test("the skills of a node's role are offered whatever the request says, first, and say whose they are", () => {
  const own = (id: string, name: string): CatalogueSkill => ({ name, source: "owner", id, description: `How I like ${name} done.`, keywords: [], tools: [], priority: "p1" });
  const theirs = [own("s1", "Release checklist"), own("s2", "Invoice style")];
  const role = [{ ...own("s2", "Invoice style"), role: "Bookkeeper" }, { ...own("s3", "Ledger rules"), role: "Bookkeeper" }];
  const skills = withRoleSkills(theirs, role);
  assert.deepEqual(skills.map((skill) => [skill.id, skill.role ?? null]), [["s1", null], ["s2", "Bookkeeper"], ["s3", "Bookkeeper"]], "marked once, the missing one added");
  const chosen = choose("what's the weather tomorrow", { skills: [...BUNDLED_SKILLS, ...skills] });
  const names = chosen.map((choice) => choice.skill.name);
  assert.deepEqual(names.slice(0, 2).sort(), ["Invoice style", "Ledger rules"]);
  assert.ok(!names.includes("Release checklist"), "the owner's other skills still need the request's words");
  assert.match(chosen[0]!.line, /\(your owner's skill, for your role Bookkeeper\)/);
});
