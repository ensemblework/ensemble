#!/usr/bin/env node
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, createReadStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { run as spawnCommand } from "./desktop-spawn.mjs";
import { writeSharedSkills } from "../packages/prompts/scripts/generate.mjs";

import { releaseVersion, checkReleaseVersion } from "./release-version.mjs";
checkReleaseVersion();

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const supportedTargets = new Set(["darwin-arm64", "darwin-x64", "linux-x64", "linux-arm64", "windows-x64", "windows-arm64"]);

const options = parseArgs(process.argv.slice(2));
const testing = options.channel === "testing";
if (!options.target) usage("Missing required --target.");
if (!supportedTargets.has(options.target)) usage(`Unsupported --target ${options.target}.`);

const host = hostTarget();
if (host !== options.target) {
  usage(`Target ${options.target} must be built on a matching host. This host is ${host}.`);
}

const cliPackage = JSON.parse(readFileSync(join(root, "apps/cli/package.json"), "utf8"));
const version = testing ? process.env.ENSEMBLE_TEST_CLI_VERSION || `${releaseVersion}-testing.0` : releaseVersion;
if (!version || typeof version !== "string") usage("apps/cli/package.json does not contain a string version.");

const outDir = resolve(root, options.out);
const stageRoot = join(outDir, `.stage-${options.channel}-${options.target}`);
const command = testing ? "ensemble-test" : "ensemble";
const ensembleDir = join(stageRoot, command);
const binDir = join(ensembleDir, "bin");
const libDir = join(ensembleDir, "lib");
const sidecarDir = join(ensembleDir, "sidecar");
const windows = options.target.startsWith("windows-");
const archiveName = `${command}-cli-${version}-${options.target}.${windows ? "zip" : "tar.gz"}`;
const archivePath = join(outDir, archiveName);

mkdirSync(outDir, { recursive: true });

run(process.execPath, ["apps/cli/scripts/build.mjs", ...(testing ? ["--testing"] : [])], { cwd: root });

const bundle = join(root, `apps/cli/dist/${command}.mjs`);
if (!existsSync(bundle)) {
  throw new Error("CLI build completed, but apps/cli/dist/ensemble.mjs does not exist.");
}

rmSync(stageRoot, { recursive: true, force: true });
mkdirSync(binDir, { recursive: true });
mkdirSync(libDir, { recursive: true });
mkdirSync(sidecarDir, { recursive: true });

if (options.skipSidecar) {
  copyNodeOnly(sidecarDir);
} else {
  // Desktop control on a Mac uses the Cua Driver the installed Ensemble app carries; on Windows the CLI carries its own.
  run(process.execPath, ["scripts/assemble-desktop-sidecar.mjs", "--dest", sidecarDir, ...(options.target.startsWith("darwin-") ? ["--no-cua-driver"] : [])], { cwd: root });
  // The tray icon a CLI runtime shows in a desktop session (sidecar/bin/ensemble-tray, docs/26_CLI.md).
  run(process.execPath, ["scripts/build-cli-tray.mjs", sidecarDir], { cwd: root });
}

copyFileSync(bundle, join(libDir, "ensemble.mjs"));
// Ensemble's own skills as files (share/skills, docs/04 §2.1), found from lib/ensemble.mjs at run time.
writeSharedSkills(join(ensembleDir, "share", "skills"), { release: releaseVersion });
writeFileSync(join(ensembleDir, "VERSION"), `${version}\n`);
copyFileSync(join(root, "LICENSE.md"), join(ensembleDir, "LICENSE.md"));

const launcher = readFileSync(join(root, "apps/cli/bin/ensemble"), "utf8");
writeFileSync(join(binDir, command), testing ? launcher.replaceAll("ENSEMBLE_LAUNCHER", "ENSEMBLE_TEST_LAUNCHER").replaceAll("ENSEMBLE_SIDECAR_DIR", "ENSEMBLE_TEST_SIDECAR_DIR") : launcher);
chmodSync(join(binDir, command), 0o755);
writeFileSync(join(ensembleDir, "CHANNEL"), `${options.channel}\n`);

if (windows) {
  buildWindowsLauncher(join(binDir, `${command}.exe`));
  writeWindowsCmd(join(binDir, `${command}.cmd`));
}

rmSync(archivePath, { force: true });
if (windows) {
  // Zip output needs bsdtar: Windows ships it in System32, macOS as tar. The tar
  // from Git for Windows, often first on PATH, is GNU tar and cannot write zip.
  const bsdtar = process.platform === "win32" ? join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
  run(bsdtar, ["-a", "-c", "-f", archivePath, "-C", stageRoot, command], { cwd: root });
} else {
  run("tar", ["-czf", archivePath, "-C", stageRoot, command], { cwd: root });
}

