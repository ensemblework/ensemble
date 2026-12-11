import assert from "node:assert/strict";
import test from "node:test";
import type { FastifyRequest } from "fastify";
import { MemoryRateLimiter, classifyRateLimit, consumeRateLimit, linkRateLimit, rateLimitConfig, rateLimitKey } from "./rate-limit.js";

function request(partial: { method?: string; ip?: string; userId?: string; tokenId?: string; forwarded?: string }): FastifyRequest {
  return {
    method: partial.method ?? "POST",
    ip: partial.ip ?? "203.0.113.4",
    userId: partial.userId,
    tokenId: partial.tokenId,
    headers: partial.forwarded ? { "x-forwarded-for": partial.forwarded } : {},
  } as FastifyRequest;
}

test("the limiter allows a burst and then asks the caller to wait", () => {
  let now = 1_000;
  const limiter = new MemoryRateLimiter(() => now);
  assert.equal(limiter.take("login:ip:1", 2, 10_000), null);
  assert.equal(limiter.take("login:ip:1", 2, 10_000), null);
  const wait = limiter.take("login:ip:1", 2, 10_000);
  assert.equal(wait, 10_000);
  assert.equal(limiter.take("login:ip:2", 2, 10_000), null);
  now += 10_000;
  assert.equal(limiter.take("login:ip:1", 2, 10_000), null);
  assert.equal(limiter.take("off", 0, 10_000), null);
});

test("login, signup, model, token, CLI and MCP routes are classified", () => {
  assert.equal(classifyRateLimit("POST", "/api/auth/login"), "login");
  assert.equal(classifyRateLimit("POST", "/api/auth/signup"), "signup");
  assert.equal(classifyRateLimit("POST", "/api/assistant/turn"), "model");
  assert.equal(classifyRateLimit("POST", "/api/models/test"), "model");
  assert.equal(classifyRateLimit("GET", "/api/models"), "model");
  assert.equal(classifyRateLimit("PUT", "/api/model-keys/openai"), "model");
  assert.equal(classifyRateLimit("POST", "/api/tokens"), "token");
  assert.equal(classifyRateLimit("POST", "/api/connect/token"), "token");
  assert.equal(classifyRateLimit("POST", "/api/auth/app-token"), "token");
  assert.equal(classifyRateLimit("POST", "/api/apps/editor/token"), "token");
  assert.equal(classifyRateLimit("POST", "/api/devices/register"), "token");
  assert.equal(classifyRateLimit("POST", "/api/devices/self/heartbeat"), "device");
  assert.equal(classifyRateLimit("POST", "/api/devices/self/jobs/job-1/progress"), "device");
  assert.equal(classifyRateLimit("POST", "/api/cli/auth/start"), "cliStart");
  assert.equal(classifyRateLimit("POST", "/api/cli/auth/token"), "cliToken");
  assert.equal(classifyRateLimit("GET", "/api/cli/auth/request"), "cliApprove");
  assert.equal(classifyRateLimit("POST", "/api/cli/auth/approve"), "cliApprove");
  assert.equal(classifyRateLimit("POST", "/mcp"), "mcp");
  assert.equal(classifyRateLimit("PUT", "/api/drawings/style"), "drawingStyle");
  assert.equal(classifyRateLimit("DELETE", "/api/drawings/style"), "drawingStyle");
  assert.equal(classifyRateLimit("GET", "/api/drawings/style"), null);
  // Learn now sends pictures of handwriting to a model: its own low limit, not the saves' one.
  assert.equal(classifyRateLimit("POST", "/api/drawings/style/learn"), "styleLearn");
  assert.equal(classifyRateLimit("POST", "/api/skills/library"), "skills");
  assert.equal(classifyRateLimit("POST", "/api/skills/abc/update"), "skills");
  assert.equal(classifyRateLimit("POST", "/api/skills/abc/replace"), "skills");
  assert.equal(classifyRateLimit("POST", "/api/skills"), null);
  assert.equal(classifyRateLimit("PATCH", "/api/skills/abc"), null);
  assert.equal(classifyRateLimit("POST", "/api/bridge/write/skills"), "mcp");
  assert.equal(classifyRateLimit("POST", "/api/devices/self/claim"), null);
  assert.equal(classifyRateLimit("POST", "/api/devices/pair"), null);
  assert.equal(classifyRateLimit("GET", "/api/tokens"), null);
  assert.equal(classifyRateLimit("DELETE", "/api/tokens/abc"), null);
  assert.equal(classifyRateLimit("POST", "/api/connectors/slack/token"), null);
  assert.equal(classifyRateLimit("GET", "/api/auth/login"), null);
  assert.equal(classifyRateLimit("POST", "/api/tasks"), null);
});

