/**
 * GitHub Copilot's cloud agent through GitHub's agent tasks API (docs/43; docs.github.com/rest/agent-tasks): start a
 * task on a repository, read it with its sessions, and find the pull request it opened. Any GitHub user token works:
 * the person's GitHub connection in Ensemble (on the web), a token or gh's own sign-in on their computer. The same
 * code runs in both places; the token never leaves where it is.
 */
import { copilotCloudStatus, type CloudRunState } from "@ensemble/shared-types";

const API = "https://api.github.com";
/** Copilot's cloud agent with no GitHub sign-in Ensemble can use, and what to do. */
export const GITHUB_CONNECT = "Copilot's cloud agent needs GitHub connected in Ensemble (Settings, Connections), or gh auth login on your computer.";
const VERSION = "2026-03-10";
const REPO = /^[\w.-]+\/[\w.-]+$/;

export type AgentTaskSession = { id: string; name?: string | null; state: string; head_ref?: string | null; base_ref?: string | null; completed_at?: string | null; error?: { message?: string | null } | null };
export type AgentTask = {
  id: string;
  html_url?: string | null;
  name?: string | null;
  state: string;
  artifacts?: Array<{ provider?: string; type?: string; data?: { id?: number; global_id?: string; head_ref?: string; base_ref?: string } }> | null;
  sessions?: AgentTaskSession[] | null;
};

export class AgentTasksError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "AgentTasksError";
  }
}

function repoPath(repo: string): string {
  if (!REPO.test(repo)) throw new AgentTasksError(`“${repo.slice(0, 80)}” is not a GitHub repository (owner/repo).`, 400);
  return repo.split("/").map(encodeURIComponent).join("/");
}

/** What GitHub said, in a sentence the person can act on. */
export function agentTasksProblem(status: number, message: string, repo?: string): string {
  const said = message.trim().replace(/\.$/, "").slice(0, 200);
  if (status === 401) return "GitHub did not accept this sign-in (401). Sign in again.";
  if (status === 403) return `GitHub would not start Copilot's cloud agent${repo ? ` on ${repo}` : ""} (403${said ? `: ${said}` : ""}). It needs a Copilot plan with the cloud agent, allowed for the repository.`;
  if (status === 404) return `GitHub does not show ${repo ?? "that repository"} to this sign-in, or Copilot's cloud agent is off there (404).`;
  if (status === 422) return `GitHub refused the task${said ? `: ${said}` : ""}.`;
  return `GitHub answered ${status}${said ? `: ${said}` : ""}.`;
}

