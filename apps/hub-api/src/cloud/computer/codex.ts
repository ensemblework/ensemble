/**
 * Codex cloud (docs/43), through the person's own Codex and its ChatGPT sign-in: `codex cloud exec` starts
 * a task in a Codex environment, `codex cloud list --json` reads its status and diff summary, and
 * `codex cloud diff` the changes once it is ready. Codex has no way to stop a cloud task from outside its app.
 * Commands and fields follow openai/codex `codex-rs/cloud-tasks` (Apache-2.0). Those commands pick no model:
 * Codex cloud runs its own.
 *
 * Codex 0.175 and later have no `codex cloud` (openai/codex#65173): they start a cloud task only from their own
 * screen, `codex --cloud [--env <id>] [prompt]`. With such a Codex the computer opens a terminal window running
 * exactly that, with the model and thinking level picked, and the run is handed off as Claude Code's is (claude.ts).
 */
import { homedir } from "node:os";
import { CLOUD_OFFERS, codexCloudStatus, type CloudAgentState, type CloudRunState, type SubscriptionAgent } from "@ensemble/shared-types";
import { codexAgentBinary, codexEnv } from "../../subscriptions/detect.js";
import { openLink } from "../../workspace/handoff.js";
import { CloudStartError, noScreen, runTool, toolError, type CloudRepo, type Ran } from "./tool.js";
import type { CloudTuning } from "./run.js";

export type CodexCloudTask = {
  id: string;
  url: string | null;
  title: string | null;
  status: string;
  environmentId: string | null;
  environmentLabel: string | null;
  summary: { files: number; added: number; removed: number };
  updatedAt: string | null;
};

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : 0);
const str = (value: unknown) => (typeof value === "string" && value ? value : null);

/** `codex cloud list --json`: `{ tasks: [...], cursor }`. Rows without an id or status are left out. */
export function parseCodexList(stdout: string): { tasks: CodexCloudTask[]; cursor: string | null } {
  let body: { tasks?: unknown; cursor?: unknown };
  try {
    body = JSON.parse(stdout) as typeof body;
  } catch {
    return { tasks: [], cursor: null };
  }
  const rows = Array.isArray(body.tasks) ? body.tasks : [];
  const tasks = rows.flatMap((row): CodexCloudTask[] => {
    const value = (row ?? {}) as Record<string, unknown>;
    const id = str(value.id);
    const status = str(value.status);
    if (!id || !status) return [];
    const summary = (value.summary ?? {}) as Record<string, unknown>;
    return [{ id, url: str(value.url), title: str(value.title), status, environmentId: str(value.environment_id), environmentLabel: str(value.environment_label), summary: { files: num(summary.files_changed), added: num(summary.lines_added), removed: num(summary.lines_removed) }, updatedAt: str(value.updated_at) }];
  });
  return { tasks, cursor: str(body.cursor) };
}

/** `codex cloud exec` prints the task's link (`…/codex/tasks/<id>`) on success. */
export function codexTaskFrom(stdout: string): { id: string; url: string } | null {
  const url = /https:\/\/\S+\/codex\/tasks\/([A-Za-z0-9_-]+)/.exec(stdout);
  return url ? { id: url[1]!, url: url[0]! } : null;
}

/** Distinct environments seen in recent tasks, newest first. */
export function codexEnvironments(tasks: CodexCloudTask[]): Array<{ id: string; label: string | null }> {
  const seen = new Map<string, string | null>();
  for (const task of tasks) if (task.environmentId && !seen.has(task.environmentId)) seen.set(task.environmentId, task.environmentLabel);
  return [...seen].slice(0, 20).map(([id, label]) => ({ id, label }));
}

/**
 * The environment a run goes to: the one named, else the recent one named after the repository
 * (`owner/repo` or `repo`), else the only one there is. Codex itself checks the name or id it gets.
 */
