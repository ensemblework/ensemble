/**
 * Tools of the local (stdio) MCP servers on the person's own paired computers (docs/CONTEXT_BRIDGE.md §5.5,
 * docs/25 §12), shaped as Hub tools. Each computer reports its servers and their tools with its capabilities
 * (local-tools/capabilities.ts); the command that starts a server never leaves the computer, and the Hub never
 * runs one: a call is relayed to that computer as `localmcp.request` and answered there.
 *
 * Who reaches them (`ToolContext.localDevices`): an assistant turn of the computer's owner ("own": any of their
 * online computers), and a run on one computer (that computer only). Nobody in a space shared with them, and
 * no outside app or key: those reach a computer's local tools only through `ensemble mcp` on that computer.
 *
 * Names are `local_<server>_<hash>_<tool>`, at most 64 characters, and depend only on the computer, the server
 * and the tool, so a name proposed in one turn resolves to the same tool on Apply.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { customToolAppKey, localCustomToolsOf, localMcpAppKey, localMcpServersOf, toolOn, type LocalCustomTool, type LocalMcpServer, type LocalMcpTool, type LocalToolCaller } from "@ensemble/shared-types";
import { askDeviceFor } from "../devices/file-relay.js";
import { deviceOnline } from "../devices/constants.js";
import { providerSafeSchema } from "../connectors/mcp/schema.js";
import { CodeAnswer } from "../remote/contract.js";
import { isGuestIn } from "../sharing/context.js";
import { deviceOwners } from "../subscriptions/turn.js";
import { shortArgs } from "./mcp-tools.js";
import { toolOk, ToolBlockedError, type AnyHubTool, type ToolContext, type ToolRisk } from "./types.js";

export const LOCAL_TOOL_PREFIX = "local_";
const NAME_MAX = 64;
const MAX_DESCRIPTION_CHARS = 1_000;
/** The computer gives a server a minute for one call (local-tools/mcp.ts); the relay waits a little longer. */
const ASK_MS = 75_000;
/** A turn offers at most this many local tools; the rest are named in the first tool's description. */
export const LOCAL_TOOLS_TOTAL = 60;

/** One paired computer as these tools need it. */
export type LocalDevice = { id: string; name: string; userId: string; lastSeenAt: Date | null; capabilities: unknown };

export type LocalHubTool = AnyHubTool & {
  jsonSchema: Record<string, unknown>;
  /** A local MCP server's tool. */
  localMcp?: { deviceId: string; computer: string; serverId: string; serverName: string; toolName: string; readOnly: boolean };
  /** One of the owner's own tools declared on the computer (a webhook or a script; docs/25 §12.1). */
  localCustom?: { deviceId: string; computer: string; toolId: string; toolName: string; title: string; kind: "http" | "script"; readOnly: boolean };
};

type Ask = (ctx: ToolContext, device: LocalDevice, data: Record<string, unknown>, event: "localmcp.request" | "localtool.request") => Promise<unknown>;
let askFor: Ask | null = null;
/** Tests answer instead of a computer. */
export function setLocalAskForTests(fn: Ask | null): void {
  askFor = fn;
}

const sanitize = (value: string) => value.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
const shortHash = (value: string, length: number) => createHash("sha256").update(value).digest("hex").slice(0, length);

export function isLocalToolName(name: string): boolean {
  return name.startsWith(LOCAL_TOOL_PREFIX);
}

/** `local_<server>_<hash of computer and server>_<tool>`; a tool name that had to change or be cut gets its own hash. */
/** Every tool of one server on one computer starts with this: `local_<server>_<hash>_`. */
export function localToolPrefix(deviceId: string, serverId: string): string {
  return `${LOCAL_TOOL_PREFIX}${sanitize(serverId).toLowerCase().slice(0, 16).replace(/_+$/, "")}_${shortHash(`${deviceId}:${serverId}`, 4)}_`;
}

