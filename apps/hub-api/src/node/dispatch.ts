/**
 * Direct dispatch (ensemble-node docs/design B8, plan §8.4): a plan step that is work in files (a build,
 * its check or review, writing files where the mission names them) goes straight from its compiled
 * packet to a coding-agent session, with no turn of the step's node in between. The packet is stored on
 * the step first (node/plans.ts storeStepPacket), once per attempt. The node takes a turn only when
 * judgement is needed: the run reported blocked, or still reported nothing after being asked once; the
 * step is not work in files; or the hand-over itself failed.
 *
 * Same line of work continues the same session (a repair, a builder's next feature in serial work, a member's first
 * build in a new plan in the folder its session worked in a few hours ago: a follow-up, `recentSession`); a
 * check runs in a session of its own, and so does each build that works apart in its own worktree (B13).
 * Before it starts, a step takes its place on the computer (node/placement.ts): the folder's checkout,
 * or its worktree; when another step has it, the step waits in line and is handed over when it frees.
 * The owner's "ask before computer work" setting still applies: the packet then
 * waits on the same approval card a node's own call would make.
 */
import type { FastifyInstance } from "fastify";
import type { NodeAgent, NodeRun, PrismaClient } from "@prisma/client";
import { ToolBlockedError } from "../assistant/types.js";
import { folderLabels } from "../devices/labels.js";
import { nodeWebOrigin } from "../lib/node-origin.js";
import { truncateText } from "../lib/text.js";
import type { AttemptReason } from "./missions-core.js";
import { compilePacket, dispatchable, specTests, storedPacket, type PacketWho, type StoredPacket } from "./packet.js";
import { parallelMode } from "./parallel.js";
import { placeStep, type Located } from "./placement.js";
import { packetOrigin, stepProgress, storeStepPacket, type PlanData, type PlanStep } from "./plans.js";
import { CHECKING_KINDS, reportFormatOf } from "./report.js";
import { workCharter } from "./templates.js";
import { liveRoleOf } from "./node-roles.js";
import { roleCharter } from "./charters.js";
import { crewRulesOf } from "./crew-rules.js";
import { activeHeuristics } from "./heuristics.js";
import { computerWorkAsks, holdForOwner, nodeRunProfile, ownerContext, SendInput, sendToSession, StartInput, startSession, type SessionCall, type SessionEnv, type Started } from "./sessions.js";
import { updateMessageData } from "./store.js";

export type Dispatch = { done: true; summary: string } | { done: false; why: string };

/** Asked once, in the same session, when a run of a dispatched step ends without its result. */
export const REPORT_ASK =
  "You finished without reporting your result. Call the Ensemble tool report_result now (or write .ensemble/result.json): outcome, a short summary, subject (repo, branch, commit), and each check with its verdict. Do not redo the work.";

/** The ask, naming the work it is about. */
export function reportAsk(title: string | null): string {
  return title ? `${REPORT_ASK.replace("You finished without", `You finished “${title}” without`)}` : REPORT_ASK;
}

/** The mission's folder as one of the owner's computers shares it (folders are shared by name, never by path). */
async function findShared(prisma: PrismaClient, ownerId: string, folder: string, computer: string | undefined): Promise<{ place: { folder: string; computer?: string }; located: Located } | null> {
  const devices = await prisma.device.findMany({ where: { userId: ownerId, revokedAt: null }, select: { id: true, name: true, capabilities: true }, orderBy: { lastSeenAt: "desc" } });
  const wanted = folder.trim().replace(/[\\/]+$/, "");
  const last = wanted.split(/[\\/]/).at(-1)?.toLowerCase() ?? "";
  const named = computer?.trim().toLowerCase();
  const candidates = devices.filter((device) => !named || device.id === computer || device.name.toLowerCase() === named);
  for (const device of candidates) {
    const label = folderLabels(device.capabilities).find((name) => name.toLowerCase() === wanted.toLowerCase() || name.toLowerCase() === last);
    if (label) return { place: { folder: label, ...(computer || devices.length > 1 ? { computer: device.name } : {}) }, located: { deviceId: device.id, deviceName: device.name, label, capabilities: device.capabilities } };
  }
  return null;
}


