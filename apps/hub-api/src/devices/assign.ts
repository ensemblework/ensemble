import type { PrismaClient } from "@prisma/client";
import { GuardError } from "../workspace/guard.js";
import { codeTurnOf } from "../workspace/trust.js";
import { trustFolder } from "./constants.js";
import { deviceCodesWithAgent, deviceEngines, deviceForksCodeThreads, deviceOpensPullRequests, deviceRunsTeams, folderLabels } from "./labels.js";
import { requireVerifiedUser } from "../lib/hosted-access.js";
import { pairingsOf } from "./earlier.js";

const GITHUB = /^(https:\/\/|git@)[\w.@:/~-]+$/;
const SLUG = /^[\w.-]+\/[\w.-]+$/;

/**
 * A repository as people and models write it, as a clone address: `github.com/o/r`, `http://…`, a browser link
 * to a branch, file or pull request (`/tree/main`, `/blob/…`, `/pull/3`), `o/r.git` or a trailing slash.
 */
/**
 * The branch a repository link points at (`/tree/<branch>`, GitLab's `/-/tree/<branch>`), or null: all of what
 * follows `/tree/`, slashes included, since a branch may have them (`node-cap/tool-reliability`). A link into a
 * folder of a branch reads as a branch of that longer name, which checking it out then reports as not found.
 */
