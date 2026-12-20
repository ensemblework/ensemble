/**
 * Keep awake on this computer for real: takes the hold (lid included), checks it with the system's own tools,
 * reads the lid, battery and heat, optionally mutes and turns sound back on, then lets go and checks that
 * everything is as it was. Used by hand and by the desktop build on each OS.
 *
 *   npx tsx scripts/awake-smoke.ts [--mute] [--mac-setup]
 *
 * `--mac-setup` installs the sudoers rule with `sudo` first (a CI runner's passwordless sudo) and removes it after.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { platformFor } from "../src/awake/select.js";
import { AwakeFiles } from "../src/awake/journal.js";
import { PMSET, SUDOERS_FILE, parseSleepDisabled, sudoersSetupScript } from "../src/awake/darwin.js";
import { RUN_KEY, WINDOWS_HELPER, parseActiveScheme, parseLidAction } from "../src/awake/windows.js";
import { guardNames, installGuard, removeGuard } from "../src/awake/guard.js";

const args = new Set(process.argv.slice(2));
const out = (command: string, list: string[]) => {
  try {
    return execFileSync(command, list, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    return String((error as { stdout?: string }).stdout ?? "");
  }
};
const log = (message: string) => console.log(`awake-smoke: ${message}`);

const dir = mkdtempSync(join(tmpdir(), "ensemble-awake-smoke-"));
const platform = platformFor(process.platform, dir);
if (!platform) {
  log(`no keep awake on ${process.platform}`);
  process.exit(0);
}
if (process.platform === "win32") writeFileSync(join(dir, "helper.ps1"), WINDOWS_HELPER);
const files = new AwakeFiles(dir);
const record = async (change: object) => void (await files.record(change, (journal) => platform.restoreScript(journal)));

const lidAction = () => {
  const scheme = parseActiveScheme(out("powercfg.exe", ["/getactivescheme"]));
  return scheme ? parseLidAction(out("powercfg.exe", ["/qh", scheme, "SUB_BUTTONS", "LIDACTION"])) : null;
};
const before = { sleepDisabled: process.platform === "darwin" ? parseSleepDisabled(out(PMSET, ["-g"])) : null, lid: process.platform === "win32" ? lidAction() : null };

try {
  if (args.has("--mac-setup") && process.platform === "darwin") {
    execFileSync("sudo", ["/bin/sh", "-c", sudoersSetupScript(userInfo().username)], { stdio: "inherit" });
    log(`installed ${SUDOERS_FILE}`);
  }
  if (process.platform === "win32") {
    // The guard is a per-user sign-in entry: no administrator rights.
    assert.equal(await installGuard({ dir, platform: "win32" }), true, "the guard's sign-in entry was added");
    const entry = out("reg.exe", ["query", RUN_KEY, "/v", guardNames(dir).task]);
    assert.match(entry, /helper\.ps1" -Guard/);
    log(`guard: ${entry.split("\n").find((line) => line.includes("-Guard"))?.trim()}`);
    await removeGuard({ dir, platform: "win32" });
    assert.doesNotMatch(out("reg.exe", ["query", RUN_KEY, "/v", guardNames(dir).task]), /-Guard/, "and removed");
  }
  const started = await platform.start({ lid: true, record });
  log(`started: ${JSON.stringify(started)}`);
  assert.equal(started.ok, true, "idle sleep is held");

  if (process.platform === "linux") {
    const list = out("systemd-inhibit", ["--list", "--no-pager"]);
    const lines = list.split("\n").filter((row) => row.startsWith("Ensemble "));
    for (const what of ["handle-lid-switch", "sleep", "idle"]) assert.ok(lines.some((row) => new RegExp(`\\b${what}\\b`).test(row) && /\bblock\b/.test(row)), `logind lists Ensemble's ${what}`);
    for (const row of lines) log(`systemd-inhibit: ${row.replace(/\s+/g, " ").trim()}`);
  }
  if (process.platform === "darwin") {
    const assertions = out(PMSET, ["-g", "assertions"]);
    assert.match(assertions, /caffeinate.*PreventUserIdleSystemSleep|PreventUserIdleSystemSleep.*caffeinate/s);
    log("caffeinate holds PreventUserIdleSystemSleep");
    if (started.lidHeld) {
      assert.equal(parseSleepDisabled(out(PMSET, ["-g"])), true);
      log("pmset reports SleepDisabled 1");
    } else log("lid not held (no sudoers rule)");
  }
  if (process.platform === "win32") {
    assert.equal(started.lidHeld, true, started.problem ?? "the lid action was not changed");
    const requests = out("powercfg.exe", ["/requests"]);
    log(`powercfg /requests:\n${requests}`);
    assert.match(requests, /Ensemble's work is running on this computer/, "Windows lists Ensemble's system-required request");
    if (started.lidHeld) {
      assert.deepEqual(lidAction(), { ac: 0, dc: 0 });
      log("the plan's lid action is 'do nothing' while held");
    }
  }
  log(`lid: ${JSON.stringify(await platform.lid())}`);
  log(`battery: ${JSON.stringify(await platform.battery())}`);
  log(`too hot: ${JSON.stringify(await platform.hot())}`);
  assert.equal(await platform.check({ lid: started.lidHeld, record }), null, "the hold is still in place");

  if (args.has("--mute")) {
    const muted = await platform.mute((value) => record({ muted: value }));
    log(`muted: ${JSON.stringify(muted)}`);
    if (muted) {
      await platform.unmute(muted);
      await record({ muted: undefined });
      log("sound back on");
    }
  }

  const journal = await files.readJournal();
  await platform.stop();
  if (journal && journal !== "unreadable") assert.equal(await platform.restore(journal), true, "everything recorded was put back");
  await files.clear();

  if (process.platform === "linux") {
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.doesNotMatch(out("systemd-inhibit", ["--list", "--no-pager"]), /Ensemble/);
    log("released: no Ensemble inhibitor left");
  }
  if (process.platform === "darwin") assert.equal(parseSleepDisabled(out(PMSET, ["-g"])), before.sleepDisabled ?? false, "SleepDisabled is back");
  if (process.platform === "win32" && before.lid) assert.deepEqual(lidAction(), before.lid, "the plan's lid action is back");
  log("released and restored");
} finally {
  if (args.has("--mac-setup") && process.platform === "darwin") execFileSync("sudo", ["rm", "-f", SUDOERS_FILE]);
  rmSync(dir, { recursive: true, force: true });
}
