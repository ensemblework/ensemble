import { startMetricsServer } from "./analytics/prometheus.js";
import { flushAiActivity } from "./lib/ai-activity.js";
import { env } from "./config.js";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { hubCorsPolicy } from "./lib/hub-cors.js";
import { startScheduler } from "./jobs/scheduler.js";
import { startDocumentEnrichment } from "./context/enrich-documents.js";
import { startMeetingAi } from "./connectors/meetings/ai.js";
import { prisma } from "./lib/prisma.js";
import { redis } from "./lib/redis.js";
import { DEFAULT_INTERNAL_TOKEN } from "./bridge/auth.js";
import { assertProductionSafe } from "./lib/production.js";
import { startDeviceRevokeBus, stopDeviceRevokeBus } from "./devices/revoke-notify.js";
import { startAgentQueue } from "./workspace/worker.js";
import { startRemote } from "./remote/loop.js";
import { startLocalCloudSync } from "./cloud/computer/local.js";
import { rememberRunSecrets } from "./lib/run-secrets.js";
import { prepareSandbox, releaseSandbox } from "./workspace/sandbox/spawn.js";
import { setLocalPort } from "./workspace/engines/registry.js";
import { trustChanged } from "./workspace/trust-share.js";
import { ensureDesktopUser } from "./lib/desktop-user.js";
import { upgradeCodeFolders } from "./lib/code-folders.js";
import { repairLabelKeys } from "./labels/board-labels.js";
import { switchSandboxBetaOff } from "./lib/sandbox-beta.js";
import { serverRunsOwnCode } from "./devices/constants.js";
import { writeDiscoveryFile } from "./lib/desktop-discovery-file.js";
import { startPageSearchBackfill } from "./pages/search-backfill.js";
import { startNode } from "./node/runs.js";
import { syncClaudeAppDeletions, syncCodexAppProjects } from "./workspace/engines/app-sessions.js";

export type HubServer = {
  port: number;
  close: () => Promise<void>;
  log: FastifyBaseLogger;
};

async function pruneSkillsAtStart(app: FastifyInstance): Promise<void> {
  const { pruneKnownLeftovers } = await import("./workspace/skill-leftovers.js");
  const { pruneRunSkills } = await import("./workspace/run-skills.js");
  const removed = (await pruneKnownLeftovers(app.prisma)).flatMap((report) => report.removed.map((name) => `${report.folder}/${name}`));
  if (removed.length) app.log.info({ removed }, "took out the skill folders an older Ensemble wrote in its runs' folders");
  await pruneRunSkills();
}

