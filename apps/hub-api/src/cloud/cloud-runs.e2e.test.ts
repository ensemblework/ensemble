/**
 * Cloud runs end to end on this computer (docs/43), with stand-in `codex` and `gh` on PATH that answer as the
 * real ones do (openai/codex `cloud-tasks`, cli/cli `agent-task`): a claimed run starts in the agent's cloud and
 * the sink gets its state; while it runs the sync sends what changed and its log; when the vendor says it ended,
 * the run ends with its result. A stop the person asked for ends it, and a run cut off while starting is never
 * started twice. The sink stands for Ensemble on the web, holding what it was sent.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before, beforeEach } from "node:test";
import type { CloudRunState, SubscriptionAgent } from "@ensemble/shared-types";
import { forgetExecutablesForTests } from "../workspace/policy.js";
import { forgetCloudJournalForTests, startCloudRun, syncCloudRuns, type CloudSink } from "./computer/run.js";
import { detectCopilotCloud, useCopilotWebCheck, type CopilotWeb } from "./computer/copilot.js";
import { detectCodexCloud, startCodexCloud } from "./computer/codex.js";
import { startCursorCloud } from "./computer/cursor.js";
import { setCredentialResolverForTests } from "../runtime/credentials.js";
import type { HandoffOpen } from "../workspace/handoff.js";
import { agentTaskPullRequest, GITHUB_CONNECT, readAgentTask, startAgentTask } from "./agent-tasks.js";

const FAKE_CODEX = String.raw`#!/usr/bin/env node
const { readFileSync, writeFileSync, existsSync } = require("node:fs");
const file = process.env.STANDIN_STATE;
const state = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { tasks: [], calls: [] };
const args = process.argv.slice(2);
state.calls.push(args.join(" "));
const save = () => writeFileSync(file, JSON.stringify(state));
const after = (flag) => args[args.indexOf(flag) + 1];
// Codex 0.175 and later: no codex cloud; --cloud opens its own screen.
if (process.env.STANDIN_CODEX_RETIRED === "1") {
  save();
  if (args[0] === "--help") { process.stdout.write("Usage: codex [OPTIONS] [PROMPT]\n      --cloud  Open the session on Codex Cloud\n      --env <ENV_ID>\n"); process.exit(0); }
  if (args[0] === "cloud") { process.stderr.write("error: unrecognized subcommand 'cloud'\n\nUsage: codex [OPTIONS] [PROMPT]\n"); process.exit(2); }
  process.exit(1);
}
if (args[0] !== "cloud") { save(); process.exit(2); }
if (args[1] === "list") {
  save();
  process.stdout.write(JSON.stringify({ tasks: state.tasks.map((task) => ({ id: task.id, url: "https://chatgpt.com/codex/tasks/" + task.id, title: task.title, status: task.status, environment_id: "env_1", environment_label: "octo/app", summary: { files_changed: task.status === "ready" ? 1 : 0, lines_added: task.status === "ready" ? 2 : 0, lines_removed: 0 } })), cursor: null }));
  process.exit(0);
}
if (args[1] === "exec") {
  let prompt = "";
  process.stdin.on("data", (chunk) => (prompt += chunk));
  process.stdin.on("end", () => {
    const id = "task_e_" + (state.tasks.length + 1);
    state.tasks.unshift({ id, title: "Fix login", status: "pending", env: after("--env"), branch: args.includes("--branch") ? after("--branch") : null, prompt });
    save();
    process.stdout.write("https://chatgpt.com/codex/tasks/" + id + "\n");
  });
  return;
}
if (args[1] === "diff") {
  save();
  process.stdout.write("diff --git a/src/login.ts b/src/login.ts\n--- a/src/login.ts\n+++ b/src/login.ts\n@@\n+fixed\n+tested\n");
  process.exit(0);
}
save();
process.exit(1);
`;

const FAKE_GH = String.raw`#!/usr/bin/env node
const { readFileSync, writeFileSync, existsSync } = require("node:fs");
const file = process.env.STANDIN_GH;
const state = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { sessions: [], calls: [] };
const args = process.argv.slice(2);
state.calls.push({ args: args.join(" "), token: process.env.GH_TOKEN ? "env" : "login" });
const save = () => writeFileSync(file, JSON.stringify(state));
save();
if (args[0] === "--version") { process.stdout.write("gh version 2.104.0 (2026-11-12)\n"); process.exit(0); }
if (args[0] === "auth" && args[1] === "token") {
  if (process.env.STANDIN_GH_LOGIN !== "1") { process.stderr.write("no oauth token found for github.com\n"); process.exit(1); }
  process.stdout.write("gho_standin_login\n");
  process.exit(0);
}
if (args[0] === "auth") { process.stdout.write("github.com\n  ✓ Logged in to github.com account octo (keyring)\n"); process.exit(0); }
if (args[0] !== "agent-task") process.exit(2);
if (args[1] === "create") {
  let prompt = "";
  process.stdin.on("data", (chunk) => (prompt += chunk));
  process.stdin.on("end", () => {
    state.created = { repo: args[args.indexOf("-R") + 1], prompt };
    save();
    process.stdout.write("job job-9 queued. View progress: https://github.com/copilot/agents\n");
  });
  return;
}
if (args[1] === "list") { process.stdout.write(JSON.stringify(state.sessions)); process.exit(0); }
if (args[1] === "view") {
  const session = state.sessions.find((row) => row.id === args[2]);
  if (!session) { process.stderr.write("session not found\n"); process.exit(1); }
  if (args.includes("--log")) { process.stdout.write(session.log || ""); process.exit(0); }
  process.stdout.write(JSON.stringify(session));
  process.exit(0);
}
process.exit(2);
`;

type Sent = { kind: "progress" | "complete"; id: string; body: Record<string, unknown> };

/** Ensemble on the web as far as cloud runs go: it keeps each run's last state and lists the open ones. */
function webStandIn() {
  const sent: Sent[] = [];
  const runs = new Map<string, { state: CloudRunState | null; ended: boolean; cancel: boolean; agent: "codex" | "copilot-cli"; claimedAt: string }>();
  const sink: CloudSink = {
    journal: "web",
    async progress(id, _lease, body) {
      sent.push({ kind: "progress", id, body: body as Record<string, unknown> });
      const run = runs.get(id)!;
      if (body.cloud) run.state = body.cloud;
    },
    async complete(id, _lease, body) {
      sent.push({ kind: "complete", id, body: body as Record<string, unknown> });
      runs.get(id)!.ended = true;
    },
    async cloudRuns() {
      return [...runs].filter(([, run]) => !run.ended).map(([id, run]) => ({ id, status: run.state ? "running" : "claimed", leaseToken: "lease", reattach: false, cancelRequested: run.cancel, claimedAt: run.claimedAt, request: { agent: run.agent }, state: run.state }));
    },
  };
  return { sink, sent, runs };
}

