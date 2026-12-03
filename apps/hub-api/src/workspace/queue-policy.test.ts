import "../runtime/test-env.js";
import assert from "node:assert/strict";
import test from "node:test";
import { olderChange, queueConflict, queueWait, queueWaitReason, sameResource } from "./queue-policy.js";
import { readOnlyKeys } from "./assign.js";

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

test("runs that only read a folder hold it together; a run that changes it waits for them, and they for it", () => {
  assert.equal(sameResource("read:/work/app", "read:/work/app"), false, "two readers");
  assert.equal(sameResource("read:/work/app", "dir:/work/app"), true);
  assert.equal(sameResource("dir:/work/app", "read:/work/app/src"), true, "a folder inside the other");
  assert.equal(sameResource("read:/work/app", "dir:/work/other"), false);
  assert.equal(sameResource("dir:/work/app", "dir:/work/app"), true);
  assert.equal(sameResource("read-label:app", "read-label:app"), false);
  assert.equal(sameResource("read-label:app", "label:app"), true);
  assert.equal(sameResource("chain:a", "chain:a"), true);
  const reader = (id: string) => ({ ...job({ id, resourceKeys: ["read:/work/app"] }), title: id });
  const writer = (id: string) => ({ ...job({ id, resourceKeys: ["dir:/work/app"] }), title: id });
  assert.equal(queueConflict(reader("r2"), [reader("r1"), reader("r0")]), null, "readers start side by side");
  assert.equal(queueConflict(reader("r2"), [writer("b")])?.jobId, "b", "a reader waits while a builder runs");
  assert.equal(queueConflict(writer("b2"), [reader("r1")])?.jobId, "r1", "a builder queued after readers waits for them");
  // A reader lets an older queued change of its folder go first, so readers that keep coming never hold back a fix round.
  const queued = [{ ...writer("fix"), sequence: 5n }];
  assert.equal(olderChange({ ...reader("late"), sequence: 9n }, queued), "fix");
  assert.equal(olderChange({ ...reader("early"), sequence: 3n }, queued), null, "a reader queued before it does not wait for it");
  assert.equal(olderChange({ ...reader("other"), deviceId: "laptop", sequence: 9n }, queued), null, "another computer's folder");
  assert.equal(olderChange({ ...writer("w"), sequence: 9n }, queued), null, "a writer already waits through the conflict");
  assert.match(queueWaitReason({ candidate: { ...reader("late"), sequence: 9n }, active: [reader("r1")], limit: 3, paused: false, queued: queued.map((row) => ({ ...row, title: "Fix round" })) })!, /^It reads the folder that changes first in “Fix round”/);
  // The keys: a read-only run with no worktree of its own reads; anything else holds the folder as before.
  assert.deepEqual(readOnlyKeys(["dir:/work/app", "label:app", "chain:x"], "review", {}), ["read:/work/app", "read-label:app", "chain:x"]);
  assert.deepEqual(readOnlyKeys(["dir:/work/app"], "auto", {}), ["dir:/work/app"]);
  assert.deepEqual(readOnlyKeys(["dir:/w/t"], "review", { role: { id: "r", slug: "r", name: "R", leadTaskId: "l", worktree: { name: "team-a-b", branch: "team/r-b" } } }), ["dir:/w/t"]);
});

test("a reader waits for an older change only when it stands before the reader once each session's own order counts, so no wait goes round in a circle", () => {
  const reader = (id: string, sequence: bigint, rank: bigint) => ({ ...job({ id, resourceKeys: ["read:/work/app"] }), sequence, rank });
  const writer = (id: string, sequence: bigint, rank: bigint) => ({ ...job({ id, resourceKeys: ["dir:/work/app"] }), sequence, rank });
  // One session: the person steered a newer read-only run ahead of its older change. The change waits for the reader through
  // the session's queue, so the reader must not wait for the change: both stand at the change's place (sessions.ts `queueRank`).
  assert.equal(olderChange(reader("r", 9n, 5n), [writer("w", 5n, 5n)]), null);
  // Two sessions, each with a reader steered ahead of its own older change: the reader whose session holds the oldest change
  // goes first, the other reader waits for that change, and nothing waits on anything that waits on it.
  const r1 = reader("r1", 10n, 3n);
  const w1 = writer("w1", 3n, 3n);
  const x = reader("x", 8n, 5n);
  const w2 = writer("w2", 5n, 5n);
  assert.equal(olderChange(r1, [w1, w2]), null, "r1 stands at w1's place, before w2");
  assert.equal(olderChange(x, [w1, w2]), "w1", "x waits for the older change of the other session");
  // Without a session order (`rank` unset) the queue's own order decides, as before.
  assert.equal(olderChange({ ...reader("late", 9n, 9n), rank: undefined }, [{ ...writer("fix", 5n, 5n), rank: undefined }]), "fix");
});
