import assert from "node:assert/strict";
import test from "node:test";
import { testingInstallers } from "./testing-cli.mjs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("testing installers target a separate command, install root, release and version variables", () => {
  const { sh, ps1 } = testingInstallers();
  assert.match(sh, /link=\$HOME\/\.local\/bin\/ensemble-test/);
  assert.match(sh, /ensemble-test-cli-\$version-\$target/);
  assert.match(sh, /ENSEMBLE_TEST_VERSION/);
  assert.match(sh, /cli-testing-latest\/?["\n]/);
  assert.match(ps1, /Programs\\Ensemble Testing/);
  assert.match(ps1, /bin\\ensemble-test.exe/);
  assert.match(ps1, /ENSEMBLE_TEST_VERSION/);
  assert.match(ps1, /\$Selected = @\{ Version = \$TestVersion; Tag = "cli-testing-latest" \}/);
  // Windows on Arm: the arm64 testing archive when the prerelease lists one, else x64.
  assert.match(ps1, /Find-Sum \$Sums "ensemble-test-cli-\$Version-windows-arm64\.zip"/);
  assert.match(ps1, /\$ArchiveName = "ensemble-test-cli-\$Version-\$Target\.zip"/);
  assert.doesNotMatch(ps1, /ensemble-cli-/);
  for (const text of [sh, ps1]) {
    assert.doesNotMatch(text, /\bENSEMBLE_INSTALL_DIR\b|\bENSEMBLE_VERSION\b|\bENSEMBLE_DOWNLOAD_BASE\b/);
  }
});