/** Where a session runs: its computer and the folder it was started in (a continued session stays there). */
async function sessionPlace(prisma: PrismaClient, sessionId: string): Promise<Located | null> {
  const first = await prisma.workspaceJob.findUnique({ where: { id: sessionId }, select: { folderLabel: true, device: { select: { id: true, name: true, capabilities: true } } } });
  if (!first?.device || !first.folderLabel) return null;
  return { deviceId: first.device.id, deviceName: first.device.name, label: first.folderLabel, capabilities: first.device.capabilities };
}

/** The capabilities of the computer a session runs on. */
async function sessionCapabilities(prisma: PrismaClient, sessionId: string): Promise<unknown> {
  return (await prisma.workspaceJob.findUnique({ where: { id: sessionId }, select: { device: { select: { capabilities: true } } } }))?.device?.capabilities ?? null;
}

/** A repository the agent can clone: a URL or owner/repo. A bare name is not enough to find it. */
function cloneable(repo: string): boolean {
  return /^https?:\/\//.test(repo) || /^[\w.-]+\/[\w.-]+$/.test(repo);
}

type Place = { folder?: string; computer?: string; repoUrl?: string };

/** Where a new session for the mission works: the folder a computer shares (and where that is), else its one clonable repository. */
async function placeFor(prisma: PrismaClient, ownerId: string, constraints: PlanData["constraints"]): Promise<{ place: Place; located: Located | null } | { why: string }> {
  if (constraints.folder) {
    const shared = await findShared(prisma, ownerId, constraints.folder, constraints.computer);
    return shared ? { place: shared.place, located: shared.located } : { why: `No paired computer shares a folder matching “${constraints.folder}”${constraints.computer ? ` on ${constraints.computer}` : ""}.` };
  }
  const repos = (constraints.repos ?? []).filter(cloneable);
  if (repos.length !== 1) return { why: "The plan names its repositories without one clonable address (a URL or owner/repo) and no folder, so where to work is yours to choose." };
  return { place: { repoUrl: repos[0]!, ...(constraints.computer ? { computer: constraints.computer } : {}) }, located: null };
}

/** Runs of a session that have not ended: another step's work may be queued or running there. `except`: a run whose end is being taken now. */
async function liveInSession(prisma: PrismaClient, sessionId: string, except?: string): Promise<number> {
  return prisma.nodeRun.count({ where: { sessionId, reportedAt: null, ...(except ? { id: { not: except } } : {}) } });
}

/** The session this step's work continues, if any: its own (repair, retest), or its node's latest build or writing in this plan. */
async function sessionFor(prisma: PrismaClient, data: PlanData, step: PlanStep, reason: AttemptReason): Promise<string | null> {
  const latest = (stepIds: string[]) =>
    prisma.nodeRun.findFirst({ where: { planId: data.missionId, planStep: { in: stepIds }, nodeId: step.nodeId, sessionId: { not: null } }, orderBy: { createdAt: "desc" }, select: { sessionId: true } });
  // A repair, retest, update or retry goes on in the step's own session: its agent knows the work.
  if (reason === "repair" || reason === "retest" || reason === "amend" || reason === "retry") return (await latest([step.id]))?.sessionId ?? null;
  if (CHECKING_KINDS.has(step.kind)) return null;
  // Builds that work apart (B13) each have their own worktree, so their own session; so does their integration.
  if (parallelMode(data.constraints) !== "serial") return null;
  const mine = data.steps.filter((row) => row.id !== step.id && row.nodeId === step.nodeId && (row.kind === "build" || row.kind === "write")).map((row) => row.id);
  const session = mine.length ? ((await latest(mine))?.sessionId ?? null) : null;
  // Another step's work still goes on there: a session of its own, so each result is its own step's.
  return session && !(await liveInSession(prisma, session)) ? session : null;
}

/**
 * A follow-up: the member's latest coding session from an earlier piece of work, in the folder (and on the computer) this
 * step works in, that ran within `plans.continueSessionHours` and has nothing queued or running. Only for a member's first
 * build or writing in this plan (any earlier step of its here has its own line of work, `sessionFor`), in serial work;
 * never a session of a check or a review. Null: a new session.
 */
