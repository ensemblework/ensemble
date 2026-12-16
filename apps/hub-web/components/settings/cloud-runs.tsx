"use client";

/**
 * Settings › Agents › Your agents' clouds (docs/43): for each coding agent whose vendor runs tasks in its own
 * cloud on the person's plan, whether one of their computers can start one now, how the plan counts it, and
 * the limits the agent reports; the agents without one, and why.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { CLOUD_AGENTS, CLOUD_OFFERS, ENGINE_LABELS, NO_CLOUD, type CloudAgent, type CloudAgentState } from "@ensemble/shared-types";
import { api, type SubscriptionComputer } from "@/lib/api";
import { relative } from "@/lib/format";
import Link from "next/link";
import { cloudFix, cloudSetupNeed } from "@/lib/cloud-runs";
import { UsageLine } from "../agent/agent-picker";
import { CloudLimits } from "../agent/cloud-run";
import { useToast } from "../toast";
import { InfoTip, SectionCard, SettingRow } from "../ui";

type Found = { computer: SubscriptionComputer; state: CloudAgentState | null };

/** The computer to show for an agent's cloud: one that can start it, else one that checked it, else one that starts cloud runs at all. */
export function cloudComputerFor(agent: CloudAgent, computers: SubscriptionComputer[]): Found | null {
  const starting = computers.filter((computer) => computer.startsCloudRuns);
  const rows = starting.map((computer) => ({ computer, state: computer.cloud?.find((row) => row.id === agent) ?? null }));
  return rows.find((row) => row.state?.ready && row.computer.online) ?? rows.find((row) => row.state?.ready) ?? rows.find((row) => row.state) ?? rows[0] ?? null;
}

function statusLine(agent: CloudAgent, found: Found | null, computers: SubscriptionComputer[]): string {
  const offer = CLOUD_OFFERS[agent];
  if (!found) {
    const need = cloudSetupNeed(computers);
    return need.kind === "pair" ? "Pair a computer first: cloud runs start from one." : `Update Ensemble on ${need.computers} to start it: run ensemble update there.`;
  }
  const { computer, state } = found;
  if (!state) return `${computer.name} has not checked ${offer.name} yet.`;
  if (!state.ready) return `Not ready on ${computer.name}: ${(state.problem ?? offer.needs).replace(/\.$/, "")}.`;
  const who = state.account ? ` as ${state.account}` : "";
  return `Ready on ${computer.name}${who}${computer.online ? "" : `, offline (checked ${relative(state.checkedAt)})`}.`;
}

export function CloudRunsSection() {
  const client = useQueryClient();
  const toast = useToast();
  const subscriptions = useQuery({ queryKey: ["subscriptions"], queryFn: api.subscriptions, staleTime: 30_000 });
  const check = useMutation({
    mutationFn: (deviceId: string) => api.checkSubscriptions(deviceId),
    onSuccess: () => window.setTimeout(() => void client.invalidateQueries({ queryKey: ["subscriptions"] }), 8_000),
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const computers = (subscriptions.data?.computers ?? []).filter((computer) => !computer.local);
  if (subscriptions.data && !computers.length && subscriptions.data.computers.some((computer) => computer.local)) return null;
  const without = Object.keys(NO_CLOUD) as Array<keyof typeof NO_CLOUD>;
  return (
    <SectionCard
      title="Your agents' clouds"
      description="Run a task in an agent's own cloud, on your plan."
      info="A cloud run starts from one of your computers, with the agent's own sign-in there, and keeps going when that computer is off. Ensemble syncs it whenever the computer is online. Choose it in Assign under Runs on, or in a run profile."
    >
      <div className="divide-y divide-[var(--line)]" data-testid="cloud-runs-settings">
        {CLOUD_AGENTS.map((agent) => {
          const offer = CLOUD_OFFERS[agent];
          const found = cloudComputerFor(agent, computers);
          const limits = found?.computer.agents.find((row) => row.id === agent)?.limits ?? [];
          const own = found?.state?.limits ?? [];
          const started = subscriptions.data?.cloudStarted?.[agent];
          // A Codex without `codex cloud` (0.175 and later) starts it from a terminal window there, as Claude Code does.
          const follows = offer.follows && !found?.state?.handoff;
          const info = `${offer.usage}${offer.alsoUses ? ` It also uses ${offer.alsoUses}.` : ""} Plans: ${offer.plans}. Needs: ${offer.needs}. ${offer.tuning} Where the work lands: ${offer.lands}.${follows ? "" : ` ${found?.state?.handoff ? `${found.computer.name} starts it in a terminal window, and ` : ""}Ensemble cannot read its progress, so its runs end once they start there.`}`;
          return (
            <SettingRow
              key={agent}
              title={offer.name}
              info={info}
              description={
                <>
                  <span>{subscriptions.isLoading ? "Checking…" : statusLine(agent, found, computers)}</span>
                  {started ? <span className="text-faint"> {started} started from Ensemble in the last 24 hours.</span> : null}
                  {limits.length ? (
                    <span className="-mx-2.5 mt-1 block">
                      <UsageLine windows={limits} />
                    </span>
                  ) : null}
                  {own.length ? (
                    <span className="mt-1 block">
                      <CloudLimits agent={agent} windows={own} />
                    </span>
                  ) : null}
                </>
              }
            >
              {found?.state?.ready ? (
                <a href={offer.home} target="_blank" rel="noreferrer" className="btn w-32 justify-center" aria-label={`Open ${offer.name}`}>
                  Open <ArrowUpRight size={12} aria-hidden />
                </a>
              ) : found?.state && cloudFix(agent) ? (
                <Link href={cloudFix(agent)!.href} className="btn w-32 justify-center">
                  {cloudFix(agent)!.label}
                </Link>
              ) : found?.computer.online ? (
                <button type="button" className="btn w-32 justify-center" disabled={check.isPending} onClick={() => check.mutate(found.computer.id)}>
                  Check again
                </button>
              ) : (
                <a href={offer.setup.url} target="_blank" rel="noreferrer" className="btn w-32 justify-center">
                  Set up <ArrowUpRight size={12} aria-hidden />
                </a>
              )}
            </SettingRow>
          );
        })}
        <div className="flex items-center gap-1.5 py-3 text-[12.5px] leading-[18px] text-muted" data-testid="cloud-runs-none">
          <span>{without.map((engine) => ENGINE_LABELS[engine]).join(", ")} run on your computer only.</span>
          <InfoTip text={without.map((engine) => NO_CLOUD[engine]).join(" ")} label="Why these have no cloud runs" />
        </div>
      </div>
    </SectionCard>
  );
}
