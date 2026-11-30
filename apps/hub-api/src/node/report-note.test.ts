/**
 * What a crew's lead is told when its plan ends and when a step is stuck (node/plans.ts reportNote,
 * replanNote), and what a step's node is told (stepNote): the final report's template (outcome first,
 * evidence, what is not verified, at most one decision or next step), "not verified" for work whose
 * evidence is recollection only or that no check covers, a re-plan turn that ends in silence, and a step
 * note that carries the worker's role, the owner's words and the crew.
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { PlanData, PlanStep } from "./plans.js";

// node/plans.ts loads the server's config, which wants a database address; these tests never use one.
process.env.DATABASE_URL ??= "postgresql://localhost/unused";
const { compilePacket } = await import("./packet.js");
const { replanNote, reportNote, stepNote, unverifiedSteps } = await import("./plans.js");

function step(over: Partial<PlanStep> & Pick<PlanStep, "id" | "kind">): PlanStep {
  return {
    nodeId: `node-${over.id}`,
    handle: over.id,
    name: over.id,
    executor: "node",
    brief: `Do ${over.id}.`,
    after: [],
    verifies: null,
    requirementIds: [],
    status: "done",
    held: false,
    heldBy: null,
    outcome: "done",
    attempt: 1,
    attempts: [{ n: 1, reason: "first", outcome: "done", summary: "Done.", startedAt: null, endedAt: null }],
    result: "Done.",
    progress: null,
    startedAt: null,
    endedAt: null,
    sessionId: null,
    ...over,
  };
}

function plan(steps: PlanStep[], over: Partial<PlanData> = {}): PlanData {
  return {
    type: "plan",
    version: 3,
    contract: 3,
    missionId: "m1",
    kind: "plan",
    leadNodeId: "lead",
    leadHandle: "techlead",
    leadTurnId: null,
    originRoomId: "room",
    originPrivate: false,
    status: "reporting",
    revision: 0,
    goal: "Build graphkit",
    constraints: {},
    requirements: [],
    deferred: [],
    steps,
    routine: null,
    ...over,
  };
}

const passed = (strength: "A" | "B" | "C" | undefined) => [{ n: 1, reason: "first" as const, outcome: "pass" as const, summary: "53 of 53 pass.", checks: [{ name: "python3 -m unittest", verdict: "pass" as const, ...(strength ? { strength } : {}) }], startedAt: null, endedAt: null }];

test("the report turn asks for the short report: outcome first, evidence, what is not verified, one decision or next step, no recap", () => {
  const note = reportNote(plan([step({ id: "coder", kind: "build" }), step({ id: "tester", kind: "verify", verifies: "coder", outcome: "pass", attempts: passed("A") })]));
  assert.match(note, /^Your plan has nothing left to run\. The steps:/);
  assert.match(note, /Write your owner the final report, in at most 5 lines/);
  assert.match(note, /First, the outcome in one sentence/);
  assert.match(note, /for a fix, also what was wrong \(the cause\)/, "a fix's report names its cause");
  assert.match(note, /Only if needed, one line: the one decision they must make, or one natural next step, never both\./);
  assert.match(note, /No step recap, no step ids, no tool, session or agent names/);
  assert.doesNotMatch(note, /Not verified|node_delegate|Tell your owner, in one message/);
  assert.equal(unverifiedSteps(plan([step({ id: "coder", kind: "build" }), step({ id: "tester", kind: "verify", verifies: "coder", outcome: "pass", attempts: passed("A") })])).length, 0);
});

test("the report says not verified when a step's evidence is recollection only, or no check covers a build", () => {
  const recalled = plan([step({ id: "coder", kind: "build" }), step({ id: "tester", kind: "verify", verifies: "coder", outcome: "pass", attempts: passed("C") })]);
  assert.deepEqual(unverifiedSteps(recalled).map((row) => row.id), ["tester"]);
  assert.match(reportNote(recalled), /Not verified \(say so in your report\):\n- @tester's verify: its evidence is recollection only/);
  assert.deepEqual(unverifiedSteps(plan([step({ id: "coder", kind: "build" })])).map((row) => row.id), ["coder"], "a build nobody checked");
  assert.match(reportNote(plan([step({ id: "coder", kind: "build" })])), /- @coder's build: no check covers it/);
  assert.deepEqual(unverifiedSteps(plan([step({ id: "coder", kind: "build", attempts: [{ ...passed("B")[0]!, outcome: "done" }] })])), [], "a build with its own checks of strength B");
  assert.deepEqual(unverifiedSteps(plan([step({ id: "scout", kind: "research" })])), [], "research without checks is not a build");
  assert.deepEqual(unverifiedSteps(plan([step({ id: "coder", kind: "build", supersededBy: "s9" })])), [], "a replaced step does not count");
});

test("when work did not finish, the lead repairs it with node_plan_revise or reports it, and a re-plan turn ends in silence", () => {
  const failed = plan([step({ id: "coder", kind: "build", status: "blocked", outcome: "blocked", result: "No folder." })]);
  const note = reportNote(failed);
  assert.match(note, /Some work did not finish\. To repair, redo or add work instead of reporting, call node_plan_revise/);
  assert.match(note, /Otherwise write your owner the final report/);
  const stuck = plan([step({ id: "coder", kind: "build", status: "blocked", outcome: "blocked", attempts: [{ n: 1, reason: "first", outcome: "blocked", summary: "No folder.", escalation: { replan: "t", why: "stuck" }, startedAt: null, endedAt: null }] })], { status: "replanning" });
  const replan = replanNote(stuck);
  assert.match(replan, /This is your re-plan turn/);
  assert.match(replan, /\nThen reply exactly \(no reply\)\.$/);
  assert.doesNotMatch(replan, /one line for your owner/);
});

test("a step's update carries the worker's role, the owner's words and the crew, from its packet", () => {
  const coder = step({ id: "coder", kind: "research", status: "working", outcome: "unknown", attempts: [{ n: 1, reason: "first", outcome: "unknown", summary: null, startedAt: null, endedAt: null }] });
  const data = plan([coder], { status: "running", ownerWords: { request: "Compare three vendors' prices.", at: "t", changes: [] } });
  const { header } = compilePacket(data, coder, "first", { ownerName: "Mira", node: { name: "Scout", handle: "coder", role: "researcher", charter: "You answer questions with sourced facts." }, roster: ["@techlead (lead)", "@coder (researcher)"] });
  const note = stepNote(data, coder, "first", header);
  assert.match(note, /Your role:\nYou answer questions with sourced facts\./);
  assert.match(note, /Your owner's words:\nWhat your owner asked, as written[^\n]*\n“Compare three vendors' prices\.”/);
  assert.match(note, /Crew: @techlead \(lead\); @coder \(researcher\), you\./);
  assert.ok(note.indexOf("Crew:") < note.indexOf("How a step works"), "before the step rules");
});

test("a step's update carries the crew's rules from its packet, and a build's update leaves the tester's tests to the tester", () => {
  const coder = step({ id: "s1", handle: "coder", nodeId: "coder", kind: "build", status: "working", outcome: "unknown", attempts: [{ n: 1, reason: "first", outcome: "unknown", summary: null, startedAt: null, endedAt: null }] });
  const tests = step({ id: "s2", handle: "tester", nodeId: "tester", kind: "build", tests: "spec", status: "working", outcome: "unknown" });
  const check = step({ id: "s3", handle: "tester", nodeId: "tester", kind: "verify", verifies: "s1", after: ["s1", "s2"], status: "waiting", outcome: "unknown" });
  const data = plan([coder, tests, check], { status: "running" });
  const { header } = compilePacket(data, coder, "first", { ownerName: "Mira", node: { name: "Coder", handle: "coder" }, crewRules: ["keep commits small", "never push"] });
  const note = stepNote(data, coder, "first", header);
  assert.match(note, /Crew rules:\nYour owner's standing rules for everyone in this crew[^\n]*\n- “keep commits small”\n- “never push”/);
  assert.match(note, /The tests for this work are @tester's \(step s2\)/);
  assert.match(stepNote(data, tests, "first", null), /You write the tests only: @coder builds the code in step s1/);
});

test("a reviewer's update carries the writing it reviews whole; a result too long for it is referenced with its hash, to read in full", () => {
  const links = ["https://example.org/one", "https://example.org/two", "https://example.org/three"];
  const brief = `${"The brief, in about 150 words. ".repeat(45)}\nSources:\n${links.map((link, index) => `${index + 1}. ${link}`).join("\n")}`;
  assert.ok(brief.length > 1_200 && brief.length < 2_000, String(brief.length));
  const writer = step({ id: "s2-ab12cd", handle: "writer", kind: "write", result: brief });
  const review = step({ id: "s3-ef34ab", handle: "reviewer", kind: "review", verifies: "s2-ab12cd", after: ["s2-ab12cd"], status: "working", outcome: "unknown", attempts: [{ n: 1, reason: "first", outcome: "unknown", summary: null, startedAt: null, endedAt: null }] });
  const note = stepNote(plan([writer, review], { status: "running" }), review, "first");
  for (const link of links) assert.ok(note.includes(link), `${link} reaches the reviewer`);
  // A retest of the review still has the writing in front of it.
  assert.ok(stepNote(plan([writer, { ...review, attempt: 2 }], { status: "running" }), { ...review, attempt: 2 }, "retest").includes(links[2]!));
  // Longer than an update carries: an excerpt, its size and hash, and the tool that reads it whole.
  const long = `${"x".repeat(6_000)} END`;
  const big = stepNote(plan([{ ...writer, result: long }, review], { status: "running" }), review, "first");
  assert.ok(!big.includes(" END"));
  assert.match(big, /6004 characters in all, sha256 [0-9a-f]{12}: read it whole with node_step_result \{step: "s2-ab12cd"\} before you judge or build on it/);
});

test("code-team-mini (finding 17): the report says plainly what did not run and why, and what could not be verified about how the work was made", () => {
  const tests = step({ id: "tester", kind: "build", attempts: [{ n: 1, reason: "first", outcome: "done", summary: "Tests written.", startedAt: "2026-11-30T04:37:58.000Z", endedAt: "2026-11-30T04:38:23.000Z" }] });
  const build = step({ id: "coder", kind: "build", after: ["tester"], attempts: [{ n: 1, reason: "first", outcome: "done", summary: "Built.", startedAt: "2026-11-30T04:38:24.000Z", endedAt: "2026-11-30T04:42:01.000Z" }] });
  const verify = step({
    id: "checker",
    kind: "verify",
    verifies: "coder",
    after: ["tester", "coder"],
    requirementIds: ["R1"],
    status: "blocked",
    outcome: "blocked",
    result: "Independent verification passed.",
    attempts: [{ n: 1, reason: "first", outcome: "blocked", summary: "Independent verification passed.", checks: [{ name: "json-behavior", verdict: "pass" }, { name: "spec-first", verdict: "blocked", detail: "No git history in the folder." }], startedAt: null, endedAt: null }],
  });
  const review = step({ id: "reviewer", kind: "review", verifies: "coder", after: ["checker"], requirementIds: ["R1"], status: "waiting", outcome: "unknown", held: true, heldBy: "checker", result: null, attempts: [] });
  const data = plan([tests, build, verify, review], {
    requirements: [{ id: "R1", text: "JSON flag", status: "in_progress", acceptance: [{ id: "spec-first", text: "The tester writes the tests before the coder changes the code", mandatory: true, proof: "record" }] }],
  });
  const note = reportNote(data, []);
  assert.match(note, /Did not run \(say so plainly in your report, with why\):\n- @reviewer's review: held by @checker's verify, which ended blocked/);
  assert.match(note, /How the work was made \(not a check of the work: report it as not verified unless the plan's record shows it\):/);
  assert.match(note, /- @checker could not check spec-first \(blocked\): No git history in the folder\./);
  assert.match(note, /- Not verified by a check, shown only by the plan's record: “The tester writes the tests before the coder changes the code”/);
  assert.match(note, /The plan's record: @tester's build 04:37:58 to 04:38:23 UTC, then @coder's build 04:38:24 to 04:42:01 UTC\./);
  assert.doesNotMatch(note, /contradicts/);
  const stopped = reportNote(data, [], "The plan stopped at its budget: 8 of 8 lead turns. Nothing more was started.");
  assert.match(stopped, /Did not run/);
  assert.match(stopped, /what failed or did not run, and why/);
});

test("review finding: a record check that failed says failed, its requirement is not accepted, and step times that contradict “written before” are named", async () => {
  const { ledger } = await import("./plans.js");
  // The coder's build started before the tester's tests were done.
  const tests = step({ id: "tester", kind: "build", attempts: [{ n: 1, reason: "first", outcome: "done", summary: "Tests written.", startedAt: "2026-11-30T04:37:58.000Z", endedAt: "2026-11-30T04:40:00.000Z" }] });
  const build = step({ id: "coder", kind: "build", attempts: [{ n: 1, reason: "first", outcome: "done", summary: "Built.", startedAt: "2026-11-30T04:38:10.000Z", endedAt: "2026-11-30T04:42:01.000Z" }] });
  const verify = step({
    id: "checker",
    kind: "verify",
    verifies: "coder",
    after: ["tester", "coder"],
    requirementIds: ["R1"],
    outcome: "pass",
    attempts: [{ n: 1, reason: "first", outcome: "pass", summary: "Checked.", checks: [{ id: "json", name: "json", verdict: "pass" }, { id: "spec-first", name: "spec-first", verdict: "fail", detail: "The code changed first." }], startedAt: null, endedAt: null }],
  });
  const acceptance = [
    { id: "json", text: "--json prints a JSON array", mandatory: true },
    { id: "spec-first", text: "The tester writes the tests before the coder changes the code", mandatory: true, proof: "record" as const },
  ];
  const data = plan([tests, build, verify], { requirements: [{ id: "R1", text: "JSON flag", status: "in_progress", acceptance }] });
  const note = reportNote(data, []);
  assert.match(note, /- @checker found spec-first failed: The code changed first\./);
  assert.doesNotMatch(note, /could not check spec-first/);
  assert.match(note, /The plan's record contradicts “The tester writes the tests before the coder changes the code”: @coder's build started 04:38:10 UTC, before @tester's build finished 04:40:00 UTC\./);
  const states = data.steps.map((row) => ({ ...row, position: 1, executor: "node", report: null, nudged: false, status: row.status as never }));
  assert.equal(ledger(data.requirements, [], states as never, true)[0]!.status, "failed", "a failed record check is not accepted");
  const passed = states.map((row) => (row.id === "checker" ? { ...row, attempts: [{ ...row.attempts[0]!, checks: [row.attempts[0]!.checks![0]!] }] } : row));
  assert.equal(ledger(data.requirements, [], passed as never, true)[0]!.status, "accepted");
});
