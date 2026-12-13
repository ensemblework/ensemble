/**
 * A node's own hands on its owner's paired computer (B9, docs/35 §8.9): run a command, read git, call a
 * development server on localhost, write, move or delete a file, take a screenshot of a terminal, bring
 * a file or a folder into the chat, put a file the owner attached on the computer, run a command as the
 * administrator, and browse and capture, without starting an agent session. Each call goes to the computer as `node.tool.request` (devices/file-relay.ts), which
 * judges it by its own policy (device-tools/policy.ts: the hard floor, the owner's answers, attended or
 * unattended) and runs it under its sandbox. A call without a folder works in the node's own folder on
 * the computer (nodeTools 2). The first use of a folder asks the owner once, on a card in this chat
 * (node/device-tool-decisions.ts): the call waits for the answer and goes on by itself. Public web pages
 * need no answer unless the owner asks before browsing. Only in a turn only the owner reads and
 * started: what a command prints never reaches a room with other people.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Device, NodeAgent, PrismaClient } from "@prisma/client";
import { pickRunProfile } from "@ensemble/shared-types";
import { defineTool, toolOk, ToolBlockedError, type AnyHubTool, type ToolContext, type ToolResult } from "../assistant/types.js";
import { deviceOnline } from "../devices/constants.js";
import { folderLabels } from "../devices/labels.js";
import { askDeviceFor } from "../devices/file-relay.js";
import { openToolRun, quietRun, stopRunOnComputer, swapSignInRun, toolRunOf, toolRunOutput } from "../devices/tool-runs.js";
import { appendLedger } from "../lib/ledger.js";
import { loadSettings } from "../lib/settings.js";
import { truncateText } from "../lib/text.js";
import { FLIGHTS_API, READ_API, SEARCH_API, SELECT_API, LIVE_API, LOGIN_CHECKS_API, CodeAnswer, NODE_FILE_MAX_BYTES, NODE_FILES_API, NODE_TOOL_FOREGROUND_MS, NODE_TOOL_MAX_SECONDS, NODE_TOOL_WRITE_BYTES, NODE_TOOLS_OWN_FOLDER, NodeCaptureAnswer, NodeToolAsk, NodeToolRequest, WEB_TOOLS } from "../remote/contract.js";
import { BROWSER_TOOLS } from "../browser/tool-specs.js";
import { graphTools } from "../assistant/tools/graph.js";
import { webPageTools } from "../assistant/tools/web-page.js";
import { trustForIngested } from "../bridge/text.js";
import { COMPUTER_FOUND, computerNothing, computerNothingWhy, computerReadFailure, computerReadNotRead, computerSearchInput, computerSearchResults, fellBack, fellBackLine, LOCAL_ONLY_NOTHING, webLocalOnly } from "../assistant/tools/computer-web.js";
import { findInSnapshot } from "../browser/find.js";
import { flightQuery, FLIGHTS_NOT_SHOP } from "../browser/flights/parse.js";
import { moneyClick, moneyClickAt, moneyClickMessage, moneyInForm, moneyOnPage, refLabel, unknownTargetMessage } from "../browser/risky.js";
import { CAPTURE_TOOLS } from "../capture/tool-specs.js";
import { dangerousCommand, dangerousMessage, needsAdministrator } from "../device-tools/dangerous.js";
import { grantUpload } from "../evidence/grants.js";
import { claimOwnerAsked, postPreviewCard, settleHeld } from "../evidence/held.js";
import { ownerAskedFor, type OwnerAsked } from "../desktop/control/owner-asked.js";
import { postLoginCard } from "./logins.js";
import { replaceSignInRun } from "./device-codes.js";
import { nodeSaveFileTool, sizeText } from "../assistant/tools/save-file.js";
import { diskName } from "../files/attached.js";
import { findAttachment, grantDownload } from "./attachments.js";
import { askOwner, awaitAnswer, computerCard, markGrantsUsed, noticeAsked, ownerName, pendingGrants, permissionWaitMs, placeOf, waitForOwner, watchDecision } from "./device-tool-decisions.js";
import { computerWorkAsks } from "./sessions.js";
import { helperFolders, helperGrant } from "./helpers.js";
import { ownerMedia, rememberCaptured, shownKinds } from "./media.js";
import { requestPark } from "./queue.js";
import { askSudo } from "./sudo.js";
import { ENSEMBLE_IN_BROWSER, ensembleAppOrigin } from "../lib/ensemble-origins.js";
import { liveTools } from "./live-views.js";
import { desktopTools } from "../desktop/control/node-tools.js";
import { OWNER_SCREEN_TARGET } from "../desktop/control/tool-specs.js";
import type { NodeScope } from "./tools.js";
import { postMessage } from "./store.js";

const ASK_MS = 30_000;
/** A command's answer comes within its foreground minute, plus the way there and back. */
const RUN_ASK_MS = NODE_TOOL_FOREGROUND_MS + 25_000;
const OUTPUT_READ_BYTES = 60_000;
/** One call asks its owner at most this often (each answer covers one folder or address). */
const MAX_ASKS = 3;
/** What a terminal screenshot's screen gives the node as text. */
const SCREEN_CHARS = 8_000;
/** A file up to 100 MB (or a folder zipped first) on its way to or from the computer. */
const SHARE_ASK_MS = 5 * 60_000;

type Redisish = Parameters<typeof openToolRun>[0];

/** What a call needs of the computer: the browser and capture tools (by tool name), a nodeTools 2 feature, a nodeFiles 1 one, or live sessions (what it lets the node do there). */
export type Need = { browser?: string; ownFolder?: string; nodeFiles?: string; live?: string };

const nodeToolsOf = (device: Pick<Device, "capabilities">): number => {
  const value = (device.capabilities as { nodeTools?: unknown } | null)?.nodeTools;
  return typeof value === "number" ? value : 0;
};

/** The owner's computer for a node tool: by name, else the one online; it must be new enough (and, for the browser and capture tools, have them). */
export async function toolComputer(prisma: PrismaClient, ownerId: string, name: string | undefined, need?: Need): Promise<Device> {
  const devices = await prisma.device.findMany({ where: { userId: ownerId, revokedAt: null }, orderBy: { lastSeenAt: "desc" } });
  if (!devices.length) throw new ToolBlockedError("Your owner has no paired computer.", "They can pair one with `ensemble login` (the Ensemble CLI) or the Ensemble desktop app.");
  const wanted = name?.trim().toLowerCase();
  const device = wanted && wanted !== "any" ? devices.find((row) => row.name.toLowerCase() === wanted || row.id === name) : devices.find((row) => deviceOnline(row.lastSeenAt));
  if (!device) throw new ToolBlockedError(wanted && wanted !== "any" ? `There is no computer called “${name}”.` : "None of your owner's computers is online.", `Their computers: ${devices.map((row) => row.name).join(", ")}.`);
  if (!deviceOnline(device.lastSeenAt)) throw new ToolBlockedError(`${device.name} is offline.`, "Ensemble must be running there (`ensemble runner start`).");
  const caps = (device.capabilities ?? {}) as { nodeTools?: unknown; nodeFiles?: unknown; browser?: unknown; logins?: unknown; capture?: { browser?: unknown } | null };
  if (nodeToolsOf(device) < 1) {
    throw new ToolBlockedError(`Update Ensemble on ${device.name}: it is too old to let a node use it directly.`, "Your owner updates it there (`ensemble update`, or the desktop app's update). Until then, have a coding agent do it (node_session_start).");
  }
  const live = (device.capabilities as { live?: unknown } | null)?.live;
  if (need?.live && !(typeof live === "number" && live >= LIVE_API)) {
    throw new ToolBlockedError(`Update Ensemble on ${device.name} (\`ensemble update\`, or the desktop app's update) to ${need.live}.`, "Your owner updates it there; until then use computer_run, or computer_terminal_screenshot for a picture.");
  }
  if (need?.ownFolder && nodeToolsOf(device) < NODE_TOOLS_OWN_FOLDER) {
    throw new ToolBlockedError(`Update Ensemble on ${device.name} (\`ensemble update\`, or the desktop app's update) to ${need.ownFolder}.`, "Your owner updates it there; tell them in one line if it matters now.");
  }
  if (need?.nodeFiles && !(typeof caps.nodeFiles === "number" && caps.nodeFiles >= NODE_FILES_API)) {
    throw new ToolBlockedError(`Update Ensemble on ${device.name} (\`ensemble update\`, or the desktop app's update) to ${need.nodeFiles}.`, "Your owner updates it there; tell them in one line if it matters now.");
  }
  if (need?.browser) {
    if (typeof caps.browser !== "number" || caps.browser < 1) {
      throw new ToolBlockedError(`Update Ensemble on ${device.name}: it is too old to browse or capture for a node.`, "Your owner updates it there (`ensemble update`, or the desktop app's update).");
    }
    if (need.browser === "browser_select_option" && caps.browser < SELECT_API) {
      throw new ToolBlockedError(`Update Ensemble on ${device.name} to use browser_select_option: it is too old for it.`, "Your owner updates it there (`ensemble update`, or the desktop app's update). Until then click the dropdown with browser_click and click the option.");
    }
    if (need.browser === "browser_flights" && caps.browser < FLIGHTS_API) {
      throw new ToolBlockedError(
        `Update Ensemble on ${device.name} to use browser_flights: it is too old for it.`,
        "Your owner updates it there (`ensemble update`, or the desktop app's update). Until then read Google Flights for the day with browser_extract: https://www.google.com/travel/flights?q=Flights%20to%20DEL%20from%20BLR%20on%202026-12-04%20oneway (your route and day), look only.",
      );
    }
    if (need.browser === "web_search" && caps.browser < SEARCH_API) {
      throw new ToolBlockedError(`Update Ensemble on ${device.name} to use web_search: it is too old for it.`, "Your owner updates it there (`ensemble update`, or the desktop app's update). Until then search with hub_web_search.");
    }
    if ((need.browser === "web_read" || need.browser === "web_map") && caps.browser < READ_API) {
      throw new ToolBlockedError(`Update Ensemble on ${device.name} to use ${need.browser}: it is too old for it.`, "Your owner updates it there (`ensemble update`, or the desktop app's update). Until then read a page with browser_extract, or hub_read_web_page.");
    }
    if (WEB_TOOLS.includes(need.browser) && caps.browser < 2) {
      throw new ToolBlockedError(`Update Ensemble on ${device.name} to use ${need.browser}: it is too old for it.`, "Your owner updates it there (`ensemble update`, or the desktop app's update). Until then use browser_open and browser_screenshot.");
    }
    if (need.browser === "browser_login_needed" && (typeof caps.logins !== "number" || caps.logins < 1)) {
      throw new ToolBlockedError(`Update Ensemble on ${device.name}: it is too old to hand a sign-in to your owner.`, "Your owner updates it there (`ensemble update`, or the desktop app's update), or signs in by hand in the browser there.");
    }
    if (need.browser === "browser_login_check" && (typeof caps.logins !== "number" || caps.logins < LOGIN_CHECKS_API)) {
      throw new ToolBlockedError(`Update Ensemble on ${device.name} to check a sign-in from here.`, "Their card in this chat still works: your owner presses I'm done there, and you are woken when they are signed in.");
    }
    if (caps.capture?.browser === false && need.browser !== "capture_status") {
      throw new ToolBlockedError(`${device.name} has no browser for Ensemble yet.`, "Your owner runs `ensemble capture setup` there once; it installs one. capture_status says what else that computer can capture.");
    }
  }
  return device;
}

