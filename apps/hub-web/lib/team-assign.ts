/**
 * Assigning a task to a team (docs/06 §3, docs/16 §9): whether Assign's Team row applies to the run as chosen, and
 * the one line it shows when it does not. The server refuses the same cases with the same words
 * (`teamPlaceProblem` in apps/hub-api/src/roles/team-assign.ts), so a team is never dropped in silence.
 */
import { CLOUD_OFFERS, ENGINE_LABELS, isCloudAgent, isCodeEngine, type CodeEngine } from "@ensemble/shared-types";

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
 * The folder a team works in: the folder chosen under Where it works (by its path, as Choose… gives it), else the
 * task's project folder on that computer (Agents). A shared folder picked by its name alone has no path here.
 */
export function teamFolderFor(input: {
  place: "fresh" | "continue" | "folder";
  /** The folder's path, when known. */
  folder: string;
  projectId: string | null | undefined;
  deviceId: string | null;
  projects: ReadonlyArray<{ id: string; folder: string | null; deviceId: string | null }>;
}): string | null {
  if (input.place === "folder") return folderPath(input.folder);
  if (input.place !== "fresh" || !input.projectId) return null;
  const project = input.projects.find((row) => row.id === input.projectId && (row.deviceId ?? null) === input.deviceId);
  return folderPath(project?.folder);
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
  folder: string | null;
}): TeamBlock | null {
  if (!input.engine || !isCodeEngine(input.engine)) return { line: "Ensemble's agent works alone.", tip: "Pick a coding agent under Agent to lead a team." };
  const engine = input.engine as CodeEngine;
  if (input.cloud && isCloudAgent(engine)) return { line: `Teams work on your computer, not in ${CLOUD_OFFERS[engine].name}.`, tip: "Choose a computer under Runs on to work as a team." };
  if (input.app) return { line: `Teams work through Ensemble, not in ${input.app}.`, tip: "Let Ensemble run the agent to work as a team." };
  if (!input.computer && !input.local) return { line: "Teams work on one of your computers.", tip: `${ENGINE_LABELS[engine]} runs on your own computer with your own sign-in. Choose one under Runs on.` };
  if (input.computer && !computerRunsTeams(input.computer.capabilities)) return { line: `Ensemble on ${input.computer.name} is too old for teams.`, tip: "Update it there with `ensemble update`, or the desktop app's update." };
  if (input.place === "continue") return { line: "A team starts a thread of its own.", tip: "It does not continue an earlier task. Choose Its own checkout or a folder under Where it works." };
  if (input.pullRequest) return { line: "Ensemble opens no pull request for a team.", tip: "Its roles open their own. Choose another Git option to work as a team." };
  if (!input.folder) return { line: "Teams work in a folder.", tip: "Choose one with Choose… under Where it works, or give the task's project a folder on that computer in Agents." };
  return null;
}
