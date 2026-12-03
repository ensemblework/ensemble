/**
 * Assigning a task to a team (docs/06 §3, docs/16 §9): whether Assign's Team row applies to the run as chosen, and
 * the one line it shows when it does not. The server refuses the same cases with the same words
 * (`teamPlaceProblem` in apps/hub-api/src/roles/team-assign.ts), so a team is never dropped in silence.
 */
import { CLOUD_OFFERS, ENGINE_LABELS, isCloudAgent, isCodeEngine, type CodeEngine, type RunProfile } from "@ensemble/shared-types";
import { folderPlace } from "./device-copy";
import { computerRuns } from "./engine-models";

/** Why the Team row is off for this run: one line, and how to change that for the ⓘ. */
export type TeamBlock = { line: string; tip: string };

const record = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** Whether a computer's Ensemble runs a team: a lead's run tools and its roles' threads (`capabilities.team`), in a folder of its own (`codeAgent`). */
export function computerRunsTeams(capabilities: unknown): boolean {
  const caps = record(capabilities);
  return typeof caps.team === "number" && caps.team >= 1 && typeof caps.codeAgent === "number" && caps.codeAgent >= 1;
}

/** A path a computer names a folder by: absolute or from its home folder, never with `..`. */
export function folderPath(value: string | null | undefined): string | null {
  const path = value?.trim() ?? "";
  return path && /^(?:\/|~|[A-Za-z]:[\\/])/.test(path) && !path.split(/[\\/]/).includes("..") ? path : null;
}

/**
 * The folder a team works in: only the folder chosen under Where it works, by its path (Choose…, the profile's saved
 * folder, or the project's folder shown there). Its own checkout gives none, so a team never works in the project's
 * own folder unasked; a shared folder picked by its name alone has no path here.
 */
export function teamFolderFor(input: { place: "fresh" | "continue" | "folder"; folder: string }): string | null {
  return input.place === "folder" ? folderPath(input.folder) : null;
}

/** The task's project folder on the computer the run goes to (Agents), which Where it works offers a team. */
export function projectFolderFor(input: {
  projectId: string | null | undefined;
  /** The paired computer; null: this computer. */
  deviceId: string | null;
  projects: ReadonlyArray<{ id: string; folder: string | null; deviceId: string | null }>;
}): string | null {
  if (!input.projectId) return null;
  return folderPath(input.projects.find((row) => row.id === input.projectId && (row.deviceId ?? null) === input.deviceId)?.folder);
}

/** Why a run as chosen in Assign cannot go to a team, or null when it can. */
export function assignTeamBlock(input: {
  /** The agent that would lead; null: Ensemble's own agent. */
  engine: CodeEngine | string | null;
  /** The agent's own cloud is chosen. */
  cloud: boolean;
  /** The agent's own app on this computer is chosen. */
  app: string | null;
  /** The paired computer it runs on; null: this computer or this server. */
  computer: { name: string; capabilities: unknown } | null;
  /** This computer's own Ensemble runs it (the desktop app). */
  local: boolean;
  place: "fresh" | "continue" | "folder";
  pullRequest: boolean;
  /** The team's folder, by its path (`teamFolderFor`). */
  folder: string | null;
}): TeamBlock | null {
  if (!input.engine || !isCodeEngine(input.engine)) return { line: "Ensemble's agent works alone.", tip: "Pick a coding agent under Agent to lead a team." };
  const engine = input.engine as CodeEngine;
  if (input.cloud && isCloudAgent(engine)) return { line: `Teams work on your computer, not in ${CLOUD_OFFERS[engine].name}.`, tip: "Choose a computer under Runs on to work as a team." };
  if (input.app) return { line: `Teams work through Ensemble, not in ${input.app}.`, tip: "Let Ensemble run the agent to work as a team." };
  if (!input.computer && !input.local) return { line: "Teams work on one of your computers.", tip: `${ENGINE_LABELS[engine]} runs on your own computer with your own sign-in. Choose one under Runs on.` };
  if (input.computer && !computerRuns(engine, input.computer.capabilities)) return { line: `Ensemble on ${input.computer.name} is too old to run ${ENGINE_LABELS[engine]} there.`, tip: "Update it on that computer, then assign again." };
  return teamPlaceBlock(input);
}

/** Why a team cannot work where the run goes, whichever agent leads it: an older computer, a continued task, a pull request, or a folder the person did not choose. */
function teamPlaceBlock(input: Pick<Parameters<typeof assignTeamBlock>[0], "computer" | "place" | "pullRequest" | "folder">): TeamBlock | null {
  if (input.computer && !computerRunsTeams(input.computer.capabilities)) return { line: `Ensemble on ${input.computer.name} is too old for teams.`, tip: "Update it there with `ensemble update`, or the desktop app's update." };
  const place = `Pick “${folderPlace(input.computer?.name)}” under Where it works.`;
  if (input.place === "continue") return { line: "A team starts a thread of its own.", tip: `It does not continue an earlier task. ${place}` };
  if (input.pullRequest) return { line: "Ensemble opens no pull request for a team.", tip: "Its roles open their own. Choose another Git option to work as a team." };
  if (input.place !== "folder") return { line: "Teams work in a folder you choose.", tip: place };
  if (!input.folder) return { line: "Teams work in a folder you choose.", tip: "Pick it with Choose… under Where it works, so the team has its path." };
  return null;
}

/** A profile left to the task's tier (Settings → Models): its agent is known only once there is a task. */
const autoAgent = (profile: Pick<RunProfile, "engine" | "model">) => profile.engine === "ensemble" && !profile.model.trim();

/**
 * Why a run profile's team cannot work with the profile as saved (Settings' Team field), or null when it can: the
 * reasons `assignTeamBlock` gives for the profile's agent, computer and folder.
 */
export function profileTeamBlock(
  profile: Pick<RunProfile, "engine" | "model" | "target" | "deviceId" | "place" | "pullRequest">,
  where: {
    /** The profile's paired computer, when it names one that is still paired. */
    computer: { name: string; capabilities: unknown } | null;
    /** This computer's own Ensemble runs it (the desktop app). */
    local: boolean;
  },
): TeamBlock | null {
  const local = !profile.deviceId && where.local;
  const place = {
    computer: where.computer,
    place: profile.place?.kind === "folder" ? ("folder" as const) : ("fresh" as const),
    pullRequest: Boolean(profile.pullRequest),
    folder: profile.place?.kind === "folder" ? folderPath(profile.place.path) : null,
  };
  if (autoAgent(profile)) {
    return !where.computer && !local ? { line: "Teams work on one of your computers.", tip: "Choose one under Runs on." } : teamPlaceBlock(place);
  }
  return assignTeamBlock({ ...place, engine: profile.engine, cloud: profile.target === "cloud", app: null, local });
}

/**
 * Whether a run profile's team can ever lead: a coding agent on a computer (not its cloud), or the task's tier's
 * agent. Quick assign sends the profile's team only then, as Assign's Save to keeps it only then.
 */
export function profileLeadsTeam(profile: Pick<RunProfile, "engine" | "model" | "target">): boolean {
  return autoAgent(profile) || (isCodeEngine(profile.engine) && profile.target !== "cloud");
}
