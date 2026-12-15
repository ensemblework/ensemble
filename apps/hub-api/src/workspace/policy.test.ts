/** npm's Windows shims read as the script they run (workspace/policy.ts, hostLaunch), so ACP agents installed with npm start without a shell. */
import "../runtime/test-env.js";
import assert from "node:assert/strict";
import test from "node:test";

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { codexBesideScript, forgetExecutablesForTests, npmCodexProgram, npmShimTarget } = await import("./policy.js");

test("an npm .cmd shim names the script beside it; anything else is not a shim", () => {
  const shim = [
    "@ECHO off",
    "GOTO start",
    ":find_dp0",
    "SET dp0=%~dp0",
    "EXIT /b",
    ":start",
    "SETLOCAL",
    "CALL :find_dp0",
    'IF EXIST "%dp0%\\node.exe" (',
    '  SET "_prog=%dp0%\\node.exe"',
    ") ELSE (",
    '  SET "_prog=node"',
    "  SET PATHEXT=%PATHEXT:;.JS;=;%",
    ")",
    'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@qwen-code\\qwen-code\\cli.js" %*',
  ].join("\r\n");
  assert.equal(npmShimTarget(shim, "/npm/qwen.cmd"), "/npm/node_modules/@qwen-code/qwen-code/cli.js");
  assert.equal(npmShimTarget('"%~dp0\\node_modules\\opencode-ai\\bin\\opencode.exe" %*', "/npm/opencode.cmd"), "/npm/node_modules/opencode-ai/bin/opencode.exe");
  assert.equal(npmShimTarget("@echo off\r\npython -m vibe %*", "/x/vibe.cmd"), null);
});

test("Codex installed with npm on Windows is the codex.exe its platform package carries, wherever npm put that package", () => {
  const script = "/npm/node_modules/@openai/codex/bin/codex.js";
  const at = (path: string) => (candidate: string) => candidate === path;
  const hoisted = "/npm/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe";
  const nested = "/npm/node_modules/@openai/codex/node_modules/@openai/codex-win32-arm64/vendor/aarch64-pc-windows-msvc/bin/codex.exe";
  const older = "/npm/node_modules/@openai/codex/vendor/x86_64-pc-windows-msvc/codex/codex.exe";
  assert.equal(codexBesideScript(script, "x64", at(hoisted)), hoisted);
  assert.equal(codexBesideScript(script, "arm64", at(nested)), nested);
  assert.equal(codexBesideScript(script, "x64", at(older)), older);
  assert.equal(codexBesideScript(script, "x64", at(nested)), null, "another architecture's program is not this one");
  assert.equal(codexBesideScript(script, "ia32", () => true), null);
});

test("on Windows, a codex.cmd shim on PATH leads to the native Codex; elsewhere the shim is not looked for", async () => {
  const npm = mkdtempSync(join(tmpdir(), "ens-npm-"));
  writeFileSync(join(npm, "codex.cmd"), '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n');
  mkdirSync(join(npm, "node_modules", "@openai", "codex", "bin"), { recursive: true });
  writeFileSync(join(npm, "node_modules", "@openai", "codex", "bin", "codex.js"), "");
  const program = join(npm, "node_modules", "@openai", "codex-win32-x64", "vendor", "x86_64-pc-windows-msvc", "bin", "codex.exe");
  mkdirSync(join(program, ".."), { recursive: true });
  writeFileSync(program, "");
  const path = process.env.PATH;
  process.env.PATH = npm;
  forgetExecutablesForTests();
  try {
    assert.equal(await npmCodexProgram("win32", "x64"), program);
    assert.equal(await npmCodexProgram("win32", "arm64"), null, "no program for this architecture");
    assert.equal(await npmCodexProgram("darwin", "x64"), null);
  } finally {
    process.env.PATH = path;
    forgetExecutablesForTests();
  }
});
