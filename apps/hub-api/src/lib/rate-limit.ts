import type { FastifyRequest } from "fastify";

export type RateBucket = "login" | "signup" | "email" | "model" | "token" | "device" | "deviceFiles" | "deviceTerminal" | "deviceAssistant" | "browse" | "code" | "cliStart" | "cliToken" | "cliApprove" | "mcp" | "skills" | "drawings" | "drawingStyle" | "styleLearn" | "whiteboardLive" | "whiteboardWatch";

export type RateLimitConfig = Record<RateBucket, { limit: number; windowMs: number; error: string }>;

type Slot = { count: number; resetAt: number };

export class MemoryRateLimiter {
  private readonly slots = new Map<string, Slot>();

  constructor(private readonly now: () => number = Date.now) {}

  /** @returns retry-after milliseconds when the caller is over the limit. */
  take(key: string, limit: number, windowMs: number): number | null {
    if (limit <= 0 || windowMs <= 0) return null;
    const now = this.now();
    const slot = this.slots.get(key);
    if (!slot || slot.resetAt <= now) {
      this.slots.set(key, { count: 1, resetAt: now + windowMs });
      this.prune(now);
      return null;
    }
    if (slot.count >= limit) return Math.max(1, slot.resetAt - now);
    slot.count += 1;
    return null;
  }

  private prune(now: number): void {
    if (this.slots.size < 2000) return;
    for (const [key, slot] of this.slots) {
      if (slot.resetAt <= now) this.slots.delete(key);
    }
  }
}

function intEnv(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return fallback;
  return Math.floor(value);
}

