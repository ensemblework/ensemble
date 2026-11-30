/**
 * Tools only Ensemble Node turns get (docs/35 §7), on top of every Ensemble assistant tool.
 * Talking in rooms is what a node is for, so these never wait for Apply; what they post still
 * follows the room's rules (private threads stay private, shared rooms ask the owner first).
 */
import { createHash } from "node:crypto";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { NodeAgent, NodeMessage, NodeRoom, PrismaClient } from "@prisma/client";
import { defineTool, toolOk, ToolBlockedError, type AnyHubTool } from "../assistant/types.js";
import type { Device } from "@prisma/client";
import { appendLedger } from "../lib/ledger.js";
import { truncateText } from "../lib/text.js";
import { deviceOnline } from "../devices/constants.js";
import { askDeviceFor } from "../devices/file-relay.js";
import { CodeAnswer } from "../remote/contract.js";
import { refusedPath } from "../workspace/folder-read.js";
import { sessionTools } from "./sessions.js";
import { secretTools } from "./node-secrets.js";
import { helperGrant, helperRoomOf, helperTools } from "./helpers.js";
import { deviceTools } from "./device-tools.js";
import { webTaskTool } from "./web-task.js";
import { addNode, addPerson, freeRoomTitle, mentionsFor, postMessage, roomPeople } from "./store.js";
import { crewMember, findCrew, notInCrew } from "./crew.js";
import { acceptanceFor, addStep, finishStep, kindFromRole, loadPlan, PlanError, planVisibility, startPlan, stepPending, stopPlans, type PlanLink } from "./plans.js";
import { specTests } from "./packet.js";
import { enqueueTurn, type DispatchOutcome } from "./queue.js";
import { planTools } from "./plan-tools.js";
import { BLOCKED_BY, STEP_KINDS, StepReport, verdictOf } from "./report.js";
import { overviewTool } from "./overview.js";
import { routineTools } from "./routine-tools.js";
import { attachToTurn, MAX_MEDIA, ownerMedia } from "./media.js";
import { peerRequestTool } from "./peer-requests.js";
import { KEY_CHARS, MEMORY_CHARS, MEMORY_INPUT_CHARS, MEMORY_SCOPES, MemoryRefused, rememberLong } from "./memory.js";
import { skillTool } from "./skills.js";
import { nodeResearchTools } from "../assistant/tools/research.js";

export type Lineage = { rootMessageId: string | null; botDepth: number; fromNonOwner: boolean };

export type NodeScope = {
  prisma: PrismaClient;
  node: NodeAgent;
  room: NodeRoom;
  lineage: Lineage;
  /** Set when the turn read only a private thread: what it posts stays in that thread. */
  privateTo: string[] | null;
  /** Only the owner reads this turn's thread (a DM, a crew, or a private thread) and only the owner started it. */
  ownerOnly: boolean;
  /** For questions to the owner's paired computer (devices/file-relay.ts). */
  redis: Parameters<typeof askDeviceFor>[0];
  /** Routes a message it posted (node/queue.ts `dispatchMessage`): who it woke, and the brake that stopped it, if one did. */
  dispatch: (message: NodeMessage) => Promise<DispatchOutcome | void>;
  /** The turn: a plan made in it opens with its reply (node/plans.ts). */
  turnId: string;
  /** A plan's turn: a step's node doing its step, or the lead reporting (planStep null). */
  plan: PlanLink | null;
  /** The turn's own signal: it ends when the turn is stopped, merged or parked (web_task stops with it). */
  signal?: AbortSignal;
  /** A crew lead that coordinates (node/lead-tier.ts): tool texts point it at its members, never at sessions or its own hands. */
  coordinating?: boolean;
  /** What the owner wrote (this turn's new messages, or their last ones in this thread when it carries on work): web_task acts on a site by their words. */
  ownerWords?: string;
  /**
   * The owner's own message(s) this turn was started by, as written; empty when they did not start it (a plan's
   * report, re-plan or unblock turn, a run's end, a routine). Only these are stored as the owner's words of a plan.
   */
  ownerMessage?: string;
  /** The id of the owner's message that started this turn, with `ownerMessage`: one message is one change of a plan. */
  ownerMessageId?: string;
};

/** Whether the owner let this node read files on their paired computers (off unless they turned it on). */
export function computerFilesOn(node: Pick<NodeAgent, "autonomy">): boolean {
  const autonomy = (node.autonomy && typeof node.autonomy === "object" ? node.autonomy : {}) as Record<string, unknown>;
  return autonomy.computerFiles === true;
}

const FILE_ASK_MS = 20_000;
const SEARCH_ASK_MS = 55_000;
const FILE_TEXT_CHARS = 60_000;

export function sharedRoomsAuto(node: Pick<NodeAgent, "autonomy">): boolean {
  const autonomy = (node.autonomy && typeof node.autonomy === "object" ? node.autonomy : {}) as Record<string, unknown>;
  return autonomy.sharedRooms === "auto";
}

/**
 * Posts as the node: privately when the turn was private, as a draft for the owner in a room
 * with other people (unless the owner lets this node post there on its own), otherwise to all.
 */
