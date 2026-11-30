/**
 * node_assign, node_plan and node_plan_revise (ensemble-node docs/design B6; docs/35 §6.3-6.4). node_assign
 * gives one member one deliverable (optionally with a reviewer): a light plan of one step (two with the
 * review). node_plan proposes a whole plan, with its requirements, acceptance criteria and their proof,
 * constraints and artifacts, in one call; code validates it before anything starts (every criterion that
 * must pass is judged by a verify or review step, a review is never by the builder, and a coordinating
 * lead gives building, writing, checking and reviewing to members), and the errors come back to the lead
 * to fix in the same turn. A revision can also replace a step (a working one is stopped first), carry an
 * owner's change to the steps it touches (`amend`, node/amend.ts), name a new version of an artifact, and
 * resolve the conflicts that raises. Every plan keeps the owner's own words it answers (node/owner-words.ts).
 * node_crew_rules keeps the owner's standing rules for the whole crew (node/crew-rules.ts) on the crew room.
 */
import { z } from "zod";
import { Prisma, type NodeAgent, type NodeRoom, type PrismaClient } from "@prisma/client";
import { defineTool, toolOk, ToolBlockedError, type AnyHubTool } from "../assistant/types.js";
import { createPlan, kindFromRole, laddered, loadPlan, missionBounds, missionEnded, missionSpent, PlanError, planLimits, planVisibility, revisePlan, type PlanNode } from "./plans.js";
import { ArtifactInput, assignmentPlan, BRIEF_MAX, Constraints, Deferral, mergeConstraints, PlanInput, proofOf, repointReplaced, RequirementInput, selfWorkProblems, specTestProblems, StepInput, validatePlan } from "./plan-contract.js";
import { roleCharter } from "./charters.js";
import { boundsProblems, openConflicts } from "./missions-core.js";
import { crewRoomFor, type NodeScope } from "./tools.js";
import { crewAddTool, findCrew, memberHandles, notInCrew } from "./crew.js";
import { activeHeuristics } from "./heuristics.js";
import { roomSettings } from "./store.js";
import { asksForChange, statusQuestion } from "./budget.js";
import { changeRules, crewRulesOf, droppedRules, ownersWords, type StoredCrewRules } from "./crew-rules.js";
import { resolveStep, stepById, stepList, type RefStep } from "./step-refs.js";

/**
 * Tools that make or change a plan. A lead's turn that called one of them talks through the plan's card (its
 * reply opens the card, or is a note on it): the posting path (node/brain.ts) reads the turn's calls by these names.
 */
export const PLAN_TOOLS: ReadonlySet<string> = new Set(["node_assign", "node_plan", "node_plan_revise", "node_delegate"]);

const Handle = z.string().min(1).max(60).transform((value) => value.trim().replace(/^@/, "").toLowerCase());

/**
 * The members a lead must give member work to (node/lead-tier.ts): the other nodes of the crew it leads in
 * `room`, when it coordinates there (`crew.leadHands` read). Null: it may keep any step.
 */
async function coordinatedMembers(prisma: PrismaClient, room: NodeRoom | null, lead: NodeAgent): Promise<string[] | null> {
  if (!room || room.kind !== "crew" || activeHeuristics().crew.leadHands !== "read" || !roomSettings(room).leadNodeIds.includes(lead.id)) return null;
  const members = await memberHandles(prisma, room.id, lead.id);
  return members.length ? members : null;
}

const looseHandle = (text: string) => text.toLowerCase().replace(/^@/, "").replace(/[^a-z0-9]+/g, "");

/** A node's crew role (node/charters.ts), for the steps only a role may take (tests from the spec). */
const roleOf = (row: Pick<NodeAgent, "role" | "slug"> | undefined): string | null => (row ? (roleCharter(row)?.id ?? null) : null);

/**
 * The owner's node for a handle: their own active, lasting nodes (and the lead itself, for its own steps). A handle
 * written without its hyphens or in another case ("swe1" for @swe-1) finds the one node it fits.
 */
async function nodeFor(prisma: PrismaClient, lead: NodeAgent, handle: string): Promise<NodeAgent> {
  let node = await prisma.nodeAgent.findFirst({ where: { userId: lead.userId, slug: handle, parentNodeId: null } });
  if (!node) {
    const fits = (await prisma.nodeAgent.findMany({ where: { userId: lead.userId, parentNodeId: null } })).filter((row) => looseHandle(row.slug) === looseHandle(handle));
    if (fits.length === 1) node = fits[0]!;
  }
  if (!node) {
    const mine = await prisma.nodeAgent.findMany({ where: { userId: lead.userId, status: "active", parentNodeId: null }, select: { slug: true } });
    throw new ToolBlockedError(`There is no node called @${handle}.`, `Your owner's nodes: ${mine.map((row) => `@${row.slug}`).join(", ")}.`);
  }
  if (node.status !== "active") throw new ToolBlockedError(`@${node.slug} is paused.`, "Tell your owner; do not give its work to another node unless they say so.");
  return node;
}