type Mode = { attended: boolean; delivery: "local" | "commit" | "push"; network: boolean; askBeforeBrowsing: boolean };

/** Attended unless the owner's run profile for this node runs unattended (and they did not ask this node to check first); whether they ask before browsing. */
export async function modeFor(prisma: PrismaClient, node: NodeAgent): Promise<Mode> {
  const settings = await loadSettings(prisma, node.userId);
  const profile = pickRunProfile(settings, node.runProfileId);
  return { attended: computerWorkAsks(node) || profile.mode !== "unattended", delivery: profile.delivery, network: profile.network, askBeforeBrowsing: settings.node.askBeforeBrowsing };
}

/** What a "This mission" answer covers: the plan the turn works for, else this conversation (its shared or private thread). */
export function missionOf(scope: Pick<NodeScope, "plan" | "privateTo"> & { room: Pick<NodeScope["room"], "id"> }): string {
  return scope.plan?.planId ?? `conversation:${scope.room.id}:${scope.privateTo ? "private" : "shared"}`;
}

type Called = { device: Device; status: number; body: Record<string, unknown> };

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** One call as a tool builds it; the node, mission, mode and answers are added on the way. */
type ToolCall = DistributiveOmit<z.input<typeof NodeToolRequest>, "id" | "nodeId" | "mission" | "attended" | "grants" | "operationId" | "nodeSlug">;

/** What the ledger keeps of a call: the folder or address and the program, never what it printed. */
function ledgerOf(call: ToolCall): Record<string, string | null> {
  if (call.tool === "browser" || call.tool === "capture") return { name: call.name, origin: typeof call.input?.url === "string" ? safeOrigin(call.input.url) : null };
  if (call.tool === "http" || call.tool === "secret_http") return { origin: safeOrigin(call.url) };
  if (call.tool === "run" || call.tool === "terminal" || call.tool === "sudo") return { folder: call.folder ?? null, program: call.command.trim().split(/\s+/)[0]?.slice(0, 60) ?? "", ...(call.tool === "sudo" ? { sudo: "yes" } : {}) };
  if (call.tool === "git") return { folder: call.folder ?? null, op: call.op };
  if (call.tool === "run_stop") return { run: call.runId };
  if (call.tool === "desktop") return { name: call.name };
  return { folder: call.folder ?? null, action: call.action };
}

/** The call exactly as the node made it, for the note that has it make the call again. */
export function callText(name: string, input: unknown): string {
  return truncateText(`${name} ${JSON.stringify(input ?? {})}`, 800);
}

type CallOptions = {
  timeoutMs: number;
  /** What the node tried, in a line for its owner ("Run: npm test"). */
  describe: string;
  /** The call exactly (`callText`). */
  again: string;
  before?: (device: Device) => Promise<void | Record<string, unknown>>;
  need?: Need;
};

/**
 * Sends one call to the computer and reads its answer. A call that needs the owner's answer asks on a
 * card in this chat and waits for it: allowed, the same call goes again with the answer; denied, the
 * node hears no; not answered in time (or the owner wrote meanwhile), the turn parks.
 */
/** Options of the browser tools a computer before `capabilities.browser` 2 refuses: left out there, so the call still works. */
const BROWSER_2_OPTIONS = ["focus", "clean", "mode"] as const;

/** The request as this computer takes it: a 0.6.0 one gets the browser tools' older inputs (its input checks are strict). */
export function forComputer<T extends Record<string, unknown>>(device: Pick<Device, "capabilities">, request: T): T {
  const caps = (device.capabilities ?? {}) as { browser?: unknown; logins?: unknown };
  const input = request.input;
  if (request.tool !== "browser" || !input || typeof input !== "object") return request;
  const older = { ...(input as Record<string, unknown>) };
  if (!(typeof caps.browser === "number" && caps.browser >= 2)) for (const key of BROWSER_2_OPTIONS) delete older[key];
  // A sign-in's purpose (a human check) is for logins 2; an older computer finds a human check itself.
  if (request.name === "browser_login_needed" && !(typeof caps.logins === "number" && caps.logins >= LOGIN_CHECKS_API)) delete older.purpose;
  return Object.keys(older).length === Object.keys(input).length ? request : { ...request, input: older };
}

export async function callComputer(ctx: ToolContext, scope: NodeScope, computer: string | undefined, request: ToolCall, options: CallOptions): Promise<Called | ToolResult> {
  const { prisma, node } = scope;
  if (!scope.ownerOnly || scope.lineage.fromNonOwner) throw new ToolBlockedError("Your owner's computer is used only in a chat with just your owner, started by them.");
  const device = await toolComputer(prisma, node.userId, computer, options.need);
  const mode = await modeFor(prisma, node);
  for (let asks = 0; ; asks += 1) {
    const extra = (await options.before?.(device)) ?? {};
    const grants = await pendingGrants(prisma, node.userId, node.id, device.id, missionOf(scope));
    const operationId = `${scope.turnId}:${randomUUID()}`;
    // Public web pages need no answer on the computer (device-tools/policy.ts) unless the owner asks to be asked, there or here.
    const data = { ...forComputer(device, request), ...extra, nodeId: node.id, nodeSlug: node.slug, mission: missionOf(scope), attended: mode.attended, grants, operationId, ...(mode.askBeforeBrowsing ? { askBeforeBrowsing: true } : {}) } as Record<string, unknown>;
    const raw = await askDeviceFor(ctx.app.redis, { deviceId: device.id, event: "node.tool.request", data }, options.timeoutMs);
    if (!raw) throw new ToolBlockedError(`${device.name} did not answer. It may be asleep or busy; try again.`);
    const answer = CodeAnswer.safeParse(raw);
    if (!answer.success) throw new ToolBlockedError(`${device.name} sent an answer that could not be read.`);
    const body = (answer.data.body && typeof answer.data.body === "object" ? answer.data.body : {}) as Record<string, unknown>;
    const used = Array.isArray(body.grantsUsed) ? body.grantsUsed.filter((id): id is string => typeof id === "string") : [];
    if (used.length) await markGrantsUsed(prisma, used);
    if (answer.data.status === 428) {
      const ask = NodeToolAsk.safeParse(body.ask);
      if (!ask.success) throw new ToolBlockedError(`${device.name} asked for an answer that could not be read.`);
      if (asks >= MAX_ASKS) throw new ToolBlockedError(`${device.name} still needs your owner's answer for this call after ${MAX_ASKS} answers.`, "Try a narrower call, or say what it needs.");
      const result = await askAndWait(ctx, scope, device, ask.data, options);
      if (result) return result;
      continue;
    }
    if (answer.data.status >= 400) {
      const why = typeof body.error === "string" ? body.error : `status ${answer.data.status}`;
      throw new ToolBlockedError(`${device.name} refused: ${why}`, answer.data.status === 403 ? "That is the computer's hard floor (keys, Ensemble's own data, system folders, dangerous commands), not a setting to work around." : undefined);
    }
    await appendLedger({ userId: node.userId, actor: "agent", action: `node.device_tool.${request.tool}`, payload: { nodeId: node.id, deviceId: device.id, ...ledgerOf(request), operationId } });
    if (typeof body.fileTrackingError === "string") await postMessage(prisma, { roomId: scope.room.id, userId: node.userId, authorKind: "node", authorNodeId: node.id, kind: "error", body: body.fileTrackingError.slice(0, 1000), data: { type: "file_tracking" }, visibleTo: [node.userId], clientId: `files-warning:${scope.turnId}` });
    return { device, status: answer.data.status, body };
  }
}

/**
 * The owner's card for what the computer asked, in this chat, and the wait for its answer. Null when
 * they allowed it (the call goes again); else what the node is told: no, or that its turn parks.
 */
async function askAndWait(ctx: ToolContext, scope: NodeScope, device: Device, ask: NodeToolAsk, options: CallOptions): Promise<ToolResult | null> {
  const { prisma, node } = scope;
  const tool = {
    nodeId: node.id,
    nodeSlug: node.slug,
    roomId: scope.room.id,
    private: Boolean(scope.privateTo),
    planId: scope.plan?.planId ?? null,
    planStep: scope.plan?.planStep ?? null,
    mission: missionOf(scope),
    deviceId: device.id,
    deviceName: device.name,
    capability: ask.capability,
    target: ask.target,
    label: ask.label,
    scope: ask.scope,
    ...(ask.screen ? { screen: ask.screen } : {}),
  };
  const asked = await askOwner(ctx.app, node.userId, tool, options.describe, ask.weak);
  const card = await computerCard(ctx.app, asked.row, {
    node,
    roomId: scope.room.id,
    private: Boolean(scope.privateTo),
    rootMessageId: scope.lineage.rootMessageId,
    botDepth: scope.lineage.botDepth,
    call: options.describe,
    planId: tool.planId,
    planStep: tool.planStep,
  });
  if (asked.created) await noticeAsked(ctx.app, asked.row, scope.room.id, card.id);
  const answered = await waitForOwner(
    { turnId: scope.turnId, ownerId: node.userId, nodeId: node.id, roomId: scope.room.id, private: Boolean(scope.privateTo), threadRootId: scope.lineage.rootMessageId },
    card.id,
    (signal) => awaitAnswer(ctx.app, asked.row.id, signal, permissionWaitMs(), { roomId: tool.roomId, private: tool.private, planId: tool.planId, planStep: tool.planStep, retry: options.again }),
  );
  const where = placeOf(tool);
  if (answered?.status === "decided" && answered.decision === "allow") return null;
  const ownScreen = ownScreenInstead(device, ask);
  if (answered?.status === "decided") return toolOk(`Your owner chose not to allow this call (${options.describe}) ${where}. ${ownScreen ?? "Continue without it, or say what cannot be done without it."}`, { allowed: false });
  if (answered) return toolOk(`Your owner did not answer the card about ${options.describe} ${where}, and it closed. ${ownScreen ?? "Continue without it, or ask again later if it is still needed."}`, { allowed: false });
  // Not answered yet: the answer wakes this conversation or step later, with this call to make again.
  watchDecision(ctx.app, asked.row.id);
  const waits = `Waiting for ${await ownerName(prisma, node.userId)} to answer the card about ${options.describe} (${where}).`;
  requestPark(scope.turnId, waits);
  return toolOk(`${waits} End your turn now without a reply: you continue when they answer.`, { waitingForOwner: true, card: card.id });
}

