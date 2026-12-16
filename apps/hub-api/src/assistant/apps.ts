/**
 * Tools that act in a person's connected apps (area "apps").
 *
 * The Hub catalog in registry.ts is the same for everyone. App tools are not:
 * a turn is offered Google tools only when Google is connected and that
 * product is switched on, and the same for Microsoft. Zoom, Docusign and Jira
 * (read-only tools) are offered whenever they are connected. Other per-person sources
 * (remote MCP servers) plug in with registerAppToolSource / registerToolResolver
 * so a turn and Apply resolve the same names.
 *
 * Rules that live here rather than in each tool:
 *  - app writes are offered and applied only while assistant.connectedAppWrites is on;
 *  - app reads are always offered for a connected product;
 *  - every app write is held for Apply (agent.ts) and ledgered when applied (apply.ts).
 */
import type { Settings } from "@ensemble/shared-types";
import type { PrismaClient } from "@prisma/client";
import { productState, suiteById } from "../connectors/products.js";
import { ConnectorNotConnectedError } from "../connectors/tokens.js";
import { APP_TOOL_LIST, getTool, toolsFor } from "./registry.js";
import { APP_PROVIDERS, appAccess, SUITE_LABEL } from "./tools/apps-common.js";
import type { AnyHubTool, AppToolMeta, ToolContext } from "./types.js";
import { isLocalToolName, localToolsFor, resolveLocalTool } from "./local-mcp-tools.js";
import { isMcpToolName, mcpToolsForUser, resolveMcpTool } from "./mcp-tools.js";
import { APP_ITEM_TOOL_PREFIX, appItemToolsForUser, resolveAppItemTool } from "./tools/app-items.js";
import { currentScope, isGuestIn } from "../sharing/context.js";
import type { Connections } from "./connections.js";
import { offSet, toolAllowed } from "./tool-policy.js";

/** Built-in app tools, for every person; gating decides who is offered which. */
export const BUILTIN_APP_TOOLS: readonly AnyHubTool[] = APP_TOOL_LIST;
const BUILTIN = new Map(BUILTIN_APP_TOOLS.map((tool) => [tool.name, tool]));

export function getAppTool(name: string): AnyHubTool | undefined {
  return BUILTIN.get(name);
}

/**
 * App tools offered in one turn, across all sources (built-in suites first, then the
 * apps_* item tools, then MCP). apps_search, apps_read and apps_post_update are the only
 * reach into item sources such as Vercel or Todoist, so they never lose their place to MCP
 * tools. The agent advertises routed tools, capped at 128 schemas per model request.
 */
export const MAX_APP_TOOLS = 80;

export type AppToolSource = (ctx: ToolContext) => Promise<readonly AnyHubTool[]>;
export type ToolResolver = (ctx: Pick<ToolContext, "prisma" | "userId" | "toolsOff" | "localDevices">, name: string) => Promise<AnyHubTool | undefined>;

const sources: AppToolSource[] = [];
const resolvers: ToolResolver[] = [];

/** Adds per-person tools to every turn (e.g. remote MCP). Returns a function that removes the source. */
export function registerAppToolSource(source: AppToolSource): () => void {
  sources.push(source);
  return () => {
    const index = sources.indexOf(source);
    if (index >= 0) sources.splice(index, 1);
  };
}

/** Lets Apply find a per-person tool by name. Returns a function that removes the resolver. */
export function registerToolResolver(resolver: ToolResolver): () => void {
  resolvers.push(resolver);
  return () => {
    const index = resolvers.indexOf(resolver);
    if (index >= 0) resolvers.splice(index, 1);
  };
}

export interface AppGrant {
  provider: string;
  account: string | null;
  scopes: string[];
}

/** Which suites this person connected. Reads the non-secret columns only. */
/** Hub tools that reach the owner's private surfaces: reminders, connector syncs, repository links. */
const OWNER_TOOLS = new Set(["hub_list_events", "hub_edit_layout", "hub_list_app_relationships", "hub_manage_app_relationship", "hub_preview_board_import", "hub_start_board_import", "hub_read_import", "hub_manage_import", "hub_import_meeting_notes", "hub_suggest_meeting_tasks", "hub_fetch_now", "hub_link_repo", "hub_unlink_repo", "hub_create_watcher"]);

/**
 * In a space shared with you, the assistant works on the space's content only: never the
 * owner's connected apps, reminders or syncs. A viewer's assistant only reads.
 */
export function guestMayUse(tool: AnyHubTool, spaceId: string): boolean {
  if (!isGuestIn(spaceId)) return true;
  if (tool.area === "apps" || tool.area === "reminders" || OWNER_TOOLS.has(tool.name)) return false;
  const access = currentScope()?.access;
  return !(tool.isWrite && access?.kind === "member" && access.role === "viewer");
}

export async function loadAppGrants(ctx: { prisma: PrismaClient; userId: string }): Promise<AppGrant[]> {
  // The owner's connected apps are theirs alone.
  if (isGuestIn(ctx.userId)) return [];
  const rows = await ctx.prisma.authToken.findMany({
    where: { userId: ctx.userId, provider: { in: APP_PROVIDERS } },
    select: { provider: true, account: true, scopes: true },
  });
  return rows ?? [];
}