export async function postAsNode(
  scope: Pick<NodeScope, "prisma" | "node" | "lineage" | "dispatch">,
  room: NodeRoom,
  body: string,
  privateTo: string[] | null,
  extra: { data?: Record<string, unknown>; roomBound?: string } = {},
): Promise<{ message: NodeMessage; drafted: boolean; routed?: DispatchOutcome }> {
  const { prisma, node, lineage } = scope;
  const owner = node.userId;
  const members = await prisma.nodeRoomMember.findMany({ where: { roomId: room.id } });
  const people = await roomPeople(prisma, room.id);
  const shared = people.some((accountId) => accountId !== owner);
  const visibleTo = privateTo ?? [];
  const lineageData = { fromNonOwner: lineage.fromNonOwner };
  // Where other people read, only a room-bound turn's own reply in that room (`roomBound`, node/audience.ts) may
  // post at once, and only when the owner lets this node post there. Anything else (node_post, a helper's reply,
  // any owner-wide turn) would move what it read to a wider audience: it is always the owner's draft.
  const direct = sharedRoomsAuto(node) && extra.roomBound === room.id;
  if (visibleTo.length === 0 && shared && !direct) {
    const { message } = await postMessage(prisma, {
      roomId: room.id,
      userId: owner,
      authorKind: "node",
      authorNodeId: node.id,
      kind: "approval",
      body,
      data: { type: "post", status: "pending", ...lineageData, ...(extra.data ?? {}) },
      visibleTo: [owner],
      rootMessageId: lineage.rootMessageId,
      botDepth: lineage.botDepth,
    });
    return { message, drafted: true };
  }
  const { message } = await postMessage(prisma, {
    roomId: room.id,
    userId: owner,
    authorKind: "node",
    authorNodeId: node.id,
    body,
    data: { ...lineageData, ...(extra.data ?? {}) },
    visibleTo,
    mentions: mentionsFor(body, members, visibleTo),
    rootMessageId: lineage.rootMessageId,
    botDepth: lineage.botDepth,
  });
  const routed = await scope.dispatch(message);
  return { message, drafted: false, ...(routed ? { routed } : {}) };
}

/** Why a message a node posted did not wake the node it named (node/router.ts brakes), in words for the node. */
function notWoken(routed: DispatchOutcome): string {
  if (routed.brake === "duplicate" || routed.brake === "cycle") return "it repeats what was already said there, so the loop brake stopped it";
  if (routed.brake === "streak") return "there were too many node messages in a row there";
  if (routed.brake === "depth") return "this chain of node messages is at its limit";
  return "it cannot take a turn now";
}

/** The crew room this node leads for its owner (else the first crew it is in), made on first use. */
export async function crewRoomFor(prisma: PrismaClient, node: NodeAgent): Promise<NodeRoom> {
  const found = await findCrew(prisma, node);
  if (found) return found;
  const title = await freeRoomTitle(prisma, node.userId, `${node.name}'s crew`);
  return prisma.$transaction(async (tx) => {
    const room = await tx.nodeRoom.create({ data: { userId: node.userId, kind: "crew", title, settings: { leadNodeIds: [node.id] } } });
    await addPerson(tx, room.id, node.userId, "owner");
    await addNode(tx, room.id, node);
    return room;
  });
}

const Handle = z.string().min(1).max(60).transform((value) => value.trim().replace(/^@/, "").toLowerCase());


/**
 * Read-only looks at the owner's paired computer, inside the folders that computer shares with
 * Ensemble, through the same relay and the same switches as the Code tab (`ensemble browse on`; the
 * computer checks every call again). Offered only when the owner turned it on for this node and only
 * the owner reads the turn: what a file says never reaches a room with other people.
 */