let root = "";
const TOKEN_ENV = ["COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"] as const;
const saved: Record<string, string | undefined> = { PATH: process.env.PATH, STANDIN_STATE: process.env.STANDIN_STATE, STANDIN_GH: process.env.STANDIN_GH, STANDIN_GH_LOGIN: process.env.STANDIN_GH_LOGIN, STANDIN_CODEX_RETIRED: process.env.STANDIN_CODEX_RETIRED, DISPLAY: process.env.DISPLAY, ENSEMBLE_REMOTE_STATE_DIR: process.env.ENSEMBLE_REMOTE_STATE_DIR };
for (const key of TOKEN_ENV) saved[key] = process.env[key];
const realFetch = globalThis.fetch;

/**
 * GitHub's agent tasks API as far as these runs go (docs.github.com/rest/agent-tasks): tasks by repository, a pull
 * request once one is done, a plan that refuses to start tasks for some tokens, and only some models for the cloud
 * agent. It records which token each call used.
 */
const github = {
  tasks: new Map<string, { id: string; repo: string; state: string; prompt: string; base: string | null; pull: number | null; model: string | null }>(),
  calls: [] as Array<{ method: string; path: string; token: string }>,
  refuseStart: new Set<string>(),
  models: new Set(["claude-opus-4.6", "gpt-5.4"]),
};
async function githubStandIn(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.hostname !== "api.github.com") return realFetch(input, init);
  const method = init?.method ?? "GET";
  const token = String(new Headers(init?.headers).get("authorization") ?? "").replace(/^Bearer /, "");
  github.calls.push({ method, path: url.pathname, token });
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (!token) return json(401, { message: "Requires authentication" });
  if (url.pathname === "/agents/tasks") return json(200, { tasks: [] });
  if (url.pathname === "/user") return json(200, { login: token === "gho_connection" ? "octo-connected" : "octo" });
  const start = /^\/agents\/repos\/([^/]+)\/([^/]+)\/tasks$/.exec(url.pathname);
  if (start && method === "POST") {
    if (github.refuseStart.has(token)) return json(403, { message: "Starting tasks through the API needs Copilot Business or Enterprise" });
    const body = JSON.parse(String(init?.body)) as { prompt: string; base_ref?: string; model?: string };
    if (body.model && !github.models.has(body.model)) return json(422, { message: "Validation Failed", errors: [{ message: `Model ${body.model} is not available for Copilot cloud agent` }] });
    const id = `task-${github.tasks.size + 1}`;
    github.tasks.set(id, { id, repo: `${start[1]}/${start[2]}`, state: "queued", prompt: body.prompt, base: body.base_ref ?? null, pull: null, model: body.model ?? null });
    return json(201, { id, html_url: `https://github.com/${start[1]}/${start[2]}/tasks/${id}`, state: "queued", name: "Fix login" });
  }
  const read = /^\/agents\/repos\/([^/]+)\/([^/]+)\/tasks\/([^/]+)$/.exec(url.pathname);
  if (read) {
    const task = github.tasks.get(read[3]!);
    if (!task) return json(404, { message: "Not Found" });
    return json(200, { id: task.id, html_url: `https://github.com/${task.repo}/tasks/${task.id}`, state: task.state, name: "Fix login", artifacts: task.pull ? [{ provider: "github", type: "pull", data: { id: task.pull } }] : [], sessions: [{ id: "s1", name: "Fixing the login form", state: task.state, head_ref: "copilot/fix-login" }] });
  }
  const pull = /^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)$/.exec(url.pathname);
  if (pull) return json(200, { html_url: `https://github.com/${pull[1]}/${pull[2]}/pull/${pull[3]}` });
  return json(404, { message: "Not Found" });
}

