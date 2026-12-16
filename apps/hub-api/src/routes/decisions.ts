import { installEditorHook } from "../workspace/editor-hooks.js";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { AgentDecision, Prisma, PrismaClient } from "@prisma/client";
import { requireBrowserSession } from "../bridge/auth.js";
import { publicApiUrl } from "../connectors/oauth.js";
import { publishDevice } from "../devices/publish.js";
import { canAnswerDecision, closedRefusal, closeEndedWork, closeStaleRunDecisions, decideOnce, decisionBus, ENDED_WITH_WORK, expireStale, matchingRule, normalize, publicDecision, waitFor, type Source } from "../lib/decisions.js";
import { appendLedger } from "../lib/ledger.js";
import { sseHub } from "../lib/sse.js";
import { resolveWorkFolder, within, workspaceRoot } from "../workspace/guard.js";
import { OUTSIDE_READ_TOOL, OUTSIDE_TOOL, RUN_RULE_SOURCE } from "../workspace/tools.js";
import { PATH_RULE_SOURCE, PATH_RULE_TOOL } from "../workspace/trust.js";
import { trustChanged } from "../workspace/trust-share.js";
import { handoffFor } from "../workspace/handoff.js";
import { hookScriptPath } from "../workspace/engines/registry.js";
import { actorFor } from "../sharing/context.js";
import { ownsOpenSpace } from "../lib/auth.js";
import { takesRunAnswer } from "../remote/policy.js";
import { ownerAnswering, recoverRunDecisions, settleRunDecisionCards } from "../node/run-decisions.js";
import { NODE_TOOL_DECISION, settleComputerCards } from "../node/device-tool-decisions.js";
import { decisionOrigins, hubDecisionRows, ownerOnlyDecisionsWhere, withoutHiddenNodeRequests } from "../node/needs-me.js";
import { decidedForYou, forgetAsk, startAskTimers } from "../workspace/ask-timers.js";

// In the repository, or copied into the packaged sidecar (scripts/assemble-desktop-sidecar.mjs).
const HOOK_SCRIPT = hookScriptPath();

const Decide = z.object({
  decision: z.enum(["allow", "deny"]),
  scope: z.enum(["once", "session", "always"]).default("once"),
  reason: z.string().max(500).optional(),
  /** The person confirmed a risky allow (a push, a path outside the folder, trusting a folder). */
  confirmed: z.boolean().optional(),
});

/**
 * An answer. `auto` is Ensemble's own, to a question nobody answered in time (workspace/ask-timers.ts):
 * once, saved as Decided for you, never a rule. Only the system gives it; the decide route cannot.
 */
export type Answer = Omit<z.infer<typeof Decide>, "scope"> & { scope: z.infer<typeof Decide>["scope"] | "auto" };

/**
 * The one way a Needs me card is answered, from the Mac or from a phone answer
 * the Mac has already accepted. The first answer to leave `pending` wins (a
 * compare-and-set), so the web, a phone and the CLI never both apply one; a
 * request whose run ended is refused and nothing changes.
 */
