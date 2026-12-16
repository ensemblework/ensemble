/**
 * Cloud runs on the web (docs/43): which computers can start one, what a cloud run's card says, and what
 * keeps Assign from sending one. A cloud run is started by one of the person's computers and runs on in the
 * agent's own cloud; its card says how long ago that computer last read it from there.
 */
import { CLOUD_AGENTS, CLOUD_OFFERS, cloudQuotaBlock, cloudStatusLabel, computerStartsCloudRuns, parseCloudAgents, type CloudAgent, type CloudAgentState, type CloudPlace } from "@ensemble/shared-types";
import type { AgentJob } from "./api";
import { relative } from "./format";

export type CloudStarter = { id: string; name: string; online: boolean; state: CloudAgentState | null };

/** On the desktop app's own Hub, the computer it runs on: the starter Assign sends with no `deviceId`. */
export const LOCAL_STARTER = "server";

/**
 * The computers that start `agent`'s cloud runs: on the desktop app's own Hub this computer (`local`, its clouds as
 * the API reports them), and the paired computers whose Ensemble starts cloud runs at all; the ones that can start
 * this one now first, then online ones. A computer that never checked this cloud is kept, marked unknown (null), as
 * the web lets it try.
 */
export function cloudStarters(
  agent: CloudAgent,
  devices: ReadonlyArray<{ id: string; name: string; online: boolean; capabilities: unknown }>,
  local?: { cloudAgents: unknown } | null,
): CloudStarter[] {
  const here: CloudStarter[] = local ? [{ id: LOCAL_STARTER, name: "This computer", online: true, state: parseCloudAgents({ cloudRuns: 1, cloudAgents: local.cloudAgents }).find((row) => row.id === agent) ?? null }] : [];
  return [
    ...here,
    ...devices
      .filter((device) => computerStartsCloudRuns(device.capabilities))
      .map((device) => ({ id: device.id, name: device.name, online: device.online, state: parseCloudAgents(device.capabilities).find((row) => row.id === agent) ?? null })),
  ].sort((a, b) => Number(b.state?.ready !== false) - Number(a.state?.ready !== false) || Number(b.online) - Number(a.online));
}

/**
 * Where in Ensemble an agent's cloud gets the sign-in it needs: Copilot's, a GitHub connection (or gh on the
 * computer); Cursor's, a Cursor API key. Null for the clouds that use the agent's own sign-in on the computer.
 */
export function cloudFix(agent: CloudAgent): { label: string; href: string } | null {
  if (agent === "copilot-cli") return { label: "Connect GitHub", href: "/settings?tab=connections&connector=github" };
  if (agent === "cursor-agent") return { label: "Add a Cursor key", href: "/settings?tab=assistant&dialog=keys" };
  return null;
}

/** The first Ensemble release whose computers start cloud runs. */
export const CLOUD_RUNS_SINCE = "0.9.10";

/**
 * The cloud Assign switches to when the chosen agent has none: one a computer can start now, else one signed
 * in on a computer, else Codex.
 */
export function suggestedCloudAgent(
  devices: ReadonlyArray<{ id: string; name: string; online: boolean; capabilities: unknown }>,
  computers: ReadonlyArray<{ agents: ReadonlyArray<{ id: string; signedIn: boolean | null }> }>,
): CloudAgent {
  return (
    CLOUD_AGENTS.find((agent) => cloudStarters(agent, devices).some((row) => row.state?.ready)) ??
    CLOUD_AGENTS.find((agent) => computers.some((computer) => computer.agents.some((row) => row.id === agent && row.signedIn))) ??
    "codex"
  );
}

/**
 * Why no computer can start a cloud run yet, and what to do: pair one, or update Ensemble on the ones paired.
 * `computers` names them with the version they run, when there are one or two.
 */
export function cloudSetupNeed(devices: ReadonlyArray<{ name: string; appVersion: string | null }>): { kind: "pair" } | { kind: "update"; computers: string } {
  if (!devices.length) return { kind: "pair" };
  const named = devices.map((device) => (device.appVersion ? `${device.name} (${device.appVersion})` : device.name));
  return { kind: "update", computers: named.length === 1 ? named[0]! : named.length === 2 ? `${named[0]} and ${named[1]}` : "your computers" };
}

