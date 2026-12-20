#!/usr/bin/env node
/**
 * Builds the CLI's tray helper (apps/cli/tray, Rust) for this computer and copies it into a sidecar's bin/ folder
 * (docs/26_CLI.md). It needs Rust, and on Linux GTK 3 and AppIndicator development files. Without them it skips,
 * unless ENSEMBLE_REQUIRE_TRAY=1, as release builds set.
 *
 *   node scripts/build-cli-tray.mjs <sidecar dir>
 */
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dest = process.argv[2];
if (!dest) {
  console.error("Usage: node scripts/build-cli-tray.mjs <sidecar dir>");
  process.exit(64);
}
const required = process.env.ENSEMBLE_REQUIRE_TRAY === "1";
const manifest = join(root, "apps/cli/tray/Cargo.toml");
const targetDir = join(root, "apps/cli/tray/target");
const name = process.platform === "win32" ? "ensemble-tray.exe" : "ensemble-tray";

const built = spawnSync("cargo", ["build", "--release", "--locked", "--manifest-path", manifest, "--target-dir", targetDir], { stdio: "inherit", cwd: root });
if (built.error || built.status !== 0) {
  const message = `The tray helper did not build (${built.error?.message ?? `cargo exited ${built.status}`}); the package has no tray icon.`;
  if (required) throw new Error(message);
  console.warn(message);
  process.exit(0);
}
const binary = join(targetDir, "release", name);
if (!existsSync(binary)) throw new Error(`cargo finished without ${binary}`);
mkdirSync(join(dest, "bin"), { recursive: true });
copyFileSync(binary, join(dest, "bin", name));
chmodSync(join(dest, "bin", name), 0o755);
console.log(`Tray helper: ${join(dest, "bin", name)}`);
