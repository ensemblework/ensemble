/**
 * The work board (ensemble-node docs/design, extension §3.3): what a node's conversation lane knows
 * about the work going on, built by code for every conversation turn, so the node can answer "how is
 * it going?" or steer the right thing without reading its work lanes' transcripts.
 */
import type { NodeAgent, PrismaClient } from "@prisma/client";
import { truncateText } from "../lib/text.js";
import { dayZoneOf } from "../lib/settings.js";
import { dueDay } from "@ensemble/shared-types";
import { sessionEventLine, sessionEvents } from "./session-queue.js";
import { tasksWith } from "./task-assignment.js";
import { labelStatus } from "../services/tasks.js";

const LIVE_JOB = ["queued", "claimed", "running", "waiting_approval", "stopping"];
const LIVE_MISSION = ["draft", "running", "replanning", "reporting"];

/**
 * Tools marked as only looking that still keep what they saw for the owner (evidence, a picture with the reply, a saved
 * document): a merge would drop it. A tool marked as acting (`readOnly` false) acts whether it is here or not.
 */
const KEEPS_WHAT_IT_SAW = new Set(["capture_screenshot", "browser_screenshot", "browser_view", "browser_shop", "browser_fetch", "computer_terminal_screenshot"]);
/** Looks that keep their screenshot for the owner only when asked to (`share`, desktop/control/tool-specs.ts). */
const SHARES_WHAT_IT_SAW = new Set(["desktop_observe", "desktop_zoom"]);

/**
 * Whether a call can change something: a write, any tool not marked as only looking (`readOnly`:
 * assistant/registry.ts `readsOnly`, from the tool's own flags), or one that keeps what it saw. From
 * its first such call the turn is not aborted to merge a newer message, and a restart reconciles it.
 */
export function actsOnTheWorld(call: { name: string; isWrite: boolean; readOnly?: boolean; input?: unknown }): boolean {
  const shares = SHARES_WHAT_IT_SAW.has(call.name) && (call.input as { share?: unknown } | null | undefined)?.share === true;
  return call.isWrite || call.readOnly !== true || KEEPS_WHAT_IT_SAW.has(call.name) || shares;
}

function ago(date: Date | null | undefined): string {
  if (!date) return "";
  const minutes = Math.max(0, Math.round((Date.now() - date.getTime()) / 60_000));
  return minutes < 1 ? "just now" : minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
}

/**
 * A few lines: live missions (with their steps), sessions, decisions waiting. Empty when there is nothing.
 * `leaveOut`: missions the turn's crew board already shows (node/board.ts).
 */
export async function workBoard(prisma: PrismaClient, node: Pick<NodeAgent, "id" | "userId">, roomId: string, options: { leaveOut?: readonly string[] } = {}): Promise<string> {
  const [missions, runs, cards] = await Promise.all([
    prisma.nodeMission.findMany({
      where: { userId: node.userId, status: { in: LIVE_MISSION }, OR: [{ leadNodeId: node.id }, { steps: { some: { nodeId: node.id } } }], ...(options.leaveOut?.length ? { id: { notIn: [...options.leaveOut] } } : {}) },
      include: { steps: { orderBy: { position: "asc" } } },
      orderBy: { createdAt: "desc" },
      take: 6,
    }),
    prisma.nodeRun.findMany({ where: { nodeId: node.id, reportedAt: null }, orderBy: { createdAt: "desc" }, take: 8 }),
    prisma.nodeMessage.findMany({
      where: { kind: "approval", authorNodeId: node.id, AND: [{ data: { path: ["status"], equals: "pending" } }] },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { body: true, roomId: true, createdAt: true },
    }),
  ]);
  const jobs = runs.length ? await prisma.workspaceJob.findMany({ where: { id: { in: runs.map((row) => row.jobId) } }, select: { id: true, status: true, progress: true, provider: true, device: { select: { name: true } } } }) : [];
  const job = new Map(jobs.map((row) => [row.id, row]));
  const lines: string[] = [];
  for (const mission of missions) {
    const here = mission.originRoomId === roomId ? "" : " (asked in another room)";
    const steps = mission.steps.map((step) => {
      const outcome = step.outcome !== "unknown" ? `/${step.outcome}` : "";
      const doing = step.status === "working" && step.progress ? `: ${truncateText(step.progress.replace(/\s+/g, " "), 120)}` : "";
      return `@${step.handle} ${step.kind} ${step.status}${outcome}${step.attempt > 1 ? ` (attempt ${step.attempt})` : ""}${doing}`;
    });
    lines.push(`- ${mission.kind === "self" ? "Own work" : "Plan"} [${mission.id}] ${mission.status}${here}: ${steps.join("; ") || "no steps yet"}`);
  }
  for (const run of runs) {
    const row = job.get(run.jobId);
    if (!row || !LIVE_JOB.includes(row.status)) continue;
    lines.push(`- Session ${run.sessionId ?? run.jobId} (${row.provider ?? "agent"} on ${row.device?.name ?? "a computer"}): ${row.status}${row.progress ? `: ${truncateText(row.progress.replace(/\s+/g, " "), 140)}` : ""}${run.prompt ? `; asked: “${truncateText(run.prompt.replace(/\s+/g, " "), 100)}”` : ""} (${ago(run.createdAt)})`);
  }
  for (const card of cards) lines.push(`- Waiting for your owner since ${ago(card.createdAt)}: ${truncateText(card.body.replace(/\s+/g, " "), 140)}`);
  // Ensemble tasks your owner gave you, or a crew you lead (docs/35 §6.6).
  const tasks = await tasksWith(prisma, node);
  if (tasks.length) {
    const spaces = await prisma.user.findMany({ where: { id: { in: [...new Set(tasks.map((task) => task.userId))].filter((id) => id !== node.userId) } }, select: { id: true, spaceName: true } });
    const spaceOf = new Map(spaces.map((row) => [row.id, row.spaceName?.trim() || "a shared space"]));
    lines.push("- Tasks your owner gave you (move them with hub_update_task as work goes):");
    // Days in the owner's zone; a date-only due keeps its date.
    const zone = await dayZoneOf(prisma, node.userId);
    for (const task of tasks) {
      const where = [task.assigneeRoomId ? "for your crew" : "", spaceOf.has(task.userId) ? `in “${spaceOf.get(task.userId)}”` : ""].filter(Boolean).join(", ");
      lines.push(`  - [${truncateText(task.title.replace(/[[\]]/g, ""), 100)}](ensemble://task/${task.id}) ${labelStatus(task.status)}${task.due ? `, due ${dueDay(task.due, zone)}` : ""}${where ? ` (${where})` : ""}`);
    }
  }
  // What your owner (from a session card) or the watchdog did to your sessions lately: never undo it unasked.
  const events = (await sessionEvents(prisma, node.id, { since: new Date(Date.now() - 2 * 3_600_000), limit: 6 })).filter((row) => row.actor !== "node");
  for (const event of events) lines.push(`- ${sessionEventLine(event)}`);
  return lines.join("\n");
}
