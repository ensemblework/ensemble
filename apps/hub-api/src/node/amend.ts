/**
 * An owner's change reaching running work (docs/35 §6.4). After node_plan_revise records the change
 * (node/plans.ts revisePlan, missions-core.ts `amendSteps`), each step that is working gets its packet's
 * next version, with the owner's words under "Owner's change", and that text goes into the step's own
 * coding session as an amendment (node/sessions.ts delivery `amend`): the agent reads it as soon as its
 * current turn ends, in the same conversation, and reports once with the change in. A step with no
 * session to send it to (its node works in its own turn, or its run has not reached a session yet) is
 * done again with the new packet when its attempt ends (missions-core.ts `redoAmended`); either way it
 * never ends blocked because of the change.
 */
import type { FastifyInstance } from "fastify";
import { envFor, noteTold, packetWho } from "./dispatch.js";
import { amendSteered } from "./missions-core.js";
import { amendmentText, compilePacket } from "./packet.js";
import { loadPlan, mutateMission, packetOrigin, stepProgress, storeStepPacket } from "./plans.js";
import { SendInput, sendToSession } from "./sessions.js";
import { stopJob } from "../workspace/worker.js";
import { updateMessageData } from "./store.js";

/** Stops a message sent into a session too late, and quiets its run card so its end wakes nobody. */
async function takeBack(app: FastifyInstance, userId: string, jobId: string): Promise<void> {
  const run = await app.prisma.nodeRun.findUnique({ where: { jobId }, select: { messageId: true } });
  const card = run?.messageId ? await app.prisma.nodeMessage.findUnique({ where: { id: run.messageId } }) : null;
  if (card) await updateMessageData(app.prisma, card, { quiet: "replaced" });
  await stopJob(app, userId, jobId).catch((error: unknown) => app.log.warn({ err: error instanceof Error ? error.message : String(error), jobId }, "Could not take back an owner's change sent too late"));
}

/** Sends the owner's change into each working step's session; returns the steps it reached now and those done again later. */
export async function steerAmended(app: FastifyInstance, planId: string, stepIds: readonly string[]): Promise<{ steered: string[]; later: string[] }> {
  const prisma = app.prisma;
  const steered: string[] = [];
  const later: string[] = [];
  const plan = await loadPlan(prisma, planId);
  if (!plan) return { steered, later: [...stepIds] };
  for (const id of stepIds) {
    const step = plan.data.steps.find((row) => row.id === id);
    const current = step?.attempts.find((row) => row.n === step.attempt);
    if (!step || step.status !== "working" || !current?.amended || current.amended.steered) continue;
    try {
      const run = await prisma.nodeRun.findFirst({
        where: { planId, planStep: id, sessionId: { not: null }, reportedAt: null, ...(step.startedAt ? { createdAt: { gte: new Date(step.startedAt) } } : {}) },
        orderBy: { createdAt: "desc" },
      });
      const node = run ? await prisma.nodeAgent.findUnique({ where: { id: step.nodeId } }) : null;
      const who = node && node.status === "active" ? await packetWho(prisma, plan.data, step) : null;
      const env = node && who ? await envFor(app, node, plan.message.roomId, planId, id) : null;
      if (!run?.sessionId || !who || !env) {
        later.push(id);
        continue;
      }
      // The attempt's next packet version: what changed since the one it works from, and the owner's words.
      const packet = await storeStepPacket(
        prisma,
        planId,
        id,
        step.attempt,
        "amend",
        (previous, registry, mission) => {
          const compiled = compilePacket(plan.data, step, "amend", { ...who, ...packetOrigin(mission), sessionId: run.sessionId, previous, artifacts: registry });
          return { header: compiled.header, title: compiled.title, prompt: compiled.prompt };
        },
        { force: true },
      );
      if (!packet) continue;
      const prompt = amendmentText(packet.header);
      const sent = await sendToSession(env, SendInput.parse({ session: run.sessionId, prompt, title: "Your owner's change", delivery: "amend" }));
      const jobId = typeof sent.data.jobId === "string" ? sent.data.jobId : null;
      if (!jobId) {
        later.push(id);
        continue;
      }
      await noteTold(prisma, jobId, prompt);
      const marked = await mutateMission({ prisma, app }, planId, (draft) => (amendSteered(draft, id, step.attempt, jobId) ? undefined : false), { settle: false });
      if (marked?.changed) {
        steered.push(id);
        await stepProgress(prisma, planId, id, "Your owner's change was sent into its session.");
      } else if (jobId !== run.jobId) {
        // The attempt moved on while the change was on its way (its run ended, it was redone or took the change):
        // the message queued in the session is taken back, so it never reports onto the next attempt.
        await takeBack(app, plan.mission.userId, jobId);
      }
    } catch (error) {
      app.log.warn({ err: error instanceof Error ? error.message : String(error), planId, stepId: id }, "Could not send the owner's change into a step's session; the step is done again with it when its attempt ends");
      later.push(id);
    }
  }
  return { steered, later };
}
