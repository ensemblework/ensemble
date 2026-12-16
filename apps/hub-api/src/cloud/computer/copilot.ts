/**
 * GitHub Copilot's cloud agent (docs/43). Started and followed through GitHub's agent tasks API (../agent-tasks.ts)
 * with a GitHub sign-in Ensemble can use, in this order: a token in this computer's environment (the ones Copilot CLI
 * itself reads: COPILOT_GITHUB_TOKEN, GH_TOKEN, GITHUB_TOKEN), gh's own sign-in (`gh auth token`), and else the
 * person's GitHub connection in Ensemble, which the web uses for this computer's runs without the token leaving it.
 * Copilot CLI's own sign-in stays in the system keychain, where other programs cannot use it. When GitHub's API
 * will not start a task for the person's plan, gh's `agent-task create` does, with gh's own login; such a run is
 * followed with `gh agent-task view|list --json` (fields follow cli/cli `pkg/cmd/agent-task`, MIT). There is no way
 * to stop a task from outside GitHub.
 */
import { copilotCloudStatus, type CloudAgentState, type CloudRunState, type UsageWindow } from "@ensemble/shared-types";
import { agentTaskPullRequest, agentTaskStarted, agentTaskState, AgentTasksError, checkAgentTasks, GITHUB_CONNECT, githubLogin, readAgentTask, startAgentTask, type AgentTask, type AgentTaskStart } from "../agent-tasks.js";
import { copilotCloudLimits } from "../quota.js";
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

/** The tokens Copilot CLI itself reads from the environment, in its order. */
const TOKEN_ENV = ["COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"] as const;

/** A GitHub sign-in on this computer: a token in its environment, else gh's own. */
export async function computerGithubToken(): Promise<{ token: string; source: string } | null> {
  for (const key of TOKEN_ENV) {
    const value = process.env[key]?.trim();
    if (value) return { token: value, source: key };
  }
  const path = await findProgram("gh");
  if (!path) return null;
  const ran = await runTool(path, ["auth", "token", "--hostname", "github.com"], { env: ghEnv(), timeoutMs: 15_000 });
  const token = ran.code === 0 ? (ran.stdout.trim().split(/\s+/)[0] ?? "") : "";
  return token ? { token, source: "gh" } : null;
}

/**
 * Ensemble on the web doing a run's GitHub calls with the person's GitHub connection (cloud/routes.ts), for a
 * computer without a GitHub sign-in of its own. `check` is null on a server without the route.
 */
export type CopilotWeb = {
  /** `limits`: the connection's Actions minutes, when GitHub reports them to it (../quota.ts). */
  check(): Promise<{ ready: boolean; account: string | null; problem?: string | null; limits?: UsageWindow[] } | null>;
  /** The web starts it with the run's own model (cloud/routes.ts). */
  start(jobId: string, leaseToken: string, input: { repo: string; base: string | null; prompt: string }): Promise<AgentTaskStart>;
  read(jobId: string, leaseToken: string, input: { repo: string; task: string }): Promise<{ task: AgentTask; pullRequest: string | null }>;
};

/** The web this computer checks the person's GitHub connection with (set when it connects: remote/loop.ts). */
let webCheck: CopilotWeb["check"] | null = null;
export function useCopilotWebCheck(check: CopilotWeb["check"] | null): void {
  webCheck = check;
}

async function gh(): Promise<string> {
  const path = await findProgram("gh");
  if (!path) throw new CloudStartError("GitHub CLI (gh) is not on this computer. Install it from cli.github.com, then run gh auth login.");
  return path;
}