export function pickCodexEnvironment(named: string | undefined, repo: string, known: Array<{ id: string; label: string | null }>): string {
  if (named?.trim()) return named.trim();
  const name = repo.toLowerCase();
  const short = name.split("/")[1] ?? name;
  const fits = known.find((env) => env.label && [name, short].includes(env.label.toLowerCase()));
  if (fits) return fits.id;
  if (known.length === 1) return known[0]!.id;
  const names = known.map((env) => env.label ?? env.id).slice(0, 6);
  throw new CloudStartError(
    names.length
      ? `Choose the Codex environment for ${repo}: ${names.join(", ")}. Name it in Assign under Codex environment.`
      : `Codex has no cloud environment Ensemble has seen yet. Create one for ${repo} at ${CLOUD_OFFERS.codex.setup.url}, then name it in Assign.`,
  );
}

/** Changed files in a unified diff (`codex cloud diff`): names and line counts. */
export function diffFiles(diff: string): Array<{ path: string; added: number; removed: number }> {
  const files: Array<{ path: string; added: number; removed: number }> = [];
  let current: { path: string; added: number; removed: number } | null = null;
  for (const line of diff.split(/\r?\n/)) {
    const header = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (header) {
      current = { path: header[2]!, added: 0, removed: 0 };
      files.push(current);
      continue;
    }
    if (!current || line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) current.added += 1;
    else if (line.startsWith("-")) current.removed += 1;
  }
  return files.slice(0, 200);
}

async function program(): Promise<string> {
  const found = await codexAgentBinary();
  if (!found) throw new CloudStartError("Codex is not on this computer. Install it, or the ChatGPT app, and sign in with ChatGPT.");
  return found.path;
}

/** Codex 0.175 and later answer `codex cloud …` with "unrecognized subcommand 'cloud'". */
export function codexCloudRetired(ran: Pick<Ran, "stdout" | "stderr">): boolean {
  return /unrecognized subcommand '?cloud'?/i.test(`${ran.stderr}\n${ran.stdout}`);
}

const CODEX_NO_SCREEN = "This Codex starts cloud tasks only from a terminal window (codex --cloud), and this computer has no screen to open one. Start it from a computer with a desktop.";

async function list(path: string, cursor?: string | null): Promise<{ tasks: CodexCloudTask[]; cursor: string | null; error: string | null; retired?: boolean }> {
  const ran = await runTool(path, ["cloud", "list", "--json", "--limit", "20", ...(cursor ? ["--cursor", cursor] : [])], { env: codexEnv(), timeoutMs: 45_000 });
  if (ran.code !== 0) return { tasks: [], cursor: null, error: toolError(ran, "Codex cloud did not answer."), retired: codexCloudRetired(ran) };
  return { ...parseCodexList(ran.stdout), error: null };
}

/** A Codex without `codex cloud`: ready when it has `--cloud` and this computer can open a terminal window. */
async function detectCodexHandoff(path: string, base: { id: "codex"; checkedAt: string }, screenless = noScreen()): Promise<CloudAgentState> {
  const help = await runTool(path, ["--help"], { env: codexEnv(), timeoutMs: 20_000 });
  if (!/--cloud\b/.test(help.stdout)) return { ...base, ready: false, problem: "This Codex has no way to start Codex cloud tasks from outside its app. Update Codex." };
  if (screenless) return { ...base, ready: false, handoff: true, problem: CODEX_NO_SCREEN };
  return { ...base, ready: true, handoff: true };
}

/** `codex --cloud` for a task: the environment when one is known, the model and thinking level picked, then the task. */
export function codexCloudArgs(prompt: string, environment: string | null, tuning?: CloudTuning): string[] {
  const effort = tuning?.effort && /^[a-z]{1,20}$/.test(tuning.effort) ? tuning.effort : null;
  return ["--cloud", ...(environment ? ["--env", environment] : []), ...(tuning?.model ? ["-m", tuning.model] : []), ...(effort ? ["-c", `model_reasoning_effort="${effort}"`] : []), "--", prompt];
}