export function rateLimitConfig(env: NodeJS.ProcessEnv = process.env): RateLimitConfig {
  return {
    login: {
      limit: intEnv(env, "ENSEMBLE_RATE_LOGIN_LIMIT", 30),
      windowMs: intEnv(env, "ENSEMBLE_RATE_LOGIN_WINDOW_SEC", 900) * 1000,
      error: "Too many sign-in attempts. Wait a moment and try again.",
    },
    signup: {
      limit: intEnv(env, "ENSEMBLE_RATE_SIGNUP_LIMIT", 60),
      windowMs: intEnv(env, "ENSEMBLE_RATE_SIGNUP_WINDOW_SEC", 3600) * 1000,
      error: "Too many accounts were created from here. Wait a moment and try again.",
    },
    email: {
      limit: intEnv(env, "ENSEMBLE_RATE_EMAIL_LIMIT", 5),
      windowMs: intEnv(env, "ENSEMBLE_RATE_EMAIL_WINDOW_SEC", 3600) * 1000,
      error: "Too many account emails were requested. Wait before trying again.",
    },
    model: {
      limit: intEnv(env, "ENSEMBLE_RATE_MODEL_LIMIT", 120),
      windowMs: intEnv(env, "ENSEMBLE_RATE_MODEL_WINDOW_SEC", 60) * 1000,
      error: "Too many model requests. Wait a moment and try again.",
    },
    token: {
      limit: intEnv(env, "ENSEMBLE_RATE_TOKEN_LIMIT", 20),
      windowMs: intEnv(env, "ENSEMBLE_RATE_TOKEN_WINDOW_SEC", 900) * 1000,
      error: "Too many keys were created. Wait a moment and try again.",
    },
    device: {
      limit: intEnv(env, "ENSEMBLE_RATE_DEVICE_LIMIT", 120),
      windowMs: intEnv(env, "ENSEMBLE_RATE_DEVICE_WINDOW_SEC", 60) * 1000,
      error: "Too many updates from this computer. Wait a moment and try again.",
    },
    deviceFiles: {
      limit: intEnv(env, "ENSEMBLE_RATE_DEVICE_FILES_LIMIT", 300),
      windowMs: intEnv(env, "ENSEMBLE_RATE_DEVICE_FILES_WINDOW_SEC", 60) * 1000,
      error: "Too many file answers from this computer. Wait a moment and try again.",
    },
    deviceTerminal: {
      limit: intEnv(env, "ENSEMBLE_RATE_DEVICE_TERMINAL_LIMIT", 600),
      windowMs: intEnv(env, "ENSEMBLE_RATE_DEVICE_TERMINAL_WINDOW_SEC", 60) * 1000,
      error: "Too much terminal output from this computer. Wait a moment and try again.",
    },
    deviceAssistant: {
      limit: intEnv(env, "ENSEMBLE_RATE_DEVICE_ASSISTANT_LIMIT", 600),
      windowMs: intEnv(env, "ENSEMBLE_RATE_DEVICE_ASSISTANT_WINDOW_SEC", 60) * 1000,
      error: "Too many assistant updates from this computer. Wait a moment and try again.",
    },
    code: {
      limit: intEnv(env, "ENSEMBLE_RATE_CODE_LIMIT", 600),
      windowMs: intEnv(env, "ENSEMBLE_RATE_CODE_WINDOW_SEC", 60) * 1000,
      error: "Too many Code requests to your computer. Wait a moment and try again.",
    },
    browse: {
      limit: intEnv(env, "ENSEMBLE_RATE_BROWSE_LIMIT", 120),
      windowMs: intEnv(env, "ENSEMBLE_RATE_BROWSE_WINDOW_SEC", 60) * 1000,
      error: "Too many file requests. Wait a moment and try again.",
    },
    cliStart: {
      limit: intEnv(env, "ENSEMBLE_RATE_CLI_START_LIMIT", 10),
      windowMs: intEnv(env, "ENSEMBLE_RATE_CLI_START_WINDOW_SEC", 600) * 1000,
      error: "Too many CLI login requests. Wait a moment and try again.",
    },
    cliToken: {
      limit: intEnv(env, "ENSEMBLE_RATE_CLI_TOKEN_LIMIT", 120),
      windowMs: intEnv(env, "ENSEMBLE_RATE_CLI_TOKEN_WINDOW_SEC", 60) * 1000,
      error: "Too many CLI login polls. Wait a moment and try again.",
    },
    cliApprove: {
      limit: intEnv(env, "ENSEMBLE_RATE_CLI_APPROVE_LIMIT", 30),
      windowMs: intEnv(env, "ENSEMBLE_RATE_CLI_APPROVE_WINDOW_SEC", 600) * 1000,
      error: "Too many CLI login codes were checked. Wait a few minutes and try again.",
    },
    mcp: {
      limit: intEnv(env, "ENSEMBLE_RATE_MCP_LIMIT", 240),
      windowMs: intEnv(env, "ENSEMBLE_RATE_MCP_WINDOW_SEC", 60) * 1000,
      error: "Too many MCP requests. Wait a moment and try again.",
    },
    drawings: {
      limit: intEnv(env, "ENSEMBLE_RATE_DRAWINGS_LIMIT", 600),
      windowMs: intEnv(env, "ENSEMBLE_RATE_DRAWINGS_WINDOW_SEC", 60) * 1000,
      error: "Too many saves of this drawing. Wait a moment and try again.",
    },
    drawingStyle: {
      limit: intEnv(env, "ENSEMBLE_RATE_DRAWING_STYLE_LIMIT", 30),
      windowMs: intEnv(env, "ENSEMBLE_RATE_DRAWING_STYLE_WINDOW_SEC", 60) * 1000,
      error: "Too many saves of your handwriting. Wait a moment and try again.",
    },
    styleLearn: {
      limit: intEnv(env, "ENSEMBLE_RATE_STYLE_LEARN_LIMIT", 6),
      windowMs: intEnv(env, "ENSEMBLE_RATE_STYLE_LEARN_WINDOW_SEC", 3600) * 1000,
      error: "Ensemble has learned from your notes several times this hour. Try again later.",
    },
    whiteboardLive: {
      limit: intEnv(env, "ENSEMBLE_RATE_WHITEBOARD_LIVE_LIMIT", 1200),
      windowMs: intEnv(env, "ENSEMBLE_RATE_WHITEBOARD_LIVE_WINDOW_SEC", 60) * 1000,
      error: "Too many live updates on this whiteboard. Wait a moment.",
    },
    whiteboardWatch: {
      limit: intEnv(env, "ENSEMBLE_RATE_WHITEBOARD_WATCH_LIMIT", 60),
      windowMs: intEnv(env, "ENSEMBLE_RATE_WHITEBOARD_WATCH_WINDOW_SEC", 60) * 1000,
      error: "This whiteboard was opened too many times. Wait a moment.",
    },
    skills: {
      limit: intEnv(env, "ENSEMBLE_RATE_SKILLS_LIMIT", 120),
      windowMs: intEnv(env, "ENSEMBLE_RATE_SKILLS_WINDOW_SEC", 60) * 1000,
      error: "Too many skills added or updated. Wait a moment and try again.",
    },
  };
}

