import Fastify, { type FastifyReply, type FastifyRequest, type FastifyServerOptions, type RouteOptions } from "fastify";
import { captureLogLine } from "./lib/ai-activity.js";
import { dropForgedInjection } from "./lib/injected.js";
import compress from "@fastify/compress";
import cors from "@fastify/cors";
import { ZodError } from "zod";
import { Prisma } from "@prisma/client";
import { BadPathError, MODULE_DENIED, moduleDenied, normalizePath } from "@ensemble/shared-types";
import { env } from "./config.js";
import "./types.js";
import { enforceRouteModule } from "./lib/module-gate.js";
import { identify } from "./lib/auth.js";
import { keysFor, runInScope } from "./sharing/context.js";
import { scopeHook, scopeOf, sharingGate } from "./sharing/gate.js";
import { recordedUndo } from "./lib/undo.js";
import { sseHub } from "./lib/sse.js";
import { sharingRoutes } from "./sharing/routes.js";
import { enforceHostedRequest, requireVerifiedUser } from "./lib/hosted-access.js";
import { isPublicAuthPath } from "./lib/auth-public.js";
import { corsPluginOptions, type CorsPolicy } from "./lib/cors-origin.js";
import { hubCorsPolicy } from "./lib/hub-cors.js";
import { consumeRateLimit, linkRateLimit, rateLimiter, rateLimitConfig } from "./lib/rate-limit.js";
import { redactRequestUrl, redactText } from "./lib/redact.js";
import { prisma } from "./lib/prisma.js";
import { redis } from "./lib/redis.js";
import { authRoutes } from "./routes/auth.js";
import { authOAuthRoutes } from "./routes/auth-oauth.js";
import { EMAIL_INBOUND_PATH, inboundEmailRoutes } from "./routes/email-inbound.js";
import { ensureLocalPlaceholder } from "./lib/local-placeholder.js";
import { connectorRoutes } from "./routes/connectors.js";
import { decisionRoutes } from "./routes/decisions.js";
import { taskRoutes } from "./routes/tasks.js";
import { pageRoutes } from "./routes/pages.js";
import { collabRoutes } from "./routes/collab.js";
import { miscRoutes } from "./routes/misc.js";
import { assistantRoutes } from "./routes/assistant.js";
import { internalRoutes } from "./routes/internal.js";
import { isDocsPath, docsCors, docsHelperRoutes } from "./docs-helper/routes.js";
import { includedRoutes } from "./routes/included.js";
import { IncludedLimitError } from "./included/errors.js";
import { settingsRoutes } from "./routes/settings.js";
import { contextRoutes } from "./routes/context.js";
import { boardRoutes } from "./routes/board.js";
import { calendarRoutes } from "./routes/calendar.js";
import { pageBoardRoutes } from "./routes/page-boards.js";
import { labelRoutes } from "./routes/labels.js";
import { skillRoutes } from "./routes/skills.js";
import { roleRoutes } from "./routes/roles.js";
import { runRoutes } from "./routes/runs.js";
import { systemRoutes } from "./routes/system.js";
import { codeRoutes } from "./routes/code.js";
import { agentRoutes } from "./routes/agents.js";
import { codeThreadRoutes } from "./routes/code-threads.js";
import { codeProjectRoutes } from "./routes/code-projects.js";
import { engineRoutes } from "./routes/engine.js";
import { handoffRoutes } from "./routes/handoffs.js";
import { runSecretRoutes } from "./routes/run-secrets.js";
import { browserLoginRoutes } from "./routes/browser-logins.js";
import { searchServiceRoutes } from "./routes/search-services.js";
import { terminalRoutes } from "./routes/terminal.js";
import { viewRoutes } from "./routes/views.js";
import { commentRoutes } from "./routes/comments.js";
import { completedRoutes } from "./routes/completed.js";
import { ensembleRoutes } from "./routes/ensemble.js";
import { bridgeRoutes } from "./bridge/routes.js";
import { bridgeWriteRoutes } from "./bridge/write-routes.js";
import { bridgeSkillRoutes, deviceSkillRoutes } from "./skills/routes.js";
import { bridgeActionRoutes } from "./bridge/action-routes.js";
import { connectRoutes } from "./routes/connect.js";
import { coworkRoutes } from "./routes/cowork.js";
import { themeRoutes } from "./routes/themes.js";
import { diagramRoutes } from "./routes/diagrams.js";
import { drawingRoutes } from "./routes/drawings.js";
import { drawingStyleRoutes } from "./routes/drawing-style.js";
import { whiteboardRoutes } from "./routes/whiteboards.js";
import { plotRoutes } from "./routes/plots.js";
import { layoutsRoutes } from "./routes/layouts.js";
import { spacesRoutes } from "./spaces/routes.js";
import { marketplaceRoutes } from "./routes/marketplace.js";
import { widgetRoutes } from "./routes/widgets.js";
import { deskRoutes } from "./routes/desk.js";
import { cliAuthRoutes } from "./routes/cli-auth.js";
import { transferRoutes } from "./transfer/routes.js";
import { desktopAccountRoutes } from "./desktop/account.js";
import { mcpRoutes } from "./routes/mcp.js";
import { mcpOAuthRoutes } from "./routes/mcp-oauth.js";
import { isMcpPublicPath } from "./mcp-oauth/paths.js";
import { mcpBearerChallenge } from "./mcp-oauth/protocol.js";
import { mcpConnectionRoutes } from "./routes/mcp-connections.js";
import { importRoutes } from "./routes/imports.js";
import { appItemRoutes } from "./routes/app-items.js";
import { fileRoutes } from "./routes/files.js";
import { fileImportRoutes } from "./routes/file-imports.js";
import { peopleIdentityRoutes } from "./routes/people-identity.js";
import { activePlaceRoutes } from "./routes/active-places.js";
import { checkPlace, checkPlaceAccount } from "./lib/active-places.js";
import { SaveConflictError } from "./lib/save-conflict.js";
import { projectLinkRoutes } from "./routes/project-links.js";
import { meetingNoteRoutes } from "./routes/meeting-notes.js";
import { routineRoutes } from "./routes/routines.js";
import { telemetryRoutes } from "./analytics/telemetry.js";
import { instrument } from "./analytics/prometheus.js";
import { bridgeMethodRejected, deviceTokenRejected, hooksTokenRejected, readOnlyTokenRejected, transferTokenRejected } from "./bridge/auth.js";
import { deviceCodeRoutes } from "./devices/code-routes.js";
import { deviceRoutes } from "./devices/routes.js";
import { subscriptionRoutes } from "./subscriptions/routes.js";
import { remoteRoutes } from "./remote/routes.js";
import { awakeRoutes, countTurnAsWork } from "./awake/index.js";
import { localToolRoutes } from "./local-tools/routes.js";
import { nodeRoutes } from "./node/routes.js";
import { desktopHostAllowed } from "./lib/desktop-guard.js";