export async function applyAnswer(
  app: FastifyInstance,
  userId: string,
  id: string,
  body: Answer,
  actor: "me" | "system",
) {
  const { prisma } = app;
  const row = await prisma.agentDecision.findFirst({ where: { id, userId } });
  if (!row) throw new AnswerError(404, "Decision not found.");
  // A request still pending after its run ended (asked before requests closed with their run) closes now.
  if (row.status === "pending" && row.source === "ensemble" && row.sessionId && (await closeEndedWork(prisma, [row.sessionId]))) {
    decisionBus.emit(id);
    sseHub.publish(userId, { event: "decision", data: { id, status: "expired" } });
    throw new AnswerError(409, ENDED_WITH_WORK);
  }
  if (row.status !== "pending") throw new AnswerError(409, closedRefusal(row));
  const auto = body.scope === "auto";
  if (auto && (actor !== "system" || row.event !== "question")) throw new AnswerError(400, "Only Ensemble answers a question for you, when nobody did.");
  const detail = (row.detail ?? {}) as { deviceId?: unknown; command?: string | null; tier?: unknown; deviceName?: unknown; options?: unknown; runnerAccountId?: unknown; allowCustom?: unknown; confirm?: unknown };
  // What a computer asks to be confirmed, or answered only on itself, Ensemble never answers for the person.
  if (auto && (detail.confirm === true || detail.tier === "run_branch_push" || detail.tier === "high_risk")) throw new AnswerError(400, "This question waits for the person's own answer.");
  const deviceId = typeof detail.deviceId === "string" && detail.deviceId.length > 0 ? detail.deviceId : null;
  // In a shared space: a run's question is answered by the person whose computer runs it;
  // anything else (editor hooks, hosted runs) by the space's owner. Others only see it.
  const runner = typeof detail.runnerAccountId === "string" && detail.runnerAccountId ? detail.runnerAccountId : null;
  const me = actorFor(userId);
  if (!auto && (runner ? me !== runner : me !== null)) {
    const who = runner ? await prisma.user.findUnique({ where: { id: runner }, select: { name: true } }) : null;
    const first = who?.name.trim().split(/\s+/)[0];
    throw new AnswerError(403, runner ? `Only ${first || "the person running it"} can answer this. It runs on their computer.` : "Only the space's owner can answer this.");
  }
  let scope = body.scope;
  let reason = body.reason;
  if (deviceId) {
    if ((detail.tier === "run_branch_push" || detail.tier === "high_risk") && actor === "me") {
      // That computer answers this kind only on itself ("Accept approvals from the web" is off there).
      const name = typeof detail.deviceName === "string" && detail.deviceName.trim() ? detail.deviceName.trim() : "your computer";
      throw new AnswerError(403, `Approve this on ${name}.`);
    }
    if (detail.confirm === true && body.decision === "allow" && actor === "me" && body.confirmed !== true) {
      throw new AnswerError(400, "Confirm this before allowing it.");
    }
    // "For this run" on a permission becomes a rule of that run on the computer (remote/policy.ts `judgeAnswer`), when its Ensemble takes one.
    const forRun = body.scope === "session" && takesRunAnswer(row) && (await takesRunAnswers(prisma, deviceId));
    if (body.scope === "session" && takesRunAnswer(row) && !forRun) {
      const name = typeof detail.deviceName === "string" && detail.deviceName.trim() ? detail.deviceName.trim() : "that computer";
      throw new AnswerError(400, `Update Ensemble on ${name} to allow this for the whole run from here. Allow once works now.`);
    }
    if (body.scope !== "once" && !auto && !forRun) throw new AnswerError(400, "A phone answer is once only. Change trust on your computer.");
    const offered = offeredOptions(detail.options);
    const picked = typeof body.reason === "string" && body.reason.length > 0 ? body.reason : null;
    if (row.event !== "question" && picked) throw new AnswerError(400, "A permission answer cannot include a note.");
    if (picked !== null && !offered.includes(picked) && !(row.event === "question" && detail.allowCustom === true)) throw new AnswerError(400, "Pick one of the offered answers.");
    if (body.decision === "allow" && offered.length > 0 && picked === null) throw new AnswerError(400, "Pick one of the offered answers.");
    scope = forRun ? "session" : auto ? "auto" : "once";
    reason = picked ?? undefined;
  }
  // Checked before the answer is taken; saved only by the answer that wins.
  const rule = !deviceId && row.source === "ensemble" ? await ensembleRule(userId, row, body) : null;
  // A node run's card in the chat says its owner answered (node/run-decisions.ts), wherever they did.
  const answering = ownerAnswering(id);
  let decided: { updated: AgentDecision; trusted: boolean } | null;
  try {
    decided = await prisma.$transaction(async (tx) => {
      const now = new Date();
      const updated = await decideOnce(tx, id, {
        status: "decided",
        decision: body.decision,
        scope,
        reason: deviceId ? (reason ?? null) : body.reason,
        decidedAt: now,
        ...(auto ? { autoDecidedAt: now, autoChoice: body.decision === "allow" ? (body.reason ?? null) : null } : {}),
      });
      if (!updated) return null;
      const trusted = rule ? await saveRule(tx, rule) : false;
      if (!deviceId && body.scope !== "once" && !auto && row.source !== "ensemble") {
        const command = (row.detail as { command?: string | null }).command ?? null;
        await tx.decisionRule.create({
          data: {
            userId,
            source: row.source,
            toolName: row.toolName,
            pattern: command ?? "*",
            decision: body.decision,
            sessionId: body.scope === "session" ? row.sessionId : null,
          },
        });
      }
      return { updated, trusted };
    });
    if (decided) await settleRunDecisionCards(app, decided.updated, auto ? "ensemble" : "owner").catch((error: unknown) => app.log.warn({ err: error, decisionId: id }, "could not update a run's question in the chat"));
    // A node's computer card says the answer at once, wherever it was given (its node hears it as before).
    if (decided && decided.updated.toolName === NODE_TOOL_DECISION) await settleComputerCards(app, decided.updated).catch((error: unknown) => app.log.warn({ err: error, decisionId: id }, "could not update a computer card in the chat"));
  } finally {
    answering();
  }
  if (!decided) {
    const now = await prisma.agentDecision.findUnique({ where: { id } });
    throw new AnswerError(409, now ? closedRefusal(now) : "Decision not found.");
  }
  const { updated } = decided;
  forgetAsk(id);
  if (decided.trusted) trustChanged(app.prisma, app.log);
  decisionBus.emit(id);
  if (deviceId) {
    // A computer takes Ensemble's own answer as a one-time answer, marked `auto` so the agent hears it was not the person's (remote/policy.ts `judgeAnswer`).
    publishDevice(deviceId, "decision.answered", id, { decision: body.decision, scope: auto ? "once" : scope, reason: updated.reason, ...(auto ? { auto: true } : {}) });
  }
  await appendLedger({
    userId,
    actor,
    action: auto ? "decision.auto" : `decision.${body.decision}`,
    payload: auto
      ? { source: row.source, tool: row.toolName, title: row.title, scope, picked: updated.autoChoice, recommendedByAgent: row.recommendedByAgent }
      : { source: row.source, tool: row.toolName, title: row.title, scope, via: actor === "system" ? "remote" : "mac" },
  });
  sseHub.publish(userId, { event: "decision", data: decisionFrame(updated), ownerOnly: updated.source !== "ensemble" });
  return updated;
}

