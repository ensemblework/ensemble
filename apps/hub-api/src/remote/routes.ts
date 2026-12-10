/**
 * The Mac's own remote-task settings. Nothing here is reachable from Ensemble
 * on the web: the sidecar binds loopback, and the switch can only be turned
 * on by this route.
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { env } from "../config.js";
import { appendLedger } from "../lib/ledger.js";
import { resolve } from "node:path";
import { expandHome, resolveWorkFolder } from "../workspace/guard.js";
import { isFolder } from "../workspace/run-files.js";
import { pruneKnownLeftovers, pruneSkillLeftovers } from "../workspace/skill-leftovers.js";
import { checkApiBase, hostedClient, registerDevice, RemoteError } from "./client.js";
import { parseRegistered } from "./contract.js";
import { deviceCapabilities, devicePlatform, REMOTE_NOTICE, remotePresence, stopRemoteWork, wakeRemote } from "./loop.js";
import { dropDeviceToken, loadSettings, readDeviceToken, saveDeviceToken, saveSettings, updateSettings, type CaptureSites, type SharedFolder } from "./store.js";
import { loadSealKey, makeSealKey, saveSealKey } from "../credentials/seal-key.js";
import { MAX_SITES, siteLists } from "../browser/privacy.js";
import { localOnly, LOCAL_ONLY_REFUSAL } from "../desktop/mode.js";

const CODE = /^[A-Za-z0-9]{8}$/;

function loopback(ip: string): boolean {
  const host = ip.replace(/^::ffff:/, "");
  return host === "127.0.0.1" || host === "::1";
}

async function status(app: FastifyInstance) {
  const settings = loadSettings();
  const token = await readDeviceToken();
  const presence = remotePresence();
  return {
    apiBase: process.env.ENSEMBLE_REMOTE_API?.trim().replace(/\/+$/, "") || settings.apiBase,
    deviceName: settings.deviceName,
    deviceId: settings.deviceId,
    paired: Boolean(token && settings.pairedAt),
    enabled: settings.enabled,
    acceptWebApprovals: settings.acceptWebApprovals,
    browseFiles: settings.browseFiles,
    webEdit: settings.webEdit,
    webTerminal: settings.webTerminal,
    evidenceUpload: settings.evidenceUpload,
    captureSites: settings.captureSites,
    askBeforeBrowsing: settings.askBeforeBrowsing,
    online: presence.online,
    lastHeartbeatAt: presence.lastHeartbeatAt || null,
    disconnected: settings.disconnected,
    unreachable: settings.unreachable,
    folders: settings.folders,
    platform: devicePlatform(),
    // The key the web encrypts secrets for, to compare with the web (B12), and how runs here get secrets.
    sealKey: token && settings.pairedAt ? (loadSealKey()?.info ?? null) : null,
    secretsMode: settings.secretsMode,
  };
}

/** Registers this computer with an account using a one-time pairing code, and keeps its device token. */
export async function pairComputer(app: FastifyInstance, body: { apiBase: string; code: string; name?: string }): Promise<void> {
  const settings = loadSettings();
  // Each pairing has its own key pair (B12): the web pins this one for the new pairing; the old one goes once it is accepted.
  const sealKey = makeSealKey();
  const base = checkApiBase(body.apiBase);
  const registered = await registerDevice(base, {
    code: body.code.trim().toUpperCase(),
    name: body.name?.trim() || settings.deviceName,
    platform: devicePlatform(),
    appVersion: process.env.ENSEMBLE_APP_VERSION ?? "0.1.0",
    capabilities: { ...(await deviceCapabilities(app)), sealKey: sealKey.info },
  });
  const parsed = parseRegistered(registered);
  await saveDeviceToken(parsed.token, base);
  saveSealKey(sealKey, parsed.deviceId);
  saveSettings({
    ...loadSettings(),
    apiBase: base,
    deviceId: parsed.deviceId,
    deviceName: body.name?.trim() || parsed.name || settings.deviceName,
    pairedAt: new Date().toISOString(),
    enabled: false,
    disconnected: null,
    unreachable: null,
  });
  await appendLedger({ userId: env.ENSEMBLE_DEV_USER_ID, actor: "me", action: "remote.pair", payload: { apiBase: base, deviceId: parsed.deviceId, name: body.name ?? settings.deviceName } });
}

/** Turns remote tasks on for a paired computer (what "Run tasks" in the app and `ensemble login` do). */
export function enableRemote(): void {
  saveSettings({ ...loadSettings(), enabled: true, disconnected: null, unreachable: null });
  wakeRemote();
}