async function recentSession(prisma: PrismaClient, data: PlanData, step: PlanStep, reason: AttemptReason, located: Located): Promise<string | null> {
  const hours = activeHeuristics().plans.continueSessionHours;
  if (!hours || reason !== "first" || CHECKING_KINDS.has(step.kind) || parallelMode(data.constraints) !== "serial") return null;
  if (await prisma.nodeRun.count({ where: { planId: data.missionId, nodeId: step.nodeId } })) return null;
  const runs = await prisma.nodeRun.findMany({
    where: { nodeId: step.nodeId, sessionId: { not: null }, createdAt: { gte: new Date(Date.now() - hours * 3_600_000) }, NOT: { planId: data.missionId } },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { sessionId: true, planId: true, planStep: true },
  });
  const tried = new Set<string>();
  for (const run of runs) {
    const session = run.sessionId!;
    if (tried.has(session)) continue;
    tried.add(session);
    if (run.planId && run.planStep) {
      const before = await prisma.nodeStep.findUnique({ where: { missionId_id: { missionId: run.planId, id: run.planStep } }, select: { kind: true } });
      if (before && CHECKING_KINDS.has(before.kind)) continue;
    }
    const where = await sessionPlace(prisma, session);
    if (!where || where.deviceId !== located.deviceId || where.label !== located.label) continue;
    if (await liveInSession(prisma, session)) continue;
    return session;
  }
  return null;
}

/** This attempt was already handed over (a redelivered outbox row): a run or a held card made since it started. */
async function alreadyDispatched(prisma: PrismaClient, data: PlanData, step: PlanStep): Promise<boolean> {
  const since = step.attempts.find((row) => row.n === step.attempt)?.startedAt;
  const after = since ? new Date(since) : new Date(0);
  const runs = await prisma.nodeRun.count({ where: { planId: data.missionId, planStep: step.id, createdAt: { gte: after } } });
  if (runs) return true;
  const cards = await prisma.nodeMessage.count({
    where: { kind: "approval", createdAt: { gte: after }, AND: [{ data: { path: ["plan", "id"], equals: data.missionId } }, { data: { path: ["plan", "step"], equals: step.id } }, { data: { path: ["type"], equals: "session" } }] },
  });
  return cards > 0;
}

function why(error: unknown): string {
  if (error instanceof ToolBlockedError) return [error.message, error.remedy].filter(Boolean).join(" ");
  return error instanceof Error ? error.message : String(error);
}

/** The session tools' setting for a step's node working on its step (node/amend.ts sends its owner's change the same way). */
export async function envFor(app: FastifyInstance, node: NodeAgent, roomId: string, planId: string, stepId: string): Promise<SessionEnv | null> {
  const prisma = app.prisma;
  const [room, card] = await Promise.all([prisma.nodeRoom.findUnique({ where: { id: roomId } }), prisma.nodeMessage.findUnique({ where: { id: planId }, select: { visibleTo: true } })]);
  if (!room) return null;
  return {
    ctx: await ownerContext(app, node.userId),
    prisma,
    app,
    node,
    room,
    lineage: { rootMessageId: null, botDepth: 0, fromNonOwner: false },
    privateTo: card?.visibleTo.length ? card.visibleTo : null,
    plan: { planId, planStep: stepId },
    via: "chat",
  };
}

/**
 * Who a packet speaks for and to: the owner, the step's node (its role and charter give the header's role version),
 * where the plan is, its crew and the crew's standing rules (node/crew-rules.ts).
 */
