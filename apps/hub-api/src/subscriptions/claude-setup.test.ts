import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { clearKeyHelperCache, endpointModels, endpointOf, helperKey, keyHelperTtl, readClaudeSetup, runKeyHelper, type ClaudeSetup } from "./claude-setup.js";
import { CLAUDE_ENDPOINT_NOTE, claudeFindings } from "./detect.js";

/** A home with `~/.claude/settings.json` and a managed-settings folder, as Claude Code finds them. */
function fixture(user: unknown, managed?: { main?: unknown; drops?: Record<string, unknown> }) {
  const root = mkdtempSync(join(tmpdir(), "claude-setup-"));
  const home = join(root, "home");
  const managedDir = join(root, "managed");
  mkdirSync(join(home, ".claude"), { recursive: true });
  mkdirSync(join(managedDir, "managed-settings.d"), { recursive: true });
  if (user !== undefined) writeFileSync(join(home, ".claude", "settings.json"), typeof user === "string" ? user : JSON.stringify(user));
  if (managed?.main) writeFileSync(join(managedDir, "managed-settings.json"), JSON.stringify(managed.main));
  for (const [name, body] of Object.entries(managed?.drops ?? {})) writeFileSync(join(managedDir, "managed-settings.d", name), JSON.stringify(body));
  return { root, home, managedDir };
}

const read = (user: unknown, env: NodeJS.ProcessEnv = {}, managed?: Parameters<typeof fixture>[1]) => {
  const { home, managedDir } = fixture(user, managed);
  return readClaudeSetup({ env, home, managedDir });
};

test("Anthropic's own service: no settings, a sign-in only, or the official address", () => {
  assert.deepEqual(
    (({ env: _env, ...rest }) => rest)(read(undefined)),
    { endpoint: null, allowlist: null, configured: [], keyHelper: null },
  );
  assert.equal(read({ model: "opus" }).endpoint, null);
  assert.equal(read({ env: { ANTHROPIC_BASE_URL: "https://api.anthropic.com" } }).endpoint, null);
  assert.equal(read("{ not json").endpoint, null, "a broken settings file reads as none");
});

test("a local proxy set in settings.json: address, key helper, named models and availableModels", () => {
  const setup = read({
    env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:8314", ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-5-5[1m]", ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5-5[1m]", ANTHROPIC_DEFAULT_OPUS_MODEL_NAME: "Opus via proxy" },
    apiKeyHelper: "print-proxy-key",
    model: "opus[1m]",
    availableModels: ["claude-sonnet-5-5[1m]", "claude-opus-5-5[1m]"],
  });
  assert.equal(setup.endpoint, "gateway");
  assert.equal(setup.keyHelper, "print-proxy-key");
  assert.deepEqual(setup.allowlist, ["claude-sonnet-5-5[1m]", "claude-opus-5-5[1m]"]);
  assert.deepEqual(setup.configured, ["opus[1m]", "claude-opus-5-5[1m]", "claude-sonnet-5-5[1m]"], "the model setting, then each family's model; a family's display name is not a model");
});

test("the environment Ensemble starts Claude Code with counts, and settings win over it", () => {
  assert.equal(read(undefined, { ANTHROPIC_BASE_URL: "https://llm-gateway.example.com" }).endpoint, "gateway");
  const model = read({ env: { ANTHROPIC_MODEL: "from-settings" } }, { ANTHROPIC_MODEL: "from-env" });
  assert.deepEqual(model.configured, ["from-settings"]);
  assert.deepEqual(read({ model: "sonnet" }, { ANTHROPIC_MODEL: "claude-opus-4-8" }).configured, ["claude-opus-4-8"], "ANTHROPIC_MODEL wins over the model setting");
});

