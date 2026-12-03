import type { Prisma, PrismaClient } from "@prisma/client";
import { loadSettings } from "../lib/settings.js";
import { within } from "./guard.js";
import { queueRank, sessionTurn } from "./sessions.js";
import { cloudRequestOf } from "../cloud/request.js";
import { teamSlotsFull } from "../roles/orchestration.js";

export const NEEDS_ME_GRACE_MS = 60 * 60_000;
export const OCCUPIED = [
  "claimed",
  "running",
  "stopping",
  "waiting_approval",
] as const;

/** One extra slot, shared by all overdue questions, until the population returns below N. */
export function queueHasRoom(
  active: number,
  limit: number,
  overdue: boolean,
): boolean {
  return active < limit || (active === limit && overdue);
}

/** Match a repository reached through HTTPS or SSH without confusing local paths. */
function repositoryIdentity(value: string | null): string | null {
  if (!value) return null;
  const normalized = value.replace(/^git@([^:]+):/, "ssh://git@$1/");
  try {
    const url = new URL(normalized);
    if (!url.hostname) return value;
    const path = url.pathname.replace(/\/+$/, "").replace(/\.git$/, "");
    return `${url.host.toLowerCase()}${url.hostname.toLowerCase() === "github.com" ? path.toLowerCase() : path}`;
  } catch {
    return value;
  }
}

type QueueJob = {
  id: string;
  deviceId: string | null;
  repoUrl: string | null;
  resourceKeys: string[];
  continueFromJobId: string | null;
  /** The queue's order (`WorkspaceJob.sequence`). */
  sequence?: bigint;
  task: { projectId: string | null; repoId: string | null };
};

export type QueueConflict = { jobId: string; reason: "continues" | "repository" | "project" | "folder" | "reads" };

/**
 * The running job a queued one must wait for, and why: it continues that job, works in the same
 * repository (any computer), the same project, or the same folder on the same computer.
 */
export function queueConflict(candidate: QueueJob, active: QueueJob[]): QueueConflict | null {
  for (const job of active) {
    if (candidate.continueFromJobId === job.id) return { jobId: job.id, reason: "continues" };
    if (
      (candidate.repoUrl && repositoryIdentity(candidate.repoUrl) === repositoryIdentity(job.repoUrl)) ||
      candidate.resourceKeys.some((key) => key.startsWith("repo:") && job.resourceKeys.includes(key)) ||
      (candidate.task.repoId && candidate.task.repoId === job.task.repoId)
    )
      return { jobId: job.id, reason: "repository" };
    if (candidate.task.projectId && candidate.task.projectId === job.task.projectId) return { jobId: job.id, reason: "project" };
    // Paths and labels are local to a computer; repo identities above are account-wide.
    if (candidate.deviceId === job.deviceId && candidate.resourceKeys.some((key) => job.resourceKeys.some((held) => sameResource(key, held)))) return { jobId: job.id, reason: "folder" };
  }
  return null;
}

const folderOf = (key: string) => (key.startsWith("dir:") ? { path: key.slice(4), changes: true } : key.startsWith("read:") ? { path: key.slice(5), changes: false } : null);
const labelOf = (key: string) => (key.startsWith("label:") ? { name: key.slice(6), changes: true } : key.startsWith("read-label:") ? { name: key.slice(11), changes: false } : null);
/** A key that changes a folder or labelled folder (`dir:`, `label:`), not one that only reads it (`read:`, `read-label:`, workspace/assign.ts `readOnlyKeys`). */
export const changesFolder = (key: string): boolean => key.startsWith("dir:") || key.startsWith("label:");

/**
 * Two keys two runs cannot hold at once: the same key, or two folders one inside the other (a running job holds every
 * `dir:` folder it changes, folder-claims.ts), and a labelled folder by its label, as long as one of the two changes it.
 * Runs that only read a folder (`read:`, `read-label:`) hold it together; one that changes it waits for them, and they for it.
 */
export function sameResource(a: string, b: string): boolean {
  const one = folderOf(a);
  const two = folderOf(b);
  if (one && two) return (one.changes || two.changes) && (within(one.path, two.path) || within(two.path, one.path));
  const first = labelOf(a);
  const second = labelOf(b);
  if (first && second) return (first.changes || second.changes) && first.name === second.name;
  return a === b;
}

