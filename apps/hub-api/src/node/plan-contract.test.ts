import assert from "node:assert/strict";
import test from "node:test";
import { assignmentPlan, BRIEF_MAX, mergeConstraints, PROOF_KINDS, recordCriterion, renderConstraints, repointReplaced, selfWorkProblems, specTestProblems, StepInput, validatePlan, type PlanShape } from "./plan-contract.js";

const req = (id: string, acceptance: string[] = []) => ({ id, acceptance: acceptance.map((a) => ({ id: a })) });
const step = (id: string, kind: string, requirementIds: string[], after: string[] = [], verifies?: string) => ({ id, kind, requirementIds, after, ...(verifies ? { verifies } : {}) });

test("F2: every requested feature must be covered by a step or deferred with a reason", () => {
  const plan: PlanShape = {
    requirements: [req("md"), req("expiry"), req("resize"), req("board")],
    deferred: [],
    constraints: {},
    steps: [step("b1", "build", ["md"]), step("b2", "build", ["expiry"])],
  };
  const problems = validatePlan(plan);
  assert.equal(problems.length, 2);
  assert.match(problems.join(" "), /No step covers requirement “resize”[\s\S]*No step covers requirement “board”/);
  assert.deepEqual(validatePlan({ ...plan, deferred: [{ requirementId: "resize" }, { requirementId: "board" }] }), []);
});

test("every acceptance criterion that must pass is judged by a verify or review step after the work it checks", () => {
  const base: PlanShape = { requirements: [req("md", ["tables"])], deferred: [], constraints: {}, steps: [step("b1", "build", ["md"])] };
  assert.match(validatePlan(base).join(" "), /Acceptance “tables” of “md” must be checked, but no verify or review step judges it/);
  assert.match(validatePlan({ ...base, steps: [step("b1", "build", ["md"]), step("t1", "verify", ["md"])] }).join(" "), /must name the step it checks/);
  assert.match(validatePlan({ ...base, steps: [step("b1", "build", ["md"]), step("t1", "verify", ["md"], [], "b1")] }).join(" "), /must come after the step it checks \(“b1”\)/);
  assert.deepEqual(validatePlan({ ...base, steps: [step("b1", "build", ["md"]), step("t1", "verify", ["md"], ["b1"], "b1")] }), []);
  assert.deepEqual(validatePlan({ ...base, requirements: [{ id: "md", acceptance: [{ id: "tables", mandatory: false }] }] }), [], "a criterion that need not pass needs no check");
  // A check that names the criteria it judges leaves the others unjudged.
  const two: PlanShape = { ...base, requirements: [req("md", ["tables", "links"])], steps: [step("b1", "build", ["md"]), { ...step("t1", "verify", ["md"], ["b1"], "b1"), acceptanceIds: ["tables"] }] };
  assert.match(validatePlan(two).join(" "), /Acceptance “links” of “md” must be checked/);
  assert.doesNotMatch(validatePlan(two).join(" "), /“tables” of “md” must be checked/);
  assert.match(validatePlan({ ...two, steps: [step("b1", "build", ["md"]), { ...step("t1", "verify", ["md"], ["b1"], "b1"), acceptanceIds: ["nope"] }] }).join(" "), /judges “nope”, which is not an acceptance criterion/);
  assert.match(validatePlan({ ...base, steps: [step("b1", "build", ["md"]), { ...step("w1", "write", ["md"], ["b1"]), acceptanceIds: ["tables"] }] }).join(" "), /only verify and review steps judge acceptance criteria/);
});

test("a review is independent: another node than the builder, of a build or writing before it", () => {
  const plan: PlanShape = { requirements: [req("ui", ["motion"])], deferred: [], constraints: {}, steps: [{ ...step("b1", "build", ["ui"]), worker: "n1" }, { ...step("r1", "review", ["ui"], ["b1"], "b1"), worker: "n1" }] };
  assert.match(validatePlan(plan).join(" "), /Review step “r1” goes to the node that does “b1”/);
  assert.deepEqual(validatePlan({ ...plan, steps: [plan.steps[0]!, { ...plan.steps[1]!, worker: "n2" }] }), []);
  const research: PlanShape = { ...plan, steps: [step("s1", "research", ["ui"]), step("r1", "review", ["ui"], ["s1"], "s1")] };
  assert.match(validatePlan(research).join(" "), /reviews “s1”, which is not a build or writing step/);
});