const Ask = z.object({
  source: z.enum(["cursor", "claude", "copilot", "codex", "other"]),
  event: z.string().min(1).max(60),
  payload: z.record(z.string(), z.unknown()),
  /** How long the hook will hold the tool call open. */
  waitSeconds: z.number().int().min(5).max(3600).default(600),
});

const Activity = z.object({
  source: z.enum(["cursor", "claude", "copilot", "codex", "other"]),
  event: z.string().min(1).max(60),
  payload: z.record(z.string(), z.unknown()),
});

/** Events after which nothing from that session's earlier turn can still be waiting on the person. */
const SESSION_TURN_EVENTS = new Set(["Stop", "stop", "SessionEnd", "sessionEnd", "UserPromptSubmit", "userPromptSubmitted", "beforeSubmitPrompt"]);

/** A tool call that ran (or failed) is the one a pending card asked about: same tool, same input. */
function sameCall(row: { toolName: string; event: string; detail: unknown }, call: { toolName: string; detail: Record<string, unknown> }): boolean {
  if (row.toolName !== call.toolName) return false;
  // One card per question: the tool ran once all of them were answered.
  if (row.event === "question") return true;
  const asked = (row.detail as { input?: unknown } | null)?.input;
  return JSON.stringify(asked ?? {}) === JSON.stringify(call.detail.input ?? {});
}

