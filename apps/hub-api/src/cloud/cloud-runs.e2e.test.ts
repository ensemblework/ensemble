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
import type { CloudRunState } from "@ensemble/shared-types";
import { forgetExecutablesForTests } from "../workspace/policy.js";
import { forgetCloudJournalForTests, startCloudRun, syncCloudRuns, type CloudSink } from "./computer/run.js";

const FAKE_CODEX = String.raw`#!/usr/bin/env node
const { readFileSync, writeFileSync, existsSync } = require("node:fs");
const file = process.env.STANDIN_STATE;
const state = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { tasks: [], calls: [] };
const args = process.argv.slice(2);
state.calls.push(args.join(" "));
const save = () => writeFileSync(file, JSON.stringify(state));
const after = (flag) => args[args.indexOf(flag) + 1];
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
const saved = { PATH: process.env.PATH, STANDIN_STATE: process.env.STANDIN_STATE, STANDIN_GH: process.env.STANDIN_GH, ENSEMBLE_REMOTE_STATE_DIR: process.env.ENSEMBLE_REMOTE_STATE_DIR, GH_TOKEN: process.env.GH_TOKEN };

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
  // gh refuses an environment token for agent tasks: the run must use its own login.
  process.env.GH_TOKEN = "ghp_from_the_environment";
  forgetExecutablesForTests();
});

beforeEach(() => {
  process.env.STANDIN_STATE = join(root, `codex-${Math.random().toString(36).slice(2)}.json`);
  process.env.STANDIN_GH = join(root, `gh-${Math.random().toString(36).slice(2)}.json`);
  forgetCloudJournalForTests();
  rmSync(join(root, "state"), { recursive: true, force: true });
});

after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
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

test("Copilot's cloud agent: gh's own login, the queued job paired with its session, its log, and its pull request", async () => {
  const web = webStandIn();
  const claimedAt = new Date().toISOString();
  web.runs.set("job-2", { state: null, ended: false, cancel: false, agent: "copilot-cli", claimedAt });
  await startCloudRun(web.sink, spec("job-2"), { agent: "copilot-cli" });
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