before(() => {
  root = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "ensemble-cloud-runs-"));
  const bin = join(root, "bin");
  mkdirSync(bin);
  for (const [name, body] of [["codex", FAKE_CODEX], ["gh", FAKE_GH]] as const) {
    writeFileSync(join(bin, name), body);
    chmodSync(join(bin, name), 0o755);
  }
  process.env.PATH = `${bin}:${process.env.PATH ?? ""}`;
  process.env.ENSEMBLE_REMOTE_STATE_DIR = join(root, "state");
  globalThis.fetch = githubStandIn as typeof fetch;
  forgetExecutablesForTests();
});

beforeEach(() => {
  process.env.STANDIN_STATE = join(root, `codex-${Math.random().toString(36).slice(2)}.json`);
  process.env.STANDIN_GH = join(root, `gh-${Math.random().toString(36).slice(2)}.json`);
  forgetCloudJournalForTests();
  rmSync(join(root, "state"), { recursive: true, force: true });
  for (const key of TOKEN_ENV) delete process.env[key];
  delete process.env.STANDIN_GH_LOGIN;
  delete process.env.STANDIN_CODEX_RETIRED;
  github.tasks.clear();
  github.calls.length = 0;
  github.refuseStart.clear();
  useCopilotWebCheck(null);
});

after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  globalThis.fetch = realFetch;
  forgetExecutablesForTests();
  rmSync(root, { recursive: true, force: true });
});

const spec = (id: string) => ({ id, leaseToken: "lease", title: "Fix login", task: { title: "Fix login", description: "The form fails.", page: "" }, instructions: "", attachments: [], repoUrl: "https://github.com/octo/app", folderLabel: null });
const codexState = () => JSON.parse(readFileSync(process.env.STANDIN_STATE!, "utf8")) as { tasks: Array<{ id: string; status: string; env: string; branch: string | null; prompt: string }>; calls: string[] };
const ghState = () => JSON.parse(readFileSync(process.env.STANDIN_GH!, "utf8")) as { sessions: Array<Record<string, unknown>>; calls: Array<{ args: string; token: string }>; created?: { repo: string; prompt: string } };