export async function packetWho(prisma: PrismaClient, data: PlanData, step: Pick<PlanStep, "nodeId" | "kind">, where: { computerId?: string | null } = {}): Promise<PacketWho | null> {
  const node = await prisma.nodeAgent.findUnique({ where: { id: step.nodeId } });
  if (!node) return null;
  const owner = await prisma.user.findUnique({ where: { id: node.userId }, select: { name: true } });
  const origin = nodeWebOrigin();
  const card = await prisma.nodeMessage.findUnique({ where: { id: data.missionId }, select: { room: { select: { id: true, kind: true, settings: true } } } });
  const rules = card?.room.kind === "crew" ? crewRulesOf(card.room) : [];
  const earlier = card ? await earlierTests(prisma, data, step, card.room.id, where.computerId ?? null) : [];
  const role = await liveRoleOf(prisma, node);
  return {
    ownerName: owner?.name || "your owner",
    // Its charter, or its role's instructions (node/node-roles.ts), or its crew role's (node/charters.ts): "Your role" in the packet.
    node: { name: node.name, handle: node.slug, role: node.role, templateId: node.templateId, charter: workCharter(node, role?.instructions) },
    planUrl: origin ? `${origin}/r/${data.originRoomId}` : null,
    roster: card ? await crewLine(prisma, card.room.id, data.leadNodeId) : [],
    ownerWordsChars: activeHeuristics().crew.ownerWordsChars,
    ...(rules.length ? { crewRules: rules } : {}),
    ...(earlier.length ? { earlierTests: earlier } : {}),
  };
}

/** Where a plan works, as its constraints name it: the folder's whole path (separators and a trailing one aside) and the computer. */
function placeKey(constraints: unknown): { folder: string; computer: string } {
  const where = (constraints ?? {}) as { folder?: unknown; computer?: unknown };
  const folder = typeof where.folder === "string" ? where.folder.trim().replace(/\\/g, "/").replace(/\/{2,}/g, "/").replace(/\/+$/, "") : "";
  const computer = typeof where.computer === "string" ? where.computer.trim().toLowerCase() : "";
  return { folder, computer };
}

/**
 * A follow-up's tests (node/packet.ts `testsLine`): for a build or writing in a plan with no tests of its own from the
 * spec, the tester's tests from the spec of the lead's latest earlier plan in the same crew room, the same folder (by
 * its whole path) and the same computer (as the plans name it, and as the tests ran, when `computerId` says where this
 * step runs), within `plans.continueSessionHours`. The builder runs them and leaves them to the tester.
 */
async function earlierTests(prisma: PrismaClient, data: PlanData, step: Pick<PlanStep, "kind">, roomId: string, computerId: string | null): Promise<Array<{ handle: string; step: string }>> {
  const hours = activeHeuristics().plans.continueSessionHours;
  if (!hours || (step.kind !== "build" && step.kind !== "write") || specTests(data).size) return [];
  const missions = await prisma.nodeMission.findMany({
    where: { leadNodeId: data.leadNodeId, kind: "plan", id: { not: data.missionId }, createdAt: { gte: new Date(Date.now() - hours * 3_600_000) } },
    orderBy: { createdAt: "desc" },
    take: 6,
    include: { steps: true },
  });
  if (!missions.length) return [];
  const here = new Set((await prisma.nodeMessage.findMany({ where: { id: { in: missions.map((row) => row.id) }, roomId, kind: "plan" }, select: { id: true } })).map((row) => row.id));
  const place = placeKey(data.constraints);
  for (const mission of missions) {
    const was = placeKey(mission.constraints);
    if (!here.has(mission.id) || was.folder !== place.folder || was.computer !== place.computer) continue;
    const tests = specTests({ steps: mission.steps.map((row) => ({ id: row.id, kind: row.kind, nodeId: row.nodeId, verifies: row.verifies, after: [...row.after], supersededBy: row.supersededBy, ...(row.tests === "spec" ? { tests: "spec" as const } : {}) })) });
    // The tests ran on another computer than this step does: another checkout of the folder.
    const ranOn = (id: string) => storedPacket(mission.steps.find((row) => row.id === id)?.packet)?.header.target.computerId ?? null;
    const mine = [...tests.keys()].filter((id) => !computerId || !ranOn(id) || ranOn(id) === computerId);
    if (mine.length) return mine.map((id) => ({ handle: mission.steps.find((row) => row.id === id)!.handle, step: id }));
  }
  return [];
}

