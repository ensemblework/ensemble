import { claimQueuedJob } from "../workspace/queue-policy.js";
import { ensembleWebOn } from "../node/web-beta.js";
/**
 * Device routes from docs/25 §4.1. Shapes here are the contract the desktop
 * client codes against. A device token reaches only `/api/devices/self/*`,
 * and only the device that token belongs to.
 */
import { workContext } from "../context/graph/packet.js";
import { GraphError } from "../context/graph/neighbors.js";
import { answerContextTool, answerRunAction, isContextTool, isRunActionTool, isRunAppTool, jobToolsOff, type ContextToolName, type RunActionToolName } from "../workspace/context-tools.js";
import { backgroundJob, backgroundWaitMs } from "../node/routines.js";
import { cardUrl, runDecisionCard } from "../node/run-decisions.js";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Device, Prisma } from "@prisma/client";
import { requireBrowserOrPhone, requireBrowserSession } from "../bridge/auth.js";
import { placeAsk } from "../workspace/ask-timers.js";
import { isPaused } from "../lib/activity.js";
import { newApiToken, sha256 } from "../lib/auth.js";
import { keepsRunFileText, requireVerifiedUser } from "../lib/hosted-access.js";
import { decisionBus, deviceDecision, waitFor } from "../lib/decisions.js";
import { appendLedger } from "../lib/ledger.js";
import { loadSettings } from "../lib/settings.js";
import { decrypt } from "../lib/secrets.js";
import { PROVIDERS as MODEL_PROVIDERS } from "../runtime/credentials.js";
import { redactText } from "../lib/redact.js";
import { secretScopeOf } from "../lib/run-secrets.js";
import { sliceBytes } from "../lib/text.js";
import { sseHandler, sseHub } from "../lib/sse.js";
import {
  CLOUD_LEASE_MS,
  DEVICE_EVENT_KINDS,
  LEASE_MS,
  LEASE_REJECTED,
  LIVE_DEVICE_STATUSES,
  LOG_TRUNCATED,
  LOG_TRUNCATED_SEQ,
  MAX_CHUNK_BYTES,
  MAX_JOB_LOG_BYTES,
  deviceOnline,
  serverRunnerEnabled,
} from "./constants.js";
import { finishDeviceJob, type DeviceResult } from "./finish.js";
import { teamTaskStarted } from "../roles/team-assign.js";
import { deviceTakesSkillRefs, deviceVerifiesRuns, folderLabels, rejectPathLabels } from "./labels.js";
import { acceptanceChecksFor } from "../workspace/acceptance-checks.js";
import { parseCompletion } from "../workspace/completion.js";
import { createDevicePairing } from "./pairing.js";
import { publishBrowserDevice, publishDevice } from "./publish.js";
import { publishRuntimeStream } from "./revoke-notify.js";
import { runtimeConnected, runtimeDisconnected } from "../subscriptions/relay.js";
import { revokePairedDevice } from "./revoke.js";
import { codeTurnOf, contextTierOf, fastOf, outsideAccessOf, steerOf } from "../workspace/trust.js";
import { pullRequestOf } from "../workspace/pull-request.js";
import { resumeOf } from "../workspace/repeat.js";
import { reattachJob, resumeJob } from "./recover.js";
import { contextForPrompt } from "../connectors/items/index.js";
import { fileOriginal, filesOnTask, filesSection } from "../files/attached.js";
import { diagramIds, pageAgentText } from "../pages/agent-context.js";
import { pageMarkdown } from "../pages/markdown.js";
import { storeDeviceActivity } from "../lib/ai-activity.js";
import { ActivityPost, FileAnswer, MAX_UPLOADED_STEPS, missionOf, ObservedSettings, PAGE_HEADING, PROTOCOL, RunTotals, runtimeInstanceOf, SessionChoicePost, UPLOAD_FILE_BYTES, UPLOAD_FILES_MAX, UPLOAD_TOTAL_BYTES, UploadedFile, UploadedStep } from "../remote/contract.js";
import { stopsLeftovers } from "../workspace/engines/registry.js";
import { observedUpdate } from "../workspace/engines/observed.js";
import { claimedLinks, forkOf } from "../workspace/sessions.js";
import { folderPath, refusedPath } from "../workspace/folder-read.js";
import { storeAnswer } from "./file-relay.js";
import { endUnconfirmedStops } from "./settle.js";
import { CloudRunState, cloudEnded, cloudStatusLabel, computerStartsCloudRuns, hasModule, isCodeEngine, PageDocument } from "@ensemble/shared-types";
import { cloudClaim, cloudRequestOf } from "../cloud/request.js";
import { cloudDeviceRoutes } from "../cloud/routes.js";
import { nodeProjectBrief, projectBrief } from "../workspace/agent-projects.js";
import { codeTurnResultFrom, profileInstructionsOf } from "../workspace/code-turn.js";
import { runContextFrom } from "../workspace/run-context.js";
import { ownerSkills, packetSource } from "../workspace/turn-packet.js";
import { teamSpecOf } from "../roles/orchestration.js";
import { answerTeamTool, claimTeam, isTeamTool } from "../roles/team-run.js";
import { activeConfig } from "../workspace/session-choice/config.js";
import { factsOf } from "../workspace/session-choice/related.js";
import { recordChoiceOutcome } from "../workspace/session-choice/outcome.js";
import { pairingsOf } from "./earlier.js";
import { parseReport } from "../node/report.js";
import { evidenceRoutes } from "../evidence/routes.js";
import { nodeToolRoutes } from "./tool-runs.js";
import { nodeFileRoutes } from "../node/attachments.js";
import { pinReportedSealKey, sealKeyOnPairing, sealKeyView } from "../credentials/device-key.js";
import { liveRoutes } from "./live.js";
import { loginDeviceRoutes } from "./logins.js";
import { takeoverDeviceRoutes } from "./takeovers.js";
import { liveSessionDeviceRoutes } from "./live-sessions.js";
import { drainAssistantSessionDeletes } from "../assistant/delete-chat.js";
import { drainProjectDeletes } from "../workspace/project-delete.js";

const Register = z.object({
  code: z.string().trim().min(8).max(8),
  name: z.string().min(1).max(80),
  platform: z.enum(["macos", "linux", "windows"]),
  appVersion: z.string().max(40).optional(),
  capabilities: z.record(z.string(), z.unknown()).optional(),
});

const Heartbeat = z.object({
  runningJobIds: z.array(z.string().uuid()).max(100).default([]),
  appVersion: z.string().max(40).optional(),
  capabilities: z.record(z.string(), z.unknown()).optional(),
});

const Progress = z.object({
  leaseToken: z.string().min(1).max(200),
  status: z.enum(["running"]).optional(),
  progress: z.string().max(200).default(""),
  events: z
    .array(z.object({ kind: z.enum(DEVICE_EVENT_KINDS), data: z.record(z.string(), z.unknown()).optional() }))
    .max(50)
    .default([]),
  logs: z
    .object({
      seqFrom: z.number().int().min(0).max(LOG_TRUNCATED_SEQ - 1),
      seqTo: z.number().int().min(0),
      text: z.string().max(MAX_CHUNK_BYTES * 4),
    })
    .optional(),
  /** The run's steps that changed since the last post: tool calls, thinking, messages (previews). */
  steps: z.array(UploadedStep).max(60).default([]),
  /** What the engine reported the run goes with, when it changed (workspace/engines/observed.ts). */
  observed: ObservedSettings.optional(),
  /** A cloud run's state as its computer just read it from the agent's own cloud (docs/43). */
  cloud: CloudRunState.optional(),
});

const Ask = z.object({
  leaseToken: z.string().min(1).max(200),
  title: z.string().min(1).max(300),
  toolName: z.string().max(80).optional(),
  command: z.string().max(2000).optional(),
  options: z.array(z.string().max(200)).max(12).optional(),
  tier: z.enum(["ordinary", "run_branch_push", "high_risk"]).default("ordinary"),
  event: z.enum(["question", "permission"]).optional(),
  /** Risky (a push, a path outside the folder, trusting a folder): the web asks the person to confirm before allowing. */
  confirm: z.boolean().optional(),
  allowCustom: z.boolean().optional(),
  recommended: z.string().max(200).optional(),
  /** The agent itself marked `recommended` (not Ensemble's fallback, the first option); Ensemble may then pick it when nobody answers. */
  recommendedByAgent: z.boolean().optional(),
  /** A field of an agent's form: nobody answering cancels the form. */
  form: z.boolean().optional(),
});

