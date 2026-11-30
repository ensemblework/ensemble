/**
 * What a coding agent's run used of the person's plan (docs/30 §8.1): the agent's own reading of the
 * plan's usage windows as the run starts and again as it ends, kept on the job (`evidence.planUsage`).
 * The readings run beside the work and never hold it up for long; a reading that fails leaves the run
 * without plan usage, never the run itself.
 */
import { isSubscriptionProvider, RunPlanUsage, type SubscriptionProvider, type UsageWindow } from "@ensemble/shared-types";
import { cachedAgents, USAGE_AGENTS, usageNow } from "../subscriptions/detect.js";
import { readsPlanUsage } from "../subscriptions/usage-signin.js";

/** The longest a reading may take before it is left out. */
const READING_MS = 25_000;
/**
 * The longest a run's end waits for its reading after: the job is not finished (and the session's next run
 * cannot start) until then. A later reading is kept afterwards on this computer (`planUsageLater`).
 */
export const END_WAIT_MS = 6_000;

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    timer.unref?.();
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

async function windowsNow(agent: SubscriptionProvider): Promise<UsageWindow[] | null> {
  const fields = await withTimeout(usageNow(agent, { fresh: true }), READING_MS);
  return fields?.limits?.length ? fields.limits : null;
}

export type PlanUsageWatch = {
  /** Takes the reading after the run (once); the run's usage, or null when either reading is missing. */
  finish(): Promise<RunPlanUsage | null>;
};

/** Starts a run's first reading, for an agent whose plan usage this computer can read; null for any other. */
export function watchPlanUsage(provider: string | null | undefined, read: (agent: SubscriptionProvider) => Promise<UsageWindow[] | null> = windowsNow): PlanUsageWatch | null {
  if (!isSubscriptionProvider(provider) || !USAGE_AGENTS.has(provider)) return null;
  if (read === windowsNow && !readsPlanUsage()) return null;
  const agent = provider;
  const startedAt = new Date().toISOString();
  const before = read(agent).catch(() => null);
  let finished: Promise<RunPlanUsage | null> | null = null;
  return {
    finish() {
      finished ??= (async () => {
        const endedAt = new Date().toISOString();
        const [first, after] = await Promise.all([before, read(agent).catch(() => null)]);
        if (!first || !after) return null;
        const account = (cachedAgents() ?? []).find((row) => row.id === agent)?.account ?? undefined;
        const parsed = RunPlanUsage.safeParse({ agent, ...(account ? { account } : {}), before: first, after, startedAt, endedAt });
        return parsed.success ? parsed.data : null;
      })();
      return finished;
    },
  };
}

/** The run's plan usage once its last reading is in, waiting at most `ms` (by default as long as a reading may take). */
export function planUsageWithin(watch: PlanUsageWatch | null, ms = READING_MS): Promise<RunPlanUsage | null> {
  return watch ? withTimeout(watch.finish(), ms) : Promise.resolve(null);
}