const sha256 = await sha256File(archivePath);
console.log(`${sha256}  ${archiveName}`);
console.log(`Archive: ${archivePath}`);

function parseArgs(args) {
  const parsed = { out: "dist/cli", skipSidecar: false, target: "", channel: "production" };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--channel") {
      parsed.channel = valueAfter(args, i++, arg);
      if (!["production", "testing"].includes(parsed.channel)) usage("Channel must be production or testing.");
      continue;
    }
    if (arg === "--target") {
      parsed.target = valueAfter(args, i, arg);
      i += 1;
      continue;
    }
    if (arg.startsWith("--target=")) {
      parsed.target = arg.slice("--target=".length);
      continue;
    }
    if (arg === "--out") {
      parsed.out = valueAfter(args, i, arg);
      i += 1;
      continue;
    }
    if (arg.startsWith("--out=")) {
      parsed.out = arg.slice("--out=".length);
      continue;
    }
    if (arg === "--skip-sidecar") {
      parsed.skipSidecar = true;
      continue;
    }
    usage(`Unknown option ${arg}.`);
  }
  return parsed;
}

function valueAfter(args, index, name) {
  const value = args[index + 1];
  if (!value || value.startsWith("--")) usage(`${name} requires a value.`);
  return value;
}

function usage(message) {
  if (message) console.error(message);
  console.error(`Usage: node scripts/package-cli.mjs --target <${[...supportedTargets].join("|")}> [--out dist/cli] [--skip-sidecar]`);
  process.exit(1);
}

function hostTarget() {
  const platform = process.platform === "win32" ? "windows" : process.platform;
  const arch = process.arch === "x64" || process.arch === "arm64" ? process.arch : "";
  if (!arch || !["darwin", "linux", "windows"].includes(platform)) {
    return `${platform}-${process.arch}`;
  }
  return `${platform}-${arch}`;
}

// desktop-spawn resolves Windows `.cmd` shims such as pnpm.cmd, which a plain spawnSync cannot start.
function run(command, args, options = {}) {
  console.error(`$ ${[command, ...args].join(" ")}`);
  const status = spawnCommand(command, args, options);
  if (status !== 0) throw new Error(`${command} exited with status ${status}.`);
}

function copyNodeOnly(dest) {
  const nodeName = process.platform === "win32" ? "node.exe" : "node";
  const nodeDest = join(dest, nodeName);
  if (process.platform === "win32") {
    copyFileSync(process.execPath, nodeDest);
  } else {
    writeFileSync(nodeDest, `#!/bin/sh\nexec ${shQuote(process.execPath)} "$@"\n`);
    chmodSync(nodeDest, 0o755);
  }
  writeFileSync(
    join(dest, "SKIPPED_FULL_SIDECAR.txt"),
    "Created by scripts/package-cli.mjs --skip-sidecar for fast packaging smoke tests. Full releases assemble sidecar/app.\n",
  );
}

function shQuote(value) {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function buildWindowsLauncher(exePath) {
  const version = spawnSync("go", ["version"], { encoding: "utf8" });
  if (version.error || version.status !== 0) {
    throw new Error(`The ${options.target} package requires Go to build apps/cli/launcher/ensemble.exe. Install Go or run on the configured Windows release runner.`);
  }
  // Built for the package's processor: an x64 launcher would still start on Windows on Arm, under emulation.
  const goarch = { "windows-x64": "amd64", "windows-arm64": "arm64" }[options.target];
  run("go", ["build", "-o", exePath, "."], {
    cwd: join(root, "apps/cli/launcher"),
    env: { ...process.env, GOOS: "windows", GOARCH: goarch },
  });
}

function writeWindowsCmd(file) {
  writeFileSync(
    file,
    [
      "@echo off",
      "setlocal",
      'set "SCRIPT_DIR=%~dp0"',
      `set "${testing ? "ENSEMBLE_TEST" : "ENSEMBLE"}_LAUNCHER=%~f0"`,
      `set "${testing ? "ENSEMBLE_TEST" : "ENSEMBLE"}_SIDECAR_DIR=%SCRIPT_DIR%..\\sidecar"`,
      '"%SCRIPT_DIR%..\\sidecar\\node.exe" "%SCRIPT_DIR%..\\lib\\ensemble.mjs" %*',
      "exit /b %ERRORLEVEL%",
      "",
    ].join("\r\n"),
  );
}

function sha256File(file) {
  return new Promise((resolveHash, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(file);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolveHash(hash.digest("hex")));
  });
}
