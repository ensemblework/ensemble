/**
 * Team worktrees on the computer that runs a team's roles (docs/16 §9, docs/41 §6). A role's child thread in its
 * own worktree works in `<workspace>/worktrees/team-<lead>-<child>` on the branch `team/<role>-<child>`. Its worktree
 * goes once its work is safe elsewhere: when its branch is merged into the lead's folder and nothing runs in it or waits
 * to, or when its thread is deleted for good (its sessions' clean-up). Merged worktrees are looked at as a lead's turn
 * ends here (`leadTurnWorktrees`; not after one that handed out a step the person has not stopped since, as a follow-up
 * for one of them may be on its way), as a turn of a thread that led a team ends with its team off (`teamOffWorktrees`),
 * and when a team's round ends with no wake: stopped, closed or at the wake cap (team-run.ts `wakeLead`). A later turn of
 * that role makes it again from its branch (`ensureRoleWorktree`).
 * Only a clean worktree goes (`removeWorktrees`), and its branch always stays; one that cannot go is kept, with the
 * reason, which the lead's turn reports for the Team panel (`team_worktrees` event, `CodeTurnResult.worktrees`).
 */
import { lstat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { PrismaClient } from "@prisma/client";
import { workspaceRoot } from "../workspace/guard.js";
import { runTrustedGit } from "../workspace/git-gate.js";
import { commonDir, currentBranch, prepareWorktree, removeWorktrees, worktreePath } from "../workspace/worktrees.js";
import type { ChildRole } from "./orchestration.js";

export const TEAM_WORKTREES_EVENT = "team_worktrees";
/** The lead's turn handed out a step (`ensemble_delegate`, `ensemble_message_role`): an event on its run, so its end leaves the team's worktrees alone. */
export const TEAM_STEP_EVENT = "team_step";
/** The person stopped a lead's team (Stop team, the lead stopped, its thread deleted): an event on the lead's latest turn (team-run.ts `recordTeamStop`). */
export const TEAM_STOP_EVENT = "team_stop";

/**
 * A later turn of a role in its own worktree: the worktree, made again from its branch in the lead's folder (`source`:
 * the role's own on this computer, one a claim names only once checked, remote/accept.ts) when the clean-up removed it
 * after its branch was merged. Its repository's git folder, which the
 * turn may write its commits to; null when the role has no worktree. Throws with the reason when it cannot be made.
 */
export async function ensureRoleWorktree(userId: string, role: Pick<ChildRole, "worktree"> | null, source: string | undefined): Promise<string | null> {
  if (!role?.worktree) return null;
  const workspace = await workspaceRoot();
  const there = await commonDir(userId, worktreePath(workspace, role.worktree.name));
  if (there) return there;
  if (!source) throw new Error(`The worktree of this thread is gone, and Ensemble does not know the folder to make it again from its branch ${role.worktree.branch}.`);
  const made = await prepareWorktree({ userId, folder: source, workspace, spec: { name: role.worktree.name, branch: role.worktree.branch } });
  return made.gitDir;
}

export type TeamWorktreeState = { name: string; branch: string | null; state: "removed" | "kept"; reason: string | null };

const LIVE = ["queued", "claimed", "running", "waiting_approval", "stopping"] as const;

/** A team worktree's name, for a path in this computer's worktrees folder; null for any other folder. */
export async function teamWorktreeName(path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  const dir = join(await workspaceRoot(), "worktrees");
  return dirname(path) === dir && basename(path).startsWith("team-") ? basename(path) : null;
}

/** Whether `ref` is in the history of the folder's checked-out commit. */
async function merged(userId: string, folder: string, ref: string): Promise<boolean> {
  const answer = await runTrustedGit({ userId, cwd: folder, args: ["merge-base", "--is-ancestor", ref, "HEAD"], timeoutMs: 30_000 }).catch(() => null);
  return answer?.exitCode === 0;
}

/**
 * As a lead's turn ends here: its team's worktrees whose branch is merged into the folder go (`cleanTeamWorktrees`),
 * unless the turn handed out a step (a `team_step` event), as a follow-up for one of them may still be on its way from
 * the web; the next turn that hands out none cleans them. Not when the turn itself was stopped (`stopped`: stopping a
 * lead stops its team, and after *Stop and send* a follow-up still on its way makes its worktree again from its branch)
 * or the person stopped the team after its last step. Null when nothing was looked at.
 */
export async function leadTurnWorktrees(prisma: Pick<PrismaClient, "workspaceJob" | "workspaceEvent">, userId: string, jobId: string, options: { stopped?: boolean } = {}): Promise<TeamWorktreeState[] | null> {
  if (!options.stopped && (await stepOnItsWay(prisma, userId, jobId))) return null;
  return cleanTeamWorktrees(prisma, userId, { merged: true });
}

/** The turn handed out a step, and no stop of its team (on any turn of its thread) came after it. */
async function stepOnItsWay(prisma: Pick<PrismaClient, "workspaceJob" | "workspaceEvent">, userId: string, jobId: string): Promise<boolean> {
  const step = await prisma.workspaceEvent.findFirst({ where: { jobId, kind: TEAM_STEP_EVENT }, orderBy: { sequence: "desc" }, select: { sequence: true } });
  if (!step) return false;
  const turn = await prisma.workspaceJob.findFirst({ where: { id: jobId, userId }, select: { taskId: true } });
  if (!turn) return true;
  const turns = await prisma.workspaceJob.findMany({ where: { userId, taskId: turn.taskId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50, select: { id: true } });
  return !(await prisma.workspaceEvent.count({ where: { jobId: { in: turns.map((row) => row.id) }, kind: TEAM_STOP_EVENT, sequence: { gt: step.sequence } } }));
}

/**
 * As a turn of a thread that led a team ends with its team off: the person's message stopped the roles and hands out no
 * step, so the team's merged worktrees go now (`cleanTeamWorktrees`). Null for a thread that never led one.
 */
export async function teamOffWorktrees(prisma: Pick<PrismaClient, "workspaceJob" | "$queryRaw">, userId: string, job: { id: string; taskId: string }): Promise<TeamWorktreeState[] | null> {
  const led = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM workspace_jobs WHERE user_id = ${userId} AND task_id = ${job.taskId} AND id <> ${job.id} AND context->'teamRoles' IS NOT NULL LIMIT 1`;
  return led.length ? cleanTeamWorktrees(prisma, userId, { merged: true }) : null;
}

/**
 * Removes team worktrees whose work is safe: `paths` (a deleted thread's), or every team worktree its runs here made
 * when `merged` (as a lead's turn ends: only those whose branch is in the folder's history). Never one a run works in,
 * never a branch. Returns what became of each worktree that is still there or was removed.
 */
export async function cleanTeamWorktrees(prisma: Pick<PrismaClient, "workspaceJob">, userId: string, options: { paths?: string[]; merged: boolean }): Promise<TeamWorktreeState[]> {
  const workspace = await workspaceRoot();
  const prefix = join(workspace, "worktrees", "team-");
  const candidates = options.paths ?? (await prisma.workspaceJob.findMany({ where: { userId, externalRoot: { startsWith: prefix } }, orderBy: { createdAt: "desc" }, take: 500, select: { externalRoot: true } })).map((row) => row.externalRoot!);
  const out: TeamWorktreeState[] = [];
  for (const path of [...new Set(candidates)]) {
    const name = await teamWorktreeName(path);
    if (!name || !(await lstat(path).then((info) => info.isDirectory() && !info.isSymbolicLink(), () => false))) continue;
    // A run in it, or one of its role's turns waiting to start there (a follow-up holds no folder key of its own).
    const busy = await prisma.workspaceJob.count({ where: { userId, status: { in: [...LIVE] }, OR: [{ externalRoot: path }, { repoPath: path }, { resourceKeys: { has: `dir:${path}` } }, { context: { path: ["role", "worktree", "name"], equals: name } }] } });
    const branch = await currentBranch(userId, path).catch(() => null);
    if (busy) {
      out.push({ name, branch, state: "kept", reason: "A role still works in it." });
      continue;
    }
    const gitDir = await commonDir(userId, path);
    const folder = gitDir && basename(gitDir) === ".git" ? dirname(gitDir) : null;
    if (!folder) {
      out.push({ name, branch, state: "kept", reason: "Its repository could not be found." });
      continue;
    }
    if (options.merged) {
      // Without a branch, the worktree's own commit.
      const head = branch ?? (await runTrustedGit({ userId, cwd: path, args: ["rev-parse", "HEAD"], timeoutMs: 30_000 }).then((answer) => (answer.exitCode === 0 ? answer.output.trim().split("\n").pop() || null : null), () => null));
      if (!head || !(await merged(userId, folder, head))) {
        out.push({ name, branch, state: "kept", reason: branch ? `Its branch ${branch} is not merged into the folder yet.` : "Its work is on no branch and not in the folder yet." });
        continue;
      }
    }
    const removed = await removeWorktrees({ userId, folder, workspace, names: [name] });
    out.push(removed.includes(name) ? { name, branch, state: "removed", reason: null } : { name, branch, state: "kept", reason: "It has changes that are not committed." });
  }
  return out;
}
