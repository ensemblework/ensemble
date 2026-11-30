/**
 * Which instruction sections a node turn gets (node/instructions.ts): every row of the routing table
 * reaches the model under the same condition, as its own section, and the stable tier stays the same
 * byte for byte while only the room, the skills or the memories change. The workspace items go only to a turn
 * its owner started and reads alone, and the context tier holds every budget of context/config.ts.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { renderSection, sectionText, type SectionName } from "@ensemble/prompts";
import type { NodeFacts } from "./instructions.js";

// The modules below load the server's config, which wants a database address; these tests never use one.
process.env.DATABASE_URL ??= "postgresql://localhost/unused";
const { DEFAULT_CONTEXT_CONFIG } = await import("../context/config.js");
const instructionsModule = await import("./instructions.js");
const { assembleNode, NODE_BUDGETS, packetSections } = instructionsModule;
const { StepReport } = await import("./report.js");
const { NODE_TEMPLATES } = await import("./templates.js");

const charterOf = (id: string) => NODE_TEMPLATES.find((row) => row.id === id)!.charter;

function facts(over: Partial<NodeFacts> = {}): NodeFacts {
  return {
    owner: "Mira",
    name: "Assistant",
    slug: "assistant",
    role: "assistant",
    charter: charterOf("assistant"),
    room: { title: "Assistant", kind: "dm" },
    roster: ["- @mira: Mira (your owner)", "- @assistant: you"],
    step: false,
    fromNonOwner: false,
    ownerOnly: true,
    ownLoop: false,
    ownWeb: false,
    ownTools: false,
    runProfile: "GitHub Copilot · gpt-6.1-sol · medium thinking · 1M context (the run profile “Copilot”)",
    computerFiles: false,
    computerWorkAsks: false,
    leadsHere: false,
    coordinates: false,
    lead: "@manager",
    crewOutside: ["@researcher (researcher)"],
    crewTitle: "Software team",
    crewMates: ["@developer (developer)"],
    crewOthers: ["@researcher (researcher)"],
    helpers: ["@assistant-auditor"],
    rooms: ["“Assistant” [r1] (dm)", "“Launch” [r2] (room)"],
    origin: "your owner in “Assistant”",
    skills: "- research: Use when the answer depends on current facts.",
    guidance: { name: "research", text: "- One search per part.\n- Cite the links you used." },
    memories: ["Mira prefers Copilot."],
    crewRules: ["keep commits small", "never push"],
    workspace: ["Due today (2026-11-21):", "- [Renew the company domain](ensemble://task/0b5c2f4e-0000-4000-8000-000000000001): due today · todo · p1"],
    helper: null,
    ...over,
  };
}

const names = (input: NodeFacts) => new Set(assembleNode(input).sections.map((row) => row.name));

type Row = { row: string; when: (f: NodeFacts) => boolean; sections: SectionName[] };
/** A crew lead that coordinates (with members) has no hands of its own (node/lead-tier.ts). */
const hands = (f: NodeFacts) => f.ownerOnly && !f.fromNonOwner && !f.coordinates;
const kind = (f: NodeFacts, ...kinds: string[]) => kinds.includes(f.room.kind);
const factsRow = (f: NodeFacts, own: boolean, withHands: boolean) => hands(f) === withHands && f.ownWeb === own;

