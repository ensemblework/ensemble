/**
 * The crew board (docs/35 §6.2): what a crew's lead knows about the live plans of its room, built by code
 * from the mission rows for every lead turn while a plan is live (its conversation turns, its plans'
 * report and re-plan turns, and any other turn it takes in the room), so a cheap model sees the state
 * instead of reconstructing it from chat. Per plan: its goal, state and revision, what the owner has seen
 * from the crew since they asked, each step (id, kind, member, state, attempt, what holds it, the last
 * evidence line with its strength), the open questions, the assumptions written into the plan, and the
 * owner's changes. About `crew.boardTokens` tokens (node/heuristics.ts); `crewBoard` is pure, `loadCrewBoard` reads it.
 */
import type { NodeAgent, NodeMission, NodeRoom, NodeStep, PrismaClient } from "@prisma/client";
import type { Attempt } from "./missions-core.js";
import { ownerWordsOf } from "./owner-words.js";

export type BoardStep = {
  id: string;
  kind: string;
  handle: string;
  status: string;
  outcome: string;
  attempt: number;
  after: string[];
  supersededBy?: string | null;
  progress: string | null;
  result: string | null;
  attempts: Attempt[];
};

export type BoardMission = {
  id: string;
  goal: string | null;
  status: string;
  revision: number;
  createdAt: string;
  /** The plan's notes: the defaults and rules its lead decided for everyone. */
  notes: string[];
  ownerChanges: string[];
  steps: BoardStep[];
  /** What the owner was shown from the crew in this room since they asked: node texts, and cards to answer. */
  seen: { texts: number; cards: number };
};

const LIVE = ["draft", "running", "replanning", "reporting"];
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const cut = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** The weakest strength among a check list's passes (A, B or C), or null when it has none. */
export function weakestStrength(checks: Attempt["checks"]): "A" | "B" | "C" | null {
  const passes = (checks ?? []).filter((check) => check.verdict === "pass");
  if (!passes.length) return null;
  if (passes.some((check) => !check.strength || check.strength === "C")) return "C";
  return passes.some((check) => check.strength === "B") ? "B" : "A";
}

/** The step's last result in one line: its checks and candidate, else its words. */
export function evidenceLine(step: Pick<BoardStep, "attempts" | "result" | "progress" | "status">, max = 90): string {
  const last = step.attempts.at(-1);
  if (step.status === "working") return step.progress ? `“${cut(oneLine(step.progress), max)}”` : "";
  const checks = last?.checks ?? [];
  const commit = last?.candidate?.commit ? ` at ${last.candidate.commit.slice(0, 9)}` : "";
  if (checks.length) {
    const passed = checks.filter((check) => check.verdict === "pass").length;
    const failed = checks.filter((check) => check.verdict === "fail").map((check) => check.id ?? check.name);
    const strength = weakestStrength(checks);
    return `${passed} of ${checks.length} checks pass${commit}${failed.length ? `, failing ${cut(failed.join(", "), 60)}` : ""}${strength ? ` (${strength})` : ""}`;
  }
  const said = step.result ?? last?.summary ?? "";
  return said ? `“${cut(oneLine(said), max)}”${commit}` : commit.trim();
}

/** What a step waits on, or why it cannot go on, in a few words. */
function stateOf(step: BoardStep, steps: readonly BoardStep[]): string {
  if (step.supersededBy) return `replaced by ${step.supersededBy}`;
  const outcome = step.outcome !== "unknown" && step.outcome !== step.status ? `, ${step.outcome}` : "";
  if (step.status === "waiting") {
    const before = step.after.filter((id) => steps.find((row) => row.id === id && row.status !== "done"));
    return before.length ? `waiting for ${before.join(", ")}` : "waiting";
  }
  return `${step.status}${outcome}${step.attempt > 1 ? `, attempt ${step.attempt}` : ""}`;
}