/** A custom tool: `local_tool_<hash of computer and tool>_<name>`, at most 56 characters. */
export function customToolName(deviceId: string, toolId: string, name: string): string {
  return `${LOCAL_TOOL_PREFIX}tool_${shortHash(`${deviceId}:${toolId}`, 4)}_${sanitize(name).toLowerCase().slice(0, 40)}`;
}

export function localToolName(deviceId: string, serverId: string, toolName: string): string {
  const head = localToolPrefix(deviceId, serverId);
  const clean = sanitize(toolName);
  const plain = `${head}${clean}`;
  if (clean === toolName && plain.length <= NAME_MAX) return plain;
  const suffix = `_${shortHash(`${deviceId}:${serverId}:${toolName}`, 6)}`;
  return `${plain.slice(0, NAME_MAX - suffix.length).replace(/_+$/, "")}${suffix}`;
}

const riskOf = (tool: LocalMcpTool): ToolRisk => (tool.readOnly ? "low" : tool.destructive ? "high" : "medium");

/** Who a call is for, as the computer records it: the run's job, or this chat. */
function callerOf(ctx: ToolContext): LocalToolCaller {
  if (ctx.localCaller) return ctx.localCaller;
  return { kind: "chat", ...(ctx.conversationId ? { conversationId: ctx.conversationId } : {}) };
}

/** The computers this caller may reach, owned by the acting person and not revoked: none for a caller without `localDevices`, or a guest. */
export async function localDevicesFor(ctx: Pick<ToolContext, "prisma" | "userId" | "localDevices">): Promise<LocalDevice[]> {
  const allowed = ctx.localDevices;
  if (!allowed || (Array.isArray(allowed) && !allowed.length) || isGuestIn(ctx.userId)) return [];
  const devices = (ctx.prisma as { device?: ToolContext["prisma"]["device"] }).device;
  if (!devices) return [];
  const rows = await devices
    .findMany({
      where: { userId: { in: deviceOwners(ctx.userId) }, revokedAt: null, ...(allowed === "own" ? {} : { id: { in: [...allowed] } }) },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, name: true, userId: true, lastSeenAt: true, capabilities: true },
      take: 20,
    })
    .catch(() => [] as LocalDevice[]);
  return rows ?? [];
}

type RelayBody = { error?: unknown; text?: unknown; structured?: unknown; isError?: unknown; truncated?: unknown } | undefined;

/** Sends one call to the computer and reads its answer; throws with the computer's reason when it is not 200. */
async function relay(ctx: ToolContext, device: LocalDevice, event: "localmcp.request" | "localtool.request", data: Record<string, unknown>, what: string): Promise<RelayBody> {
  const raw = askFor ? await askFor(ctx, device, data, event) : ctx.app?.redis ? await askDeviceFor(ctx.app.redis as never, { deviceId: device.id, event, data }, ASK_MS) : null;
  if (raw === null || raw === undefined) throw new Error(`${device.name} did not answer in time. ${what} may still be working; check on ${device.name} before trying again.`);
  const answer = CodeAnswer.safeParse(raw);
  const body = (answer.success ? answer.data.body : undefined) as RelayBody;
  if (!answer.success || answer.data.status !== 200) {
    const reason = typeof body?.error === "string" ? body.error : (raw as { error?: unknown })?.error;
    throw new Error(typeof reason === "string" && reason ? reason : `${device.name} could not run ${what}.`);
  }
  return body;
}

/** Checked again at the call: the computer may have been revoked, gone offline or changed hands since the list. */
async function reachable(ctx: ToolContext, device: LocalDevice, what: string): Promise<LocalDevice> {
  const [current] = (await localDevicesFor(ctx)).filter((row) => row.id === device.id);
  if (!current) throw new ToolBlockedError(`${what} runs on a computer this chat cannot reach. Only its owner's own chats and its own runs can use it.`);
  if (!deviceOnline(current.lastSeenAt)) throw new ToolBlockedError(`${current.name} is offline, so ${what} cannot run. Open Ensemble on ${current.name} and try again.`);
  return current;
}

