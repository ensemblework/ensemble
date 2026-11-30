import assert from "node:assert/strict";
import { test } from "node:test";
import { amendmentText, compilePacket, conflictsOf, contextLines, dispatchable, PACKET_FORMAT, PACKET_LIMIT, specTests, storedPacket } from "./packet.js";
import type { PlanData, PlanStep } from "./plans.js";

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
    status: "working",
    held: false,
    heldBy: null,
    outcome: "unknown",
    attempt: 1,
    attempts: [{ n: 1, reason: "first", outcome: "unknown", summary: null, startedAt: null, endedAt: null }],
    result: null,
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
    leadHandle: "lead",
    leadTurnId: null,
    originRoomId: "room",
    originPrivate: false,
    status: "running",
    revision: 0,
    goal: "Tables in node messages render safely",
    constraints: {
      folder: "~/ensemble-workspace/live-test",
      branch: "live-testing",
      publish: "push",
      environment: "testing",
      agent: "copilot-cli",
      model: "gpt-6.1-sol",
      effort: "medium",
      context: "long_context",
      notes: ["Webapp only: no CLI or native changes."],
    },
    requirements: [
      {
        id: "R1",
        text: "Markdown tables escape pipes in record titles",
        status: "in_progress",
        acceptance: [
          { id: "A1", text: "A title containing | stays in one cell", mandatory: true },
          { id: "A2", text: "Links in neighbouring cells still work", mandatory: true },
        ],
        evidence: ["screenshot"],
      },
    ],
    deferred: [],
    steps,
    routine: null,
    ...over,
  };
}

const who = {
  ownerName: "Akash",
  node: { name: "Builder", handle: "builder", role: "Writes code" },
  settings: { agent: "GitHub Copilot", model: "GPT 6.1 Sol", effort: "medium", context: "long_context" },
  planUrl: "https://node-test.ensemblework.com/r/room",
};

const count = (text: string, part: string) => text.split(part).length - 1;

