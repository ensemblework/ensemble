import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { AwakeSettingsPatchSchema, parseAwakeSettings, type AwakeStatus } from "@ensemble/shared-types/awake";
import { AwakeEngine, currentUser, saveAwakeSettings, unsupportedStatus } from "./engine.js";
import { installGuard, removeGuard } from "./guard.js";
import { activeRuns, holdWork } from "./work.js";
import { adminPromptArgs } from "./darwin.js";
import { platformFor } from "./select.js";
import { appTrayShowing, noteTray, startTrayHelper } from "./tray-helper.js";
import { run } from "./exec.js";

let engine: AwakeEngine | null = null;

function appDataDir(): string | null {
  return process.env.ENSEMBLE_APP_DATA_DIR?.trim() || null;
}

/**
 * Starts keep awake in this computer's runtime (the desktop app's or the CLI runner's, not the CLI's admin-only
 * one). Every runtime first undoes what a runtime that stopped while holding left behind.
 */
export async function startAwake(app: FastifyInstance): Promise<() => Promise<void>> {
  const dir = appDataDir();
  if (!dir || process.env.ENSEMBLE_KEEP_AWAKE === "off") return async () => {};
  const platform = platformFor(process.platform, join(dir, "awake"));
  if (!platform) return async () => {};
  const guardInput = { dir: join(dir, "awake"), platform: process.platform };
  if (process.platform === "win32") await installGuard(guardInput).catch(() => false);
  const created = new AwakeEngine({
    appDataDir: dir,
    platform,
    countRuns: () => activeRuns(app.prisma),
    guard: { install: () => installGuard(guardInput), remove: () => removeGuard(guardInput) },
    log: { warn: (message, error) => app.log.warn({ err: error }, message), info: (message) => app.log.info(message) },
    adminSetup: async () => (await run("/usr/bin/osascript", adminPromptArgs(currentUser()), { timeoutMs: 300_000 })).code === 0,
  });
  if (process.env.ENSEMBLE_RUNTIME_MODE === "admin") {
    // The admin-only runtime only puts back what a crashed runtime left; it never holds sleep.
    await created.recover().catch((error: unknown) => app.log.warn({ err: error }, "keep awake: could not undo a previous hold"));
    return async () => {};
  }
  await created.start();
  engine = created;
  const stopTray = startTrayHelper({ appDataDir: dir, wanted: () => created.status().settings.tray, log: (message) => app.log.warn(message) });
  return async () => {
    stopTray();
    engine = null;
    await created.stop();
  };
}

async function storedStatus(): Promise<AwakeStatus> {
  const dir = appDataDir();
  const text = dir ? await readFile(join(dir, "awake.json"), "utf8").catch(() => "") : "";
  let value: unknown = {};
  try {
    value = text ? JSON.parse(text) : {};
  } catch {
    value = {};
  }
  const admin = process.env.ENSEMBLE_RUNTIME_MODE === "admin";
  return unsupportedStatus({ settings: parseAwakeSettings(value), platform: process.platform, reason: admin ? "Ensemble is not running" : undefined });
}

/** A chat turn streamed from this computer is work too, for as long as its response is open. */
export async function countTurnAsWork(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (request.method !== "POST" || !request.url.startsWith("/api/assistant/turn")) return;
  const release = holdWork("turn");
  reply.raw.once("close", release);
  reply.raw.once("finish", release);
}

/** This computer's keep-awake routes: the trays, Settings in the app and `ensemble awake` use them. */
export async function awakeRoutes(app: FastifyInstance): Promise<void> {

  app.get("/api/desktop/awake", async (request) => {
    noteTray(request.headers["x-ensemble-tray"]);
    return { ...(engine?.status() ?? (await storedStatus())), desktopTray: appTrayShowing() };
  });

  app.put("/api/desktop/awake", async (request, reply) => {
    const parsed = AwakeSettingsPatchSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "Those keep-awake settings could not be read." });
    if (engine) return engine.updateSettings(parsed.data);
    const dir = appDataDir();
    if (!dir) return reply.code(409).send({ error: "This runtime has no data folder." });
    const current = await storedStatus();
    await saveAwakeSettings(join(dir, "awake.json"), parseAwakeSettings({ ...current.settings, ...parsed.data }));
    return storedStatus();
  });

  // The desktop app is quitting: the hold ends and everything is put back before it stops this runtime.
  app.post("/api/desktop/awake/release", async () => {
    await engine?.stop();
    return { released: true };
  });

  app.post("/api/desktop/awake/sleep", async (_request, reply) => {
    if (!engine) return reply.code(409).send({ error: "Ensemble is not keeping this computer awake here." });
    await engine.sleepNow();
    return { ok: true };
  });

  app.post("/api/desktop/awake/setup", async (_request, reply) => {
    if (!engine) return reply.code(409).send({ error: "Start Ensemble first: `ensemble runner start` or the app." });
    if (process.platform !== "darwin") return engine.status();
    return engine.setup();
  });
}