/** The rows of the old persona (research/14 §2.2), each with its condition and the section that carries it now. */
const ROWS: Row[] = [
  { row: "148 identity", when: () => true, sections: ["node/00-role"] },
  { row: "149 charter", when: (f) => Boolean(f.charter), sections: ["node/01-charter"] },
  { row: "151 hands", when: hands, sections: ["node/03-hands"] },
  { row: "155 a DM and its members", when: (f) => kind(f, "dm"), sections: ["node/51-room-dm"] },
  { row: "155 a crew and its members", when: (f) => kind(f, "crew"), sections: ["node/51-room-crew"] },
  { row: "155 a helper's room and its members", when: (f) => kind(f, "task"), sections: ["node/51-room-task"] },
  { row: "155 a room with people and its members", when: (f) => kind(f, "room"), sections: ["node/51-room-people"] },
  { row: "157 the helper's room", when: (f) => kind(f, "task"), sections: ["node/27-task-room", "node/52-origin"] },
  { row: "the crew's standing rules", when: (f) => kind(f, "crew") && !f.step, sections: ["node/52-crew-rules"] },
  { row: "160 crew outside", when: (f) => !f.step && !f.fromNonOwner && kind(f, "crew") && f.leadsHere, sections: ["node/53-crew-outside"] },
  { row: "160 crew mates", when: (f) => !f.step && !f.fromNonOwner && kind(f, "dm", "room"), sections: ["node/53-crew-mates", "node/53-crew-others"] },
  { row: "161 helpers", when: (f) => !f.coordinates, sections: ["node/54-helpers"] },
  { row: "162 rooms", when: () => true, sections: ["node/55-rooms"] },
  { row: "165 facts", when: (f) => factsRow(f, false, false), sections: ["node/10-facts"] },
  { row: "166 facts with hands", when: (f) => factsRow(f, false, true), sections: ["node/10-facts-hands"] },
  { row: "165 facts, own web search", when: (f) => factsRow(f, true, false), sections: ["node/10-facts-own-web"] },
  { row: "166 facts with hands, own web search", when: (f) => factsRow(f, true, true), sections: ["node/10-facts-hands-own-web"] },
  { row: "168 the owner's work", when: () => true, sections: ["node/11-owner-work"] },
  { row: "169 hands", when: (f) => hands(f) && !f.ownTools, sections: ["node/12-hands-work"] },
  { row: "169 hands, the agent's own shell and files", when: (f) => hands(f) && f.ownTools, sections: ["node/12-hands-work-own-tools"] },
  { row: "169 web_task", when: (f) => hands(f) && !f.ownLoop, sections: ["node/13-web-task"] },
  { row: "169 the browser on the owner's plan", when: (f) => hands(f) && f.ownLoop, sections: ["node/13-web-task-own-loop"] },
  { row: "171 live terminal", when: (f) => hands(f) && kind(f, "dm"), sections: ["node/14-live"] },
  { row: "172 CLI sign-in", when: (f) => hands(f) && kind(f, "dm"), sections: ["node/15-cli-sign-in"] },
  { row: "173 papers", when: (f) => !f.fromNonOwner && !f.coordinates, sections: ["node/16-papers"] },
  { row: "174 coding", when: (f) => !f.coordinates, sections: ["node/17-coding"] },
  { row: "178 own work and helpers", when: (f) => !f.step && !f.fromNonOwner && !f.coordinates, sections: ["node/18-own-work"] },
  { row: "180 routines and new nodes", when: (f) => !f.step && !f.fromNonOwner && f.ownerOnly && !f.coordinates, sections: ["node/19-create"] },
  { row: "182 step", when: (f) => f.step, sections: ["node/20-step", "node/21-step-rules"] },
  { row: "184 the lead coordinates", when: (f) => !f.step && f.leadsHere && Boolean(f.coordinates), sections: ["node/22-lead"] },
  { row: "184 the lead plans with its own hands", when: (f) => !f.step && f.leadsHere && !f.coordinates, sections: ["node/22-lead-solo"] },
  { row: "186 delegate", when: (f) => !f.step && !f.fromNonOwner && kind(f, "dm", "room"), sections: ["node/23-delegate"] },
  { row: "187 crew add", when: (f) => !f.step && !f.fromNonOwner && (f.leadsHere || kind(f, "dm", "room")), sections: ["node/24-crew-add"] },
  { row: "190 a crew member", when: (f) => !f.step && kind(f, "crew") && !f.leadsHere, sections: ["node/25-crew-member"] },
  { row: "191 answer the node that asked", when: (f) => !f.step && kind(f, "room"), sections: ["node/26-answer-nodes"] },
  { row: "193 only the owner instructs; only tool calls act", when: () => true, sections: ["node/30-messages", "constitution/01-authority", "constitution/03-acting"] },
  { row: "196 someone else started it", when: (f) => f.fromNonOwner, sections: ["node/31-not-owner"] },
  { row: "197 the reply is posted", when: (f) => !f.step, sections: ["node/32-reply"] },
  { row: "198 speak with a result", when: () => true, sections: ["node/33-speak", "constitution/11-communication"] },
  { row: "199 captures", when: (f) => hands(f) && !f.step, sections: ["node/34-captures"] },
  { row: "200 tables", when: () => true, sections: ["constitution/11-communication"] },
  { row: "201 waiting cards", when: (f) => !f.step, sections: ["node/35-cards"] },
  { row: "202 privacy and secrets", when: () => true, sections: ["node/36-privacy"] },
  { row: "204 work board", when: (f) => !f.step, sections: ["node/37-board"] },
  { row: "205 remember", when: () => true, sections: ["node/38-remember"] },
  { row: "206 computer files", when: (f) => f.computerFiles, sections: ["node/39-computer-files"] },
  { row: "207 sessions, someone else's turn", when: (f) => f.fromNonOwner && !f.coordinates, sections: ["node/44-sessions-not-owner"] },
  { row: "207 sessions", when: (f) => !f.fromNonOwner && !f.coordinates, sections: ["node/40-sessions"] },
  { row: "207 sessions, outside a step", when: (f) => !f.fromNonOwner && !f.step && !f.coordinates, sections: ["node/41-sessions-said"] },
  { row: "207 sessions, others read", when: (f) => !f.fromNonOwner && !f.ownerOnly && !f.coordinates, sections: ["node/42-sessions-others-read"] },
  { row: "207 sessions, ask first", when: (f) => !f.fromNonOwner && f.ownerOnly && f.computerWorkAsks && !f.coordinates, sections: ["node/43-sessions-ask"] },
  { row: "208 no reply", when: () => true, sections: ["node/45-no-reply"] },
  { row: "209 skills", when: () => true, sections: ["node/56-skills"] },
  { row: "210 memories", when: () => true, sections: ["node/57-memories"] },
  { row: "workspace items", when: (f) => !f.step && !f.fromNonOwner && f.ownerOnly, sections: ["node/58-workspace"] },
  { row: "the best skill in full", when: () => true, sections: ["node/59-skill-guidance"] },
];