export async function startHub(): Promise<HubServer> {
  assertProductionSafe(process.env);
  const app = await buildApp();
  const desktop = hubCorsPolicy().desktop;
  if (desktop) await ensureDesktopUser();
  // The OS sandbox is off by default: settings saved with the old default (on) are switched off once, before any
  // job is made. A server whose own runner runs code keeps its isolation. Idempotent; a failure is logged
  // and the Hub still starts.
  if (!serverRunsOwnCode()) {
    try {
      const switched = await switchSandboxBetaOff(prisma);
      if (switched.checked > 0) app.log.info(switched, "turned the sandbox beta off in saved settings");
    } catch (error) {
      app.log.error({ err: error }, "could not turn the sandbox beta off in saved settings");
    }
  }
  // Which OS sandbox works on this computer, found once before any job or plot starts.
  const sandbox = await prepareSandbox().catch((error: unknown) => {
    app.log.error({ err: error }, "could not check the OS sandbox");
    return null;
  });
  if (sandbox) app.log.info({ mechanism: sandbox.mechanism, strength: sandbox.strength }, sandbox.reason);

  const stopScheduler = startScheduler(app);
  const stopEnrichment = startDocumentEnrichment(app);
  const stopMeetingAi = startMeetingAi(app);
  const stopQueue = process.env.ENSEMBLE_AGENT_QUEUE === "off" ? async () => {} : startAgentQueue(app);
  // Saved run secrets are hidden from everything this computer sends or logs, from the start.
  if (desktop) await rememberRunSecrets(app.prisma, env.ENSEMBLE_DEV_USER_ID).catch((error: unknown) => app.log.error({ err: error }, "could not load saved run secrets for redaction"));
  // The browser broker and the capture service live on the computer only (docs/25 §10), never on the hosted server.
  const stopCapture = desktop ? (await import("./capture/runtime.js")).startCaptureRuntime(app) : async () => {};
  const stopRemote = desktop && process.env.ENSEMBLE_REMOTE_LOOP !== "off" ? startRemote(app) : async () => {};
  // Cloud runs this computer's own Hub started (docs/43) are followed in the agents' clouds from here.
  const stopLocalCloud = desktop ? startLocalCloudSync(app) : () => {};
  // Keep this computer awake while Ensemble's runs are active (docs/DESKTOP §12); first undo what a crash left.
  const stopAwake = desktop ? await (await import("./awake/index.js")).startAwake(app).catch((error: unknown) => {
    app.log.warn({ err: error }, "keep awake could not start");
    return async () => {};
  }) : async () => {};
  // Projects owed to the ChatGPT app's sidebar are filed once the app is found closed, and the Claude app's
  // records of sessions Ensemble deleted are removed again where the app wrote them back (workspace/engines/app-sessions.ts).
  if (desktop) void syncCodexAppProjects().catch(() => undefined);
  if (desktop) void syncClaudeAppDeletions().catch(() => undefined);
  // The runner (not an admin-only start) takes out the skill folders older releases wrote in its runs' folders, and the
  // skill texts kept for runs that no run pointed to for a month (workspace/skill-leftovers.ts, workspace/run-skills.ts).
  if (desktop && process.env.ENSEMBLE_RUNTIME_MODE !== "admin") void pruneSkillsAtStart(app).catch((error: unknown) => app.log.warn({ err: error }, "could not clean up the skill folders an older Ensemble wrote"));
  const deviceRevokeBus = await startDeviceRevokeBus();
  if (!deviceRevokeBus) {
    app.log.warn("Redis pub/sub is down, so a revoked computer is disconnected only on this API process");
  }

  let stopPageSearchBackfill = () => {};
  let stopNode = () => {};
  let exiting = false;
  const close = async (exit: boolean) => {
    if (exiting) return;
    exiting = true;
    await flushAiActivity().catch(() => undefined);
    stopPageSearchBackfill();
    stopNode();
    stopScheduler();
    stopEnrichment();
    stopMeetingAi();
    stopLocalCloud();
    // Before the queue stops: the hold ends and every change is put back while the process is still whole.
    await stopAwake().catch(() => undefined);
    await stopRemote();
    await stopQueue();
    await stopCapture();
    await releaseSandbox().catch(() => undefined);
    await stopDeviceRevokeBus();
    await app.close();
    await flushAiActivity().catch(() => undefined);
    await prisma.$disconnect();
    try {
      await redis.quit();
    } catch {
      redis.disconnect();
    }
    if (process.env.ENSEMBLE_DESKTOP === "1") {
      // PGlite keeps writes in memory until it is closed; exiting first can lose the last ones.
      const { closeDesktopDatabase } = await import("./lib/pglite-engine.js");
      await closeDesktopDatabase().catch((error: unknown) => app.log.error({ err: error }, "could not close the local database"));
    }
    if (exit) process.exit(0);
  };
  process.on("SIGINT", () => void close(true));
  process.on("SIGTERM", () => void close(true));

  if (env.ENSEMBLE_INTERNAL_TOKEN === DEFAULT_INTERNAL_TOKEN) {
    app.log.warn(
      'ENSEMBLE_INTERNAL_TOKEN is the insecure default "dev-internal-token". Set a private value before anything other than this machine can reach the API. The Context Bridge refuses this default unless ENSEMBLE_BRIDGE_ALLOW_DEFAULT_INTERNAL_TOKEN=true.',
    );
  }
  // Before the saved folders list was split, Code read the terminal's folders.
  // Copy them into the Code list once, so Code keeps working. Idempotent; a
  // failure is logged and the Hub still starts (Code then starts with no folders).
  try {
    const upgraded = await upgradeCodeFolders(prisma);
    if (upgraded > 0) app.log.info({ upgraded }, "copied saved folders into the Code folders list");
  } catch (error) {
    app.log.error({ err: error }, "could not copy saved folders into the Code folders list");
  }
  // Board labels keyed by the migration's SQL lower() get the Hub's own key (labels/board-labels.ts).
  // Idempotent; a failure is logged and the Hub still starts.
  try {
    const repaired = await repairLabelKeys(prisma);
    if (repaired > 0) app.log.info({ repaired }, "fixed board label keys");
  } catch (error) {
    app.log.error({ err: error }, "could not fix board label keys");
  }

  const host = env.HUB_API_HOST;
  if (host === "0.0.0.0" || host === "::" || host === "::0") {
    app.log.warn({ host }, "hub-api is bound to every network interface");
  }
  await app.listen({ host, port: env.HUB_API_PORT });
  const metrics = startMetricsServer();
  if (metrics) app.log.info({ port: Number(process.env.ENSEMBLE_METRICS_PORT) }, "metrics listening on 127.0.0.1");
  // After listen, so /health/ready does not wait. update.sh and the desktop sidecar both reach this.
  stopPageSearchBackfill = startPageSearchBackfill(prisma, app.log).stop;
  // Ensemble Node (docs/35) lives on the hosted server; a computer's own runtime has no rooms.
  if (!desktop && process.env.ENSEMBLE_NODE !== "off") stopNode = startNode(app);
  const bound = app.server.address();
  const port = bound && typeof bound === "object" ? bound.port : env.HUB_API_PORT;
  setLocalPort(port);
  // A computer's runtime listens on a random port: connected apps' sign-ins return here (loopback redirect).
  if (desktop && !process.env.HUB_API_PUBLIC_URL?.trim()) process.env.HUB_API_PUBLIC_URL = `http://127.0.0.1:${port}`;
  // Folders trusted here are trusted in the person's other AI tools too (on their own computer only).
  trustChanged(prisma, app.log);
  const token = process.env.ENSEMBLE_DESKTOP_TOKEN;
  if (desktop && token) {
    const file = writeDiscoveryFile(port, token);
    app.log.info({ port, discovery: file }, "desktop discovery file written");
  }
  app.log.info({ port }, `hub-api listening on ${host}:${port}`);
  return { port, close: () => close(false), log: app.log };
}

if (process.env.ENSEMBLE_DESKTOP_EMBED !== "1") {
  startHub().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