/**
 * Credential minting. Scoped API keys (`POST /api/tokens`) and MCP bridge keys
 * (`POST /api/connect/token`) exist today. App sign-in tokens use the same
 * bucket when that route is added: `POST /api/auth/app-token` or
 * `POST /api/apps/:id/token`.
 */
export function isTokenMint(path: string): boolean {
  if (path === "/api/tokens" || path === "/api/connect/token" || path === "/api/auth/app-token" || path === "/api/devices/register") return true;
  return /^\/api\/apps\/[^/]+\/token$/.test(path);
}

/** Heartbeat and progress. About 120 a minute per device, in this process. */
export function isDeviceWrite(path: string): boolean {
  if (path === "/api/devices/self/heartbeat") return true;
  return /^\/api\/devices\/self\/jobs\/[^/]+\/progress$/.test(path);
}

/** A run's changed files, answers to file requests and claims of relayed requests: their own bucket, so browsing never crowds out a run's heartbeat. */
export function isDeviceFiles(path: string): boolean {
  return /^\/api\/devices\/self\/(file|code)-requests\/[^/]+$/.test(path) || /^\/api\/devices\/self\/code-requests\/[^/]+\/claim$/.test(path) || /^\/api\/devices\/self\/jobs\/[^/]+\/files$/.test(path);
}

/** Output of a terminal command the web started on this computer: its own bucket, apart from file answers and heartbeats. */
export function isDeviceTerminal(path: string): boolean {
  return /^\/api\/devices\/self\/terminal-runs\/[^/]+\/output$/.test(path);
}

/** An assistant turn run on the person's own subscription: its tool calls, reply text and end (subscriptions/routes.ts). */
export function isDeviceAssistant(path: string): boolean {
  return /^\/api\/devices\/self\/assistant-turns\/[^/]+\/(tool|stream|done)$/.test(path);
}