/** Where the owner's own screen was not allowed: the node's own screen, when it is ready on that computer, does the work without them. */
function ownScreenInstead(device: Pick<Device, "capabilities">, ask: NodeToolAsk): string | null {
  if (ask.capability !== "desktop" || ask.target !== OWNER_SCREEN_TARGET) return null;
  const caps = (device.capabilities ?? {}) as { desktopReadiness?: { agentScreen?: { ready?: unknown } } | null };
  return caps.desktopReadiness?.agentScreen?.ready === true ? 'Your own screen is ready: use screen "agent" for this.' : null;
}

function safeOrigin(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export const isResult = (value: Called | ToolResult): value is ToolResult => !("device" in value);

/** A computer without nodeFiles shares files only: a folder there asks for the update instead of failing darkly. */
async function olderShare(prisma: PrismaClient, ownerId: string, computer: string | undefined, error: unknown): Promise<never> {
  if (error instanceof ToolBlockedError && /not a regular file|Name a file inside the folder/.test(error.message)) {
    const device = await toolComputer(prisma, ownerId, computer).catch(() => null);
    const caps = (device?.capabilities ?? {}) as { nodeFiles?: unknown };
    if (device && !(typeof caps.nodeFiles === "number" && caps.nodeFiles >= NODE_FILES_API)) {
      throw new ToolBlockedError(`Update Ensemble on ${device.name} (\`ensemble update\`, or the desktop app's update) to share a folder: it is zipped there.`, "Until then, zip it with computer_run (`zip -r results.zip results`) and share the .zip.");
    }
  }
  throw error;
}

const Computer = z.string().max(120).optional().describe("The computer's name, when your owner has more than one.");
const Folder = z
  .string()
  .min(1)
  .max(4096)
  .optional()
  .describe("Omit it to work in your own folder on the computer. Or a folder the computer shares with Ensemble (its label, or a path node_computer_files lists), or a project folder's full path.");

/** A command no answer runs (the hard floor's list, checked again on the computer): refused before anything is sent. */
export function refuseDangerous(command: string, root = false): void {
  const hit = dangerousCommand(command, { root });
  if (hit) throw new ToolBlockedError(dangerousMessage(hit));
}

/**
 * Commands that sign in a command-line tool (`az login`, `gh auth login`, `aws sso login`, `wandb login`,
 * `gcloud auth login`, `gcloud init`…: a `login` word of their own): they wait for the owner (a code on a
 * card, or a page in the computer's sign-in browser), so they run in the background for up to 15 minutes.
 */
export const SIGN_IN_COMMAND = /(?:^|[\s"'(;&|])(?:login|gcloud\s+init|aws\s+configure\s+sso|claude\s+setup-token|doctl\s+auth\s+init|oci\s+session\s+authenticate|gh\s+auth\s+refresh)(?=$|[\s"');&|])/i;
const SIGN_IN_SECONDS = 900;

/**
 * Which sign-in a command is: its program and subcommand, without options (`az login` for
 * `az login --use-device-code`, `gh auth login` for `gh auth login --web`). One attempt at a time per
 * node and computer: a newer one replaces the older.
 */
export function signInWhich(command: string): string | null {
  const match = SIGN_IN_COMMAND.exec(command);
  if (!match) return null;
  const phrase = match[0].replace(/^[\s"'(;&|]/, "");
  const before = command.slice(0, match.index + match[0].length - phrase.length);
  const segment = before.slice(Math.max(...[";", "&", "|", "(", '"', "'", "`"].map((mark) => before.lastIndexOf(mark))) + 1);
  const words = segment.split(/\s+/).filter((word) => word && !word.startsWith("-") && !word.includes("="));
  return [...words.slice(-3), phrase.replace(/\s+/g, " ")].join(" ").toLowerCase();
}

/** What the node hears of the sign-ins its command asked the owner for (its codes, its pages): the owner has each on a card. */
function signInLines(body: Record<string, unknown>): string[] {
  const codes = Array.isArray(body.deviceCodes) ? (body.deviceCodes as Array<{ url?: unknown; code?: unknown }>).filter((item) => typeof item.url === "string" && typeof item.code === "string") : [];
  const pages = Array.isArray(body.signInPages) ? body.signInPages.filter((item): item is string => typeof item === "string") : [];
  return [
    ...codes.map((item) => `It printed a sign-in code for ${String(item.url)}: ${String(item.code)}. Your owner got it on a card in this chat (the code, the page, a countdown). This chat is only you and your owner, so you may say the code if they ask; never repeat it in a room with other people.`),
    ...pages.map((site) => `It opened a sign-in page (${site}) in your owner's sign-in browser on that computer: their sign-in card in this chat opens it, even from a phone, and the command goes on when they finish.`),
  ];
}

/** A call without a folder works in the node's own folder, which older computers do not have. */
const ownFolder = (folder: string | undefined): Need | undefined => (folder ? undefined : { ownFolder: "work in your own folder there. Until then, name a folder it shares with Ensemble" });

/** An error line of a command that could not find or open something. */
const NOT_THERE = /no such file or directory|permission denied|operation not permitted/i;

/**
 * The paths a failed command names (absolute, `~` or `../`) that its own error lines say it could not
 * find or open, and that lie outside the folder it ran in. `ran`: the node's own folder's name, or the
 * folder it named (a label or a full path), and the subfolder (`cwd`) it ran in. A path it cannot
 * place (one under a folder named by its label, `../` from a subfolder) is left out: it may only be missing.
 */
export function unseenPaths(command: string, output: string, ran: { own: string; cwd?: string } | { folder: string; cwd?: string }): string[] {
  const errors = output.split("\n").filter((line) => NOT_THERE.test(line));
  if (!errors.length) return [];
  const words = command.split(/[\s"'`;|&()<>=]+/).filter((word) => word === "~" || (word.length > 1 && /^(?:~\/|\/|\.\.(?:\/|$))/.test(word)));
  const outside = (word: string): boolean => {
    if (word.startsWith("..")) return !ran.cwd;
    if ("own" in ran) return !word.includes(`/nodes/${ran.own}/`) && !word.endsWith(`/nodes/${ran.own}`);
    // Only a path written as the folder was named (both full, or both from `~`) can be placed.
    const root = ran.folder.replace(/\/+$/, "");
    return root.length > 1 && root[0] === word[0] && word !== root && !word.startsWith(`${root}/`);
  };
  const unseen = words.filter((word) => {
    if (!outside(word)) return false;
    // As the program printed it: `~` and `../` resolved.
    const tail = word.replace(/^~/, "").replace(/^(?:\.\.\/)+/, "/");
    return errors.some((line) => line.includes(word) || (tail.length > 1 && line.includes(tail)));
  });
  return [...new Set(unseen)].slice(0, 3);
}

/** The computer runs commands under its OS sandbox, which hides the owner's folders but the one a command runs in. */
function sandboxHides(capabilities: unknown): boolean {
  const caps = capabilities && typeof capabilities === "object" ? (capabilities as { sandbox?: unknown; sandboxInfo?: { osSandbox?: unknown } }) : {};
  return typeof caps.sandboxInfo?.osSandbox === "boolean" ? caps.sandboxInfo.osSandbox : caps.sandbox === "strong" || caps.sandbox === "reduced";
}

/**
 * What a failed command is told when a path it names cannot be seen from the folder it ran in (null
 * when none): the folders it may name instead, a helper's own, else those its computer shares by the
 * label `folder` takes. Computer tools are only in turns only the owner reads: the names are theirs.
 */
export function unseenNote(run: { command: string; output: string; folder?: string; cwd?: string }, own: string, device: Pick<Device, "name" | "capabilities">, allowed: readonly string[]): string | null {
  if (!sandboxHides(device.capabilities)) return null;
  const paths = unseenPaths(run.command, run.output, run.folder ? { folder: run.folder, cwd: run.cwd } : { own, cwd: run.cwd });
  if (!paths.length) return null;
  const shared = (allowed.length ? allowed : folderLabels(device.capabilities)).slice(0, 10).map((label) => `“${label}”`);
  const instead = allowed.length
    ? `one you may use (${shared.join(", ")})`
    : shared.length
      ? `one ${device.name} shares (${shared.join(", ")}) or its full path`
      : "its full path";
  return `${paths.map((path) => `\`${path}\``).join(", ")} cannot be seen from ${run.folder ? `“${run.folder}”` : "your own folder"}: a command sees only the folder it runs in. To work there, name that folder in folder: ${instead}.`;
}

export function deviceTools(scope: NodeScope): AnyHubTool[] {
  const { prisma, node } = scope;
  // Only where only the owner reads and the owner started the turn; a helper only with a computer grant.
  if (!scope.ownerOnly || scope.lineage.fromNonOwner) return [];
  if (node.parentNodeId && helperGrant(node) !== "computer") return [];
  const folders = node.parentNodeId ? helperFolders(node) : [];
  const redis = (ctx: ToolContext) => ctx.app.redis as unknown as Redisish;

  const tools: AnyHubTool[] = [
    defineTool({
      name: "computer_run",
      area: "tasks",
      description:
        "Run a command on your owner's computer yourself and read what it prints: a quick check, a download, reading a file, a build or tests. " +
        "Examples: download `curl -L -o app.deb https://example.com/app.deb`; read `cat notes.md` or `sed -n 1,80p build.log`; look `ls -la`, `df -h`, `git status`; test `npm test`. " +
        "One program and its arguments; for pipes, && or > use `bash -c \"…\"`. It runs in the computer's sandbox and changes files only in its folder. Without folder it runs in your own folder: to work in a folder of your owner's, name it as folder. " +
        "Up to 900 seconds: a long build or a server, background: true, and you are woken when it ends. Administrator rights (apt install, systemctl): computer_sudo. A screenshot of a terminal: computer_terminal_screenshot. " +
        "A CLI sign-in runs in the background for 15 minutes by itself. Use the browser flow: plain `az login`, `gh auth login --web`, `gcloud auth login`, `aws sso login`: its page opens in your owner's sign-in browser on that computer and they finish it on a card. A device code (`--use-device-code`) only when your owner asks for one or the browser flow failed: the code reaches them on a card. A new attempt replaces the older one; computer_run_stop stops a run. " +
        "Writing or changing code in a repository is an agent session's job (node_session_start).",
      input: z
        .object({
          computer: Computer,
          folder: Folder,
          command: z.string().min(1).max(4000),
          cwd: z.string().max(1000).optional().describe("A subfolder to run in, inside the folder."),
          timeoutSec: z.number().int().min(1).max(NODE_TOOL_MAX_SECONDS).default(120),
          background: z.boolean().default(false).describe("true: answer at once and run in the background (a dev server, a long build); you are woken when it ends."),
          secrets: z.array(z.string().min(2).max(64)).max(20).default([]).describe("Saved secrets this command needs, by name (STRIPE_KEY): in its environment only, never shown to you."),
        })
        .strict(),
      isWrite: false,
      risk: "medium",
      async run(ctx, input) {
        const admin = needsAdministrator(input.command);
        if (admin) throw new ToolBlockedError(`That needs the administrator (${admin}), which computer_run cannot do.`, "Use computer_sudo with the command (without `sudo`), for example `apt-get install -y ./app.deb`: your owner approves it on a card in this chat. Download with computer_run first.");
        refuseDangerous(input.command);
        const runId = randomUUID();
        const mode = await modeFor(prisma, node);
        const where = input.folder ?? "your own folder";
        // A sign-in waits for the owner: in the background, for 15 minutes, one attempt at a time.
        const signIn = SIGN_IN_COMMAND.test(input.command);
        const which = signIn ? signInWhich(input.command) : null;
        const background = input.background || signIn;
        const timeoutSec = signIn ? Math.max(input.timeoutSec, SIGN_IN_SECONDS) : input.timeoutSec;
        let replaced = false;
        const done = await callComputer(
          ctx,
          scope,
          input.computer,
          { tool: "run", folder: input.folder, cwd: input.cwd, command: input.command, timeoutSec, background, secrets: input.secrets, runId, delivery: mode.delivery, network: mode.network },
          {
            // A background command answers within a few seconds; a sign-in waits a little longer for its prompt.
            timeoutMs: background ? ASK_MS : RUN_ASK_MS,
            describe: `Run: ${input.command}`,
            again: callText("computer_run", input),
            need: ownFolder(input.folder),
            // Its output has somewhere to go before the computer starts it; an older attempt at the same sign-in there ends.
            before: async (device) => {
              await openToolRun(redis(ctx), runId, {
                deviceId: device.id,
                deviceName: device.name,
                ownerId: node.userId,
                nodeId: node.id,
                roomId: scope.room.id,
                private: Boolean(scope.privateTo),
                planId: scope.plan?.planId ?? null,
                planStep: scope.plan?.planStep ?? null,
                command: input.command.slice(0, 200),
                folder: where,
                startedAt: new Date().toISOString(),
                ...(which ? { signIn: which, timeoutSec } : {}),
              });
              if (!which || replaced) return;
              replaced = true;
              const older = await swapSignInRun(redis(ctx), node.id, device.id, which, runId);
              if (older) await replaceSignInRun(ctx.app, device, node.id, older);
            },
          },
        );
        if (isResult(done)) return done;
        const signIns = signInLines(done.body);
        if (done.status === 202) {
          const lines = [`\`${input.command}\` is running in the background${input.folder ? "" : " in your own folder"} on ${done.device.name}${signIn ? ` (up to ${Math.round(timeoutSec / 60)} minutes: it waits for your owner to sign in)` : ""}. You are woken when it ends; do not wait for it.`, ...signIns];
          return toolOk(lines.join("\n"), { computer: done.device.name, run: runId, output: done.body.output ?? "" });
        }
        const exit = typeof done.body.exitCode === "number" ? done.body.exitCode : null;
        const output = typeof done.body.output === "string" ? done.body.output : "";
        const unseen = exit ? unseenNote({ command: input.command, output, folder: input.folder, cwd: input.cwd }, node.slug, done.device, folders) : null;
        return toolOk([`Exit code ${exit ?? "unknown"}${input.folder ? "" : ` in your own folder on ${done.device.name}`}${done.body.timedOut ? " (stopped at its time limit)" : ""}.`, ...(unseen ? [unseen] : []), ...signIns].join("\n"), {
          computer: done.device.name,
          exitCode: exit,
          output,
          ms: done.body.ms,
          ...(done.body.clipped ? { run: runId, note: "The output was long: the middle is left out. Read all of it with computer_run_output." } : {}),
        });
      },
    }),
    defineTool({
      name: "computer_run_output",
      area: "tasks",
      description: "Read the output of a command you ran with computer_run or computer_sudo that ran in the background or printed too much to show (its run id). from: where the last read stopped (its next).",
      input: z.object({ run: z.string().uuid(), from: z.number().int().min(0).max(100_000).optional() }).strict(),
      isWrite: false,
      readOnly: true,
      risk: "low",
      async run(ctx, input) {
        if (!scope.ownerOnly || scope.lineage.fromNonOwner) throw new ToolBlockedError("Your owner's computer is used only in a chat with just your owner, started by them.");
        const run = await toolRunOf(redis(ctx), input.run);
        if (!run || run.nodeId !== node.id || run.ownerId !== node.userId) throw new ToolBlockedError("That run's output is not available (it is kept for a few hours).");
        const out = await toolRunOutput(redis(ctx), input.run, { from: input.from, maxBytes: OUTPUT_READ_BYTES });
        if (!out) throw new ToolBlockedError("That run's output is gone.");
        return toolOk(out.done ? `Ended with exit code ${out.exitCode ?? "unknown"}.` : "Still running.", { output: out.text, next: out.next, more: out.more, done: out.done, exitCode: out.exitCode });
      },
    }),
    defineTool({
      name: "computer_run_stop",
      area: "tasks",
      description: "Stop a command of yours still running in the background on your owner's computer (its run id from computer_run), and what it started: when your owner says stop, cancel or never mind. You are not woken when it ends.",
      input: z.object({ computer: Computer, run: z.string().uuid() }).strict(),
      isWrite: false,
      risk: "low",
      async run(ctx, input) {
        if (!scope.ownerOnly || scope.lineage.fromNonOwner) throw new ToolBlockedError("Your owner's computer is used only in a chat with just your owner, started by them.");
        const run = await toolRunOf(redis(ctx), input.run);
        if (!run || run.nodeId !== node.id || run.ownerId !== node.userId) throw new ToolBlockedError("That run is not one of yours, or it is gone (runs are kept for a few hours).");
        const device = await prisma.device.findFirst({ where: { id: run.deviceId, userId: node.userId, revokedAt: null } });
        if (!device) throw new ToolBlockedError(`${run.deviceName} is no longer paired with Ensemble.`);
        const named = input.computer?.trim().toLowerCase();
        if (named && named !== "any" && named !== device.name.toLowerCase() && input.computer !== device.id) throw new ToolBlockedError(`That run is on ${device.name}.`);
        const what = `\`${run.command}\``;
        if (run.done) return toolOk(`${what} already ended, exit code ${run.exitCode ?? "unknown"}.`, { stopped: false, ended: true, exitCode: run.exitCode });
        await quietRun(redis(ctx), input.run, "stopped");
        const outcome = await stopRunOnComputer(ctx.app, device, node.id, input.run);
        await appendLedger({ userId: node.userId, actor: "agent", action: "node.device_tool.run_stop", payload: { nodeId: node.id, deviceId: device.id, outcome } });
        const later = "It ends by itself at its time limit, and you are not woken for it.";
        if (outcome === "stopped") return toolOk(`Stopped ${what} on ${device.name}, and what it started. You are not woken for it.`, { stopped: true });
        if (outcome === "not_running") return toolOk(`${what} is not running on ${device.name} any more.`, { stopped: false });
        if (outcome === "older") return toolOk(`Ensemble on ${device.name} is too old to stop a command from here. ${later} Your owner can update it there (\`ensemble update\`, or the desktop app's update).`, { stopped: false });
        return toolOk(`${device.name} ${outcome === "offline" ? "is offline" : "did not answer"}, so it could not be stopped now. ${later}`, { stopped: false });
      },
    }),
    defineTool({
      name: "computer_git",
      area: "tasks",
      description: "Read git in a folder on your owner's computer: status, diff, log, show, or the branch list. args: extra arguments (a path, a commit, -n 5). Read only; to commit, pull or push use computer_run (`git pull`).",
      input: z
        .object({
          computer: Computer,
          folder: Folder,
          op: z.enum(["status", "diff", "log", "show", "branch"]),
          args: z.array(z.string().max(500)).max(20).default([]),
        })
        .strict(),
      isWrite: false,
      readOnly: true,
      risk: "low",
      async run(ctx, input) {
        const done = await callComputer(ctx, scope, input.computer, { tool: "git", folder: input.folder, op: input.op, args: input.args }, { timeoutMs: ASK_MS + 30_000, describe: `git ${input.op} ${input.args.join(" ")}`.trim(), again: callText("computer_git", input), need: ownFolder(input.folder) });
        if (isResult(done)) return done;
        return toolOk(`git ${input.op}: exit code ${done.body.exitCode ?? "unknown"}.`, { computer: done.device.name, output: done.body.output ?? "", truncated: done.body.truncated === true });
      },
    }),
    defineTool({
      name: "computer_http",
      area: "tasks",
      description: "Call a development server on your owner's computer (http://localhost:3000/…): check it answers, read a page or an API. Only this computer's own addresses; redirects elsewhere are refused. The answer is cut to 64 KB. For websites use browser_open.",
      input: z
        .object({
          computer: Computer,
          url: z.string().min(1).max(2000),
          method: z.enum(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]).default("GET"),
          body: z.string().max(64 * 1024).optional(),
          contentType: z.string().max(200).optional(),
        })
        .strict(),
      isWrite: false,
      risk: "low",
      async run(ctx, input) {
        const done = await callComputer(ctx, scope, input.computer, { tool: "http", url: input.url, method: input.method, body: input.body, contentType: input.contentType }, { timeoutMs: ASK_MS + 10_000, describe: `${input.method} ${input.url}`, again: callText("computer_http", input) });
        if (isResult(done)) return done;
        return toolOk(`${input.method} ${typeof done.body.url === "string" ? done.body.url : input.url}: ${done.body.status}.`, { computer: done.device.name, ...done.body });
      },
    }),
    defineTool({
      name: "computer_files_write",
      area: "tasks",
      description:
        "Write a text file on your owner's computer: its whole new content, at most 1 MB (a report in Markdown, notes, a config, a script). Omit folder to write in your own folder there. " +
        "To show the file to your owner in this chat, then call node_share_file. Never git's own files or files of keys and secrets.",
      input: z.object({ computer: Computer, folder: Folder, path: z.string().min(1).max(1000).describe("The file's path inside the folder, for example report.md."), content: z.string().max(NODE_TOOL_WRITE_BYTES) }).strict(),
      isWrite: false,
      risk: "medium",
      async run(ctx, input) {
        const done = await callComputer(ctx, scope, input.computer, { tool: "files", action: "write", folder: input.folder, path: input.path, content: input.content }, { timeoutMs: ASK_MS, describe: `Write ${input.path}`, again: callText("computer_files_write", { ...input, content: `(${input.content.length} characters)` }), need: ownFolder(input.folder) });
        if (isResult(done)) return done;
        return toolOk(`${done.body.created ? "Created" : "Wrote"} ${input.path}${input.folder ? "" : " in your own folder"}.`, { computer: done.device.name, ...done.body });
      },
    }),
    defineTool({
      name: "computer_files_move",
      area: "tasks",
      description: "Move or rename a file inside a folder on your owner's computer (omit folder: your own folder there). It never replaces a file.",
      input: z.object({ computer: Computer, folder: Folder, path: z.string().min(1).max(1000), to: z.string().min(1).max(1000) }).strict(),
      isWrite: false,
      risk: "medium",
      async run(ctx, input) {
        const done = await callComputer(ctx, scope, input.computer, { tool: "files", action: "move", folder: input.folder, path: input.path, to: input.to }, { timeoutMs: ASK_MS, describe: `Move ${input.path} to ${input.to}`, again: callText("computer_files_move", input), need: ownFolder(input.folder) });
        if (isResult(done)) return done;
        return toolOk(`Moved ${input.path} to ${input.to}.`, { computer: done.device.name, ...done.body });
      },
    }),
    defineTool({
      name: "computer_files_delete",
      area: "tasks",
      description: "Delete one file in a folder on your owner's computer (omit folder: your own folder there). Not a folder.",
      input: z.object({ computer: Computer, folder: Folder, path: z.string().min(1).max(1000) }).strict(),
      isWrite: false,
      risk: "medium",
      async run(ctx, input) {
        const done = await callComputer(ctx, scope, input.computer, { tool: "files", action: "delete", folder: input.folder, path: input.path }, { timeoutMs: ASK_MS, describe: `Delete ${input.path}`, again: callText("computer_files_delete", input), need: ownFolder(input.folder) });
        if (isResult(done)) return done;
        return toolOk(`Deleted ${input.path}.`, { computer: done.device.name, ...done.body });
      },
    }),
    defineTool({
      name: "computer_terminal_screenshot",
      area: "tasks",
      description:
        "Take a screenshot of a terminal on your owner's computer: it runs a command in a real terminal and captures the screen as a picture, which appears with your reply by itself. " +
        "Use it whenever your owner asks for a screenshot of their terminal, shell, htop, top or any command's output (`htop`, `top`, `df -h`, `ls -la`, `git log --oneline`). " +
        "seconds: how long it runs before the picture (3 by default; htop and top keep running until then, and are stopped for you after it). keys: only to change what it shows once it started ({Down}, {F6}, a search); never a key that quits it (q, {F10}, {Ctrl+C}). You also get the screen as text.",
      input: z
        .object({
          computer: Computer,
          folder: Folder,
          command: z.string().min(1).max(4000),
          seconds: z.number().min(0.5).max(60).default(3),
          columns: z.number().int().min(40).max(300).default(120),
          rows: z.number().int().min(10).max(100).default(32),
          keys: z.array(z.string().max(200)).max(20).default([]),
          title: z.string().max(200).optional().describe("A name for the picture, for example htop."),
        })
        .strict(),
      isWrite: false,
      // It runs any command it is given, so it is never a read: the tool journal holds it, and it runs alone.
      readOnly: false,
      risk: "medium",
      async run(ctx, input) {
        if (/^\s*sudo\s/.test(input.command)) throw new ToolBlockedError("A terminal screenshot does not run a command as the administrator.", "Run that part with computer_sudo first.");
        refuseDangerous(input.command);
        const operation = captureOperation(scope);
        const mode = await modeFor(prisma, node);
        const done = await callComputer(
          ctx,
          scope,
          input.computer,
          { tool: "terminal", folder: input.folder, command: input.command, seconds: input.seconds, columns: input.columns, rows: input.rows, keys: input.keys, title: input.title, operation, uploadId: "pending", network: mode.network },
          {
            timeoutMs: 75_000 + Math.ceil(input.seconds * 1000),
            describe: `Terminal screenshot: ${input.command}`,
            again: callText("computer_terminal_screenshot", input),
            need: { ownFolder: "take terminal screenshots there" },
            before: async (device) => ({ uploadId: await grantUpload(ctx.app.redis as never, { mode: "new", deviceId: device.id, ownerId: node.userId, nodeId: node.id, operation }) }),
          },
        );
        if (isResult(done)) return done;
        const kept = await keepCaptures(ctx, scope, done, operation, "all", "picture of the terminal");
        const result = (kept.answer.result ?? {}) as { screen?: unknown; exitCode?: unknown; ended?: unknown };
        const screen = typeof result.screen === "string" ? truncateText(result.screen, SCREEN_CHARS) : "";
        return toolOk(kept.lines.join("\n"), { computer: done.device.name, screen, exitCode: typeof result.exitCode === "number" ? result.exitCode : null, ended: result.ended === true, evidence: kept.evidence });
      },
    }),
    defineTool({
      name: "node_share_file",
      area: "tasks",
      description:
        "Send a file or a whole folder from your owner's computer into this chat: they get it with your reply (pictures show; other files open or download). " +
        "Any kind: a report .md, code, CSV or JSON, a PDF, an image, an Office file, an archive. A folder goes as one .zip (node_modules, caches and key or .env files are left out). Up to 100 MB. " +
        "path: the file or folder inside the folder (`.` for all of it); omit folder for your own folder there, where computer_files_write puts files. caption: one line on what it is. " +
        'Examples: {path: "report.md", caption: "This week\'s numbers"}; a folder: {path: "results"}.',
      input: z.object({ computer: Computer, folder: Folder, path: z.string().min(1).max(1000), caption: z.string().max(300).optional() }).strict(),
      isWrite: false,
      risk: "low",
      async run(ctx, input) {
        const operation = captureOperation(scope);
        const done = await callComputer(
          ctx,
          scope,
          input.computer,
          { tool: "files", action: "share", folder: input.folder, path: input.path, operation, uploadId: "pending", ...(input.caption ? { caption: input.caption } : {}) },
          {
            timeoutMs: SHARE_ASK_MS,
            describe: `Share ${input.path}`,
            again: callText("node_share_file", input),
            need: { ownFolder: "share files from it" },
            before: async (device) => ({ uploadId: await grantUpload(ctx.app.redis as never, { mode: "new", deviceId: device.id, ownerId: node.userId, nodeId: node.id, operation }) }),
          },
        ).catch((error: unknown) => olderShare(prisma, node.userId, input.computer, error));
        if (isResult(done)) return done;
        const kept = await keepCaptures(ctx, scope, done, operation, "all", "file");
        return toolOk(kept.lines.join("\n"), { computer: done.device.name, evidence: kept.evidence });
      },
    }),
    defineTool({
      name: "node_save_attachment",
      area: "tasks",
      description:
        "Put a file your owner attached in this chat onto their computer, to work with it there (open, run or unzip it, read a spreadsheet, convert it). " +
        "attachment: its name as attached (or its id). Omit folder for your own folder there; path: where in that folder (default: its own name; a path ending in / puts it in that subfolder). " +
        "Up to 100 MB. A file already there is replaced only with overwrite: true. " +
        'Example: {attachment: "sales.csv", path: "data/"}. Then read or run it with computer_run. Into Ensemble Files instead: hub_save_file with attachment.',
      input: z
        .object({
          attachment: z.string().min(1).max(300).describe("The attached file's name (sales.csv) or id."),
          computer: Computer,
          folder: Folder,
          path: z.string().min(1).max(1000).optional().describe("Where in the folder, e.g. data/sales.csv or data/. Default: the file's own name."),
          overwrite: z.boolean().default(false),
        })
        .strict(),
      isWrite: false,
      risk: "medium",
      async run(ctx, input) {
        const file = await findAttachment(prisma, node.userId, scope.room.id, input.attachment);
        if (file.byteSize > NODE_FILE_MAX_BYTES) throw new ToolBlockedError(`“${file.filename}” is ${sizeText(file.byteSize)}; a node puts files of at most ${NODE_FILE_MAX_BYTES / 1024 / 1024} MB on a computer.`, "Tell your owner in one line; they can copy it there themselves.");
        const asked = input.path?.trim() ?? "";
        const path = !asked || asked === "." ? diskName(file.filename) : /[\\/]$/.test(asked) ? `${asked}${diskName(file.filename)}` : asked;
        const done = await callComputer(
          ctx,
          scope,
          input.computer,
          { tool: "files", action: "save", folder: input.folder, path, size: file.byteSize, sha256: file.sha256, overwrite: input.overwrite, downloadId: "pending" },
          {
            timeoutMs: SHARE_ASK_MS,
            describe: `Save ${file.filename} as ${path}`,
            again: callText("node_save_attachment", input),
            need: { ownFolder: "put files there", nodeFiles: "put files from this chat on it" },
            before: async (device) => ({ downloadId: await grantDownload(ctx.app.redis as never, { deviceId: device.id, ownerId: node.userId, nodeId: node.id, fileId: file.id, sha256: file.sha256, size: file.byteSize }) }),
          },
        );
        if (isResult(done)) return done;
        const saved = typeof done.body.path === "string" ? done.body.path : path;
        return toolOk(`${done.body.replaced ? "Replaced" : "Saved"} ${saved}${input.folder ? ` in ${input.folder}` : " in your own folder"} on ${done.device.name}: “${file.filename}”, ${sizeText(file.byteSize)}.`, { computer: done.device.name, ...done.body });
      },
    }),
    // hub_save_file with a path too: the file is shared from the computer as evidence, then saved in Files (assistant/tools/save-file.ts).
    nodeSaveFileTool({
      computerFields: { computer: Computer, folder: Folder },
      attachment: async (_ctx, ref) => findAttachment(prisma, node.userId, scope.room.id, ref),
      async share(ctx, input) {
        const operation = captureOperation(scope);
        const done = await callComputer(
          ctx,
          scope,
          input.computer,
          { tool: "files", action: "share", folder: input.folder, path: input.path, operation, uploadId: "pending" },
          {
            timeoutMs: SHARE_ASK_MS,
            describe: `Save ${input.path} to Ensemble Files`,
            again: callText("hub_save_file", input),
            need: { ownFolder: "share files from it" },
            before: async (device) => ({ uploadId: await grantUpload(ctx.app.redis as never, { mode: "new", deviceId: device.id, ownerId: node.userId, nodeId: node.id, operation }) }),
          },
        ).catch((error: unknown) => olderShare(prisma, node.userId, input.computer, error));
        if (isResult(done)) return done;
        const kept = await keepCaptures(ctx, scope, done, operation, "none");
        const file = kept.evidence.find((item) => !item.held);
        if (file) return { evidence: file.id };
        const held = kept.evidence[0];
        if (!held) throw new ToolBlockedError(`${done.device.name} shared nothing for ${input.path}.`);
        return toolOk(`${kept.lines.join("\n")}\nOnce your owner releases it, save it with hub_save_file {evidence: "${held.id}"}.`, { computer: done.device.name, evidence: kept.evidence, saved: false });
      },
    }),
    // A helper never runs commands as the administrator.
    ...(node.parentNodeId ? [] : [sudoTool(scope)]),
    ...captureTools(scope, folders),
    ...liveTools(scope),
    ...desktopTools(scope),
  ];
  return folders.length ? tools.map((tool) => onlyIn(tool, folders)) : tools;
}

/** `computer_sudo`: the owner approves the exact command on a card in the chat (and types their password there); the call waits for them. */
function sudoTool(scope: NodeScope): AnyHubTool {
  const { prisma, node } = scope;
  return defineTool({
    name: "computer_sudo",
    area: "tasks",
    description:
      "Run one command as the administrator (sudo) on your owner's computer: installing software (`apt-get install -y xvfb`), a service (`systemctl restart nginx`), a system setting. " +
      "Your owner sees the exact command on a card in this chat and approves it (typing their password there; you never see it). Write the whole command on one line without `sudo`, and say in reason why it is needed. " +
      "The call waits for their answer and gives you what it printed. Anything that needs no administrator rights: computer_run.",
    input: z
      .object({
        computer: Computer,
        command: z.string().min(1).max(4000),
        reason: z.string().min(1).max(300).describe("Why, in one line your owner understands (“to install Xvfb so apps can be captured”)."),
        folder: Folder,
        timeoutSec: z.number().int().min(1).max(1800).default(600),
      })
      .strict(),
    isWrite: false,
    risk: "high",
    async run(ctx, input) {
      if (!scope.ownerOnly || scope.lineage.fromNonOwner) throw new ToolBlockedError("Your owner's computer is used only in a chat with just your owner, started by them.");
      // A leading sudo is the tool's own.
      const command = input.command.trim().replace(/^sudo\s+(?=[^-\s])/, "");
      refuseDangerous(command, true);
      const device = await toolComputer(prisma, node.userId, input.computer, { ownFolder: "run commands as the administrator there" });
      return askSudo(ctx.app, { scope, device, command, reason: input.reason, folder: input.folder ?? null, timeoutSec: input.timeoutSec, mission: missionOf(scope) });
    },
  });
}

/**
 * The node's tool operation for the browser, capture, terminal and share tools: one per node, so its
 * tabs, apps and evidence last across its conversations and its background work.
 */
/** The latest snapshot of each tab a node read, so a click's element is known without reading the page again. */
const SNAPSHOTS = new Map<string, { text: string; url: string; at: number }>();
const SNAPSHOT_MS = 20 * 60_000;

function rememberSnapshot(key: string, text: string, url = ""): void {
  SNAPSHOTS.delete(key);
  SNAPSHOTS.set(key, { text, url, at: Date.now() });
  for (const [old, entry] of SNAPSHOTS) {
    if (SNAPSHOTS.size <= 300 && Date.now() - entry.at < SNAPSHOT_MS) break;
    SNAPSHOTS.delete(old);
  }
}

function snapshotOf(key: string): { text: string; url: string } | null {
  const entry = SNAPSHOTS.get(key);
  return entry && Date.now() - entry.at < SNAPSHOT_MS ? entry : null;
}

/** Tools that change what a tab shows: its snapshot is read again before the next click is judged. */
const CHANGES_TAB = new Set(["browser_open", "browser_click", "browser_type", "browser_press", "browser_select_option", "browser_upload", "browser_view", "browser_login_needed", "browser_set_location", "browser_close"]);
const PRESS_KEYS = /(^|\+)(Enter|NumpadEnter|Return|Space| )$/i;

export function captureOperation(scope: Pick<NodeScope, "node">): string {
  return `node:${scope.node.id}:own`;
}

/** How long a call may take on the computer: a video for its length, a shop for its stores, every call for its upload. */
function captureTimeout(name: string, input: Record<string, unknown>): number {
  const seconds = typeof input.durationSec === "number" ? Math.min(input.durationSec, 600) : 0;
  if (name === "capture_video") return 120_000 + seconds * 2_000;
  if (name === "browser_shop") return 190_000;
  if (name === "browser_flights") return 150_000;
  if (name === "web_search") return 75_000;
  if (name === "web_read" || name === "web_map") return 75_000;
  if (name === "browser_view" || name === "browser_extract" || name === "browser_fetch" || name === "browser_set_location") return 120_000;
  return name === "capture_app_start" ? 90_000 : 75_000;
}

/** Page text the summary already carries (a snapshot, a page's Markdown, a store's text): left out of the result. */
const TEXT_FIELDS = new Set(["snapshot", "markdown", "text"]);

function withoutText(value: unknown, depth = 0): unknown {
  if (depth > 3 || !value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => withoutText(item, depth + 1));
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([key]) => !TEXT_FIELDS.has(key)).map(([key, item]) => [key, withoutText(item, depth + 1)]));
}