/** What keeps a cloud run from being assigned, in words, and the field to fix; null when it can go. */
export function cloudBlocker(input: { agent: CloudAgent; starter: CloudStarter | null; folderLabel: string; repo: string; place: CloudPlace }): { text: string; field: "run-on" | "place" } | null {
  const offer = CLOUD_OFFERS[input.agent];
  if (!input.starter) return { text: `Choose the computer that starts ${offer.name}. Update Ensemble there if none is listed.`, field: "run-on" };
  if (input.starter.state && !input.starter.state.ready) return { text: `${input.starter.name} cannot start ${offer.name} yet: ${(input.starter.state.problem ?? offer.needs).replace(/\.$/, "")}.`, field: "run-on" };
  // A cloud allowance the computer reported as used up; one it did not report never blocks.
  const quota = cloudQuotaBlock(input.agent, input.starter.state);
  if (quota) return { text: quota, field: "run-on" };
  if (offer.where === "folder" && !input.folderLabel) return { text: `${offer.name} starts from a folder on ${input.starter.name} whose branch is on GitHub. Choose it.`, field: "place" };
  if (input.repo.trim() && !/^([\w.-]+\/[\w.-]+|https:\/\/github\.com\/[\w.-]+\/[\w.-]+(\.git)?\/?)$/.test(input.repo.trim())) return { text: "Give the repository as owner/repo or its GitHub link.", field: "place" };
  return null;
}

/** A cloud run's card label and tone, or null for a run on a computer. */
export function cloudJobTone(job: Pick<AgentJob, "status" | "cloudAgent" | "cloud" | "deviceName" | "deviceOnline">): { label: string; tone: "green" | "red" | "yellow" | "gray" | "blue" | "orange" } | null {
  const agent = job.cloud?.agent ?? job.cloudAgent;
  if (!agent) return null;
  const name = CLOUD_OFFERS[agent].name;
  const computer = job.deviceName || "your computer";
  if (!job.cloud) {
    if (job.status === "queued") return job.deviceOnline === false ? { label: `Waiting for ${computer} to start it in ${name}`, tone: "gray" } : { label: `Queued for ${name}`, tone: "gray" };
    if (job.status === "claimed") return { label: `Starting in ${name}`, tone: "blue" };
    return null;
  }
  if (job.status === "interrupted") return { label: `Lost track in ${name}`, tone: "orange" };
  if (job.status === "cancelled") return { label: `Stopped in ${name}`, tone: "gray" };
  const tone = { starting: "blue", running: "blue", waiting: "orange", finished: "green", failed: "red", stopped: "gray", handed_off: "green" } as const;
  return { label: cloudStatusLabel(job.cloud), tone: tone[job.cloud.status] };
}

/**
 * Where a cloud run's state comes from, in one line: synced through its computer, or that computer is offline
 * and the run goes on without it. Null for a run on a computer, or one not started yet.
 */
export function cloudSyncLine(job: Pick<AgentJob, "status" | "cloud" | "deviceName" | "deviceOnline">): string | null {
  if (!job.cloud) return null;
  const computer = job.deviceName || "your computer";
  const live = ["claimed", "running", "waiting_approval", "stopping"].includes(job.status);
  if (!live) return job.cloud.status === "handed_off" ? `Started from ${computer}. Ensemble cannot follow it there.` : null;
  if (job.deviceOnline === false) return `${computer} is offline. It keeps running in ${CLOUD_OFFERS[job.cloud.agent].name}; last synced ${relative(job.cloud.syncedAt)}, and again when ${computer} is back.`;
  return `Synced ${relative(job.cloud.syncedAt)} through ${computer}`;
}

/** The choices a cloud run sends: trimmed, without empty ones or those this agent does not take. */
export function cleanCloudPlace(agent: CloudAgent, place: CloudPlace): CloudPlace {
  const environment = agent === "codex" ? place.environment?.trim() : "";
  const base = place.base?.trim();
  return {
    ...(environment ? { environment } : {}),
    ...(base ? { base } : {}),
    ...(agent === "cursor-agent" ? { pullRequest: place.pullRequest !== false } : {}),
  };
}