const PUBLIC_PATHS = new Set(["/api/version", "/health", "/health/ready", "/api/events", "/api/devices/register", EMAIL_INBOUND_PATH]);
const ADDITIONAL_MODEL_STREAM_ROUTES = new Set(["/api/pages/:kind/:id/ensemble", "/api/ensemble/invoke"]);

export function bypassesGlobalAuth(path: string): boolean {
  // /api/engine/ask and /api/engine/tool authenticate with their run's own secret (workspace/engines/registry.ts),
  // /api/engine/assistant/* with the assistant turn's (subscriptions/bridge.ts).
  return (
    isDocsPath(path) ||
    PUBLIC_PATHS.has(path) ||
    /^\/api\/desktop\/update\/(darwin|windows|linux)\/(aarch64|x86_64)\/\d+\.\d+\.\d+$/.test(path) ||
    isPublicAuthPath(path) ||
    isMcpPublicPath(path) ||
    /^\/api\/connectors\/[a-z_]+\/callback$/.test(path) ||
    path === "/api/engine/ask" ||
    path === "/api/engine/tool" ||
    path === "/api/engine/tools" ||
    path === "/api/engine/assistant/tools" ||
    path === "/api/engine/assistant/tool" ||
    path === "/api/engine/assistant/ask" ||
    // git's credential helper in a run: the run's own token (credentials/git-credential.ts).
    path === "/api/engine/git-credential" ||
    // The page a connected app's browser sign-in lands on, on a computer's own runtime (desktop/account.ts).
    path === "/api/desktop/connected" ||
    // A routine's webhook authenticates with the routine's own token (node/routine-routes.ts).
    /^\/api\/node\/hooks\/routines\/[0-9a-f-]{36}$/.test(path)
  );
}