/** A small result the node reads besides the summary (checks, a status, apps, offers); a page's text is in its summary. */
function smallResult(result: unknown): Record<string, unknown> {
  if (result === undefined) return {};
  const lean = withoutText(result);
  const text = JSON.stringify(lean);
  return text.length <= 8_000 ? { result: lean } : {};
}

const NOUNS: Record<string, string> = { screenshot: "screenshot", image: "picture", video: "video" };
/** What a capture tool is meant to bring back. */
const EXPECTS: Record<string, string> = { browser_screenshot: "screenshot", browser_view: "screenshot", browser_shop: "screenshot", capture_screenshot: "screenshot", capture_video: "video" };
/** Tools whose files are documents to keep, not pictures to show: nothing comes with the reply by itself. */
const DOCUMENTS = new Set(["browser_fetch", "browser_download"]);

/**
 * What a capture-like call kept: its evidence is the node's own; a capture the computer holds waits for
 * the owner's preview card; what it kept and may show (pictures and videos, or every file it was asked
 * to share) comes with the node's reply by itself.
 */
/** `expects`: what the call was meant to bring back (a screenshot, a file), so the node hears plainly when nothing will show. */
export async function keepCaptures(ctx: ToolContext, scope: NodeScope, done: Called, operation: string, show: "pictures" | "all" | "none", expects?: string) {
  const { prisma, node } = scope;
  const parsed = NodeCaptureAnswer.safeParse(done.body);
  if (!parsed.success) throw new ToolBlockedError(`${done.device.name} sent an answer that could not be read.`);
  const answer = parsed.data;
  const main = answer.evidence.filter((item) => !item.variantOf);
  // A screenshot skips the preview only when the owner's own message this turn asked for exactly it, one per message (desktop/control/owner-asked.ts).
  const decided = new Map<string, OwnerAsked>();
  for (const item of main) if (item.held && item.shown) decided.set(item.id, ownerAskedFor(scope.ownerMessage, { kind: item.kind === "video" ? "video" : "screenshot", shown: item.shown }));
  const candidates = main.filter((item) => decided.get(item.id)?.release);
  const released = new Set<string>();
  if (candidates.length) {
    const ownerMessageId = (await prisma.nodeTurn.findUnique({ where: { id: scope.turnId }, select: { triggerMessageId: true } }).catch(() => null))?.triggerMessageId ?? null;
    // One per owner message, claimed in the ledger (`claimOwnerAsked`): the database's record, not this process's.
    const first = (await claimOwnerAsked(prisma, node.userId, { ownerMessageId, turnId: scope.turnId, evidenceId: candidates[0]!.id, why: decided.get(candidates[0]!.id)!.why }).catch(() => false)) ? candidates[0] : undefined;
    for (const item of candidates) if (item !== first) decided.set(item.id, { release: false, why: "Only one screenshot per message of your owner goes without the preview; this one waits for it." });
    if (first) {
      const settled = await settleHeld(ctx.app, node.userId, [first.id], "approve", { why: decided.get(first.id)!.why, ownerMessageId });
      for (const id of settled.released) released.add(id);
      for (const failed of settled.failed) decided.set(failed.id, { release: false, why: `It could not be sent without the preview: ${failed.error}` });
    }
  }
  const held = main.filter((item) => item.held && !released.has(item.id));
  // Released: uploaded from the computer like any capture, so it shows with the reply.
  const kept = main.filter((item) => !item.held || released.has(item.id)).map((item) => (released.has(item.id) ? { ...item, held: false, local: false } : item));
  if (held.length) {
    const rows = await prisma.jobEvidence.findMany({ where: { id: { in: held.map((item) => item.id) }, userId: node.userId } });
    await postPreviewCard(ctx.app, {
      ownerId: node.userId,
      nodeId: node.id,
      roomId: scope.room.id,
      rows,
      operation,
      planId: scope.plan?.planId ?? null,
      planStep: scope.plan?.planStep ?? null,
      rootMessageId: scope.lineage.rootMessageId,
      private: Boolean(scope.privateTo),
    });
  }
  const showable = show === "none" ? [] : (show === "all" ? kept : shownKinds(kept)).filter((item) => !item.local);
  const { media } = showable.length ? await ownerMedia(prisma, node.userId, showable.map((item) => item.id)) : { media: [] };
  if (media.length) rememberCaptured(scope.turnId, media);
  const lines = [
    answer.ok ? (answer.summary ?? "Done.") : `It did not work: ${answer.error?.message ?? "the tool failed"}`,
    kept.length ? `Kept as your evidence: ${kept.map((item) => `${item.kind} “${item.name}” [${item.id}]${item.local ? " (kept on the computer: evidence upload is off there)" : ""}`).join("; ")}.` : "",
    media.length === 1 ? `This ${NOUNS[media[0]!.kind] ?? "file"} will appear with your reply.` : media.length > 1 ? `These ${media.length} files will appear with your reply (node_show to choose fewer).` : "",
    released.size ? `Sent without your owner's preview: ${[...released].map((id) => decided.get(id)!.why).join(" ")}` : "",
    held.length ? `Held for your owner to preview first, on a card in this chat: nothing is shown or sent until they send it from the card, and then it shows in this chat by itself. The card asks them; do not ask in your reply.${held.map((item) => decided.get(item.id)).filter((why): why is OwnerAsked => Boolean(why)).map((why) => ` Not sent without the preview: ${why.why}`).join("")}` : "",
    expects && answer.ok && !media.length && !held.length ? `No ${expects} came back, so nothing will show with your reply: never say one is attached or shown. Try again, or tell your owner it did not work.` : "",
    show === "none" && kept.length
      ? `It is in your evidence, not yet in your owner's Ensemble Files: to put it there, call hub_save_file with evidence "${kept[0]!.id}"; to show it in this chat, node_show. Never write a link to it yourself.`
      : "",
    answer.refused.length ? `Not kept: ${answer.refused.map((item) => `“${item.name}”: ${item.reason}`).join("; ")}.` : "",
  ].filter(Boolean);
  if (!answer.ok) throw new ToolBlockedError(lines.join("\n"));
  return { answer, lines, evidence: main.map((item) => ({ id: item.id, name: item.name, kind: item.kind, held: item.held && !released.has(item.id), ...(decided.has(item.id) ? { ownerAsked: decided.get(item.id)!.release && released.has(item.id), why: decided.get(item.id)!.why } : {}) })) };
}