export function productOn(meta: AppToolMeta, settings: Settings): boolean {
  const suite = suiteById(meta.suite);
  if (!suite) return true;
  const state = productState(suite, settings);
  return meta.products.some((product) => state[product] === true);
}

/** Offered when the suite is connected and one of the tool's products is switched on. Missing scopes are reported by the call itself. */
export function appToolAvailable(tool: AnyHubTool, grants: readonly AppGrant[], settings: Settings): boolean {
  if (!tool.app) return true;
  if (!grants.some((grant) => grant.provider === tool.app!.provider)) return false;
  return productOn(tool.app, settings);
}

const reserved = (tool: AnyHubTool) => tool.name.startsWith(APP_ITEM_TOOL_PREFIX);

/** Drops app writes when they are switched off, and caps the count; the apps_* item tools always keep their place. Non-app tools pass through. */
export function gateAppTools(tools: readonly AnyHubTool[], settings: Settings, options: { cap?: boolean } = {}): AnyHubTool[] {
  const allowed = tools.filter((tool) => tool.area !== "apps" || !tool.isWrite || settings.assistant.connectedAppWrites);
  // The whole catalog (`appCatalog`) keeps every tool; only one turn's offer has a size.
  if (options.cap === false) return allowed;
  let room = MAX_APP_TOOLS - allowed.filter((tool) => tool.area === "apps" && reserved(tool)).length;
  return allowed.filter((tool) => {
    if (tool.area !== "apps" || reserved(tool)) return true;
    if (room <= 0) return false;
    room -= 1;
    return true;
  });
}

/** App tools for this turn: built-in ones for connected suites, then other sources (item tools before MCP). */
export async function appToolsFor(ctx: ToolContext, grants?: readonly AppGrant[]): Promise<AnyHubTool[]> {
  const loaded = grants ?? (await loadAppGrants(ctx));
  const off = offSet(ctx);
  const own = BUILTIN_APP_TOOLS.filter((tool) => appToolAvailable(tool, loaded, ctx.settings) && toolAllowed(off, tool));
  const extra = (
    await Promise.all(
      sources.map((source) =>
        source(ctx).catch((error: unknown) => {
          ctx.app?.log?.error?.({ err: error }, "An app tool source failed; its tools are left out of this turn");
          return [] as readonly AnyHubTool[];
        }),
      ),
    )
  )
    .flat()
    .filter((tool) => tool.area === "apps" && !getTool(tool.name) && !BUILTIN.has(tool.name) && toolAllowed(off, tool))
    .sort((a, b) => Number(isMcpToolName(a.name)) - Number(isMcpToolName(b.name)));
  return gateAppTools([...own, ...extra], ctx.settings, { cap: !ctx.appCatalog });
}

/** Every tool one turn may call: the Hub catalog for these settings plus this person's app tools. */
export async function toolsForTurn(ctx: ToolContext, grants?: readonly AppGrant[]): Promise<AnyHubTool[]> {
  const tools = [...toolsFor(ctx.settings.assistant.allowedWriteAreas, ctx.modules), ...(await appToolsFor(ctx, grants))].filter((tool) => guestMayUse(tool, ctx.userId));
  if (!tools.some((tool) => tool.needs)) return tools;
  const ready = await styleReady(ctx);
  return tools.filter((tool) => !tool.needs || ready[tool.needs]);
}

/**
 * What the acting person has for writing or drawing like them: their consent ("Let Ensemble's AI read and learn my
 * handwriting") with a taught hand, or with any style profile. Those tools are not offered otherwise, so the model
 * never nudges anyone to turn consent on. One read a turn.
 */
async function styleReady(ctx: ToolContext): Promise<Record<NonNullable<AnyHubTool["needs"]>, boolean>> {
  const account = currentScope()?.accountId ?? ctx.userId;
  try {
    const [user, profile] = await Promise.all([
      ctx.prisma.user.findUnique({ where: { id: account }, select: { handwritingAiAt: true } }),
      ctx.prisma.drawingStyleProfile.findUnique({ where: { userId: account }, select: { glyphCount: true } }),
    ]);
    const consent = Boolean(user?.handwritingAiAt);
    return { handwriting: consent && (profile?.glyphCount ?? 0) > 0, style: consent && Boolean(profile) };
  } catch {
    return { handwriting: false, style: false };
  }
}

/**
 * Finds a tool by name for a call or Apply: the Hub catalog, built-in app tools, then registered
 * resolvers. A tool switched off for this caller (`toolsOff`) is not found.
 */
export async function resolveTool(ctx: Pick<ToolContext, "prisma" | "userId" | "toolsOff" | "localDevices">, name: string): Promise<AnyHubTool | undefined> {
  const off = offSet(ctx);
  const known = getTool(name) ?? BUILTIN.get(name);
  if (known) return guestMayUse(known, ctx.userId) && toolAllowed(off, known) ? known : undefined;
  if (isGuestIn(ctx.userId)) return undefined;
  for (const resolver of resolvers) {
    const tool = await resolver(ctx, name);
    if (tool && tool.name === name) return toolAllowed(off, tool) ? tool : undefined;
  }
  return undefined;
}

