/**
 * Running the vendor's own tools for a cloud run on this computer (docs/43): `codex`, `gh`, `git`. Each
 * runs with the agent's environment (`agentEnv`), never in a shell, with a time limit; what it printed
 * comes back whatever its exit code.
 */
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import { githubRepoOf } from "@ensemble/shared-types";
import { agentEnv } from "../../subscriptions/detect.js";
import { hostExecutable } from "../../workspace/policy.js";
import { loadSettings } from "../../remote/store.js";
import { sharedFolder } from "../../remote/policy.js";

export type Ran = { code: number | null; stdout: string; stderr: string };

export class CloudStartError extends Error {
  constructor(
    message: string,
    /** `blocked`: the person has something to set up first; `failed`: it went wrong. */
    readonly outcome: "blocked" | "failed" = "blocked",
  ) {
    super(message);
    this.name = "CloudStartError";
  }
}

export function runTool(program: string, args: string[], options: { cwd?: string; input?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}): Promise<Ran> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let child;
    try {
      child = spawn(program, args, { cwd: options.cwd ?? tmpdir(), env: options.env ?? agentEnv(), stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"], windowsHide: true });
    } catch (error) {
      resolve({ code: null, stdout: "", stderr: error instanceof Error ? error.message : String(error) });
      return;
    }
    const timer = setTimeout(() => child.kill("SIGKILL"), options.timeoutMs ?? 60_000);
    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdout.length < 4_000_000) stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 40_000) stderr += chunk.toString("utf8");
    });
    if (options.input !== undefined && child.stdin) {
      child.stdin.on("error", () => undefined);
      child.stdin.end(options.input);
    }
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr: stderr || error.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

/** A Linux computer with no screen (a server, an SSH session): no terminal window can open there. */
export function noScreen(platform: NodeJS.Platform = process.platform, environment: NodeJS.ProcessEnv = process.env): boolean {
  return platform === "linux" && !environment.DISPLAY?.trim() && !environment.WAYLAND_DISPLAY?.trim();
}

/** What a tool said when it failed, in one line for the person. */
export function toolError(ran: Ran, fallback: string): string {
  const text = `${ran.stderr}\n${ran.stdout}`.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const line = text.find((row) => /error|not |no |cannot|can't|denied|refused|required|invalid|failed/i.test(row)) ?? text.at(-1);
  return (line ?? fallback).slice(0, 280);
}

/** A program on this computer's PATH, else where installers usually put it; null when it is not here. */
export async function findProgram(name: string): Promise<string | null> {
  const found = await hostExecutable(name).catch(() => null);
  if (found) return found;
  const home = process.env.HOME ?? process.env.USERPROFILE ?? "";
  const places = process.platform === "win32" ? [join(process.env.ProgramFiles ?? "C:\\Program Files", "GitHub CLI")] : ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", join(home, ".local", "bin")];
  for (const folder of places) {
    const candidate = join(folder, process.platform === "win32" ? `${name}.exe` : name);
    if (await access(candidate, constants.X_OK).then(() => true, () => false)) return candidate;
  }
  return null;
}

/** git without prompts: a private repository that needs a password fails instead of waiting for one. */
async function git(folder: string, args: string[]): Promise<string | null> {
  const program = await findProgram("git");
  if (!program) return null;
  const ran = await runTool(program, args, { cwd: folder, timeoutMs: 20_000, env: { ...agentEnv(), GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "" } });
  return ran.code === 0 ? ran.stdout.trim() : null;
}

/** The folder a shared folder's label names here, or null. */
export function folderOf(label: string | null | undefined): string | null {
  if (!label) return null;
  return sharedFolder(loadSettings(), label)?.path ?? null;
}

export type CloudRepo = {
  /** owner/repo on GitHub. */
  repo: string;
  /** The folder here it came from, when it came from one. */
  folder: string | null;
  /** The branch the run starts from: the one asked for, the folder's current branch, else the repository's default. */
  base: string | null;
  /** Commits in the folder its remote does not have yet: the cloud does not see them. */
  unpushed: number;
};

/**
 * The GitHub repository a cloud run works on: the assignment's repository, else its folder's `origin`, else
 * the task's linked repository. The vendor's cloud clones it from GitHub, so a folder must have a GitHub remote.
 */
export async function cloudRepo(input: { repoUrl?: string | null; folderLabel?: string | null; folder?: string | null; taskRepo?: string | null; base?: string | null }): Promise<CloudRepo> {
  const named = githubRepoOf(input.repoUrl);
  if (input.repoUrl && !named) throw new CloudStartError(`“${input.repoUrl.slice(0, 80)}” is not a GitHub repository. Cloud runs work on GitHub repositories.`);
  // A shared folder by its label (a run from the web), or a folder by its path (a run of this computer's own Hub).
  const folder = input.folder?.trim() || folderOf(input.folderLabel);
  const folderName = input.folderLabel ?? input.folder ?? "";
  if (input.folderLabel && !folder) throw new CloudStartError(`This computer no longer shares “${input.folderLabel.slice(0, 60)}”. Share it again with \`ensemble folders add\`, or choose another.`);
  let repo = named;
  let base = input.base?.trim() || null;
  let unpushed = 0;
  if (folder && !repo) {
    const origin = await git(folder, ["remote", "get-url", "origin"]);
    repo = githubRepoOf(origin);
    if (!repo) throw new CloudStartError(`“${folderName}” has no GitHub remote named origin, so the cloud cannot clone it. Push it to GitHub first.`);
  }
  if (folder) {
    base ??= (await git(folder, ["rev-parse", "--abbrev-ref", "HEAD"]))?.replace(/^HEAD$/, "") || null;
    const ahead = await git(folder, ["rev-list", "--count", "@{u}..HEAD"]);
    unpushed = ahead && /^\d+$/.test(ahead) ? Number(ahead) : 0;
  }
  repo ??= githubRepoOf(input.taskRepo);
  if (!repo) throw new CloudStartError("Name the GitHub repository for this run (owner/repo), or choose a folder whose remote is on GitHub.");
  return { repo, folder, base, unpushed };
}
