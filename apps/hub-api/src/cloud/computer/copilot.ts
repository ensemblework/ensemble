/**
 * GitHub Copilot's cloud agent (docs/43), through the person's own GitHub CLI and its sign-in: `gh agent-task
 * create` starts a session on a repository (it opens a draft pull request), and `gh agent-task view|list
 * --json` reads its state and pull request. gh refuses a token from the environment (GH_TOKEN) for these
 * commands, so it runs without one and uses its own login. There is no way to stop a session from outside
 * GitHub. Commands and fields follow cli/cli `pkg/cmd/agent-task` (MIT).
 */
import { copilotCloudStatus, type CloudAgentState, type CloudRunState } from "@ensemble/shared-types";
import { agentEnv } from "../../subscriptions/detect.js";
import { CloudStartError, findProgram, runTool, toolError, type CloudRepo } from "./tool.js";

/** The oldest gh with `agent-task`. */
const MIN_GH = [2, 80, 0];
const FIELDS = "id,name,state,repository,createdAt,completedAt,pullRequestNumber,pullRequestUrl,pullRequestState";

export type CopilotSession = {
  id: string;
  name: string | null;
  state: string;
  repository: string | null;
  createdAt: string | null;
  pullRequestUrl: string | null;
};

function ghEnv(): NodeJS.ProcessEnv {
  const env = agentEnv({ GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1", GH_PAGER: "cat" });
  for (const key of ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"]) delete env[key];
  return env;
}

export function ghVersionOk(text: string): boolean {
  const found = /gh version (\d+)\.(\d+)\.(\d+)/.exec(text);
  if (!found) return false;
  const parts = found.slice(1).map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (parts[index]! !== MIN_GH[index]!) return parts[index]! > MIN_GH[index]!;
  }
  return true;
}

/**
 * What `gh agent-task create` printed: the session's page (`…/pull/<n>/agent-sessions/<id>`) once the pull
 * request exists, else `job <id> queued`, whose session is found later by its repository and start time.
 */
export function copilotCreated(stdout: string): { session: string | null; pullRequest: string | null; url: string | null; job: string | null } {
  const page = /https:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)\/agent-sessions\/([A-Za-z0-9_-]+)/.exec(stdout);
  if (page) return { session: page[4]!, pullRequest: `https://github.com/${page[1]}/${page[2]}/pull/${page[3]}`, url: page[0]!, job: null };
  const job = /job (\S+) queued/.exec(stdout)?.[1] ?? null;
  return { session: null, pullRequest: null, url: null, job };
}

export function parseCopilotSessions(stdout: string): CopilotSession[] {
  let rows: unknown;
  try {
    rows = JSON.parse(stdout);
  } catch {
    return [];
  }
  const list = Array.isArray(rows) ? rows : [rows];
  return list.flatMap((row): CopilotSession[] => {
    const value = (row ?? {}) as Record<string, unknown>;
    if (typeof value.id !== "string" || typeof value.state !== "string") return [];
    const text = (key: string) => (typeof value[key] === "string" && value[key] ? (value[key] as string) : null);
    return [{ id: value.id, name: text("name"), state: value.state, repository: text("repository"), createdAt: text("createdAt"), pullRequestUrl: text("pullRequestUrl") }];
  });
}

/**
 * The session a queued job became: in the same repository, started no earlier than a minute before the run,
 * and not another run's. The earliest such one, so runs started together pair up in order.
 */
export function sessionForJob(sessions: CopilotSession[], input: { repo: string; startedAt: string; taken: ReadonlySet<string> }): CopilotSession | null {
  const from = new Date(input.startedAt).getTime() - 60_000;
  return (
    sessions
      .filter((row) => row.repository?.toLowerCase() === input.repo.toLowerCase() && !input.taken.has(row.id) && (!row.createdAt || new Date(row.createdAt).getTime() >= from))
      .sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""))[0] ?? null
  );
}

async function gh(): Promise<string> {
  const path = await findProgram("gh");
  if (!path) throw new CloudStartError("GitHub CLI (gh) is not on this computer. Install it from cli.github.com, then run gh auth login.");
  return path;
}