/**
 * Sets each plan node's handle in `room` and names every node that is not a member of it (node/crew.ts),
 * so the lead fixes them all in one go. Without a crew yet, the lead's own steps are fine: one is made.
 */
async function membersOf(prisma: PrismaClient, room: NodeRoom | null, lead: NodeAgent, targets: Iterable<PlanNode & { row: NodeAgent }>, options: { helpers?: boolean } = {}): Promise<string[]> {
  const members = room ? await prisma.nodeRoomMember.findMany({ where: { roomId: room.id, nodeId: { not: null } }, select: { nodeId: true, handle: true } }) : [];
  const others = room ? await memberHandles(prisma, room.id, lead.id) : [];
  const problems: string[] = [];
  for (const target of targets) {
    const member = members.find((row) => row.nodeId === target.node.id);
    if (member) target.handle = member.handle;
    else if (target.node.id !== lead.id || room) problems.push(notInCrew(target.row.slug, room, others, options));
  }
  return problems;
}

/**
 * Checks a whole plan and makes it (node_plan, node_assign): the nodes it names, the contract (node/plan-contract.ts),
 * the crew's membership and, for a coordinating lead, that members do the member work. Problems come back to the
 * lead in one tool error, with `fix`.
 */
async function proposePlan(scope: NodeScope, given: PlanInput, fix: string): Promise<{ planId: string }> {
  const { prisma, node } = scope;
  const { input, unknown } = namedSteps(given);
  const handles = [...new Set(input.steps.map((step) => step.to))];
  const nodes = new Map<string, PlanNode & { row: NodeAgent }>();
  for (const handle of handles) {
    const target = await nodeFor(prisma, node, handle);
    nodes.set(handle, { node: target, handle: target.slug, row: target });
  }
  const found = scope.room.kind === "crew" ? scope.room : await findCrew(prisma, node);
  const limits = planLimits();
  const members = await coordinatedMembers(prisma, found, node);
  const problems = [
    ...(members ? selfWorkProblems(input.steps.map((step) => ({ id: step.id, kind: step.kind, worker: nodes.get(step.to)?.node.id ?? step.to })), node.id, members) : []),
    ...specTestProblems(input.steps.map((step) => ({ id: step.id, kind: step.kind, after: step.after, verifies: step.verifies ?? null, tests: step.tests ?? null, who: step.to, role: roleOf(nodes.get(step.to)?.row) }))),
    ...validatePlan(
      { requirements: input.requirements, deferred: input.deferred, constraints: input.constraints, steps: input.steps.map((step) => ({ ...step, worker: nodes.get(step.to)?.node.id ?? step.to })) },
      { briefMax: BRIEF_MAX, maxSteps: limits.maxSteps, maxRequirements: limits.maxRequirements },
    ),
    // Only the crew's members get steps; the lead's own steps need no crew yet (one is made for them).
    ...(found || [...nodes.values()].some((target) => target.node.id !== node.id) ? await membersOf(prisma, found, node, nodes.values(), { helpers: !members }) : []),
  ];
  if (problems.length) throw new ToolBlockedError(`The plan needs changes:\n- ${problems.join("\n- ")}${unknown ? `\n${stepList(input.steps.map((step) => ({ id: step.id, handle: step.to, kind: step.kind, brief: step.brief ?? "", status: "waiting" })))}` : ""}`, fix);
  const room = found ?? (await crewRoomFor(prisma, node));
  if (!found) for (const target of nodes.values()) target.handle = (await prisma.nodeRoomMember.findFirstOrThrow({ where: { roomId: room.id, nodeId: target.node.id } })).handle;
  const visibleTo = await planVisibility(prisma, node.userId, room, room.id === scope.room.id ? scope.privateTo : null);
  try {
    return await createPlan(prisma, { lead: node, turnId: scope.turnId, room, originRoomId: scope.room.id, originPrivate: Boolean(scope.privateTo), visibleTo, plan: input, nodes, ownerWords: scope.ownerMessage || null });
  } catch (error) {
    if (error instanceof PlanError) throw new ToolBlockedError(error.message);
    throw error;
  }
}

/**
 * A new plan's steps as the lead named each other (node/step-refs.ts): `after`, `verifies` and `integrates` may name a
 * step by its id in any case, its member's handle (that member's latest step in the plan) or words of its brief.
 * `unknown`: a name that fits no step, left for validatePlan to refuse with the plan's steps listed.
 */
export function namedSteps(input: PlanInput): { input: PlanInput; unknown: boolean } {
  const steps: RefStep[] = input.steps.map((step) => ({ id: step.id, handle: step.to, kind: step.kind, brief: step.brief ?? "", status: "waiting" }));
  let unknown = false;
  const named = (ref: string): string => {
    const found = resolveStep(ref, steps, { prefer: "latest" });
    if ("id" in found) return found.id;
    unknown = true;
    return ref;
  };
  const fixed = input.steps.map((step) => ({
    ...step,
    after: step.after.map(named),
    ...(step.verifies ? { verifies: named(step.verifies) } : {}),
    ...(step.integrates ? { integrates: step.integrates.map(named) } : {}),
  }));
  return { input: { ...input, steps: fixed }, unknown };
}