const readsFolder = (key: string) => key.startsWith("read:") || key.startsWith("read-label:");

/** A queued run in the queue's order: its `sequence`, and where it stands once its session's own order counts (`rank`, sessions.ts `queueRank`). */
type Queued = Pick<QueueJob, "id" | "deviceId" | "resourceKeys" | "sequence"> & { rank?: bigint };

/**
 * Whether a run that only reads its folder lets `job` go first: one on the same computer, queued before it, that changes a
 * folder it reads, and that stands before it once each session's own order counts (`rank`, else `sequence`). The rank
 * keeps every wait pointing at a run earlier in one order, so a session whose newer reader was steered ahead of its own
 * older change never waits in a circle.
 */
export function changesFirst(candidate: Queued, job: Queued): boolean {
  const reads = candidate.resourceKeys.filter(readsFolder);
  const before = candidate.sequence;
  if (!reads.length || before === undefined || job.sequence === undefined) return false;
  if (job.id === candidate.id || job.deviceId !== candidate.deviceId || job.sequence >= before || (job.rank ?? job.sequence) >= (candidate.rank ?? before)) return false;
  return job.resourceKeys.some((held) => changesFolder(held) && reads.some((key) => sameResource(key, held)));
}

/** The older queued run a run that only reads its folder lets go first (`changesFirst`), so readers that keep coming never hold back a fix round queued between them. */
export function olderChange(candidate: Queued, queued: ReadonlyArray<Queued>): string | null {
  return queued.find((job) => changesFirst(candidate, job))?.id ?? null;
}

const WAIT_WORDS: Record<QueueConflict["reason"], string> = {
  continues: "It continues",
  repository: "Same repository as",
  project: "Same project as",
  folder: "Same folder as",
  reads: "It reads the folder that changes first in",
};

/**
 * Why a queued job has not started: the pause, a job it must wait for (running, or waiting for the
 * person, which keeps its slot), or every slot in use. `brief` is the queue card's one line; `reason`
 * the whole sentence (the card's tooltip, the activity panel). Null when it can start at the next claim.
 */
export function queueWait(input: { candidate: QueueJob; active: Array<QueueJob & { title: string; status?: string }>; limit: number; paused: boolean; queued?: Array<QueueJob & { title: string }> }): { brief: string; reason: string } | null {
  if (input.paused) return { brief: "Paused", reason: "Paused: nothing starts until you resume." };
  const conflict = queueConflict(input.candidate, input.active);
  if (conflict) {
    const blocker = input.active.find((job) => job.id === conflict.jobId);
    const title = blocker?.title ?? "a running task";
    const state = blocker?.status === "waiting_approval" ? "waiting for you" : "running";
    return { brief: `After: ${title}`, reason: `${WAIT_WORDS[conflict.reason]} “${title.slice(0, 80)}”, which is ${state}: it starts when that one ends.` };
  }
  const ahead = input.queued ? olderChange(input.candidate, input.queued) : null;
  if (ahead) {
    const title = input.queued!.find((job) => job.id === ahead)?.title ?? "a queued task";
    return { brief: `After: ${title}`, reason: `${WAIT_WORDS.reads} “${title.slice(0, 80)}”, which was queued before it: it starts when that one ends.` };
  }
  if (input.active.length >= input.limit) return { brief: "Waiting for a free slot", reason: `All ${input.limit} slot${input.limit === 1 ? " is" : "s are"} in use.` };
  return null;
}

/** The whole sentence of `queueWait`. */
export function queueWaitReason(input: Parameters<typeof queueWait>[0]): string | null {
  return queueWait(input)?.reason ?? null;
}