/** The web's Code tab and terminal on a paired computer. */
export function isCodeRelay(path: string): boolean {
  if (/^\/api\/devices\/self\//.test(path)) return false;
  return /^\/api\/devices\/[^/]+\/(code|terminal)(\/output)?$/.test(path);
}

const DRAWING_WRITE = /^\/api\/drawings\/[^/]+\/[^/]+\/pages\/([^/]+)\/elements$/;

/** A drawing page's element writes: one every quarter second or so while a person draws. */
export function isDrawingWrite(path: string): boolean {
  return DRAWING_WRITE.test(path);
}

const WHITEBOARD_LIVE = /^\/api\/whiteboards\/([^/]+)\/(pointer|live)$/;

/** A whiteboard's pointer and live-stroke frames: about ten a second each while a person draws. */
export function isWhiteboardLive(path: string): boolean {
  return WHITEBOARD_LIVE.test(path);
}

const WHITEBOARD_WATCH = /^\/api\/whiteboards\/([^/]+)\/watch$/;

/** A screen opening or renewing a whiteboard: every 15 seconds per open tab, and when one comes back. */
export function isWhiteboardWatch(path: string): boolean {
  return WHITEBOARD_WATCH.test(path);
}

/** Library skills added, updated or replaced: each request reads every SKILL.md it carries. */
export function isSkillLibraryWrite(path: string): boolean {
  return path === "/api/skills/library" || /^\/api\/skills\/[^/]+\/(update|replace)$/.test(path);
}

/** A job's files and folders, which may ask a paired computer to read them. */
export function isBrowse(method: string, path: string): boolean {
  return method === "GET" && /^\/api\/agent\/jobs\/[^/]+\/(tree|file)$/.test(path);
}

export function classifyRateLimit(method: string, path: string): RateBucket | null {
  if (method === "POST" && (path === "/api/auth/login" || path === "/api/auth/reset" || path === "/api/auth/verify-email")) return "login";
  if (method === "GET" && /^\/api\/auth\/oauth\/[^/]+\/start$/.test(path)) return "login";
  if (method === "GET" && /^\/api\/auth\/oauth\/[^/]+\/callback$/.test(path)) return "signup";
  if (method === "POST" && path === "/api/auth/signup") return "signup";
  if (method === "POST" && (path === "/api/auth/forgot" || path === "/api/auth/resend-verification")) return "email";
  if (method === "POST" && path === "/api/cli/auth/start") return "cliStart";
  if (method === "POST" && path === "/api/cli/auth/token") return "cliToken";
  if (method === "GET" && path === "/oauth/authorize") return "login";
  if (method === "POST" && path === "/oauth/register") return "token";
  if (method === "POST" && (path === "/oauth/token" || path === "/oauth/revoke")) return "mcp";
  if ((method === "GET" || method === "POST") && path === "/api/mcp-oauth/consent") return "cliApprove";
  if ((method === "GET" && path === "/api/cli/auth/request") || (method === "POST" && path === "/api/cli/auth/approve")) return "cliApprove";
  if (method === "POST" && path === "/mcp") return "mcp";
  // Editors calling the bridge directly (the CLI's MCP server): the same allowance as hosted MCP.
  if (method === "POST" && (path.startsWith("/api/bridge/act/") || path.startsWith("/api/bridge/write/"))) return "mcp";
  if (method === "POST" && isSkillLibraryWrite(path)) return "skills";
  if (method === "POST" && isDrawingWrite(path)) return "drawings";
  // A person's handwriting: each save is up to about 400 KB.
  if ((method === "PUT" || method === "DELETE") && path === "/api/drawings/style") return "drawingStyle";
  if (method === "POST" && path === "/api/drawings/style/learn") return "styleLearn";
  if (method === "POST" && isWhiteboardLive(path)) return "whiteboardLive";
  if (method === "POST" && isWhiteboardWatch(path)) return "whiteboardWatch";
  if (method === "POST" && (path === "/api/assistant/turn" || path === "/api/models/test")) return "model";
  if (method === "GET" && path === "/api/models") return "model";
  if (method === "PUT" && /^\/api\/model-keys\/[^/]+$/.test(path)) return "model";
  if (method === "POST" && path === "/api/devices/self/included/turn") return "model";
  if (method === "POST" && isTokenMint(path)) return "token";
  if (method === "POST" && isDeviceWrite(path)) return "device";
  if (method === "POST" && isDeviceFiles(path)) return "deviceFiles";
  if (method === "POST" && isDeviceTerminal(path)) return "deviceTerminal";
  if (method === "POST" && isDeviceAssistant(path)) return "deviceAssistant";
  if (isBrowse(method, path)) return "browse";
  if (isCodeRelay(path)) return "code";
  return null;
}

export function clientAddress(request: FastifyRequest): string {
  const forwarded = request.headers["x-forwarded-for"];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const ip = raw?.split(",")[0]?.trim();
  return ip || request.ip || "unknown";
}

export function rateLimitKey(bucket: RateBucket, request: FastifyRequest, path = ""): string {
  if ((bucket === "device" || bucket === "deviceFiles" || bucket === "deviceTerminal") && request.tokenId) return `${bucket}:${request.tokenId}`;
  if ((bucket === "mcp" || bucket === "cliApprove" || bucket === "skills") && request.userId) return `${bucket}:user:${request.userId}`;
  if ((bucket === "drawingStyle" || bucket === "styleLearn") && request.userId) return `${bucket}:account:${request.accountId ?? request.userId}`;
  // Per person and board: pointer and live frames together; watches on their own.
  if (bucket === "whiteboardLive" && request.userId) return `${bucket}:account:${request.accountId ?? request.userId}:board:${WHITEBOARD_LIVE.exec(path)?.[1] ?? path}`;
  if (bucket === "whiteboardWatch" && request.userId) return `${bucket}:account:${request.accountId ?? request.userId}:board:${WHITEBOARD_WATCH.exec(path)?.[1] ?? path}`;
  // Per person and page: each person drawing on one page gets the full allowance, and a page reached through
  // its task or its own id is one bucket.
  if (bucket === "drawings" && request.userId) return `${bucket}:account:${request.accountId ?? request.userId}:page:${DRAWING_WRITE.exec(path)?.[1] ?? path}`;
  if ((bucket === "model" || bucket === "token" || bucket === "device" || bucket === "browse" || bucket === "code") && request.userId) return `${bucket}:user:${request.userId}`;
  return `${bucket}:ip:${clientAddress(request)}`;
}

export type RateLimitHit = { error: string; retryAfterSeconds: number };

export function consumeRateLimit(
  limiter: MemoryRateLimiter,
  request: FastifyRequest,
  path: string,
  config: RateLimitConfig = rateLimitConfig(),
): RateLimitHit | null {
  const bucket = classifyRateLimit(request.method, path);
  if (!bucket) return null;
  const rule = config[bucket];
  const wait = limiter.take(rateLimitKey(bucket, request, path), rule.limit, rule.windowMs);
  if (wait === null) return null;
  return { error: rule.error, retryAfterSeconds: Math.max(1, Math.ceil(wait / 1000)) };
}

export const rateLimiter = new MemoryRateLimiter();

/**
 * People on a public link have no account to count against, so they are counted per address:
 * reads and writes separately. Set either to 0 to turn it off.
 */
export function linkRateLimit(limiter: MemoryRateLimiter, request: FastifyRequest, env: NodeJS.ProcessEnv = process.env): RateLimitHit | null {
  const write = request.method !== "GET" && request.method !== "HEAD";
  // Ink reads on a link cost a page snapshot each: a bucket of their own, smaller than the link's other reads. Live
  // catch-ups (`elements?since=`) are capped by size already (CATCH_UP_MAX) and come with every change someone
  // writes, so only whole documents and pages count here; the catch-ups count with the link's other reads.
  const path = request.url.split("?")[0] ?? request.url;
  if (!write && path.startsWith("/api/drawings/") && !path.endsWith("/elements")) {
    const wait = limiter.take(`link:drawings:${clientAddress(request)}`, intEnv(env, "ENSEMBLE_RATE_LINK_DRAWING_READ_LIMIT", 240), 60_000);
    if (wait !== null) return { error: "Too many requests on this link. Wait a moment and try again.", retryAfterSeconds: Math.max(1, Math.ceil(wait / 1000)) };
  }
  const limit = write ? intEnv(env, "ENSEMBLE_RATE_LINK_WRITE_LIMIT", 120) : intEnv(env, "ENSEMBLE_RATE_LINK_READ_LIMIT", 900);
  const wait = limiter.take(`link:${write ? "write" : "read"}:${clientAddress(request)}`, limit, 60_000);
  if (wait === null) return null;
  return { error: "Too many requests on this link. Wait a moment and try again.", retryAfterSeconds: Math.max(1, Math.ceil(wait / 1000)) };
}