function inputOf(schema: Record<string, unknown>) {
  const { required } = providerSafeSchema(schema);
  return z.record(z.string(), z.unknown()).superRefine((value, issue) => {
    const missing = required.filter((key) => value[key] === undefined || value[key] === null);
    if (missing.length) issue.addIssue({ code: z.ZodIssueCode.custom, message: `Missing ${missing.join(", ")}.` });
  });
}

/** One of the owner's own tools declared on a computer (a webhook or a script), relayed there as `localtool.request`. */
function makeCustomTool(device: LocalDevice, spec: LocalCustomTool): LocalHubTool {
  const title = spec.title?.trim() || spec.name;
  const where = `${title} on ${device.name}`;
  const { schema, trimmed } = providerSafeSchema(spec.inputSchema);
  let description = `Your own tool on ${device.name} (${spec.kind === "http" ? "a web request" : "a script"}): ${spec.description.replace(/\s+/g, " ").trim()}`;
  if (description.length > MAX_DESCRIPTION_CHARS) description = `${description.slice(0, MAX_DESCRIPTION_CHARS - 1)}…`;
  if (!spec.readOnly) description += ` Changes data through ${title}.`;
  if (trimmed) description += " Some argument details were cut to fit; pass what the description asks for.";
  return {
    name: customToolName(device.id, spec.id, spec.name),
    area: "apps",
    description,
    input: inputOf(spec.inputSchema),
    jsonSchema: schema,
    isWrite: !spec.readOnly,
    risk: spec.readOnly ? "low" : "medium",
    undoable: false,
    localCustom: { deviceId: device.id, computer: device.name, toolId: spec.id, toolName: spec.name, title, kind: spec.kind, readOnly: spec.readOnly },
    preview: (_ctx, value) => `${where}${shortArgs(value)}`,
    run: async (ctx, value) => {
      const current = await reachable(ctx, device, title);
      const data = { tool: spec.id, input: (value ?? {}) as Record<string, unknown>, caller: callerOf(ctx), owner: true as const };
      const body = await relay(ctx, current, "localtool.request", data, title);
      const text = typeof body?.text === "string" ? body.text : "";
      if (body?.isError === true) throw new Error(`${title} returned an error: ${text.slice(0, 600) || "no details."}`);
      return toolOk(spec.readOnly ? where : `${where} done`, { text, ...(body?.truncated === true ? { truncated: true } : {}) });
    },
  };
}

function makeTool(device: LocalDevice, server: LocalMcpServer, spec: LocalMcpTool, hidden: number): LocalHubTool {
  const where = `${server.name} on ${device.name}`;
  const title = spec.title?.trim() || spec.name;
  const { schema, required, trimmed } = providerSafeSchema(spec.inputSchema);
  const about = (spec.description ?? "").replace(/\s+/g, " ").trim();
  let description = `${where}: ${title}.${about && about !== title ? ` ${about}` : ""}`;
  if (description.length > MAX_DESCRIPTION_CHARS) description = `${description.slice(0, MAX_DESCRIPTION_CHARS - 1)}…`;
  if (!spec.readOnly) description += ` Changes data through ${server.name} on ${device.name}.`;
  if (trimmed || spec.schemaCut) description += " Some argument details were cut to fit; pass what the description asks for.";
  if (hidden > 0) description += ` ${hidden} more local tools are hidden to keep the list short; the person can switch off unused ones in the Tools picker.`;
  const input = z.record(z.string(), z.unknown()).superRefine((value, issue) => {
    const missing = required.filter((key) => value[key] === undefined || value[key] === null);
    if (missing.length) issue.addIssue({ code: z.ZodIssueCode.custom, message: `Missing ${missing.join(", ")}.` });
  });
  return {
    name: localToolName(device.id, server.id, spec.name),
    area: "apps",
    description,
    input,
    jsonSchema: schema,
    isWrite: !spec.readOnly,
    risk: riskOf(spec),
    undoable: false,
    localMcp: { deviceId: device.id, computer: device.name, serverId: server.id, serverName: server.name, toolName: spec.name, readOnly: spec.readOnly },
    preview: (_ctx, value) => `${where}: ${title}${shortArgs(value)}`,
    run: async (ctx, value) => {
      const current = await reachable(ctx, device, server.name);
      const data = { server: server.id, tool: spec.name, input: (value ?? {}) as Record<string, unknown>, caller: callerOf(ctx), owner: true as const };
      const body = await relay(ctx, current, "localmcp.request", data, server.name);
      const text = typeof body?.text === "string" ? body.text : "";
      if (body?.isError === true) throw new Error(`${server.name} returned an error: ${text.slice(0, 600) || "no details."}`);
      return toolOk(spec.readOnly ? `${where}: ${title}` : `${where}: ${title} done`, {
        text,
        ...(body?.structured !== undefined ? { structured: body.structured } : {}),
        ...(body?.truncated === true ? { truncated: true } : {}),
      });
    },
  };
}