/** Open questions: what a step reported only the owner can decide, what needs the lead's judgement, a change not taken in yet. */
function questionsOf(step: BoardStep, max: number): string[] {
  if (step.supersededBy) return [];
  const last = step.attempts.at(-1);
  const lines: string[] = [];
  if (last?.ownerDecision && !last.decision) lines.push(`${step.id} @${step.handle} asks: ${cut(oneLine(last.ownerDecision), max)}`);
  if (last?.judgement && !last.decision) lines.push(`${step.id} needs your judgement: ${cut(oneLine(last.judgement), max)}`);
  if (step.status === "blocked" && !last?.ownerDecision && !last?.judgement && !last?.decision) lines.push(`${step.id} @${step.handle} is blocked: ${cut(oneLine(step.result ?? "no reason given"), max)}`);
  if (last?.amended && !last.amended.taken && !last.amended.redone && step.status === "working") lines.push(`${step.id} has your owner's change on its way${last.amended.steered ? " (sent into its session)" : " (it is done again with it when this attempt ends)"}`);
  return lines;
}

/** One step as the board shows it: its id, kind, member, state and last evidence (a lead's question turn shows only its step's). */
export function boardLine(step: BoardStep, steps: readonly BoardStep[], max = 120): string {
  const evidence = evidenceLine(step, max);
  return `- ${step.id} ${step.kind} @${step.handle}: ${stateOf(step, steps)}${evidence ? `: ${evidence}` : ""}`;
}

function renderMission(mission: BoardMission, now: number, caps: { text: number; steps: number }): string[] {
  const minutes = Math.max(0, Math.round((now - Date.parse(mission.createdAt)) / 60_000));
  const counted = mission.steps.filter((step) => !step.supersededBy);
  const lines = [
    `Plan [${mission.id}]${mission.goal ? ` “${cut(oneLine(mission.goal), caps.text)}”` : ""}: ${mission.status}, revision ${mission.revision}, ${minutes} min. Your owner has seen ${plural(mission.seen.texts, "message")} and ${plural(mission.seen.cards, "card")} from the crew since they asked.`,
  ];
  const shown = mission.steps.length > caps.steps ? [...mission.steps.filter((step) => step.status !== "done" && !step.supersededBy), ...counted.filter((step) => step.status === "done")].slice(0, caps.steps) : mission.steps;
  for (const step of shown) lines.push(boardLine(step, mission.steps, caps.text));
  if (shown.length < mission.steps.length) lines.push(`- (${plural(mission.steps.length - shown.length, "more step")} not shown)`);
  const questions = counted.flatMap((step) => questionsOf(step, caps.text));
  if (questions.length) lines.push("Open questions:", ...questions.map((line) => `- ${line}`));
  if (mission.notes.length) lines.push("Assumptions and rules in the plan:", ...mission.notes.map((note) => `- ${cut(oneLine(note), caps.text)}`));
  if (mission.ownerChanges.length) lines.push(`Your owner's changes: ${mission.ownerChanges.length}, the last: “${cut(oneLine(mission.ownerChanges.at(-1)!), caps.text * 2)}”`);
  return lines;
}

/**
 * The board's text for a lead's turn: each live plan of the room, newest first, within about `maxTokens`
 * tokens (characters / 4). Long words shrink first, then the done steps of big plans, then the oldest
 * plans; empty when there is no live plan.
 */
export function crewBoard(missions: readonly BoardMission[], options: { now: number; maxTokens: number }): string {
  const ordered = [...missions].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const budget = options.maxTokens * 4;
  const attempts = [
    { text: 120, steps: 12 },
    { text: 80, steps: 10 },
    { text: 50, steps: 8 },
    { text: 30, steps: 6 },
  ];
  for (let kept = ordered.length; kept > 0; kept -= 1) {
    for (const caps of attempts) {
      const lines = ordered.slice(0, kept).flatMap((mission) => renderMission(mission, options.now, caps));
      const text = [...lines, ...(kept < ordered.length ? [`(${plural(ordered.length - kept, "older plan")} not shown)`] : [])].join("\n");
      if (text.length <= budget) return text;
    }
  }
  return ordered.length ? renderMission(ordered[0]!, options.now, attempts.at(-1)!).join("\n").slice(0, budget) : "";
}