export type BuildAppOptions = {
  logger?: FastifyServerOptions["logger"];
  onRoute?: (route: RouteOptions) => void;
  onResponse?: (request: FastifyRequest, reply: FastifyReply) => void;
  corsPolicy?: CorsPolicy;
  authOAuth?: Parameters<typeof authOAuthRoutes>[1];
  docsHelper?: Parameters<typeof docsHelperRoutes>[1];
  mcpOAuth?: Parameters<typeof mcpOAuthRoutes>[1];
};

/** Registers the production HTTP stack without starting any process-lifetime services. */
export async function buildApp(options: BuildAppOptions = {}) {
  if (env.ENSEMBLE_DEV_AUTH_BYPASS) await ensureLocalPlaceholder(prisma, env.ENSEMBLE_DEV_USER_ID);
  const app = Fastify({
    logger: options.logger ?? {
      level: env.ENSEMBLE_LOG_LEVEL,
      redact: {
        paths: ["req.headers.authorization", "req.headers.cookie", "req.headers['x-ensemble-internal']", "req.headers.x-ensemble-internal"],
        censor: "[redacted]",
      },
      // Warnings and errors also go in the AI activity log of the account they were logged for (lib/ai-activity.ts).
      hooks: {
        logMethod(args, method, level) {
          if (level >= 40) captureLogLine(level, args, this.bindings());
          return method.apply(this, args);
        },
      },
      serializers: {
        req(request) {
          return {
            method: request.method,
            url: redactRequestUrl(request.url),
            hostname: request.hostname,
            remoteAddress: request.ip,
          };
        },
      },
    },
    bodyLimit: 4 * 1024 * 1024,
    forceCloseConnections: true,
  });
  app.decorate("prisma", prisma);
  app.decorate("redis", redis);
  if (options.onRoute) app.addHook("onRoute", options.onRoute);
  const onResponse = options.onResponse;
  if (onResponse) app.addHook("onResponse", async (request, reply) => onResponse(request, reply));

  const policy = options.corsPolicy ?? hubCorsPolicy();
  const desktop = policy.desktop;
  await app.register(compress, { global: true, threshold: 1024 });
  await app.register(cors, () => async (request: FastifyRequest) => isDocsPath(request.url.split("?")[0] ?? "") ? docsCors : corsPluginOptions(policy));

  app.addHook("onRequest", async (request, reply) => {
    // Only this process's own calls on someone's behalf may say so (lib/injected.ts).
    dropForgedInjection(request.headers);
    if (desktop && !desktopHostAllowed(request.headers.host)) {
      return reply.code(403).send({ error: "This local API only answers on loopback." });
    }
    if (request.method === "OPTIONS") return;
    let path: string;
    try {
      path = normalizePath(request.url);
    } catch (error) {
      if (error instanceof BadPathError) return reply.code(400).send({ error: "Malformed path." });
      throw error;
    }
    // Docs routes handle optional browser sessions themselves, without workspace identity or key access.
    if (isDocsPath(path)) return;
    if (path === EMAIL_INBOUND_PATH) return; // Resend signature only, never workspace identity.
    // MCP discovery and publishing proofs never inherit a browser or key's space; OAuth endpoints authenticate clients themselves.
    if (isMcpPublicPath(path)) {
      const limited = consumeRateLimit(rateLimiter, request, path, rateLimitConfig());
      if (limited) {
        reply.header("Retry-After", String(limited.retryAfterSeconds));
        return reply.code(429).send({ error: limited.error });
      }
      return;
    }
    if (bridgeMethodRejected(request.method, path)) {
      return reply.code(405).send({ error: "The Context Bridge is read-only." });
    }
    // A key naming a space it cannot act in is refused (lib/auth.ts), after the rate limit like any caller.
    const { who, refused } = await identify(request).then(
      (identity) => ({ who: identity, refused: null as { statusCode: number; message: string } | null }),
      (error: unknown) => {
        const statusCode = (error as { statusCode?: unknown }).statusCode;
        if (typeof statusCode !== "number" || statusCode >= 500) throw error;
        return { who: null, refused: { statusCode, message: error instanceof Error ? error.message : String(error) } };
      },
    );
    if (who) {
      request.userId = who.userId;
      request.tokenId = who.tokenId;
      // Some limits are per person (drawing writes), not per space.
      request.accountId = who.accountId ?? who.userId;
    }
    const limited = consumeRateLimit(rateLimiter, request, path, rateLimitConfig()) ?? (who?.via === "link" ? linkRateLimit(rateLimiter, request) : null);
    if (limited) {
      reply.header("Retry-After", String(limited.retryAfterSeconds));
      return reply.code(429).send({ error: limited.error });
    }
    if (refused) return reply.code(refused.statusCode).send({ error: refused.message });
    if (who) {
      request.userId = who.userId;
      request.accountId = who.accountId ?? who.userId;
      request.access = who.access;
      request.authVia = who.via;
      request.tokenScope = who.tokenScope;
      request.tokenId = who.tokenId;
      request.tokenCanWrite = who.tokenCanWrite;
      request.tokenCanUseApps = who.tokenCanUseApps;
      request.tokenToolsOff = who.tokenToolsOff;
      request.tokenSpaceId = who.tokenSpaceId;
      request.tokenAccountId = who.tokenAccountId;
      request.tokenOAuthGrantId = who.tokenOAuthGrantId;
      request.tokenOAuthScopes = who.tokenOAuthScopes;
      request.modules = who.modules;
      const accountChanged = checkPlaceAccount(request);
      if (accountChanged) return reply.code(409).send(accountChanged);
      if (!path.startsWith("/api/auth/")) {
        const blocked = await checkPlace(app.prisma, request);
        if (blocked) return reply.code(409).send(blocked);
      }
      const denied =
        readOnlyTokenRejected(who.tokenScope, request.method, path, who.tokenCanWrite) ?? deviceTokenRejected(who.tokenScope, request.method, path) ?? hooksTokenRejected(who.tokenScope, request.method, path) ?? transferTokenRejected(who.tokenScope, request.method, path);
      if (denied) return reply.code(403).send({ error: denied });
      if (moduleDenied(path, who.modules)) return reply.code(404).send({ error: MODULE_DENIED });
      await enforceHostedRequest(request, path);
      return;
    }
    if (bypassesGlobalAuth(path)) return;
    if (path === "/mcp") {
      reply.header("WWW-Authenticate", mcpBearerChallenge());
      return reply.code(401).send({ error: "Bearer token required." });
    }
    return reply.code(401).send({ error: "Sign in to Ensemble first." });
  });
  // Must follow identity: every later hook and the handler run inside this request's scope.
  app.addHook("onRequest", scopeHook);
  // A chat turn streaming from this computer counts as Ensemble's work for keep awake (docs/DESKTOP §12).
  if (desktop) app.addHook("onRequest", countTurnAsWork);
  instrument(app);
  // After the response, when its transaction has committed: the person's tabs read their Undo
  // label again, so it names this action rather than an older one.
  app.addHook("onResponse", async (request) => {
    const scope = scopeOf(request);
    if (scope && recordedUndo(scope)) runInScope(scope, () => sseHub.publish(scope.spaceId, { event: "undo.recorded", data: {} }));
  });

  app.addHook("preHandler", sharingGate);
  app.addHook("preHandler", enforceRouteModule);
  app.addHook("preHandler", async (request) => {
    if (request.method === "POST" && ADDITIONAL_MODEL_STREAM_ROUTES.has(request.routeOptions.url ?? "")) {
      // The person whose model keys pay for it: you, even in a space shared with you.
      await requireVerifiedUser(keysFor(request.userId));
    }
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof SaveConflictError) return reply.code(409).send(error.toJSON());
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; "),
      });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2025") return reply.code(404).send({ error: "That item is no longer available." });
      if (error.code === "P2002") return reply.code(409).send({ error: "That item already exists." });
      if (error.code === "P2003") return reply.code(400).send({ error: "A referenced account or item is no longer available." });
    }
    if (error instanceof IncludedLimitError) return reply.code(error.statusCode).send(error.toJSON());
    const statusCode = (error as { statusCode?: number }).statusCode ?? 500;
    const message = redactText(error instanceof Error ? error.message : String(error));
    if (statusCode >= 500) {
      const safe = error instanceof Error ? error : new Error(message);
      safe.message = message;
      if (safe.stack) safe.stack = redactText(safe.stack);
      request.log.error({ err: safe }, "request failed");
    }
    const expose = statusCode < 500 || (error as { expose?: boolean }).expose === true;
    const code = (error as { code?: string }).code;
    return reply.code(statusCode).send({ error: expose ? message : "Something went wrong on the Hub.", ...(code ? { code } : {}) });
  });

  for (const routes of [
    authRoutes,
    activePlaceRoutes,
    authOAuthRoutes,
    connectorRoutes,
    decisionRoutes,
    miscRoutes,
    taskRoutes,
    pageRoutes,
    collabRoutes,
    boardRoutes,
    calendarRoutes,
    pageBoardRoutes,
    labelRoutes,
    assistantRoutes,
    internalRoutes,
    includedRoutes,
    docsHelperRoutes,
    settingsRoutes,
    contextRoutes,
    skillRoutes,
    roleRoutes,
    runRoutes,
    systemRoutes,
    codeRoutes,
    agentRoutes,
    codeThreadRoutes,
    codeProjectRoutes,
    engineRoutes,
    handoffRoutes,
    runSecretRoutes,
    browserLoginRoutes,
    searchServiceRoutes,
    deviceRoutes,
    deviceSkillRoutes,
    deviceCodeRoutes,
    subscriptionRoutes,
    terminalRoutes,
    viewRoutes,
    commentRoutes,
    completedRoutes,
    ensembleRoutes,
    bridgeRoutes,
    bridgeSkillRoutes,
    bridgeWriteRoutes,
    bridgeActionRoutes,
    connectRoutes,
    coworkRoutes,
    themeRoutes,
    diagramRoutes,
    drawingRoutes,
    drawingStyleRoutes,
    whiteboardRoutes,
    plotRoutes,
    layoutsRoutes,
    spacesRoutes,
    sharingRoutes,
    marketplaceRoutes,
    widgetRoutes,
    deskRoutes,
    cliAuthRoutes,
    transferRoutes,
    mcpRoutes,
    mcpOAuthRoutes,
    mcpConnectionRoutes,
    importRoutes,
    appItemRoutes,
    fileRoutes,
    fileImportRoutes,
    peopleIdentityRoutes,
    projectLinkRoutes,
    meetingNoteRoutes,
    routineRoutes,
    telemetryRoutes,
  ]) {
    if (routes === authOAuthRoutes) await app.register(authOAuthRoutes, options.authOAuth ?? {});
    else if (routes === mcpOAuthRoutes) {
      if (!desktop) await app.register(mcpOAuthRoutes, options.mcpOAuth ?? {});
    }
    else if (routes === docsHelperRoutes) {
      if (!desktop) await app.register(docsHelperRoutes, options.docsHelper ?? {});
    }
    else await app.register(routes);
  }

  if (!desktop) {
    await app.register(inboundEmailRoutes);
    // Ensemble Node's rooms are shared between accounts.
    await app.register(nodeRoutes);
  }

  if (desktop) {
    await app.register(remoteRoutes);
    // Local MCP servers registered on this computer (docs/25 §12).
    await app.register(localToolRoutes);
    await app.register(desktopAccountRoutes);
    await app.register(awakeRoutes);
    app.get("/api/desktop/status", async () => {
      const runningJobs = await prisma.workspaceJob
        .count({ where: { status: { in: ["queued", "running", "stopping", "waiting_approval"] } } })
        .catch(() => 0);
      const migrations = await prisma.$queryRaw<Array<{ migration_name: string }>>`
        SELECT migration_name FROM "_prisma_migrations"
        WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
        ORDER BY migration_name
      `.catch(() => []);
      return {
        ok: true,
        runningJobs,
        migrations: migrations.map((row) => row.migration_name),
        version: process.env.ENSEMBLE_APP_VERSION ?? "0.1.0",
      };
    });
  }
  return app;
}