function computerFilesTool(scope: NodeScope): AnyHubTool {
  const { prisma, node } = scope;
  return defineTool({
    name: "node_computer_files",
    area: "tasks",
    description:
      "Look at files on your owner's paired computer, inside the folders it shares with Ensemble. action folders: the folders you may use. " +
      "list: a folder's contents (path: a subfolder). read: a text file (path). search: lines containing `query` in a git folder. " +
      `Read-only; files of keys and secrets are never shown. ${scope.coordinating ? "Anything outside these folders, and every change to files, is a member's work: give it with node_assign or node_plan." : "For anything outside these folders, or to change files, have a coding agent do it (node_session_start or node_session_send)."}`,
    input: z.object({
      action: z.enum(["folders", "list", "read", "search"]),
      computer: z.string().max(120).optional().describe("The computer's name, when your owner has more than one."),
      folder: z.string().max(4096).optional().describe("One of the folders action folders listed (required for list, read and search)."),
      path: z.string().max(1000).optional().describe("Inside the folder: a subfolder for list, a file for read."),
      query: z.string().min(1).max(200).optional().describe("Text to find, for search."),
    }).strict(),
    isWrite: false,
    readOnly: true,
    risk: "low",
    async run(_ctx, input) {
      if (!scope.ownerOnly || scope.lineage.fromNonOwner) throw new ToolBlockedError("Files on your owner's computer are read only in a chat with just your owner.");
      const device = await pickComputer(prisma, node.userId, input.computer);
      if (input.action !== "folders" && !input.folder) throw new ToolBlockedError("Name the folder (from action folders).");
      if ((input.action === "read" || input.action === "list") && input.path && refusedPath(input.path)) throw new ToolBlockedError(refusedPath(input.path)!);
      if (input.action === "read" && !input.path) throw new ToolBlockedError("Name the file to read (path).");
      if (input.action === "search" && !input.query) throw new ToolBlockedError("Say what to search for (query).");
      const call =
        input.action === "folders" ? { path: "/api/code/repos", query: {} }
        : input.action === "list" ? { path: "/api/code/tree", query: { repo: input.folder!, path: input.path ?? "" } }
        : input.action === "read" ? { path: "/api/code/file", query: { repo: input.folder!, path: input.path! } }
        : { path: "/api/code/search", query: { repo: input.folder!, q: input.query! } };
      const raw = await askDeviceFor(scope.redis, { deviceId: device.id, event: "code.request", data: { method: "GET", ...call } }, input.action === "search" ? SEARCH_ASK_MS : FILE_ASK_MS);
      if (!raw) throw new ToolBlockedError(`${device.name} did not answer. It may be asleep or busy; try again.`);
      const answer = CodeAnswer.safeParse(raw);
      if (!answer.success) throw new ToolBlockedError(`${device.name} sent an answer that could not be read.`);
      const body = (answer.data.body ?? {}) as Record<string, unknown>;
      if (answer.data.status >= 400) {
        throw new ToolBlockedError(
          `${device.name} refused: ${typeof body.error === "string" ? body.error : `status ${answer.data.status}`}`,
          "Only the folders that computer shares can be read. Your owner can add one there (`ensemble folders add <path>`), or a coding agent can do the work (node_session_start).",
        );
      }
      await appendLedger({ userId: node.userId, actor: "agent", action: "node.computer_files", payload: { nodeId: node.id, deviceId: device.id, action: input.action, folder: input.folder ?? null, path: input.path ?? null } });
      if (input.action === "folders") {
        const roots = Array.isArray(body.roots) ? body.roots.map(String) : [];
        const repos = Array.isArray(body.repos) ? body.repos.map(String) : [];
        return toolOk(`${device.name} shares ${roots.length} folder${roots.length === 1 ? "" : "s"}.`, { computer: device.name, folders: roots, gitFolders: repos });
      }
      if (input.action === "list") {
        const entries = (Array.isArray(body.entries) ? body.entries : []) as Array<Record<string, unknown>>;
        const shown = entries.filter((row) => row.secret !== true).slice(0, 300).map((row) => ({ name: row.name, type: row.type ?? row.kind, size: row.size }));
        return toolOk(`${shown.length} entries in ${input.path || "the folder"}.`, { computer: device.name, folder: input.folder, path: body.path ?? input.path ?? "", entries: shown, truncated: Boolean(body.truncated) || entries.length > shown.length });
      }
      if (input.action === "read") {
        const content = typeof body.content === "string" ? body.content : "";
        return toolOk(`Read ${input.path}.`, { computer: device.name, path: input.path, content: content.slice(0, FILE_TEXT_CHARS), truncated: content.length > FILE_TEXT_CHARS });
      }
      const results = (Array.isArray(body.results) ? body.results : []) as Array<Record<string, unknown>>;
      const visible = results.filter((row) => typeof row.path === "string" && !refusedPath(row.path)).slice(0, 100);
      return toolOk(`${visible.length} matching lines.`, { computer: device.name, folder: input.folder, results: visible, truncated: Boolean(body.truncated) || results.length > visible.length });
    },
  });
}

/** The owner's computer: by name, else the one online (the most recently seen when several are). */
async function pickComputer(prisma: PrismaClient, ownerId: string, name: string | undefined): Promise<Device> {
  const devices = await prisma.device.findMany({ where: { userId: ownerId, revokedAt: null }, orderBy: { lastSeenAt: "desc" } });
  if (!devices.length) throw new ToolBlockedError("Your owner has no paired computer.", "They can pair one with `ensemble login` (the Ensemble CLI) or the Ensemble desktop app.");
  const wanted = name?.trim().toLowerCase();
  const device = wanted ? devices.find((row) => row.name.toLowerCase() === wanted) : devices.find((row) => deviceOnline(row.lastSeenAt));
  if (!device) throw new ToolBlockedError(wanted ? `There is no computer called “${name}”.` : "None of your owner's computers is online.", `Their computers: ${devices.map((row) => row.name).join(", ")}.`);
  if (!deviceOnline(device.lastSeenAt)) throw new ToolBlockedError(`${device.name} is offline.`, "Ensemble must be running there (`ensemble runner start`).");
  const caps = (device.capabilities ?? {}) as { code?: unknown; codeApi?: unknown; browseFiles?: unknown };
  if (caps.code !== true || (typeof caps.codeApi === "number" ? caps.codeApi : 1) < 2) throw new ToolBlockedError(`Ensemble on ${device.name} is too old to share files. Update it there (\`ensemble update\`).`);
  if (caps.browseFiles === false) throw new ToolBlockedError(`Showing files from ${device.name} is turned off there.`, "Your owner can turn it on with `ensemble browse on`.");
  return device;
}