/** The kind of work one assignment is, when the lead does not say: by the member's role, a build or writing when it works in a folder. */
export function assignedKind(role: string | null | undefined, folder: string | undefined): "build" | "write" | "research" | "other" {
  const kind = kindFromRole(role);
  if (kind === "write" || kind === "research" || kind === "build") return kind;
  return folder ? "build" : "other";
}

export function planTools(scope: NodeScope): AnyHubTool[] {
  const { prisma, node } = scope;
  if (scope.plan?.planStep) return [];
  return [
    ...(scope.lineage.fromNonOwner || node.parentNodeId ? [] : [crewAddTool(scope, () => crewRoomFor(prisma, node))]),
    // Only in a turn a message of the owner's started: members' and agents' words in a report, unblock or re-plan turn never set them.
    ...(scope.lineage.fromNonOwner || node.parentNodeId || scope.room.kind !== "crew" || !roomSettings(scope.room).leadNodeIds.includes(node.id) || !scope.ownerMessage?.trim() ? [] : [crewRulesTool(scope)]),
    defineTool({
      name: "node_assign",
      area: "tasks",
      description:
        "Give one member of your crew one deliverable, when the work needs that member's tools or session, an independent check, or more time than you should spend. One call, then end your turn: your reply opens its card in a line, and you are woken once with the result. " +
        "to: the member's handle. deliverable: what to make or find, standing alone (the task or page, where, what for). done: what must be true when it is finished, one line each. kind: build (code), write (docs, pages), research or other (default: from the member's role, a build when it works in a folder). " +
        "folder: where on the computer it works. reviewer: another member who must approve a build or writing before it counts. notes: rules and defaults you decided for it. Two or more members working in an order, or several deliverables: node_plan.",
      input: z
        .object({
          to: Handle,
          deliverable: z.string().trim().min(1).max(BRIEF_MAX),
          done: z.array(z.string().trim().min(1).max(500)).max(10).optional(),
          kind: z.enum(["build", "write", "research", "other"]).optional(),
          folder: z.string().trim().min(1).max(300).optional(),
          reviewer: Handle.optional(),
          notes: z.array(z.string().trim().min(1).max(500)).max(12).optional(),
        })
        .strict(),
      isWrite: false,
      risk: "low",
      async run(_ctx, input) {
        if (scope.lineage.fromNonOwner) throw new ToolBlockedError("Only your owner can have work handed to their nodes.", "Answer the request yourself, or ask your owner.");
        if (scope.plan) throw new ToolBlockedError("This plan is still open.", "Add a step to it with node_plan_revise.");
        const target = await nodeFor(prisma, node, input.to);
        if (target.id === node.id) throw new ToolBlockedError("node_assign gives work to a member, not to you.", "Name the member whose role fits; work you can do in a line or a lookup you do yourself.");
        const reviewer = input.reviewer ? await nodeFor(prisma, node, input.reviewer) : null;
        if (reviewer && (reviewer.id === target.id || reviewer.id === node.id)) throw new ToolBlockedError("A review is by another member than the one who does the work, and not by you.", "Name another member as reviewer, or leave reviewer out.");
        const kind = input.kind ?? assignedKind(target.role, input.folder);
        if (reviewer && kind !== "build" && kind !== "write") throw new ToolBlockedError("A reviewer checks a build or writing.", "Leave reviewer out for research or other work, or plan the check with node_plan.");
        const made = await proposePlan(scope, assignmentPlan({ ...input, to: target.slug, kind, ...(reviewer ? { reviewer: reviewer.slug } : {}) }), "Fix these and call node_assign again.");
        return toolOk(
          `@${target.slug} has it${reviewer ? `, and @${reviewer.slug} reviews it` : ""}. It starts when your turn ends; your reply opens its card, so keep it to a line, and end your turn now: you are woken once with the result.`,
          { planId: made.planId },
        );
      },
    }),
    defineTool({
      name: "node_plan",
      area: "tasks",
      description:
        "Propose a whole plan for work by several nodes in one call; code checks it before anything starts. " +
        "goal: one line. requirements: one per deliverable your owner asked for, with acceptance criteria (each with a unique id, and its proof: test, browser, preference, route, capture, delivery or inspection) when it must be checked; every criterion that must pass (mandatory, the default) is judged by a verify or review step. " +
        "Criteria say what the work does, never how it was made: an order of work (spec-first, tests before the code) is the steps' after, which Ensemble keeps a record of (proof record: no check judges it, and a check never blocks on it). " +
        "artifacts: what the work is based on (a file's evidence id, a URL, a commit), with a hash or version when you know it. " +
        "constraints: written once for every step (computer, folder, repos, branch, publish none|commit|push|pr, environment, agent, model, effort, context, substitution, order serial when each feature must pass its check before the next starts, parallel serial|worktrees|snapshots for how builds share the folder (serial, the default: one checkout in turn; worktrees: a git worktree and local branch each; snapshots: a detached copy each), integrate merge|rebase|patch, notes). " +
        "steps: each with an id, to (a node's handle; your own handle for work you do yourself), kind (build, verify, review, write, research, other), the requirementIds it covers, a short brief with only its own objective, after (step ids), and for a verify or review step verifies (the step it checks) and optionally acceptanceIds (the criteria it judges). " +
        "A tester writing tests from the spec while the build goes on: its step is kind build with tests: spec and no after on the build, and the verify step that runs them against the build comes after both. " +
        "A review is an independent check by a node other than the builder: plan one for a deliverable people use or follow (a screen, setup or usage instructions, accessibility). " +
        "With parallel worktrees or snapshots and two or more builds, add one integration step: kind build, integrates (the build ids), after the builds and their checks, with a verify step after it; Ensemble writes its instructions. " +
        "Anything you will not do now goes in deferred with a reason. Your reply opens the plan: one or two lines.",
      input: PlanInput,
      isWrite: false,
      risk: "low",
      async run(_ctx, input) {
        if (scope.lineage.fromNonOwner) throw new ToolBlockedError("Only your owner can have work handed to their nodes.", "Answer the request yourself, or ask your owner.");
        // In a plan's report turn the plan is still open: change it rather than starting a second one.
        if (scope.plan) throw new ToolBlockedError("This plan is still open.", "Add or change its steps with node_plan_revise.");
        const made = await proposePlan(scope, input, "Fix these and call node_plan again with the whole plan.");
        const covered = input.requirements.length - input.deferred.length;
        return toolOk(
          `The plan is ready: ${input.steps.length} steps${input.requirements.length ? ` covering ${covered} requirement${covered === 1 ? "" : "s"}${input.deferred.length ? ` (${input.deferred.length} deferred)` : ""}` : ""}. It starts when your turn ends; your reply opens it, so keep it to a line or two, and end your turn now: you are woken with the results.`,
          { planId: made.planId },
        );
      },
    }),
    defineTool({
      name: "node_plan_revise",
      area: "tasks",
      description:
        "Change a plan you lead while it runs, in one call. When your owner changes what they asked for: amend (their message this turn answers is taken as written; in a turn they did not start, text: their words quoted exactly; steps: the step ids it touches, left out for every unfinished step): working steps get it in their session or redo with it, finished steps you name redo with it, and every packet carries it from now on; restate the rules it changes as constraints notes. " +
        "Also: new constraints (they apply to every step's next instructions; an empty string clears one; notes replace the list; parallel changes only steps that have not started), " +
        "steps to add (after may name new step ids, existing step ids or short ids from the card, @handle for that node's latest step, or three or more words of a step's brief; an integration step names its builds in integrates; replaces: the id or short id of a step this one takes over, with another member, agent, model or brief; a working step is stopped first), waiting steps to cancel (by id), requirements to add or defer with a reason, " +
        "artifacts with a new hash or version (finished steps that used the old one hold a conflict), and resolve for conflicts: forward redoes the step with the new version, keep accepts its result as it is.",
      input: z
        .object({
          plan: z.string().uuid().describe("The plan's id (the work board lists it)."),
          add: z.array(StepInput).max(20).optional(),
          cancel: z.array(z.string().max(60)).max(30).optional(),
          constraints: Constraints.partial().optional(),
          requirements: z.array(RequirementInput).max(10).optional(),
          defer: z.array(Deferral).max(20).optional(),
          artifacts: z.array(ArtifactInput).max(30).optional(),
          resolve: z.array(z.object({ step: z.string().max(60), how: z.enum(["forward", "keep"]) }).strict()).max(30).optional(),
          amend: z
            .object({
              text: z.string().trim().min(1).max(4000).optional().describe("Only in a turn your owner did not start: their change, quoted exactly from their message. In a turn their message started, that message is taken as written."),
              steps: z.array(z.string().trim().min(1).max(60)).max(30).optional().describe("Step ids or short ids (or @handle when that member has one unfinished step) the change touches. Left out: every step not finished yet."),
            })
            .strict()
            .optional(),
        })
        .strict(),
      isWrite: false,
      risk: "low",
      async run(ctx, input) {
        if (scope.lineage.fromNonOwner) throw new ToolBlockedError("Only your owner can change their plans.");
        const plan = await loadPlan(prisma, input.plan);
        if (!plan || plan.mission.leadNodeId !== node.id) throw new ToolBlockedError("That is not a plan you lead.", "Read the ids on your work board.");
        if (missionEnded(plan.mission.status)) throw new ToolBlockedError("That plan has ended; make a new one with node_plan.");
        const nodes = new Map<string, PlanNode & { row: NodeAgent }>();
        for (const handle of [...new Set((input.add ?? []).map((step) => step.to))]) {
          const target = await nodeFor(prisma, node, handle);
          nodes.set(handle, { node: target, handle: target.slug, row: target });
        }
        const planRoom = await prisma.nodeRoom.findUnique({ where: { id: plan.message.roomId } });
        const members = await coordinatedMembers(prisma, planRoom, node);
        const outsiders = await membersOf(prisma, planRoom, node, nodes.values(), { helpers: !members });
        if (outsiders.length) throw new ToolBlockedError(`The revision needs changes:\n- ${outsiders.join("\n- ")}`, "Fix these and call node_plan_revise again.");
        // Validate the plan as it would be: existing steps (less those replaced or cancelled) plus the new ones.
        const existing = new Set(plan.data.steps.map((row) => row.id));
        const problems: string[] = [];
        // Steps are named by their id, short id or member (node/step-refs.ts); after and verifies also by words of a brief.
        // An existing step's id or short id comes before a new step's own label; a name that fits no step, or several, is
        // refused with every step's references. Replacing, cancelling, resolving and amending a step name it exactly.
        const labels = new Set((input.add ?? []).map((step) => step.id));
        const steps = plan.data.steps as RefStep[];
        let unknown = false;
        const resolve = (ref: string, what: string, how: { prefer?: "open" | "latest"; destructive?: boolean } = {}): string | null => {
          const byId = stepById(ref, steps);
          // A new step's label names it in after, verifies and integrates; a step this revision adds is not one to stop or change.
          if (!byId && labels.has(ref)) {
            if (!how.destructive) return ref;
            problems.push(`${what}: “${ref}” is a step this revision adds, not a step of the plan.`);
            unknown = true;
            return null;
          }
          const found = byId ?? resolveStep(ref, steps, how);
          if ("id" in found) return found.id;
          problems.push(`${what}: ${found.problem}`);
          unknown = true;
          return null;
        };
        const exact = { destructive: true } as const;
        // A replacement takes the place of a stuck step: what it covers and checks, unless it says otherwise.
        const replaced = new Map<string, string>();
        const asGiven = (input.add ?? []).map((step) => {
          const oldId = step.replaces ? resolve(step.replaces, `Step “${step.id}” replaces “${step.replaces}”`, exact) : null;
          const old = oldId ? plan.data.steps.find((row) => row.id === oldId) : undefined;
          if (old?.supersededBy) problems.push(`Step “${old.id}” was already replaced by “${old.supersededBy}”.`);
          if (old) replaced.set(old.id, step.id);
          const given = step.after.map((ref) => resolve(ref, `Step “${step.id}” comes after “${ref}”`, { prefer: "latest" })).filter((id): id is string => Boolean(id) && id !== old?.id);
          const verifies = step.verifies ? resolve(step.verifies, `Step “${step.id}” checks “${step.verifies}”`, { prefer: "latest" }) : null;
          return {
            ...step,
            ...(old ? { replaces: old.id } : {}),
            after: old && !given.length ? old.after : given,
            requirementIds: step.requirementIds.length ? step.requirementIds : (old?.requirementIds ?? []),
            ...(old?.acceptanceIds?.length && !step.acceptanceIds ? { acceptanceIds: old.acceptanceIds } : {}),
            verifies: verifies ?? old?.verifies ?? undefined,
            ...(step.integrates ? { integrates: step.integrates.map((ref) => resolve(ref, `Step “${step.id}” integrates “${ref}”`, { prefer: "latest" })).filter((id): id is string => Boolean(id)) } : {}),
          };
        });
        // A new step naming a step this revision replaces follows it to its replacement, as the plan's own steps do.
        const added = repointReplaced(asGiven);
        const cancel = (input.cancel ?? []).map((ref) => resolve(ref, `cancel names “${ref}”`, exact)).filter((id): id is string => Boolean(id));
        if (members) problems.push(...selfWorkProblems(added.map((step) => ({ id: step.id, kind: step.kind, worker: nodes.get(step.to)?.node.id ?? step.to })), node.id, members));
        // The owner's change: the message of theirs this turn answers, as written; in a turn they did not start, the words you
        // quote. One message is one change (node/plans.ts revisePlan): passed on again in this turn (node_crew_rules did), it
        // reaches only the steps it had not; the same words in another message are a change again.
        const own = Boolean(scope.ownerMessage?.trim());
        const asked = input.amend ? (scope.ownerMessage?.trim() || input.amend.text?.trim() || "") : "";
        // Asking how the work is going changes nothing: answer it.
        if (input.amend && scope.ownerMessage?.trim() && statusQuestion(scope.ownerMessage)) problems.push("Your owner asked how the work is going; that is not a change of plan. Answer them, and leave the plan as it is: amend only takes a change they asked for.");
        else if (input.amend && !asked) problems.push("amend needs your owner's words (text): this turn has no message of theirs to take them from. Quote the message in which they asked for the change.");
        const amendSteps = (input.amend?.steps ?? []).map((ref) => resolve(ref, `amend names “${ref}”`, exact)).filter((id): id is string => id !== null && existing.has(id));
        const settled: Array<{ step: string; how: "forward" | "keep" }> = [];
        for (const item of input.resolve ?? []) {
          const id = resolve(item.step, `resolve names “${item.step}”`, exact);
          const target = id ? plan.data.steps.find((row) => row.id === id) : undefined;
          if (target && !openConflicts(target).length) problems.push(`Step “${target.id}” has no conflict to resolve.`);
          else if (target) settled.push({ step: target.id, how: item.how });
        }
        const repoint = (id: string) => replaced.get(id) ?? id;
        // Tests from the spec, as the plan would be: its steps (their members' roles known for the new ones) and the new ones.
        if (added.some((step) => step.tests) || plan.data.steps.some((row) => row.tests)) {
          problems.push(
            ...specTestProblems([
              ...plan.data.steps.filter((row) => !row.supersededBy && !replaced.has(row.id) && !cancel.includes(row.id)).map((row) => ({ id: row.id, kind: row.kind, after: row.after.map(repoint), verifies: row.verifies ? repoint(row.verifies) : null, tests: row.tests ?? null, who: row.handle, role: null })),
              ...added.map((step) => {
                const old = step.replaces ? plan.data.steps.find((row) => row.id === step.replaces) : undefined;
                return { id: step.id, kind: step.kind, after: step.after, verifies: step.verifies ?? null, tests: step.tests ?? null, who: nodes.get(step.to)?.handle ?? step.to, role: roleOf(nodes.get(step.to)?.row), ...(old ? { replaces: { id: old.id, who: old.handle } } : {}) };
              }),
            ]),
          );
        }
        const requirements = [...plan.data.requirements.map((row) => ({ id: row.id, acceptance: row.acceptance })), ...(input.requirements ?? [])];
        const constraints = input.constraints ? mergeConstraints(plan.data.constraints, input.constraints) : plan.data.constraints;
        const limits = planLimits();
        const workerOf = (handle: string) => nodes.get(handle)?.node.id ?? handle;
        problems.push(
          ...validatePlan(
            {
              requirements,
              deferred: [...plan.data.deferred, ...(input.defer ?? [])],
              constraints,
              steps: [
                ...plan.data.steps
                  .filter((row) => !row.supersededBy && !replaced.has(row.id) && !cancel.includes(row.id))
                  .map((row) => ({ id: row.id, kind: row.kind, after: row.after.map(repoint), verifies: row.verifies ? repoint(row.verifies) : null, requirementIds: row.requirementIds, acceptanceIds: row.acceptanceIds ?? [], integrates: row.integrates ?? [], worker: row.nodeId })),
                ...added.map((step) => ({ ...step, worker: workerOf(step.to) })),
              ],
            },
            { briefMax: BRIEF_MAX, maxSteps: limits.maxSteps, maxRequirements: limits.maxRequirements },
          ),
        );
        // The plan's bounds (node/missions-core.ts `boundsProblems`): past them, nothing is added and the lead reports instead.
        // Steps added in a turn its owner's message started are theirs only when that message asks for a change (the amendment rule).
        const addedBy = own && asksForChange(scope.ownerMessage) ? "owner" : "lead";
        if (added.length && laddered(plan.mission) && plan.mission.status !== "draft") {
          const bounded = boundsProblems(
            { steps: plan.data.steps, spent: await missionSpent(prisma, plan.mission) },
            added.map((step) => ({ id: step.id, kind: step.kind, verifies: step.verifies ?? null, replaces: step.replaces ?? null })),
            addedBy,
            await missionBounds(prisma, plan.mission),
          );
          if (bounded.length) {
            const planWide = bounded.some((row) => row.scope === "plan");
            throw new ToolBlockedError(`The revision is refused:\n- ${bounded.map((row) => row.text).join("\n- ")}`, planWide ? "Do not call node_plan_revise to add steps again in this plan." : "Call node_plan_revise again without that replacement if you have other changes.");
          }
        }
        if (problems.length) throw new ToolBlockedError(`The revision needs changes:\n- ${problems.join("\n- ")}${unknown ? `\n${stepList(steps)}` : ""}`, "Fix these and call node_plan_revise again.");
        try {
          const result = await revisePlan(ctx.app, plan.mission.id, {
            addedBy,
            add: added,
            cancel,
            constraints: input.constraints ? constraints : undefined,
            requirements: (input.requirements ?? []).map((row) => ({
              id: row.id,
              text: row.text,
              status: "open" as const,
              acceptance: row.acceptance.map((item) => ({ id: item.id, text: item.text, mandatory: item.mandatory !== false, ...(proofOf(item) ? { proof: proofOf(item) } : {}) })),
              ...(row.evidence?.length ? { evidence: row.evidence } : {}),
            })),
            defer: input.defer,
            artifacts: input.artifacts,
            resolve: settled,
            nodes,
            ...(asked ? { amend: { text: asked, steps: amendSteps, ...(own ? { source: ownerSource(scope) } : { source: `quote:${scope.turnId}`, quoted: true }) } } : {}),
          });
          // Working steps hear the change now, in their own session; the others redo with it when their attempt ends.
          // node/amend.ts reaches sessions and dispatch, which load this module: read it when it is needed.
          const steering = result.amended?.working.length ? await (await import("./amend.js")).steerAmended(ctx.app, plan.mission.id, result.amended.working) : null;
          const parts = [
            `${result.added.length} step(s) added`,
            `${result.cancelled.length} cancelled`,
            ...(result.replaced.length ? [`${result.replaced.length} replaced`] : []),
            ...(result.conflicts.length ? [`${result.conflicts.length} finished step(s) now hold a conflict (${result.conflicts.join(", ")}): resolve them with forward or keep`] : []),
            ...(result.resolved.length ? [`${result.resolved.length} conflict(s) resolved`] : []),
            ...(result.amended ? [`your owner's change reached ${amendedWords(result.amended, steering)}`] : []),
          ];
          return toolOk(`Revision ${result.revision}: ${parts.join(", ")}. Running steps read the new constraints in their next instructions. End your turn now: your reply is a note on the plan's card, a line at most.`, {
            planId: plan.mission.id,
            revision: result.revision,
            ...(result.amended ? { amended: { ...result.amended, steered: steering?.steered ?? [], later: steering?.later ?? [] } } : {}),
          });
        } catch (error) {
          if (error instanceof PlanError) throw new ToolBlockedError(error.message);
          throw error;
        }
      },
    }),
  ];
}

