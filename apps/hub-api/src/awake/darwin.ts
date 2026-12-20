import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import type { AwakePlatform, Battery, Journal, LidState, MutedOutput } from "./platform.js";
import { AWAKE_PMSET, AWAKE_SUDOERS_FILE, awakeSudoersRule, awakeSudoersSetupScript } from "@ensemble/shared-types/awake";
import { hold, run, started } from "./exec.js";

// The way Ensemble holds a closed lid on macOS follows Insomnia (https://github.com/krishhgg/Insomnia, MIT,
// see THIRD_PARTY_NOTICES): `pmset -a disablesleep` through a sudoers rule that allows exactly those commands,
// recorded before each change and undone from disk.
export const PMSET = AWAKE_PMSET;
export const SUDO = "/usr/bin/sudo";
export const SUDOERS_FILE = AWAKE_SUDOERS_FILE;
export const sudoersRule = awakeSudoersRule;
export const sudoersSetupScript = awakeSudoersSetupScript;
const OSASCRIPT = "/usr/bin/osascript";
const IOREG = "/usr/sbin/ioreg";
const CAFFEINATE = "/usr/bin/caffeinate";

/** The same script, run through macOS's own administrator prompt (`do shell script … with administrator privileges`). */
export function adminPromptArgs(user: string): string[] {
  const script = sudoersSetupScript(user).replaceAll("\\", "\\\\").replaceAll('"', '\\"');
  return ["-e", `do shell script "${script}" with prompt "Ensemble wants to keep this Mac awake with the lid closed while its work runs." with administrator privileges`];
}

export function parseSleepDisabled(pmsetG: string): boolean | null {
  const match = /^\s*SleepDisabled\s+(\d+)/m.exec(pmsetG);
  return match ? match[1] !== "0" : null;
}

export function parseClamshell(ioreg: string): boolean | null {
  const match = /"AppleClamshellState"\s*=\s*(Yes|No)/.exec(ioreg);
  return match ? match[1] === "Yes" : null;
}

export function parseBattery(pmsetBatt: string): Battery {
  const source = /Now drawing from '([^']+)'/.exec(pmsetBatt)?.[1] ?? null;
  const percent = /InternalBattery[^\n]*?\t(\d{1,3})%/.exec(pmsetBatt)?.[1] ?? /(\d{1,3})%;/.exec(pmsetBatt)?.[1] ?? null;
  return { percent: percent === null ? null : Number(percent), onBattery: source === null ? null : source === "Battery Power" };
}

/** `NSProcessInfo.thermalState`: 0 nominal, 1 fair, 2 serious, 3 critical. Serious and critical count as too hot. */
export function parseThermalState(output: string): boolean | null {
  const value = Number.parseInt(output.trim(), 10);
  return Number.isInteger(value) && value >= 0 && value <= 3 ? value >= 2 : null;
}

export function parseMuted(output: string): boolean | null {
  const text = output.trim();
  return text === "true" ? true : text === "false" ? false : null;
}

const jxa = (script: string) => run(OSASCRIPT, ["-l", "JavaScript", "-e", script], { timeoutMs: 8_000 });