/** A project memory's project in the owner's space: by its id, its link or its name. */
async function projectNamed(prisma: PrismaClient, userId: string, ref: string | undefined): Promise<string> {
  const text = ref?.trim() ?? "";
  if (!text) throw new ToolBlockedError("A project memory names its project.", "Pass project: its id, link or name.");
  const id = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(text)?.[0];
  const row = await prisma.project.findFirst({ where: { userId, deletedAt: null, ...(id ? { id } : { name: { equals: text, mode: "insensitive" } }) }, select: { id: true } });
  if (!row) throw new ToolBlockedError(`There is no project “${truncateText(text, 80)}”.`, "Pass its id or link from hub_list_projects.");
  return row.id;
}

export function nodeTools(scope: NodeScope): AnyHubTool[] {
  const { prisma, node } = scope;
  // When the turn began: a memory its owner changed since then is theirs to keep (node/memory.ts).
  const since = new Date();
  const remember = defineTool({
    name: "node_remember",
    area: "tasks",
    description:
      `Keep a fact for later conversations: a preference, a convention, a decision your owner told you. Call it at once when they state a lasting preference (“only use the MAI model”, “always …”, “never …”, “from now on …”), in their words. Short facts are read best; a longer note (up to ${MEMORY_INPUT_CHARS.toLocaleString("en-US")} characters) is kept in numbered parts of ${MEMORY_CHARS.toLocaleString("en-US")} under its key. ` +
      "key: what it is about, in a few words (“preferred model”); saving the same key again replaces that fact (the old one stays as history), so a changed preference is one call with its key. " +
      "scope: owner (about your owner, read by all their nodes), node (yours, the default), room (only in this conversation), project (only when that project is open; pass project). Your owner sees, edits, pins and deletes every memory; a pinned one only they change.",
    input: z
      .object({
        content: z.string().min(1).max(MEMORY_INPUT_CHARS),
        key: z.string().min(1).max(KEY_CHARS).optional().describe("What the fact is about, a few words (“preferred model”): the same key replaces the fact."),
        scope: z.enum(MEMORY_SCOPES).optional().describe("owner, node (the default), room or project."),
        project: z.string().min(1).max(200).optional().describe("With scope project: the project's id, link or name."),
      })
      .strict(),
    isWrite: false,
    risk: "low",
    async run(_ctx, input) {
      if (scope.lineage.fromNonOwner) throw new ToolBlockedError("Only your owner can ask you to remember something.");
      const projectId = input.scope === "project" ? await projectNamed(prisma, node.userId, input.project) : null;
      const turn = await prisma.nodeTurn.findUnique({ where: { id: scope.turnId }, select: { triggerMessageId: true } });
      try {
        const { memories, retired } = await rememberLong(prisma, {
          node,
          roomId: scope.room.id,
          turnId: scope.turnId,
          sourceMessageId: turn?.triggerMessageId ?? null,
          content: input.content,
          key: input.key ?? null,
          ...(input.scope ? { scope: input.scope } : {}),
          projectId,
          since,
        });
        const saved = memories[0]!;
        const pushedOut = memories.reduce((sum, each) => sum + each.archived, 0);
        const archived = pushedOut ? ` ${pushedOut} old unused memor${pushedOut === 1 ? "y was" : "ies were"} archived; your owner can bring them back.` : "";
        const earlier = retired ? ` It replaces ${retired} earlier part${retired === 1 ? "" : "s"} of this note, kept as history.` : "";
        if (memories.length > 1) {
          return toolOk(`Remembered in ${memories.length} parts under “${String(memories[0]!.memory.key).replace(/ \(\d+\/\d+\)$/, "")}”.${earlier}${archived}`, { ids: memories.map((each) => each.memory.id), keys: memories.map((each) => each.memory.key), scope: saved.memory.scope, parts: memories.length });
        }
        const said =
          saved.status === "same"
            ? "Already remembered."
            : saved.status === "restored"
              ? "Remembered: it was archived and is back."
              : saved.status === "revised" && saved.replaced
                ? `Remembered. It replaces “${truncateText(saved.replaced.content, 120)}”, kept as history.`
                : "Remembered.";
        return toolOk(`${said}${earlier}${archived}`, { id: saved.memory.id, key: saved.memory.key, scope: saved.memory.scope, status: saved.status });
      } catch (error) {
        if (error instanceof MemoryRefused) throw new ToolBlockedError(error.message, error.hint);
        throw error;
      }
    },
  });
  // Any skill's full text (node/skills.ts): its catalogue line is in the turn's context.
  const skill = skillTool(scope);
  // A temporary helper answers only the node that made it: read-only assistant tools, plus what its parent granted.
  const grant = helperGrant(node);
  const hands = deviceTools(scope);
  // web_task drives the same browser tools, so it comes wherever they do.
  const web = hands.some((tool) => tool.name === "browser_open") ? [webTaskTool(scope)] : [];
  const granted = grant === "sessions" ? sessionTools(scope) : grant === "computer" ? [...hands, ...web] : [];
  const own = node.parentNodeId
    ? granted
    : [...(computerFilesOn(node) && scope.ownerOnly && !scope.lineage.fromNonOwner ? [computerFilesTool(scope)] : []), ...sessionTools(scope), ...secretTools(scope), overviewTool(scope), ...hands, ...web];
  // A step of a plan: the node does its own step and reports it; it hands nothing on and posts nothing.
  const step = scope.plan?.planStep ? { planId: scope.plan.planId, stepId: scope.plan.planStep } : null;
  if (step) {
    const report = async (ctx: Parameters<AnyHubTool["run"]>[0], input: StepReport) => {
      if (await stepPending(prisma, step.planId, step.stepId)) {
        throw new ToolBlockedError("An agent run (or a card) of this step is still going on.", "Wait for it to end (you get a turn), or stop it first; then report.");
      }
      const row = await prisma.nodeStep.findUnique({ where: { missionId_id: { missionId: step.planId, id: step.stepId } }, select: { kind: true, status: true } });
      if (!row || !["waiting", "working"].includes(row.status)) throw new ToolBlockedError("This step has already ended.");
      const criteria = await acceptanceFor(prisma, step.planId, step.stepId);
      // A tester's tests from the spec: failing against the build is the check's to judge (node/packet.ts specTests).
      const plan = await loadPlan(prisma, step.planId);
      const verdict = verdictOf(row.kind, input, criteria.mandatory, criteria.judged, { tests: Boolean(plan && specTests(plan.data).has(step.stepId)), record: criteria.record });
      // A report that contradicts its own checks goes back to the worker to fix, rather than being guessed at.
      if (verdict.problem && input.outcome !== "blocked") throw new ToolBlockedError(verdict.problem, "Report again: name each check with its verdict, and choose the outcome they support.");
      // The turn that reports: a result from a turn that began after an owner's change reached the step has it in (missions-core.ts).
      await finishStep(ctx.app, step.planId, step.stepId, { status: input.outcome === "blocked" ? "blocked" : "done", result: input.summary, report: input }, { turnId: scope.turnId });
      // A helper's thread shows what it reported (posted by code: it wakes nobody).
      if (node.parentNodeId) {
        const thread = await helperRoomOf(prisma, node.id);
        if (thread) await postMessage(prisma, { roomId: thread.id, userId: node.userId, authorKind: "node", authorNodeId: node.id, body: input.summary, data: { report: { outcome: input.outcome, planId: step.planId, step: step.stepId } } });
      }
      return toolOk(
        verdict.outcome === "pass" || verdict.outcome === "done"
          ? "Your step is reported. Reply exactly (no reply)."
          : `Your step is reported as ${verdict.outcome}; the plan handles what comes next. Reply exactly (no reply).`,
        { outcome: verdict.outcome },
      );
    };
    return [
      ...own,
      defineTool({
        name: "node_step_report",
        area: "tasks",
        description:
          "Report your plan step when it is finished (or cannot be). This is your result: a reply in prose does not count. " +
          "outcome: done (a build, writing, research), pass or fail (a verification or review: pass only if every check passed, fail with the failing check), partial (part of it is done: what is left in remaining), uncertain (it ran, but you cannot tell whether it works), blocked (cannot be done: say why in summary), stopped. Partial and uncertain never count as done. " +
          "Put the commit (or URL) you built or tested in subject; each check with its verdict, the acceptance id it covers and its evidence strength (A a file or record made now, B output seen in this session, C recollection; a review's pass needs A or B) in checks; links or files in evidence; the one decision only your owner can make in ownerDecision.",
        input: StepReport,
        isWrite: false,
        risk: "low",
        run: report,
      }),
      defineTool({
        name: "node_step_blocked",
        area: "tasks",
        description:
          "Your step cannot be finished: a decision only your owner can make, access you do not have, or a failure you cannot fix. Ends your step as blocked with why; the plan's lead tells your owner. Do not use it while an agent run of yours is still going on.",
        input: z.object({ reason: z.string().min(1).max(2000).describe("What stopped it and what would unblock it, in a few lines."), blockedBy: z.enum(BLOCKED_BY).optional() }).strict(),
        isWrite: false,
        risk: "low",
        async run(ctx, input) {
          return report(ctx, { outcome: "blocked", summary: input.reason, ...(input.blockedBy ? { blockedBy: input.blockedBy } : {}) });
        },
      }),
      // A helper reports on its node's delegation; the plan's other steps are its node's to read.
      ...(node.parentNodeId ? [] : [defineTool({
        name: "node_step_result",
        area: "tasks",
        description:
          "Read another step of your plan in full: the result its worker reported (whole, never cut), its outcome and what it built or tested on. Use it when your update shows only the start of a result you must judge or build on.",
        input: z.object({ step: z.string().min(1).max(60).describe("The step's id, as your update names it.") }).strict(),
        isWrite: false,
        readOnly: true,
        risk: "low",
        async run(_ctx, input) {
          const plan = await loadPlan(prisma, step.planId);
          const row = plan?.data.steps.find((candidate) => candidate.id === input.step.trim());
          if (!plan || !row) throw new ToolBlockedError(`There is no step “${input.step}” in your plan.`, `Its steps: ${(plan?.data.steps ?? []).map((candidate) => candidate.id).join(", ")}.`);
          const text = row.result ?? row.progress ?? "";
          const done = row.attempts.filter((attempt) => attempt.outcome === "done" || attempt.outcome === "pass").at(-1);
          const sha = createHash("sha256").update(text.trim()).digest("hex").slice(0, 12);
          return toolOk(
            [`Step ${row.id} by @${row.handle} (${row.kind}, ${row.status}, ${row.outcome}), ${text.trim().length} characters, sha256 ${sha}:`, text.trim() || "(no result yet)", done?.candidate?.commit ? `Commit: ${done.candidate.commit}.` : ""].filter(Boolean).join("\n"),
            { step: row.id, sha256: sha },
          );
        },
      })]),
      ...(node.parentNodeId ? [] : [remember, skill]),
    ];
  }
  if (node.parentNodeId) return own;
  const show = defineTool({
    name: "node_show",
    area: "tasks",
    description:
      "Choose the screenshots, videos or files that appear with your reply (evidence ids). What you capture in this turn (browser and capture screenshots, terminal screenshots, shared files) appears with your reply by itself: " +
      "use node_show only to choose among several, or to show older evidence or a run's evidence (ids from a run's report or card). Show only what was checked. A plan's report shows its checked media by itself.",
    input: z.object({ evidence: z.array(z.string().max(64)).min(1).max(MAX_MEDIA), caption: z.string().max(300).optional() }).strict(),
    isWrite: false,
    risk: "low",
    async run(_ctx, input) {
      if (scope.lineage.fromNonOwner) throw new ToolBlockedError("Only your owner's own requests can show their files.");
      const { media, problems } = await ownerMedia(prisma, node.userId, input.evidence);
      if (!media.length) throw new ToolBlockedError(`Nothing to show: ${problems.join("; ")}.`);
      const count = attachToTurn(scope.turnId, input.caption && media.length === 1 ? [{ ...media[0]!, caption: input.caption }] : media);
      return toolOk(`${count} file(s) will show with your reply.${problems.length ? ` Not shown: ${problems.join("; ")}.` : ""} Write the reply as usual.`);
    },
  });
  return [
    ...own,
    show,
    skill,
    // Ensemble's research tools as the node's own, so its conversation turns tier them (the `research` tier, context/config.ts):
    // shown when the words are about papers, a paper's code or stock quotes, otherwise named by hub_use_tool. Built for
    // this turn: two deep research calls a turn.
    ...nodeResearchTools(),
    ...helperTools({ ...scope, dispatch: async (message) => void (await scope.dispatch(message)) }),
    ...planTools(scope),
    ...routineTools(scope),
    // My crew in a room with other people: ask someone there, through their lead (node/peer-requests.ts).
    ...(scope.room.kind === "room" && scope.privateTo && !scope.lineage.fromNonOwner ? [peerRequestTool({ node, room: scope.room, askerId: node.userId, draft: scope.lineage })] : []),
    defineTool({
      name: "node_delegate",
      area: "tasks",
      description:
        "Add a step for a member of your crew (for example @developer) to your plan, or brief your own helper. Call it once per piece of work, in order; pass after for what must finish first (testing after building, docs last). A node outside the crew joins only when your owner agrees (node_crew_add). " +
        "Nothing is posted: when your turn ends your reply opens the plan as one card, its steps run in order as quiet work of those nodes, and you hear back once, with every result, when the plan ends. " +
        "The brief must stand alone: the task or page, where to work, what done looks like, and any model, agent or folder your owner named.",
      input: z.object({
        to: Handle.describe("The node's handle, for example tester."),
        brief: z.string().min(1).max(4000).describe("What to do, with links to the task or page, and what done looks like."),
        after: z.array(Handle).max(11).optional().describe("Handles of nodes already in this plan whose steps must be done before this one starts, for example [\"builder\", \"swe-2\"]."),
        agent: z.string().max(40).optional().describe("Only when your owner names the coding agent for this work: claude-code, codex, cursor-agent, copilot-cli (GitHub Copilot), grok-cli, opencode, gemini-cli, antigravity, mistral-vibe, qwen-code, kimi-code."),
        model: z.string().max(120).optional().describe("Only when your owner names a model for the agent runs (as they wrote it, for example GPT 6.1 Sol)."),
        effort: z.string().max(20).optional().describe("Only when your owner names a thinking level (low, medium, high, extra high, max)."),
        context: z.enum(["default", "long_context"]).optional().describe("long_context when your owner asks for the long (1M) context window."),
        kind: z.enum(STEP_KINDS).optional().describe("build (code), verify (an independent check of a build: give it after the build and verifies), review (an independent review of a build or writing by another node, judging each acceptance criterion), write (docs, copy), research, or other. Defaults from the node's role."),
        verifies: Handle.optional().describe("For a verify or review step: the node whose (latest) build or writing step it checks. A failed check sends that work back for repair automatically, then this check runs again; steps after the check wait until it passes."),
      }).strict(),
      isWrite: false,
      risk: "low",
      async run(_ctx, input) {
        // Only the owner hands their nodes work: a request from anyone else is answered, not planned.
        if (scope.lineage.fromNonOwner) throw new ToolBlockedError("Only your owner can have work handed to their other nodes.", "Answer the request yourself, or ask your owner.");
        let here = await prisma.nodeRoomMember.findFirst({ where: { roomId: scope.room.id, handle: input.to, nodeId: { not: null } } });
        const target = here?.nodeId
          ? await prisma.nodeAgent.findUnique({ where: { id: here.nodeId } })
          : await prisma.nodeAgent.findFirst({ where: { userId: node.userId, slug: input.to } });
        if (target?.parentNodeId && !here) {
          if (target.parentNodeId !== node.id) throw new ToolBlockedError(`@${target.slug} is another node's helper.`);
          // Your own helper: the brief goes to its task room.
          here = await prisma.nodeRoomMember.findFirst({ where: { nodeId: target.id, room: { kind: "task", archivedAt: null } } });
          if (!here) throw new ToolBlockedError(`@${target.slug}'s room is gone.`, "Bring in a new helper with node_helper.");
        }
        if (!target || target.id === node.id) {
          const mine = await prisma.nodeAgent.findMany({ where: { userId: node.userId, status: "active", parentNodeId: null, id: { not: node.id } }, select: { slug: true } });
          throw new ToolBlockedError(`There is no node called @${input.to} you can delegate to.`, mine.length ? `Your owner's nodes: ${mine.map((row) => `@${row.slug}`).join(", ")}.` : "Your owner has no other nodes yet.");
        }
        if (target.userId !== node.userId) {
          throw new ToolBlockedError(`@${input.to} belongs to someone else. Mention it in your reply instead; your owner sees that first.`);
        }
        if (target.status !== "active") throw new ToolBlockedError(`@${target.slug} is paused.`, "Your owner resumes it in its settings or by messaging it. Tell them; do not give its work to another node unless they say so.");
        if (target.parentNodeId) {
          // Your own helper works in its task room, by mention (node/helpers.ts).
          const room = await prisma.nodeRoom.findUniqueOrThrow({ where: { id: here!.roomId } });
          const { message, routed } = await postAsNode(scope, room, `@${here!.handle} ${input.brief}`, null, { data: { delegation: { fromRoomId: scope.room.id, fromNodeId: node.id } } });
          // Said as it is: a brief that woke nobody is in the room, and nothing more happened.
          if (routed && !routed.woken.includes(target.id)) {
            throw new ToolBlockedError(`Your brief is in “${room.title}”, but @${here!.handle} was not woken: ${notWoken(routed)}.`, "Tell your owner in one line. Ask again only with something new, or when they ask you to.");
          }
          return toolOk(`Asked @${here!.handle} in “${room.title}”.`, { roomId: room.id, messageId: message.id });
        }
        // A step in this turn's plan, run in a crew: this one, the plan's when continuing it, else the crew you lead.
        // Only its members get steps: another node joins only when your owner agrees (node_crew_add).
        const continuing = scope.plan && !scope.plan.planStep ? scope.plan.planId : null;
        const planCard = continuing ? await prisma.nodeMessage.findUnique({ where: { id: continuing }, select: { roomId: true } }) : null;
        const room = planCard
          ? await prisma.nodeRoom.findUniqueOrThrow({ where: { id: planCard.roomId } })
          : scope.room.kind === "crew"
            ? scope.room
            : await findCrew(prisma, node);
        if (!room) throw new ToolBlockedError(notInCrew(target.slug, null, []));
        const member = await crewMember(prisma, room, node, target);
        const visibleTo = await planVisibility(prisma, node.userId, room, room.id === scope.room.id ? scope.privateTo : null);
        try {
          const added = await addStep(prisma, {
            lead: node,
            turnId: scope.turnId,
            continuing,
            room,
            originRoomId: scope.room.id,
            originPrivate: Boolean(scope.privateTo),
            visibleTo,
            ownerWords: scope.ownerMessage || null,
            step: {
              node: target,
              handle: member.handle,
              brief: input.brief,
              after: input.after ?? [],
              run: { agent: input.agent, model: input.model, effort: input.effort, context: input.context },
              kind: input.kind ?? kindFromRole(target.role),
              ...(input.verifies ? { verifies: input.verifies } : {}),
            },
          });
          const after = input.after?.length ? ` after ${input.after.map((handle) => `@${handle}`).join(", ")}` : "";
          return toolOk(
            `Step ${added.position} for @${member.handle}${after} is in your plan. It starts when your turn ends; you hear back once, when the whole plan has ended. Do not post or repeat the brief: your reply opens the plan, so keep it to a line or two.`,
            { planId: added.planId, step: added.step.id },
          );
        } catch (error) {
          if (error instanceof PlanError) throw new ToolBlockedError(error.message);
          throw error;
        }
      },
    }),
    defineTool({
      name: "node_work_start",
      area: "tasks",
      description:
        "Start longer work you do yourself, in the background: browsing or researching several sources, writing a report, page or file, checking a site in several steps. " +
        "It runs apart from this conversation, so you keep answering your owner meanwhile; its card shows progress, and you hear once when it ends (then tell your owner the result). " +
        "Use it for anything that needs more than a few tool calls. Code and commands on the computer go to an agent session instead.",
      input: z.object({
        title: z.string().min(1).max(120).describe("A short name for the work, shown on its card."),
        brief: z.string().min(1).max(4000).describe("What to do, the sources or places to use, what done looks like and where the result goes."),
        kind: z.enum(["research", "write", "other"]).optional(),
      }).strict(),
      isWrite: false,
      risk: "low",
      async run(ctx, input) {
        if (scope.lineage.fromNonOwner) throw new ToolBlockedError("Only your owner can give you work.");
        if (scope.plan) throw new ToolBlockedError("This turn already belongs to a plan; do the work in it.");
        const visibleTo = await planVisibility(prisma, node.userId, scope.room, scope.privateTo);
        const added = await addStep(prisma, {
          lead: node,
          turnId: `${scope.turnId}:work:${randomUUID().slice(0, 8)}`,
          continuing: null,
          room: scope.room,
          originRoomId: scope.room.id,
          originPrivate: Boolean(scope.privateTo),
          visibleTo,
          kind: "self",
          goal: input.title,
          step: { node, handle: node.slug, brief: input.brief, after: [], kind: input.kind ?? "research", executor: "self" },
        });
        await startPlan(ctx.app, added.planId, input.title);
        return toolOk(`Started “${input.title}” in the background; its card shows it and you hear when it ends. Answer your owner now in a line if needed, otherwise reply exactly (no reply).`, { work: added.planId });
      },
    }),
    defineTool({
      name: "node_work_steer",
      area: "tasks",
      description: "Tell work you lead (your own background work, or your plan's working steps) something new while it runs: a correction or an addition from your owner. Its next turn reads it.",
      input: z.object({ work: z.string().uuid().describe("The work's id, from your work board."), note: z.string().min(1).max(2000) }).strict(),
      isWrite: false,
      risk: "low",
      async run(ctx, input) {
        if (scope.lineage.fromNonOwner) throw new ToolBlockedError("Only your owner can change your work.");
        const plan = await loadPlan(prisma, input.work);
        if (!plan || plan.mission.leadNodeId !== node.id) throw new ToolBlockedError("That is not work you lead.", "Read the ids on your work board.");
        const working = plan.data.steps.filter((row) => row.status === "working");
        if (!working.length) throw new ToolBlockedError("Nothing in that work is running now.");
        for (const row of working) {
          const roomId = row.executor === "helper" ? ((await helperRoomOf(prisma, row.nodeId))?.id ?? plan.message.roomId) : plan.message.roomId;
          await enqueueTurn(ctx.app, { nodeId: row.nodeId, roomId, reason: "plan", note: `Your owner adds, for this step: ${input.note}`, planId: plan.mission.id, planStep: row.id });
        }
        return toolOk(`Passed on to ${working.map((row) => `@${row.handle}`).join(", ")}.`);
      },
    }),
    defineTool({
      name: "node_work_stop",
      area: "tasks",
      description: "Stop work you lead (your own background work or a plan): its running steps and the agent runs they started stop; what is done stays.",
      input: z.object({ work: z.string().uuid().describe("The work's id, from your work board.") }).strict(),
      isWrite: false,
      risk: "low",
      async run(ctx, input) {
        if (scope.lineage.fromNonOwner) throw new ToolBlockedError("Only your owner can stop your work.");
        const plan = await loadPlan(prisma, input.work);
        if (!plan || plan.mission.leadNodeId !== node.id) throw new ToolBlockedError("That is not work you lead.", "Read the ids on your work board.");
        const stopped = await stopPlans(ctx.app, { planId: plan.mission.id, userId: node.userId });
        return toolOk(stopped ? "Stopped." : "It had already ended.");
      },
    }),
    defineTool({
      name: "node_post",
      area: "tasks",
      description:
        "Post a message in another room you are in (see Your rooms), for example to report back in the group once your crew finished. " +
        "In a room with other people it is always a draft your owner approves first.",
      input: z.object({
        room: z.string().min(1).max(200).describe("The room's id, or its exact title."),
        body: z.string().min(1).max(6000),
      }).strict(),
      isWrite: false,
      risk: "low",
      async run(_ctx, input) {
        const memberships = await prisma.nodeRoomMember.findMany({ where: { nodeId: node.id }, include: { room: true } });
        const wanted = input.room.trim().toLowerCase();
        const hit = memberships.find((row) => row.roomId === input.room.trim()) ?? memberships.find((row) => row.room.title.trim().toLowerCase() === wanted);
        if (!hit || hit.room.archivedAt) {
          throw new ToolBlockedError(`You are not in a room called “${input.room}”.`, `Your rooms: ${memberships.map((row) => `“${row.room.title}”`).join(", ")}.`);
        }
        if (hit.roomId === scope.room.id) throw new ToolBlockedError("That is this conversation: your reply is posted here. Say it in your reply, once.");
        const { drafted } = await postAsNode(scope, hit.room, input.body, null);
        return toolOk(drafted ? `Drafted for your owner to approve in “${hit.room.title}”.` : `Posted in “${hit.room.title}”.`);
      },
    }),
    remember,
  ];
}
