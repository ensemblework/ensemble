import "../runtime/test-env.js";
import assert from "node:assert/strict";
import test from "node:test";
import { queueWait, queueWaitReason } from "./queue-policy.js";

const job = (over: Partial<Parameters<typeof queueWaitReason>[0]["candidate"]> = {}) => ({
  id: "q",
  deviceId: "home",
  repoUrl: null,
  resourceKeys: ["label:ensemble-workspace"],
  continueFromJobId: null,
  task: { projectId: null, repoId: null },
  ...over,
});

test("a queued task says why it has not started: the pause, the running task it waits for, or every slot in use", () => {
  const running = { ...job({ id: "r" }), title: "Plan and implement artifact interpretation" };
  assert.equal(queueWaitReason({ candidate: job(), active: [running], limit: 3, paused: false }), "Same folder as “Plan and implement artifact interpretation”, which is running: it starts when that one ends.");
  assert.equal(queueWaitReason({ candidate: job({ deviceId: "laptop" }), active: [running], limit: 3, paused: false }), null, "a folder of the same name on another computer is another folder");
  assert.match(queueWaitReason({ candidate: job({ resourceKeys: [], task: { projectId: "p", repoId: null } }), active: [{ ...running, task: { projectId: "p", repoId: null } }], limit: 3, paused: false })!, /^Same project as/);
  assert.match(queueWaitReason({ candidate: job({ resourceKeys: [], continueFromJobId: "r" }), active: [running], limit: 3, paused: false })!, /^It continues/);
  assert.equal(queueWaitReason({ candidate: job({ resourceKeys: [] }), active: [running], limit: 1, paused: false }), "All 1 slot is in use.");
  assert.equal(queueWaitReason({ candidate: job(), active: [], limit: 3, paused: true }), "Paused: nothing starts until you resume.");
});

test("the queue card's line is brief, and a job that waits for the person is called waiting, not running", () => {
  const running = { ...job({ id: "r" }), title: "Plan and implement artifact interpretation", status: "running" };
  assert.deepEqual(queueWait({ candidate: job(), active: [running], limit: 3, paused: false }), {
    brief: "After: Plan and implement artifact interpretation",
    reason: "Same folder as “Plan and implement artifact interpretation”, which is running: it starts when that one ends.",
  });
  const asking = { ...running, status: "waiting_approval" };
  assert.equal(queueWaitReason({ candidate: job(), active: [asking], limit: 3, paused: false }), "Same folder as “Plan and implement artifact interpretation”, which is waiting for you: it starts when that one ends.");
  assert.equal(queueWait({ candidate: job({ resourceKeys: [] }), active: [running], limit: 1, paused: false })?.brief, "Waiting for a free slot");
  assert.equal(queueWait({ candidate: job(), active: [], limit: 3, paused: true })?.brief, "Paused");
});