/** What the live stream carries: enough for a toast, and who may answer it. */
function decisionFrame(row: { id: string; status: string; title: string; source: string; detail: unknown }) {
  const detail = row.detail && typeof row.detail === "object" ? (row.detail as { runnerAccountId?: unknown }) : {};
  return { id: row.id, status: row.status, title: row.title, source: row.source, runnerAccountId: typeof detail.runnerAccountId === "string" ? detail.runnerAccountId : null };
}

export async function decisionRoutes(app: FastifyInstance): Promise<void> {
  const { prisma } = app;
  // Questions nobody answered are answered on time by this app (workspace/ask-timers.ts).
  startAskTimers(app);

  // A node run's questions waiting in its chat are followed again after a restart (node/run-decisions.ts).
  if (process.env.ENSEMBLE_DESKTOP !== "1") {
    app.addHook("onReady", async () => {
      await recoverRunDecisions(app).catch((error: unknown) => app.log.warn({ err: error }, "could not resume run questions in node chats"));
    });
  }

  /** Called by the hook script. Answers at once when a rule matches; otherwise opens a card. */
  app.post("/api/decisions", async (request, reply) => {
    const body = Ask.parse(request.body);
    const call = normalize(body.source as Source, body.event, body.payload);
    // A hook installed globally must leave unrelated editor sessions in the editor.
    const handoff = await handoffFor(prisma, request.userId, call);
    if (!handoff) {
      return { id: null, status: "skipped", reason: "Not a task Ensemble opened, so the tool asks you itself." };
    }
    if (handoff) call.detail = { ...call.detail, handoffId: handoff.id, taskId: handoff.taskId };
    const rule = await matchingRule(request.userId, call);
    if (rule) {
      await appendLedger({
        userId: request.userId,
        actor: "system",
        action: `decision.rule.${rule.decision}`,
        payload: { source: call.source, tool: call.toolName, command: call.command, rule: rule.id },
      });
      return { id: null, status: "decided", decision: rule.decision, reason: `Matched your "${rule.sessionId ? "this session" : "always"}" rule.` };
    }
    const row = await prisma.agentDecision.create({
      data: {
        userId: request.userId,
        source: call.source,
        event: call.event,
        toolName: call.toolName,
        title: call.title,
        detail: { ...call.detail, command: call.command } as never,
        sessionId: call.sessionId,
        cwd: call.cwd,
        expiresAt: new Date(Date.now() + body.waitSeconds * 1000),
      },
    });
    await prisma.notification.create({
      data: { userId: request.userId, kind: "decision", title: `${label(call.source)} is waiting: ${call.title}`, body: call.cwd ?? "", subject: `decision:${row.id}`, urgent: true, url: "/needs-me" },
    });
    // From the owner's own editors: their commands and folders, never shown to people they share with.
    sseHub.publish(request.userId, { event: "decision", data: decisionFrame(row), ownerOnly: true });
    return reply.code(202).send({ id: row.id, status: "pending" });
  });

  /**
   * What happened in the tool's own session, from its other hooks: the prompt that names a hand-off
   * (links the session), a tool that ran or failed, a turn that ended. A card still pending for a
   * call the person already answered in the tool is closed as answered there, and the hook that
   * was waiting on it lets go.
   */
  app.post("/api/decisions/activity", async (request) => {
    const body = Activity.parse(request.body);
    const call = normalize(body.source as Source, body.event, body.payload);
    const prompt = typeof body.payload.prompt === "string" ? body.payload.prompt : null;
    const handoff = await handoffFor(prisma, request.userId, call, prompt);
    let settled = 0;
    if (call.sessionId) {
      const pending = await prisma.agentDecision.findMany({ where: { userId: request.userId, sessionId: call.sessionId, source: call.source, status: "pending" } });
      const done = SESSION_TURN_EVENTS.has(call.event) ? pending : pending.filter((row) => sameCall(row, call));
      if (done.length) {
        const where = { id: { in: done.map((row) => row.id) }, status: "pending" };
        settled = (await prisma.agentDecision.updateMany({ where, data: { status: "settled", reason: `Answered in ${label(call.source)}.`, decidedAt: new Date() } })).count;
        for (const row of done) {
          decisionBus.emit(row.id);
          sseHub.publish(request.userId, { event: "decision", data: { id: row.id, status: "settled" }, ownerOnly: true });
        }
      }
    }
    if (handoff) {
      const ended = call.event === "Stop" || call.event === "stop" || call.event === "SessionEnd";
      const summary = typeof body.payload.last_assistant_message === "string" ? body.payload.last_assistant_message.slice(0, 4000) : null;
      const status = ended ? "finished" : call.event === "UserPromptSubmit" || call.event === "beforeSubmitPrompt" ? "open" : handoff.status;
      if (status !== handoff.status || summary) {
        await prisma.agentHandoff.update({ where: { id: handoff.id }, data: { status, ...(summary ? { summary } : {}) } });
        sseHub.publish(request.userId, { event: "task", data: { id: handoff.taskId, action: "handoff" } });
      }
    }
    return { linked: Boolean(handoff), settled };
  });

  /** Long poll. The hook calls this until the status leaves pending or it gives up. */
  app.get("/api/decisions/:id/wait", async (request, reply) => {
    const { id } = request.params as { id: string };
    const { timeout } = z.object({ timeout: z.coerce.number().int().min(1).max(55).default(25) }).parse(request.query);
    const owned = await prisma.agentDecision.findFirst({ where: { id, userId: request.userId }, select: { id: true } });
    if (!owned) return reply.code(404).send({ error: "Decision not found." });
    const row = await waitFor(id, timeout * 1000);
    if (row && row.status === "pending" && row.expiresAt < new Date()) {
      const closed = await prisma.agentDecision.updateMany({ where: { id, status: "pending" }, data: { status: "expired" } });
      if (closed.count) sseHub.publish(request.userId, { event: "decision", data: { id, status: "expired" }, ownerOnly: row.source !== "ensemble" });
      return publicDecision((await prisma.agentDecision.findUnique({ where: { id } }))!);
    }
    return publicDecision(row!);
  });

  /** The hook gave up (its own timeout, or the editor cancelled the tool call). */
  app.post("/api/decisions/:id/cancel", async (request, reply) => {
    const { id } = request.params as { id: string };
    const found = await prisma.agentDecision.findFirst({ where: { id, userId: request.userId }, select: { id: true } });
    if (!found) return reply.code(404).send({ error: "Decision not found." });
    await prisma.agentDecision.updateMany({ where: { id, userId: request.userId, status: "pending" }, data: { status: "expired" } });
    sseHub.publish(request.userId, { event: "decision", data: { id, status: "expired" } });
    return reply.code(204).send();
  });

  /**
   * Requests waiting for this person. `surface=hub` (the Hub's Needs me): every ask from the moment it is asked
   * (its alert may wait while the person is in its chat), and each run's request names its session, each node's computer-tool question its node and computer, with a link
   * to its card in the Node chat (`origin`, node/needs-me.ts).
   * `status=auto`: Needs me's Decided for you, the questions Ensemble answered because nobody did, each
   * with a `link` to its thread, run or task, among the screens this person has (workspace/ask-timers.ts).
   */
  app.get("/api/decisions", async (request) => {
    const { status, surface } = z.object({ status: z.enum(["pending", "recent", "auto"]).default("pending"), surface: z.enum(["hub"]).optional() }).parse(request.query);
    if (status === "auto") {
      const rows = await decidedForYou(prisma, request.userId, request.modules);
      const origins = surface === "hub" && ownsOpenSpace(request) ? await decisionOrigins(prisma, request.userId, rows) : null;
      return { decisions: rows.map(({ link, ...row }) => ({ ...publicDecision(row), link, ...(origins ? { origin: origins.get(row.id) ?? null } : {}) })) };
    }
    await expireStale(request.userId);
    await closeStaleRunDecisions(prisma, request.userId);
    const hub = surface === "hub";
    // The Hub's Needs me reads the rows its count reads (node/needs-me.ts), so the two agree.
    const rows = hub && status === "pending" ? await hubDecisionRows(prisma, request.userId) : await prisma.agentDecision.findMany({
      where: {
        userId: request.userId,
        // People a space is shared with see its runs' questions, not the owner's own editors.
        ...(ownsOpenSpace(request) ? {} : { source: "ensemble" }),
        ...(status === "pending" ? { status: "pending" } : { requestedAt: { gte: new Date(Date.now() - 7 * 86_400_000) } }),
        // A node's computer-tool questions are its owner's alone (node/needs-me.ts).
        ...ownerOnlyDecisionsWhere(request.userId),
      },
      orderBy: { requestedAt: status === "pending" ? "asc" : "desc" },
      take: 100,
    });
    // A node's requests stay in the Node chat when the account turned that on (node/needs-me.ts).
    const shown = hub && status !== "pending" ? await withoutHiddenNodeRequests(prisma, request.userId, rows) : rows;
    // The Hub names the session that asks: its agent, folder and computer, and the node it works for.
    const origins = hub && ownsOpenSpace(request) ? await decisionOrigins(prisma, request.userId, shown) : null;
    return { decisions: shown.map((row) => ({ ...publicDecision(row), ...(origins ? { origin: origins.get(row.id) ?? null } : {}) })) };
  });

  app.post("/api/decisions/:id/decide", async (request) => {
    const { id } = request.params as { id: string };
    const body = Decide.parse(request.body);
    const updated = await applyAnswer(app, request.userId, id, body, "me");
    return { decision: publicDecision(updated) };
  });

  /** Seen: a question Ensemble answered leaves Needs me's Decided for you. Whoever could have answered it may. */
  app.post("/api/decisions/:id/dismiss", async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = await prisma.agentDecision.findFirst({ where: { id, userId: request.userId, autoDecidedAt: { not: null } } });
    if (!row || !canAnswerDecision(row)) return reply.code(404).send({ error: "Decision not found." });
    if (!row.autoDismissedAt) await prisma.agentDecision.updateMany({ where: { id, autoDismissedAt: null }, data: { autoDismissedAt: new Date() } });
    sseHub.publish(request.userId, { event: "decision", data: { id, status: row.status } });
    return reply.code(204).send();
  });

  /** Connection state for Settings; installation runs on the local runtime. */
  app.get("/api/editors/setup", async () => ({
    node: process.execPath,
    script: HOOK_SCRIPT,
    apiUrl: publicApiUrl(),
    /** This runtime is on the person's computer, so it can connect a tool itself. */
    local: process.env.ENSEMBLE_DESKTOP === "1",
    connected: process.env.ENSEMBLE_DESKTOP === "1" ? await connectedTargets() : [],
  }));

  /**
   * On the person's computer: installs (or removes) Ensemble's hook in one tool, signed in with a
   * `hooks` key that can only ask, never answer. The key is made once and reused.
   */
  app.post("/api/editors/connect", async (request, reply) => {
    requireBrowserSession(request);
    if (process.env.ENSEMBLE_DESKTOP !== "1") {
      return reply.code(409).send({ error: "Connect a tool from Ensemble on the computer it runs on (the desktop app, or `ensemble` there)." });
    }
    const body = z.object({ target: z.enum(["claude", "codex", "copilot-cli", "cursor"]), remove: z.boolean().default(false) }).parse(request.body);
    const message = await installEditorHook(prisma, request.userId, body.target, { remove: body.remove });
    return { ok: true, message, connected: await connectedTargets() };
  });

  app.get("/api/decision-rules", async (request) => ({
    rules: await prisma.decisionRule.findMany({ where: { userId: request.userId }, orderBy: { createdAt: "desc" } }),
  }));

  app.delete("/api/decision-rules/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = await prisma.decisionRule.deleteMany({ where: { id, userId: request.userId } });
    if (!result.count) return reply.code(404).send({ error: "Rule not found." });
    return reply.code(204).send();
  });
}