/**
 * Refuses, before anything reaches the computer, a browser or capture call that would open Ensemble's
 * own web app (lib/ensemble-origins.ts): the node already acts there through its Ensemble tools.
 */
export function refuseEnsembleApp(name: string, input: Record<string, unknown>): void {
  // browser_wait's url is a pattern the tab's address is waited for, not a page to open.
  const targets = [name !== "browser_wait" && typeof input.url === "string" ? input.url : null, ...(name === "browser_shop" && Array.isArray(input.stores) ? input.stores : [])];
  for (const target of targets) {
    const origin = typeof target === "string" ? ensembleAppOrigin(target) : null;
    if (origin) throw new ToolBlockedError(`${origin} is Ensemble itself, not a website to open or sign in to.`, ENSEMBLE_IN_BROWSER);
  }
}

/**
 * The browser and capture tools (B10, B19) on the owner's computer, for this node: the same tools a
 * coding agent's run has, through `node.tool.request` (device-tools/capture.ts on the computer). What
 * they capture is the node's own evidence and comes with its reply; a capture the computer holds
 * waits for the owner's preview card.
 */
export function captureTools(scope: NodeScope, folders: readonly string[] = []): AnyHubTool[] {
  const { prisma, node } = scope;
  const specs = [...BROWSER_TOOLS, ...CAPTURE_TOOLS] as ReadonlyArray<{ name: string; description: string; input: z.ZodTypeAny; readOnly?: boolean }>;
  /** One browser or capture call on the computer, as the tool's own (its files kept, its sign-in asked for). */
  const send = async (ctx: ToolContext, computer: string | undefined, name: string, input: Record<string, unknown>, raw: unknown) => {
    const tool = name.startsWith("browser_") || name.startsWith("web_") ? ("browser" as const) : ("capture" as const);
    const operation = captureOperation(scope);
    const mode = await modeFor(prisma, node);
    return callComputer(
      ctx,
      scope,
      computer,
      // A helper's page files open only from its own folders, judged on the computer by their real paths.
      { tool, name, input, operation, uploadId: "pending", network: mode.network, ...(folders.length ? { pageFolders: [...folders] } : {}) },
      {
        timeoutMs: captureTimeout(name, input),
        describe: typeof input.url === "string" && name !== "browser_wait" ? `Open ${input.url}` : name === "capture_app_start" ? `Start ${String(input.command ?? "the app")} in ${String(input.cwd ?? "")}` : name,
        again: callText(name, raw),
        need: { browser: name },
        // Its files have somewhere to go before the computer makes them.
        before: async (device) => ({ uploadId: await grantUpload(ctx.app.redis as never, { mode: "new", deviceId: device.id, ownerId: node.userId, nodeId: node.id, operation }) }),
      },
    );
  };
  /** The tab's accessibility snapshot now, from the computer. */
  const snapshotNow = async (ctx: ToolContext, computer: string | undefined, tab: string, raw: unknown): Promise<{ text: string; title: string; url: string } | ToolResult> => {
    const done = await send(ctx, computer, "browser_snapshot", { tab, maxChars: 100_000 }, raw);
    if (isResult(done)) return done;
    const answer = NodeCaptureAnswer.safeParse(done.body);
    const result = (answer.success ? answer.data.result : null) as { snapshot?: unknown; title?: unknown; url?: unknown } | null;
    if (!answer.success || !answer.data.ok || typeof result?.snapshot !== "string") throw new ToolBlockedError(answer.success && answer.data.error ? answer.data.error.message : `There is no tab ${tab} to read.`, "List the tabs with browser_tabs, or open one with browser_open.");
    const url = typeof result.url === "string" ? result.url : "";
    rememberSnapshot(keyOf(done.device.id, tab), result.snapshot, url);
    return { text: result.snapshot, title: typeof result.title === "string" ? result.title : "", url };
  };
  /** The cache key: this node, the computer it resolved to (not the name given) and the tab. */
  const keyOf = (deviceId: string, tab: string) => `${node.id}|${deviceId}|${tab}`;
  /** The tab's latest snapshot this node read, or one read now; null when there is none to read. */
  const pageOf = async (ctx: ToolContext, computer: string | undefined, deviceId: string, tab: string, raw: unknown): Promise<{ text: string; url: string } | ToolResult | null> =>
    snapshotOf(keyOf(deviceId, tab)) ?? (await snapshotNow(ctx, computer, tab, raw).catch(() => null));
  const unknownTarget = () => {
    const refusal = unknownTargetMessage();
    return new ToolBlockedError(refusal.message, refusal.remedy);
  };
  const moneyRefusal = (what: string, label: string) => {
    const refusal = moneyClickMessage(what, label);
    return new ToolBlockedError(refusal.message, refusal.remedy);
  };
  const tools = specs.map((spec) =>
    defineTool({
      name: spec.name,
      area: "tasks",
      description: `On your owner's computer: ${spec.description} Screenshots and videos you capture appear with your reply by themselves; a capture the computer holds waits for your owner's preview.`,
      input: (spec.input as z.AnyZodObject).extend({ computer: Computer }),
      isWrite: false,
      ...(spec.readOnly ? { readOnly: true } : {}),
      risk: spec.name === "capture_app_start" || spec.name === "browser_type" || spec.name === "browser_upload" ? "medium" : "low",
      async run(ctx, raw) {
        const { computer, ...given } = raw as Record<string, unknown> & { computer?: string };
        refuseEnsembleApp(spec.name, given);
        // Flights are not a store's products, on a computer of any version: browser_flights reads their sites.
        if (spec.name === "browser_shop" && typeof given.query === "string" && flightQuery(given.query, Array.isArray(given.stores) ? given.stores.filter((store): store is string => typeof store === "string") : [])) {
          throw new ToolBlockedError(FLIGHTS_NOT_SHOP);
        }
        let input = given;
        // Every computer understands a text waited away as a text and the state hidden.
        if (spec.name === "browser_wait" && typeof input.textGone === "string") {
          const { textGone, ...rest } = input;
          input = { ...rest, text: textGone, state: "hidden" };
        }
        // A page opening is recorded from a blank tab, as three calls every computer answers: a blank tab, the recording, the page.
        if (spec.name === "browser_record" && input.action === "start" && typeof input.url === "string" && !input.tab) {
          const { url, ...rest } = input;
          type Answer = { ok?: boolean; summary?: string; result?: Record<string, unknown>; error?: { message?: string } };
          const step = async (name: string, args: Record<string, unknown>): Promise<{ answer: Answer } | { done: ToolResult }> => {
            const called = await send(ctx, computer, name, args, raw);
            if (isResult(called)) return { done: called };
            const answer = called.body as Answer;
            if (answer.ok === false) throw new ToolBlockedError(answer.error?.message ?? `The computer could not do ${name}.`);
            return { answer };
          };
          const opened = await step("browser_open", { url: "about:blank" });
          if ("done" in opened) return opened.done;
          const newTab = opened.answer.result?.tab;
          if (typeof newTab !== "string") throw new ToolBlockedError("The computer opened no tab to record in.", "Open a tab with browser_open, then start the recording with its tab.");
          const { seconds: _seconds, ...recordArgs } = rest;
          const recording = await step("browser_record", { ...recordArgs, tab: newTab, action: "start" });
          const recordedAt = Date.now();
          if ("done" in recording) return recording.done;
          const started = recording.answer;
          const stop = `Stop it with browser_record {tab: "${newTab}", action: "stop"}.`;
          let page: { answer: Answer } | { done: ToolResult };
          try {
            page = await step("browser_open", { url, tab: newTab });
          } catch (error) {
            return toolOk(`${started.summary ?? "Recording."} It started on a blank page, but the page did not open: ${error instanceof Error ? error.message : String(error)} ${stop}`, { tab: newTab, recording: "video" });
          }
          if ("done" in page) return page.done;
          const loaded = page.answer;
          for (const known of [...SNAPSHOTS.keys()]) if (known.endsWith(`|${newTab}`)) SNAPSHOTS.delete(known);
          // With seconds, the clip is the length asked: wait out the rest here, then stop it as any stop (its file is kept below).
          if (typeof input.seconds === "number") {
            const left = Math.max(0, input.seconds * 1000 - (Date.now() - recordedAt));
            if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
            input = { tab: newTab, kind: rest.kind, action: "stop" };
          } else {
            return toolOk(`${started.summary ?? "Recording."} It started on a blank page, then ${(loaded.summary ?? "opened the page.").replace(/^Opened/, "opened")} ${stop}`, { tab: newTab, recording: "video", opened: loaded.result ?? null });
          }
        }
        // A recording of a tab for so many seconds: started, waited out here, then stopped as any stop (every computer answers these).
        if (spec.name === "browser_record" && input.action === "start" && typeof input.seconds === "number" && typeof input.tab === "string") {
          const { seconds, ...rest } = input;
          const started = await send(ctx, computer, "browser_record", rest, raw);
          if (isResult(started)) return started;
          if ((started.body as { ok?: boolean }).ok === false) throw new ToolBlockedError(((started.body as { error?: { message?: string } }).error?.message) ?? "The recording did not start.");
          await new Promise((resolve) => setTimeout(resolve, Math.max(0, (seconds as number) * 1000)));
          input = { tab: input.tab, kind: rest.kind, action: "stop" };
        }
        // browser_find is a snapshot read here, so a computer of any version answers it.
        if (spec.name === "browser_find") {
          const page = await snapshotNow(ctx, computer, String(input.tab), raw);
          if (!("text" in page)) return page;
          const found = findInSnapshot(page.text, String(input.query), typeof input.max === "number" ? input.max : 40);
          const head = `${page.title || page.url} (tab ${String(input.tab)})`;
          if (!found.total) return toolOk(`${head}\nNothing on the page contains “${String(input.query)}”. Try fewer or other words, scroll, or take a browser_snapshot.`, { total: 0 });
          return toolOk(`${head}\n${found.total} line${found.total === 1 ? "" : "s"} match “${String(input.query)}”${found.total > found.lines.length ? ` (the first ${found.lines.length})` : ""}:\n${found.lines.join("\n")}`, { total: found.total, lines: found.lines });
        }
        // Never a click or key that buys, pays, books, subscribes or fills a cart (browser/risky.ts), judged here so it holds
        // on a computer of any version; one whose target cannot be named is not made either.
        const tab = typeof input.tab === "string" ? input.tab : null;
        const presses = spec.name === "browser_press" && typeof input.key === "string" && PRESS_KEYS.test(input.key);
        const submits = spec.name === "browser_type" && input.submit === true;
        let device: Device | null = null;
        if (tab && (spec.name === "browser_click" || presses || submits)) {
          device = await toolComputer(prisma, node.userId, computer, { browser: spec.name });
          const page = await pageOf(ctx, computer, device.id, tab, raw);
          if (page && !("text" in page)) return page;
          if (!page) throw unknownTarget();
          if (spec.name === "browser_click") {
            const label = typeof input.ref === "string" ? refLabel(page.text, input.ref) : "";
            if (!label) throw unknownTarget();
            const money = moneyClickAt(label, page.url);
            if (money) throw moneyRefusal(money, label || "an unnamed button on a payment page");
          }
          if (submits && typeof input.ref === "string") {
            const inForm = moneyInForm(page.text, input.ref);
            if (inForm) throw moneyRefusal(moneyClick(inForm)!, inForm);
          }
          // A computer before browser 3 does not check what has focus: any buy button on the page could be pressed.
          const caps = (device.capabilities ?? {}) as { browser?: unknown };
          if (presses && !(typeof caps.browser === "number" && caps.browser >= SELECT_API)) {
            const onPage = moneyOnPage(page.text);
            if (onPage) throw moneyRefusal(moneyClick(onPage)!, onPage);
          }
        }
        const operation = captureOperation(scope);
        const done = await send(ctx, computer, spec.name, input, raw);
        if (isResult(done)) return done;
        if (tab && CHANGES_TAB.has(spec.name)) SNAPSHOTS.delete(keyOf(done.device.id, tab));
        const kept = await keepCaptures(ctx, scope, done, operation, DOCUMENTS.has(spec.name) ? "none" : "pictures", EXPECTS[spec.name]);
        const read = spec.name === "browser_snapshot" ? (kept.answer.result as { snapshot?: unknown; url?: unknown } | undefined) : undefined;
        if (typeof read?.snapshot === "string" && tab) rememberSnapshot(keyOf(done.device.id, tab), read.snapshot, typeof read.url === "string" ? read.url : "");
        const { login } = kept.answer;
        // The tab waits for the owner to sign in (B11): one owner-only card; the turn parks and the node is woken when it ends.
        if (login) {
          const card = await postLoginCard(ctx.app, {
            ownerId: node.userId,
            node,
            roomId: scope.room.id,
            device: done.device,
            login,
            operation,
            planId: scope.plan?.planId ?? null,
            planStep: scope.plan?.planStep ?? null,
            rootMessageId: scope.lineage.rootMessageId,
            private: Boolean(scope.privateTo),
          });
          requestPark(scope.turnId, `Waiting for ${await ownerName(prisma, node.userId)} to sign in to ${login.origin} on ${done.device.name} (the card in this chat).`);
          kept.lines.push(`Your owner is asked on a card in this chat to sign in to ${login.origin} on ${done.device.name}. End your turn now without a reply: you continue when they have signed in (or chose not to).`);
          return toolOk(kept.lines.join("\n"), { computer: done.device.name, waitingForOwner: true, decisionId: card.id, signIn: { origin: login.origin, tab: login.tab } });
        }
        return toolOk(kept.lines.join("\n"), { computer: done.device.name, evidence: kept.evidence, ...smallResult(kept.answer.result) });
      },
    }),
  );
  return [...tools, ...computerFirstWebTools(send)];
}