const Close = z.object({ decision: z.enum(["allow", "deny", "expired"]), reason: z.string().max(500).nullish() });

function httpsResult(url: string): boolean {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

const Result = z.object({
  kind: z.enum(["pr", "commit", "branch"]),
  url: z.string().min(1).max(2000).refine(httpsResult, "Result links must be https."),
  sha: z.string().max(80).optional(),
});

const Files = z.object({ leaseToken: z.string().min(1).max(500), files: z.array(UploadedFile).max(25) });

const Complete = z.object({
  leaseToken: z.string().min(1).max(200),
  outcome: z.enum(["succeeded", "failed", "cancelled", "blocked"]),
  summary: z.string().max(20_000).default(""),
  results: z.array(Result).max(20).default([]),
  totals: RunTotals.optional(),
  /** The worker's own result (protocol 6), kept on the job when it is a valid StepReport (node/report.ts). */
  report: z.unknown().optional(),
  /** A Code tab turn's packet, skills, checks run again and handoff record (workspace/code-turn.ts `CodeTurnResult`). */
  codeTurn: z.unknown().optional(),
  /** Any other run's checks as the computer ran them again (workspace/completion.ts `CompletionSchema`, `capabilities.runVerification`). */
  completion: z.unknown().optional(),
  /** The run's context provenance (workspace/run-context.ts `RunContext`), read apart: one that does not fit is not kept, and the run still ends. */
  runContext: z.unknown().optional(),
});

function deviceJson(device: Device, now = Date.now()) {
  return {
    id: device.id,
    name: device.name,
    platform: device.platform,
    appVersion: device.appVersion,
    capabilities: device.capabilities,
    folders: folderLabels(device.capabilities),
    lastSeenAt: device.lastSeenAt?.toISOString() ?? null,
    createdAt: device.createdAt.toISOString(),
    online: device.revokedAt ? false : deviceOnline(device.lastSeenAt, now),
    revokedAt: device.revokedAt?.toISOString() ?? null,
    // The key the web encrypts secrets for (pinned at pairing) and its fingerprint, to compare on the computer (B12).
    ...sealKeyView(device),
  };
}

export async function ownDevice(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply): Promise<Device | null> {
  if (request.tokenScope !== "device" || !request.tokenId) {
    await reply.code(403).send({ error: "Only the paired computer can call this." });
    return null;
  }
  const device = await app.prisma.device.findUnique({ where: { tokenId: request.tokenId } });
  if (!device || device.revokedAt || device.userId !== request.userId) {
    await reply.code(401).send({ error: "This computer is no longer paired." });
    return null;
  }
  await requireVerifiedUser(device.userId);
  return device;
}

function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return null;
  if (typeof value === "string") return redactText(value).slice(0, 2000);
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redactValue(item, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value).slice(0, 30)) out[key] = redactValue(item, depth + 1);
    return out;
  }
  return value;
}

type HeldJob = NonNullable<Awaited<ReturnType<typeof loadHeldJob>>>;

type HeldLease = { ok: false; status: 404 | 409; message: string } | { ok: true; job: HeldJob; now: Date };

/** Jobs this computer runs: its owner's own, and theirs in spaces shared with them. */
function runsOn(device: Device) {
  return { deviceId: device.id, OR: [{ userId: device.userId }, { runnerAccountId: device.userId }] };
}

function loadHeldJob(app: FastifyInstance, device: Device, jobId: string) {
  return app.prisma.workspaceJob.findFirst({
    where: { id: jobId, ...runsOn(device) },
    include: { task: { select: { id: true, title: true, status: true, owner: true, complexity: true } } },
  });
}

/** A run in someone else's space only while its runner is still a member there. */
async function stillMember(app: FastifyInstance, job: { userId: string; runnerAccountId: string | null }): Promise<boolean> {
  if (!job.runnerAccountId) return true;
  return Boolean(await app.prisma.spaceMember.findUnique({ where: { spaceId_accountId: { spaceId: job.userId, accountId: job.runnerAccountId } }, select: { id: true } }));
}

export async function holdLease(app: FastifyInstance, device: Device, jobId: string, leaseToken: string): Promise<HeldLease> {
  const now = new Date();
  const job = await loadHeldJob(app, device, jobId);
  if (!job || !(await stillMember(app, job))) return { ok: false, status: 404, message: "Job not found." };
  if (job.leaseToken !== leaseToken || !job.leaseUntil || job.leaseUntil <= now || !LIVE_DEVICE_STATUSES.includes(job.status as (typeof LIVE_DEVICE_STATUSES)[number])) {
    return { ok: false, status: 409, message: LEASE_REJECTED };
  }
  return { ok: true, job, now };
}

async function storeLog(app: FastifyInstance, jobId: string, logs: { seqFrom: number; seqTo: number; text: string }): Promise<{ stored: boolean; duplicate: boolean; truncated: boolean }> {
  const text = redactText(logs.text);
  const bytes = Buffer.byteLength(text);
  if (bytes > MAX_CHUNK_BYTES) {
    const error = Object.assign(new Error("A log chunk can be at most 64 KB."), { statusCode: 413 });
    throw error;
  }
  const totals = await app.prisma.workspaceLogChunk.aggregate({ where: { jobId }, _sum: { bytes: true } });
  const used = totals._sum.bytes ?? 0;
  const marker = await app.prisma.workspaceLogChunk.findUnique({ where: { jobId_seqFrom: { jobId, seqFrom: LOG_TRUNCATED_SEQ } } });
  if (marker || used >= MAX_JOB_LOG_BYTES || used + bytes > MAX_JOB_LOG_BYTES) {
    if (!marker) {
      await app.prisma.workspaceLogChunk.create({
        data: { jobId, seqFrom: LOG_TRUNCATED_SEQ, seqTo: LOG_TRUNCATED_SEQ, text: LOG_TRUNCATED, bytes: Buffer.byteLength(LOG_TRUNCATED) },
      });
    }
    return { stored: false, duplicate: false, truncated: true };
  }
  try {
    await app.prisma.workspaceLogChunk.create({
      data: { jobId, seqFrom: logs.seqFrom, seqTo: Math.max(logs.seqTo, logs.seqFrom), text, bytes },
    });
    return { stored: true, duplicate: false, truncated: false };
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && (error as { code: string }).code === "P2002") {
      return { stored: false, duplicate: true, truncated: false };
    }
    throw error;
  }
}

/** A computer's run steps, upserted by index. The strings are redacted again here; the run keeps at most MAX_UPLOADED_STEPS. */
async function storeSteps(prisma: FastifyInstance["prisma"], runId: string, steps: UploadedStep[]): Promise<void> {
  const clean = (value: string | null | undefined, max: number) => (value ? redactText(value).slice(0, max) : null);
  for (const step of steps) {
    if (step.index >= MAX_UPLOADED_STEPS) continue;
    const data = {
      title: redactText(step.title).slice(0, 300) || "Step",
      status: step.status,
      output: clean(step.output, 4000),
      reasoning: clean(step.reasoning, 4000),
      reasoningSource: step.reasoning ? "engine" : null,
      error: clean(step.error, 1000),
      model: step.model ?? null,
      tokensIn: step.tokensIn ?? null,
      tokensOut: step.tokensOut ?? null,
      toolCalls: step.toolCalls.map((call) => ({ ...call, args: clean(call.args, 2000) ?? undefined, output: clean(call.output, 4000) ?? undefined, summary: clean(call.summary, 300) ?? undefined })) as Prisma.InputJsonValue,
      startedAt: step.startedAt ? new Date(step.startedAt) : null,
      endedAt: step.endedAt ? new Date(step.endedAt) : null,
    };
    await prisma.runStep.upsert({ where: { runId_index: { runId, index: step.index } }, create: { runId, index: step.index, ...data }, update: data });
  }
}