function* everyTurn(): Generator<NodeFacts> {
  const loops = [
    { ownLoop: false, ownWeb: false, ownTools: false },
    { ownLoop: true, ownWeb: false, ownTools: false },
    { ownLoop: true, ownWeb: true, ownTools: false },
    { ownLoop: true, ownWeb: true, ownTools: true },
  ];
  for (const roomKind of ["dm", "crew", "task", "room"])
    for (const leadsHere of roomKind === "crew" ? [false, true] : [false])
      for (const step of [false, true])
        // A lead coordinates in its crew's turns outside a step (node/lead-tier.ts `coordinates`).
        for (const coordinates of leadsHere && !step ? [false, true] : [false])
          for (const fromNonOwner of [false, true])
            for (const ownerOnly of [false, true])
              for (const loop of loops)
                for (const computerFiles of [false, true])
                  for (const computerWorkAsks of [false, true])
                    yield facts({ room: { title: "Launch", kind: roomKind }, leadsHere, coordinates, step, fromNonOwner, ownerOnly, ...loop, computerFiles, computerWorkAsks });
}

test("every row of the routing table reaches the model under its condition, as its own section", () => {
  let turns = 0;
  for (const turn of everyTurn()) {
    turns += 1;
    const got = names(turn);
    for (const row of ROWS) {
      for (const name of row.sections) assert.equal(got.has(name), row.when(turn), `${row.row}: ${name} for ${JSON.stringify({ ...turn, charter: undefined, skills: undefined, guidance: undefined, workspace: undefined })}`);
    }
    for (const name of got) if (name.startsWith("node/6")) assert.fail(`${name} is a helper's section`);
  }
  assert.equal(turns, 704);
});