class AnswerError extends Error {
  readonly expose = true;
  readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "AnswerError";
    this.statusCode = statusCode;
  }
}

type PlannedRule = { data: Prisma.DecisionRuleUncheckedCreateInput; folder: boolean };

/**
 * The rule an Ensemble job's answer saves, checked before the answer is taken. "For this run" is a
 * rule only this job reads. "Always" trusts the job's folder, and only a folder `resolveWorkFolder`
 * accepts; it never turns a command or a path into a folder rule. A push and a path outside the
 * folder are confirmed each time.
 */
async function ensembleRule(
  userId: string,
  row: { toolName: string; sessionId: string | null; cwd: string | null; event: string; detail: unknown },
  body: Pick<Answer, "decision" | "scope">,
): Promise<PlannedRule | null> {
  if (row.event === "question" || body.scope === "once" || body.scope === "auto") return null;
  if (row.toolName === "git push") throw new AnswerError(400, "A push is confirmed each time. Choose Allow once.");
  if (row.toolName.startsWith("program:") && body.scope === "always") throw new AnswerError(400, "A program that changes the computer is allowed once or for this run, never always.");
  if ((row.toolName === OUTSIDE_TOOL || row.toolName === OUTSIDE_READ_TOOL) && body.scope === "always") {
    throw new AnswerError(400, "A folder outside the run's is allowed for this run, not always.");
  }
  const command = (row.detail as { command?: string | null }).command ?? "*";
  if (body.scope === "session" || body.decision === "deny") {
    if (!row.sessionId) throw new AnswerError(400, "This request did not come from a run.");
    return { data: { userId, source: RUN_RULE_SOURCE, toolName: row.toolName, pattern: command, decision: body.decision, sessionId: row.sessionId }, folder: false };
  }
  if (!row.cwd) throw new AnswerError(400, "This request has no folder to trust.");
  const base = await workspaceRoot();
  const folder = within(base, row.cwd) ? row.cwd : await resolveWorkFolder(row.cwd);
  return { data: { userId, source: PATH_RULE_SOURCE, toolName: PATH_RULE_TOOL, pattern: folder, decision: "allow", sessionId: null }, folder: true };
}