test("Codex cloud: started with the environment and branch, followed while pending, ended with its diff once ready", async () => {
  const web = webStandIn();
  web.runs.set("job-1", { state: null, ended: false, cancel: false, agent: "codex", claimedAt: new Date().toISOString() });
  await startCloudRun(web.sink, spec("job-1"), { agent: "codex", environment: "octo/app", base: "main" });
  const started = codexState().tasks[0]!;
  assert.equal(started.env, "octo/app");
  assert.equal(started.branch, "main");
  assert.match(started.prompt, /# Fix login/);
  const first = web.sent.find((row) => row.kind === "progress")!;
  assert.equal((first.body.cloud as CloudRunState).ref, started.id);
  assert.equal((first.body.cloud as CloudRunState).status, "running");

  // The first read adds what Codex calls it; a second one with nothing new sends nothing.
  await syncCloudRuns(web.sink);
  assert.equal((web.sent.at(-1)!.body.cloud as CloudRunState).progress, "Fix login");
  const before = web.sent.length;
  await syncCloudRuns(web.sink);
  assert.equal(web.sent.length, before, "an unchanged run sends nothing until its state is due again");

  const state = codexState();
  state.tasks[0]!.status = "ready";
  writeFileSync(process.env.STANDIN_STATE!, JSON.stringify(state));
  await syncCloudRuns(web.sink);
  const end = web.sent.find((row) => row.kind === "complete")!;
  assert.equal(end.body.outcome, "succeeded");
  assert.match(String(end.body.summary), /1 file changed \(\+2 -0\) in Codex cloud/);
  assert.deepEqual((end.body.totals as { files: unknown[] }).files, [{ path: "src/login.ts", added: 2, removed: 0 }]);
  const last = web.sent.filter((row) => row.kind === "progress").at(-1)!;
  assert.equal((last.body.cloud as CloudRunState).status, "finished");
});

/** Ensemble on the web doing a run's GitHub calls with the person's GitHub connection (cloud/routes.ts). */
const connection: CopilotWeb = {
  check: async () => ({ ready: true, account: "octo-connected" }),
  start: (_id, _lease, input) => startAgentTask("gho_connection", input.repo, { prompt: input.prompt, base: input.base }),
  read: async (_id, _lease, input) => {
    const task = await readAgentTask("gho_connection", input.repo, input.task);
    return { task, pullRequest: await agentTaskPullRequest("gho_connection", input.repo, task) };
  },
};

test("Copilot's cloud agent is ready with Copilot CLI signed in and gh not, through a GitHub sign-in Ensemble can use", async () => {
  // Copilot CLI's own sign-in is in the keychain; gh is installed but never signed in; no GitHub token in the environment.
  const none = await detectCopilotCloud(new Date().toISOString());
  assert.equal(none.ready, false);
  assert.equal(none.problem, GITHUB_CONNECT);
  assert.match(none.problem ?? "", /GitHub connected in Ensemble \(Settings, Connections\), or gh auth login/);

  useCopilotWebCheck(connection.check);
  const connected = await detectCopilotCloud(new Date().toISOString());
  assert.deepEqual([connected.ready, connected.account], [true, "octo-connected"], "the GitHub connection in Ensemble");
  useCopilotWebCheck(null);

  process.env.GH_TOKEN = "github_pat_on_the_computer";
  assert.deepEqual([(await detectCopilotCloud(new Date().toISOString())).ready, github.calls.at(-1)?.token], [true, "github_pat_on_the_computer"], "a token in the computer's environment");
  delete process.env.GH_TOKEN;

  process.env.STANDIN_GH_LOGIN = "1";
  assert.equal((await detectCopilotCloud(new Date().toISOString())).ready, true, "gh's own sign-in");
});

test("Copilot's cloud agent through the GitHub connection: started and followed by the web's calls, done with its pull request", async () => {
  const web = webStandIn();
  web.sink.copilot = connection;
  web.runs.set("job-6", { state: null, ended: false, cancel: false, agent: "copilot-cli", claimedAt: new Date().toISOString() });
  await startCloudRun(web.sink, spec("job-6"), { agent: "copilot-cli", base: "main" });
  const started = web.sent[0]!.body.cloud as CloudRunState;
  assert.deepEqual([started.via, started.ref, started.url, started.status], ["web", "task-1", "https://github.com/octo/app/tasks/task-1", "running"]);
  assert.deepEqual([github.tasks.get("task-1")?.repo, github.tasks.get("task-1")?.base], ["octo/app", "main"]);
  assert.ok(github.calls.every((call) => call.token === "gho_connection"), "only the connection's token was used");

  github.tasks.get("task-1")!.state = "in_progress";
  await syncCloudRuns(web.sink);
  const running = web.sent.filter((row) => row.kind === "progress").at(-1)!.body.cloud as CloudRunState;
  assert.deepEqual([running.status, running.progress, running.branch], ["running", "Fixing the login form", "copilot/fix-login"]);

  Object.assign(github.tasks.get("task-1")!, { state: "completed", pull: 7 });
  await syncCloudRuns(web.sink);
  const end = web.sent.find((row) => row.kind === "complete")!;
  assert.equal(end.body.outcome, "succeeded");
  assert.deepEqual(end.body.results, [{ kind: "pr", url: "https://github.com/octo/app/pull/7" }]);
});

test("Copilot's cloud agent with a GitHub token on the computer: started there through GitHub's API", async () => {
  process.env.COPILOT_GITHUB_TOKEN = "github_pat_copilot";
  const web = webStandIn();
  web.runs.set("job-7", { state: null, ended: false, cancel: false, agent: "copilot-cli", claimedAt: new Date().toISOString() });
  await startCloudRun(web.sink, spec("job-7"), { agent: "copilot-cli" });
  assert.equal((web.sent[0]!.body.cloud as CloudRunState).via, "api");
  assert.equal(github.calls.find((call) => call.method === "POST")?.token, "github_pat_copilot");
  // An idle task that left a pull request is done: it takes follow-ups on GitHub.
  Object.assign(github.tasks.get("task-1")!, { state: "idle", pull: 9 });
  await syncCloudRuns(web.sink);
  assert.deepEqual(web.sent.find((row) => row.kind === "complete")?.body.results, [{ kind: "pr", url: "https://github.com/octo/app/pull/9" }]);
});

test("Copilot's cloud agent: a plan GitHub's API will not start tasks for falls back to gh's own login, the queued job paired with its session", async () => {
  process.env.STANDIN_GH_LOGIN = "1";
  github.refuseStart.add("gho_standin_login");
  const web = webStandIn();
  const claimedAt = new Date().toISOString();
  web.runs.set("job-2", { state: null, ended: false, cancel: false, agent: "copilot-cli", claimedAt });
  await startCloudRun(web.sink, spec("job-2"), { agent: "copilot-cli" });
  assert.equal(github.calls.find((call) => call.method === "POST")?.token, "gho_standin_login", "GitHub's API was asked first");
  const gh = ghState();
  assert.equal(gh.created?.repo, "octo/app");
  assert.ok(gh.calls.every((call) => call.token === "login"), "GH_TOKEN never reaches gh");
  assert.equal((web.sent[0]!.body.cloud as CloudRunState).job, "job-9");

  gh.sessions = [{ id: "sess-1", name: "Fix login", state: "in_progress", repository: "octo/app", createdAt: new Date(Date.now() + 1000).toISOString(), log: "Cloning octo/app\nRunning tests\n" }];
  writeFileSync(process.env.STANDIN_GH!, JSON.stringify(gh));
  await syncCloudRuns(web.sink);
  const running = web.sent.filter((row) => row.kind === "progress").at(-1)!;
  assert.equal((running.body.cloud as CloudRunState).ref, "sess-1");
  assert.deepEqual(running.body.logs, { seqFrom: 0, seqTo: 1, text: "Cloning octo/app\nRunning tests\n" });

  const next = ghState();
  next.sessions[0] = { ...next.sessions[0], state: "completed", pullRequestUrl: "https://github.com/octo/app/pull/7", log: "Cloning octo/app\nRunning tests\nOpened a pull request\n" };
  writeFileSync(process.env.STANDIN_GH!, JSON.stringify(next));
  await syncCloudRuns(web.sink);
  const logs = web.sent.filter((row) => row.kind === "progress" && row.body.logs).map((row) => row.body.logs as { seqFrom: number });
  assert.equal(logs.at(-1)!.seqFrom, 2, "only the new lines go");
  const end = web.sent.find((row) => row.kind === "complete")!;
  assert.equal(end.body.outcome, "succeeded");
  assert.deepEqual(end.body.results, [{ kind: "pr", url: "https://github.com/octo/app/pull/7" }]);
});

test("a stop the person asked for ends the run, saying when the vendor cannot stop it there", async () => {
  const web = webStandIn();
  web.runs.set("job-3", { state: null, ended: false, cancel: false, agent: "codex", claimedAt: new Date().toISOString() });
  await startCloudRun(web.sink, spec("job-3"), { agent: "codex", environment: "octo/app" });
  web.runs.get("job-3")!.cancel = true;
  await syncCloudRuns(web.sink);
  const end = web.sent.find((row) => row.kind === "complete")!;
  assert.equal(end.body.outcome, "cancelled");
  assert.match(String(end.body.summary), /may still finish there/);
});

test("a run that cannot start ends at once with why, and a run cut off while starting is never started again", async () => {
  const web = webStandIn();
  web.runs.set("job-4", { state: null, ended: false, cancel: false, agent: "codex", claimedAt: new Date().toISOString() });
  await startCloudRun(web.sink, { ...spec("job-4"), repoUrl: "https://gitlab.com/octo/app" }, { agent: "codex" });
  const refused = web.sent.find((row) => row.kind === "complete")!;
  assert.equal(refused.body.outcome, "blocked");
  assert.match(String(refused.body.summary), /not a GitHub repository/);

  // A journal that says a start began 10 minutes ago and never finished: the computer stopped mid-start.
  const lost = webStandIn();
  lost.runs.set("job-5", { state: null, ended: false, cancel: false, agent: "codex", claimedAt: new Date(Date.now() - 600_000).toISOString() });
  mkdirSync(join(root, "state"), { recursive: true });
  writeFileSync(join(root, "state", "cloud-runs.json"), JSON.stringify({ runs: { "job-5": { agent: "codex", phase: "starting", at: new Date(Date.now() - 600_000).toISOString(), leaseToken: "lease" } } }));
  forgetCloudJournalForTests();
  await syncCloudRuns(lost.sink);
  const end = lost.sent.find((row) => row.kind === "complete")!;
  assert.equal(end.body.outcome, "failed");
  assert.match(String(end.body.summary), /in case it started there/);
  assert.equal(existsSync(process.env.STANDIN_STATE!) && codexState().calls.some((call) => call.startsWith("cloud exec")), false, "nothing was started for it");
});

test("Copilot's cloud agent starts with the model picked, and with GitHub's own choice when it does not offer that one", async () => {
  process.env.COPILOT_GITHUB_TOKEN = "github_pat_copilot";
  const web = webStandIn();
  web.runs.set("job-8", { state: null, ended: false, cancel: false, agent: "copilot-cli", claimedAt: new Date().toISOString() });
  await startCloudRun(web.sink, { ...spec("job-8"), model: "claude-opus-4.6", reasoningEffort: "xhigh", contextTier: "long_context" }, { agent: "copilot-cli" });
  const taken = web.sent[0]!.body.cloud as CloudRunState;
  assert.deepEqual([github.tasks.get("task-1")?.model, taken.model, taken.modelSkipped], ["claude-opus-4.6", "claude-opus-4.6", null]);

  web.runs.set("job-9", { state: null, ended: false, cancel: false, agent: "copilot-cli", claimedAt: new Date().toISOString() });
  await startCloudRun(web.sink, { ...spec("job-9"), model: "gpt-6.1-terra" }, { agent: "copilot-cli" });
  const skipped = web.sent.filter((row) => row.id === "job-9")[0]!.body.cloud as CloudRunState;
  assert.deepEqual([github.tasks.get("task-2")?.model, skipped.model, skipped.modelSkipped, skipped.status], [null, null, "gpt-6.1-terra", "running"]);
  assert.equal(github.calls.filter((call) => call.method === "POST").length, 3, "the refused model, then GitHub's choice");

  web.runs.set("job-10", { state: null, ended: false, cancel: false, agent: "copilot-cli", claimedAt: new Date().toISOString() });
  await startCloudRun(web.sink, { ...spec("job-10"), model: "default" }, { agent: "copilot-cli" });
  assert.equal(github.tasks.get("task-3")?.model, null, "the agent's default asks for no model");
});

test("Cursor's cloud agents start with the model picked, and with the account's default when Cursor does not offer that one", async () => {
  const realFetch = globalThis.fetch;
  const bodies: Array<{ model?: string }> = [];
  setCredentialResolverForTests(async (_user, provider) => ({ provider, secret: provider === "cursor" ? "key_cursor" : "", source: "you", baseUrl: null }));
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname !== "api.cursor.com") return realFetch(input, init);
    const body = JSON.parse(String(init?.body)) as { model?: string };
    bodies.push(body);
    if (body.model && body.model !== "claude-4.5-sonnet") return new Response(JSON.stringify({ error: `Model ${body.model} is not available` }), { status: 400 });
    return new Response(JSON.stringify({ id: `bc-${bodies.length}`, status: "CREATING", target: { branchName: "cursor/fix-login" } }), { status: 200 });
  }) as typeof fetch;
  try {
    const repo = { repo: "octo/app", folder: null, base: "main", unpushed: 0 };
    const taken = await startCursorCloud({ prompt: "Fix login", repo, pullRequest: true, model: "claude-4.5-sonnet" });
    assert.deepEqual([bodies.at(-1)?.model, taken.model, taken.modelSkipped], ["claude-4.5-sonnet", "claude-4.5-sonnet", null]);
    const skipped = await startCursorCloud({ prompt: "Fix login", repo, pullRequest: true, model: "sonnet-4.5-thinking" });
    assert.deepEqual([bodies.at(-1)?.model, skipped.model, skipped.modelSkipped, skipped.ref], [undefined, null, "sonnet-4.5-thinking", "bc-3"]);
  } finally {
    globalThis.fetch = realFetch;
    setCredentialResolverForTests(null);
  }
});