export async function detectCopilotCloud(checkedAt: string): Promise<CloudAgentState> {
  const base = { id: "copilot-cli" as const, checkedAt };
  const path = await findProgram("gh");
  if (!path) return { ...base, ready: false, problem: "GitHub CLI (gh) is not on this computer. Install it from cli.github.com, then run gh auth login." };
  const version = await runTool(path, ["--version"], { env: ghEnv(), timeoutMs: 15_000 });
  if (!ghVersionOk(version.stdout)) return { ...base, ready: false, problem: "GitHub CLI is older than 2.80, which added Copilot's cloud agent. Update gh." };
  const status = await runTool(path, ["auth", "status", "--hostname", "github.com"], { env: ghEnv(), timeoutMs: 15_000 });
  const account = /account (\S+)/.exec(`${status.stdout}\n${status.stderr}`)?.[1] ?? null;
  if (status.code !== 0) return { ...base, ready: false, problem: "GitHub CLI is not signed in. Run gh auth login." };
  const probe = await runTool(path, ["agent-task", "list", "-L", "1", "--json", "id"], { env: ghEnv(), timeoutMs: 30_000 });
  if (probe.code !== 0) return { ...base, ready: false, account, problem: toolError(probe, "Copilot's cloud agent did not answer.") };
  return { ...base, ready: true, account };
}

export async function startCopilotCloud(input: { prompt: string; repo: CloudRepo }): Promise<CloudRunState> {
  const path = await gh();
  const args = ["agent-task", "create", "-F", "-", "-R", input.repo.repo, ...(input.repo.base ? ["-b", input.repo.base] : [])];
  const ran = await runTool(path, args, { input: input.prompt, env: ghEnv(), timeoutMs: 120_000 });
  if (ran.code !== 0) throw new CloudStartError(`Copilot's cloud agent did not take the task: ${toolError(ran, "gh agent-task create failed")}`);
  const created = copilotCreated(ran.stdout);
  if (!created.session && !created.job) throw new CloudStartError(`Copilot's cloud agent did not say which task it started: ${toolError(ran, "no session came back")}`, "failed");
  const now = new Date().toISOString();
  return {
    agent: "copilot-cli",
    ref: created.session,
    job: created.job,
    url: created.url ?? `https://github.com/${input.repo.repo}/pulls`,
    status: "running",
    vendorStatus: "queued",
    progress: null,
    repo: input.repo.repo,
    base: input.repo.base,
    pullRequest: created.pullRequest,
    startedAt: now,
    syncedAt: now,
  };
}

/** One sync's list of recent sessions, read once and shared by runs still waiting for theirs. */
export type CopilotReads = { sessions: CopilotSession[] | null };

export async function readCopilotCloud(state: CloudRunState, reads: CopilotReads, taken: ReadonlySet<string>): Promise<{ state: CloudRunState; log?: string; summary?: string }> {
  const path = await gh();
  let ref = state.ref;
  if (!ref) {
    if (!reads.sessions) {
      const listed = await runTool(path, ["agent-task", "list", "-L", "40", "--json", FIELDS], { env: ghEnv(), timeoutMs: 45_000 });
      if (listed.code !== 0) throw new Error(toolError(listed, "Copilot's cloud agent did not answer."));
      reads.sessions = parseCopilotSessions(listed.stdout);
    }
    const found = state.repo ? sessionForJob(reads.sessions, { repo: state.repo, startedAt: state.startedAt, taken }) : null;
    if (!found) return { state };
    ref = found.id;
  }
  const viewed = await runTool(path, ["agent-task", "view", ref, "--json", FIELDS], { env: ghEnv(), timeoutMs: 45_000 });
  if (viewed.code !== 0) throw new Error(toolError(viewed, "Copilot's cloud agent did not answer."));
  const session = parseCopilotSessions(viewed.stdout)[0];
  if (!session) throw new Error("Copilot's cloud agent did not describe the session.");
  const status = copilotCloudStatus(session.state);
  const pullRequest = session.pullRequestUrl ?? state.pullRequest ?? null;
  const next: CloudRunState = {
    ...state,
    ref,
    status,
    vendorStatus: session.state,
    pullRequest,
    url: pullRequest && /\/pull\/\d+$/.test(pullRequest) ? `${pullRequest}/agent-sessions/${ref}` : state.url,
    progress: session.name ? session.name.slice(0, 300) : state.progress,
  };
  const logs = await runTool(path, ["agent-task", "view", ref, "--log"], { env: ghEnv(), timeoutMs: 45_000 });
  const log = logs.code === 0 ? logs.stdout : undefined;
  if (status === "finished") return { state: next, log, summary: `${session.name ? `${session.name}: ` : ""}Copilot's cloud agent finished${pullRequest ? ` and opened ${pullRequest}` : ""}. Review and merge it on GitHub.` };
  if (status === "failed" || status === "stopped") return { state: next, log, summary: `Copilot's cloud agent ${status === "failed" ? "failed" : "was stopped"} (${session.state}). See the session on GitHub.` };
  return { state: next, log };
}