test("each cloud provider and the gateway switch, from the environment or settings", () => {
  for (const [name, endpoint] of [
    ["CLAUDE_CODE_USE_BEDROCK", "bedrock"],
    ["CLAUDE_CODE_USE_MANTLE", "bedrock"],
    ["CLAUDE_CODE_USE_VERTEX", "vertex"],
    ["CLAUDE_CODE_USE_FOUNDRY", "foundry"],
    ["CLAUDE_CODE_USE_ANTHROPIC_AWS", "anthropic-aws"],
    ["CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD", "anthropic-google-cloud"],
    ["CLAUDE_CODE_USE_GATEWAY", "gateway"],
  ] as const) {
    assert.equal(endpointOf({ [name]: "1" }), endpoint, name);
    assert.equal(read({ env: { [name]: "true" } }).endpoint, endpoint, `${name} in settings`);
  }
  assert.equal(endpointOf({ CLAUDE_CODE_USE_BEDROCK: "0" }), null);
  const bedrock = read({ env: { CLAUDE_CODE_USE_BEDROCK: "1", ANTHROPIC_MODEL: "eu.anthropic.claude-opus-5-5-v1:0", ANTHROPIC_SMALL_FAST_MODEL: "eu.anthropic.claude-haiku-5-5-v1:0" } });
  assert.deepEqual(bedrock.configured, ["eu.anthropic.claude-opus-5-5-v1:0", "eu.anthropic.claude-haiku-5-5-v1:0"]);
});