/** The plan's notes from its constraints. */
function notesOf(mission: Pick<NodeMission, "constraints">): string[] {
  const notes = (mission.constraints as { notes?: unknown } | null)?.notes;
  return Array.isArray(notes) ? notes.filter((note): note is string => typeof note === "string") : [];
}

function boardStep(row: NodeStep): BoardStep {
  return {
    id: row.id,
    kind: row.kind,
    handle: row.handle,
    status: row.status,
    outcome: row.outcome,
    attempt: row.attempt,
    after: [...row.after],
    supersededBy: row.supersededBy,
    progress: row.progress,
    result: row.result,
    attempts: Array.isArray(row.attempts) ? (row.attempts as unknown as Attempt[]) : [],
  };
}

/**
 * The live plans `lead` leads whose card is in `room`, as the board shows them, with what the owner saw from
 * the crew in the room since each began (node texts and approval cards; the plan card and status lines are not counted).
 * `except`: plans the turn's own note already states in full (a plan's report or re-plan turn).
 */
export async function loadCrewBoard(
  prisma: PrismaClient,
  lead: Pick<NodeAgent, "id" | "userId">,
  room: Pick<NodeRoom, "id">,
  options: { now?: number; maxTokens: number; except?: readonly string[] },
): Promise<{ text: string; missions: string[] }> {
  // Its live plans whose card is in this room, newest first: filtered by room before the six are taken.
  const live = await prisma.nodeMission.findMany({
    where: { leadNodeId: lead.id, userId: lead.userId, kind: "plan", status: { in: LIVE }, ...(options.except?.length ? { id: { notIn: [...options.except] } } : {}) },
    select: { id: true },
  });
  if (!live.length) return { text: "", missions: [] };
  const cards = await prisma.nodeMessage.findMany({ where: { id: { in: live.map((row) => row.id) }, roomId: room.id, kind: "plan" }, select: { id: true } });
  if (!cards.length) return { text: "", missions: [] };
  const here = await prisma.nodeMission.findMany({
    where: { id: { in: cards.map((card) => card.id) } },
    include: { steps: { orderBy: { position: "asc" } } },
    orderBy: { createdAt: "desc" },
    take: 6,
  });
  const members = await prisma.nodeRoomMember.findMany({ where: { roomId: room.id, nodeId: { not: null } }, select: { nodeId: true } });
  const crew = members.map((row) => row.nodeId!).filter(Boolean);
  const visible = { roomId: room.id, authorKind: "node", authorNodeId: { in: crew }, OR: [{ visibleTo: { isEmpty: true } }, { visibleTo: { has: lead.userId } }] };
  const board: BoardMission[] = [];
  for (const mission of here) {
    const since = { createdAt: { gte: mission.createdAt } };
    const [texts, asks] = await Promise.all([
      prisma.nodeMessage.count({ where: { ...visible, ...since, kind: "text" } }),
      prisma.nodeMessage.count({ where: { ...visible, ...since, kind: "approval" } }),
    ]);
    board.push({
      id: mission.id,
      goal: mission.goal,
      status: mission.status,
      revision: mission.revision,
      createdAt: mission.createdAt.toISOString(),
      notes: notesOf(mission),
      ownerChanges: ownerWordsOf(mission).changes.map((row) => row.text),
      steps: mission.steps.map(boardStep),
      seen: { texts, cards: asks },
    });
  }
  return { text: crewBoard(board, { now: options.now ?? Date.now(), maxTokens: options.maxTokens }), missions: here.map((row) => row.id) };
}