/** Claims on both the hosted and local queues serialize on the person's row. */
export async function claimQueuedJob(
  prisma: PrismaClient,
  jobId: string,
  data: Prisma.WorkspaceJobUpdateManyMutationInput,
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const candidate = await tx.workspaceJob.findUnique({
      where: { id: jobId },
      include: { task: { select: { projectId: true, repoId: true } } },
    });
    if (!candidate || candidate.status !== "queued") return false;
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${candidate.userId} FOR UPDATE`;
    // A cloud run (docs/43) works in the agent's own cloud: it takes no slot here and waits for no folder.
    if (cloudRequestOf(candidate.context)) {
      const claimed = await tx.workspaceJob.updateMany({ where: { id: jobId, status: "queued" }, data });
      return claimed.count === 1;
    }
    const settings = await loadSettings(tx, candidate.userId);
    const active = (
      await tx.workspaceJob.findMany({
        where: { userId: candidate.userId, status: { in: [...OCCUPIED] } },
        include: { task: { select: { projectId: true, repoId: true } } },
      })
    ).filter((job) => !cloudRequestOf(job.context));
    const limit = settings.orchestration.maxConcurrentJobs;
    const overflowRow = await tx.preference.findUnique({
      where: {
        userId_key: { userId: candidate.userId, key: "hub.queue-overflow" },
      },
    });
    const state = (overflowRow?.value ?? {}) as {
      draining?: boolean;
      used?: string[];
    };
    const waiting = active.filter((job) => job.status === "waiting_approval");
    const pending = await tx.agentDecision.findMany({
      where: {
        userId: candidate.userId,
        status: "pending",
        sessionId: { in: waiting.map((job) => job.id) },
      },
      select: { id: true, requestedAt: true },
    });
    const approvals = await tx.approval.findMany({
      where: {
        userId: candidate.userId,
        decision: null,
        runId: { in: waiting.flatMap((job) => (job.runId ? [job.runId] : [])) },
      },
      select: { id: true, requestedAt: true },
    });
    const requests = [...pending, ...approvals];
    const used = Array.isArray(state.used)
      ? state.used.filter((id) => requests.some((request) => request.id === id))
      : [];
    const draining = state.draining === true && active.length >= limit;
    const overdue = requests
      .sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime())
      .find(
        (request) =>
          Date.now() - request.requestedAt.getTime() >= NEEDS_ME_GRACE_MS &&
          !used.includes(request.id),
      );
    if (draining || !queueHasRoom(active.length, limit, Boolean(overdue)))
      return false;
    if (queueConflict(candidate, active)) return false;
    // A run that only reads its folder lets an older queued run that changes it go first, in the order each session keeps.
    if (candidate.resourceKeys.some(readsFolder)) {
      const queued = await tx.workspaceJob.findMany({
        where: { userId: candidate.userId, status: "queued", deviceId: candidate.deviceId, sequence: { lt: candidate.sequence }, id: { not: candidate.id } },
        select: { id: true, deviceId: true, resourceKeys: true, sequence: true, userId: true, runnerAccountId: true, kind: true, provider: true, continueFromJobId: true },
        orderBy: { sequence: "asc" },
        take: 500,
      });
      const first = queued.filter((job) => changesFirst(candidate, job));
      if (first.length) {
        const rank = await queueRank(tx, candidate);
        for (const job of first.slice(0, 20)) if (changesFirst({ ...candidate, rank }, { ...job, rank: await queueRank(tx, job) })) return false;
      }
    }
    // A role's thread waits while its lead already has the most roles at work (roles/orchestration.ts).
    if (teamSlotsFull(candidate, active)) return false;
    // A run in an agent session waits for its turn in the session's queue and continues the run that actually ran before it.
    const turn = await sessionTurn(tx, candidate);
    if (turn?.wait) return false;
    if (
      !turn &&
      candidate.continueFromJobId &&
      (await tx.workspaceJob.findFirst({
        where: {
          id: candidate.continueFromJobId,
          status: { in: ["queued", ...OCCUPIED] },
        },
        select: { id: true },
      }))
    )
      return false;
    const claimed = await tx.workspaceJob.updateMany({
      where: { id: jobId, status: "queued" },
      data: { ...data, ...(turn ? turn.links : {}) },
    });
    if (claimed.count !== 1) return false;
    const extra = active.length === limit;
    const value = {
      draining: extra,
      used: extra && overdue ? [...used, overdue.id] : used,
    };
    if (extra || state.draining || used.length !== (state.used?.length ?? 0))
      await tx.preference.upsert({
        where: {
          userId_key: { userId: candidate.userId, key: "hub.queue-overflow" },
        },
        create: {
          userId: candidate.userId,
          key: "hub.queue-overflow",
          value,
          source: "system",
        },
        update: { value, deletedAt: null },
      });
    return true;
  });
}
