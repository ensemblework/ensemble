/**
 * The mission contract (ensemble-node docs/design B6, plan §7.3–7.4; docs/35 §6.3): the lead proposes a
 * whole plan in one call (node_plan) and code validates it before anything starts. Every requested
 * deliverable is a requirement that a step covers or that is deferred with a reason; every acceptance
 * criterion that must be checked maps to a verify or review step that judges it; a check names the step
 * it checks, and a review is done by another node than the one whose work it reviews; serial work is
 * chained; constraints are written once, on the mission, and rendered into every step's note by code
 * instead of being copied into briefs by a model.
 */
import { z } from "zod";
import { aboutProcess, CHECKING_KINDS, STEP_KINDS } from "./report.js";

const Id = z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/, "Use letters, digits, dots, dashes or underscores.");
const Handle = z.string().min(1).max(60).transform((value) => value.trim().replace(/^@/, "").toLowerCase());
/** Another step as a lead names it: its id, or what node/step-refs.ts resolves (a short id, a member's handle, words of its brief). */
const StepRef = z.string().trim().min(1).max(60);

export const Constraints = z
  .object({
    computer: z.string().trim().max(120).optional(),
    folder: z.string().trim().max(300).optional(),
    repos: z.array(z.string().trim().max(300)).max(10).optional(),
    branch: z.string().trim().max(200).optional(),
    publish: z.enum(["none", "commit", "push", "pr"]).optional(),
    environment: z.string().trim().max(80).optional(),
    agent: z.string().trim().max(40).optional(),
    model: z.string().trim().max(120).optional(),
    effort: z.string().trim().max(20).optional(),
    context: z.enum(["default", "long_context"]).optional(),
    substitution: z.enum(["forbid", "ask", "allow"]).optional(),
    order: z.enum(["serial", "parallel_ok"]).optional(),
    /** How builds share the folder (B13): one checkout in turn (the default), a git worktree each on a local branch, or a detached copy each. */
    parallel: z.enum(["serial", "worktrees", "snapshots"]).optional(),
    /** How an integration step combines worktrees or snapshots: merge (default for worktrees), rebase, or patch (default for snapshots). */
    integrate: z.enum(["merge", "rebase", "patch"]).optional(),
    notes: z.array(z.string().trim().min(1).max(500)).max(12).optional(),
  })
  .strict();
export type Constraints = z.infer<typeof Constraints>;

/**
 * How an acceptance criterion is proven (docs/35 §6.3): test (logic), browser (behaviour sampled in a real
 * browser), preference (an emulated preference such as reduced motion, with the invariant sampled),
 * route (the documented steps followed as written, in a clean place), capture (a real recording, only for
 * visible proof), delivery (the file reached the chat and opens there), inspection (read and judged),
 * record (how the work was made: the order of its steps and who did each, which the plan's own record holds
 * and no check of the finished work can see; never judged by a verify or review step).
 */
export const PROOF_KINDS = ["test", "browser", "preference", "route", "capture", "delivery", "inspection", "record"] as const;
export type ProofKind = (typeof PROOF_KINDS)[number];

/**
 * A criterion the plan's own record proves: the lead marked it `record`, and it is about how the work is made (who wrote
 * the tests or spec, or that they were written before the code: report.ts `aboutProcess`). The plan's order of steps
 * makes it so and Ensemble's record of the plan shows it; no check judges it. Words alone never make a criterion one,
 * and `record` on a criterion about what the work does is refused (`validatePlan`).
 */
export function recordCriterion(item: { id: string; text?: string | null; proof?: string | null }): boolean {
  return item.proof === "record" && aboutProcess(`${item.id} ${item.text ?? ""}`);
}

/** Shapes far above any plan: they keep a request bounded. How big a plan may be is config (node/heuristics.ts `plans`). */
const CEILING = { steps: 500, requirements: 200, acceptance: 50, deferred: 200, artifacts: 30 } as const;

