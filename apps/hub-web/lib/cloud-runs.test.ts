import assert from "node:assert/strict";
import test from "node:test";
import { cleanCloudPlace, cloudBlocker, cloudJobTone, cloudSetupNeed, cloudStarters, cloudSyncLine, suggestedCloudAgent } from "./cloud-runs";

const ready = (id: string) => ({ id, ready: true, checkedAt: "2026-11-30T10:00:00.000Z" });

test("the computers that start an agent's cloud: ones that can now and are online first; older Ensembles left out", () => {
  const starters = cloudStarters("codex", [
    { id: "old", name: "Old", online: true, capabilities: { engines: ["codex"] } },
    { id: "away", name: "Away", online: false, capabilities: { cloudRuns: 1, cloudAgents: [ready("codex")] } },
    { id: "blocked", name: "Blocked", online: true, capabilities: { cloudRuns: 1, cloudAgents: [{ id: "codex", ready: false, problem: "Sign in to Codex with ChatGPT first.", checkedAt: "x" }] } },
    { id: "here", name: "Here", online: true, capabilities: { cloudRuns: 1, cloudAgents: [ready("codex")] } },
  ]);
  assert.deepEqual(starters.map((row) => row.id), ["here", "away", "blocked"]);
  const blocked = starters.find((row) => row.id === "blocked")!;
  assert.match(cloudBlocker({ agent: "codex", starter: blocked, folderLabel: "", repo: "", place: {} })?.text ?? "", /Blocked cannot start Codex cloud yet: Sign in to Codex with ChatGPT first\./);
  assert.equal(cloudBlocker({ agent: "codex", starter: starters[0]!, folderLabel: "", repo: "octo/app", place: {} }), null);
  assert.equal(cloudBlocker({ agent: "claude-code", starter: starters[0]!, folderLabel: "", repo: "", place: {} })?.field, "place");
  assert.equal(cloudBlocker({ agent: "copilot-cli", starter: starters[0]!, folderLabel: "", repo: "not a repo", place: {} })?.field, "place");
  assert.equal(cloudBlocker({ agent: "codex", starter: null, folderLabel: "", repo: "", place: {} })?.field, "run-on");
});

test("on the desktop app's own Hub, this computer starts cloud runs too, with the clouds it reports, before the paired ones", () => {
  const devices = [{ id: "here", name: "Here", online: true, capabilities: { cloudRuns: 1, cloudAgents: [ready("codex")] } }];
  const local = { cloudAgents: [ready("codex"), { id: "cursor-agent", ready: false, problem: "Add a Cursor API key.", checkedAt: "x" }] };
  assert.deepEqual(cloudStarters("codex", devices, local).map((row) => [row.id, row.name, row.state?.ready]), [["server", "This computer", true], ["here", "Here", true]]);
  // One it cannot start now goes after the ones that can, with why, as for a paired computer.
  const cursor = cloudStarters("cursor-agent", devices, local);
  assert.deepEqual(cursor.map((row) => row.id), ["here", "server"]);
  assert.match(cloudBlocker({ agent: "cursor-agent", starter: cursor[1]!, folderLabel: "", repo: "", place: {} })?.text ?? "", /^This computer cannot start Cursor cloud yet: Add a Cursor API key\.$/);
  // Not checked yet: offered, unknown, as the web lets it try.
  assert.deepEqual(cloudStarters("claude-code", [], { cloudAgents: [] }).map((row) => [row.id, row.state]), [["server", null]]);
  // Any other Hub: the paired computers only.
  assert.deepEqual(cloudStarters("codex", devices, null).map((row) => row.id), ["here"]);
});

test("a cloud run's card follows the cloud, and says how long ago its computer last synced it", () => {
  const cloud = { agent: "codex" as const, ref: "t", url: "https://chatgpt.com/codex/tasks/t", status: "running" as const, startedAt: new Date().toISOString(), syncedAt: new Date(Date.now() - 2 * 3600_000).toISOString() };
  assert.deepEqual(cloudJobTone({ status: "queued", cloudAgent: "codex", cloud: null, deviceName: "Studio", deviceOnline: false }), { label: "Waiting for Studio to start it in Codex cloud", tone: "gray" });
  assert.deepEqual(cloudJobTone({ status: "running", cloudAgent: "codex", cloud, deviceName: "Studio", deviceOnline: false }), { label: "Working in Codex cloud", tone: "blue" });
  assert.equal(cloudJobTone({ status: "running", cloudAgent: null, cloud: null, deviceName: "Studio", deviceOnline: true }), null);
  assert.match(cloudSyncLine({ status: "running", cloud, deviceName: "Studio", deviceOnline: false }) ?? "", /^Studio is offline\. It keeps running in Codex cloud; last synced 2 h ago/);
  assert.equal(cloudSyncLine({ status: "running", cloud, deviceName: "Studio", deviceOnline: true }), "Synced 2 h ago through Studio");
  assert.equal(cloudSyncLine({ status: "succeeded", cloud: { ...cloud, status: "finished" }, deviceName: "Studio", deviceOnline: true }), null);
});