test("how big a plan may be comes from the config, not the contract", () => {
  const steps = Array.from({ length: 40 }, (_, index) => step(`s${index}`, "other", []));
  assert.deepEqual(validatePlan({ requirements: [], deferred: [], constraints: {}, steps }), [], "no limit of its own");
  assert.match(validatePlan({ requirements: [], deferred: [], constraints: {}, steps }, { maxSteps: 30 }).join(" "), /40 steps; a plan holds at most 30/);
  assert.match(validatePlan({ requirements: [req("a"), req("b")], deferred: [{ requirementId: "a" }, { requirementId: "b" }], constraints: {}, steps: [] }, { maxRequirements: 1 }).join(" "), /2 requirements; a plan holds at most 1/);
});

test("serial order: features are chained through their checks, and one build step per feature", () => {
  const requirements = [req("a", ["a1"]), req("b", ["b1"])];
  const grouped: PlanShape = { requirements, deferred: [], constraints: { order: "serial" }, steps: [step("build", "build", ["a", "b"]), step("test", "verify", ["a", "b"], ["build"], "build")] };
  assert.match(validatePlan(grouped).join(" "), /covers 2 requirements; give each feature its own build step/);
  const parallel: PlanShape = {
    requirements,
    deferred: [],
    constraints: { order: "serial" },
    steps: [step("ba", "build", ["a"]), step("ta", "verify", ["a"], ["ba"], "ba"), step("bb", "build", ["b"]), step("tb", "verify", ["b"], ["bb"], "bb")],
  };
  assert.match(validatePlan(parallel).join(" "), /“bb” \(for “b”\) must come after the check of “a”/);
  const chained: PlanShape = { ...parallel, steps: [step("ba", "build", ["a"]), step("ta", "verify", ["a"], ["ba"], "ba"), step("bb", "build", ["b"], ["ta"]), step("tb", "verify", ["b"], ["bb"], "bb")] };
  assert.deepEqual(validatePlan(chained), []);
  assert.deepEqual(validatePlan({ ...parallel, constraints: { order: "parallel_ok" } }), [], "parallel features are fine when the owner allows it");
});

test("unknown references, duplicates and cycles are reported", () => {
  const plan: PlanShape = {
    requirements: [req("a", ["x"]), req("b", ["x"])],
    deferred: [{ requirementId: "zzz" }],
    constraints: {},
    steps: [step("s1", "build", ["a", "nope"], ["s2"]), step("s2", "build", ["b"], ["s1"]), step("s3", "other", []), step("s3", "other", [])],
  };
  const text = validatePlan(plan).join(" ");
  assert.match(text, /Two steps have the id “s3”/);
  assert.match(text, /Two acceptance criteria have the id “x”/);
  assert.match(text, /covers “nope”, which is not a requirement/);
  assert.match(text, /cycle/);
  assert.match(text, /Deferred “zzz” is not a requirement/);
});