test("a Codex without codex cloud (0.175 and later) hands the run off to codex --cloud in a terminal window, with the model and thinking picked", async () => {
  process.env.STANDIN_CODEX_RETIRED = "1";
  const signedIn = { id: "codex", signedIn: true, plan: "Plus" } as unknown as SubscriptionAgent;
  const opened: HandoffOpen[] = [];
  const open = async (link: HandoffOpen) => void opened.push(link);
  const repo = { repo: "octo/app", folder: root, base: "main", unpushed: 0 };
  process.env.DISPLAY = "";
  if (process.platform === "linux") {
    const headless = await detectCodexCloud(signedIn, new Date().toISOString());
    assert.deepEqual([headless.ready, headless.handoff], [false, true], "no screen for the terminal window");
    await assert.rejects(startCodexCloud({ prompt: "Fix login", repo, known: [] }, open), /only from a terminal window/);
  }
  process.env.DISPLAY = ":0";
  const ready = await detectCodexCloud(signedIn, new Date().toISOString());
  assert.deepEqual([ready.ready, ready.handoff], [true, true]);

  // A computer that checked before Codex was updated still tries codex cloud first, then hands off.
  const known = [{ id: "env_1", label: "octo/app" }];
  const { state, summary } = await startCodexCloud({ prompt: "Fix login", repo, known, tuning: { model: "gpt-6.1-terra", effort: "high", context: null, fast: false } }, open);
  assert.ok(codexState().calls.some((call) => call.startsWith("cloud exec")));
  assert.deepEqual(opened.at(-1)?.terminal, { folder: root, program: opened.at(-1)!.terminal!.program, args: ["--cloud", "--env", "env_1", "-m", "gpt-6.1-terra", "-c", 'model_reasoning_effort="high"', "--", "Fix login"] });
  assert.deepEqual([state.status, state.url, state.environment], ["handed_off", "https://chatgpt.com/codex", "env_1"]);
  assert.match(summary, /mark the task done in Ensemble when it is/);
});