/** Saves the winning answer's rule. True when it trusted a folder that was not trusted yet. */
async function saveRule(tx: Prisma.TransactionClient, rule: PlannedRule): Promise<boolean> {
  if (rule.folder) {
    const { userId, source, toolName, pattern } = rule.data;
    if (await tx.decisionRule.findFirst({ where: { userId, source, toolName, pattern, decision: "allow", sessionId: null } })) return false;
  }
  await tx.decisionRule.create({ data: rule.data });
  return rule.folder;
}

/** The tools whose user-level hook file already runs Ensemble's hook. */
async function connectedTargets(): Promise<string[]> {
  const hooks = (await import(pathToFileURL(HOOK_SCRIPT).href)) as { hookFile: (target: string) => string };
  const found: string[] = [];
  for (const target of ["claude", "codex", "copilot-cli", "cursor"]) {
    const text = await readFile(hooks.hookFile(target), "utf8").catch(() => "");
    if (text.includes("ensemble-hook.mjs")) found.push(target);
  }
  return found;
}

/** Strings the computer offered. A device answer has to be one of these, exactly. */
function offeredOptions(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** Whether the computer's Ensemble keeps a permission answered "for this run" as a rule of the run (capabilities `runAnswers`). */
async function takesRunAnswers(prisma: PrismaClient, deviceId: string): Promise<boolean> {
  const device = await prisma.device.findUnique({ where: { id: deviceId }, select: { capabilities: true } });
  const runAnswers = (device?.capabilities as { runAnswers?: unknown } | null)?.runAnswers;
  return typeof runAnswers === "number" && runAnswers >= 1;
}

function label(source: string): string {
  return { cursor: "Cursor", claude: "Claude Code", copilot: "VS Code Copilot", codex: "Codex" }[source] ?? "An agent";
}
