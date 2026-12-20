#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { closeSync, existsSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const requireFromCli = createRequire(join(root, "apps/cli/package.json"));

const options = parseArgs(process.argv.slice(2));
if (!options.packageDir) {
  console.error("Usage: node scripts/smoke-cli-package.mjs <extracted ensemble dir> [--skip-mcp] [--skip-sidecar-health]");
  process.exit(1);
}

const packageDir = resolve(options.packageDir);
const testing = existsSync(join(packageDir, "CHANNEL")) && readFileSync(join(packageDir, "CHANNEL"), "utf8").trim() === "testing";
const launcher = launcherPath(packageDir);
const version = readFileSync(join(packageDir, "VERSION"), "utf8").trim();
const temp = mkdtempSync(join(tmpdir(), "ensemble-cli-smoke-"));

try {
  if (process.platform === "win32") checkWindowsMachine([launcher, join(packageDir, "sidecar", "node.exe")]);
  smokeVersion(launcher, version, temp);
  smokeSkills(join(packageDir, "share", "skills"), version);
  if (existsSync(join(packageDir, "sidecar", "app"))) smokeSkills(join(packageDir, "sidecar", "share", "skills"), version);
  smokeTray(packageDir);
  if (testing) {
    const wrong = spawnSync(launcher, ["login", "--api", "https://api.ensemblework.com", "--no-browser"], { encoding: "utf8", env: smokeEnv(temp) });
    if (wrong.status === 0 || !wrong.stderr.includes("only")) throw new Error("Testing CLI accepted the production API.");
  }
  if (!options.skipMcp) await smokeMcp(launcher, temp);
  const sidecar = options.skipSidecarHealth ? "" : await smokeSidecar(packageDir, temp);
  console.error(`CLI package smoke OK (${[version, `${process.platform}-${process.arch}`, sidecar].filter(Boolean).join(", ")}).`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}

function parseArgs(args) {
  const parsed = { packageDir: "", skipMcp: false, skipSidecarHealth: false };
  for (const arg of args) {
    if (arg === "--skip-mcp") {
      parsed.skipMcp = true;
    } else if (arg === "--skip-sidecar-health") {
      parsed.skipSidecarHealth = true;
    } else if (!parsed.packageDir) {
      parsed.packageDir = arg;
    } else {
      throw new Error(`Unknown argument ${arg}.`);
    }
  }
  return parsed;
}

function launcherPath(packageDir) {
  if (process.platform === "win32") return join(packageDir, "bin", testing ? "ensemble-test.exe" : "ensemble.exe");
  return join(packageDir, "bin", testing ? "ensemble-test" : "ensemble");
}

/**
 * Windows on Arm runs x64 programs too, under emulation, so a launcher or Node built for the wrong processor
 * would pass every other check here. Both must be built for this computer's processor.
 */
function checkWindowsMachine(files) {
  const names = { 0x8664: "x64", 0xaa64: "arm64", 0x14c: "x86" };
  for (const file of files) {
    const machine = peMachine(file);
    const name = names[machine] ?? `machine 0x${machine.toString(16)}`;
    if (name !== process.arch) throw new Error(`${file} is built for ${name}, not this computer's ${process.arch}.`);
  }
}

function peMachine(file) {
  const fd = openSync(file, "r");
  try {
    const dos = Buffer.alloc(64);
    readSync(fd, dos, 0, dos.length, 0);
    const header = Buffer.alloc(6);
    if (dos.toString("latin1", 0, 2) === "MZ") readSync(fd, header, 0, header.length, dos.readUInt32LE(0x3c));
    if (header.toString("latin1", 0, 4) !== "PE\0\0") throw new Error(`${file} is not a Windows program.`);
    return header.readUInt16LE(4);
  } finally {
    closeSync(fd);
  }
}

/** Ensemble's own skills as files (share/skills): this release's manifest, and every file it lists as hashed. */
function smokeSkills(dir, version) {
  const manifestPath = join(dir, "manifest.json");
  if (!existsSync(manifestPath)) throw new Error(`${manifestPath} is missing: the package has no Ensemble skills.`);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  // A testing build is 0.9.20-testing.3; its skills are release 0.9.20's.
  const release = version.replace(/-testing\.\d+$/, "");
  if (manifest.schema !== "ensemble.skills.share.v1" || manifest.release !== release) throw new Error(`${manifestPath} is not the skills of ${version} (${manifest.schema} ${manifest.release}).`);
  const ensemble = manifest.skills?.find((skill) => skill.name === "ensemble");
  if (!ensemble) throw new Error(`${manifestPath} lists no ensemble skill.`);
  // The assistant's guides (its playbooks) ship as the ensemble skill's references; the map is the skill's own SKILL.md.
  if (!["SKILL.md", "references/tasks.md"].every((path) => ensemble.files?.some((file) => file.path === path))) throw new Error(`${manifestPath}: the ensemble skill lists no guides in references/.`);
  for (const skill of manifest.skills) {
    for (const file of skill.files) {
      const path = join(dir, skill.name, ...file.path.split("/"));
      if (!existsSync(path) || createHash("sha256").update(readFileSync(path)).digest("hex") !== file.sha256) throw new Error(`${path} is missing or differs from the manifest.`);
    }
  }
}

/** The tray helper, where the package has one, loads and answers (its libraries are all there). */
function smokeTray(dir) {
  const helper = join(dir, "sidecar", "bin", process.platform === "win32" ? "ensemble-tray.exe" : "ensemble-tray");
  if (!existsSync(helper)) {
    if (process.env.ENSEMBLE_REQUIRE_TRAY === "1") throw new Error(`${helper} is missing.`);
    return;
  }
  const result = spawnSync(helper, ["--version"], { encoding: "utf8", timeout: 30_000 });
  if (result.status !== 0 || !/^ensemble-tray /.test(result.stdout)) throw new Error(`ensemble-tray --version exited with ${result.status}\n${result.stdout}\n${result.stderr}`);
}

function smokeVersion(command, version, tempDir) {
  const result = spawnSync(command, ["--version"], {
    encoding: "utf8",
    env: smokeEnv(tempDir),
  });
  if (result.error) throw new Error(`could not start ${command}: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`ensemble --version exited with ${result.status}\n${result.stdout}\n${result.stderr}`);
  }
  const output = `${result.stdout}\n${result.stderr}`;
  if (!output.includes(version)) {
    throw new Error(`ensemble --version did not print ${version}. Output:\n${output}`);
  }
}

async function smokeMcp(command, tempDir) {
  const [{ Client }, { getDefaultEnvironment, StdioClientTransport }] = await Promise.all([
    importSdk("client/index.js"),
    importSdk("client/stdio.js"),
  ]);
  const mock = await startMockHub();
  const transport = new StdioClientTransport({
    command,
    args: ["mcp"],
    env: {
      ...getDefaultEnvironment(),
      ...smokeEnv(tempDir),
      ENSEMBLE_BRIDGE_TOKEN: "ens_smoke",
      ENSEMBLE_API_URL: mock.url,
      HUB_API_URL: mock.url,
      ...(testing ? { ENSEMBLE_TEST_TOKEN: "ens_smoke" } : {}),
    },
    stderr: "pipe",
  });
  const client = new Client({ name: "ensemble-cli-package-smoke", version: "0.0.0" });
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    if (!tools.tools?.length) throw new Error("MCP tools/list returned no tools.");
  } finally {
    await client.close().catch(() => undefined);
    await mock.close();
  }
}

/**
 * Linux: run the sidecar on its OpenSSL 3 query engine, the one Ubuntu 22.04+, Debian 12+ and Fedora
 * load. A build machine with OpenSSL 1.1 installed as well would otherwise pick, and pass on, the 1.1 engine.
 */
function linuxEngineEnv(appDir) {
  if (process.platform !== "linux") return {};
  const client = join(appDir, "node_modules", ".prisma", "client");
  const engine = readdirSync(client).find((name) => /^libquery_engine-(debian|linux-arm64)-openssl-3\.0\.x\.so\.node$/.test(name));
  if (!engine) throw new Error(`The package has no OpenSSL 3 Prisma query engine in ${client}.`);
  return { PRISMA_QUERY_ENGINE_LIBRARY: join(client, engine) };
}

async function smokeSidecar(packageDir, tempDir) {
  const sidecarDir = join(packageDir, "sidecar");
  const node = join(sidecarDir, process.platform === "win32" ? "node.exe" : "node");
  const appDir = join(sidecarDir, "app");
  const entry = join(appDir, "src/desktop/main.ts");
  statSync(node);
  statSync(entry);

  const dataHome = join(tempDir, "data");
  const discovery = join(dataHome, "api.json");
  const child = spawn(node, ["--import", "tsx", "src/desktop/main.ts"], {
    cwd: appDir,
    env: {
      ...smokeEnv(tempDir),
      ...linuxEngineEnv(appDir),
      ENSEMBLE_DATA_HOME: dataHome,
      ENSEMBLE_DATA_DIR: join(dataHome, "pglite"),
      ENSEMBLE_BACKUP_DIR: join(dataHome, "backups"),
      ENSEMBLE_DISCOVERY_FILE: discovery,
      ENSEMBLE_REMOTE_STATE_DIR: dataHome,
      ENSEMBLE_APP_VERSION: testing ? `cli-test-${version}` : "cli-smoke",
      ...(testing ? { ENSEMBLE_CLI_CHANNEL: "testing", ENSEMBLE_REMOTE_API: "https://api-test.ensemblework.com" } : {}),
      ENSEMBLE_REMOTE_LOOP: "off",
      ENSEMBLE_AGENT_QUEUE: "off",
      ENSEMBLE_SCHEDULER: "off",
      ENSEMBLE_DESKTOP_TOKEN: "cli-smoke-token",
      ENSEMBLE_DEV_AUTH_BYPASS: "false",
      ENSEMBLE_INPROCESS_RUNTIME: "1",
      HUB_API_PORT: "0",
      HUB_API_HOST: "127.0.0.1",
      REDIS_URL: "memory://cli",
      OPENAI_API_KEY: "",
      ANTHROPIC_API_KEY: "",
      GOOGLE_API_KEY: "",
      GEMINI_API_KEY: "",
      MISTRAL_API_KEY: "",
      MOONSHOT_API_KEY: "",
      KIMI_API_KEY: "",
      DASHSCOPE_API_KEY: "",
      QWEN_API_KEY: "",
      COPILOT_API_KEY: "",
      GITHUB_TOKEN: "",
      CURSOR_API_KEY: "",
      OPENROUTER_API_KEY: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout?.on("data", (chunk) => {
    logs += chunk.toString();
  });
  child.stderr?.on("data", (chunk) => {
    logs += chunk.toString();
  });
  try {
    const body = JSON.parse(await waitForFile(discovery, 180_000, () => child.exitCode ?? child.signalCode));
    const response = await fetch(`http://127.0.0.1:${body.port}/health`, { signal: AbortSignal.timeout(10_000) });
    if (response.status !== 200) throw new Error(`/health returned ${response.status}`);
    if (testing) {
      const refused = await fetch(`http://127.0.0.1:${body.port}/api/remote/pair`, {
        method: "POST", headers: { authorization: `Bearer ${body.token}`, "content-type": "application/json" },
        body: JSON.stringify({ apiBase: "https://api.ensemblework.com", code: "TEST1234" }),
      });
      if (refused.status !== 400 || !(await refused.text()).includes("only")) throw new Error("The packaged testing runtime did not reject production pairing.");
    }
    const rustFree = existsSync(join(appDir, "node_modules", ".prisma", "client", "query_compiler_bg.wasm"));
    // Pictures of ink made on the server (drawings/raster.ts) need resvg's WebAssembly in the package.
    if (!existsSync(join(appDir, "node_modules", "@resvg", "resvg-wasm", "index_bg.wasm"))) throw new Error("The packaged runtime has no @resvg/resvg-wasm/index_bg.wasm.");
    return `sidecar /health on Prisma's ${rustFree ? "Rust-free client" : "query engine"}`;
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n--- sidecar logs ---\n${logs.slice(-4000)}`);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await new Promise((resolveDone) => child.once("exit", resolveDone));
    }
  }
}

function smokeEnv(tempDir) {
  return {
    ...process.env,
    HOME: join(tempDir, "home"),
    USERPROFILE: join(tempDir, "home"),
    ENSEMBLE_CONFIG_DIR: join(tempDir, "config"),
    ENSEMBLE_DATA_HOME: join(tempDir, "data"),
    ENSEMBLE_TEST_CONFIG_DIR: join(tempDir, "test-config"),
    ENSEMBLE_TEST_DATA_HOME: join(tempDir, "test-data"),
  };
}

function importSdk(path) {
  return Promise.resolve(requireFromCli(`@modelcontextprotocol/sdk/${path}`));
}

function startMockHub() {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.headers.authorization && !String(req.headers.authorization).includes("ens_smoke")) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "bad token" }));
      return;
    }
    if (req.method !== "GET") {
      res.writeHead(405, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "read only" }));
      return;
    }
    const payload = bridgePayload(url.pathname);
    if (!payload) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(payload));
  });
  return new Promise((resolveStart, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolveStart({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((resolveClose, rejectClose) => server.close((error) => (error ? rejectClose(error) : resolveClose()))),
      });
    });
  });
}

function bridgePayload(path) {
  if (path === "/api/bridge/today") {
    return { date: "2026-10-06", focus: [{ id: "task", title: "Package Ensemble CLI" }], proposed: [], meetings: [], omitted: [] };
  }
  if (path === "/api/bridge/gaps") {
    return { gaps: [], reads: ["today"] };
  }
  if (path === "/api/bridge/brief") {
    return { resolution: "none", message: "Package smoke mock hub.", resolved: {}, howIWork: [], context: [], gaps: [] };
  }
  if (path.startsWith("/api/bridge/")) {
    return {};
  }
  return null;
}

function waitForFile(file, timeoutMs, exitCode) {
  const start = Date.now();
  return new Promise((resolveFile, reject) => {
    const tick = () => {
      if (exitCode() !== null) {
        reject(new Error(`sidecar exited before writing ${file}`));
        return;
      }
      try {
        resolveFile(readFileSync(file, "utf8"));
        return;
      } catch (error) {
        if (error.code !== "ENOENT") {
          reject(error);
          return;
        }
      }
      if (Date.now() - start > timeoutMs) {
        reject(new Error(`timed out waiting for ${file}`));
        return;
      }
      setTimeout(tick, 250);
    };
    tick();
  });
}
