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
      // The ensemble skill with the assistant's guides as its references.
      const shipped = { "SKILL.md": "---\nname: ensemble\n---\n\nCall ensemble_brief first.\n", "references/map.md": "Map of Ensemble:\n", "references/tasks.md": "---\nname: tasks\n---\nSteps.\n" };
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