test("a cloud run sends only the choices its agent takes", () => {
  assert.deepEqual(cleanCloudPlace("codex", { environment: " octo/app ", base: "", pullRequest: true }), { environment: "octo/app" });
  assert.deepEqual(cleanCloudPlace("cursor-agent", { environment: "x", base: "main" }), { base: "main", pullRequest: true });
  assert.deepEqual(cleanCloudPlace("copilot-cli", { pullRequest: false }), {});
});

test("with an agent that has no cloud, Assign offers one a computer can start, else one signed in, else Codex", () => {
  const studio = (cloudAgents: unknown[]) => [{ id: "s", name: "Studio", online: true, capabilities: { cloudRuns: 1, cloudAgents } }];
  const signedIn = (id: string) => [{ agents: [{ id, signedIn: true }] }];
  assert.equal(suggestedCloudAgent(studio([{ id: "cursor-agent", ready: true, checkedAt: "x" }]), signedIn("copilot-cli")), "cursor-agent");
  assert.equal(suggestedCloudAgent([{ id: "s", name: "Studio", online: true, capabilities: {} }], signedIn("copilot-cli")), "copilot-cli");
  assert.equal(suggestedCloudAgent([], []), "codex");
});

test("when no computer can start a cloud run, it says to pair one or names the ones to update with their version", () => {
  assert.deepEqual(cloudSetupNeed([]), { kind: "pair" });
  assert.deepEqual(cloudSetupNeed([{ name: "Studio", appVersion: "0.9.9" }]), { kind: "update", computers: "Studio (0.9.9)" });
  assert.deepEqual(cloudSetupNeed([{ name: "Studio", appVersion: "0.9.9" }, { name: "Laptop", appVersion: null }]), { kind: "update", computers: "Studio (0.9.9) and Laptop" });
  assert.equal((cloudSetupNeed([{ name: "A", appVersion: null }, { name: "B", appVersion: null }, { name: "C", appVersion: null }]) as { computers: string }).computers, "your computers");
});

test("a computer whose cloud allowance is used up and stops says so before the run, with the day it starts over", () => {
  const spent = { id: "cursor-agent" as const, ready: true, checkedAt: "x", limits: [{ id: "cursor-spend", label: "On-demand spend", usedPercent: 100, resetsAt: "2099-01-01T00:00:00Z", stops: true }] };
  const [starter] = cloudStarters("cursor-agent", [{ id: "mac", name: "Mac", online: true, capabilities: { cloudRuns: 1, cloudAgents: [spent] } }]);
  assert.deepEqual(cloudBlocker({ agent: "cursor-agent", starter: starter!, folderLabel: "", repo: "", place: {} }), {
    text: "Cursor cloud is out of on-demand spend until January 1. Wait for it to start over, or raise the spend limit in Cursor's dashboard.",
    field: "run-on",
  });
  // Used up but paid past (no stops), or past its reset, the run goes ahead.
  const paying = { ...spent, limits: [{ ...spent.limits[0]!, stops: undefined }] };
  const [goesOn] = cloudStarters("cursor-agent", [{ id: "mac", name: "Mac", online: true, capabilities: { cloudRuns: 1, cloudAgents: [paying] } }]);
  assert.equal(cloudBlocker({ agent: "cursor-agent", starter: goesOn!, folderLabel: "", repo: "", place: {} }), null);
  const reset = { ...spent, limits: [{ ...spent.limits[0]!, resetsAt: "2020-01-01T00:00:00Z" }] };
  const [over] = cloudStarters("cursor-agent", [{ id: "mac", name: "Mac", online: true, capabilities: { cloudRuns: 1, cloudAgents: [reset] } }]);
  assert.equal(cloudBlocker({ agent: "cursor-agent", starter: over!, folderLabel: "", repo: "", place: {} }), null);
});