test("managed settings win over the person's, drop-ins in name order", () => {
  const setup = read(
    { availableModels: ["opus"], env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:9000" } },
    {},
    { main: { availableModels: ["sonnet"] }, drops: { "20-gateway.json": { env: { ANTHROPIC_BASE_URL: "https://gw.example.com" } }, "10-vertex.json": { env: { CLAUDE_CODE_USE_VERTEX: "1" } } } },
  );
  assert.deepEqual(setup.allowlist, ["sonnet"]);
  assert.equal(setup.env.ANTHROPIC_BASE_URL, "https://gw.example.com");
  assert.equal(setup.endpoint, "vertex", "a cloud provider's switch outranks a base address");
});

test("CLAUDE_CONFIG_DIR moves the user settings", () => {
  const { root, managedDir } = fixture(undefined);
  const dir = join(root, "elsewhere");
  mkdirSync(dir);
  writeFileSync(join(dir, "settings.json"), JSON.stringify({ env: { ANTHROPIC_AUTH_TOKEN: "t", ANTHROPIC_BASE_URL: "http://localhost:4000" } }));
  const setup = readClaudeSetup({ env: { CLAUDE_CONFIG_DIR: dir }, home: join(root, "home"), managedDir });
  assert.equal(setup.endpoint, "gateway");
  assert.equal(setup.env.ANTHROPIC_AUTH_TOKEN, "t");
});

/** A stand-in gateway that records what it was sent. */
async function gateway(answer: (path: string) => { status: number; body?: unknown; location?: string }) {
  const seen: Array<{ path: string; headers: IncomingHttpHeaders }> = [];
  const server = createServer((request, response) => {
    seen.push({ path: request.url ?? "", headers: request.headers });
    const { status, body, location } = answer(request.url ?? "");
    response.writeHead(status, { "content-type": "application/json", ...(location ? { location } : {}) });
    response.end(body === undefined ? "" : JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, seen, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const setupFor = (base: string, extra: Partial<ClaudeSetup> = {}, env: Record<string, string> = {}): ClaudeSetup => ({ endpoint: "gateway", allowlist: null, configured: [], keyHelper: null, ...extra, env: { ANTHROPIC_BASE_URL: base, ...env } });

test("the gateway's model list is asked with the key Claude Code sends", async () => {
  clearKeyHelperCache();
  const server = await gateway((path) => (path.startsWith("/proxy/v1/models") ? { status: 200, body: { data: [{ id: "claude-opus-5-5", type: "model" }, { id: "claude-sonnet-5-5" }, { id: "claude-opus-5-5" }] } } : { status: 404 }));
  try {
    const helped = await endpointModels(setupFor(`${server.base}/proxy/`, { keyHelper: "helper" }, { ANTHROPIC_CUSTOM_HEADERS: "X-Team: blue\nbroken line" }), { keyHelper: async () => "helper-key" });
    assert.deepEqual(helped, { ids: ["claude-opus-5-5", "claude-sonnet-5-5"] });
    const sent = server.seen[0]!;
    assert.match(sent.path, /^\/proxy\/v1\/models\?limit=1000$/);
    assert.equal(sent.headers["x-api-key"], "helper-key");
    assert.equal(sent.headers.authorization, "Bearer helper-key");
    assert.equal(sent.headers["x-team"], "blue");
    assert.equal(sent.headers["anthropic-version"], "2023-06-01");
    await endpointModels(setupFor(`${server.base}/proxy`, {}, { ANTHROPIC_AUTH_TOKEN: "token" }));
    assert.equal(server.seen[1]!.headers.authorization, "Bearer token");
    assert.equal(server.seen[1]!.headers["x-api-key"], undefined);
    await endpointModels(setupFor(`${server.base}/proxy`, {}, { ANTHROPIC_API_KEY: "key" }));
    assert.equal(server.seen[2]!.headers["x-api-key"], "key");
    assert.equal(server.seen[2]!.headers.authorization, undefined);
  } finally {
    await server.close();
  }
});

test("a helper that gives no key skips the endpoint, and only a refused key counts as refused", async () => {
  clearKeyHelperCache();
  const server = await gateway(() => ({ status: 401, body: { error: "A local proxy API key is required" } }));
  try {
    assert.equal(await endpointModels(setupFor(server.base, { keyHelper: "slow-sso-helper" }), { keyHelper: async () => null }), null);
    assert.equal(server.seen.length, 0, "the endpoint is not asked without the key Claude Code would send");
    assert.equal(await endpointModels(setupFor(server.base)), null, "a keyless 401 says nothing about Claude Code's own sign-in");
    assert.deepEqual(await endpointModels(setupFor(server.base, {}, { ANTHROPIC_CUSTOM_HEADERS: "Authorization: Bearer from-headers" })), { refused: true }, "a key in the custom headers counts");
  } finally {
    await server.close();
  }
});

test("the helper's key is kept for Claude Code's time to live, failures are not", async () => {
  clearKeyHelperCache();
  let runs = 0;
  const run = async () => (++runs === 2 ? null : `key-${runs}`);
  assert.equal(await helperKey("cmd", {}, run, 0), "key-1");
  assert.equal(await helperKey("cmd", {}, run, 4 * 60_000), "key-1", "five minutes by default");
  assert.equal(runs, 1);
  assert.equal(await helperKey("cmd", {}, run, 5 * 60_000), null, "run again after it");
  assert.equal(await helperKey("cmd", {}, run, 5 * 60_000 + 1), "key-3", "a failure is tried again next time");
  assert.equal(keyHelperTtl({ CLAUDE_CODE_API_KEY_HELPER_TTL_MS: "900000" }), 900_000);
  assert.equal(keyHelperTtl({ CLAUDE_CODE_API_KEY_HELPER_TTL_MS: "soon" }), 300_000);
  clearKeyHelperCache();
});

test("a refused key, a redirect, other answers and non-gateways", async () => {
  clearKeyHelperCache();
  const server = await gateway((path) => (path.startsWith("/refuses") ? { status: 401, body: { error: "A local proxy API key is required" } } : path.startsWith("/moves") ? { status: 302, location: "http://example.com/v1/models" } : path.startsWith("/openai") ? { status: 200, body: { object: "list", data: [{ id: "gpt-6" }, { id: "claude-sonnet-5.5" }] } } : { status: 500 }));
  try {
    assert.deepEqual(await endpointModels(setupFor(`${server.base}/refuses`, {}, { ANTHROPIC_AUTH_TOKEN: "wrong" })), { refused: true });
    assert.equal(await endpointModels(setupFor(`${server.base}/moves`, {}, { ANTHROPIC_API_KEY: "key" })), null, "the key never follows a redirect");
    assert.deepEqual(await endpointModels(setupFor(`${server.base}/openai`)), { ids: ["gpt-6", "claude-sonnet-5.5"] });
    assert.equal(await endpointModels(setupFor(`${server.base}/fails`)), null);
    assert.equal(await endpointModels({ ...setupFor(server.base), endpoint: "bedrock" }), null, "a cloud provider has no such list");
    assert.equal(await endpointModels(setupFor("not an address")), null);
  } finally {
    await server.close();
  }
});

test("apiKeyHelper runs through the shell, with a time limit", { skip: process.platform === "win32" }, async () => {
  assert.equal(await runKeyHelper("printf '%s\\n' helper-key", {}), "helper-key");
  assert.equal(await runKeyHelper("exit 3", {}), null);
  assert.equal(await runKeyHelper("sleep 5", {}, 200), null);
  const pidFile = join(mkdtempSync(join(tmpdir(), "helper-")), "pid");
  assert.equal(await runKeyHelper(`sleep 30 & echo $! > ${pidFile}; wait`, {}, 300), null);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const grandchild = Number(readFileSync(pidFile, "utf8").trim());
  assert.throws(() => process.kill(grandchild, 0), "what the helper started is stopped with it");
  assert.equal(await runKeyHelper('printf "%s" "$PROXY_KEY"', { PATH: process.env.PATH ?? "", PROXY_KEY: "from-settings" }), "from-settings", "with the settings' environment");
});

const PROXY_LIST = [
  { value: "default", resolvedModel: "claude-opus-5-5[1m]", displayName: "Default (recommended)" },
  { value: "opus", resolvedModel: "claude-opus-5-5[1m]", displayName: "Opus 5.5 (1M context)" },
  { value: "sonnet", resolvedModel: "claude-sonnet-5-5[1m]", displayName: "Sonnet 5.5" },
];

test("a Claude Code on its own endpoint: its models, no Anthropic sign-in asked, plainly no plan limits", () => {
  const control = { models: PROXY_LIST, subscription: null, limits: [], usageRead: true };
  const found = claudeFindings({ signedIn: false, plan: null }, control, { endpoint: "gateway", allowlist: ["claude-sonnet-5-5[1m]", "claude-opus-5-5[1m]"], configured: [] }, null, "2.1.304");
  assert.deepEqual(found.models.map((model) => model.id), ["default", "opus", "sonnet"]);
  assert.equal(found.signedIn, true);
  assert.equal(found.plan, "Custom endpoint");
  assert.equal(found.endpoint, "gateway");
  assert.equal(found.typedModels, false, "availableModels refuses other names");
  assert.equal(found.usageNote, CLAUDE_ENDPOINT_NOTE);
  assert.equal(found.problem, undefined);
  const refused = claudeFindings({ signedIn: true, plan: null }, control, { endpoint: "gateway", allowlist: null, configured: [] }, { refused: true }, "2.1.304");
  assert.match(refused.problem ?? "", /refused its key/);
  assert.equal(refused.typedModels, true);
  const signedIn = claudeFindings({ signedIn: true, plan: "max" }, { ...control, models: PROXY_LIST.slice(0, 1) }, { endpoint: null, allowlist: null, configured: [] }, null, "2.1.304");
  assert.equal(signedIn.plan, "max");
  assert.equal(signedIn.endpoint, undefined);
  assert.ok(signedIn.models.some((model) => model.id === "claude-haiku-4-5"), "signed in with Anthropic, unchanged");
  const none = claudeFindings({ signedIn: true, plan: "team" }, control, { endpoint: null, allowlist: [], configured: [] }, null, "2.1.304");
  assert.deepEqual(none.models.map((model) => model.id), ["default"], "availableModels: [] leaves only the default");
  assert.equal(none.typedModels, false);
});