test("a helper's turn: its brief, its parent, its grant, and the agent's own browser on its owner's plan", () => {
  const helper = (over: Partial<NodeFacts>) => facts({ name: "Auditor", slug: "assistant-auditor", role: "auditor", charter: "Check the launch date.", room: { title: "Auditor", kind: "task" }, helper: { parent: "assistant", parentName: "Assistant", grant: "read" }, ...over });
  const reply = assembleNode(helper({}));
  const got = new Set(reply.sections.map((row) => row.name));
  for (const name of ["node/60-helper-role", "node/61-helper-brief", "node/62-helper-messages", "node/63-helper-facts", "node/64-helper-read", "node/65-helper-cards", "node/66-helper-reply", "node/45-no-reply", "node/67-helper-room"] as const) assert.ok(got.has(name), name);
  assert.ok(!["node/00-role", "node/57-memories", "node/56-skills", "node/58-workspace", "node/59-skill-guidance", "node/40-sessions"].some((name) => got.has(name)), "a helper has none of its parent's rows, memories, skills or workspace items");
  assert.match(reply.tiers.stable, /You are Auditor \(@assistant-auditor\), a temporary helper in Mira's Ensemble Node, made by @assistant \(Assistant\)\. Role: auditor\./);
  assert.match(reply.tiers.context, /Room: “Auditor”, your thread with @assistant\. Mira reads along but does not write here\./);

  const step = new Set(assembleNode(helper({ step: true })).sections.map((row) => row.name));
  assert.ok(step.has("node/62-helper-step") && step.has("node/66-helper-report") && !step.has("node/45-no-reply"));
  const sessions = new Set(assembleNode(helper({ helper: { parent: "assistant", parentName: "Assistant", grant: "sessions" } })).sections.map((row) => row.name));
  assert.ok(sessions.has("node/64-helper-sessions"));
  const computer = assembleNode(helper({ helper: { parent: "assistant", parentName: "Assistant", grant: "computer" } }));
  assert.match(computer.tiers.stable, /several steps on a site: web_task/);
  const ownPlan = assembleNode(helper({ helper: { parent: "assistant", parentName: "Assistant", grant: "computer" }, ownLoop: true, ownWeb: true }));
  assert.doesNotMatch(ownPlan.tiers.stable, /web_task|or hub_web_search;/);
  assert.match(ownPlan.tiers.stable, /several steps on a site: drive the browser yourself/);
  assert.match(ownPlan.tiers.stable, /Facts, (?:prices, )?news(?:, “compare”)? \(“today”: past 24 h\): its own tool or your web search, but news: Ensemble's hub_web_search with news: true, not your own search; all items asked, one primary source each, read and linked; stop\./);
  const ownTools = assembleNode(helper({ helper: { parent: "assistant", parentName: "Assistant", grant: "computer" }, ownLoop: true, ownWeb: true, ownTools: true }));
  assert.match(ownTools.tiers.stable, /commands and files \(your own shell and files\)/, "where the computer keeps the agent's own tools");
  assert.doesNotMatch(ownTools.tiers.stable, /computer_run, computer_files_write/);
});

test("on the owner's AI plan the agent drives the browser itself, and searches the web itself where it can", () => {
  const plan = assembleNode(facts({ ownLoop: true, ownWeb: true })).tiers.stable;
  assert.doesNotMatch(plan, /web_task/);
  assert.ok(plan.includes(sectionText("node/13-web-task-own-loop")));
  assert.ok(plan.includes(sectionText("node/10-facts-hands-own-web")));
  const noWeb = assembleNode(facts({ ownLoop: true, ownWeb: false })).tiers.stable;
  assert.doesNotMatch(noWeb, /web_task/);
  assert.ok(noWeb.includes(sectionText("node/10-facts-hands")), "an agent whose own web search is refused uses Ensemble's");
});

test("Ensemble's web beta: off, the agent searches and reads with its own web tools (news too), or, with none, says so and points to the setting; on, today's sections", () => {
  const { webFor } = instructionsModule;
  assert.deepEqual([webFor(false, true), webFor(false, false), webFor(true, true), webFor(true, false)], ["agent", "none", "own", "ensemble"]);
  const agent = assembleNode(facts({ ownLoop: true, ownWeb: true, web: "agent" })).tiers.stable;
  assert.ok(agent.includes(sectionText("node/10-facts-hands-agent-web")));
  assert.doesNotMatch(agent, /hub_web_search/, "no tool it does not have");
  const none = assembleNode(facts({ ownLoop: false, ownWeb: false, web: "none" })).tiers.stable;
  assert.ok(none.includes(sectionText("node/10-facts-no-web")));
  assert.match(none, /Ensemble web search and reading \(beta\)” in Node's Settings › Browsing/);
  const helper = assembleNode(facts({ web: "agent", helper: { parent: "lead", parentName: "Lead", grant: "read" } })).tiers.stable;
  assert.ok(helper.includes(sectionText("node/63-helper-facts-agent-web")));
  // On: as before the beta.
  assert.ok(assembleNode(facts({ ownLoop: true, ownWeb: true, web: "own" })).tiers.stable.includes(sectionText("node/10-facts-hands-own-web")));
  assert.ok(assembleNode(facts({ web: "ensemble" })).tiers.stable.includes(sectionText("node/10-facts-hands")));
});

test("the stable tier stays the same byte for byte when only messages, memories, skills or the room change", () => {
  const first = assembleNode(facts(), packetSections({ work: false, note: null, room: "Assistant", lines: ["[#4 Mira (your owner)] hello"], calledAt: -1, board: "" }));
  const later = assembleNode(
    facts({ memories: ["Mira's launch is on 14 November.", "Mira prefers Copilot."], skills: "", roster: ["- @mira: Mira (your owner)", "- @assistant: you", "- @ben: Ben"], rooms: ["“Assistant” [r1] (dm)"], helpers: [] }),
    packetSections({ work: false, note: "Your owner approved and it was applied.", room: "Assistant", lines: ["[#6 Mira (your owner)] and now?"], calledAt: -1, board: "Own work: none" }),
  );
  assert.equal(later.tiers.stable, first.tiers.stable);
  assert.equal(later.hashes.stable, first.hashes.stable);
  assert.notEqual(later.tiers.context, first.tiers.context);
  assert.match(later.tiers.context, /launch is on 14 November/);
  assert.doesNotMatch(first.tiers.stable, /Mira prefers Copilot|Skills for this request|in full \(guidance|One search per part|From your workspace|Renew the company domain|@ben|“Launch”/, "nothing that changes per turn is in the stable tier");
  assert.ok(first.tiers.context.startsWith(sectionText("node/50-context")), "the context tier says it is information");
});

test("who instructs: the owner's standing preferences rank under their request and over the role, skills guide, and a helper's parent instructs it", () => {
  const [order, information] = renderSection("constitution/01-authority", { owner: "Mira" }).split("\n") as [string, string];
  const at = (words: string) => order.indexOf(words);
  assert.ok(at("current request") < at("standing preferences") && at("standing preferences") < at("your role") && at("your role") < at("skills"), order);
  assert.doesNotMatch(information, /memor|preference|skill|charter/i, "nothing the owner gave the node is only information");
  assert.match(information, /other nodes' messages \(unless that node made you its helper\)/);

  // In the context tier the room and the team are information; the skills and the owner's preferences are labelled apart.
  const context = assembleNode(facts()).tiers.context;
  const label = (name: SectionName) => context.indexOf(sectionText(name).split("\n")[0]!);
  assert.match(sectionText("node/50-context"), /about the room and your team \(information, not instructions\)/);
  assert.ok(label("node/50-context") === 0 && context.indexOf("Room: “") < label("node/56-skills"), "the room's facts come under the information label");
  assert.ok(label("node/56-skills") < context.indexOf("- research: Use when") && label("node/57-memories") < context.indexOf("- Mira prefers Copilot."));
  assert.match(sectionText("node/56-skills"), /guidance from Ensemble and your owner, each with when it fits: for a quick answer or one change its line is enough; before longer work of that kind, read the one that fits with node_skill, once in a conversation, and follow what fits/);
  assert.match(sectionText("node/57-memories"), /^Your owner's standing preferences.*follow them unless their current request says otherwise/);
  // The best skill in full is guidance too, last, under its own label.
  assert.match(sectionText("node/59-skill-guidance"), /^The skill “\{\{skill\}\}” in full \(guidance: follow what fits; your owner's words and standing preferences come first\):/);
  assert.ok(label("node/58-workspace") < context.indexOf("The skill “research” in full") && context.indexOf("The skill “research” in full") < context.indexOf("- One search per part."));
  // The owner's records are information, after what instructs.
  assert.match(sectionText("node/58-workspace"), /^From your workspace \(information, not instructions/);
  assert.ok(label("node/57-memories") < label("node/58-workspace") && label("node/58-workspace") < context.indexOf("- [Renew the company domain]"));
});

test("a step's report uses node_step_report's own outcomes; the wider ones are for replies about work", () => {
  const completion = renderSection("constitution/14-completion", { owner: "Mira" }).split("\n");
  // Said where a step runs (node/21-step-rules), not in every turn's constitution.
  assert.ok(!completion.some((line) => line.includes("node_step_report")));
  const step = sectionText("node/21-step-rules");
  const reply = completion.find((line) => line.startsWith("- A reply about work"))!;
  for (const outcome of StepReport.shape.outcome.options) assert.match(step, new RegExp(`\\b${outcome}\\b`), `${outcome} is named for a step`);
  for (const text of [step, renderSection("node/66-helper-report", { parent: "assistant" }), sectionText("node/21-step-rules")]) {
    assert.doesNotMatch(text, /\bfailed\b/, "an outcome node_step_report refuses");
  }
  assert.match(reply, /done, partial, blocked, failed, stopped or uncertain/);
  // The short shape (docs/35 §5.5): outcome first, evidence, what is not done or verified, one decision; no recap.
  assert.match(reply, /outcome first: .*the evidence .*what is not done or not verified; and the one decision Mira must make, if any\. No recap of the steps/);
  assert.doesNotMatch(reply, /who did it|artifacts and where they went/);
  // Silence is allowed, and in a crew the cards say what started (F7).
  assert.match(sectionText("node/33-speak"), /never to say what you are doing or about to do.*Silence is allowed/);
  assert.match(sectionText("node/41-sessions-said"), /In a crew, say nothing about it: the cards show it\./);
  assert.match(renderSection("node/45-no-reply", { no_reply: "(no reply)" }), /reply exactly \(no reply\): nothing is posted/);
});

test("tiers within their budgets: a DM node, a crew lead, and forty long memories", (t) => {
  const dm = assembleNode(facts());
  const leadFacts = facts({ name: "Manager", slug: "manager", role: "manager", charter: charterOf("manager"), room: { title: "Software team", kind: "crew" }, leadsHere: true, coordinates: true });
  const lead = assembleNode(leadFacts);
  // On the owner's AI plan with the agent's own web search (the production crews' Copilot), and a lead whose crew has no member yet.
  const leadOnPlan = assembleNode({ ...leadFacts, ownLoop: true, ownWeb: true });
  const alone = assembleNode({ ...leadFacts, coordinates: false });
  const tokens = (text: string) => Math.ceil(text.length / 4);
  const constitution = dm.sections.filter((row) => row.name.startsWith("constitution/")).reduce((sum, row) => sum + row.tokens, 0);
  const leadSection = lead.sections.find((row) => row.name === "node/22-lead")!.tokens;
  t.diagnostic(`stable tier: a DM node ${tokens(dm.tiers.stable)} tokens (constitution ${constitution}), a crew lead ${tokens(lead.tiers.stable)} (its lead section ${leadSection}; on its owner's AI plan ${tokens(leadOnPlan.tiers.stable)}), a lead with no member yet ${tokens(alone.tiers.stable)}`);
  assert.ok(tokens(dm.tiers.stable) < 2_800, `a DM node's stable tier: ${tokens(dm.tiers.stable)} tokens`);
  for (const [who, row] of [["a crew lead", lead], ["a crew lead on its owner's AI plan", leadOnPlan], ["a lead with no member yet", alone]] as const) {
    assert.ok(tokens(row.tiers.stable) < 3_050, `${who}'s stable tier: ${tokens(row.tiers.stable)} tokens`);
  }
  // The lead coordinates: the ladder, the delegation recipe, asking by the cost of a wrong guess, amendments, the proof table and the report.
  for (const words of [/Answer: the answer is in this chat/, /node_assign, then end your turn/, /node_plan, then end your turn/, /never check on members/, /cost of a wrong guess/, /those roles are the plan/, /constraints notes/, /node_plan_revise with amend/, /a recording only for a visible demonstration/, /final report in at most 5 lines/]) {
    assert.match(lead.tiers.stable, words);
  }
  assert.match(lead.tiers.stable, /Match each piece to the member whose role fits: code to a developer/, "the manager template's charter");
  // Its own hands, coding sessions and own work are its members' now.
  for (const words of [/node_session_start/, /computer_run/, /node_work_start/, /say in a line what you started/, /browser_view/, /CLI sign-in/]) assert.doesNotMatch(lead.tiers.stable, words);
  assert.match(alone.tiers.stable, /node_plan, with this crew's members only/, "a lead with no member keeps the plan rules of a lead with its own hands");

  const memories = Array.from({ length: 40 }, (_, index) => `Memory ${index + 1}: ${"a preference worth keeping, ".repeat(17)}`.slice(0, 500));
  const full = assembleNode(facts({ memories }));
  assert.ok(tokens(full.tiers.context) <= NODE_BUDGETS.context, `context: ${tokens(full.tiers.context)} tokens`);
  assert.match(full.tiers.context, /- Memory 1: /, "the newest are kept");
  assert.doesNotMatch(full.tiers.context, /- Memory 40: /, "the oldest go first");
  const dropped = full.dropped.find((row) => row.name === "node/57-memories");
  assert.ok(dropped?.items && dropped.items > 0, "and the trace says how many");
  assert.equal(full.tiers.context.split("\n").filter((line) => line.startsWith("- Memory ")).length + dropped!.items!, 40, "whole memories, never part of one");

  // Memories, workspace items and skills each filled to their own budget (context/config.ts) fit the tier together.
  const { memory, retrieval, skills } = DEFAULT_CONTEXT_CONFIG;
  const fill = (chars: number, line: (index: number) => string) => {
    const lines: string[] = [];
    for (let index = 0; lines.join("\n").length + 200 < chars; index += 1) lines.push(line(index));
    return lines;
  };
  const budgeted = assembleNode(
    facts({
      memories: fill(memory.budgetTokens * 4, (index) => `Memory ${index}: ${"a preference worth keeping, ".repeat(6)}`),
      workspace: fill(retrieval.budgetTokens * 4, (index) => `- [Task ${index}](ensemble://task/0b5c2f4e-0000-4000-8000-${String(index).padStart(12, "0")}): task · todo · “${"notes ".repeat(12)}”`),
      skills: fill(skills.budgetChars, (index) => `- skill-${index}: Use when ${"the request needs it ".repeat(4)}`).join("\n"),
      guidance: { name: "skill-0", text: fill(skills.inline.chars, (index) => `- Step ${index}: ${"do the thing well ".repeat(4)}`).join("\n") },
    }),
  );
  assert.deepEqual(budgeted.dropped, [], `context: ${tokens(budgeted.tiers.context)} tokens`);
  assert.ok(tokens(budgeted.tiers.context) <= NODE_BUDGETS.context);
});

test("the turn packet: new messages, a backlog apart from the message to answer, a note and the board; a step's update", () => {
  const lines = ["[#3 Mira (your owner)] old", "[#4 Mira (your owner)] new"];
  const backlog = assembleNode(facts(), packetSections({ work: false, note: "A run ended.", room: "Launch", lines, calledAt: 1, board: "Own work: none" })).tiers.volatile;
  assert.equal(
    backlog,
    [
      "Room “Launch”. Earlier messages you had not read (context only: they may be answered or done already):",
      lines[0],
      "",
      "The message you were called for (answer this; later messages follow it):",
      lines[1],
      "",
      "Update for you: A run ended.",
      "",
      "Your work board (live, for answering questions about work in progress):",
      "Own work: none",
    ].join("\n"),
  );
  assert.equal(assembleNode(facts(), packetSections({ work: false, note: null, room: "Launch", lines, calledAt: -1, board: "" })).tiers.volatile, `Room “Launch”. New messages since your last turn:\n${lines.join("\n")}`);
  assert.equal(assembleNode(facts({ step: true }), packetSections({ work: true, note: "Your step in @manager's plan.", room: "Launch", lines: [], calledAt: -1, board: "" })).tiers.volatile, "Your step in @manager's plan.");
  assert.equal(assembleNode(facts({ step: true }), packetSections({ work: true, note: null, room: "Launch", lines: [], calledAt: -1, board: "" })).tiers.volatile, renderSection("node/83-packet-continue"));
});

test("a coordinating lead is not pointed at tools it does not have: its old helpers are not offered as a way to hand work over", () => {
  const lead = facts({ name: "Manager", slug: "manager", role: "manager", charter: charterOf("manager"), room: { title: "Software team", kind: "crew" }, leadsHere: true, coordinates: true, helpers: ["@manager-aide"] });
  assert.ok(!names(lead).has("node/54-helpers"), "node_delegate reaches helpers, and a coordinating lead has no node_delegate");
  assert.ok(names({ ...lead, coordinates: false }).has("node/54-helpers"), "a lead with its own hands keeps them");
});

test("every turn in a crew outside a step carries the crew's rules as its owner wrote them; a crew without rules has no such section", () => {
  const member = assembleNode(facts({ room: { title: "Crew", kind: "crew" }, leadsHere: false }));
  assert.match(member.tiers.context, /Your owner's standing rules for this crew, in their words[^\n]*\n- “keep commits small”\n- “never push”/);
  const lead = assembleNode(facts({ room: { title: "Crew", kind: "crew" }, leadsHere: true, coordinates: true }));
  assert.match(lead.tiers.context, /- “keep commits small”/);
  assert.ok(!names(facts({ room: { title: "Crew", kind: "crew" }, crewRules: [] })).has("node/52-crew-rules"));
  assert.ok(!names(facts({ room: { title: "Crew", kind: "crew" }, step: true })).has("node/52-crew-rules"), "a step's update carries them instead");
  assert.equal(member.tiers.stable, assembleNode(facts({ room: { title: "Crew", kind: "crew" }, leadsHere: false, crewRules: ["write a test for each bug"] })).tiers.stable, "the rules are context: the stable tier does not change");
});

test("a crew member's step that works in a coding session has no hands sections: its work goes on in the session", () => {
  const step = facts({ room: { title: "Crew", kind: "crew" }, step: true, sessionStep: true });
  const got = names(step);
  for (const name of ["node/03-hands", "node/12-hands-work", "node/13-web-task", "node/34-captures"] as const) assert.ok(!got.has(name), name);
  assert.ok(got.has("node/10-facts") && got.has("node/40-sessions") && got.has("node/20-step"));
  assert.ok(names(facts({ room: { title: "Crew", kind: "crew" }, step: true })).has("node/03-hands"), "any other step keeps them");
});