export function macPlatform(pid = process.pid): AwakePlatform {
  let caffeinate: ChildProcess | null = null;
  let lidHeld = false;

  const sleepDisabled = async () => parseSleepDisabled((await run(PMSET, ["-g"], { timeoutMs: 10_000 })).stdout);
  // Turning sleep off goes only through the rule (`-k`: a password sudo still remembers from a terminal never counts).
  // Turning it back on takes any way sudo allows.
  const setDisableSleep = async (on: boolean) => (await run(SUDO, on ? ["-n", "-k", PMSET, "-a", "disablesleep", "1"] : ["-n", PMSET, "-a", "disablesleep", "0"], { timeoutMs: 20_000 })).code === 0;
  const holdIdle = async () => {
    if (caffeinate && caffeinate.exitCode === null) return true;
    caffeinate = hold(CAFFEINATE, ["-i", "-w", String(pid)]);
    return started(caffeinate);
  };
  const holdLid = async (record: (change: Partial<Journal>) => Promise<void>) => {
    if (!(await lidReady())) return false;
    // Another tool's `disablesleep 1` is left alone: it is theirs to undo.
    if ((await sleepDisabled()) === true && !lidHeld) return true;
    await record({ disableSleep: true });
    if (!(await setDisableSleep(true))) return false;
    return (await sleepDisabled()) === true;
  };
  // No rule, no sudo call at all: a standard account would log "not in the sudoers file" on every check.
  const lidReady = async () => existsSync(SUDOERS_FILE) && (await run(SUDO, ["-n", "-k", "-l", PMSET, "-a", "disablesleep", "1"], { timeoutMs: 10_000 })).code === 0;

  return {
    os: "darwin",
    async start({ lid, record }) {
      const idle = await holdIdle();
      lidHeld = lid ? await holdLid(record) : false;
      return { ok: idle, lidHeld, problem: idle ? null : "macOS did not accept the request to stay awake." };
    },
    async check({ lid, record }) {
      if (!(await holdIdle())) return "macOS did not accept the request to stay awake.";
      // Something else may set disablesleep back to 0 mid-hold: record it again and put it back.
      if (lid && lidHeld && (await sleepDisabled()) === false) lidHeld = await holdLid(record);
      return null;
    },
    async stop() {
      caffeinate?.kill();
      caffeinate = null;
      lidHeld = false;
    },
    async restore(journal) {
      let ok = true;
      if (journal.muted) await this.unmute(journal.muted);
      if (journal.disableSleep) ok = (await setDisableSleep(false)) && ok;
      return ok;
    },
    restoreScript(journal) {
      const lines = ["#!/bin/sh", "# Written by Ensemble before it changed this Mac's sleep or sound. The guard runs it if Ensemble stopped without undoing them."];
      if (journal.muted?.outputs.length) lines.push(`${OSASCRIPT} -e 'if output muted of (get volume settings) then set volume without output muted'`);
      if (journal.disableSleep) lines.push(`${SUDO} -n ${PMSET} -a disablesleep 0`);
      return `${lines.join("\n")}\n`;
    },
    async restoreDefaults() {
      // A record that cannot be read: sleep is allowed again (the rule allows `disablesleep 0` too).
      if ((await sleepDisabled()) !== true) return true;
      return setDisableSleep(false);
    },
    lidReady,
    async lid(): Promise<LidState> {
      const closed = parseClamshell((await run(IOREG, ["-r", "-k", "AppleClamshellState", "-d", "1"], { timeoutMs: 8_000 })).stdout);
      if (closed !== true) return { closed, docked: null };
      // A closed lid with another display on is a desk, not a bag.
      const screens = Number.parseInt((await jxa('ObjC.import("AppKit"); $.NSScreen.screens.count')).stdout.trim(), 10);
      return { closed, docked: Number.isInteger(screens) ? screens > 0 : null };
    },
    async battery() {
      return parseBattery((await run(PMSET, ["-g", "batt"], { timeoutMs: 8_000 })).stdout);
    },
    async hot() {
      const ran = await jxa('ObjC.import("Foundation"); $.NSProcessInfo.processInfo.thermalState');
      return ran.code === 0 ? parseThermalState(ran.stdout) : null;
    },
    async mute(record) {
      const muted = parseMuted((await run(OSASCRIPT, ["-e", "output muted of (get volume settings)"], { timeoutMs: 8_000 })).stdout);
      if (muted === null) return null;
      if (muted) return { by: "osascript", outputs: [] };
      const outputs: MutedOutput[] = [{ id: "default", name: "Sound output" }];
      await record({ by: "osascript", outputs });
      if ((await run(OSASCRIPT, ["-e", "set volume with output muted"], { timeoutMs: 8_000 })).code !== 0) return null;
      return { by: "osascript", outputs };
    },
    async unmute(muted) {
      if (!muted.outputs.length) return;
      await run(OSASCRIPT, ["-e", "if output muted of (get volume settings) then set volume without output muted"], { timeoutMs: 8_000 });
    },
    async sleepNow() {
      await run(PMSET, ["sleepnow"], { timeoutMs: 10_000 });
    },
    async afterRelease({ lid }) {
      // macOS does not sleep by itself when disablesleep goes back to 0 with the lid already closed.
      if (lid.closed === true && lid.docked === false) await run(PMSET, ["sleepnow"], { timeoutMs: 10_000 });
    },
  };
}