const Acceptance = z
  .object({
    id: Id,
    text: z.string().trim().min(1).max(500),
    /** Default true: a verify or review step must judge it before the work starts (validatePlan). */
    mandatory: z.boolean().optional(),
    proof: z.enum(PROOF_KINDS).optional(),
  })
  .strict();

export const RequirementInput = z
  .object({
    id: Id,
    text: z.string().trim().min(1).max(1000),
    acceptance: z.array(Acceptance).max(CEILING.acceptance).default([]),
    evidence: z.array(z.enum(["screenshot", "test", "commit", "doc", "url", "video"])).max(6).optional(),
  })
  .strict();
export type RequirementInput = z.infer<typeof RequirementInput>;

/**
 * Something every step works from (a spec, a design, a data file): an attached file's evidence id, a URL,
 * a page, a commit. Its hash is how a change is noticed: an evidence id's comes from the file itself; for
 * anything else the lead gives it, or the artifact is listed without one and never conflicts.
 */
export const ArtifactInput = z
  .object({
    ref: z.string().trim().min(1).max(500),
    hash: z.string().trim().min(6).max(128).optional(),
    label: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
export type ArtifactInput = z.infer<typeof ArtifactInput>;

const Run = z
  .object({ agent: z.string().max(40).optional(), model: z.string().max(120).optional(), effort: z.string().max(20).optional(), context: z.enum(["default", "long_context"]).optional() })
  .strict();

export const StepInput = z
  .object({
    id: Id,
    to: Handle,
    kind: z.enum(STEP_KINDS),
    requirementIds: z.array(Id).max(CEILING.requirements).default([]),
    brief: z.string().trim().min(1).max(4000),
    after: z.array(StepRef).max(40).default([]),
    /** For a verify or review step: the step it checks (a build; a review may also check writing). */
    verifies: StepRef.optional(),
    /** For a verify or review step: the acceptance criteria it judges. Left out: every criterion of its requirements. */
    acceptanceIds: z.array(Id).max(CEILING.acceptance).optional(),
    /** An integration step (a build): the build steps whose worktrees or snapshots it combines into the folder (B13). */
    integrates: z.array(StepRef).max(40).optional(),
    /** In a revision: the stuck step this one replaces (node_plan_revise). Steps after it come after this one instead. */
    replaces: StepRef.optional(),
    /** spec: a tester's tests written from the spec while the build goes on (`specTestProblems`, node/packet.ts `specTests`). */
    tests: z.literal("spec").optional(),
    run: Run.optional(),
  })
  .strict();
export type StepInput = z.infer<typeof StepInput>;

export const Deferral = z.object({ requirementId: Id, reason: z.string().trim().min(1).max(500) }).strict();

export const PlanInput = z
  .object({
    goal: z.string().trim().min(1).max(500),
    requirements: z.array(RequirementInput).max(CEILING.requirements).default([]),
    constraints: Constraints.default({}),
    steps: z.array(StepInput).min(1).max(CEILING.steps),
    deferred: z.array(Deferral).max(CEILING.deferred).default([]),
    /** What every step works from, with the hash its changes are noticed by. */
    artifacts: z.array(ArtifactInput).max(CEILING.artifacts).optional(),
  })
  .strict();
export type PlanInput = z.infer<typeof PlanInput>;

/** Briefs carry only the step's own objective: constraints are on the mission. */
export const BRIEF_MAX = 1500;

type StepLike = {
  id: string;
  kind: string;
  after: string[];
  verifies?: string | null;
  requirementIds: string[];
  brief?: string;
  integrates?: readonly string[] | null;
  acceptanceIds?: readonly string[] | null;
  /** Who does it: its node's id when known, else its handle. A review is done by someone else than the work it reviews. */
  worker?: string | null;
  /** spec: a tester's tests from the spec (`specTestProblems`). */
  tests?: string | null;
};

/** Ancestors of a step through `after` (transitively). */
function ancestors(steps: Map<string, StepLike>, id: string, seen = new Set<string>()): Set<string> {
  for (const before of steps.get(id)?.after ?? []) {
    if (seen.has(before)) continue;
    seen.add(before);
    ancestors(steps, before, seen);
  }
  return seen;
}

function hasCycle(steps: Map<string, StepLike>): string | null {
  const state = new Map<string, "visiting" | "done">();
  const visit = (id: string): string | null => {
    if (state.get(id) === "done") return null;
    if (state.get(id) === "visiting") return id;
    state.set(id, "visiting");
    for (const before of steps.get(id)?.after ?? []) {
      if (!steps.has(before)) continue;
      const cycle = visit(before);
      if (cycle) return cycle;
    }
    state.set(id, "done");
    return null;
  };
  for (const id of steps.keys()) {
    const cycle = visit(id);
    if (cycle) return cycle;
  }
  return null;
}

export type PlanShape = {
  requirements: Array<{ id: string; acceptance: Array<{ id: string; mandatory?: boolean; text?: string; proof?: string }> }>;
  deferred: Array<{ requirementId: string }>;
  constraints: Pick<Constraints, "order" | "parallel" | "integrate" | "folder">;
  steps: StepLike[];
  /** Ids of steps that already exist (revisions): `after` may name them. */
  existing?: ReadonlySet<string>;
};

/** Whether builds work apart (worktrees or snapshots) and come together in an integration step. */
export function worksApart(constraints: Pick<Constraints, "parallel"> | null | undefined): boolean {
  return constraints?.parallel === "worktrees" || constraints?.parallel === "snapshots";
}

/**
 * Parallel work in one repository (B13): builds that work apart need the folder they come from and an
 * integration step that brings each in once, after the build and its checks, checked again itself.
 */
function parallelProblems(plan: PlanShape, steps: Map<string, StepLike>): string[] {
  const problems: string[] = [];
  const apart = worksApart(plan.constraints);
  if (apart && !plan.constraints.folder) problems.push(`Parallel ${plan.constraints.parallel} are made from a folder on the computer: name it in constraints.folder.`);
  if (plan.constraints.parallel === "snapshots" && (plan.constraints.integrate === "merge" || plan.constraints.integrate === "rebase")) {
    problems.push(`Snapshots have no branches to ${plan.constraints.integrate}: integrate them as a patch (integrate: patch), or use parallel: worktrees.`);
  }
  const integrated = new Map<string, string>();
  for (const step of plan.steps) {
    if (!step.integrates?.length) continue;
    if (step.kind !== "build") problems.push(`Step “${step.id}” integrates other steps' work, so it is a build step (kind build).`);
    if (!apart) problems.push(`Step “${step.id}” integrates other steps, but the plan works in one checkout: set constraints.parallel to worktrees or snapshots, or leave out integrates.`);
    const before = ancestors(steps, step.id);
    for (const id of step.integrates) {
      const target = steps.get(id);
      if (id === step.id || (target && (target.kind !== "build" || target.integrates?.length)) || (!target && !plan.existing?.has(id))) {
        problems.push(`Step “${step.id}” integrates “${id}”, which is not a build step of this plan.`);
        continue;
      }
      if (integrated.has(id)) problems.push(`Build “${id}” is integrated by both “${integrated.get(id)}” and “${step.id}”: one integration step brings in each build.`);
      integrated.set(id, step.id);
      const checks = plan.steps.filter((row) => CHECKING_KINDS.has(row.kind) && row.verifies === id).map((row) => row.id);
      const missing = [id, ...checks].filter((need) => steps.has(need) && !before.has(need));
      if (missing.length) problems.push(`Integration step “${step.id}” must come after “${id}” and its checks: add ${missing.map((need) => `“${need}”`).join(", ")} to after.`);
    }
    const checked = step.integrates.some((id) => plan.steps.some((row) => CHECKING_KINDS.has(row.kind) && row.verifies === id));
    if (checked && !plan.steps.some((row) => CHECKING_KINDS.has(row.kind) && row.verifies === step.id)) {
      problems.push(`Integration step “${step.id}” needs a verify step after it (verifies “${step.id}”): the checks run again on the integrated result.`);
    }
  }
  if (apart) {
    // Tests written from the spec by a build step of their own would sit in another worktree than the build they test:
    // with the plan's work apart, the check after the build writes and runs them (serial).
    const specFirst = new Set<string>();
    for (const check of plan.steps.filter((row) => CHECKING_KINDS.has(row.kind) && row.verifies)) {
      for (const id of check.after) {
        const tests = steps.get(id);
        if (!tests || id === check.verifies || tests.kind !== "build" || tests.integrates?.length || specFirst.has(id)) continue;
        specFirst.add(id);
        problems.push(`Tests from the spec in “${id}” would be written apart from “${check.verifies}” (parallel ${plan.constraints.parallel}): leave out “${id}” and let the check “${check.id}” write and run them after “${check.verifies}”.`);
      }
    }
    const builds = plan.steps.filter((step) => step.kind === "build" && !step.integrates?.length && !specFirst.has(step.id));
    const loose = builds.filter((step) => !integrated.has(step.id)).map((step) => step.id);
    if (builds.length > 1 && loose.length) {
      problems.push(
        `Parallel ${plan.constraints.parallel}: each build works apart, so add an integration step that brings ${loose.map((id) => `“${id}”`).join(", ")} into the folder ({kind: build, integrates: [the builds], after: [the builds and their checks]}), with a verify step after it.`,
      );
    }
  }
  return problems;
}

/** How big a plan may be (node/heuristics.ts `plans`), and how long a brief. */
export type PlanLimits = { briefMax?: number; maxSteps?: number; maxRequirements?: number };

/**
 * What is wrong with a plan, as sentences for the lead to fix (empty when it is valid): unknown or
 * duplicate ids, cycles, a plan bigger than its limits, requirements no step covers (and not deferred),
 * acceptance criteria that must be checked but that no verify or review step judges, checks that do
 * not check a step before them, a review by the node whose work it reviews, and serial features that
 * are not chained through their checks.
 */
export function validatePlan(plan: PlanShape, options: PlanLimits = {}): string[] {
  const problems: string[] = [];
  const steps = new Map<string, StepLike>();
  for (const step of plan.steps) {
    if (steps.has(step.id)) problems.push(`Two steps have the id “${step.id}”.`);
    steps.set(step.id, step);
  }
  if (options.maxSteps && plan.steps.length > options.maxSteps) problems.push(`The plan has ${plan.steps.length} steps; a plan holds at most ${options.maxSteps}. Give a node a bigger step, or make a second plan when this one ends.`);
  if (options.maxRequirements && plan.requirements.length > options.maxRequirements) problems.push(`The plan has ${plan.requirements.length} requirements; a plan holds at most ${options.maxRequirements}. Group related deliverables, or defer some to a later plan.`);
  const known = (id: string) => steps.has(id) || Boolean(plan.existing?.has(id));
  const requirementIds = new Set<string>();
  const acceptanceIds = new Set<string>();
  const acceptanceOf = new Map<string, Set<string>>();
  for (const requirement of plan.requirements) {
    if (requirementIds.has(requirement.id)) problems.push(`Two requirements have the id “${requirement.id}”.`);
    requirementIds.add(requirement.id);
    acceptanceOf.set(requirement.id, new Set(requirement.acceptance.map((item) => item.id)));
    for (const item of requirement.acceptance) {
      if (acceptanceIds.has(item.id)) problems.push(`Two acceptance criteria have the id “${item.id}”; ids must be unique across the plan.`);
      acceptanceIds.add(item.id);
    }
  }
  for (const step of plan.steps) {
    for (const before of step.after) if (!known(before)) problems.push(`Step “${step.id}” comes after “${before}”, which is not a step of this plan.`);
    for (const requirement of step.requirementIds) if (!requirementIds.has(requirement)) problems.push(`Step “${step.id}” covers “${requirement}”, which is not a requirement of this plan.`);
    if (options.briefMax && (step.brief ?? "").length > options.briefMax) problems.push(`Step “${step.id}”'s brief is ${(step.brief ?? "").length} characters; keep it to the step's own objective (at most ${options.briefMax}). Where to work, branches, publishing and agent settings go in constraints.`);
    if (CHECKING_KINDS.has(step.kind)) {
      const what = step.kind === "review" ? "Review" : "Verify";
      const target = step.verifies ? steps.get(step.verifies) : undefined;
      if (!step.verifies) problems.push(`${what} step “${step.id}” must name the step it checks (verifies).`);
      else if (!known(step.verifies)) problems.push(`${what} step “${step.id}” checks “${step.verifies}”, which is not a step of this plan.`);
      else if (target && step.kind === "verify" && target.kind !== "build") problems.push(`Verify step “${step.id}” checks “${step.verifies}”, which is not a build step.`);
      else if (target && step.kind === "review" && target.kind !== "build" && target.kind !== "write") problems.push(`Review step “${step.id}” reviews “${step.verifies}”, which is not a build or writing step.`);
      else if (target && !ancestors(steps, step.id).has(step.verifies)) problems.push(`${what} step “${step.id}” must come after the step it checks (“${step.verifies}”): add it to after.`);
      else if (target && step.kind === "review" && step.worker && target.worker && step.worker === target.worker) {
        problems.push(`Review step “${step.id}” goes to the node that does “${step.verifies}”: an independent review is done by another node (or a helper), never by the one whose work it reviews.`);
      }
      const judgeable = new Set(step.requirementIds.flatMap((id) => [...(acceptanceOf.get(id) ?? [])]));
      for (const id of step.acceptanceIds ?? []) if (!judgeable.has(id)) problems.push(`Step “${step.id}” judges “${id}”, which is not an acceptance criterion of the requirements it covers.`);
    } else {
      if (step.verifies) problems.push(`Step “${step.id}” has verifies but is not a verify or review step.`);
      if (step.acceptanceIds?.length) problems.push(`Step “${step.id}” has acceptanceIds, but only verify and review steps judge acceptance criteria.`);
    }
  }
  const cycle = hasCycle(steps);
  if (cycle) problems.push(`The steps' order has a cycle through “${cycle}”.`);
  if (!cycle) problems.push(...parallelProblems(plan, steps));
  const deferred = new Set(plan.deferred.map((row) => row.requirementId));
  for (const id of deferred) if (!requirementIds.has(id)) problems.push(`Deferred “${id}” is not a requirement of this plan.`);
  const covering = (id: string) => plan.steps.filter((step) => step.requirementIds.includes(id));
  const active = plan.requirements.filter((row) => !deferred.has(row.id));
  for (const requirement of active) {
    const steps = covering(requirement.id);
    if (!steps.length) {
      problems.push(`No step covers requirement “${requirement.id}”: add a step for it, or defer it with a reason.`);
      continue;
    }
    for (const item of requirement.acceptance) {
      if (item.proof === "record" && !recordCriterion(item)) {
        problems.push(`Acceptance “${item.id}” has proof record, but it says what the work does: record is only for how the work is made (tests or a spec written before the code, who wrote them). Give it a proof that checks it.`);
      } else if (item.proof !== "record" && item.mandatory !== false && aboutProcess(`${item.id} ${item.text ?? ""}`)) {
        problems.push(`Acceptance “${item.id}” of “${requirement.id}” is about how the work is made, which no check of the finished work can see: set proof: record (the plan's order of steps makes it so, and Ensemble's record of the plan shows it), or say what the work must do instead.`);
      }
    }
    // What the plan's record proves (the order of its steps) needs no check: the steps' order is the lead's to set.
    for (const item of requirement.acceptance.filter((row) => row.mandatory !== false && !recordCriterion(row))) {
      const judged = steps.some((step) => CHECKING_KINDS.has(step.kind) && (!step.acceptanceIds?.length || step.acceptanceIds.includes(item.id)));
      if (!judged) {
        problems.push(`Acceptance “${item.id}” of “${requirement.id}” must be checked, but no verify or review step judges it: add one that covers “${requirement.id}” (or names “${item.id}” in acceptanceIds), or set mandatory: false when it need not be checked.`);
      }
    }
  }
  if (plan.constraints.order === "serial" && !cycle) {
    for (const step of plan.steps) {
      const features = step.requirementIds.filter((id) => !deferred.has(id));
      if (step.kind === "build" && !step.integrates?.length && features.length > 1) problems.push(`Serial order: build step “${step.id}” covers ${features.length} requirements; give each feature its own build step.`);
    }
    for (let index = 1; index < active.length; index += 1) {
      const previous = covering(active[index - 1]!.id);
      const gate = previous.filter((step) => CHECKING_KINDS.has(step.kind));
      const anchors = (gate.length ? gate : previous).map((step) => step.id);
      for (const build of covering(active[index]!.id).filter((step) => step.kind === "build" || step.kind === "write")) {
        const before = ancestors(steps, build.id);
        if (anchors.length && !anchors.some((id) => before.has(id))) {
          problems.push(`Serial order: step “${build.id}” (for “${active[index]!.id}”) must come after ${gate.length ? "the check" : "the work"} of “${active[index - 1]!.id}” (${anchors.map((id) => `“${id}”`).join(" or ")}).`);
        }
      }
    }
  }
  return problems;
}

/** The work a crew's lead hands to a member and never does in its own turns (node/lead-tier.ts). */
export const MEMBER_WORK: ReadonlySet<string> = new Set(["build", "write", "verify", "review"]);

/**
 * A coordinating lead's plan gives building, writing, checking and reviewing to its members: each step that
 * gives such work to the lead itself (`worker` is the lead's id) is a problem naming who could take it.
 * Research and other steps it may keep (it reads and looks things up).
 */
export function selfWorkProblems(steps: ReadonlyArray<Pick<StepLike, "id" | "kind" | "worker">>, leadId: string, members: readonly string[]): string[] {
  const who = members.length ? ` (${members.map((handle) => `@${handle}`).join(", ")})` : "";
  return steps
    .filter((step) => step.worker === leadId && MEMBER_WORK.has(step.kind))
    .map((step) => `Step “${step.id}” gives ${step.kind} work to you, the lead: give it to the member whose role fits${who}. You coordinate and read; members build, write, test and review.`);
}

/**
 * A step as `specTestProblems` judges it: `who` names its member, `role` is its role's id (node/charters.ts), when known;
 * `replaces`, for a revision's step that takes over another, that step and its member.
 */
export type SpecStep = Pick<StepLike, "id" | "kind" | "after" | "verifies" | "tests"> & { who: string; role?: string | null; replaces?: { id: string; who: string } };

/**
 * The steps the lead marked as a tester's tests from the spec (`tests: "spec"`): each is a build (tests are code) of the
 * crew's tester (`role`, when known), written while the build goes on, so it does not come after the build it tests, and
 * a check of that build (verify or review) comes after both and runs them. The build is the one that check verifies.
 */
export function specTestProblems(steps: readonly SpecStep[]): string[] {
  const problems: string[] = [];
  const byId = new Map(steps.map((step) => [step.id, { ...step, requirementIds: [] } as StepLike]));
  for (const tests of steps.filter((step) => step.tests === "spec")) {
    if (tests.kind !== "build") problems.push(`Step “${tests.id}” is tests from the spec (tests: spec): make it kind build.`);
    if (tests.role && tests.role !== "tester") problems.push(`Step “${tests.id}” is tests from the spec, but @${tests.who} is not the crew's tester: give it to the tester, or leave out tests.`);
    const check = steps.find((row) => CHECKING_KINDS.has(row.kind) && row.after.includes(tests.id) && row.verifies && row.verifies !== tests.id && steps.some((build) => build.id === row.verifies && build.kind === "build" && build.who !== tests.who));
    if (!check) {
      // A revision that hands the build these tests check to their own author (graphkit-plain: the tester's fix replacing
      // the coder's stuck build): the build stays its builder's, tried again after the fix.
      const handed = steps.find((row) => row.replaces && row.kind === "build" && row.who === tests.who && row.replaces.who !== tests.who && steps.some((other) => CHECKING_KINDS.has(other.kind) && other.after.includes(tests.id) && other.verifies === row.id));
      if (handed?.replaces) {
        const { id, who } = handed.replaces;
        problems.push(
          `Step “${handed.id}” replaces @${who}'s build “${id}” with @${tests.who}'s work, so the tests from the spec (“${tests.id}”) would check their own author's work. Keep the build @${who}'s: add @${tests.who}'s fix as a step of its own (no replaces), and try “${id}” again after it (a step with replaces: “${id}”, to: “${who}”, after: [“${handed.id}”]).`,
        );
      } else problems.push(`Step “${tests.id}” is tests from the spec: add the check that runs them against the build, after both (kind verify, verifies the build, after: [the build, “${tests.id}”]).`);
      continue;
    }
    if (ancestors(byId, tests.id).has(check.verifies!)) problems.push(`Tests from the spec start at once: “${tests.id}” comes after “${check.verifies}”, the build they test; leave it out of after.`);
  }
  return problems;
}

/**
 * A revision's new steps that name a step the same revision replaces come after (and check) its replacement, as the
 * plan's own steps do (missions-core.ts `replaceStep`): the stuck step is no longer the plan's once it is replaced.
 */
export function repointReplaced<T extends { id: string; after: string[]; verifies?: string | null; replaces?: string }>(steps: readonly T[]): T[] {
  const replaced = new Map(steps.flatMap((step) => (step.replaces ? [[step.replaces, step.id] as const] : [])));
  return steps.map((step) => {
    const to = (id: string) => (id === step.replaces ? id : (replaced.get(id) ?? id));
    const after = [...new Set(step.after.map(to))].filter((id) => id !== step.id);
    return { ...step, after, ...(step.verifies ? { verifies: to(step.verifies) } : {}) };
  });
}

/**
 * One member, one deliverable (node_assign), as the contract's plan: one requirement, the member's step and,
 * with a reviewer, its review. Without a reviewer nobody else judges it, so what done looks like is in the
 * brief and not an acceptance criterion that must pass.
 */
export function assignmentPlan(input: { to: string; deliverable: string; done?: string[]; kind: "build" | "write" | "research" | "other"; folder?: string; reviewer?: string; notes?: string[] }): PlanInput {
  const done = input.done ?? [];
  const brief = [input.deliverable.trim(), !input.reviewer && done.length ? `Done when:\n${done.map((line) => `- ${line}`).join("\n")}` : ""].filter(Boolean).join("\n\n");
  return PlanInput.parse({
    goal: input.deliverable.replace(/\s+/g, " ").trim().slice(0, 500),
    requirements: [{ id: "R1", text: input.deliverable.trim().slice(0, 1000), acceptance: input.reviewer ? done.map((text, index) => ({ id: `A${index + 1}`, text })) : [] }],
    constraints: { ...(input.folder ? { folder: input.folder } : {}), ...(input.notes?.length ? { notes: input.notes } : {}) },
    steps: [
      { id: "work", to: input.to, kind: input.kind, requirementIds: ["R1"], brief: brief.slice(0, BRIEF_MAX) },
      ...(input.reviewer
        ? [{ id: "review", to: input.reviewer, kind: "review" as const, requirementIds: ["R1"], verifies: "work", after: ["work"], brief: `Review @${input.to}'s ${input.kind === "write" ? "writing" : "work"} against what done looks like and your owner's words; approve only when each point holds.` }]
        : []),
    ],
  });
}

/** The constraints as lines for a worker's note: the authoritative rules for where and how to work. */
export function renderConstraints(constraints: Constraints | null | undefined, options: { agentSettings?: boolean } = {}): string {
  if (!constraints) return "";
  const lines: string[] = [];
  const where = [constraints.computer ? `computer ${constraints.computer}` : "", constraints.folder ? `folder ${constraints.folder}` : "", constraints.repos?.length ? `repositories ${constraints.repos.join(", ")}` : ""].filter(Boolean);
  if (where.length) lines.push(`- Where: ${where.join("; ")}.`);
  if (constraints.environment) lines.push(`- Environment: ${constraints.environment} only.`);
  if (constraints.branch) lines.push(`- Branch: ${constraints.branch}.`);
  if (constraints.publish) {
    lines.push(
      `- Publish: ${
        constraints.publish === "none"
          ? "nothing: do not commit or push"
          : constraints.publish === "commit"
            ? "commit locally, do not push"
            : constraints.publish === "push"
              ? "commit and push to the branch above"
              : "commit, push and open a pull request"
      }.`,
    );
  }
  const agent = [constraints.agent, constraints.model, constraints.effort ? `${constraints.effort} effort` : "", constraints.context === "long_context" ? "long context" : ""].filter(Boolean);
  if (agent.length && options.agentSettings !== false) lines.push(`- Agent: ${agent.join(", ")} (already applied to your runs; do not check them).`);
  if (constraints.substitution === "forbid") lines.push("- Never substitute another agent or model.");
  if (constraints.substitution === "ask") lines.push("- Ask before substituting another agent or model.");
  if (constraints.order === "serial") lines.push("- Features go one at a time: each is checked before the next starts.");
  if (constraints.parallel) lines.push(`- Parallel work: ${parallelLine(constraints)}`);
  for (const note of constraints.notes ?? []) lines.push(`- ${note}`);
  return lines.join("\n");
}

/** How an integration step combines the builds: as the mission says, else merge (worktrees) or patch (snapshots); with nothing committed (publish none), always as patches. */
export function integrateHow(constraints: Pick<Constraints, "parallel" | "integrate" | "publish">): "merge" | "rebase" | "patch" {
  if (constraints.publish === "none") return "patch";
  return constraints.integrate ?? (constraints.parallel === "snapshots" ? "patch" : "merge");
}

function parallelLine(constraints: Constraints): string {
  const how = integrateHow(constraints);
  const together = how === "merge" ? "merges their branches into the folder's current branch" : how === "rebase" ? "replays their commits onto the folder's current branch" : "applies their changes to the folder";
  if (constraints.parallel === "worktrees") return `each build works in its own git worktree of the folder, on a local branch of its own; an integration step ${together}. The builds' branches stay on the computer: never push them.`;
  if (constraints.parallel === "snapshots") return "each build works in its own detached copy of the folder (a git worktree without a branch); an integration step applies each one's changes to the folder.";
  return "one checkout of the folder; steps that change it take turns.";
}

/** Merges a revision's constraints into the current ones (a key set to an empty string clears it). */
export function mergeConstraints(current: Constraints, change: Partial<Constraints>): Constraints {
  const next: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(change)) {
    if (value === "" || value === null) delete next[key];
    else if (value !== undefined) next[key] = value;
  }
  return Constraints.parse(next);
}