/** The environment a hand-off names, by id where Codex listed it; none when nothing fits (Codex asks in its window). */
function handoffEnvironment(named: string | undefined, repo: string, known: Array<{ id: string; label: string | null }>): string | null {
  const name = named?.trim();
  if (name) return known.find((env) => env.label?.toLowerCase() === name.toLowerCase())?.id ?? name;
  try {
    return pickCodexEnvironment(undefined, repo, known);
  } catch {
    return null;
  }
}

async function handOffCodex(path: string, input: { prompt: string; repo: CloudRepo; environment?: string; known: Array<{ id: string; label: string | null }>; tuning?: CloudTuning }, open: typeof openLink): Promise<{ state: CloudRunState; summary: string }> {
  if (noScreen()) throw new CloudStartError(CODEX_NO_SCREEN);
  const environment = handoffEnvironment(input.environment, input.repo.repo, input.known);
  await open({ url: null, commands: [], terminal: { folder: input.repo.folder ?? homedir(), program: path, args: codexCloudArgs(input.prompt, environment, input.tuning) } }).catch((error: unknown) => {
    throw new CloudStartError(`A terminal window could not be opened on this computer, and this Codex starts cloud tasks only from one: ${error instanceof Error ? error.message.slice(0, 160) : String(error)}`);
  });
  const now = new Date().toISOString();
  return {
    state: { agent: "codex", ref: null, url: CLOUD_OFFERS.codex.home, status: "handed_off", vendorStatus: null, progress: "Started from a terminal window on this computer", repo: input.repo.repo, base: input.repo.base, environment, startedAt: now, syncedAt: now },
    summary: `Started in Codex cloud from a terminal window on this computer, on ${input.repo.repo}${environment ? ` (environment ${environment})` : ""}. This Codex starts cloud tasks only there. Follow it, and open its pull request, at chatgpt.com/codex. Ensemble cannot read its progress: mark the task done in Ensemble when it is.`,
  };
}

export async function detectCodexCloud(agent: SubscriptionAgent | undefined, checkedAt: string): Promise<CloudAgentState> {
  const base = { id: "codex" as const, checkedAt };
  if (!agent) return { ...base, ready: false, problem: "Codex is not on this computer." };
  if (agent.signedIn === false) return { ...base, ready: false, problem: "Sign in to Codex with ChatGPT first." };
  if (agent.plan && /api key|own model provider/i.test(agent.plan)) return { ...base, ready: false, problem: "Codex cloud needs a ChatGPT sign-in, not an API key. Run codex login." };
  if (agent.plan && /^(free|go)$/i.test(agent.plan)) return { ...base, ready: false, problem: `Your ChatGPT ${agent.plan} plan has no Codex cloud. It comes with Plus, Pro, Business, Enterprise and Edu.` };
  const path = await codexAgentBinary();
  if (!path) return { ...base, ready: false, problem: "Codex is not on this computer." };
  const read = await list(path.path);
  if (read.retired) return detectCodexHandoff(path.path, base);
  if (read.error) return { ...base, ready: false, problem: read.error };
  return { ...base, ready: true, environments: codexEnvironments(read.tasks) };
}

/**
 * Starts a Codex cloud task with `codex cloud exec`, or hands it off to `codex --cloud` in a terminal window where this
 * Codex has no `codex cloud` (`handoff`, from the last check, or found now).
 */