test("model and token limits follow the user and auth limits follow the address", () => {
  assert.equal(rateLimitKey("model", request({ userId: "user-1" })), "model:user:user-1");
  assert.equal(rateLimitKey("token", request({ userId: "user-1" })), "token:user:user-1");
  assert.equal(rateLimitKey("token", request({})), "token:ip:203.0.113.4");
  assert.equal(rateLimitKey("cliApprove", request({ userId: "user-1" })), "cliApprove:user:user-1");
  assert.equal(rateLimitKey("device", request({ tokenId: "tok-1", userId: "user-1" })), "device:tok-1");
  assert.equal(rateLimitKey("device", request({ userId: "user-1" })), "device:user:user-1");
  assert.equal(rateLimitKey("mcp", request({ userId: "user-1" })), "mcp:user:user-1");
  assert.equal(rateLimitKey("skills", request({ userId: "user-1" })), "skills:user:user-1");
  assert.equal(rateLimitKey("styleLearn", request({ userId: "user-1" })), "styleLearn:account:user-1");
  assert.equal(rateLimitKey("cliStart", request({})), "cliStart:ip:203.0.113.4");
  assert.equal(rateLimitKey("cliToken", request({})), "cliToken:ip:203.0.113.4");
  assert.equal(rateLimitKey("login", request({ forwarded: "198.51.100.8, 127.0.0.1" })), "login:ip:198.51.100.8");
});

test("Learn now is limited to a few passes an hour per account", () => {
  const config = rateLimitConfig({});
  assert.equal(config.styleLearn.limit, 6);
  assert.equal(config.styleLearn.windowMs, 3_600_000);
  assert.equal(rateLimitConfig({ ENSEMBLE_RATE_STYLE_LEARN_LIMIT: "2" }).styleLearn.limit, 2);
});

test("env overrides the default windows", () => {
  const config = rateLimitConfig({
    ENSEMBLE_RATE_LOGIN_LIMIT: "3",
    ENSEMBLE_RATE_LOGIN_WINDOW_SEC: "60",
    ENSEMBLE_RATE_MODEL_LIMIT: "0",
    ENSEMBLE_RATE_MCP_LIMIT: "7",
    ENSEMBLE_RATE_MCP_WINDOW_SEC: "11",
  });
  assert.equal(config.login.limit, 3);
  assert.equal(config.login.windowMs, 60_000);
  assert.equal(config.model.limit, 0);
  assert.equal(config.signup.limit, 60);
  assert.equal(config.token.limit, 20);
  assert.equal(config.token.windowMs, 900_000);
  assert.equal(config.cliStart.limit, 10);
  assert.equal(config.cliStart.windowMs, 600_000);
  assert.equal(config.cliToken.limit, 120);
  assert.equal(config.cliToken.windowMs, 60_000);
  assert.equal(config.mcp.limit, 7);
  assert.equal(config.mcp.windowMs, 11_000);
});

test("token minting uses its own limit", () => {
  const limiter = new MemoryRateLimiter();
  const config = rateLimitConfig({ ENSEMBLE_RATE_TOKEN_LIMIT: "1", ENSEMBLE_RATE_TOKEN_WINDOW_SEC: "60" });
  const req = request({ method: "POST", userId: "user-1" });
  assert.equal(consumeRateLimit(limiter, req, "/api/tokens", config), null);
  const hit = consumeRateLimit(limiter, req, "/api/connect/token", config);
  assert.ok(hit);
  assert.match(hit.error, /keys/i);
  assert.equal(consumeRateLimit(limiter, request({ method: "POST", userId: "user-2" }), "/api/auth/app-token", config), null);
});

test("consumeRateLimit returns 429 details and names the wait", () => {
  const limiter = new MemoryRateLimiter();
  const config = rateLimitConfig({ ENSEMBLE_RATE_LOGIN_LIMIT: "1", ENSEMBLE_RATE_LOGIN_WINDOW_SEC: "30" });
  const req = request({ method: "POST" });
  assert.equal(consumeRateLimit(limiter, req, "/api/auth/login", config), null);
  const hit = consumeRateLimit(limiter, req, "/api/auth/login", config);
  assert.ok(hit);
  assert.match(hit.error, /sign-in/i);
  assert.equal(hit.retryAfterSeconds >= 1, true);
  assert.equal(consumeRateLimit(limiter, req, "/api/tasks", config), null);
});

test("ink reads on a public link have a bucket of their own, smaller than the link's other reads", () => {
  const limiter = new MemoryRateLimiter(() => 0);
  const env = { ENSEMBLE_RATE_LINK_DRAWING_READ_LIMIT: "3", ENSEMBLE_RATE_LINK_READ_LIMIT: "100" } as NodeJS.ProcessEnv;
  const read = (url: string) => linkRateLimit(limiter, { ...request({ method: "GET" }), url } as FastifyRequest, env);
  for (let n = 0; n < 3; n += 1) assert.equal(read("/api/drawings/page/p1/pages/d1"), null);
  assert.ok(read("/api/drawings/page/p1"), "the fourth whole read in a minute waits");
  assert.equal(read("/api/pages/p1"), null, "the page itself still reads");
  // Live catch-ups follow every change someone writes: they count with the link's other reads, not here.
  for (let n = 0; n < 20; n += 1) assert.equal(read(`/api/drawings/page/p1/pages/d1/elements?since=${n}`), null);
});