/** Revokes this computer's pairing on the account (best effort) and forgets it here. */
export async function unpairComputer(app: FastifyInstance, log: { warn: (input: unknown, message: string) => void }): Promise<void> {
  await stopRemoteWork(app, "This Mac was unpaired. Remote tasks were turned off.", "cancelled");
  const settings = loadSettings();
  const token = await readDeviceToken();
  const baseValue = process.env.ENSEMBLE_REMOTE_API?.trim() || settings.apiBase;
  if (token && baseValue) {
    try {
      await hostedClient(checkApiBase(baseValue), token).unpairSelf();
    } catch (error) {
      log.warn({ err: error }, "could not revoke hosted device during local unpair");
    }
  }
  await dropDeviceToken();
  updateSettings({ enabled: false, pairedAt: null, deviceId: null, disconnected: null, unreachable: null });
  wakeRemote();
  await appendLedger({ userId: env.ENSEMBLE_DEV_USER_ID, actor: "me", action: "remote.unpair", payload: {} });
}

export async function remoteRoutes(app: FastifyInstance): Promise<void> {
  const userId = env.ENSEMBLE_DEV_USER_ID;

  app.get("/api/remote", async () => status(app));

  app.put("/api/remote", async (request, reply) => {
    if (!loopback(request.ip)) return reply.code(403).send({ error: "Remote tasks can only be changed on this Mac." });
    const body = z
      .object({
        enabled: z.boolean().optional(),
        acceptWebApprovals: z.boolean().optional(),
        browseFiles: z.boolean().optional(),
        webEdit: z.boolean().optional(),
        webTerminal: z.boolean().optional(),
        evidenceUpload: z.boolean().optional(),
        captureSites: z.object({ never: z.array(z.string().max(300)).max(MAX_SITES), preview: z.array(z.string().max(300)).max(MAX_SITES) }).strict().optional(),
        askBeforeBrowsing: z.boolean().optional(),
        apiBase: z.string().max(300).nullable().optional(),
        deviceName: z.string().min(1).max(60).optional(),
      })
      .parse(request.body);
    const current = loadSettings();
    let captureSites: CaptureSites | undefined;
    if (body.captureSites) {
      const lists = siteLists(body.captureSites);
      if ("error" in lists) return reply.code(400).send({ error: lists.error });
      captureSites = lists;
    }
    let apiBase = current.apiBase;
    if (body.apiBase !== undefined) apiBase = body.apiBase ? checkApiBase(body.apiBase) : null;
    if (body.enabled === true) {
      if (localOnly()) return reply.code(409).send({ error: LOCAL_ONLY_REFUSAL });
      const token = await readDeviceToken();
      const base = process.env.ENSEMBLE_REMOTE_API?.trim() || apiBase;
      if (!token || !base) return reply.code(400).send({ error: "Pair this Mac with Ensemble on the web first." });
    }
    const next = saveSettings({
      ...current,
      apiBase,
      ...(body.deviceName ? { deviceName: body.deviceName } : {}),
      ...(body.enabled === undefined ? {} : { enabled: body.enabled }),
      ...(body.acceptWebApprovals === undefined ? {} : { acceptWebApprovals: body.acceptWebApprovals }),
      ...(body.browseFiles === undefined ? {} : { browseFiles: body.browseFiles }),
      ...(body.webEdit === undefined ? {} : { webEdit: body.webEdit }),
      ...(body.webTerminal === undefined ? {} : { webTerminal: body.webTerminal }),
      ...(body.evidenceUpload === undefined ? {} : { evidenceUpload: body.evidenceUpload }),
      ...(captureSites ? { captureSites } : {}),
      ...(body.askBeforeBrowsing === undefined ? {} : { askBeforeBrowsing: body.askBeforeBrowsing }),
      ...(body.enabled === true ? { disconnected: null, unreachable: null } : {}),
      ...(body.enabled === false
        ? { disconnected: { at: new Date().toISOString(), reason: REMOTE_NOTICE.switchedOff }, unreachable: null }
        : {}),
    });
    if (body.enabled !== undefined || body.acceptWebApprovals !== undefined || body.browseFiles !== undefined || body.webEdit !== undefined || body.webTerminal !== undefined || body.evidenceUpload !== undefined) {
      const action =
        body.enabled === true
          ? "remote.enable"
          : body.enabled === false
            ? "remote.disable"
            : body.acceptWebApprovals !== undefined
              ? "remote.web_approvals"
              : body.browseFiles !== undefined
                ? "remote.browse_files"
                : body.webEdit !== undefined
                  ? "remote.web_edit"
                  : body.webTerminal !== undefined
                    ? "remote.web_terminal"
                    : "remote.evidence_upload";
      await appendLedger({ userId, actor: "me", action, payload: { enabled: next.enabled, acceptWebApprovals: next.acceptWebApprovals, browseFiles: next.browseFiles, webEdit: next.webEdit, webTerminal: next.webTerminal, evidenceUpload: next.evidenceUpload } });
    }
    if (body.askBeforeBrowsing !== undefined) await appendLedger({ userId, actor: "me", action: "remote.ask_before_browsing", payload: { askBeforeBrowsing: next.askBeforeBrowsing } });
    // The sites themselves stay on this computer: the ledger keeps how many.
    if (captureSites) await appendLedger({ userId, actor: "me", action: "remote.capture_sites", payload: { never: captureSites.never.length, preview: captureSites.preview.length } });
    if (body.enabled === false) await stopRemoteWork(app, REMOTE_NOTICE.switchedOff, "cancelled");
    wakeRemote();
    return status(app);
  });

  app.post("/api/remote/pair", async (request, reply) => {
    if (!loopback(request.ip)) return reply.code(403).send({ error: "Pairing can only be done on this Mac." });
    if (localOnly()) return reply.code(409).send({ error: LOCAL_ONLY_REFUSAL });
    const body = z.object({ apiBase: z.string().min(1).max(300), code: z.string(), name: z.string().min(1).max(60).optional() }).parse(request.body);
    if (!CODE.test(body.code.trim())) return reply.code(400).send({ error: "The pairing code is 8 letters or numbers." });
    try {
      await pairComputer(app, body);
    } catch (error) {
      if (error instanceof RemoteError) return reply.code(error.status || 502).send({ error: error.message });
      throw error;
    }
    return status(app);
  });

  app.post("/api/remote/unpair", async (request, reply) => {
    if (!loopback(request.ip)) return reply.code(403).send({ error: "Unpair can only be done on this Mac." });
    await unpairComputer(app, request.log);
    return reply.code(200).send(await status(app));
  });

  app.post("/api/remote/folders", async (request, reply) => {
    if (!loopback(request.ip)) return reply.code(403).send({ error: "Folders can only be shared from this Mac." });
    const body = z
      .object({
        label: z.string().min(1).max(60),
        path: z.string().min(1).max(1000),
        kind: z.enum(["folder", "repo"]).default("folder"),
        access: z.enum(["review", "read-write"]).default("review"),
      })
      .parse(request.body);
    if (/[/\\]/.test(body.label)) return reply.code(400).send({ error: "The label is a name, not a path." });
    const path = await resolveWorkFolder(body.path);
    const current = loadSettings();
    const folder: SharedFolder = { label: body.label.trim(), path, kind: body.kind, access: body.access };
    const folders = [...current.folders.filter((row) => row.label !== folder.label), folder];
    updateSettings({ folders });
    await appendLedger({ userId, actor: "me", action: "remote.folder", payload: { label: folder.label, kind: folder.kind, access: folder.access } });
    return { folders };
  });

  // `ensemble skills prune` (docs/26): the skill folders an older Ensemble wrote, in one folder or in every folder this computer's runs used.
  app.post("/api/remote/skills/prune", async (request, reply) => {
    if (!loopback(request.ip)) return reply.code(403).send({ error: "Skill folders are cleaned up on this computer only." });
    const body = z.object({ path: z.string().min(1).max(1000).optional() }).parse(request.body ?? {});
    if (!body.path) return { folders: await pruneKnownLeftovers(app.prisma) };
    const folder = resolve(expandHome(body.path));
    if (!(await isFolder(folder))) return reply.code(400).send({ error: `${folder} is not a folder.` });
    const report = await pruneSkillLeftovers(folder);
    return { folders: report ? [report] : [] };
  });

  app.delete("/api/remote/folders/:label", async (request, reply) => {
    if (!loopback(request.ip)) return reply.code(403).send({ error: "Folders can only be shared from this Mac." });
    const { label } = request.params as { label: string };
    const current = loadSettings();
    updateSettings({ folders: current.folders.filter((row) => row.label !== label) });
    return reply.code(204).send();
  });
}