export async function detectCopilotCloud(checkedAt: string): Promise<CloudAgentState> {
  const base = { id: "copilot-cli" as const, checkedAt };
  let problem: string | null = null;
  const local = await computerGithubToken();
  if (local) {
    try {
      await checkAgentTasks(local.token);
      const [account, limits] = await Promise.all([githubLogin(local.token), copilotCloudLimits(local.token)]);
      return { ...base, ready: true, account, ...(limits ? { limits } : {}) };
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
  }
  const web = webCheck ? await webCheck().catch(() => null) : null;
  if (web?.ready) return { ...base, ready: true, account: web.account, ...(web.limits?.length ? { limits: web.limits } : {}) };
  return { ...base, ready: false, problem: problem ?? web?.problem ?? GITHUB_CONNECT };
}

/** gh's `agent-task create`, with gh's own login: for a plan GitHub's API does not start tasks for. It has no model choice. */
async function startWithGh(input: { prompt: string; repo: CloudRepo; model: string | null }, refused: AgentTasksError): Promise<CloudRunState> {
  const path = await gh();
  const version = await runTool(path, ["--version"], { env: ghEnv(), timeoutMs: 15_000 });
  if (!ghVersionOk(version.stdout)) throw new CloudStartError(`${refused.message} gh 2.80 or later can start it with your gh sign-in instead: update gh.`);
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
    model: null,
    modelSkipped: input.model,
    startedAt: now,
    syncedAt: now,
  };
}

/** The run a start belongs to, for the web to do its GitHub calls. */
export type CopilotRunWeb = { api: CopilotWeb; jobId: string; leaseToken: string };

/** `model`: the run's model, or null for GitHub's choice (`cloudModel`). */
export async function startCopilotCloud(input: { prompt: string; repo: CloudRepo; model: string | null }, web?: CopilotRunWeb): Promise<CloudRunState> {
  let refused: AgentTasksError | null = null;
  const local = await computerGithubToken();
  if (local) {
    try {
      return agentTaskStarted(await startAgentTask(local.token, input.repo.repo, { prompt: input.prompt, base: input.repo.base, model: input.model }), input.repo.repo, input.repo.base, "api");
    } catch (error) {
      if (!(error instanceof AgentTasksError)) throw error;
      refused = error;
      // A plan GitHub's API does not start tasks for: gh's own agent-task does, with gh's login.
      if (error.status === 403 && local.source === "gh") return startWithGh(input, error);
    }
  }
  if (web) {
    try {
      return agentTaskStarted(await web.api.start(web.jobId, web.leaseToken, { repo: input.repo.repo, base: input.repo.base, prompt: input.prompt }), input.repo.repo, input.repo.base, "web");
    } catch (error) {
      if (!refused) throw new CloudStartError(error instanceof Error ? error.message : String(error));
    }
  }
  throw new CloudStartError(refused?.message ?? GITHUB_CONNECT);
}

/** A task started through GitHub's agent tasks API, read with the sign-in that started it, else the other one. */
async function readThroughApi(state: CloudRunState, web?: CopilotRunWeb): Promise<{ state: CloudRunState; summary?: string }> {
  if (!state.repo || !state.ref) throw new Error("This Copilot task has no repository or id to read.");
  const repo = state.repo;
  const id = state.ref;
  const viaLocal = async () => {
    const local = await computerGithubToken();
    if (!local) return null;
    const task = await readAgentTask(local.token, repo, id);
    return { task, pullRequest: await agentTaskPullRequest(local.token, repo, task).catch(() => null) };
  };
  const viaWeb = async () => (web ? web.api.read(web.jobId, web.leaseToken, { repo, task: id }) : null);
  const order = state.via === "web" ? [viaWeb, viaLocal] : [viaLocal, viaWeb];
  let failure: unknown = null;
  for (const attempt of order) {
    try {
      const read = await attempt();
      if (read) return agentTaskState(read.task, state, read.pullRequest);
    } catch (error) {
      failure ??= error;
    }
  }
  throw failure instanceof Error ? failure : new Error(GITHUB_CONNECT);
}

/** One sync's list of recent sessions, read once and shared by runs still waiting for theirs. */
export type CopilotReads = { sessions: CopilotSession[] | null };

export async function readCopilotCloud(state: CloudRunState, reads: CopilotReads, taken: ReadonlySet<string>, web?: CopilotRunWeb): Promise<{ state: CloudRunState; log?: string; summary?: string }> {
  if (state.via === "api" || state.via === "web") return readThroughApi(state, web);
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