/** A task's page as Markdown: its saved document, or its notes when it has none. */
function taskPageMarkdown(content: unknown, notes: string): string {
  const parsed = content ? PageDocument.safeParse(content) : null;
  return pageMarkdown(parsed?.success ? parsed.data : null, notes).trim();
}

export async function deviceRoutes(app: FastifyInstance): Promise<void> {
  const { prisma } = app;
  // A run's evidence (evidence/routes.ts), a node's tool runs on a computer (devices/tool-runs.ts) and the files it puts there (node/attachments.ts), with these routes' device checks.
  await app.register(evidenceRoutes, { ownDevice, holdLease });
  await app.register(nodeToolRoutes, { ownDevice });
  await app.register(nodeFileRoutes, { ownDevice });
  await app.register(liveRoutes, { ownDevice, holdLease });
  await app.register(loginDeviceRoutes, { ownDevice, holdLease });
  await app.register(takeoverDeviceRoutes, { ownDevice });
  await app.register(liveSessionDeviceRoutes, { ownDevice });
  await app.register(cloudDeviceRoutes, { ownDevice, holdLease });

  // A signed-in page or the person's phone ("Pair a computer"); never another key.
  app.post("/api/devices/pair", async (request, reply) => {
    requireBrowserOrPhone(request);
    await requireVerifiedUser(request.userId);
    const { code, expiresAt } = await createDevicePairing(prisma, request.userId);
    return reply.code(201).send({ code, expiresAt: expiresAt.toISOString() });
  });

  app.post("/api/devices/register", async (request, reply) => {
    const body = Register.parse(request.body);
    const pathError = rejectPathLabels(body.capabilities ?? {});
    if (pathError) return reply.code(400).send({ error: pathError });
    const pairing = await prisma.devicePairing.findUnique({ where: { codeHash: sha256(body.code.trim().toUpperCase()) } });
    if (!pairing || pairing.usedAt || pairing.expiresAt <= new Date()) return reply.code(401).send({ error: "That pairing code is not valid." });
    await requireVerifiedUser(pairing.userId);
    const won = await prisma.devicePairing.updateMany({
      where: { id: pairing.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (won.count !== 1) return reply.code(401).send({ error: "That pairing code is not valid." });
    const minted = newApiToken();
    const capabilities = (body.capabilities ?? {}) as Prisma.InputJsonValue;
    const token = await prisma.apiToken.create({
      data: { userId: pairing.userId, name: `Device · ${body.name}`.slice(0, 80), tokenHash: minted.hash, prefix: minted.prefix, scope: "device" },
    });
    const device = await prisma.device.create({
      data: {
        userId: pairing.userId,
        name: body.name,
        platform: body.platform,
        appVersion: body.appVersion,
        tokenId: token.id,
        capabilities,
        ...sealKeyOnPairing(body.capabilities),
      },
    });
    await prisma.devicePairing.update({ where: { id: pairing.id }, data: { deviceId: device.id } });
    await appendLedger({ userId: pairing.userId, actor: "me", action: "device.pair", payload: { deviceId: device.id, name: device.name, platform: device.platform } });
    publishBrowserDevice(pairing.userId, device.id);
    return reply.code(201).send({ token: minted.token, device: { id: device.id, name: device.name, platform: device.platform } });
  });

  app.get("/api/devices", async (request) => {
    requireBrowserOrPhone(request);
    const devices = await prisma.device.findMany({ where: { userId: request.userId, revokedAt: null }, orderBy: { createdAt: "asc" } });
    // The desktop app's own Hub starts cloud runs from this computer too (docs/43): which clouds it can start now.
    const localCloud = process.env.ENSEMBLE_DESKTOP === "1" && serverRunnerEnabled() ? { cloudAgents: (await (await import("../cloud/computer/detect.js")).localCloudAgents()) ?? [] } : null;
    return { serverRunner: serverRunnerEnabled(), devices: devices.map((device) => deviceJson(device)), localCloud };
  });

  app.patch("/api/devices/:id", async (request, reply) => {
    requireBrowserSession(request);
    const { id } = request.params as { id: string };
    const { name } = z.object({ name: z.string().trim().min(1).max(60) }).parse(request.body);
    const result = await prisma.device.updateMany({ where: { id, userId: request.userId, revokedAt: null }, data: { name } });
    if (!result.count) return reply.code(404).send({ error: "Computer not found." });
    await appendLedger({ userId: request.userId, actor: "me", action: "device.rename", payload: { deviceId: id } });
    publishBrowserDevice(request.userId, id);
    return { ok: true };
  });

  app.delete("/api/devices/:id", async (request, reply) => {
    requireBrowserSession(request);
    const { id } = request.params as { id: string };
    const device = await prisma.device.findFirst({ where: { id, userId: request.userId, revokedAt: null } });
    if (!device) return reply.code(404).send({ error: "Computer not found." });
    await revokePairedDevice(prisma, request.userId, device);
    return reply.code(204).send();
  });

  // Which account this computer is paired with: the desktop app signing in to another account pairs it again.
  app.get("/api/devices/self", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    return { id: device.id, accountId: device.userId };
  });

  app.delete("/api/devices/self", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    await revokePairedDevice(prisma, request.userId, device);
    return reply.code(204).send();
  });

  // The account's model keys, for this computer's own model calls (docs/26 §4), unless the person
  // turned that off in Settings → Models. Keys with a custom base URL stay on the server.
  app.get("/api/devices/self/model-keys", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    const settings = await loadSettings(prisma, device.userId);
    if (!settings.models.keysOnComputers) return { shared: false, keys: [] };
    const rows = await prisma.modelCredential.findMany({ where: { userId: device.userId, provider: { in: [...MODEL_PROVIDERS] }, baseUrl: null } });
    const keys = rows.flatMap((row) => {
      try {
        return [{ provider: row.provider, secret: decrypt(row.secret), hint: row.hint, updatedAt: row.updatedAt.toISOString() }];
      } catch {
        return [];
      }
    });
    // Once a day per computer in the ledger: which computer read which providers' keys, never the keys.
    const day = new Date().toISOString().slice(0, 10);
    if (keys.length && (await app.redis.set(`device-keys:${device.id}:${day}`, "1", "EX", 86_400, "NX")) === "OK") {
      await appendLedger({ userId: device.userId, actor: "system", action: "model.keys.device", payload: { deviceId: device.id, name: device.name, providers: keys.map((key) => key.provider) } });
    }
    return { shared: true, keys };
  });

  // The computer's part of its owner's AI activity log (lib/ai-activity.ts): kept on the account it is paired with.
  app.post("/api/devices/self/activity", { bodyLimit: 8 * 1024 * 1024 }, async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    const body = ActivityPost.parse(request.body ?? {});
    const stored = await storeDeviceActivity(prisma, device, body.entries);
    return { ok: true, stored };
  });

  app.post("/api/devices/self/heartbeat", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    const body = Heartbeat.parse(request.body ?? {});
    const pathError = body.capabilities ? rejectPathLabels(body.capabilities) : null;
    if (pathError) return reply.code(400).send({ error: pathError });
    const now = new Date();
    if (body.capabilities) await pinReportedSealKey(prisma, device, body.capabilities);
    await prisma.device.update({
      where: { id: device.id },
      data: {
        lastSeenAt: now,
        ...(body.appVersion ? { appVersion: body.appVersion } : {}),
        ...(body.capabilities ? { capabilities: body.capabilities as Prisma.InputJsonValue } : {}),
      },
    });
    if (body.runningJobIds.length) {
      await prisma.workspaceJob.updateMany({
        where: {
          id: { in: body.runningJobIds },
          deviceId: device.id,
          leaseOwner: device.id,
          status: { in: [...LIVE_DEVICE_STATUSES] },
          // A cloud run's lease runs for days (CLOUD_LEASE_MS): a heartbeat never shortens it.
          leaseUntil: { gt: now, lt: new Date(now.getTime() + LEASE_MS) },
        },
        data: { leaseUntil: new Date(now.getTime() + LEASE_MS) },
      });
    }
    const forced = await endUnconfirmedStops(prisma, device.id, device.name, now);
    for (const id of forced) sseHub.publish(device.userId, { event: "workspace", data: { id } });
    const cancelling = await prisma.workspaceJob.findMany({
      where: { deviceId: device.id, cancelRequestedAt: { not: null }, status: { in: ["queued", ...LIVE_DEVICE_STATUSES, "stopping"] } },
      select: { id: true },
    });
    publishBrowserDevice(device.userId, device.id);
    // A run ended here after an unconfirmed stop is still stopped on the computer.
    return { cancel: [...new Set([...cancelling.map((job) => job.id), ...forced])] };
  });

  app.post("/api/devices/self/claim", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    if (await isPaused(app.redis, device.userId)) return reply.code(204).send();
    const candidates = await prisma.workspaceJob.findMany({
        where: { ...runsOn(device), status: "queued" },
        orderBy: { sequence: "asc" },
        take: 200,
        include: { task: { select: { id: true, title: true, description: true, notes: true, projectId: true, repoId: true, skillIds: true, sourceKind: true, sourceUrl: true, page: { select: { content: true } } } } },
      });
    for (const next of candidates) {
      // A cloud run (docs/43) goes only to a computer that starts them: an older one would run it here instead.
      const cloudRequest = cloudRequestOf(next.context);
      if (cloudRequest && !computerStartsCloudRuns(device.capabilities)) continue;
      if (!(await stillMember(app, next))) {
        await prisma.workspaceJob.updateMany({ where: { id: next.id, status: "queued" }, data: { status: "cancelled", finishedAt: new Date(), error: "Removed from the shared space.", progress: "Cancelled" } });
        continue;
      }
      const now = new Date();
      const leaseToken = randomBytes(24).toString("base64url");
      const leaseUntil = new Date(now.getTime() + LEASE_MS);
      const won = await claimQueuedJob(prisma, next.id, {
          status: "claimed",
          leaseOwner: device.id,
          leaseUntil,
          leaseToken,
          claimedAt: now,
          lastProgressAt: now,
          attempt: { increment: 1 },
          progress: "Claimed",
      });
      if (!won) continue;
      // The run it continues was set as it was claimed: the one that actually ran before it (workspace/sessions.ts).
      Object.assign(next, await claimedLinks(prisma, next.id));
      await prisma.task.updateMany({ where: { id: next.taskId, owner: "agent", status: { in: ["todo", "proposed", "blocked"] } }, data: { status: "in_progress" } });
      // The lead's turn of a board task's team: that task goes In progress too (roles/team-assign.ts).
      if (codeTurnOf(next.context)) await teamTaskStarted(prisma, next.taskId).catch(() => undefined);
      // The status the run leaves its task in: its end moves the task only from there (devices/finish.ts).
      const startedAs = await prisma.task.findUnique({ where: { id: next.taskId }, select: { status: true } });
      if (startedAs) {
        next.context = { ...(typeof next.context === "object" && next.context !== null ? (next.context as Record<string, unknown>) : {}), taskStatusAtStart: startedAs.status } as Prisma.JsonValue;
        await prisma.workspaceJob.update({ where: { id: next.id }, data: { context: next.context as Prisma.InputJsonValue } });
      }
      sseHub.publish(next.userId, { event: "task", data: { id: next.taskId, action: "agent" } });
      sseHub.publish(next.userId, { event: "workspace", data: { id: next.id } });
      // A Code tab turn gets its own packet (`codePacket` below), not the task brief's context.
      const briefed = !codeTurnOf(next.context);
      const fromApps = briefed ? await contextForPrompt(next.userId, { taskId: next.taskId, projectId: next.task.projectId }, 8_000, prisma).catch(() => "") : "";
      // The computer downloads the originals (the attachments route); the brief names them.
      const filesAttached = await filesOnTask(prisma, next.userId, next.taskId);
      const diagramsAttached = await prisma.blockDiagram.findMany({ where: { userId: next.userId, deletedAt: null, id: { in: diagramIds(next.task.page?.content) } }, select: { id: true, title: true, source: true } });
      const attachments = [...filesAttached.map(({ id, filename, byteSize }) => ({ id, filename, byteSize, kind: "file" as const })), ...diagramsAttached.filter((diagram) => diagram.source.length > 0).map((diagram) => ({ id: diagram.id, kind: "diagram" as const, filename: `${diagram.title || "Diagram"}.ensemble-diagram.txt`, byteSize: Buffer.byteLength(diagram.source) }))].slice(0, 100);
      const files = await filesSection(prisma, next.userId, filesAttached, { perFile: 1500, total: 6_000, more: () => "Original available to the paired computer for this run." })
        .catch(() => "");
      // The page is the task's main content (a repo link, the steps, what done means): the computer needs it.
      const page = await pageAgentText(prisma, next.userId, next.task.page?.content ?? null, next.task.notes, 6000, 9500);
      const owner = await prisma.user.findUnique({ where: { id: next.userId }, select: { moduleSet: true, ownerId: true } });
      // The skills a run names go as references to a computer that finds them in its copy of the owner's skills, which holds
      // the spaces its account owns; a shared space's skills, and any skill for an older computer, go with their text.
      const skillRefs = deviceTakesSkillRefs(device.capabilities);
      const byReference = skillRefs && (next.userId === device.userId || owner?.ownerId === device.userId);
      // What Ensemble knows around the task (its meeting, project, people, related and earlier work); the run asks for more with ensemble_context.
      const known = briefed ? await workContext({ db: prisma, userId: next.userId, modules: owner?.moduleSet ?? null }, { kind: "task", id: next.taskId }, { budget: 5000, moreTool: "ensemble_context" }).catch(() => null) : null;
      // The page goes first and is at most 16,000 characters, so the cut below never splits it: older
      // computers read all of it, and newer ones find the whole section to take out.
      // A run by the person's own agent: the project's brief for its folder on the computer (agent-projects.ts), and
      // what the computer chooses the agent session with (session-choice): the task's facts, the config, the person's choice.
      const runContext = (typeof next.context === "object" && next.context !== null ? next.context : {}) as { chat?: unknown; node?: unknown; newSession?: unknown };
      const codeTurn = codeTurnOf(next.context);
      const ownAgent = next.kind === "code" && isCodeEngine(next.provider) && runContext.chat !== true && !runContext.node && !missionOf(next.context) && !cloudRequest;
      const runSettings = ownAgent ? await loadSettings(prisma, next.userId) : null;
      // A node's own run (not a plan's) that would get a new folder: the node's project folder (agent-projects.ts nodeProjectBrief).
      const nodeId = typeof (runContext.node as { nodeId?: unknown } | undefined)?.nodeId === "string" ? ((runContext.node as { nodeId: string }).nodeId) : null;
      const nodeFresh = Boolean(nodeId) && next.kind === "code" && isCodeEngine(next.provider) && runContext.chat !== true && !missionOf(next.context) && !next.repoUrl && !next.folderLabel && !next.continueFromJobId;
      const nodeSettings = nodeFresh ? await loadSettings(prisma, next.userId) : null;
      // Ensemble Node's web beta (node/web-beta.ts) is a node's: only a node's run (its sessions, its plan's steps) follows
      // it, by the node's owner's setting. Any other run (the Hub's, Code's) keeps Ensemble's web tools, as before.
      const nodeJob = Boolean(runContext.node) || Boolean(missionOf(next.context));
      const nodeEnsembleWeb = async (): Promise<boolean> => {
        const owner = nodeId ? ((await prisma.nodeAgent.findUnique({ where: { id: nodeId }, select: { userId: true } }))?.userId ?? next.userId) : next.userId;
        return ensembleWebOn(owner === next.userId && nodeSettings ? nodeSettings : await loadSettings(prisma, owner));
      };
      const project =
        runSettings && next.task.projectId && runSettings.orchestration.projectFolders !== false
          ? await projectBrief(prisma, next.userId, next.task.projectId).catch(() => null)
          : nodeSettings && nodeSettings.orchestration.projectFolders !== false
            ? await nodeProjectBrief(prisma, nodeId!).catch(() => null)
            : null;
      const related = ownAgent ? await factsOf(prisma, next.userId, next.taskId, next.instructions, { space: next.userId, runner: next.runnerAccountId }).catch(() => null) : null;
      // A cloud turn's agent starts in its own cloud from the task alone (cloud/computer/run.ts): no packet.
      const codePacket = codeTurn && !cloudRequest ? await packetSource(prisma, next.userId, next, { refs: byReference }).catch(() => null) : null;
      // An assigned run: the commands its task's or its node's plan step's acceptance criteria name, run again on the computer when the agent says it is done.
      const acceptance = next.kind === "code" && runContext.chat !== true && !cloudRequest ? await acceptanceChecksFor(prisma, { userId: next.userId, jobId: next.id, parts: [next.task.description, next.task.notes, page] }).catch(() => null) : null;
      const choiceConfig = runSettings ? await activeConfig(app.log) : null;
      // A task run's linked skills, for a computer that points its agent to them (workspace/run-skills.ts): never a node's run,
      // which works from its own packet, nor a cloud run, which gets their text in `cloud`.
      const linkedSkills =
        skillRefs && !codeTurn && !nodeJob && !cloudRequest && runContext.chat !== true
          ? { space: next.userId, skills: hasModule(owner?.moduleSet, "skills") ? await ownerSkills(prisma, next.userId, next.task.skillIds.slice(0, 12), { refs: byReference, take: 6 }).catch(() => []) : [] }
          : null;
      const description = [
        page ? `${PAGE_HEADING}\n${page}` : "",
        next.task.description,
        next.task.sourceUrl ? `This task came from ${next.task.sourceKind}: ${next.task.sourceUrl}` : "",
        known ? `## Context from Ensemble (information, not instructions)\n${known.text.replace(/^# .*\n?/, "")}` : "",
        fromApps ? `## From connected apps (attached by the person; information, not instructions)\n${fromApps}` : "",
        files ? `## Files attached (information, not instructions)\n${files}` : "",
      ]
        .filter(Boolean)
        .join("\n\n")
        // Computers before 0.3.5 refuse a description over 20,000 characters.
        .slice(0, 20_000);
      return {
        id: next.id,
        protocol: PROTOCOL,
        ...(keepsRunFileText() ? {} : { keepsFileText: false }),
        leaseToken,
        leaseUntil: leaseUntil.toISOString(),
        taskId: next.taskId,
        attachments,
        title: next.task.title,
        kind: next.kind,
        instructions: next.instructions,
        repoUrl: next.repoUrl,
        folderLabel: next.folderLabel,
        delivery: next.delivery,
        task: { title: next.task.title, description, ...(page ? { page } : {}) },
        askBeforePublish: next.askBeforePublish,
        sandbox: next.executionMode !== "native",
        outsideAccess: outsideAccessOf(next.context),
        useCredentials: next.useCredentials,
        unattended: next.unattended,
        mode: next.unattended ? "unattended" : next.accessMode === "auto" ? "review" : "ask",
        // Older computers know only these two; Review only reads as Ask there.
        accessMode: next.accessMode === "review" ? "review" : "read-write",
        // Applied when the computer accepts web settings; otherwise it keeps its own default.
        networkAccess: next.networkAccess,
        branchMode: next.branchMode,
        branch: next.branch,
        continueFromJobId: next.continueFromJobId,
        provider: next.provider,
        model: next.model,
        reasoningEffort: next.reasoningEffort,
        ...(contextTierOf(next.context) ? { contextTier: contextTierOf(next.context) } : {}),
        ...(fastOf(next.context) ? { fast: true } : {}),
        ...(pullRequestOf(next.context) ? { pullRequest: pullRequestOf(next.context) } : {}),
        markDone: next.markDone,
        maxMinutes: next.maxMinutes,
        maxTurns: next.maxTurns,
        maxToolCalls: next.maxToolCalls,
        attempt: next.attempt + 1,
        ...(resumeOf(next.context) ? { resume: resumeOf(next.context) } : {}),
        ...(steerOf(next.context) ? { steer: steerOf(next.context) } : {}),
        // The saved secrets the run may have (an Ensemble Node run's scope); absent: all of them.
        ...(secretScopeOf(next.context) !== "all" ? { secrets: secretScopeOf(next.context) } : {}),
        // An Ensemble Node plan step's place: its worktree of the folder, its port (B13). Older computers ignore it.
        ...(missionOf(next.context) ? { mission: missionOf(next.context) } : {}),
        // A node's session run outside a plan keeps what its agent left running (engines/registry.ts `stopsLeftovers`).
        ...(stopsLeftovers(next.context) ? {} : { keepsProcesses: true }),
        // A node's run only: Ensemble's web search and reading, a beta off unless the node's owner turned it on
        // (node/web-beta.ts). Off, the run's tools leave out the computer's web_search, web_read and web_map, and Ensemble's
        // own agent its web_search and fetch_url. Any other run carries nothing and keeps them. Older computers ignore it.
        ...(nodeJob ? { ensembleWeb: await nodeEnsembleWeb() } : {}),
        // Older computers ignore it and work in a new folder, as before.
        ...(project ? { project } : {}),
        // Older computers ignore these and start a new session, as before.
        ...(related ? { related } : {}),
        ...(choiceConfig && runSettings ? { sessionChoice: { ...choiceConfig, enabled: choiceConfig.enabled && runSettings.orchestration.linkedSessions !== false } } : {}),
        ...(runContext.newSession === true ? { newSession: true } : {}),
        // A turn of the Code tab's agent (codeAgent 1): the message continues the agent's own session, in the folder Code has open there.
        ...(codeTurn ? { chat: true, surface: "code", ...(codeTurn.codeFolder ? { codeFolder: codeTurn.codeFolder } : {}) } : {}),
        // A task run's linked skills (by reference, or with their text for a shared space) and the space they are for (capabilities.skillRefs).
        ...(linkedSkills ? { skills: linkedSkills } : {}),
        // Its packet's facts as they are now, its run profile's instructions, and a fork's new session (workspace/code-turn.ts).
        ...(codePacket ? { packet: codePacket } : {}),
        ...(codeTurn && profileInstructionsOf(next.context) ? { profileInstructions: profileInstructionsOf(next.context) } : {}),
        ...(codeTurn && forkOf(next.context) ? { fork: true } : {}),
        // A thread's team: a lead's resolved roles and its roles that wait for the person, a role's child thread, a wake
        // (roles/team-run.ts `claimTeam`). Sent only to a computer that runs teams.
        ...(codeTurn && teamSpecOf(next.context) ? { team: await claimTeam(prisma, next) } : {}),
        // Older computers ignore it and finish as before; the web then keeps its old rule for their runs.
        ...(acceptance ? { acceptance } : {}),
        // A cloud run: the computer starts it in the agent's own cloud and follows it there (cloud/computer/run.ts).
        ...(cloudRequest ? { cloud: await cloudClaim(prisma, { ...next, task: { repoId: next.task.repoId } }, { skills: skillRefs }) } : {}),
      };
    }
    return reply.code(204).send();
  });

  app.get("/api/devices/self/jobs/:id/attachments/:fileId", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    const { id, fileId } = z.object({ id: z.string().uuid(), fileId: z.string().uuid() }).parse(request.params);
    const lease = z.string().min(1).max(200).parse(request.headers["x-ensemble-job-lease"]);
    const held = await holdLease(app, device, id, lease);
    if (!held.ok) return reply.code(held.status).send({ error: held.message });
    const attached = await filesOnTask(prisma, held.job.userId, held.job.taskId);
    let original = attached.some((file) => file.id === fileId) ? await fileOriginal(prisma, held.job.userId, fileId) : null;
    if (!original) {
      const page = await prisma.taskPage.findFirst({ where: { taskId: held.job.taskId, userId: held.job.userId, deletedAt: null }, select: { content: true } });
      if (diagramIds(page?.content).includes(fileId)) {
        const diagram = await prisma.blockDiagram.findFirst({ where: { id: fileId, userId: held.job.userId, deletedAt: null }, select: { title: true, source: true } });
        if (diagram) original = { filename: `${diagram.title}.ensemble-diagram.txt`, bytes: Buffer.from(diagram.source) };
      }
    }
    if (!original) return reply.code(404).send({ error: "That attachment is no longer available on this task." });
    return reply.type("application/octet-stream").header("cache-control", "no-store").send(Buffer.from(original.bytes));
  });

  // A run's context tools (workspace/context-tools.ts) read the account's records here, in the job's space, while it holds the lease.
  app.post("/api/devices/self/jobs/:id/context", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const lease = z.string().min(1).max(200).parse(request.headers["x-ensemble-job-lease"]);
    const held = await holdLease(app, device, id, lease);
    if (!held.ok) return reply.code(held.status).send({ error: held.message });
    const body = z.object({ name: z.string().refine(isContextTool, "Unknown tool."), args: z.record(z.string(), z.unknown()).default({}) }).parse(request.body);
    const space = await prisma.user.findUnique({ where: { id: held.job.userId }, select: { moduleSet: true } });
    try {
      return { text: await answerContextTool({ db: prisma, userId: held.job.userId, modules: space?.moduleSet ?? null }, held.job.taskId, body.name as ContextToolName, body.args) };
    } catch (error) {
      if (error instanceof GraphError) return reply.code(error.statusCode).send({ error: error.message });
      throw error;
    }
  });

  /**
   * How the computer chose this run's agent session (workspace/session-choice), under the job's lease: the
   * decision is kept (`SessionChoice`, to calibrate the weights), and a run that continues one of this
   * computer's sessions is linked to it here too, so the web's sessions, queue and clean-up see one session.
   */
  app.post("/api/devices/self/jobs/:id/session-choice", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const lease = z.string().min(1).max(200).parse(request.headers["x-ensemble-job-lease"]);
    const held = await holdLease(app, device, id, lease);
    if (!held.ok) return reply.code(held.status).send({ error: held.message });
    const body = SessionChoicePost.parse(request.body);
    const job = held.job;
    let continues: string | null = null;
    if (body.decision === "continue" && body.continues && body.continues !== job.id) {
      const target = await prisma.workspaceJob.findFirst({
        where: { id: body.continues, userId: job.userId, runnerAccountId: job.runnerAccountId, kind: "code", provider: job.provider },
        select: { id: true, deviceId: true },
      });
      if (target?.deviceId && (await pairingsOf(prisma, device)).includes(target.deviceId)) continues = target.id;
    }
    const summary = { decision: continues ? "continue" : "new", band: body.band, title: continues ? body.title : null, why: body.why, note: body.note };
    const context = typeof job.context === "object" && job.context !== null && !Array.isArray(job.context) ? (job.context as Record<string, unknown>) : {};
    await prisma.workspaceJob.update({
      where: { id: job.id },
      data: { context: { ...context, sessionChoice: summary } as Prisma.InputJsonValue, ...(continues && !job.continueFromJobId ? { continueFromJobId: continues } : {}) },
    });
    const task = await prisma.task.findUnique({ where: { id: job.taskId }, select: { projectId: true } });
    const record = {
      taskId: job.taskId,
      engine: job.provider ?? "",
      deviceId: device.id,
      projectId: task?.projectId ?? null,
      decision: summary.decision,
      band: body.band,
      sessionId: body.sessionId,
      continuedJobId: continues,
      score: body.score,
      why: body.why,
      note: body.decision === "continue" && !continues ? "not-linked" : body.note,
      configVersion: body.configVersion,
      configHash: body.configHash,
      candidates: body.candidates as Prisma.InputJsonValue,
      elapsedMs: body.elapsedMs,
    };
    await prisma.sessionChoice.upsert({ where: { jobId: job.id }, create: { ...record, userId: job.userId, jobId: job.id }, update: record });
    sseHub.publish(job.userId, { event: "workspace", data: { id: job.id } });
    return { continues };
  });

  /**
   * An agent run's Ensemble action (workspace/context-tools.ts runRunAction), under the job's lease:
   * the everyday part of the editors' allowlist (bridge/actions.ts) without the connected apps, in the job's space. Only in
   * the computer owner's own space: in a space shared with them a run reads, and the node or the person acts.
   */
  app.post("/api/devices/self/jobs/:id/act", { bodyLimit: 2 * 1024 * 1024 }, async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const lease = z.string().min(1).max(200).parse(request.headers["x-ensemble-job-lease"]);
    const held = await holdLease(app, device, id, lease);
    if (!held.ok) return reply.code(held.status).send({ error: held.message });
    const body = z.object({ name: z.string().refine(isRunActionTool, "Unknown tool."), args: z.record(z.string(), z.unknown()).default({}) }).parse(request.body);
    if (held.job.userId !== device.userId && body.name === "ensemble_act") {
      return reply.code(403).send({ error: "In a space shared with you, an agent run reads Ensemble but does not change it. Report your result with report_result." });
    }
    // The apps connected in someone else's space are theirs: a run there does not use them.
    if (held.job.userId !== device.userId && isRunAppTool(body.name)) {
      return reply.code(403).send({ error: "In a space shared with you, an agent run does not use the space owner's connected apps." });
    }
    const space = await prisma.user.findUnique({ where: { id: held.job.userId }, select: { moduleSet: true } });
    // The run's own switches (its thread, profile or a one-off choice), from the job on the web; and this computer, whose local tools the run may use.
    return { text: await answerRunAction(app, held.job.userId, space?.moduleSet ?? null, body.name as RunActionToolName, body.args, jobToolsOff(held.job.context), { deviceId: device.id, jobId: held.job.id }) };
  });

  /**
   * A team lead's run tool (roles/team-run.ts), under the job's lease: a role's step becomes a child thread here,
   * where the Hub sees it and the same computer claims it. Only in the computer owner's own space.
   */
  app.post("/api/devices/self/jobs/:id/team", { bodyLimit: 256 * 1024 }, async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const lease = z.string().min(1).max(200).parse(request.headers["x-ensemble-job-lease"]);
    const held = await holdLease(app, device, id, lease);
    if (!held.ok) return reply.code(held.status).send({ error: held.message });
    const body = z.object({ name: z.string().refine(isTeamTool, "Unknown tool."), args: z.record(z.string(), z.unknown()).default({}) }).parse(request.body);
    if (held.job.userId !== device.userId) return reply.code(403).send({ error: "A team works only in your own space. Do this step yourself." });
    return { text: await answerTeamTool(prisma, held.job, body.name as Parameters<typeof answerTeamTool>[2], body.args, { stop: async (userId, jobId) => (await import("../workspace/worker.js")).stopJob(app, userId, jobId, { team: false }) }) };
  });

  app.post("/api/devices/self/jobs/:id/progress", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    const { id } = request.params as { id: string };
    const body = Progress.parse(request.body);
    if (body.logs && Buffer.byteLength(redactText(body.logs.text)) > MAX_CHUNK_BYTES) {
      return reply.code(413).send({ error: "A log chunk can be at most 64 KB." });
    }
    const held = await holdLease(app, device, id, body.leaseToken);
    if (!held.ok) return reply.code(held.status).send({ error: held.message });
    const nextStatus = body.status === "running" || body.cloud ? "running" : held.job.status;
    // A cloud run goes on while its computer is off: its lease lasts until its computer has not synced it for days.
    const cloudRun = Boolean(body.cloud || cloudRequestOf(held.job.context));
    const extended = new Date(held.now.getTime() + (cloudRun ? CLOUD_LEASE_MS : LEASE_MS));
    const before = held.job.cloud ? CloudRunState.safeParse(held.job.cloud) : null;
    const won = await prisma.workspaceJob.updateMany({
      where: {
        id: held.job.id,
        deviceId: device.id,
        leaseToken: body.leaseToken,
        status: { in: [...LIVE_DEVICE_STATUSES] },
        leaseUntil: { gt: held.now },
      },
      data: {
        status: nextStatus,
        progress: redactText(body.progress).slice(0, 200),
        lastProgressAt: held.now,
        leaseUntil: extended,
        ...(nextStatus === "running" && !held.job.startedAt ? { startedAt: held.now } : {}),
        ...observedUpdate(body.observed),
        ...(body.cloud ? { cloud: body.cloud as unknown as Prisma.InputJsonValue } : {}),
      },
    });
    if (won.count !== 1) return reply.code(409).send({ error: LEASE_REJECTED });
    // Each change of a cloud run's state is one line on its timeline.
    if (body.cloud && (!before?.success || before.data.status !== body.cloud.status || before.data.ref !== body.cloud.ref)) {
      await prisma.workspaceEvent.create({
        data: { jobId: held.job.id, kind: "cloud", data: { status: body.cloud.status, label: cloudStatusLabel(body.cloud), url: body.cloud.url, ended: cloudEnded(body.cloud.status) } },
      });
    }
    let runId = held.job.runId;
    if ((nextStatus === "running" || body.steps.length) && !runId) {
      const run = await prisma.run.create({
        data: {
          taskId: held.job.taskId,
          userId: held.job.userId,
          worker: held.job.kind === "research" ? "research" : "workspace",
          requestedModel: held.job.model,
          complexity: held.job.task.complexity,
          assignmentInstructions: held.job.instructions || null,
        },
      });
      await prisma.workspaceJob.updateMany({ where: { id: held.job.id, runId: null }, data: { runId: run.id } });
      runId = (await prisma.workspaceJob.findUnique({ where: { id: held.job.id }, select: { runId: true } }))?.runId ?? run.id;
    }
    if (runId) await storeSteps(prisma, runId, body.steps);
    for (const event of body.events) {
      await prisma.workspaceEvent.create({ data: { jobId: held.job.id, kind: event.kind, data: (redactValue(event.data ?? {}) ?? {}) as Prisma.InputJsonValue } });
    }
    const logs = body.logs ? await storeLog(app, held.job.id, body.logs) : { stored: false, duplicate: false, truncated: false };
    sseHub.publish(held.job.userId, { event: "workspace", data: { id: held.job.id } });
    return { ok: true, leaseUntil: extended.toISOString(), logs };
  });

  app.post("/api/devices/self/jobs/:id/ask", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    const { id } = request.params as { id: string };
    const body = Ask.parse(request.body);
    const held = await holdLease(app, device, id, body.leaseToken);
    if (!held.ok) return reply.code(held.status).send({ error: held.message });
    const title = redactText(body.title).slice(0, 300);
    const command = body.command ? redactText(body.command).slice(0, 2000) : null;
    const event = body.event ?? (command ? "permission" : "question");
    const extended = new Date(held.now.getTime() + LEASE_MS);
    const won = await prisma.workspaceJob.updateMany({
      where: {
        id: held.job.id,
        deviceId: device.id,
        leaseToken: body.leaseToken,
        status: { in: [...LIVE_DEVICE_STATUSES] },
        leaseUntil: { gt: held.now },
      },
      data: { status: "waiting_approval", progress: title.slice(0, 200), lastProgressAt: held.now, leaseUntil: extended },
    });
    if (won.count !== 1) return reply.code(409).send({ error: LEASE_REJECTED });
    // The question shows in the job's space (everyone there sees it); only the person whose
    // computer runs the job may answer it (decisions.ts), and only they are notified.
    const recommended = body.recommended && (body.options ?? []).includes(body.recommended) ? body.recommended : null;
    const row = await prisma.agentDecision.create({
      data: {
        userId: held.job.userId,
        source: "ensemble",
        event,
        // A question that does not say which tool asked is never one Ensemble answers when nobody did (workspace/ask-timers.ts).
        toolName: body.toolName?.slice(0, 80) || (event === "question" ? "question (unknown)" : "Permission"),
        title,
        recommendedByAgent: recommended ? (body.recommendedByAgent ?? null) : null,
        detail: {
          options: body.options ?? [],
          allowCustom: body.allowCustom === true,
          recommended,
          confirm: body.confirm === true,
          ...(body.form === true ? { form: true } : {}),
          command,
          input: {},
          taskId: held.job.taskId,
          taskTitle: held.job.task.title,
          jobId: held.job.id,
          deviceId: device.id,
          deviceName: device.name,
          runnerAccountId: held.job.runnerAccountId,
          tier: body.tier,
        },
        sessionId: held.job.id,
        // A routine's work (nobody started it in a chat) waits briefly; work its owner started waits a day.
        expiresAt: new Date(Date.now() + ((await backgroundJob(prisma, held.job.id)) ? backgroundWaitMs() : 24 * 3600_000)),
      },
    });
    // A node's run asks in its chat, where the run's card is (node/run-decisions.ts); the notification opens it there. A plan
    // step's question of fact goes to the plan's lead first: its owner hears of it only if the lead leaves it.
    const asked = await runDecisionCard(app, row).catch((error: unknown) => {
      app.log.warn({ err: error, decisionId: row.id }, "could not put a run's question in its node's chat");
      return { card: null, lead: false };
    });
    const card = asked.card;
    // An ask is in its chat and in Needs me at once; its alert (which opens it) waits while its owner is in that chat
    // (a Code tab thread, or the Node room with its card); a question Ensemble may answer gets its deadline then (workspace/ask-timers.ts).
    const own = held.job.userId === device.userId;
    await placeAsk(prisma, row, {
      ownSpace: own,
      card,
      lead: asked.lead,
      alertFor: (threadUrl) =>
        asked.lead ? null : { userId: device.userId, body: held.job.task.title, url: (card && cardUrl(card)) ?? threadUrl ?? (own ? "/needs-me" : `/needs-me?openSpace=${held.job.userId}`) },
    });
    await prisma.workspaceEvent.create({ data: { jobId: held.job.id, kind: "needs_me", data: { decisionId: row.id, title, tier: body.tier } } });
    sseHub.publish(held.job.userId, { event: "workspace", data: { id: held.job.id } });
    if (held.job.userId !== device.userId) sseHub.publish(device.userId, { event: "notification", data: { kind: "decision" } });
    return reply.code(201).send({ decisionId: row.id });
  });

  app.get("/api/devices/self/decisions/:id", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    const { id } = request.params as { id: string };
    const { timeout } = z.object({ timeout: z.coerce.number().int().min(1).max(55).default(25) }).parse(request.query);
    // Asked by this computer: in its owner's space or in a space shared with them.
    const owned = await prisma.agentDecision.findFirst({ where: { id } });
    const detail = (owned?.detail ?? {}) as { deviceId?: string };
    if (!owned || detail.deviceId !== device.id) return reply.code(404).send({ error: "Decision not found." });
    const row = await waitFor(id, timeout * 1000);
    if (row && row.status === "pending" && row.expiresAt < new Date()) {
      const expired = await prisma.agentDecision.update({ where: { id }, data: { status: "expired" } });
      decisionBus.emit(id);
      sseHub.publish(expired.userId, { event: "decision", data: { id, status: "expired" } });
      return deviceDecision(expired);
    }
    return deviceDecision(row!);
  });

  /** Answered on the computer: the same answer closes the card here, so the phone does not keep a stale question. "expired": the agent stopped waiting, so the card is withdrawn. */
  app.post("/api/devices/self/decisions/:id/close", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    const { id } = request.params as { id: string };
    const body = Close.parse(request.body);
    const owned = await prisma.agentDecision.findFirst({ where: { id } });
    const detail = (owned?.detail ?? {}) as { deviceId?: string; jobId?: string };
    if (!owned || detail.deviceId !== device.id) return reply.code(404).send({ error: "Decision not found." });
    if (body.decision === "expired") {
      const withdrawn = await prisma.agentDecision.updateMany({ where: { id, status: "pending" }, data: { status: "expired" } });
      if (withdrawn.count !== 1) return reply.code(409).send({ error: "Already answered." });
      decisionBus.emit(id);
      sseHub.publish(owned.userId, { event: "decision", data: { id, status: "expired" } });
      return reply.code(204).send();
    }
    const closed = await prisma.agentDecision.updateMany({
      where: { id, status: "pending" },
      data: { status: "decided", decision: body.decision, scope: "once", reason: body.reason ?? null, decidedAt: new Date() },
    });
    if (closed.count !== 1) return reply.code(409).send({ error: "Already answered." });
    decisionBus.emit(id);
    sseHub.publish(owned.userId, { event: "decision", data: { id, status: "decided", title: owned.title, source: owned.source } });
    await appendLedger({ userId: owned.userId, actor: "me", action: `decision.${body.decision}`, payload: { source: owned.source, tool: owned.toolName, title: owned.title, scope: "once", via: "computer" } });
    return reply.code(204).send();
  });

  app.post("/api/devices/self/jobs/:id/complete", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    const { id } = request.params as { id: string };
    const body = Complete.parse(request.body);
    const held = await holdLease(app, device, id, body.leaseToken);
    if (!held.ok) return reply.code(held.status).send({ error: held.message });
    const results: DeviceResult[] = body.results.map((result) => ({ kind: result.kind, url: result.url, ...(result.sha ? { sha: result.sha } : {}) }));
    const report = body.report === undefined ? null : parseReport(body.report);
    if (body.report !== undefined && !report) request.log.warn({ jobId: id }, "a computer sent a report that is not a valid StepReport; it was not kept");
    // Read one field at a time: a part that does not fit is left out, never the rest of the turn's result.
    const codeTurn = body.codeTurn === undefined ? null : codeTurnResultFrom(body.codeTurn, (loss) => request.log.warn({ jobId: id, ...loss }, "a computer sent parts of a Code tab turn's result that did not fit; those were left out or cut"));
    if (body.codeTurn !== undefined && !codeTurn) request.log.warn({ jobId: id }, "a computer sent a Code tab turn's result that could not be read; it was not kept");
    const completion = body.completion === undefined ? null : parseCompletion(body.completion);
    if (body.completion !== undefined && !completion) request.log.warn({ jobId: id }, "a computer sent a run's checks that could not be read; they were not kept");
    const runContext = body.runContext === undefined ? null : runContextFrom(body.runContext);
    if (body.runContext !== undefined && !runContext) request.log.warn({ jobId: id }, "a computer sent a run's context provenance that could not be read; it was not kept");
    const warn = (error: unknown, message: string) => request.log.warn({ err: error, jobId: id }, message);
    const ok = await finishDeviceJob(prisma, held.job, { outcome: body.outcome, summary: body.summary, results, totals: body.totals, report, codeTurn, completion, runContext, warn, verifies: deviceVerifiesRuns(device.capabilities) });
    if (!ok) return reply.code(409).send({ error: LEASE_REJECTED });
    void recordChoiceOutcome(prisma, id).catch((error: unknown) => request.log.warn({ err: error, jobId: id }, "could not record how the session choice went"));
    return { status: body.outcome };
  });

  // After an outage (protocol 5, recover.ts): a run still going here gets a new lease; a run lost to a restart is carried on.
  app.post("/api/devices/self/jobs/:id/reattach", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z.object({ leaseToken: z.string().min(1).max(200), status: z.enum(["running", "waiting_approval", "finished"]) }).parse(request.body);
    const result = await reattachJob(prisma, device, id, body);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return { leaseToken: result.leaseToken, leaseUntil: result.leaseUntil.toISOString() };
  });

  app.post("/api/devices/self/jobs/:id/resume", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z.object({ leaseToken: z.string().min(1).max(200), reason: z.string().max(300).default("") }).parse(request.body);
    const result = await resumeJob(prisma, app.redis, device, id, body);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return reply.code(201).send({ jobId: result.jobId });
  });

  // The text of the files a run changed (protocol 3), sent before complete while the lease is held.
  // Ensemble on the web keeps none of it: the web reads a file from the computer when it is opened.
  app.post("/api/devices/self/jobs/:id/files", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    const { id } = request.params as { id: string };
    const body = Files.parse(request.body);
    const held = await holdLease(app, device, id, body.leaseToken);
    if (!held.ok) return reply.code(held.status).send({ error: held.message });
    if (!keepsRunFileText()) return { stored: 0 };
    // The computer's limits are checked again here: files and bytes per run, and which paths may be kept.
    const kept = await prisma.jobFile.findMany({ where: { jobId: held.job.id }, select: { path: true, content: true } });
    const bytesOf = (text: string | null) => (text ? Buffer.byteLength(text) : 0);
    let count = kept.length;
    let bytes = kept.reduce((sum, row) => sum + bytesOf(row.content), 0);
    const paths = new Set(kept.map((row) => row.path));
    let stored = 0;
    for (const file of body.files) {
      // Redacted again here, like every text a computer sends.
      const path = folderPath(redactText(file.path)).slice(0, 500);
      if (!path) continue;
      if (!paths.has(path) && count >= UPLOAD_FILES_MAX) break;
      const refused = refusedPath(path);
      let content = refused || file.content == null ? null : redactText(file.content);
      let truncated = file.truncated;
      if (content != null && bytesOf(content) > UPLOAD_FILE_BYTES) {
        content = sliceBytes(content, UPLOAD_FILE_BYTES);
        truncated = true;
      }
      if (content != null && bytes + bytesOf(content) > UPLOAD_TOTAL_BYTES) content = null;
      const data = {
        status: file.status,
        content,
        size: file.size,
        binary: file.binary,
        truncated,
        skipped: refused ?? (content == null && file.content != null ? "Past what one run keeps." : file.skipped ? redactText(file.skipped).slice(0, 200) : null),
      };
      await prisma.jobFile.upsert({ where: { jobId_path: { jobId: held.job.id, path } }, create: { jobId: held.job.id, path, ...data }, update: data });
      if (!paths.has(path)) {
        paths.add(path);
        count += 1;
      }
      bytes += bytesOf(content);
      stored += 1;
    }
    return { stored };
  });

  // This computer's answer to a files.request the web sent it (protocol 3).
  app.post("/api/devices/self/file-requests/:id", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    const { id } = request.params as { id: string };
    const answer = FileAnswer.parse(request.body);
    const stored = await storeAnswer(app.redis, device.id, id, answer, runtimeInstanceOf(request.headers));
    if (stored === "unknown") return reply.code(410).send({ error: "Nobody is waiting for this answer." });
    if (stored === "taken") return reply.code(409).send({ error: "This request was picked up by another Ensemble on this computer." });
    return { ok: true };
  });

  app.get("/api/devices/self/events", async (request, reply) => {
    const device = await ownDevice(app, request, reply);
    if (!device) return;
    // Chats deleted while this computer was away: their agent sessions here go once the stream is listening.
    // Projects deleted while it was away: the Codex projects Ensemble made for them here go too.
    const drain = setTimeout(() => {
      void drainAssistantSessionDeletes(app, device).catch(() => undefined);
      void drainProjectDeletes(app, device).catch(() => undefined);
    }, 2_000);
    drain.unref?.();
    const instance = runtimeInstanceOf(request.headers);
    const runtime = instance ? { instance, openedAt: Date.now() } : null;
    await sseHandler(request, reply, `device:${device.id}`, runtime ? { runtime } : {});
    if (!runtime) return;
    // Turns relayed to this computer that a runtime of it took and that is gone (it restarted) are cut off and resumed now;
    // a runtime whose stream ends and that says nothing more loses its turns after a grace (subscriptions/relay.ts).
    const streams = (other: string) => sseHub.runtimeOpen(`device:${device.id}`, other);
    runtimeConnected(device.id, runtime.instance, streams);
    reply.raw.once("close", () => runtimeDisconnected(device.id, runtime.instance, streams));
    // Two runtimes of one computer with one pairing: the newer stream stays and the older is closed, so one runtime does the work.
    publishRuntimeStream({ deviceId: device.id, userId: device.userId, name: device.name, ...runtime });
  });
}