test("briefs stay short when constraints carry the rules; revisions may name existing steps", () => {
  const long = "x".repeat(1600);
  assert.match(validatePlan({ requirements: [], deferred: [], constraints: {}, steps: [{ ...step("s1", "build", []), brief: long }] }, { briefMax: 1500 }).join(" "), /keep it to the step's own objective/);
  assert.deepEqual(validatePlan({ requirements: [], deferred: [], constraints: {}, steps: [step("n1", "build", [], ["s1-abc"])], existing: new Set(["s1-abc"]) }), []);
});

test("constraints render once as rules for every step, and merge with clearing", () => {
  const text = renderConstraints({ folder: "ensemble", branch: "live-testing", publish: "push", environment: "testing", agent: "copilot-cli", model: "GPT 6.1 Sol", context: "long_context", substitution: "forbid", order: "serial", notes: ["Web app only."] });
  assert.match(text, /Where: folder ensemble/);
  assert.match(text, /Branch: live-testing/);
  assert.match(text, /commit and push/);
  assert.match(text, /copilot-cli, GPT 6\.1 Sol, long context \(already applied/);
  assert.match(text, /Never substitute/);
  assert.match(text, /one at a time/);
  assert.match(text, /Web app only\./);
  assert.deepEqual(mergeConstraints({ branch: "a", publish: "push" }, { branch: "", publish: "commit" }), { publish: "commit" });
});

test("parallel worktrees: builds that work apart are integrated once, after their checks, and checked again", () => {
  const requirements = [req("a", ["a1"]), req("b", ["b1"])];
  const builds = [step("ba", "build", ["a"]), step("ta", "verify", ["a"], ["ba"], "ba"), step("bb", "build", ["b"]), step("tb", "verify", ["b"], ["bb"], "bb")];
  const constraints: PlanShape["constraints"] = { folder: "live-test", parallel: "worktrees" };
  assert.match(validatePlan({ requirements, deferred: [], constraints, steps: builds }).join(" "), /add an integration step that brings “ba”, “bb” into the folder/);
  assert.match(validatePlan({ requirements, deferred: [], constraints: { parallel: "worktrees" }, steps: builds }).join(" "), /name it in constraints\.folder/);

  const integrate = (after: string[], over: Record<string, unknown> = {}) => ({ ...step("in", "build", ["a", "b"], after), integrates: ["ba", "bb"], ...over });
  const early = validatePlan({ requirements, deferred: [], constraints, steps: [...builds, integrate(["ba", "bb"])] }).join(" ");
  assert.match(early, /must come after “ba” and its checks: add “ta” to after/);
  assert.match(early, /needs a verify step after it \(verifies “in”\)/);
  const whole = [...builds, integrate(["ta", "tb"]), step("tin", "verify", ["a", "b"], ["in"], "in")];
  assert.deepEqual(validatePlan({ requirements, deferred: [], constraints, steps: whole }), []);
  assert.deepEqual(validatePlan({ requirements, deferred: [], constraints: { ...constraints, order: "serial" }, steps: whole.map((row) => (row.id === "bb" ? { ...row, after: ["ta"] } : row)) }), [], "an integration covering two features is not a grouped build");

  assert.match(validatePlan({ requirements, deferred: [], constraints, steps: [...builds, integrate(["ta", "tb"], { integrates: ["ba", "ta"] }), step("tin", "verify", [], ["in"], "in")] }).join(" "), /integrates “ta”, which is not a build step/);
  assert.match(validatePlan({ requirements, deferred: [], constraints: { folder: "live-test" }, steps: whole }).join(" "), /works in one checkout: set constraints\.parallel/);
  assert.match(validatePlan({ requirements, deferred: [], constraints: { ...constraints, parallel: "snapshots", integrate: "rebase" }, steps: whole }).join(" "), /Snapshots have no branches to rebase/);
  assert.deepEqual(validatePlan({ requirements: [req("a", ["a1"])], deferred: [], constraints, steps: builds.slice(0, 2) }), [], "one build alone needs no integration");
});

test("parallel constraints render once, with how the work comes together", () => {
  assert.match(renderConstraints({ parallel: "worktrees" }), /Parallel work: each build works in its own git worktree[^\n]*merges their branches into the folder's current branch\. The builds' branches stay on the computer/);
  assert.match(renderConstraints({ parallel: "worktrees", integrate: "rebase" }), /an integration step replays their commits/);
  assert.match(renderConstraints({ parallel: "worktrees", integrate: "merge", publish: "none" }), /an integration step applies their changes to the folder/, "with nothing committed there is nothing to merge");
  assert.match(renderConstraints({ parallel: "snapshots" }), /detached copy of the folder[^\n]*applies each one's changes/);
  assert.match(renderConstraints({ parallel: "serial" }), /Parallel work: one checkout of the folder; steps that change it take turns\./);
  assert.equal(renderConstraints({ folder: "app" }).includes("Parallel"), false, "the default says nothing new");
  assert.deepEqual(mergeConstraints({ parallel: "worktrees", folder: "app" }, { parallel: "" as never }), { folder: "app" });
});

test("a coordinating lead's plan gives building, writing, checking and reviewing to members; it may keep research", () => {
  const steps = [
    { id: "b1", kind: "build", worker: "lead" },
    { id: "w1", kind: "write", worker: "lead" },
    { id: "t1", kind: "verify", worker: "lead" },
    { id: "r1", kind: "review", worker: "lead" },
    { id: "q1", kind: "research", worker: "lead" },
    { id: "b2", kind: "build", worker: "coder" },
  ];
  const problems = selfWorkProblems(steps, "lead", ["coder", "tester"]);
  assert.deepEqual(problems.map((line) => /Step “([^”]+)”/.exec(line)![1]), ["b1", "w1", "t1", "r1"]);
  assert.match(problems[0]!, /gives build work to you, the lead: give it to the member whose role fits \(@coder, @tester\)/);
  assert.deepEqual(selfWorkProblems([{ id: "b2", kind: "build", worker: "coder" }], "lead", ["coder"]), []);
});

test("node_assign's plan: one requirement and the member's step; with a reviewer, what done looks like must pass its review", () => {
  const shape = (plan: ReturnType<typeof assignmentPlan>): PlanShape => ({ requirements: plan.requirements, deferred: plan.deferred, constraints: plan.constraints, steps: plan.steps.map((row) => ({ ...row, worker: row.to })) });
  const alone = assignmentPlan({ to: "coder", deliverable: "Build graphkit in the graphkit folder.", done: ["python3 -m unittest passes"], kind: "build", folder: "graphkit", notes: ["stdlib only"] });
  assert.equal(alone.steps.length, 1, "the card shows one row");
  assert.deepEqual(alone.requirements[0]!.acceptance, [], "nobody else judges it, so nothing must pass a check");
  assert.match(alone.steps[0]!.brief, /Done when:\n- python3 -m unittest passes/);
  assert.deepEqual(alone.constraints, { folder: "graphkit", notes: ["stdlib only"] });
  assert.deepEqual(validatePlan(shape(alone), { briefMax: BRIEF_MAX }), []);

  const reviewed = assignmentPlan({ to: "coder", deliverable: "Build graphkit.", done: ["bfs visits in ascending order", "topo_sort raises ValueError on a cycle"], kind: "build", reviewer: "reviewer" });
  assert.deepEqual(reviewed.steps.map((row) => [row.id, row.to, row.kind, row.verifies ?? null]), [["work", "coder", "build", null], ["review", "reviewer", "review", "work"]]);
  assert.deepEqual(reviewed.requirements[0]!.acceptance.map((row) => [row.id, row.mandatory]), [["A1", undefined], ["A2", undefined]], "mandatory by default: the review judges them");
  assert.deepEqual(validatePlan(shape(reviewed), { briefMax: BRIEF_MAX }), []);
  assert.ok(assignmentPlan({ to: "coder", deliverable: "x".repeat(BRIEF_MAX), done: ["y".repeat(400)], kind: "build" }).steps[0]!.brief.length <= BRIEF_MAX);
});

test("a tester writes tests from the spec while the build runs; the check that runs them comes after both", () => {
  const plan: PlanShape = {
    requirements: [req("graphkit", ["bfs", "dfs"])],
    deferred: [],
    constraints: {},
    steps: [
      { ...step("b1", "build", ["graphkit"]), worker: "coder" },
      // Spec-first tests: no after on the build.
      { ...step("t1", "build", ["graphkit"]), worker: "tester" },
      // They run against the build once both are there; failures go back to the build it verifies.
      { ...step("v1", "verify", ["graphkit"], ["b1", "t1"], "b1"), worker: "tester" },
    ],
  };
  assert.deepEqual(validatePlan(plan), []);
  assert.deepEqual(selfWorkProblems(plan.steps.map((row) => ({ id: row.id, kind: row.kind, worker: (row as { worker: string }).worker })), "lead", ["coder", "tester"]), []);
});

test("a step is a tester's tests from the spec only when the lead says so (tests: spec): a tester's build, with no after on the build, which a check of the build comes after", () => {
  assert.equal(StepInput.parse({ id: "t1", to: "tester", kind: "build", brief: "Write tests from the spec.", tests: "spec" }).tests, "spec");
  assert.throws(() => StepInput.parse({ id: "t1", to: "tester", kind: "build", brief: "Write tests.", tests: "unit" }));
  const at = (over: Partial<{ kind: string; role: string | null; after: string[]; check: boolean }> = {}) => [
    { id: "b1", kind: "build", after: [], verifies: null, who: "coder", role: "developer" },
    { id: "t1", kind: over.kind ?? "build", after: over.after ?? [], verifies: null, who: "tester", role: over.role === undefined ? "tester" : over.role, tests: "spec" as const },
    ...(over.check === false ? [] : [{ id: "v1", kind: "verify", after: ["b1", "t1"], verifies: "b1", who: "tester", role: "tester" }]),
  ];
  assert.deepEqual(specTestProblems(at()), []);
  assert.deepEqual(specTestProblems(at({ role: null })), [], "a step of a plan made before, whose member is not known here, is not judged by role");
  assert.match(specTestProblems(at({ kind: "write" })).join(" "), /“t1” is tests from the spec \(tests: spec\): make it kind build/);
  assert.match(specTestProblems(at({ role: "reviewer" })).join(" "), /“t1” is tests from the spec, but @tester is not the crew's tester/);
  assert.match(specTestProblems(at({ after: ["b1"] })).join(" "), /Tests from the spec start at once: “t1” comes after “b1”, the build they test; leave it out of after/);
  assert.match(specTestProblems(at({ check: false })).join(" "), /“t1” is tests from the spec: add the check that runs them against the build, after both/);
});

test("with parallel worktrees or snapshots, tests from the spec are written by the check after the build, not by a build step of their own", () => {
  const steps = [step("b1", "build", ["graphkit"]), step("t1", "build", ["graphkit"]), step("v1", "verify", ["graphkit"], ["b1", "t1"], "b1")];
  const shape = (parallel?: string): PlanShape => ({ requirements: [req("graphkit", ["bfs"])], deferred: [], constraints: parallel ? { parallel } : {}, steps } as PlanShape);
  assert.deepEqual(validatePlan(shape()), [], "in one checkout the tester starts at once");
  for (const parallel of ["worktrees", "snapshots"]) {
    const problems = validatePlan(shape(parallel)).join(" ");
    assert.match(problems, /Tests from the spec in “t1” would be written apart from “b1”/, parallel);
    assert.doesNotMatch(problems, /add an integration step/, "the fix is the check step, not an integration");
  }
  // Serial: the check writes and runs the tests after the build.
  const serial: PlanShape = { requirements: [req("graphkit", ["bfs"])], deferred: [], constraints: { parallel: "worktrees", folder: "~/graphkit" }, steps: [step("b1", "build", ["graphkit"]), step("v1", "verify", ["graphkit"], ["b1"], "b1")] } as PlanShape;
  assert.deepEqual(validatePlan(serial), []);
});

test("graphkit-plain (finding 14): a revision that hands the stuck build to the tests' own author says how to keep it the builder's; its new steps follow a step it replaces to the replacement", () => {
  // The lead's re-plan: the tester makes tests/ discoverable, replacing @coder's blocked build; the plan's check of the build follows it.
  const steps = [
    { id: "s2", kind: "build", after: [], verifies: null, who: "tester", role: "tester", tests: "spec" as const },
    { id: "s3", kind: "verify", after: ["fix", "s2"], verifies: "fix", who: "tester", role: "tester" },
    { id: "fix", kind: "build", after: [], verifies: null, who: "tester", role: "tester", replaces: { id: "s1", who: "coder" } },
  ];
  const said = specTestProblems(steps).join(" ");
  assert.match(said, /Step “fix” replaces @coder's build “s1” with @tester's work, so the tests from the spec \(“s2”\) would check their own author's work/);
  assert.match(said, /add @tester's fix as a step of its own \(no replaces\), and try “s1” again after it \(a step with replaces: “s1”, to: “coder”, after: \[“fix”\]\)/);
  // That shape passes: the fix, then @coder's build again after it, which the check now verifies.
  assert.deepEqual(
    specTestProblems([
      steps[0]!,
      { id: "s3", kind: "verify", after: ["s1b", "s2"], verifies: "s1b", who: "tester", role: "tester" },
      { id: "fix", kind: "build", after: [], verifies: null, who: "tester", role: "tester" },
      { id: "s1b", kind: "build", after: ["fix"], verifies: null, who: "coder", role: "developer", replaces: { id: "s1", who: "coder" } },
    ]),
    [],
  );
  // Its third try named the replaced step in a new step's after and verifies: they follow it to its replacement.
  assert.deepEqual(
    repointReplaced([
      { id: "fix", after: [], replaces: "s1" },
      { id: "check", after: ["s1", "s2"], verifies: "s1" },
      { id: "again", after: ["s1"], replaces: "s9" },
    ]),
    [
      { id: "fix", after: [], replaces: "s1" },
      { id: "check", after: ["fix", "s2"], verifies: "fix" },
      { id: "again", after: ["fix"], replaces: "s9" },
    ],
  );
});

test("an acceptance criterion about how the work is made is proven by the plan's record when the lead marks it so, never by a check", () => {
  // code-team-mini on the real site: “spec-first” was a criterion a verify step had to pass, with no history to prove it from.
  const specFirst = { id: "spec-first", text: "The tester writes the tests from the spec before the coder changes wc_tool.py" };
  assert.equal(recordCriterion({ ...specFirst, proof: "record" }), true);
  assert.equal(recordCriterion(specFirst), false, "the words alone never make it one: the lead marks it");
  assert.equal(recordCriterion({ id: "a3", text: "Output keeps the order of the files", proof: "record" }), false, "record is only for how the work is made");
  const plan: PlanShape = {
    requirements: [{ id: "R1", acceptance: [{ id: "json", text: "--json prints a JSON array" }, { ...specFirst, proof: "record" }] }],
    deferred: [],
    constraints: {},
    steps: [step("tests", "build", ["R1"]), step("code", "build", ["R1"], ["tests"])],
  };
  const problems = validatePlan(plan).join(" ");
  assert.match(problems, /Acceptance “json” of “R1” must be checked/);
  assert.doesNotMatch(problems, /“spec-first” of “R1” must be checked/);
  assert.deepEqual(validatePlan({ ...plan, steps: [...plan.steps, step("t1", "verify", ["R1"], ["code"], "code")] }), []);
  // Unmarked, it is asked about: the lead marks it record or says what the work does.
  const unmarked = validatePlan({ ...plan, requirements: [{ id: "R1", acceptance: [{ id: "json", text: "--json prints a JSON array" }, specFirst] }], steps: [...plan.steps, step("t1", "verify", ["R1"], ["code"], "code")] }).join(" ");
  assert.match(unmarked, /Acceptance “spec-first” of “R1” is about how the work is made.*proof: record/);
  assert.ok(PROOF_KINDS.includes("record"));
});

test("review finding: criteria about history, order or test-driven work stay outcome criteria; record on one of them is refused", () => {
  const outcomes = [
    "git history is a single squashed commit after the rebase",
    "git log shows the fix commit on main",
    "The order of steps in the checkout wizard matches the design",
    "The guide explains test-driven development",
    "Migration runs the tests before changes are applied to production",
    "CHANGELOG lists the order of changes newest first",
  ];
  outcomes.forEach((text, index) => {
    const id = `AC-${index + 1}`;
    assert.equal(recordCriterion({ id, text }), false, text);
    assert.equal(recordCriterion({ id, text, proof: "record" }), false, text);
    const plan: PlanShape = { requirements: [{ id: "R1", acceptance: [{ id, text }] }], deferred: [], constraints: {}, steps: [step("b1", "build", ["R1"])] };
    assert.match(validatePlan(plan).join(" "), new RegExp(`Acceptance “${id}” of “R1” must be checked`), text);
    assert.doesNotMatch(validatePlan(plan).join(" "), /about how the work is made/, text);
    const marked = validatePlan({ ...plan, requirements: [{ id: "R1", acceptance: [{ id, text, proof: "record" }] }] }).join(" ");
    assert.match(marked, new RegExp(`Acceptance “${id}” has proof record, but it says what the work does`), text);
    assert.match(marked, new RegExp(`Acceptance “${id}” of “R1” must be checked`), text);
  });
});