/** Whether a name the caller cannot reach exists but is switched off for it (for a clearer refusal than "no such tool"). */
export async function switchedOffForCaller(ctx: Pick<ToolContext, "prisma" | "userId" | "toolsOff" | "localDevices">, name: string): Promise<boolean> {
  if (!offSet(ctx)) return false;
  return Boolean(await resolveTool({ prisma: ctx.prisma, userId: ctx.userId, ...(ctx.localDevices ? { localDevices: ctx.localDevices } : {}) }, name)) && !(await resolveTool(ctx, name));
}

/** Why settings refuse this write, or null. App writes have their own switch; Hub writes follow the allowed areas. */
export function writeRefusal(tool: AnyHubTool, settings: Settings): string | null {
  if (!tool.isWrite) return null;
  if (tool.area === "apps") {
    return settings.assistant.connectedAppWrites ? null : "Changes in connected apps are turned off in your assistant settings.";
  }
  return settings.assistant.allowedWriteAreas.includes(tool.area) ? null : `Writes to ${tool.area} are disabled in your assistant settings.`;
}

/** Throws the person-facing reason a built-in app tool cannot run right now (not connected, product off, access missing). */
export async function ensureAppAccess(ctx: ToolContext, tool: AnyHubTool, grants?: readonly AppGrant[]): Promise<void> {
  const meta = tool.app;
  if (!meta) return;
  const loaded = grants ?? (await loadAppGrants(ctx));
  if (loaded.some((grant) => grant.provider === meta.provider) && !productOn(meta, ctx.settings)) {
    throw new ConnectorNotConnectedError(meta.provider, `${meta.label} is switched off for ${SUITE_LABEL[meta.provider]}. Turn it on in Settings → Connections.`);
  }
  await appAccess(ctx, meta);
}

/** Apps named in the instructions; hub_list_connections has the rest. */
const MAX_PROMPT_APPS = 30;

const SETTINGS_LINK = "[Settings → Connections](/settings?tab=connections)";

/**
 * The instructions' paragraph about connected apps: the apps connected in this space by name (so
 * the assistant never says one is missing) and the rules for using them. How each app is reached
 * and with which tools comes from hub_list_connections and the apps playbook.
 */
export function appsPrompt(connections: Connections, settings: Settings): string {
  const { connected, broken } = connections;
  const names = connected.slice(0, MAX_PROMPT_APPS).map((app) => `${app.name}${app.publicOnly ? " (public data only)" : ""}`);
  if (connected.length > MAX_PROMPT_APPS) names.push(`${connected.length - MAX_PROMPT_APPS} more (hub_list_connections)`);
  const reconnect = broken.length ? ` Not working right now, to reconnect in ${SETTINGS_LINK}: ${broken.slice(0, 8).map((row) => row.name).join(", ")}.` : "";
  // Named only, never with their tools: the person switched them off for this conversation or run.
  const off = connections.switchedOff.length ? ` Switched off here by the person: ${connections.switchedOff.slice(0, 12).join(", ")}; if one is needed, ask them to turn it on under Tools.` : "";
  if (!connected.length && connections.switchedOff.length) return `No connected app is on here.${reconnect}${off}`;
  if (!connected.length) return `No apps are connected in this space; they can be connected in ${SETTINGS_LINK}.${reconnect}`;
  const writes = settings.assistant.connectedAppWrites
    ? "A change in one (an event, an invite, a document, a comment) waits for Apply: say what will happen and who gets an email, and share the link it returns."
    : "Changes in them are switched off in their settings, so you can only read them.";
  return [
    `Connected apps: ${names.join(", ")}.${reconnect}${off}`,
    "Search or read them only when asked to (or given a link to an item there), remote MCP tools included; otherwise use what is saved in Ensemble, and ask when the source is unclear.",
    writes,
    `Any other app is not connected; it can be connected in ${SETTINGS_LINK}.`,
  ].join(" ");
}

// Remote MCP servers the person connected (src/connectors/mcp) add their tools to every turn and to Apply.
registerAppToolSource((ctx) => mcpToolsForUser(ctx.prisma, ctx.userId, { cap: !ctx.appCatalog, off: offSet(ctx) }));
registerToolResolver((ctx, name) => (isMcpToolName(name) ? resolveMcpTool(ctx.prisma, ctx.userId, name, offSet(ctx)) : Promise.resolve(undefined)));
// Local MCP servers on the person's own paired computers (local-mcp-tools.ts), for their chats and the runs on that computer.
registerAppToolSource((ctx) => localToolsFor(ctx));
registerToolResolver((ctx, name) => (isLocalToolName(name) ? resolveLocalTool(ctx, name) : Promise.resolve(undefined)));
// Apps Ensemble can search itself (src/connectors/items): search, read, and posting an update on a linked issue.
registerAppToolSource((ctx) => appItemToolsForUser(ctx));
registerToolResolver((ctx, name) => (name.startsWith(APP_ITEM_TOOL_PREFIX) ? resolveAppItemTool(ctx, name) : Promise.resolve(undefined)));

