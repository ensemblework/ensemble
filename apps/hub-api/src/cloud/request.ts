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
  cloudQuotaBlock,
  computerStartsCloudRuns,
  computerStartsCloudTurns,
  githubRepoOf,
  hasModule,
  isCloudAgent,
  isCodeEngine,
  noCloudReason,
  parseCloudAgents,
  type CloudAgent,
} from "@ensemble/shared-types";
import { withoutFrontMatter } from "@ensemble/skill-library";
import { GuardError } from "../workspace/guard.js";

/** Who holds a cloud run made on the person's own computer for its own Hub (cloud/computer/local.ts). */
export const LOCAL_CLOUD_OWNER = "cloud";

/**
 * What the assignment asked for, kept on the job's context as `cloudRun`. `thread`: an Agents-tab thread so far, for
 * a cloud turn (the cloud starts a session of its own), written here and never taken from the request.
 */
export const CloudRequest = CloudPlace.extend({ agent: z.enum(CLOUD_AGENTS), thread: z.string().max(8_000).optional() });
export type CloudRequest = z.infer<typeof CloudRequest>;

export function cloudRequestOf(context: unknown): CloudRequest | null {
  const raw = context && typeof context === "object" ? (context as { cloudRun?: unknown }).cloudRun : undefined;
  const parsed = CloudRequest.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** A skill linked to the work, with its text: a cloud run has no files of the person's computer to be pointed to. */
export const CloudSkill = z.object({ name: z.string().max(200), text: z.string().max(4000), library: z.boolean().optional() });

/**
 * The claim's `cloud` (remote/contract.ts): the request, a GitHub repository the task names when the assignment named none,
 * and the texts of the skills linked to the work (`cloudSkills`). An older computer leaves `skills` out.
 */
export const CloudSpec = CloudRequest.extend({ repo: z.string().max(200).nullish(), skills: z.array(CloudSkill).max(2).optional() });
export type CloudSpec = z.infer<typeof CloudSpec>;
export type CloudSkill = z.infer<typeof CloudSkill>;

type CloudAssign = {
  engine: string;
  deviceId?: string;
  chat?: boolean;
  surface?: string;
  session?: string;
  continueFromJobId?: string;
  pullRequest?: unknown;
  folder?: string;
  folderLabel?: string;
  place?: { kind: string } | undefined;
};

/** A message in a thread of the Agents tab (the Code tab's agent): in a cloud it starts a new run there, with the thread so far. */
export function agentsTabTurn(body: Pick<CloudAssign, "chat" | "surface">): boolean {
  return body.chat === true && body.surface === "code";
}

/**
 * Why this assignment cannot run in the agent's cloud, before any computer is looked at; null when it can. On a
 * runtime on the person's own computer (`local`, the CLI or desktop app) a run with no computer named starts here.
 */
export function cloudRefusal(body: CloudAssign, local = process.env.ENSEMBLE_DESKTOP === "1"): string | null {
  if (!isCodeEngine(body.engine)) return "A cloud run is a coding agent's: pick Codex, GitHub Copilot, Cursor or Claude Code.";
  if (!isCloudAgent(body.engine)) return noCloudReason(body.engine) ?? "This agent has no cloud runs.";
  const offer = CLOUD_OFFERS[body.engine];
  if (!body.deviceId && !local) return `${offer.name} starts from one of your computers, where ${ENGINE_LABELS[body.engine]} is signed in. Choose it under Runs on.`;
  const thread = agentsTabTurn(body);
  if (body.chat && !thread) return `A chat message stays on your computer. Assign a task to run it in ${offer.name}.`;
  if (body.session || (body.continueFromJobId && !thread)) return `${offer.name} starts its own session: it cannot continue one on your computer. Leave Continue an earlier task off.`;
  if (body.pullRequest) return `${offer.name} delivers its own way (${offer.lands.toLowerCase()}), so Ensemble does not open a pull request for it. Turn the pull request off.`;
  const folder = Boolean(body.folder?.trim() || body.folderLabel?.trim() || body.place?.kind === "folder");
  if (offer.where === "folder" && !folder) return `${offer.name} starts from a folder on your computer whose branch is on GitHub. Choose the folder under Where it works.`;
  return null;
}

/**
 * The computer that starts the run: it must take cloud runs (an Agents-tab message's too, for `turn`), its check of the
 * agent must not say it cannot, and no cloud allowance it reported may be used up (`cloudQuotaBlock`).
 */
export async function cloudComputer(prisma: PrismaClient, ownerId: string, deviceId: string, agent: CloudAgent, turn = false): Promise<{ name: string }> {
  const device = await prisma.device.findFirst({ where: { id: deviceId, userId: ownerId, revokedAt: null }, select: { name: true, capabilities: true } });
  if (!device) throw new GuardError("That computer is not paired.");
  const offer = CLOUD_OFFERS[agent];
  if (!(turn ? computerStartsCloudTurns(device.capabilities) : computerStartsCloudRuns(device.capabilities))) {
    throw new GuardError(`Ensemble on ${device.name} is too old to start ${offer.name}${turn ? " from the Agents tab" : ""}. Update it there (\`ensemble update\`), then ${turn ? "send" : "assign"} again.`);
  }
  const state = parseCloudAgents(device.capabilities).find((row) => row.id === agent);
  if (state && !state.ready) throw new GuardError(`${device.name} cannot start ${offer.name} yet: ${(state.problem ?? offer.needs).replace(/\.$/, "")}.`);
  // A cloud allowance the computer reported as used up (Actions minutes, a spend limit); one not reported never blocks.
  const quota = cloudQuotaBlock(agent, state);
  if (quota) throw new GuardError(quota);
  return { name: device.name };
}

/** The request kept on the job, without the choices this agent does not take. */
export function cloudRequestFor(agent: CloudAgent, place: CloudPlace | undefined, thread = ""): CloudRequest {
  const environment = agent === "codex" ? place?.environment?.trim() : undefined;
  const base = place?.base?.trim();
  return {
    agent,
    ...(environment ? { environment } : {}),
    ...(base ? { base } : {}),
    ...(agent === "cursor-agent" ? { pullRequest: place?.pullRequest !== false } : {}),
    ...(thread ? { thread } : {}),
  };
}

/** Skills a cloud run gets in its prompt, at most, each cut to `CLOUD_SKILL_CHARS`. */
export const CLOUD_SKILLS = 2;
export const CLOUD_SKILL_CHARS = 3000;

/**
 * The skills linked to a cloud run's work, with their text (docs/04 §2.3): linked on its task, then @mentioned in its
 * message, while the space has Skills on; at most `CLOUD_SKILLS`, each cut to `CLOUD_SKILL_CHARS`. Nothing else: the
 * vendor's cloud has neither Ensemble's skills nor its tools to find more.
 */
export async function cloudSkills(prisma: PrismaClient, job: { userId: string; taskId: string; instructions: string }): Promise<CloudSkill[]> {
  const space = await prisma.user.findUnique({ where: { id: job.userId }, select: { moduleSet: true } });
  if (!hasModule(space?.moduleSet, "skills")) return [];
  // Read here, not at import: the checks above stay free of the API's database code.
  const [{ mentionsIn }, { ownerSkills }] = await Promise.all([import("../workspace/mentioned.js"), import("../workspace/turn-packet.js")]);
  const task = await prisma.task.findFirst({ where: { id: job.taskId, userId: job.userId }, select: { skillIds: true } });
  const ids = [...new Set([...(task?.skillIds ?? []), ...mentionsIn(job.instructions).filter((row) => row.kind === "skill").map((row) => row.id)])].slice(0, 12);
  const skills = await ownerSkills(prisma, job.userId, ids, { refs: false, take: CLOUD_SKILLS });
  return skills.map((skill) => {
    const text = withoutFrontMatter(skill.body ?? "").trim();
    // Within CloudSkill's caps: a claim whose `cloud` a computer cannot read would run on the computer instead.
    const name = skill.name.length > 200 ? `${skill.name.slice(0, 199).trimEnd()}…` : skill.name;
    return { name, text: text.length > CLOUD_SKILL_CHARS ? `${text.slice(0, CLOUD_SKILL_CHARS - 1).trimEnd()}…` : text, ...(skill.kind === "library" ? { library: true } : {}) };
  }).filter((skill) => skill.text);
}

/**
 * The claim's `cloud`, with the GitHub repository of the task's linked repository when the job names no repository or
 * folder, and (`skills`) the texts of the skills linked to the work: only for a computer that reads them
 * (`capabilities.skillRefs`), as an older one's `CloudSpec` refuses a field it does not know and would run the task
 * here instead.
 */
export async function cloudClaim(
  prisma: PrismaClient,
  job: { userId: string; taskId: string; instructions: string; context: unknown; repoUrl: string | null; folderLabel: string | null; task: { repoId?: string | null } },
  options: { skills: boolean },
): Promise<CloudSpec | null> {
  const request = cloudRequestOf(job.context);
  if (!request) return null;
  const skills = options.skills ? await cloudSkills(prisma, job).catch(() => []) : [];
  const withSkills: CloudSpec = skills.length ? { ...request, skills } : request;
  if (job.repoUrl || job.folderLabel || !job.task.repoId) return withSkills;
  const repo = await prisma.repo.findFirst({ where: { id: job.task.repoId, userId: job.userId }, select: { fullName: true, url: true } }).catch(() => null);
  const named = githubRepoOf(repo?.url) ?? githubRepoOf(repo?.fullName);
  return named ? { ...withSkills, repo: named } : withSkills;
}

/** At most this much of a thread goes with a cloud turn: the cloud agent starts a session of its own. */
const THREAD_LIMIT = 6_000;

/**
 * A thread's turns so far, oldest first, as a cloud turn of the Agents tab takes them: the cloud starts a session
 * of its own, so it gets the conversation in words (each message, and what came of it) before the new message.
 */
export function threadRecord(turns: Array<{ instructions: string; summary: string | null; status: string }>, limit = THREAD_LIMIT): string {
  const lines: string[] = [];
  let used = 0;
  for (const turn of [...turns].reverse()) {
    const said = turn.instructions.trim().slice(0, 1500);
    const came = (turn.summary?.trim() || (turn.status === "cancelled" ? "(stopped)" : "(no reply)")).slice(0, 1500);
    const entry = `You: ${said}\nAgent: ${came}`;
    if (used + entry.length > limit) break;
    lines.unshift(entry);
    used += entry.length + 2;
  }
  return lines.join("\n\n");
}

/** An Agents-tab thread's turns so far, for its next turn in the cloud (`cloudRun.thread`); empty for its first. */
export async function threadSoFar(prisma: PrismaClient, userId: string, taskId: string): Promise<string> {
  const turns = await prisma.workspaceJob.findMany({
    where: { userId, taskId, kind: "code" },
    orderBy: { createdAt: "desc" },
    take: 12,
    select: { instructions: true, summary: true, status: true },
  });
  return threadRecord(turns.reverse());
}