export function repoBranch(raw: string): string | null {
  // Everything after /tree/ is the branch: a branch may have slashes in its name (node-cap/tool-reliability).
  const branch = /^(?:https?:\/\/)?(?:www\.)?(?:github\.com|gitlab\.com|bitbucket\.org)\/[\w.-]+\/[\w.-]+?(?:\.git)?\/(?:-\/)?(?:tree|src)\/([^?#\s]+?)\/?(?:[?#].*)?$/i.exec(raw.trim())?.[1];
  return branch ? decodeURIComponent(branch) : null;
}

export function repoAddress(raw: string): string {
  let value = raw.trim().replace(/^<|>$/g, "").replace(/[\s/]+$/, "");
  if (/^(?:www\.)?(github|gitlab|bitbucket)\.(com|org)\//i.test(value)) value = `https://${value.replace(/^www\./i, "")}`;
  value = value.replace(/^http:\/\//i, "https://");
  const web = /^(https:\/\/(?:www\.)?(?:github\.com|gitlab\.com|bitbucket\.org)\/[\w.-]+\/[\w.-]+?)(\.git)?(\/(?:tree|blob|pull|pulls|issues|commit|commits|releases|actions|wiki|-)(?:\/.*)?)?([?#].*)?$/i.exec(value);
  // A clone address as it is stays as written (`.git` and all); a link to a page in it becomes the repository's.
  if (web) return web[3] || web[4] || /:\/\/www\./i.test(value) ? web[1]!.replace("://www.", "://") : value;
  if (/^[\w.-]+\/[\w.-]+\.git$/.test(value)) return value.slice(0, -4);
  return value;
}

/**
 * `userId` owns the computer. `space` is where the job lives: the same, or a space shared with
 * them (then `runner` is their account and only their own earlier runs can be continued).
 */
export async function deviceAssignment(
  prisma: PrismaClient,
  userId: string,
  input: {
    deviceId: string;
    kind: "research" | "code";
    folder?: string;
    folderLabel?: string;
    repoUrl?: string;
    continueFromJobId?: string;
    /** A coding agent (CODE_ENGINES) or "ensemble". */
    engine?: string;
    /** The run ends in a pull request Ensemble opens: the computer's runtime must support it. */
    pullRequest?: boolean;
    /**
     * A turn of the Code tab's agent in a folder, by its path there: the computer's runtime must take one
     * (`capabilities.codeAgent`) and checks it against its own Code folders. A turn with no folder needs neither.
     */
    codeFolder?: string;
    /** A Code tab turn that forks the run it continues: the computer's runtime must start a new session for it. */
    fork?: boolean;
    /** A turn of a thread's team (a lead's, or a role's child thread's): the computer's runtime must run teams. */
    team?: boolean;
  },
  where: { space: string; runner: string | null } = { space: userId, runner: null },
): Promise<{
  deviceId: string;
  name: string;
  folderLabel: string | null;
  repoUrl: string | null;
  continueFrom: string | null;
  resourceKeys: string[];
}> {
  await requireVerifiedUser(userId);
  const device = await prisma.device.findFirst({ where: { id: input.deviceId, userId, revokedAt: null } });
  if (!device) throw new GuardError(where.runner ? "Pick one of your own paired computers." : "That computer is not paired.");
  if (input.engine && input.engine !== "ensemble" && !deviceEngines(device.capabilities).includes(input.engine)) {
    throw new GuardError(`Ensemble on ${device.name} is too old to run ${input.engine === "copilot-cli" ? "GitHub Copilot" : input.engine} there. Update it on that computer (\`ensemble update\`, or the desktop app's update), then assign again.`);
  }
  if (input.codeFolder && !deviceCodesWithAgent(device.capabilities)) {
    const version = /(\d+\.\d+\.\d+)/.exec(device.appVersion ?? "")?.[1];
    throw new GuardError(`Ensemble${version ? ` ${version}` : ""} on ${device.name} cannot run the agent in a folder of its own yet; a newer Ensemble release adds it. Choose No folder to start now: the agent works in a new folder in its Ensemble workspace.`);
  }
  if (input.fork && !deviceForksCodeThreads(device.capabilities)) {
    throw new GuardError(`Ensemble on ${device.name} is too old to fork a thread. Update it on that computer (\`ensemble update\`, or the desktop app's update), then fork again.`);
  }
  if (input.team && !deviceRunsTeams(device.capabilities)) {
    const version = /(\d+\.\d+\.\d+)/.exec(device.appVersion ?? "")?.[1];
    throw new GuardError(`Ensemble${version ? ` ${version}` : ""} on ${device.name} is too old to work as a team. Update it on that computer (\`ensemble update\`, or the desktop app's update), or turn the team off for this thread.`);
  }
  if (input.pullRequest && !deviceOpensPullRequests(device.capabilities)) {
    throw new GuardError(`Ensemble on ${device.name} is too old to open pull requests into any branch. Update it on that computer (\`ensemble update\`, or the desktop app's update), then assign again.`);
  }

  const requested = (input.folderLabel ?? input.folder ?? "").trim();
  let folderLabel: string | null = null;
  if (requested) {
    const labels = folderLabels(device.capabilities);
    if (!labels.includes(requested)) throw new GuardError(trustFolder(device.name));
    folderLabel = requested;
  }

  let repoUrl: string | null = null;
  const rawRepo = repoAddress(input.repoUrl ?? "");
  if (rawRepo) {
    if (rawRepo.startsWith("/") || rawRepo.startsWith("~")) throw new GuardError(trustFolder(device.name));
    if (SLUG.test(rawRepo)) repoUrl = `https://github.com/${rawRepo}.git`;
    else if (GITHUB.test(rawRepo)) repoUrl = rawRepo;
    else throw new GuardError(`“${rawRepo.slice(0, 80)}” is not a repository address. Give https://github.com/owner/repo, owner/repo, or a folder of the computer as folder.`);
  }

  let continueFrom: string | null = null;
  const resourceKeys: string[] = [];
  if (input.kind === "code" && input.continueFromJobId) {
    const previous = await prisma.workspaceJob.findFirst({
      where: { id: input.continueFromJobId, userId: where.space, runnerAccountId: where.runner },
      select: { id: true, kind: true, continueFromJobId: true, folderLabel: true, deviceId: true, device: { select: { name: true } } },
    });
    if (!previous || previous.kind !== "code") throw new GuardError("Pick an earlier code task to continue from.");
    // Its folder and the record that maps it are on the computer it ran on.
    if (!previous.deviceId || !(await pairingsOf(prisma, device)).includes(previous.deviceId)) {
      const there = previous.device ? `on ${previous.device.name}` : "on Ensemble's server";
      throw new GuardError(`That earlier task ran ${there}, so its folder is there, not on ${device.name}. Continue it on the computer it ran on.`);
    }
    continueFrom = previous.id;
    let rootId = previous.id;
    let parent = previous.continueFromJobId;
    for (let hops = 0; parent && hops < 50; hops += 1) {
      rootId = parent;
      parent = (await prisma.workspaceJob.findUnique({ where: { id: parent }, select: { continueFromJobId: true } }))?.continueFromJobId ?? null;
    }
    resourceKeys.push(previous.folderLabel ? `label:${previous.folderLabel}` : `chain:${rootId}`);
    // A Code tab thread's later turns hold the folder its first turn opened there too, as that computer's own queue does.
    const first = await prisma.workspaceJob.findUnique({ where: { id: rootId }, select: { context: true } });
    const folder = codeTurnOf(first?.context)?.codeFolder;
    if (folder) resourceKeys.push(`dir:${folder}`);
  } else if (input.codeFolder) {
    resourceKeys.push(`dir:${input.codeFolder}`);
  } else if (folderLabel) {
    resourceKeys.push(`label:${folderLabel}`);
  } else if (repoUrl) {
    resourceKeys.push(`repo:${repoUrl}`);
  }
  // A code task with neither works in a new empty folder in that computer's Ensemble workspace, as it does here.

  return { deviceId: device.id, name: device.name, folderLabel, repoUrl, continueFrom, resourceKeys };
}
