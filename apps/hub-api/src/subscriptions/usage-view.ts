/**
 * The person's plans' usage as the web shows it (docs/30 §8.1): each signed-in agent's latest
 * reading from their paired computers, one entry per plan account, with how much of each window
 * went through Ensemble's runs on that account's computers (`evidence.planUsage` on their jobs).
 */
import { ensembleShare, SUBSCRIPTION_INFO, USAGE_PAGES, runPlanUsageOf, samePeriod, tightestWindow, usageKind, type RunUsageSpan, type SubscriptionAgent, type SubscriptionProvider, type UsageKind, type UsageWindow } from "@ensemble/shared-types";

export type PlanUsageWindow = UsageWindow & {
  kind: UsageKind;
  /** What Ensemble's runs used of the window's current period; null when its period cannot be told. */
  ensemble: { points: number; used?: number; runs: number } | null;
};

export type PlanUsage = {
  agent: SubscriptionProvider;
  /** "Claude", "ChatGPT", "GitHub Copilot". */
  label: string;
  plan: string | null;
  account: string | null;
  computer: { id: string; name: string };
  /** When the windows were read. */
  checkedAt: string | null;
  windows: PlanUsageWindow[];
  /** Why there are no windows. */
  note: string | null;
  /** The vendor's own usage page. */
  usagePage: string | null;
};

export type UsageComputer = { id: string; name: string; agents: SubscriptionAgent[] };

/** Two readings of the same agent belong to one account when the account matches, or every window both have resets together. */
function sameAccount(a: SubscriptionAgent, b: SubscriptionAgent): boolean {
  if (a.account && b.account) return a.account === b.account;
  const shared = (a.limits ?? []).filter((window) => (b.limits ?? []).some((other) => other.id === window.id));
  return shared.length > 0 && shared.every((window) => samePeriod(window.resetsAt, (b.limits ?? []).find((other) => other.id === window.id)!.resetsAt));
}

const readAt = (agent: SubscriptionAgent) => Date.parse(agent.limitsAt ?? agent.checkedAt) || 0;

/** A run's readings, with the computer it ran on (`local` on the desktop runtime) and the account it names. */
export type RunUsageRow = RunUsageSpan & { computer: string; account?: string };

/** The runs' readings, by agent, from each job's `evidence.planUsage` and its computer. */
export function runSpans(jobs: ReadonlyArray<{ planUsage: unknown; deviceId: string | null }>, local = false): Map<SubscriptionProvider, RunUsageRow[]> {
  const spans = new Map<SubscriptionProvider, RunUsageRow[]>();
  for (const job of jobs) {
    const usage = runPlanUsageOf(job.planUsage);
    const computer = job.deviceId ?? (local ? "local" : null);
    if (!usage || !computer) continue;
    const rows = spans.get(usage.agent) ?? [];
    rows.push({ ...usage, computer });
    spans.set(usage.agent, rows);
  }
  return spans;
}

/** A plan's own runs: on one of its computers, and with its account when both name one. */
function ownRuns(rows: readonly RunUsageRow[], computers: ReadonlySet<string>, account: string | null): RunUsageRow[] {
  return rows.filter((row) => computers.has(row.computer) && (!account || !row.account || row.account === account));
}

/**
 * One entry per plan account: the freshest reading of each signed-in agent across the computers (the same
 * account on two computers shows once), with Ensemble's share of each window. Plans with windows come
 * first, the most used first.
 */
export function planUsageView(computers: readonly UsageComputer[], runs: Map<SubscriptionProvider, RunUsageRow[]>): PlanUsage[] {
  const picked: Array<{ agent: SubscriptionAgent; computer: UsageComputer; on: Set<string> }> = [];
  for (const computer of computers) {
    for (const agent of computer.agents) {
      if (agent.signedIn === false) continue;
      const twin = picked.find((row) => row.agent.id === agent.id && sameAccount(row.agent, agent));
      if (!twin) picked.push({ agent, computer, on: new Set([computer.id]) });
      else {
        twin.on.add(computer.id);
        if (readAt(agent) > readAt(twin.agent)) Object.assign(twin, { agent, computer });
      }
    }
  }
  const plans = picked.map(({ agent, computer, on }): PlanUsage => {
    const own = ownRuns(runs.get(agent.id) ?? [], on, agent.account ?? null);
    const windows = (agent.limits ?? []).map((window) => ({ ...window, kind: usageKind(window), ensemble: ensembleShare(window, own) }));
    return {
      agent: agent.id,
      label: SUBSCRIPTION_INFO[agent.id].label,
      plan: agent.plan ?? null,
      account: agent.account ?? null,
      computer: { id: computer.id, name: computer.name },
      checkedAt: agent.limitsAt ?? (windows.length ? agent.checkedAt : null),
      windows,
      note: windows.length ? null : (agent.usageNote ?? null),
      // A Claude Code on its own endpoint or a Codex on its own model provider has no plan page to send people to.
      usagePage: agent.endpoint || agent.plan === "own model provider" ? null : USAGE_PAGES[agent.id],
    };
  });
  return plans.sort((a, b) => (tightestWindow(b.windows)?.usedPercent ?? -1) - (tightestWindow(a.windows)?.usedPercent ?? -1) || a.label.localeCompare(b.label));
}