/** The crew of the plan's room, one item per node: "@handle (role)", its lead first. */
async function crewLine(prisma: PrismaClient, roomId: string, leadNodeId: string): Promise<string[]> {
  const members = await prisma.nodeRoomMember.findMany({ where: { roomId, nodeId: { not: null } }, orderBy: { joinedAt: "asc" }, select: { nodeId: true, handle: true } });
  const nodes = await prisma.nodeAgent.findMany({ where: { id: { in: members.map((row) => row.nodeId!) } }, select: { id: true, role: true, slug: true } });
  const roleOf = (id: string) => {
    const row = nodes.find((candidate) => candidate.id === id);
    return id === leadNodeId ? "lead" : (roleCharter(row ?? {})?.id ?? row?.role ?? "node");
  };
  const ordered = [...members.filter((row) => row.nodeId === leadNodeId), ...members.filter((row) => row.nodeId !== leadNodeId)];
  return ordered.map((row) => `@${row.handle} (${roleOf(row.nodeId!)})`);
}

/** Compiles and stores the attempt's packet (or finds it stored): null when the attempt is over. */
export async function stepPacket(prisma: PrismaClient, data: PlanData, step: PlanStep, reason: AttemptReason, who: PacketWho): Promise<StoredPacket | null> {
  return storeStepPacket(prisma, data.missionId, step.id, step.attempt, reason, (previous, registry, mission) => {
    const packet = compilePacket(data, step, reason, { ...who, ...packetOrigin(mission), previous, artifacts: registry });
    return { header: packet.header, title: packet.title, prompt: packet.prompt };
  });
}

export async function noteTold(prisma: PrismaClient, jobId: unknown, told: string): Promise<void> {
  if (typeof jobId !== "string") return;
  const run = await prisma.nodeRun.findFirst({ where: { jobId }, select: { messageId: true } });
  const card = run?.messageId ? await prisma.nodeMessage.findUnique({ where: { id: run.messageId } }) : null;
  if (card) await updateMessageData(prisma, card, { told });
}

/**
 * Hands a step straight to a coding agent. Null: not a step for direct dispatch (its node takes the
 * turn). `done: false`: the hand-over failed, and its node takes the turn with why.
 */