test("a build packet says each constraint exactly once, settings as facts, and how to report", () => {
  const build = step({ id: "builder", kind: "build", requirementIds: ["R1"], brief: "Escape | in record titles when rendering Markdown tables in node messages." });
  const verify = step({ id: "tester", kind: "verify", verifies: "builder", after: ["builder"], requirementIds: ["R1"], status: "waiting" });
  const packet = compilePacket(plan([build, verify]), build, "first", who);
  for (const part of ["~/ensemble-workspace/live-test", "Branch: live-testing", "commit and push", "Environment: testing", "Webapp only: no CLI or native changes."]) {
    assert.equal(count(packet.prompt, part), 1, part);
  }
  // Agent settings are applied facts, said once, never as a constraint to check.
  assert.equal(count(packet.prompt, "GPT 6.1 Sol"), 1);
  assert.equal(count(packet.prompt, "gpt-6.1-sol"), 0);
  assert.match(packet.prompt, /do not check or change them/);
  assert.match(packet.prompt, /A1 \(must pass\): A title containing \| stays in one cell/);
  assert.match(packet.prompt, /Evidence to attach: screenshot/);
  assert.match(packet.prompt, /An independent check follows your work/);
  assert.match(packet.prompt, /report_result/);
  assert.match(packet.prompt, /check it with capture_check/, "captures are checked before they are named");
  assert.match(packet.prompt, /with the file's id in their evidence/);
  assert.match(packet.prompt, /\.ensemble\/result\.json/);
  assert.deepEqual(
    packet.sections.map((section) => section.name),
    ["Goal", "Your part", "Constraints", "Inputs", "Settings", "Who you are", "Report", "Task"],
  );
  assert.equal(packet.title, "Build: Escape | in record titles when rendering Markdown tables in node messages");
});

test("a check packet names the candidate it tests and says not to fix it", () => {
  const build = step({
    id: "builder",
    kind: "build",
    status: "done",
    outcome: "done",
    attempts: [{ n: 1, reason: "first", outcome: "done", summary: "Escaped pipes.", candidate: { branch: "live-testing", commit: "4ea13ef" }, startedAt: null, endedAt: null }],
  });
  const verify = step({ id: "tester", kind: "verify", verifies: "builder", after: ["builder"], requirementIds: ["R1"] });
  const packet = compilePacket(plan([build, verify]), verify, "first", who);
  assert.match(packet.prompt, /independently, at commit 4ea13ef on live-testing/);
  assert.match(packet.prompt, /Do not fix what you test/);
  assert.match(packet.prompt, /one check per acceptance criterion, named with its id/);
  assert.match(packet.prompt, /- @builder \(build, done\): Escaped pipes\. \[commit 4ea13ef on live-testing\]/);
  assert.equal(packet.title.startsWith("Check: "), true);
});

test("a repair packet carries the failing checks and the tested commit; a retest names the new candidate", () => {
  const failed = {
    n: 1,
    reason: "first" as const,
    outcome: "fail" as const,
    summary: "Titles with | break the table.",
    checks: [
      { id: "A1", name: "pipe stays in one cell", verdict: "fail" as const, detail: "the cell splits at |" },
      { id: "A2", name: "links work", verdict: "pass" as const },
    ],
    candidate: { commit: "4ea13ef" },
    startedAt: null,
    endedAt: null,
  };
  const build = step({
    id: "builder",
    kind: "build",
    attempt: 2,
    attempts: [
      { n: 1, reason: "first", outcome: "done", summary: "Escaped.", candidate: { commit: "4ea13ef" }, startedAt: null, endedAt: null },
      { n: 2, reason: "repair", outcome: "unknown", summary: null, forVerify: "tester", startedAt: null, endedAt: null },
    ],
  });
  const verify = step({ id: "tester", kind: "verify", verifies: "builder", after: ["builder"], requirementIds: ["R1"], status: "waiting", outcome: "fail", attempts: [failed] });
  const repair = compilePacket(plan([build, verify]), build, "repair", who);
  assert.match(repair.prompt, /FAILED\. This is attempt 2: fix only what failed/);
  assert.match(repair.prompt, /- FAIL A1 pipe stays in one cell: the cell splits at \|/);
  assert.doesNotMatch(repair.prompt, /PASS A2/);
  assert.match(repair.prompt, /Tested: commit 4ea13ef\./);
  assert.equal(repair.title.startsWith("Repair: "), true);

  const repaired = step({ ...build, status: "done", outcome: "done", attempts: [...build.attempts.slice(0, 1), { ...build.attempts[1]!, outcome: "done", candidate: { commit: "9b1c2d3" } }] });
  const retest = step({
    ...verify,
    status: "working",
    attempt: 2,
    attempts: [failed, { n: 2, reason: "retest", outcome: "unknown", summary: null, candidate: { commit: "9b1c2d3" }, startedAt: null, endedAt: null }],
  });
  const packet = compilePacket(plan([repaired, retest]), retest, "retest", who);
  assert.match(packet.prompt, /Check the new candidate: commit 9b1c2d3/);
  assert.match(packet.prompt, /What failed last time:\n- FAIL A1/);
});

test("a packet stays within the limit: earlier results go first, constraints and report rules stay", () => {
  const before = Array.from({ length: 12 }, (_, index) =>
    step({ id: `s${index}`, kind: "research", status: "done", outcome: "done", result: "x".repeat(2000), attempts: [{ n: 1, reason: "first", outcome: "done", summary: "y".repeat(2000), startedAt: null, endedAt: null }] }),
  );
  const build = step({ id: "builder", kind: "build", after: before.map((row) => row.id), brief: "z".repeat(1500) });
  const packet = compilePacket(plan([...before, build]), build, "first", who);
  assert.ok(packet.prompt.length <= PACKET_LIMIT, String(packet.prompt.length));
  assert.match(packet.prompt, /Branch: live-testing/);
  assert.match(packet.prompt, /report_result/);
  assert.match(packet.prompt, /The whole plan, with every step's report: https:\/\/node-test/);
  assert.ok(packet.prompt.includes("z".repeat(1500)), "the step's own part is kept whole");
});

test("only building, checking what was built, and writing files where the mission names them go straight to an agent", () => {
  const build = step({ id: "b", kind: "build" });
  const research = step({ id: "r", kind: "research" });
  const write = step({ id: "w", kind: "write" });
  const checkBuild = step({ id: "v", kind: "verify", verifies: "b" });
  const checkResearch = step({ id: "v2", kind: "verify", verifies: "r" });
  const own = step({ id: "o", kind: "build", executor: "self" });
  const onComputer = plan([build, research, write, checkBuild, checkResearch, own]);
  const nowhere = plan([build, research, write, checkBuild, checkResearch, own], { constraints: {} });
  assert.equal(dispatchable(onComputer, build, "first"), true);
  assert.equal(dispatchable(nowhere, build, "first"), false, "with no folder or repository its node decides where");
  assert.equal(dispatchable(plan([build], { constraints: { computer: "Laptop" } }), build, "first"), false);
  assert.equal(dispatchable(plan([build], { constraints: { repos: ["ensemblework/ensemble"] } }), build, "first"), true);
  assert.equal(dispatchable(onComputer, build, "repair"), true);
  assert.equal(dispatchable(onComputer, build, "nudge"), false);
  assert.equal(dispatchable(onComputer, research, "first"), false);
  assert.equal(dispatchable(onComputer, write, "first"), true);
  assert.equal(dispatchable(nowhere, write, "first"), false);
  assert.equal(dispatchable(onComputer, checkBuild, "retest"), true);
  assert.equal(dispatchable(onComputer, checkResearch, "first"), false);
  assert.equal(dispatchable(onComputer, own, "first"), false);
  assert.equal(dispatchable(plan([build], { contract: 1 }), build, "first"), false);
});

test("a packet's header is versioned and hashed, and the prompt carries it after the body", () => {
  const build = step({ id: "builder", kind: "build", requirementIds: ["R1"] });
  const verify = step({ id: "tester", kind: "verify", verifies: "builder", after: ["builder"], requirementIds: ["R1"], status: "waiting" });
  const data = plan([build, verify], { leadTurnId: "turn-1" });
  const artifacts = [{ ref: "docs/spec.md", label: "the spec", hash: "aaaa1111", at: "2026-01-01T00:00:00.000Z" }];
  const packet = compilePacket(data, build, "first", { ...who, artifacts });
  const header = packet.header;
  assert.equal(header.format, PACKET_FORMAT);
  assert.equal(header.packetVersion, 1);
  assert.equal(header.taskId, "m1/builder");
  assert.equal(header.parentTaskId, "m1");
  assert.deepEqual(header.origin, { kind: "message", id: "turn-1" });
  assert.deepEqual(header.acceptance.map((item) => item.id), ["A1", "A2"]);
  assert.deepEqual(header.artifacts, [{ ref: "docs/spec.md", label: "the spec", hash: "aaaa1111", authoritative: true }]);
  assert.deepEqual(header.returnChannel, { roomId: "room", private: false });
  assert.equal(header.amendmentOf, null);
  assert.match(header.hash, /^[0-9a-f]{64}$/);
  assert.match(header.instructionVersion, /^[0-9a-f]{16}$/);
  // The prompt ends with the header's identity, never repeating what the body says.
  const block = /```json ensemble-task\n(.+)\n```$/.exec(packet.prompt);
  assert.ok(block, "the header block closes the prompt");
  const embedded = JSON.parse(block[1]!) as Record<string, unknown>;
  assert.equal(embedded.hash, header.hash);
  assert.equal(embedded.packetVersion, 1);
  assert.equal("constraints" in embedded || "target" in embedded || "provider" in embedded, false);
  assert.deepEqual(compilePacket(data, build, "first", { ...who, artifacts }).header.hash, header.hash, "the same packet hashes the same");
  assert.deepEqual(storedPacket({ header, title: packet.title, prompt: packet.prompt })?.header.hash, header.hash);
  assert.equal(storedPacket({ prompt: "old" }), null);
});

test("a later version names what changed and what stays, from the headers alone", () => {
  const build = step({ id: "builder", kind: "build", requirementIds: ["R1"] });
  const first = compilePacket(plan([build]), build, "first", { ...who, artifacts: [{ ref: "docs/spec.md", hash: "aaaa1111", at: "t" }] });
  const amended = step({ ...build, attempt: 2, attempts: [...build.attempts, { n: 2, reason: "amend", outcome: "unknown", summary: null, startedAt: null, endedAt: null }] });
  const data = plan([amended], {
    constraints: { ...plan([]).constraints, branch: "release" },
    requirements: [{ ...plan([]).requirements[0]!, acceptance: [{ id: "A1", text: "A title containing | stays in one cell", mandatory: true }, { id: "A3", text: "Tables scroll on phones", mandatory: true, proof: "browser" }] }],
  });
  const second = compilePacket(data, amended, "amend", { ...who, artifacts: [{ ref: "docs/spec.md", hash: "bbbb2222", at: "t" }], previous: first.header });
  const { header } = second;
  assert.equal(header.packetVersion, 2);
  assert.equal(header.amendmentOf, "m1/builder@v1");
  const changes = header.amendment!.changes.join("\n");
  assert.match(changes, /Attempt 2: an update/);
  assert.match(changes, /Constraint changed: Branch: release\. \(was: Branch: live-testing\.\)/);
  assert.match(changes, /New acceptance criterion A3 \(must pass; proof: browser\): Tables scroll on phones/);
  assert.match(changes, /Acceptance criterion A2 no longer applies/);
  assert.match(changes, /docs\/spec\.md changed: aaaa1111 is now bbbb2222/);
  const keeps = header.amendment!.keeps.join("; ");
  assert.match(keeps, /your part/);
  assert.match(keeps, /acceptance A1/);
  assert.match(keeps, /constraints \(Where, Environment, Publish/);
  assert.match(second.prompt, /^## Changes\nThis is version 2 of this task\. Since version 1:/);
  assert.notEqual(header.hash, first.header.hash);
});

test("an artifact or a checked candidate that changed after the packet named it is a conflict", () => {
  const build = step({ id: "builder", kind: "build", status: "done", outcome: "done", attempts: [{ n: 1, reason: "first", outcome: "done", summary: "Built.", candidate: { commit: "4ea13ef" }, startedAt: null, endedAt: null }] });
  const review = step({ id: "reviewer", kind: "review", verifies: "builder", after: ["builder"], requirementIds: ["R1"] });
  const registry = [{ ref: "docs/spec.md", hash: "aaaa1111", at: "t" }];
  const { header } = compilePacket(plan([build, review]), review, "first", { ...who, artifacts: registry });
  assert.deepEqual(conflictsOf(header, registry, plan([build, review]), "now"), [], "nothing changed");
  const rebuilt = step({ ...build, attempts: [...build.attempts, { n: 2, reason: "retry", outcome: "done", summary: "Again.", candidate: { commit: "9b1c2d3" }, startedAt: null, endedAt: null }] });
  const conflicts = conflictsOf(header, [{ ref: "docs/spec.md", hash: "cccc3333", at: "t" }], plan([rebuilt, review]), "now");
  assert.deepEqual(
    conflicts.map((row) => [row.ref, row.was, row.now]),
    [
      ["docs/spec.md", "aaaa1111", "cccc3333"],
      ["candidate:builder", "4ea13ef", "9b1c2d3"],
    ],
  );
  assert.deepEqual(conflictsOf(header, registry, plan([step({ ...build, attempts: [{ ...build.attempts[0]!, candidate: { commit: "4ea13ef0c0ffee" } }] }), review]), "now"), [], "a short commit is its long form");
});

test("a review packet lists the acceptance ids it judges with their proof, the candidate and the commands to run again", () => {
  const build = step({
    id: "builder",
    kind: "build",
    status: "done",
    outcome: "done",
    attempts: [
      {
        n: 1,
        reason: "first",
        outcome: "done",
        summary: "Built.",
        candidate: { commit: "4ea13ef", branch: "live-testing" },
        checks: [{ name: "unit tests", verdict: "pass", rerun: { command: "pnpm test", expects: "exit_0" } }],
        startedAt: null,
        endedAt: null,
      },
    ],
  });
  const review = step({ id: "reviewer", kind: "review", verifies: "builder", after: ["builder"], requirementIds: ["R1"], acceptanceIds: ["A2"] });
  const data = plan([build, review], { requirements: [{ ...plan([]).requirements[0]!, acceptance: [{ id: "A1", text: "A title containing | stays in one cell", mandatory: true }, { id: "A2", text: "Links in neighbouring cells still work", mandatory: true, proof: "browser" }] }] });
  const packet = compilePacket(data, review, "first", who);
  assert.equal(packet.title.startsWith("Review: "), true);
  assert.match(packet.prompt, /You review @builder's build independently, at commit 4ea13ef on live-testing\. Its builder's report and green tests are input, not proof\./);
  assert.match(packet.prompt, /- A2 \(must pass; proof: browser\): Links in neighbouring cells still work/);
  assert.doesNotMatch(packet.prompt, /- A1 /, "only the criteria it judges");
  assert.match(packet.prompt, /- `pnpm test`, expecting exit 0 \(unit tests, from @builder\)/);
  assert.match(packet.prompt, /A pass rests on evidence of strength A or B/);
  assert.deepEqual(packet.header.acceptance.map((item) => item.id), ["A2"]);
  assert.deepEqual(packet.header.artifacts, [{ ref: "candidate:builder", label: "@builder's build", hash: "4ea13ef", authoritative: true }]);
  assert.ok(packet.prompt.length <= PACKET_LIMIT);
  assert.equal(dispatchable(data, review, "first"), true);
});

test("a packet for a computer that takes only the first report format leaves the newer fields out and says so in its header", () => {
  const build = step({ id: "builder", kind: "build", status: "done", outcome: "done", attempts: [{ n: 1, reason: "first", outcome: "done", summary: "Built.", candidate: { commit: "4ea13ef" }, startedAt: null, endedAt: null }] });
  const review = step({ id: "reviewer", kind: "review", verifies: "builder", after: ["builder"], requirementIds: ["R1"] });
  const data = plan([build, review]);
  const current = compilePacket(data, review, "first", who);
  const older = compilePacket(data, review, "first", { ...who, reports: 1 });
  assert.equal(current.header.reportVersion, 2);
  assert.equal(older.header.reportVersion, 1);
  assert.match(current.prompt, /strength/);
  for (const word of [/strength/, /remaining/, /ownerDecision/, /provenance/, /\bpartial\b/, /\buncertain\b/]) assert.doesNotMatch(older.prompt, word);
  assert.match(older.prompt, /outcome: done \(you built or wrote it\), pass or fail \(you checked something\), or blocked/);
  assert.match(older.prompt, /Report one check for every acceptance criterion listed, named with its id/);
  assert.notEqual(older.header.instructionVersion, current.header.instructionVersion);
});

test("a crew packet carries the worker's role, the owner's own words and the crew in one line; a change after it began is its owner's change, verbatim", () => {
  const charter = "You check someone else's work against its acceptance criteria, independently.\n- Write tests from the spec and your owner's words, not from the code.";
  const crew = { ...who, node: { ...who.node, handle: "tester", role: "tester", charter }, roster: ["@lead (lead)", "@coder (developer)", "@tester (tester)", "@reviewer (reviewer)"] };
  const request = "Build graphkit. Roles: @tester writes tests from this spec (not from the code) and sends failures to the coder.";
  const test1 = step({ id: "tester", kind: "build", requirementIds: ["R1"], brief: "Write tests/test_graph.py from the spec." });
  const data = plan([test1], { ownerWords: { request, at: "t0", changes: [] } });
  const first = compilePacket(data, test1, "first", crew);
  assert.deepEqual(
    first.sections.map((section) => section.name),
    ["Goal", "Your part", "The owner's words", "Constraints", "Inputs", "Settings", "Who you are", "Your role", "Crew", "Report", "Task"],
  );
  assert.match(first.prompt, /## The owner's words\nWhat your owner asked, as written[^\n]*\n“Build graphkit\. Roles: @tester writes tests from this spec \(not from the code\)/);
  assert.match(first.prompt, /## Your role\nYou check someone else's work/);
  assert.match(first.prompt, /## Crew\n@lead \(lead\); @coder \(developer\); @tester \(tester\), you; @reviewer \(reviewer\)\. Your lead coordinates/);
  assert.deepEqual(first.header.owner, { request, changes: [], base: 0, times: [], seen: null });
  assert.equal(first.header.charter, charter);
  assert.ok(first.prompt.length <= PACKET_LIMIT);

  // The owner changes the rules while the step works: the next version names the change and quotes it.
  const change = "Change of plan: every traversal must visit neighbours in ascending order.";
  const amended = plan([test1], { ownerWords: { request, at: "t0", changes: [{ text: change, at: "t1", steps: [] }] } });
  const second = compilePacket(amended, test1, "amend", { ...crew, previous: first.header });
  assert.equal(second.header.packetVersion, 2);
  assert.match(second.header.amendment!.changes.join("\n"), /Your owner changed what they asked for \(their words are under “Owner's change”\)/);
  assert.deepEqual(second.header.owner, { request, changes: [change], base: 0, times: ["t1"], seen: null });
  assert.match(second.prompt, /## Owner's change\nYour owner changed what they asked for after your part was first given\. Their words, as written:\n“Change of plan: every traversal must visit neighbours in ascending order\.”/);
  assert.doesNotMatch(second.prompt.split("## The owner's words")[1]!, /Change of plan/, "the change is said once, as the owner's change");
  const text = amendmentText(second.header);
  assert.match(text, /^## Changes\nThis is version 2 of this task\. Since version 1:/);
  assert.match(text, /## Owner's change\nYour owner changed what they asked for/);
  assert.match(text, /“Change of plan: every traversal must visit neighbours in ascending order\.”/);
  assert.match(text, /report_result/);
  // A step that starts after the change has it among the owner's words from its first version.
  const later = compilePacket(amended, step({ id: "reviewer", kind: "build", brief: "Review." }), "first", crew);
  assert.match(later.prompt, /## The owner's words[\s\S]*Then they changed it:\n“Change of plan/);
  assert.doesNotMatch(later.prompt, /## Owner's change/);
  // A step's node gets the same in its update.
  const lines = contextLines(second.header, "tester").join("\n");
  assert.match(lines, /^Your role:\nYou check someone else's work/);
  assert.match(lines, /Your owner's words:\nWhat your owner asked, as written/);
  assert.match(lines, /Crew: @lead \(lead\); .*@tester \(tester\), you/);
});

test("a packet with the owner's words, a role and a crew still fits: they shrink before the step's own part", () => {
  const long = { ...who, node: { ...who.node, charter: "c".repeat(1_000) }, roster: Array.from({ length: 8 }, (_, index) => `@member-${index} (developer)`) };
  const build = step({ id: "builder", kind: "build", brief: "z".repeat(1_500) });
  const before = Array.from({ length: 6 }, (_, index) => step({ id: `s${index}`, kind: "research", status: "done", outcome: "done", attempts: [{ n: 1, reason: "first", outcome: "done", summary: "y".repeat(1_500), startedAt: null, endedAt: null }] }));
  const data = plan([...before, { ...build, after: before.map((row) => row.id) }], { ownerWords: { request: "r".repeat(4_000), at: "t", changes: [{ text: "q".repeat(2_000), at: "t", steps: [] }] } });
  const packet = compilePacket(data, data.steps.at(-1)!, "first", long);
  assert.ok(packet.prompt.length <= PACKET_LIMIT, String(packet.prompt.length));
  assert.ok(packet.prompt.includes("z".repeat(1_500)), "the step's own part is kept whole");
  assert.match(packet.prompt, /report_result/);
});

test("a long owner's change, or one past the twentieth, still reaches a working step: changes are known by when they were sent, not by position", () => {
  const crew = { ...who, node: { ...who.node, handle: "tester", role: "tester" }, roster: ["@lead (lead)", "@tester (tester)"] };
  const test1 = step({ id: "tester", kind: "build", requirementIds: ["R1"], brief: "Write the tests." });
  const at = (n: number) => `2026-11-01T10:${String(n).padStart(2, "0")}:00.000Z`;
  const short = Array.from({ length: 4 }, (_, index) => ({ text: `Change ${index + 1}: keep it short.`, at: at(index + 1), steps: [] }));
  const first = compilePacket(plan([test1], { ownerWords: { request: "Build graphkit.", at: at(0), changes: short } }), test1, "first", crew);
  // A long change: bounding keeps it (cut) and drops the older ones, so it is the only change shown.
  const long = { text: `Rewrite the API: ${"every function takes a graph and returns a new one, never mutating it. ".repeat(20)}`, at: at(5), steps: [] };
  const second = compilePacket(plan([test1], { ownerWords: { request: "Build graphkit.", at: at(0), changes: [...short, long] } }), test1, "amend", { ...crew, previous: first.header });
  assert.match(amendmentText(second.header), /## Owner's change\n[^\n]*\n“Rewrite the API: every function takes a graph/);
  assert.match(second.header.amendment!.changes.join("\n"), /Your owner changed what they asked for/);
  // Twenty changes stored, then one more: the oldest is dropped, the new one is the owner's change.
  const twenty = Array.from({ length: 20 }, (_, index) => ({ text: `c${index + 1}`, at: at(index + 1), steps: [] }));
  const before = compilePacket(plan([test1], { ownerWords: { request: "Build graphkit.", at: at(0), changes: twenty } }), test1, "first", crew);
  const after = compilePacket(plan([test1], { ownerWords: { request: "Build graphkit.", at: at(0), changes: [...twenty.slice(1), { text: "c21: and add a CLI.", at: at(30), steps: [] }] } }), test1, "amend", { ...crew, previous: before.header });
  const fresh = amendmentText(after.header);
  assert.match(fresh, /“c21: and add a CLI\.”/);
  assert.doesNotMatch(fresh, /“c20”/, "what the first version had is not the owner's change");
});

test("however many of the owner's words a packet may carry, the owner's change shrinks before the report rules are ever cut", () => {
  const roomy = { ...who, ownerWordsChars: 6_000, node: { ...who.node, charter: "c".repeat(800) }, roster: ["@lead (lead)", "@builder (developer)"] };
  const build = step({ id: "builder", kind: "build", requirementIds: ["R1"], brief: "z".repeat(1_500) });
  const request = { request: "r".repeat(4_000), at: "2026-11-01T10:00:00.000Z" };
  const first = compilePacket(plan([build], { ownerWords: { ...request, changes: [] } }), build, "first", roomy);
  const changed = plan([build], { ownerWords: { ...request, changes: [{ text: "q".repeat(2_000), at: "2026-11-01T10:05:00.000Z", steps: [] }] } });
  const second = compilePacket(changed, build, "amend", { ...roomy, previous: first.header });
  assert.ok(second.prompt.length <= PACKET_LIMIT, String(second.prompt.length));
  const report = compilePacket(plan([build]), build, "first", who).sections.find((section) => section.name === "Report")!.text;
  assert.ok(second.prompt.includes(report.trim()), "the report rules are whole");
  const change = second.sections.find((section) => section.name === "Owner's change")!.text;
  assert.ok(change.length <= 1_700, String(change.length));
  assert.match(change, /“q{200}/, "the owner's change is still there, shortened");
  assert.ok(amendmentText(second.header).includes("q".repeat(200)));
});

test("a packet stored before changes carried their times does not announce the changes it already had", () => {
  const crew = { ...who, node: { ...who.node, handle: "tester", role: "tester" }, roster: ["@lead (lead)", "@tester (tester)"] };
  const test1 = step({ id: "tester", kind: "build", requirementIds: ["R1"], brief: "Write the tests." });
  const at = (n: number) => `2026-11-01T10:0${n}:00.000Z`;
  const first = compilePacket(plan([test1], { ownerWords: { request: "Build graphkit.", at: at(0), changes: [{ text: "Ascending order.", at: at(1), steps: [] }] } }), test1, "first", crew);
  // As stored before: the changes and how many it had, no times.
  const { times: _times, seen: _seen, ...older } = first.header.owner!;
  const previous = { ...first.header, owner: older };
  const same = compilePacket(plan([test1], { ownerWords: { request: "Build graphkit.", at: at(0), changes: [{ text: "Ascending order.", at: at(1), steps: [] }] } }), test1, "retry", { ...crew, previous });
  assert.doesNotMatch(same.prompt, /## Owner's change/, "nothing new");
  const later = compilePacket(plan([test1], { ownerWords: { request: "Build graphkit.", at: at(0), changes: [{ text: "Ascending order.", at: at(1), steps: [] }, { text: "Add a CLI.", at: at(2), steps: [] }] } }), test1, "amend", { ...crew, previous });
  const change = later.sections.find((section) => section.name === "Owner's change")!.text;
  assert.match(change, /“Add a CLI\.”/);
  assert.doesNotMatch(change, /Ascending order/);
});

test("a crew's standing rules ride in every packet as the owner wrote them; a packet without any hashes as it did", () => {
  const rules = ["keep commits small", "run the tests before saying done", "never push"];
  const crew = { ...who, node: { ...who.node, handle: "coder", role: "developer" }, roster: ["@lead (lead)", "@coder (developer)"] };
  const build = step({ id: "coder", kind: "build", requirementIds: ["R1"], brief: "Build textstats.py." });
  const data = plan([build], { ownerWords: { request: "In the textstats folder, build textstats.py.", at: "t0", changes: [] } });
  const plain = compilePacket(data, build, "first", crew);
  assert.equal("rules" in plain.header, false, "no rules: the header has no field for them");
  assert.equal(compilePacket(data, build, "first", { ...crew, crewRules: [] }).header.hash, plain.header.hash, "an empty list changes nothing");
  const ruled = compilePacket(data, build, "first", { ...crew, crewRules: rules });
  assert.deepEqual(ruled.header.rules, rules);
  assert.deepEqual(
    ruled.sections.map((section) => section.name),
    ["Goal", "Your part", "The owner's words", "Crew rules", "Constraints", "Inputs", "Settings", "Who you are", "Crew", "Report", "Task"],
  );
  assert.match(ruled.prompt, /## Crew rules\nYour owner's standing rules for everyone in this crew, in their words[^\n]*\n- “keep commits small”\n- “run the tests before saying done”\n- “never push”/);
  assert.equal(compilePacket(data, build, "first", { ...crew, crewRules: [...rules] }).header.hash, ruled.header.hash, "the same rules hash the same");
  assert.notEqual(ruled.header.hash, plain.header.hash);
  assert.notEqual(compilePacket(data, build, "first", { ...crew, crewRules: rules.slice(0, 2) }).header.hash, ruled.header.hash);
  // The step's node gets them in its update too.
  assert.match(contextLines(ruled.header, "coder").join("\n"), /Crew rules:\nYour owner's standing rules[^\n]*\n- “keep commits small”/);
  // New rules while the step works: its next version says so, and the text sent into its session carries them.
  const amended = step({ ...build, attempt: 2, attempts: [...build.attempts, { n: 2, reason: "amend", outcome: "unknown", summary: null, startedAt: null, endedAt: null }] });
  const second = compilePacket(data, amended, "amend", { ...crew, crewRules: [...rules, "write a test for each bug"], previous: ruled.header });
  assert.match(second.header.amendment!.changes.join("\n"), /Your owner's crew rules changed \(they are under “Crew rules”\)/);
  assert.match(amendmentText(second.header), /## Crew rules\n[^\n]*\n- “keep commits small”[\s\S]*- “write a test for each bug”/);
  const same = compilePacket(data, amended, "amend", { ...crew, crewRules: rules, previous: ruled.header });
  assert.match(same.header.amendment!.keeps.join("; "), /the crew rules/);
  assert.doesNotMatch(amendmentText(same.header), /## Crew rules/, "rules that did not change are not sent again");
  const cleared = compilePacket(data, amended, "amend", { ...crew, previous: ruled.header });
  assert.match(cleared.header.amendment!.changes.join("\n"), /Your owner's crew rules were cleared/);
});

test("a packet with the most crew rules, a long part and the owner's words still fits, rules and report whole", () => {
  const rules = Array.from({ length: 4 }, (_, index) => `rule ${index}: ${"r".repeat(280)}`);
  const long = { ...who, crewRules: rules, node: { ...who.node, charter: "c".repeat(1_000) }, roster: Array.from({ length: 8 }, (_, index) => `@member-${index} (developer)`) };
  const build = step({ id: "builder", kind: "build", brief: "z".repeat(1_500) });
  const data = plan([build], { ownerWords: { request: "o".repeat(4_000), at: "t", changes: [{ text: "q".repeat(2_000), at: "t", steps: [] }] } });
  const packet = compilePacket(data, build, "first", long);
  assert.ok(packet.prompt.length <= PACKET_LIMIT, String(packet.prompt.length));
  for (const rule of rules) assert.ok(packet.prompt.includes(rule), "every rule is whole");
  assert.match(packet.prompt, /report_result/);
});

/** graphkit as the owner set the roles: @coder builds, @tester writes tests from the spec at the same time, then runs them against the build. */
function specFirst(over: { tests?: Partial<PlanStep>; build?: Partial<PlanStep> } = {}) {
  const build = step({ id: "s1", handle: "coder", nodeId: "coder", kind: "build", requirementIds: ["R1"], brief: "Implement graphkit in graphkit/.", ...over.build });
  const tests = step({ id: "s2", handle: "tester", nodeId: "tester", kind: "build", tests: "spec", requirementIds: ["R1"], brief: "Write tests/test_graph.py from the spec, not from the code.", ...over.tests });
  const check = step({ id: "s3", handle: "tester", nodeId: "tester", kind: "verify", verifies: "s1", after: ["s1", "s2"], requirementIds: ["R1"], status: "waiting" });
  return { build, tests, check, data: plan([build, tests, check]) };
}

test("spec-first tests are the tester's: known from the step the lead marked, the build's packet says so, and the tests go straight to a coding agent", () => {
  const { build, tests, check, data } = specFirst();
  assert.deepEqual([...specTests(data)], [["s2", "s1"]], "the step marked tests: spec, which the build's check comes after");
  assert.equal(dispatchable(data, tests, "first"), true, "the tests run in a coding session, as the build does");
  assert.equal(dispatchable(plan([build, tests, check], { constraints: {} }), tests, "first"), false, "with no folder its node decides where");
  assert.equal(dispatchable(data, check, "first"), true);
  const coder = compilePacket(data, build, "first", { ...who, node: { ...who.node, handle: "coder" } });
  assert.match(coder.prompt, /The tests for this work are @tester's \(step s2\), written from the spec while you build\. Do not write or edit test files; run them if you like, and say in your report if one looks wrong\./);
  const tester = compilePacket(data, tests, "first", { ...who, node: { ...who.node, handle: "tester" } });
  assert.match(tester.prompt, /You write the tests only: @coder builds the code in step s1 at the same time\. Do not write or change its code\. Your step is done when your tests are in the project: report done with the command that runs them, and put any test that fails against the build in your summary; the check after both judges the build\./);
  assert.doesNotMatch(tester.prompt, /The tests for this work are/);
  // The same step, not marked: not tests from the spec, whatever its shape.
  const { tests: _flag, ...plain } = tests;
  assert.deepEqual([...specTests(plan([build, plain as PlanStep, check]))], []);
});

test("a reviewer's own writing that the review comes after is not tests from the spec", () => {
  const build = step({ id: "b1", handle: "coder", nodeId: "coder", kind: "build" });
  const docs = step({ id: "w1", handle: "reviewer", nodeId: "reviewer", kind: "write", brief: "Write docs/usage.md." });
  const review = step({ id: "r1", handle: "reviewer", nodeId: "reviewer", kind: "review", verifies: "b1", after: ["b1", "w1"] });
  const data = plan([build, docs, review]);
  assert.deepEqual([...specTests(data)], []);
  assert.doesNotMatch(compilePacket(data, docs, "first", who).prompt, /You write the tests only/);
  assert.doesNotMatch(compilePacket(data, build, "first", who).prompt, /The tests for this work are/);
});

test("a repair of the build still gets the failing tests, and leaves them to the tester", () => {
  const failed = { n: 1, reason: "first" as const, outcome: "fail" as const, summary: "bfs order wrong.", checks: [{ id: "A1", name: "test_bfs_order", verdict: "fail" as const, detail: "expected [1, 2, 3]" }], candidate: { commit: "c1" }, startedAt: null, endedAt: null };
  const { tests, data: base } = specFirst({
    build: { attempt: 2, attempts: [{ n: 1, reason: "first", outcome: "done", summary: "Built.", candidate: { commit: "c1" }, startedAt: null, endedAt: null }, { n: 2, reason: "repair", outcome: "unknown", summary: null, forVerify: "s3", startedAt: null, endedAt: null }] },
  });
  const data = { ...base, steps: base.steps.map((row) => (row.id === "s3" ? { ...row, status: "done" as const, outcome: "fail" as const, attempts: [failed] } : row)) };
  const repair = compilePacket(data, data.steps[0]!, "repair", who);
  assert.match(repair.prompt, /- FAIL A1 test_bfs_order: expected \[1, 2, 3\]/);
  assert.match(repair.prompt, /The tests are @tester's \(step s2\): make them pass by fixing the code, and do not edit them\./);
  assert.ok(tests);
});

test("other steps a check comes after are not tests: the builder's own, research, or a member that checks nothing", () => {
  const build = step({ id: "b1", handle: "coder", nodeId: "coder", kind: "build" });
  const docs = step({ id: "w1", handle: "writer", nodeId: "writer", kind: "write" });
  const notes = step({ id: "r1", handle: "tester", nodeId: "tester", kind: "research" });
  const own = step({ id: "b2", handle: "coder", nodeId: "coder", kind: "other" });
  const check = step({ id: "v1", handle: "tester", nodeId: "tester", kind: "verify", verifies: "b1", after: ["b1", "w1", "r1", "b2"] });
  const data = plan([build, docs, notes, own, check]);
  assert.deepEqual([...specTests(data)], []);
  assert.equal(dispatchable(data, notes, "first"), false);
  assert.doesNotMatch(compilePacket(data, build, "first", who).prompt, /The tests for this work are/);
});

test("a follow-up build where a tester wrote the tests in an earlier plan leaves them to the tester too", () => {
  const build = step({ id: "s1", handle: "coder", nodeId: "coder", kind: "build", brief: "Add a --json flag." });
  const data = plan([build]);
  const plain = compilePacket(data, build, "first", who);
  assert.doesNotMatch(plain.prompt, /tests here are/);
  const followUp = compilePacket(data, build, "first", { ...who, earlierTests: [{ handle: "tester", step: "s2-a1b2c3" }] });
  assert.match(followUp.prompt, /The tests here are @tester's \(step s2-a1b2c3 of an earlier plan\)\. Do not write or edit test files: run them, and say in your report which test your change needs\./);
  assert.deepEqual(followUp.header.testsBy, [{ handle: "tester", step: "s2-a1b2c3" }]);
  assert.equal("testsBy" in plain.header, false, "a packet without it hashes as before");
  // A plan of its own with tests from the spec says its own, not the earlier plan's.
  const { build: own, data: specData } = specFirst();
  assert.doesNotMatch(compilePacket(specData, own, "first", { ...who, earlierTests: [{ handle: "tester", step: "s9-000000" }] }).prompt, /earlier plan/);
});

test("a check's packet carries the result of the work it checks up to the report's length, and references a longer one by its hash", () => {
  const brief = `${"Sentence of the brief. ".repeat(70)} https://example.org/three`;
  const writer = step({ id: "w1", handle: "writer", kind: "write", status: "done", outcome: "done", result: brief, attempts: [{ n: 1, reason: "first", outcome: "done", summary: brief, startedAt: null, endedAt: null }] });
  const review = step({ id: "r1", handle: "reviewer", kind: "review", verifies: "w1", after: ["w1"] });
  const check = step({ id: "c1", handle: "checker", kind: "verify", verifies: "w1", after: ["w1"] });
  const checked = compilePacket(plan([writer, check]), check, "first", who);
  assert.ok(checked.prompt.includes("https://example.org/three"), "the work under check is whole when its report rules leave the room");
  // A review's report rules are longer: the result it judges goes down to its start, size and hash before they would be cut.
  const packet = compilePacket(plan([writer, review]), review, "first", who);
  assert.ok(packet.prompt.length <= PACKET_LIMIT, String(packet.prompt.length));
  assert.ok(packet.prompt.includes(reportOf("review", 2)), "the report rules are whole");
  assert.match(packet.prompt, /- @writer \(write, done\): \d+ characters in all, sha256 [0-9a-f]{12}; your node reads it whole with node_step_result \{step: "w1"\}\. It begins: Sentence of the brief\. /);
  const long = `${"y".repeat(3_000)} TAIL`;
  const big = compilePacket(plan([{ ...writer, result: long, attempts: [{ ...writer.attempts[0]!, summary: long }] }, check]), check, "first", who);
  assert.match(big.prompt, /3005 characters in all, sha256 [0-9a-f]{12}/);
  assert.ok(big.prompt.length <= PACKET_LIMIT);
});

/** A packet as full as a crew makes it: the most rules, the longest owner's words, a charter, a roster and long results before it. */
function fullest(kind: PlanStep["kind"], reason: "first" | "repair" | "retest" | "amend", reports: 1 | 2, summary: string) {
  const rules = Array.from({ length: 6 }, (_, index) => `Rule ${index + 1}: ${"keep the work small and checked before it is reported done ".repeat(2).trim()}.`);
  const crewWho = { ...who, reports, crewRules: rules, ownerWordsChars: 6_000, node: { ...who.node, charter: "c".repeat(1_000) }, roster: Array.from({ length: 8 }, (_, index) => `@member-${index} (developer)`) };
  const before = Array.from({ length: 4 }, (_, index) =>
    step({ id: `e${index}`, kind: "research", status: "done", outcome: "done", result: "y".repeat(2_000), attempts: [{ n: 1, reason: "first", outcome: "done", summary: "y".repeat(2_000), startedAt: null, endedAt: null }] }),
  );
  const builder = step({
    id: "builder",
    kind: "build",
    status: "done",
    outcome: "done",
    result: summary,
    attempts: [{ n: 1, reason: "first", outcome: "done", summary, candidate: { commit: "4ea13ef" }, checks: [{ id: "A1", name: "unit tests", verdict: "fail", detail: "d".repeat(400), rerun: { command: "pnpm test", expects: "exit_0" } }], startedAt: null, endedAt: null }],
  });
  const checking = kind === "verify" || kind === "review";
  const attempts: PlanStep["attempts"] = [
    { n: 1, reason: "first", outcome: reason === "retest" ? "fail" : "done", summary: "s".repeat(2_000), checks: [{ id: "A1", name: "unit tests", verdict: "fail", detail: "d".repeat(400) }], candidate: { commit: "4ea13ef" }, startedAt: null, endedAt: null },
    { n: 2, reason, outcome: "unknown", summary: null, ...(reason === "repair" ? { forVerify: "checker" } : {}), startedAt: null, endedAt: null },
  ];
  const own = step({ id: "worker", kind, requirementIds: ["R1"], brief: "z".repeat(1_500), after: [...before.map((row) => row.id), "builder"], ...(checking ? { verifies: "builder" } : {}), attempt: 2, attempts });
  const checker = step({ id: "checker", kind: "verify", verifies: "worker", after: ["worker"], status: "done", outcome: "fail", attempts: [{ n: 1, reason: "first", outcome: "fail", summary: "f".repeat(2_000), checks: [{ id: "A1", name: "unit tests", verdict: "fail", detail: "d".repeat(400) }], candidate: { commit: "4ea13ef" }, startedAt: null, endedAt: null }] });
  const words = { request: "o".repeat(4_000), at: "2026-11-01T10:00:00.000Z", changes: [{ text: "q".repeat(2_000), at: "2026-11-01T10:05:00.000Z", steps: [] }] };
  const data = plan([...before, builder, own, checker], { ownerWords: words });
  const first = compilePacket(plan([...before, builder, own, checker], { ownerWords: { ...words, changes: [] } }), own, "first", crewWho);
  return { data, own, rules, packet: compilePacket(data, own, reason, { ...crewWho, previous: first.header }) };
}

/** The Report section a packet of this kind and report format carries, as a small packet has it. */
function reportOf(kind: PlanStep["kind"], reports: 1 | 2): string {
  const own = step({ id: "worker", kind });
  return compilePacket(plan([own]), own, "first", { ...who, reports }).sections.find((section) => section.name === "Report")!.text.trim();
}

test("a review of a long build result with the crew's rules keeps its report rules: the judged result and the rules shrink first", () => {
  const rules = Array.from({ length: 6 }, (_, index) => `Rule ${index + 1}: keep each change small and run the whole test suite before you report that the work is done.`);
  const crew = { ...who, crewRules: rules, roster: ["@lead (lead)", "@builder (developer)", "@tester (tester)", "@reviewer (reviewer)"] };
  for (const length of [1_800, 2_600, 5_000]) {
    const summary = `${"The builder did this and that. ".repeat(Math.ceil(length / 31)).slice(0, length - 4)} END`;
    const builder = step({ id: "builder", kind: "build", status: "done", outcome: "done", result: summary, attempts: [{ n: 1, reason: "first", outcome: "done", summary, candidate: { commit: "4ea13ef" }, startedAt: null, endedAt: null }] });
    const review = step({ id: "reviewer", kind: "review", verifies: "builder", after: ["builder"], requirementIds: ["R1"], brief: "Review the table escaping against the acceptance criteria." });
    const packet = compilePacket(plan([builder, review]), review, "first", crew);
    assert.ok(packet.prompt.length <= PACKET_LIMIT, String(packet.prompt.length));
    assert.match(packet.prompt, /report_result/, `a ${length}-character result`);
    assert.ok(packet.prompt.includes(reportOf("review", 2)), "the report rules are whole");
    assert.match(packet.prompt, /## Crew rules\n/, "the rules stay, shortened when they must");
    for (const [index] of rules.entries()) assert.match(packet.prompt, new RegExp(`Rule ${index + 1}: keep each change small`));
    assert.match(packet.prompt, /- A1 \(must pass\): A title containing \| stays in one cell\n- A2 \(must pass\): Links in neighbouring cells still work/, "the criteria it judges stay");
    assert.match(
      packet.prompt,
      new RegExp(`\\n- @builder \\(build, done\\) \\[commit 4ea13ef\\]: ${summary.length} characters in all, sha256 [0-9a-f]{12}; your node reads it whole with node_step_result \\{step: "builder"\\}\\. It begins: The builder did this`),
      "the work it judges stays, with its size, hash and where to read it whole first",
    );
  }
});

test("every packet kind keeps its report rules at the cap, in both report formats", () => {
  for (const kind of ["build", "verify", "review", "write", "research", "other"] as const) {
    for (const reason of ["first", "repair", "retest", "amend"] as const) {
      for (const reports of [1, 2] as const) {
        const { packet } = fullest(kind, reason, reports, "b".repeat(5_000));
        const where = `${kind} ${reason} format ${reports}`;
        assert.ok(packet.prompt.length <= PACKET_LIMIT, `${where}: ${packet.prompt.length}`);
        assert.ok(packet.prompt.includes(reportOf(kind, reports)), `${where}: the report rules are whole`);
        assert.match(packet.prompt, /\n\n## Task\n```json ensemble-task\n/, `${where}: the header block ends it`);
      }
    }
  }
});

test("code-team-mini (finding 17): a check judges the work's outcome; how the work was made comes from the plan's record", () => {
  const tests = step({ id: "tester", kind: "build", status: "done", outcome: "done", attempts: [{ n: 1, reason: "first", outcome: "done", summary: "Tests written; 3 fail.", startedAt: "2026-11-30T04:37:58.000Z", endedAt: "2026-11-30T04:38:23.000Z" }] });
  const build = step({ id: "coder", kind: "build", after: ["tester"], status: "done", outcome: "done", attempts: [{ n: 1, reason: "first", outcome: "done", summary: "JSON flag.", startedAt: "2026-11-30T04:38:24.000Z", endedAt: "2026-11-30T04:42:01.000Z" }] });
  const verify = step({ id: "checker", kind: "verify", verifies: "coder", after: ["tester", "coder"], requirementIds: ["R1"] });
  const review = step({ id: "reviewer", kind: "review", verifies: "coder", after: ["checker"], requirementIds: ["R1"] });
  const data = plan([tests, build, verify, review], {
    requirements: [
      {
        id: "R1",
        text: "wc_tool.py takes --json",
        status: "in_progress",
        acceptance: [
          { id: "json-behavior", text: "--json prints only a JSON array", mandatory: true, proof: "test" },
          { id: "spec-first", text: "The tester writes the tests before the coder changes wc_tool.py", mandatory: true, proof: "record" },
        ],
      },
    ],
  });
  for (const check of [verify, review]) {
    const packet = compilePacket(data, check, "first", who);
    assert.match(packet.prompt, /Judge the work's outcome/, check.kind);
    assert.match(packet.prompt, /never report a check blocked, or your step uncertain or blocked, for it/i, check.kind);
    assert.match(packet.prompt, /Shown by the plan's own record, not by your checks/, check.kind);
    assert.match(packet.prompt, /spec-first: The tester writes the tests before the coder changes wc_tool\.py/, check.kind);
    assert.match(packet.prompt, /@tester's build 04:37:58 to 04:38:23 UTC, then @coder's build 04:38:24 to 04:42:01 UTC/, check.kind);
    assert.ok(packet.prompt.length <= PACKET_LIMIT);
  }
  const reviewPacket = compilePacket(data, review, "first", who);
  assert.doesNotMatch(reviewPacket.prompt, /- spec-first \(must pass/, "a review is not asked to pass it with a check");
  // Without a record criterion, the record is left out; the outcome rule stays.
  const plain = compilePacket(plan([tests, build, verify]), verify, "first", who);
  assert.doesNotMatch(plain.prompt, /plan's own record/);
  assert.match(plain.prompt, /Judge the work's outcome/);
});