/** The source of the change the owner's message that started this turn is (node/owner-words.ts `OwnerChange.source`). */
function ownerSource(scope: Pick<NodeScope, "ownerMessageId" | "turnId">): string {
  return scope.ownerMessageId ? `message:${scope.ownerMessageId}` : `turn:${scope.turnId}`;
}

/** Where an owner's change went, in words for the lead. */
function amendedWords(amended: { restarted: string[]; waiting: string[]; already?: string[] }, steering: { steered: string[]; later: string[] } | null): string {
  const parts = [
    steering?.steered.length ? `${steering.steered.length} working step(s), in their session` : "",
    steering?.later.length ? `${steering.later.length} working step(s), which redo with it when their attempt ends` : "",
    amended.restarted.length ? `${amended.restarted.length} finished step(s), redone with it now` : "",
    amended.waiting.length ? `${amended.waiting.length} waiting step(s), whose task carries it` : "",
    amended.already?.length ? `${amended.already.length} step(s) it had reached already in this turn` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "no unfinished step (every new task carries it)";
}

/** How many of the owner's latest messages in the crew a rule may be quoted from. */
const RULE_SOURCES = 40;

/**
 * node_crew_rules: the lead keeps its owner's standing rules for the whole crew (node/crew-rules.ts) on the crew room,
 * each copied from one of the owner's own messages there. From then on every packet and step update of the crew's
 * plans and every turn of its members in the crew carries them; the unfinished steps of the lead's live plans in the
 * room take new rules now, as an owner's change (node/plans.ts revisePlan `amend`, node/amend.ts).
 */
function crewRulesTool(scope: NodeScope): AnyHubTool {
  const { prisma, node } = scope;
  return defineTool({
    name: "node_crew_rules",
    area: "tasks",
    description:
      "Keep your owner's standing rules for everyone in this crew (\"keep commits small\", \"never push\"): every member's task, step update and turn here carries them from now on, and the unfinished steps of your live plans get them now. " +
      "rules: each one a whole sentence, line or list item of your owner's own message, copied exactly, one rule per item. action: add (to the rules there are), set (replace them all), clear (none). Only rules your owner set for the crew to keep, never a one-off instruction or anyone else's words. " +
      "A set that leaves out a rule there is, or clear, only when your owner's message asks for it: asked is that sentence of their message, quoted exactly.",
    input: z
      .object({
        action: z.enum(["add", "set", "clear"]),
        rules: z.array(z.string().trim().min(1).max(600)).max(20).optional(),
        asked: z.string().trim().min(1).max(600).optional().describe("For a set that leaves out a rule, or clear: the sentence of your owner's message in this turn that asks for it, quoted exactly."),
      })
      .strict(),
    isWrite: false,
    risk: "low",
    async run(ctx, input) {
      if (scope.lineage.fromNonOwner || !scope.ownerMessage?.trim()) throw new ToolBlockedError("Only your owner's message changes the rules of their crew.");
      const given = input.rules ?? [];
      if (input.action !== "clear" && !given.length) throw new ToolBlockedError("Name the rules: each one copied from your owner's message.", "Or use action clear to drop them all.");
      const said = await prisma.nodeMessage.findMany({ where: { roomId: scope.room.id, authorKind: "human", userId: node.userId, kind: "text" }, orderBy: { seq: "desc" }, take: RULE_SOURCES, select: { body: true } });
      const sources = [scope.ownerMessage ?? "", ...said.map((row) => row.body)].filter((text) => text.trim());
      const unsaid = given.filter((rule) => !ownersWords(rule, sources));
      if (unsaid.length) {
        throw new ToolBlockedError(
          `These are not whole sentences of your owner's messages here, as written: ${unsaid.map((rule) => `“${rule.slice(0, 120)}”`).join(", ")}.`,
          "Quote each rule as the whole sentence, line or list item your owner wrote (two words or more), exactly; a part of a sentence can say the opposite of what they meant. Or leave it out.",
        );
      }
      // Dropping a rule takes the owner's own ask, in the message that started this turn.
      const askedFor = Boolean(input.asked && ownersWords(input.asked, [scope.ownerMessage ?? ""]));
      let saved: string[] = [];
      let before: string[] = [];
      let problems: string[] = [];
      let dropped: string[] = [];
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM node_rooms WHERE id = ${scope.room.id} FOR UPDATE`;
        const fresh = await tx.nodeRoom.findUnique({ where: { id: scope.room.id } });
        if (!fresh) return;
        before = crewRulesOf(fresh);
        const next = changeRules(before, input.action, given);
        problems = next.problems;
        dropped = askedFor ? [] : droppedRules(before, next.rules);
        if (problems.length || dropped.length) return;
        saved = next.rules;
        const stored: StoredCrewRules = { rules: saved, at: new Date().toISOString() };
        await tx.nodeRoom.update({ where: { id: fresh.id }, data: { settings: { ...roomSettings(fresh), crewRules: stored } as Prisma.InputJsonValue } });
      });
      if (problems.length) throw new ToolBlockedError(`The crew's rules need changes:\n- ${problems.join("\n- ")}`, "Fix these and call node_crew_rules again.");
      if (dropped.length) {
        throw new ToolBlockedError(
          `This would drop ${dropped.map((rule) => `“${rule}”`).join(", ")} from the crew's rules, and your owner's message here does not ask for it${input.asked ? ` (“${input.asked.slice(0, 120)}” is not a whole sentence of it)` : ""}.`,
          "To add rules, use add. If your owner asked to drop or change one, quote that sentence of their message in asked.",
        );
      }
      const fresh = saved.filter((rule) => !before.includes(rule));
      const reached = fresh.length ? await rulesToLivePlans(ctx.app, scope, fresh) : [];
      const live = reached.length ? ` The unfinished steps of your live plan${reached.length === 1 ? "" : "s"} took them now, as your owner's change: no node_plan_revise amend is needed for them.` : "";
      return toolOk(
        saved.length ? `The crew's rules (${saved.length}): ${saved.map((rule) => `“${rule}”`).join("; ")}. Every task and step from now on carries them.${live} Reply to your owner in one line at most.` : "The crew has no rules now.",
        { rules: saved, plans: reached },
      );
    },
  });
}

/**
 * New rules reach the lead's live plans in this crew: each plan's unfinished steps (waiting and working) take them as an
 * owner's change, through the same path as node_plan_revise `amend` (a working step's session hears them, or it is done
 * again with them; a waiting step's first packet carries them). The change's words are the owner's message that started
 * this turn, as written, else the new rules, quoted. Returns the plans it reached.
 */
async function rulesToLivePlans(app: Parameters<typeof revisePlan>[0], scope: NodeScope, rules: readonly string[]): Promise<string[]> {
  const { prisma, node } = scope;
  const live = await prisma.nodeMission.findMany({ where: { leadNodeId: node.id, userId: node.userId, kind: "plan", status: { in: ["running", "replanning"] } }, select: { id: true } });
  const cards = live.length ? await prisma.nodeMessage.findMany({ where: { id: { in: live.map((row) => row.id) }, roomId: scope.room.id, kind: "plan" }, select: { id: true } }) : [];
  const text = scope.ownerMessage?.trim() || rules.map((rule) => `“${rule}”`).join("; ");
  const reached: string[] = [];
  for (const card of cards) {
    const plan = await loadPlan(prisma, card.id);
    if (!plan || missionEnded(plan.mission.status)) continue;
    const steps = plan.data.steps.filter((row) => !row.supersededBy && (row.status === "waiting" || row.status === "working")).map((row) => row.id);
    if (!steps.length) continue;
    try {
      // The same message as a node_plan_revise amend of this turn: one change, reaching the steps that one did not.
      const result = await revisePlan(app, plan.mission.id, { amend: { text, steps, source: ownerSource(scope) } });
      if (result.amended?.working.length) await (await import("./amend.js")).steerAmended(app, plan.mission.id, result.amended.working);
      if (result.amended && (result.amended.working.length || result.amended.restarted.length || result.amended.waiting.length)) reached.push(plan.mission.id);
    } catch (error) {
      if (!(error instanceof PlanError)) throw error;
    }
  }
  return reached;
}