export async function dispatchStep(app: FastifyInstance, data: PlanData, step: PlanStep, reason: AttemptReason, planRoomId: string): Promise<Dispatch | null> {
  if (!dispatchable(data, step, reason, true)) return null;
  const prisma = app.prisma;
  const node = await prisma.nodeAgent.findUnique({ where: { id: step.nodeId } });
  // A paused or deleted node: the turn path ends the step as it always has.
  if (!node || node.status !== "active") return null;
  const env = await envFor(app, node, planRoomId, data.missionId, step.id);
  const profile = env ? nodeRunProfile(env.ctx.settings, node) : null;
  if (!dispatchable(data, step, reason, profile?.place?.kind === "folder")) return null;
  if (await alreadyDispatched(prisma, data, step)) return { done: true, summary: "Already handed over." };
  if (!env || !profile) return null;

  const constraints = data.constraints;
  // A plan that names no folder and no clonable repository works in the worker's run profile folder, when it has one.
  const profileFolder = !constraints.folder && !(constraints.repos ?? []).some(cloneable) && profile.place?.kind === "folder" ? profile.place : null;
  /** Where a new session works. startSession takes the profile's folder itself, so only a computer the plan names goes with it. */
  const newPlace = async (): Promise<{ place: Place; located: Located | null } | { why: string }> => {
    if (!profileFolder) return placeFor(prisma, node.userId, constraints);
    const named: Place = constraints.computer ? { computer: constraints.computer } : {};
    if (!profile.deviceId) return { place: named, located: null };
    const found = await placeFor(prisma, node.userId, { ...constraints, folder: profileFolder.label, computer: constraints.computer ?? profile.deviceId });
    return "why" in found ? found : { place: named, located: found.located };
  };
  let continuing = await sessionFor(prisma, data, step, reason);
  let place: Place = {};
  let located: Located | null = null;
  if (!continuing) {
    const found = await newPlace();
    if ("why" in found) return { done: false, why: found.why };
    place = found.place;
    located = found.located;
    // A follow-up to what this member did here a short while ago goes on in that session (it knows the work).
    continuing = located ? await recentSession(prisma, data, step, reason, located) : null;
  } else if (constraints.folder) {
    located = await sessionPlace(prisma, continuing);
  }
  // Who the packet speaks for, knowing the computer it runs on (a follow-up's tests are those of this computer's checkout).
  const who = await packetWho(prisma, data, step, { computerId: located?.deviceId ?? null });
  if (!who) return null;
  // Where it works on the computer (B13): the folder's checkout or its own worktree, held so no other step changes it meanwhile.
  const placed = await placeStep(app, { userId: node.userId, data, step, reason, located });
  if (placed.wait !== null) {
    await stepProgress(prisma, data.missionId, step.id, placed.wait);
    return { done: true, summary: placed.wait };
  }
  // What the worker's computer takes as a report: a computer not known yet (a fresh clone) gets the first format, which every runtime takes.
  const reports = located ? reportFormatOf(located.capabilities) : continuing ? reportFormatOf(await sessionCapabilities(prisma, continuing)) : 1;
  // The session adds the applied run settings itself (node/settings.ts), so the packet does not repeat them.
  const packet = await stepPacket(prisma, data, step, reason, { ...who, place: placed.place, sessionId: continuing, computerId: located?.deviceId ?? null, folder: located?.label ?? place.folder ?? null, reports });
  if (!packet) return { done: true, summary: "The step moved on before it was handed over." };
  const startInput = () => StartInput.parse({ title: packet.title, prompt: packet.prompt, ...place });
  const call: SessionCall = continuing ? { action: "send", input: SendInput.parse({ session: continuing, prompt: packet.prompt, title: packet.title, delivery: "queue" }) } : { action: "start", input: startInput() };
  try {
    if (computerWorkAsks(node)) {
      // The card keeps the packet, so the run it starts once approved shows what the agent was told.
      await holdForOwner(env, call, { told: packet.prompt });
      await stepProgress(prisma, data.missionId, step.id, "Waiting for your approval to start the agent.");
      return { done: true, summary: "Waiting for approval." };
    }
    let started: Started;
    try {
      started = call.action === "start" ? await startSession(env, call.input) : await sendToSession(env, call.input);
    } catch (error) {
      // The session it would continue cannot go on (gone, or its computer too old): a new one in the
      // mission's place (or the profile's folder), found as for a first attempt; with no such place its node decides.
      if (call.action !== "send") throw error;
      const found = await newPlace();
      if ("why" in found) return { done: false, why: `${why(error)} ${found.why}` };
      place = found.place;
      started = await startSession(env, startInput());
    }
    await noteTold(prisma, started.data.jobId, packet.prompt);
    await stepProgress(prisma, data.missionId, step.id, started.summary.replace(/ You hear when it ends\.$/, ""));
    return { done: true, summary: started.summary };
  } catch (error) {
    return { done: false, why: truncateText(why(error), 800) };
  }
}

/**
 * A dispatched run ended without its result: the same session is asked once to report (a new run,
 * queued in it). False when that is not possible or was already done; its node then judges.
 */
export async function askForReport(app: FastifyInstance, run: Pick<NodeRun, "id" | "nodeId" | "roomId" | "sessionId" | "planId" | "planStep">, title: string | null = null): Promise<boolean> {
  if (!run.sessionId || !run.planId || !run.planStep) return false;
  const prisma = app.prisma;
  // Other work queued or running in the session would come first, and its result could answer this ask.
  if (await liveInSession(prisma, run.sessionId, run.id)) return false;
  const node = await prisma.nodeAgent.findUnique({ where: { id: run.nodeId } });
  if (!node || node.status !== "active") return false;
  const env = await envFor(app, node, run.roomId, run.planId, run.planStep);
  if (!env) return false;
  const ask = reportAsk(title);
  try {
    const started = await sendToSession(env, SendInput.parse({ session: run.sessionId, prompt: ask, title: "Report the result", delivery: "queue" }));
    const jobId = started.data.jobId;
    if (typeof jobId === "string") {
      const asked = await prisma.nodeRun.findFirst({ where: { jobId }, select: { messageId: true } });
      const card = asked?.messageId ? await prisma.nodeMessage.findUnique({ where: { id: asked.messageId } }) : null;
      if (card) await updateMessageData(prisma, card, { told: ask, reportAsked: true });
    }
    return true;
  } catch {
    return false;
  }
}
