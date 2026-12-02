/**
 * Team worktrees on the computer that runs a team's roles (docs/16 §9, docs/41 §6). A role's child thread in its
 * own worktree works in `<workspace>/worktrees/team-<lead>-<child>` on the branch `team/<role>-<child>`. Its worktree
 * goes once its work is safe elsewhere: when its branch is merged into the lead's folder and nothing runs in it
 * (checked as each of the lead's turns ends here), or when its thread is deleted for good (its sessions' clean-up).
 * Only a clean worktree goes (`removeWorktrees`), and its branch always stays; one that cannot go is kept, with the
 * reason, which the lead's turn reports for the Team panel (`team_worktrees` event, `CodeTurnResult.worktrees`).
 */
import { lstat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { PrismaClient } from "@prisma/client";
import { workspaceRoot } from "../workspace/guard.js";
import { runTrustedGit } from "../workspace/git-gate.js";
import { commonDir, currentBranch, removeWorktrees } from "../workspace/worktrees.js";

export const TEAM_WORKTREES_EVENT = "team_worktrees";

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
    const busy = await prisma.workspaceJob.count({ where: { userId, status: { in: [...LIVE] }, OR: [{ externalRoot: path }, { repoPath: path }, { resourceKeys: { has: `dir:${path}` } }] } });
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
