/**
 * A cloud run as the web keeps it (docs/43): the assignment's request on the job's context
 * (`cloudRun`), checked when it is assigned, and the `cloud` part of the claim its computer gets.
 * The run's live state is the job's `cloud` column, which only its computer writes (cloud/routes.ts).
 */
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import {
  CLOUD_AGENTS,
  CLOUD_OFFERS,
  CloudPlace,
  ENGINE_LABELS,
  computerStartsCloudRuns,
  githubRepoOf,
  isCloudAgent,
  isCodeEngine,
  noCloudReason,
  parseCloudAgents,
  type CloudAgent,
} from "@ensemble/shared-types";
import { GuardError } from "../workspace/guard.js";

/** Who holds a cloud run made on the person's own computer for its own Hub (cloud/computer/local.ts). */
export const LOCAL_CLOUD_OWNER = "cloud";

/** What the assignment asked for, kept on the job's context as `cloudRun`. */
export const CloudRequest = CloudPlace.extend({ agent: z.enum(CLOUD_AGENTS) });
export type CloudRequest = z.infer<typeof CloudRequest>;

export function cloudRequestOf(context: unknown): CloudRequest | null {
  const raw = context && typeof context === "object" ? (context as { cloudRun?: unknown }).cloudRun : undefined;
  const parsed = CloudRequest.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** The claim's `cloud` (remote/contract.ts): the request, and a GitHub repository the task names when the assignment named none. */
export const CloudSpec = CloudRequest.extend({ repo: z.string().max(200).nullish() });
export type CloudSpec = z.infer<typeof CloudSpec>;

type CloudAssign = {
  engine: string;
  deviceId?: string;
  chat?: boolean;
  session?: string;
  continueFromJobId?: string;
  pullRequest?: unknown;
  folder?: string;
  folderLabel?: string;
  place?: { kind: string } | undefined;
};

/**
 * Why this assignment cannot run in the agent's cloud, before any computer is looked at; null when it can. On a
 * runtime on the person's own computer (`local`, the CLI or desktop app) a run with no computer named starts here.
 */
export function cloudRefusal(body: CloudAssign, local = process.env.ENSEMBLE_DESKTOP === "1"): string | null {
  if (!isCodeEngine(body.engine)) return "A cloud run is a coding agent's: pick Codex, GitHub Copilot, Cursor or Claude Code.";
  if (!isCloudAgent(body.engine)) return noCloudReason(body.engine) ?? "This agent has no cloud runs.";
  const offer = CLOUD_OFFERS[body.engine];
  if (!body.deviceId && !local) return `${offer.name} starts from one of your computers, where ${ENGINE_LABELS[body.engine]} is signed in. Choose it under Runs on.`;
  if (body.chat) return `A chat message stays on your computer. Assign a task to run it in ${offer.name}.`;
  if (body.session || body.continueFromJobId) return `${offer.name} starts its own session: it cannot continue one on your computer. Leave Continue an earlier task off.`;
  if (body.pullRequest) return `${offer.name} delivers its own way (${offer.lands.toLowerCase()}), so Ensemble does not open a pull request for it. Turn the pull request off.`;
  const folder = Boolean(body.folder?.trim() || body.folderLabel?.trim() || body.place?.kind === "folder");
  if (offer.where === "folder" && !folder) return `${offer.name} starts from a folder on your computer whose branch is on GitHub. Choose the folder under Where it works.`;
  return null;
}

/** The computer that starts the run: it must take cloud runs, and its check of the agent must not say it cannot. */
export async function cloudComputer(prisma: PrismaClient, ownerId: string, deviceId: string, agent: CloudAgent): Promise<{ name: string }> {
  const device = await prisma.device.findFirst({ where: { id: deviceId, userId: ownerId, revokedAt: null }, select: { name: true, capabilities: true } });
  if (!device) throw new GuardError("That computer is not paired.");
  const offer = CLOUD_OFFERS[agent];
  if (!computerStartsCloudRuns(device.capabilities)) {
    throw new GuardError(`Ensemble on ${device.name} is too old to start ${offer.name}. Update it there (\`ensemble update\`), then assign again.`);
  }
  const state = parseCloudAgents(device.capabilities).find((row) => row.id === agent);
  if (state && !state.ready) throw new GuardError(`${device.name} cannot start ${offer.name} yet: ${(state.problem ?? offer.needs).replace(/\.$/, "")}.`);
  return { name: device.name };
}

/** The request kept on the job, without the choices this agent does not take. */
export function cloudRequestFor(agent: CloudAgent, place: CloudPlace | undefined): CloudRequest {
  const environment = agent === "codex" ? place?.environment?.trim() : undefined;
  const base = place?.base?.trim();
  return {
    agent,
    ...(environment ? { environment } : {}),
    ...(base ? { base } : {}),
    ...(agent === "cursor-agent" ? { pullRequest: place?.pullRequest !== false } : {}),
  };
}

/** The claim's `cloud`, with the GitHub repository of the task's linked repository when the job names no repository or folder. */
export async function cloudClaim(
  prisma: PrismaClient,
  job: { userId: string; context: unknown; repoUrl: string | null; folderLabel: string | null; task: { repoId?: string | null } },
): Promise<CloudSpec | null> {
  const request = cloudRequestOf(job.context);
  if (!request) return null;
  if (job.repoUrl || job.folderLabel || !job.task.repoId) return request;
  const repo = await prisma.repo.findFirst({ where: { id: job.task.repoId, userId: job.userId }, select: { fullName: true, url: true } }).catch(() => null);
  const named = githubRepoOf(repo?.url) ?? githubRepoOf(repo?.fullName);
  return named ? { ...request, repo: named } : request;
}
