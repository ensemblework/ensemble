import type { PrismaClient } from "@prisma/client";
import { assistantTurnsRunning } from "../remote/assistant.js";

/** A local agent run in one of these is Ensemble's work on this computer: waiting to start, running, stopping or asking. */
export const ACTIVE_JOB_STATUSES = ["queued", "claimed", "running", "stopping", "waiting_approval"] as const;

const live = new Map<string, number>();
let next = 0;

/** Counts a piece of work (a chat turn streaming from this computer) until the returned function is called. */
export function holdWork(kind: string): () => void {
  const key = `${kind}:${++next}`;
  live.set(key, Date.now());
  let done = false;
  return () => {
    if (done) return;
    done = true;
    live.delete(key);
  };
}

export function liveWork(): number {
  return live.size;
}

/** Ensemble's runs active on this computer now: agent runs, the web's assistant turns here, and chat turns streaming here. */
export async function activeRuns(prisma: Pick<PrismaClient, "workspaceJob">): Promise<number> {
  const jobs = await prisma.workspaceJob.count({ where: { status: { in: [...ACTIVE_JOB_STATUSES] } } }).catch(() => 0);
  return jobs + assistantTurnsRunning() + live.size;
}
