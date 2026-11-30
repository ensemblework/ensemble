import assert from "node:assert/strict";
import test from "node:test";
import { CODE_ENGINES } from "./subscriptions.js";
import { RunProfile } from "./assistant.js";
import {
  CLOUD_OFFERS,
  computerStartsCloudRuns,
  computerStartsCloudTurns,
  CloudPlace,
  cloudOutcome,
  cloudRunOf,
  codexCloudStatus,
  copilotCloudStatus,
  cursorCloudStatus,
  githubRepoOf,
  isCloudAgent,
  noCloudReason,
  parseCloudAgents,
} from "./cloud-runs.js";

test("every coding agent either has a cloud offer or says why not", () => {
  for (const engine of CODE_ENGINES) {
    if (isCloudAgent(engine)) {
      assert.ok(CLOUD_OFFERS[engine].name, engine);
      assert.equal(noCloudReason(engine), null);
    } else assert.match(noCloudReason(engine) ?? "", /\w/, engine);
  }
});

test("vendor states map onto Ensemble's cloud statuses", () => {
  assert.equal(codexCloudStatus("pending"), "running");
  assert.equal(codexCloudStatus("ready"), "finished");
  assert.equal(codexCloudStatus("applied"), "finished");
  assert.equal(codexCloudStatus("error"), "failed");
  assert.equal(copilotCloudStatus("queued"), "running");
  assert.equal(copilotCloudStatus("in_progress"), "running");
  assert.equal(copilotCloudStatus("waiting_for_user"), "waiting");
  assert.equal(copilotCloudStatus("completed"), "finished");
  assert.equal(copilotCloudStatus("timed_out"), "failed");
  assert.equal(copilotCloudStatus("cancelled"), "stopped");
  assert.equal(cursorCloudStatus("CREATING"), "running");
  assert.equal(cursorCloudStatus("FINISHED"), "finished");
  assert.equal(cursorCloudStatus("EXPIRED"), "failed");
  assert.equal(cloudOutcome("running"), null);
  assert.equal(cloudOutcome("handed_off"), "succeeded");
  assert.equal(cloudOutcome("stopped"), "cancelled");
});

test("GitHub repositories are read from names, https and ssh remotes, and nothing else", () => {
  assert.equal(githubRepoOf("octo/app"), "octo/app");
  assert.equal(githubRepoOf("https://github.com/octo/app.git"), "octo/app");
  assert.equal(githubRepoOf("https://github.com/octo/app/pull/3"), "octo/app");
  assert.equal(githubRepoOf("git@github.com:octo/app.git"), "octo/app");
  assert.equal(githubRepoOf("ssh://git@github.com/octo/app"), "octo/app");
  assert.equal(githubRepoOf("https://gitlab.com/octo/app"), null);
  assert.equal(githubRepoOf("/home/me/app"), null);
  assert.equal(githubRepoOf(""), null);
});

test("a computer without the cloud protocol reports no cloud agents", () => {
  const row = { id: "codex", ready: true, checkedAt: "2026-11-30T10:00:00.000Z" };
  assert.deepEqual(parseCloudAgents({ cloudAgents: [row] }), []);
  assert.equal(parseCloudAgents({ cloudRuns: 1, cloudAgents: [row, { id: "grok-cli", ready: true, checkedAt: "x" }] }).length, 1);
});

test("a cloud run's state and a profile's cloud choice are validated", () => {
  const base = { agent: "codex", ref: "task_1", url: "https://chatgpt.com/codex/tasks/task_1", status: "running", startedAt: "a", syncedAt: "b" };
  assert.ok(cloudRunOf(base));
  assert.equal(cloudRunOf({ ...base, url: "http://chatgpt.com/codex" }), null);
  assert.equal(CloudPlace.safeParse({ base: "main..x" }).success, false);
  const profile = RunProfile.parse({ id: "p", name: "Cloud", engine: "codex", target: "cloud", cloud: { environment: "octo/app" } });
  assert.equal(profile.target, "cloud");
  assert.equal(RunProfile.parse({ id: "p", name: "Local" }).target, undefined);
});

test("a computer starts cloud runs from cloudRuns 1, and an Agents-tab message's from 2", () => {
  assert.equal(computerStartsCloudRuns({ cloudRuns: 1 }), true);
  assert.equal(computerStartsCloudTurns({ cloudRuns: 1 }), false);
  assert.equal(computerStartsCloudTurns({ cloudRuns: 2 }), true);
  assert.equal(computerStartsCloudRuns({}), false);
  assert.equal(computerStartsCloudRuns(null), false);
});
