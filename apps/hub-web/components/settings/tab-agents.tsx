"use client";

import type { Settings } from "@ensemble/shared-types";
import { useSpaceAccess } from "@/lib/access";
import { RunProfilesSection } from "./run-profiles";
import { CloudRunsSection } from "./cloud-runs";
import { AgentSessionsSection, AutonomySection, SandboxSection, TaskLimitsSection } from "./sections";

type Plain = Record<string, unknown>;

/** Settings › Agents: how delegated tasks run, from autonomy to agent sessions. */
export function AgentsTab({ settings, patch }: { settings: Settings; patch: (value: Plain) => void }) {
  const props = { settings, patch };
  // The agents' own clouds belong to the space's owner.
  const guest = useSpaceAccess().guest;
  return (
    <>
      <div id="autonomy" className="scroll-mt-6"><AutonomySection {...props} /></div>
      <div id="run-profiles" className="scroll-mt-6 empty:hidden"><RunProfilesSection {...props} /></div>
      {guest ? null : <div id="cloud-runs" className="scroll-mt-6 empty:hidden"><CloudRunsSection /></div>}
      <div id="orchestration" className="scroll-mt-6 space-y-5">
        <TaskLimitsSection {...props} />
        <SandboxSection {...props} />
        <AgentSessionsSection {...props} />
      </div>
    </>
  );
}
