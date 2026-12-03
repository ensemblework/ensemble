"use client";

/**
 * Where an agent role runs, in words and as a mark: the agent and model it is set to, the same as the
 * lead's, or the lead's own role (on its own agent, or the thread's). The Roles tab, the Team picker and Assign's Team row all say it the same way.
 */
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { AgentIcon } from "@/components/agent-icon";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { api, type SubscriptionComputer } from "@/lib/api";
import type { RoleRecord } from "@/lib/roles";
import { agentOptions, choiceLabel, type PickerAgent } from "./agent-picker";

/** "and"-joined names: "Akash's desktop", "A and B", "A, B and C". */
function names(list: string[]): string {
  return list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

/**
 * The coding agents on any of the person's paired computers, each with the models found on any of them. An
 * agent that is not ready on every computer says where it is.
 */
export function unionAgents(computers: readonly SubscriptionComputer[]): PickerAgent[] {
  if (!computers.length) return agentOptions({ plans: true, keys: false });
  const per = computers.map((computer) => ({ computer, agents: agentOptions({ computer, plans: true, keys: false }) }));
  const byId = new Map<string, PickerAgent>();
  for (const { agents } of per) {
    for (const agent of agents) {
      const seen = byId.get(agent.id);
      if (!seen) {
        byId.set(agent.id, { ...agent, models: [...agent.models] });
        continue;
      }
      const ids = new Set(seen.models.map((model) => model.id));
      byId.set(agent.id, { ...seen, ready: seen.ready || agent.ready, typed: seen.typed || agent.typed, models: [...seen.models, ...agent.models.filter((model) => !ids.has(model.id))] });
    }
  }
  return [...byId.values()].map((agent) => {
    const where = per.filter((row) => row.agents.some((item) => item.id === agent.id && item.ready)).map((row) => row.computer.name);
    if (!agent.ready || where.length === computers.length) return agent;
    return { ...agent, note: `only on ${names(where)}`, limits: undefined };
  });
}

/** The agents a role can be set to run on: every paired computer's, together. */
export function useRoleAgents(): PickerAgent[] {
  const subscriptions = useQuery({ queryKey: ["subscriptions"], queryFn: api.subscriptions, staleTime: 30_000 });
  const computers = subscriptions.data?.computers;
  return useMemo(() => unionAgents(computers ?? []), [computers]);
}

/**
 * "Codex · GPT-6.1 Terra", "Same as the lead", or, for the lead's own role, "Leads on Codex · GPT-6.1 Terra" when it
 * names an agent, else `lead`.
 */
export function roleRunsOn(role: Pick<RoleRecord, "agent" | "model" | "leads">, agents: PickerAgent[], lead = "Leads the team"): string {
  if (role.leads) return role.agent ? `Leads on ${choiceLabel(agents, { provider: role.agent, model: role.model ?? "" })}` : lead;
  if (!role.agent) return "Same as the lead";
  return choiceLabel(agents, { provider: role.agent, model: role.model ?? "" });
}

/** The vendor's mark for a role set to an agent (the lead's own role too), else Ensemble's agent mark. */
export function RoleMark({ role, size }: { role: Pick<RoleRecord, "agent">; size: number }) {
  if (role.agent) return <ProviderLogo id={role.agent} size={size} />;
  return <AgentIcon size={size} className="shrink-0" aria-hidden />;
}