test("package smoke initializes its channel before resolving either launcher, including legacy production packages", { skip: process.platform === "win32" }, async () => {
  const temp = await mkdtemp(join(tmpdir(), "ensemble-cli-smoke-regression-"));
  try {
    for (const channel of ["legacy", "production", "testing"]) {
      const root = join(temp, channel);
      await mkdir(join(root, "bin"), { recursive: true });
      await writeFile(join(root, "VERSION"), "0.4.9-testing.0\n");
      if (channel !== "legacy") await writeFile(join(root, "CHANNEL"), `${channel}\n`);
      const command = channel === "testing" ? "ensemble-test" : "ensemble";
      await writeFile(join(root, "bin", command), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 0.4.9-testing.0; else echo "testing only" >&2; exit 1; fi\n', { mode: 0o755 });
      // Ensemble's skills as the package carries them (share/skills), which the smoke checks too.
      // The ensemble skill (the map of Ensemble) with the assistant's guides as its references.
      const shipped = { "SKILL.md": "---\nname: ensemble\n---\n\nEnsemble is the person's workspace.\n", "references/tasks.md": "---\nname: tasks\n---\nSteps.\n" };
      await mkdir(join(root, "share", "skills", "ensemble", "references"), { recursive: true });
      const files = [];
      for (const [path, text] of Object.entries(shipped)) {
        await writeFile(join(root, "share", "skills", "ensemble", ...path.split("/")), text);
        files.push({ path, size: text.length, sha256: createHash("sha256").update(text).digest("hex") });
      }
      await writeFile(join(root, "share", "skills", "manifest.json"), JSON.stringify({ schema: "ensemble.skills.share.v1", release: "0.4.9", skills: [{ name: "ensemble", audience: ["assistant", "agent"], files }] }));
      execFileSync(process.execPath, ["scripts/smoke-cli-package.mjs", root, "--skip-mcp", "--skip-sidecar-health"], { stdio: "pipe" });
    }
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test("pruning keeps the newest testing builds, the one being published and every non-archive asset", async () => {
  const { testingArchive, testingPrunePlan, keptChecksums } = await import("./testing-cli.mjs");
  assert.deepEqual(testingArchive("ensemble-test-cli-0.9.21-testing.48833872292-windows-arm64.zip"), { version: "0.9.21-testing.48833872292", build: 48833872292 });
  assert.equal(testingArchive("ensemble-cli-0.9.21-linux-x64.tar.gz"), null);
  assert.equal(testingArchive("SHA256SUMS.txt"), null);
  const targets = ["darwin-arm64.tar.gz", "linux-x64.tar.gz", "windows-arm64.zip"];
  const assets = [{ id: 1, name: "channel.json" }, { id: 2, name: "install.sh" }, { id: 3, name: "install.ps1" }, { id: 4, name: "SHA256SUMS.txt" }];
  // Build numbers are run ids, so a later release with a higher number sorts by build, not by version.
  const versions = ["0.9.1-testing.100", "0.9.2-testing.300", "0.9.1-testing.200", "0.9.3-testing.400", "0.9.3-testing.500"];
  let id = 10;
  for (const version of versions) for (const target of targets) assets.push({ id: id++, name: `ensemble-test-cli-${version}-${target}` });

  const plan = testingPrunePlan(assets, { current: "0.9.4-testing.600", keep: 3 });
  assert.deepEqual(plan.keep, ["0.9.4-testing.600", "0.9.3-testing.500", "0.9.3-testing.400"]);
  assert.equal(plan.remove.length, 9);
  assert.ok(plan.remove.every((asset) => /testing\.(100|200|300)-/.test(asset.name)));

  // A re-run of an older build still keeps itself and the newest builds.
  const rerun = testingPrunePlan(assets, { current: "0.9.1-testing.200", keep: 2 });
  assert.deepEqual(rerun.keep, ["0.9.3-testing.500", "0.9.1-testing.200"]);

  assert.deepEqual(testingPrunePlan(assets, { current: "0.9.4-testing.600" }).remove, []);
  assert.throws(() => testingPrunePlan(assets, { current: "0.9.4", keep: 3 }), /Not a testing CLI version/);
  assert.throws(() => testingPrunePlan(assets, { current: "0.9.4-testing.600", keep: 1 }), /at least two/);

  const sums = [
    "aaa  ensemble-test-cli-0.9.1-testing.100-linux-x64.tar.gz",
    "bbb  ensemble-test-cli-0.9.3-testing.500-linux-x64.tar.gz",
    "ccc *ensemble-test-cli-0.9.3-testing.400-windows-arm64.zip",
    "ddd  install.sh",
    "",
  ].join("\n");
  assert.equal(keptChecksums(sums, plan.keep), [
    "bbb  ensemble-test-cli-0.9.3-testing.500-linux-x64.tar.gz",
    "ccc *ensemble-test-cli-0.9.3-testing.400-windows-arm64.zip",
    "ddd  install.sh",
  ].join("\n") + "\n");
});

test("the prune command prints only the ids of archives to delete and trims the checksums file", async () => {
  const temp = await mkdtemp(join(tmpdir(), "ensemble-testing-prune-"));
  try {
    const list = join(temp, "assets.jsonl");
    const sums = join(temp, "SHA256SUMS.txt");
    await writeFile(list, [
      { id: 1, name: "channel.json" },
      { id: 2, name: "ensemble-test-cli-0.9.1-testing.100-linux-x64.tar.gz" },
      { id: 3, name: "ensemble-test-cli-0.9.1-testing.200-linux-x64.tar.gz" },
      { id: 4, name: "ensemble-test-cli-0.9.1-testing.300-linux-x64.tar.gz" },
    ].map((asset) => JSON.stringify(asset)).join("\n") + "\n");
    await writeFile(sums, "a  ensemble-test-cli-0.9.1-testing.100-linux-x64.tar.gz\nb  ensemble-test-cli-0.9.1-testing.300-linux-x64.tar.gz\n");
    const out = execFileSync(process.execPath, ["scripts/testing-cli.mjs", "prune", list, "--current", "0.9.1-testing.400", "--keep", "3", "--sums", sums], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    assert.equal(out, "2\n");
    const { readFile } = await import("node:fs/promises");
    assert.equal(await readFile(sums, "utf8"), "b  ensemble-test-cli-0.9.1-testing.300-linux-x64.tar.gz\n");
  } finally { await rm(temp, { recursive: true, force: true }); }
});