/**
 * Hub tools for these computers' ready servers, minus what the caller switched off. With `cap`, only online
 * computers count and all share LOCAL_TOOLS_TOTAL; without it (Apply, the whole catalog) offline ones stay, so a
 * call says the computer is offline rather than that the tool is unknown.
 */
export function buildLocalTools(devices: readonly LocalDevice[], options: { cap?: boolean; off?: ReadonlySet<string> | null; online?: boolean } = {}): LocalHubTool[] {
  const out: LocalHubTool[] = [];
  const names = new Set<string>();
  type Spec = { device: LocalDevice; server: LocalMcpServer; spec: LocalMcpTool } | { device: LocalDevice; custom: LocalCustomTool };
  const specs: Spec[] = [];
  for (const device of devices) {
    if (options.online && !deviceOnline(device.lastSeenAt)) continue;
    // The owner's own tools first: they declared each one, so they are not crowded out by a large server.
    for (const custom of localCustomToolsOf(device.capabilities)) {
      if (custom.status === "ready" && toolOn(options.off, customToolAppKey(custom.id), custom.name)) specs.push({ device, custom });
    }
  }
  for (const device of devices) {
    if (options.online && !deviceOnline(device.lastSeenAt)) continue;
    for (const server of localMcpServersOf(device.capabilities)) {
      const key = localMcpAppKey(device.id, server.id);
      if (server.status !== "ready" || !toolOn(options.off, key)) continue;
      for (const spec of server.tools) if (toolOn(options.off, key, spec.name)) specs.push({ device, server, spec });
    }
  }
  const quota = options.cap === false ? specs.length : LOCAL_TOOLS_TOTAL;
  let hidden = Math.max(0, specs.length - quota);
  specs.slice(0, quota).forEach((entry) => {
    const tool = "custom" in entry ? makeCustomTool(entry.device, entry.custom) : makeTool(entry.device, entry.server, entry.spec, hidden);
    if (!("custom" in entry)) hidden = 0;
    if (names.has(tool.name)) return;
    names.add(tool.name);
    out.push(tool);
  });
  return out;
}

const offOf = (ctx: Pick<ToolContext, "toolsOff">) => (ctx.toolsOff?.length ? new Set(ctx.toolsOff) : null);

/** The local tools to offer this turn: online computers only, capped unless it is the whole catalog. */
export async function localToolsFor(ctx: ToolContext): Promise<LocalHubTool[]> {
  return buildLocalTools(await localDevicesFor(ctx), { cap: !ctx.appCatalog, off: offOf(ctx), online: true });
}

/** One local tool by name, for a call or Apply: offline computers included, so the call says why it cannot run. */
export async function resolveLocalTool(ctx: Pick<ToolContext, "prisma" | "userId" | "toolsOff" | "localDevices">, name: string): Promise<LocalHubTool | undefined> {
  if (!isLocalToolName(name)) return undefined;
  return buildLocalTools(await localDevicesFor(ctx), { cap: false, off: offOf(ctx) }).find((tool) => tool.name === name);
}