/**
 * `hub_web_search` and `hub_read_web_page` on the owner's computer first (eval-v2/web-stack.md §2.3): its own browser's
 * `web_search` and `web_read` through this node's own call (the owner's rules for the node apply), free and keyless
 * whichever agent the node runs on, and none of Ensemble's included search spent. Same names and inputs as the Hub's,
 * so a node uses them as it always has. News stays on the server's feeds; a day range that ends today becomes the
 * computer's freshness (assistant/tools/computer-web.ts). When no computer answers (none online, one too old, a
 * refusal) or it finds nothing, the Hub's own path answers, and its result says so and why (`fellBack`: the computer's
 * reason, or its engines' notes); `ENSEMBLE_WEB_LOCAL_ONLY=1` keeps it to the computer.
 */
function computerFirstWebTools(send: (ctx: ToolContext, computer: string | undefined, name: string, input: Record<string, unknown>, raw: unknown) => Promise<Called | ToolResult>): AnyHubTool[] {
  const hubSearch = graphTools.find((tool) => tool.name === "hub_web_search")!;
  const hubRead = webPageTools.find((tool) => tool.name === "hub_read_web_page")!;
  type Asked =
    | { kind: "answer"; computer: string; summary: string; result: Record<string, unknown> }
    | { kind: "as-is"; value: ToolResult }
    /** No computer answered: why, in a sentence (none online, too old, its owner's rules, its error). */
    | { kind: "none"; computer: string | null; why: string };
  /** The computer's answer, a result to give as it is (a card the owner answers), or why no computer answered. */
  const ask = async (ctx: ToolContext, name: string, input: Record<string, unknown>): Promise<Asked> => {
    try {
      const done = await send(ctx, undefined, name, input, input);
      if (isResult(done)) return { kind: "as-is", value: done };
      const answer = NodeCaptureAnswer.safeParse(done.body);
      if (!answer.success) return { kind: "none", computer: done.device.name, why: "it gave no answer Ensemble could read." };
      if (!answer.data.ok) return { kind: "none", computer: done.device.name, why: sentence(answer.data.error?.message ?? "it could not do it.") };
      return { kind: "answer", computer: done.device.name, summary: answer.data.summary ?? "", result: (answer.data.result ?? {}) as Record<string, unknown> };
    } catch (error) {
      if (error instanceof ToolBlockedError && !webLocalOnly()) return { kind: "none", computer: null, why: sentence(error.message) };
      throw error;
    }
  };
  const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);
  // The Hub's own path, without asking the computer a second time.
  const hubPath = (tool: AnyHubTool, ctx: ToolContext, raw: unknown) => tool.run({ ...ctx, noComputerWeb: true }, raw as never);
  const search = defineTool({
    ...hubSearch,
    // Searches and reads, here or on the computer: it changes nothing.
    readOnly: true,
    async run(ctx, raw) {
      const local = computerSearchInput(raw as Parameters<typeof computerSearchInput>[0]);
      if (local) {
        const answer = await ask(ctx, "web_search", local);
        if (answer.kind === "as-is") return answer.value;
        const results = answer.kind === "answer" ? computerSearchResults(answer.result, raw as { date_after?: string; date_before?: string }) : [];
        if (answer.kind === "answer" && (results.length || webLocalOnly())) {
          return toolOk(results.length ? COMPUTER_FOUND(results.length) : computerNothing(answer.summary), { results, provider: "computer", tried: answer.result.tried, note: answer.summary, ...trustForIngested("web") });
        }
        if (webLocalOnly()) return toolOk(LOCAL_ONLY_NOTHING, { results: [], provider: "unavailable", ...(answer.kind === "none" ? { why: answer.why } : {}) });
        const server = await hubPath(hubSearch, ctx, raw);
        return answer.kind === "answer" ? fellBack(server, "searched", answer.computer, computerNothingWhy(answer.summary, answer.result.tried), answer.result.tried) : fellBack(server, "searched", answer.computer, answer.why);
      }
      return hubPath(hubSearch, ctx, raw);
    },
  });
  const read = defineTool({
    ...hubRead,
    readOnly: true,
    async run(ctx, raw) {
      const input = raw as { url: string; focus?: string; archive?: boolean };
      if (!input.archive) {
        const answer = await ask(ctx, "web_read", { url: input.url, ...(input.focus ? { focus: input.focus } : {}) });
        if (answer.kind === "as-is") return answer.value;
        const page = answer.kind === "answer" ? ((answer.result.pages as Array<Record<string, unknown>> | undefined) ?? [])[0] : undefined;
        if (page) {
          return toolOk(`Read “${String(page.title || page.landed)}” on this computer (${String(page.via)}).`, { url: page.landed, title: page.title, text: page.markdown, truncated: page.truncated, chars: page.chars, metadata: page.metadata, provider: "computer", ...trustForIngested("web") });
        }
        // The computer answered without the page: its reason is final, and an owner's refusal is never read on the Hub instead.
        if (answer.kind === "answer") {
          const told = computerReadNotRead("This computer", computerReadFailure(answer.result));
          throw new ToolBlockedError(told.message, told.remedy);
        }
        if (webLocalOnly()) return toolOk("No computer answered, and this run keeps page reads to the computer.", { provider: "unavailable", why: answer.why });
        try {
          return fellBack(await hubPath(hubRead, ctx, raw), "read", answer.computer, answer.why);
        } catch (error) {
          if (error instanceof ToolBlockedError) throw new ToolBlockedError(`${error.message.trim()} ${fellBackLine("read", answer.computer, answer.why)}`, error.remedy);
          throw error;
        }
      }
      return hubPath(hubRead, ctx, raw);
    },
  });
  return [search, read];
}