export async function startCodexCloud(
  input: { prompt: string; repo: CloudRepo; environment?: string; known: Array<{ id: string; label: string | null }>; handoff?: boolean; tuning?: CloudTuning },
  open: typeof openLink = openLink,
): Promise<{ state: CloudRunState; summary: string }> {
  const path = await program();
  if (input.handoff) return handOffCodex(path, input, open);
  const listed = input.known.length ? null : await list(path);
  if (listed?.retired) return handOffCodex(path, input, open);
  const known = listed ? codexEnvironments(listed.tasks) : input.known;
  const environment = pickCodexEnvironment(input.environment, input.repo.repo, known);
  const args = ["cloud", "exec", "--env", environment, ...(input.repo.base ? ["--branch", input.repo.base] : []), "-"];
  const ran = await runTool(path, args, { cwd: input.repo.folder ?? undefined, input: input.prompt, env: codexEnv(), timeoutMs: 120_000 });
  if (ran.code !== 0 && codexCloudRetired(ran)) return handOffCodex(path, { ...input, known }, open);
  const task = ran.code === 0 ? codexTaskFrom(ran.stdout) : null;
  if (!task) throw new CloudStartError(`Codex cloud did not take the task: ${toolError(ran, "no task link came back")}`, ran.code === 0 ? "failed" : "blocked");
  const now = new Date().toISOString();
  return { state: { agent: "codex", ref: task.id, url: task.url, status: "running", vendorStatus: "pending", progress: null, repo: input.repo.repo, base: input.repo.base, environment, startedAt: now, syncedAt: now }, summary: "" };
}

/** One sync's reads of Codex cloud, shared by its runs: the newest pages of tasks. */
export type CodexReads = { tasks: Map<string, CodexCloudTask>; pages: number; cursor: string | null | undefined; error: string | null };

export function codexReads(): CodexReads {
  return { tasks: new Map(), pages: 0, cursor: undefined, error: null };
}

/** The task as Codex lists it, reading up to five pages (100 tasks) per sync. */
async function findTask(path: string, reads: CodexReads, id: string): Promise<CodexCloudTask | null> {
  while (!reads.tasks.has(id) && reads.pages < 5 && reads.cursor !== null && !reads.error) {
    const page = await list(path, reads.cursor);
    reads.pages += 1;
    reads.error = page.error;
    reads.cursor = page.cursor;
    for (const task of page.tasks) reads.tasks.set(task.id, task);
  }
  return reads.tasks.get(id) ?? null;
}

export async function readCodexCloud(state: CloudRunState, reads: CodexReads): Promise<{ state: CloudRunState; files?: Array<{ path: string; added: number; removed: number }>; summary?: string }> {
  const path = await program();
  if (!state.ref) return { state };
  const task = await findTask(path, reads, state.ref);
  if (!task) {
    if (reads.error) throw new Error(reads.error);
    // Older than the newest 100 tasks: `codex cloud status` exits 0 only when it is ready.
    const ran = await runTool(path, ["cloud", "status", state.ref], { env: codexEnv(), timeoutMs: 45_000 });
    if (ran.code !== 0 && !/PENDING|ERROR|APPLIED/.test(ran.stdout)) throw new Error(toolError(ran, "Codex cloud did not answer."));
    const word = /\b(PENDING|READY|APPLIED|ERROR)\b/.exec(ran.stdout)?.[1]?.toLowerCase() ?? (ran.code === 0 ? "ready" : "pending");
    return { state: { ...state, status: codexCloudStatus(word), vendorStatus: word } };
  }
  const status = codexCloudStatus(task.status);
  const next: CloudRunState = { ...state, status, vendorStatus: task.status, url: task.url ?? state.url, diff: task.summary, environment: task.environmentLabel ?? state.environment, progress: task.title ? task.title.slice(0, 300) : state.progress };
  if (status !== "finished") return { state: next };
  const diff = await runTool(path, ["cloud", "diff", state.ref], { env: codexEnv(), timeoutMs: 60_000 });
  const files = diff.code === 0 ? diffFiles(diff.stdout) : [];
  const counts = task.summary.files ? `${task.summary.files} file${task.summary.files === 1 ? "" : "s"} changed (+${task.summary.added} -${task.summary.removed})` : "no changes";
  return { state: next, files, summary: `${task.title ? `${task.title}: ` : ""}${counts} in Codex cloud. Open it in Codex to review it and create a pull request, or apply it on a computer with \`codex cloud apply ${state.ref}\`.` };
}