async function call<T>(token: string, method: "GET" | "POST", path: string, body?: unknown, repo?: string): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": VERSION,
      "user-agent": "Ensemble",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000),
    redirect: "error",
  });
  const text = await response.text();
  if (!response.ok) {
    let message = "";
    try {
      const parsed = JSON.parse(text) as { message?: unknown; errors?: Array<{ message?: unknown }> };
      message = String(parsed.errors?.[0]?.message ?? parsed.message ?? "");
    } catch {
      message = text.slice(0, 200);
    }
    throw new AgentTasksError(agentTasksProblem(response.status, message, repo), response.status);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

/** Whether this token reaches the agent tasks API at all: a list of one, which starts nothing. */
export async function checkAgentTasks(token: string): Promise<void> {
  await call<unknown>(token, "GET", "/agents/tasks?per_page=1");
}

/** The GitHub login of a token, when GitHub says; null when the token may not read it. */
export async function githubLogin(token: string): Promise<string | null> {
  return call<{ login?: string }>(token, "GET", "/user")
    .then((me) => me.login ?? null)
    .catch(() => null);
}

export type AgentTaskStart = {
  task: AgentTask;
  /** The model the task runs with, when one was asked for and GitHub took it. */
  model: string | null;
  /** A model asked for that GitHub would not take for the cloud agent: the task runs GitHub's choice. */
  modelSkipped: string | null;
};

/**
 * Starts a task with the model asked for. GitHub offers the cloud agent only some models, which depend on the plan and
 * the organization's policy, and refuses others (422): the task then starts again with GitHub's own choice.
 */
export async function startAgentTask(token: string, repo: string, input: { prompt: string; base?: string | null; model?: string | null }): Promise<AgentTaskStart> {
  const body = { prompt: input.prompt, create_pull_request: true, ...(input.base ? { base_ref: input.base } : {}) };
  const model = input.model?.trim() || null;
  const path = `/agents/repos/${repoPath(repo)}/tasks`;
  if (model) {
    try {
      return { task: await call<AgentTask>(token, "POST", path, { ...body, model }, repo), model, modelSkipped: null };
    } catch (error) {
      if (!(error instanceof AgentTasksError) || error.status !== 422) throw error;
    }
  }
  return { task: await call<AgentTask>(token, "POST", path, body, repo), model: null, modelSkipped: model };
}

export function readAgentTask(token: string, repo: string, id: string): Promise<AgentTask> {
  return call<AgentTask>(token, "GET", `/agents/repos/${repoPath(repo)}/tasks/${encodeURIComponent(id)}`, undefined, repo);
}

const https = (value: unknown): string | null => (typeof value === "string" && value.startsWith("https://") ? value : null);

/** The pull request a task opened: its pull artifact, else the pull request from its branch. */
export async function agentTaskPullRequest(token: string, repo: string, task: AgentTask): Promise<string | null> {
  const path = repoPath(repo);
  for (const artifact of task.artifacts ?? []) {
    if (artifact.type === "pull" && typeof artifact.data?.id === "number") {
      const byNumber = await call<{ html_url?: string }>(token, "GET", `/repos/${path}/pulls/${artifact.data.id}`, undefined, repo).catch(() => null);
      if (https(byNumber?.html_url)) return byNumber!.html_url!;
      if (artifact.data.global_id) {
        const found = await call<{ data?: { node?: { url?: string } } }>(token, "POST", "/graphql", { query: "query($id: ID!) { node(id: $id) { ... on PullRequest { url } } }", variables: { id: artifact.data.global_id } }).catch(() => null);
        if (https(found?.data?.node?.url)) return found!.data!.node!.url!;
      }
    }
  }
  const head = task.artifacts?.find((artifact) => artifact.type === "branch" && artifact.data?.head_ref)?.data?.head_ref ?? task.sessions?.find((session) => session.head_ref)?.head_ref;
  if (!head) return null;
  const owner = repo.split("/")[0]!;
  const pulls = await call<Array<{ html_url?: string }>>(token, "GET", `/repos/${path}/pulls?state=all&per_page=1&head=${encodeURIComponent(`${owner}:${head}`)}`, undefined, repo).catch(() => []);
  return https(pulls[0]?.html_url);
}

/** A task just started, as its run's state. */
export function agentTaskStarted(start: AgentTaskStart, repo: string, base: string | null, via: "api" | "web"): CloudRunState {
  const { task } = start;
  const now = new Date().toISOString();
  return {
    agent: "copilot-cli",
    ref: task.id,
    job: null,
    via,
    url: https(task.html_url) ?? `https://github.com/${repo}/tasks/${encodeURIComponent(task.id)}`,
    status: "running",
    vendorStatus: task.state,
    progress: null,
    repo,
    base,
    pullRequest: null,
    model: start.model,
    modelSkipped: start.modelSkipped,
    startedAt: now,
    syncedAt: now,
  };
}

/** A task as read again: its state, branch, latest session's word, and the pull request when there is one. */
export function agentTaskState(task: AgentTask, state: CloudRunState, pullRequest: string | null): { state: CloudRunState; summary?: string } {
  const sessions = task.sessions ?? [];
  const latest = sessions[sessions.length - 1];
  // A task whose last session ended and left a pull request is idle (it takes follow-ups on GitHub): it is done here.
  const pull = pullRequest ?? state.pullRequest ?? null;
  const said = copilotCloudStatus(task.state);
  const status = said === "waiting" && task.state === "idle" && (pull || latest?.completed_at) ? "finished" : said;
  const branch = task.artifacts?.find((artifact) => artifact.type === "branch")?.data?.head_ref ?? latest?.head_ref ?? state.branch ?? null;
  const failure = latest?.error?.message?.trim();
  const next: CloudRunState = {
    ...state,
    status,
    vendorStatus: task.state,
    branch: branch || null,
    pullRequest: pull,
    url: https(task.html_url) ?? state.url,
    progress: (failure || latest?.name || task.name || state.progress || null)?.slice(0, 300) ?? null,
  };
  const name = task.name?.trim();
  if (status === "finished") return { state: next, summary: `${name ? `${name}: ` : ""}Copilot's cloud agent finished${pull ? ` and opened ${pull}` : ""}. Review and merge it on GitHub.` };
  if (status === "failed" || status === "stopped") return { state: next, summary: `Copilot's cloud agent ${status === "failed" ? "failed" : "was stopped"} (${task.state})${failure ? `: ${failure.slice(0, 300)}` : ""}. See the task on GitHub.` };
  return { state: next };
}