/** The tools that take a folder: a helper names one of its own each time. */
const FOLDER_TOOLS = new Set(["computer_run", "computer_git", "computer_files_write", "computer_files_move", "computer_files_delete", "computer_terminal_screenshot", "node_share_file", "node_save_attachment", "terminal_open"]);

/** A helper's tool that works only in the folders its parent named (by label, path or last part); an app it starts for capture too. */
function onlyIn(tool: AnyHubTool, folders: readonly string[]): AnyHubTool {
  const last = (value: string) => value.trim().replace(/[\\/]+$/, "").split(/[\\/]/).at(-1)?.toLowerCase() ?? "";
  const allowed = (folder: string) => folders.some((name) => name.trim() === folder.trim() || last(name) === last(folder));
  const named = folders.map((name) => `“${name}”`).join(", ");
  return {
    ...tool,
    async run(ctx, input) {
      // An app started for capture runs in its folder, as a command does.
      const given = input as { folder?: unknown; cwd?: unknown } | null;
      const folder = tool.name === "capture_app_start" ? given?.cwd : given?.folder;
      if (typeof folder === "string" && !allowed(folder)) throw new ToolBlockedError(`You may only use ${named}.`, "Those are the folders your node gave you; report what needs another folder.");
      if (typeof folder !== "string" && FOLDER_TOOLS.has(tool.name)) throw new ToolBlockedError(`Name the folder: you may only use ${named}.`, "Those are the folders your node gave you.");
      return tool.run(ctx, input as never);
    },
  } as AnyHubTool;
}
