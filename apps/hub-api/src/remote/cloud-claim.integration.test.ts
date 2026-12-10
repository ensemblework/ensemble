/**
 * A cloud run a computer cannot read (docs/43, docs/25 §4.5): a claim whose `cloud` is present but does not parse (a
 * newer server's shape) is refused and reported back to the web as failed, with why, and never run here instead.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createHttpHarness } from "../test/http.js";

const h = await createHttpHarness();
after(() => h.close());
const db = h.prisma;
const { env } = await import("../config.js");
const { acceptClaimed, CLOUD_UNREADABLE } = await import("./accept.js");

test("a claim whose cloud part this computer cannot read is refused and reported, never run here", async () => {
  await db.user.upsert({ where: { id: env.ENSEMBLE_DEV_USER_ID }, create: { id: env.ENSEMBLE_DEV_USER_ID, email: `local-${Date.now()}@ensemble.test`, name: "Local" }, update: {} });
  const completed: Array<{ id: string; outcome: string; summary: string }> = [];
  const client = { complete: async (id: string, _lease: string, body: { outcome: string; summary: string }) => void completed.push({ id, ...body }) } as never;
  const app = { prisma: db, log: { warn: () => undefined } } as never;
  const claim = (id: string, cloud: unknown) =>
    ({ id, protocol: 10, leaseToken: `lease-${id}`, leaseUntil: new Date(Date.now() + 60_000).toISOString(), taskId: id, attachments: [], title: "Fix the login bug", kind: "code", instructions: "Fix it.", delivery: "local", task: { title: "Fix the login bug", description: "" }, provider: "codex", model: "default", cloud }) as never;

  for (const [id, cloud] of [
    ["hosted-a", { agent: "codex", skills: [{ name: "N".repeat(300), text: "Too long a name." }] }],
    ["hosted-b", { agent: "codex", future: true }],
    ["hosted-c", { agent: "nowhere" }],
  ] as const) {
    const before = await db.workspaceJob.count({ where: { status: { in: ["queued", "running", "claimed"] } } });
    const held = await acceptClaimed(app, client, claim(id, cloud));
    assert.deepEqual([held.phase, held.refusal?.code], ["done", "CLOUD_UNREADABLE"], id);
    assert.deepEqual(completed.at(-1), { id, outcome: "failed", summary: CLOUD_UNREADABLE, results: [] }, "the web hears why");
    const local = await db.workspaceJob.findUniqueOrThrow({ where: { id: held.localJobId! } });
    assert.deepEqual([local.status, local.error], ["failed", CLOUD_UNREADABLE], "kept here as a refusal");
    assert.equal(await db.workspaceJob.count({ where: { status: { in: ["queued", "running", "claimed"] } } }), before, "nothing queued to run here");
  }
});
