import type { ChildProcess } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AwakePlatform, Battery, MutedOutput } from "./platform.js";
import { hold, run, shQuote, started } from "./exec.js";

const WHY = "Ensemble's work is running on this computer";

/**
 * A logind block inhibitor, held for as long as this runtime lives: `tail --pid` ends with the runtime, so a crash
 * releases it too. No admin rights. `sleep:idle` holds idle sleep; `handle-lid-switch`, taken on its own so a refusal
 * leaves idle sleep held, keeps a closed lid awake (logind honours it even with `LidSwitchIgnoreInhibited`).
 */
export function inhibitArgs(input: { what: "sleep:idle" | "handle-lid-switch"; pid: number }): string[] {
  return [`--what=${input.what}`, "--who=Ensemble", `--why=${WHY}`, "--mode=block", "tail", `--pid=${input.pid}`, "-f", "/dev/null"];
}

/** GNOME suspends on idle by its own session's inhibitors, not logind's: one of those too where GNOME runs. */
export function gnomeInhibitArgs(pid: number): string[] {
  return ["--app-id", "com.ensemblework.desktop", "--reason", WHY, "--inhibit", "suspend", "tail", `--pid=${pid}`, "-f", "/dev/null"];
}

/** `busctl get-property … LidClosed Docked`: one `b true|false` line each. */
export function parseLogindBools(output: string): Array<boolean | null> {
  return output.trim().split("\n").map((line) => (/^b (true|false)$/.exec(line.trim())?.[1] ?? null)).map((v) => (v === null ? null : v === "true"));
}

export type Supply = { type: string; capacity?: number; status?: string; online?: number; scope?: string };

/** Battery level (the lowest of the system's own batteries) and whether the computer is running on it. */
export function linuxBattery(supplies: Supply[]): Battery {
  const batteries = supplies.filter((s) => s.type === "Battery" && s.scope !== "Device" && typeof s.capacity === "number");
  const mainsOnline = supplies.some((s) => (s.type === "Mains" || s.type.startsWith("USB")) && s.online === 1);
  if (!batteries.length) return { percent: null, onBattery: mainsOnline ? false : null };
  const percent = Math.min(...batteries.map((s) => s.capacity!));
  if (batteries.some((s) => s.status === "Discharging")) return { percent, onBattery: true };
  if (mainsOnline || batteries.some((s) => s.status === "Charging" || s.status === "Full" || s.status === "Not charging")) return { percent, onBattery: false };
  return { percent, onBattery: null };
}

export type Zone = { type: string; milli: number; trips: Array<{ type: string; milli: number }> };

/**
 * Too hot: a zone at or above its own `hot` trip point, within 15 °C of its `critical` one, or a processor zone at
 * 95 °C or more. Readings outside 1–150 °C are sensor noise and ignored.
 */
export function linuxHot(zones: Zone[]): boolean | null {
  const valid = zones.filter((z) => z.milli > 1_000 && z.milli < 150_000);
  if (!valid.length) return null;
  return valid.some((zone) => {
    const trips = zone.trips.filter((t) => t.milli > 20_000 && t.milli < 150_000);
    if (trips.some((t) => t.type === "hot" && zone.milli >= t.milli)) return true;
    if (trips.some((t) => t.type === "critical" && zone.milli >= t.milli - 15_000)) return true;
    return /^(x86_pkg_temp|cpu|soc|coretemp|k10temp|tcpu)/i.test(zone.type) && zone.milli >= 95_000;
  });
}

/** `pactl list short sinks`: one `index<TAB>name<TAB>…` line per output. */
export function parsePactlSinks(output: string): string[] {
  return output.split("\n").map((line) => line.split("\t")[1]?.trim() ?? "").filter(Boolean);
}

/** The outputs in `wpctl status`'s Audio › Sinks list, with whether each is muted. */
export function parseWpctlSinks(output: string): Array<{ id: string; name: string; muted: boolean }> {
  const lines = output.split("\n");
  const audio = lines.findIndex((line) => /^Audio\s*$/.test(line.trim()));
  const sinks: Array<{ id: string; name: string; muted: boolean }> = [];
  let inSinks = false;
  for (const line of lines.slice(audio < 0 ? 0 : audio + 1)) {
    const text = line.replace(/[│├└─]/g, " ").trim();
    if (/^(Video|Settings)\s*$/.test(text)) break;
    if (/^Sinks:/.test(text)) {
      inSinks = true;
      continue;
    }
    if (/^[A-Z][a-z]+:/.test(text)) {
      inSinks = false;
      continue;
    }
    if (!inSinks) continue;
    const match = /^\*?\s*(\d+)\.\s+(.*?)\s*(\[vol:[^\]]*\])?$/.exec(text);
    if (match) sinks.push({ id: match[1]!, name: match[2]!.trim(), muted: /MUTED/.test(match[3] ?? "") });
  }
  return sinks;
}

async function readText(path: string): Promise<string | null> {
  try {
    return (await readFile(path, "utf8")).trim();
  } catch {
    return null;
  }
}

async function supplies(root = "/sys/class/power_supply"): Promise<Supply[]> {
  const names = await readdir(root).catch(() => [] as string[]);
  return Promise.all(
    names.map(async (name) => {
      const at = (file: string) => readText(join(root, name, file));
      const number = (value: string | null) => (value === null || value === "" || Number.isNaN(Number(value)) ? undefined : Number(value));
      return {
        type: (await at("type")) ?? "",
        capacity: number(await at("capacity")),
        status: (await at("status")) ?? undefined,
        online: number(await at("online")),
        scope: (await at("scope")) ?? undefined,
      };
    }),
  );
}

async function zones(root = "/sys/class/thermal"): Promise<Zone[]> {
  const names = (await readdir(root).catch(() => [] as string[])).filter((name) => name.startsWith("thermal_zone"));
  return Promise.all(
    names.map(async (name) => {
      const dir = join(root, name);
      const files = await readdir(dir).catch(() => [] as string[]);
      const trips = await Promise.all(
        files
          .filter((file) => /^trip_point_\d+_type$/.test(file))
          .map(async (file) => ({ type: (await readText(join(dir, file))) ?? "", milli: Number((await readText(join(dir, file.replace("_type", "_temp")))) ?? "0") })),
      );
      return { type: (await readText(join(dir, "type"))) ?? "", milli: Number((await readText(join(dir, "temp"))) ?? "0"), trips };
    }),
  );
}

export function linuxPlatform(pid = process.pid): AwakePlatform {
  let idleLock: ChildProcess | null = null;
  let lidLock: ChildProcess | null = null;
  let gnome: ChildProcess | null = null;
  let tool: "pactl" | "wpctl" | null | undefined;

  const muteTool = async () => {
    if (tool !== undefined) return tool;
    if ((await run("pactl", ["--version"], { timeoutMs: 5_000 })).code === 0) tool = "pactl";
    else if ((await run("wpctl", ["status"], { timeoutMs: 5_000 })).code === 0) tool = "wpctl";
    else tool = null;
    return tool;
  };
  const alive = (child: ChildProcess | null) => Boolean(child && child.exitCode === null && !child.killed);
  const lock = async (what: "sleep:idle" | "handle-lid-switch") => {
    const child = hold("systemd-inhibit", inhibitArgs({ what, pid }));
    return (await started(child)) ? child : null;
  };
  const startGnome = async () => {
    if (gnome && gnome.exitCode === null) return;
    if (!process.env.DBUS_SESSION_BUS_ADDRESS && !process.env.XDG_RUNTIME_DIR) return;
    const child = hold("gnome-session-inhibit", gnomeInhibitArgs(pid));
    gnome = (await started(child)) ? child : null;
  };
  const unmute = async (muted: { by: string; outputs: MutedOutput[] }) => {
    for (const output of muted.outputs) {
      if (muted.by === "pactl") await run("pactl", ["set-sink-mute", output.id, "0"], { timeoutMs: 5_000 });
      if (muted.by === "wpctl") await run("wpctl", ["set-mute", output.id, "0"], { timeoutMs: 5_000 });
    }
  };

  return {
    os: "linux",
    async start({ lid }) {
      idleLock = await lock("sleep:idle");
      if (!idleLock) return { ok: false, lidHeld: false, problem: "This computer has no logind (systemd) to keep it awake." };
      lidLock = lid ? await lock("handle-lid-switch") : null;
      await startGnome();
      return { ok: true, lidHeld: alive(lidLock), problem: lid && !lidLock ? "logind did not let Ensemble keep a closed lid awake." : null };
    },
    async check({ lid }) {
      if (!alive(idleLock)) idleLock = await lock("sleep:idle");
      if (lid && !alive(lidLock)) lidLock = await lock("handle-lid-switch");
      if (!idleLock) return "logind stopped holding sleep for Ensemble.";
      return lid && !lidLock ? "logind did not let Ensemble keep a closed lid awake." : null;
    },
    async stop() {
      idleLock?.kill();
      lidLock?.kill();
      gnome?.kill();
      idleLock = lidLock = gnome = null;
    },
    async restoreDefaults() {
      return true;
    },
    async restore(journal) {
      if (journal.muted) await unmute(journal.muted);
      return true;
    },
    restoreScript(journal) {
      const lines = ["#!/bin/sh", "# Written by Ensemble before it muted this computer's sound. The guard runs it if Ensemble stopped without turning it back on."];
      for (const output of journal.muted?.outputs ?? []) {
        if (journal.muted!.by === "pactl") lines.push(`pactl set-sink-mute ${shQuote(output.id)} 0`);
        if (journal.muted!.by === "wpctl") lines.push(`wpctl set-mute ${shQuote(output.id)} 0`);
      }
      return `${lines.join("\n")}\n`;
    },
    async lidReady() {
      return true;
    },
    async lid() {
      const ran = await run("busctl", ["get-property", "org.freedesktop.login1", "/org/freedesktop/login1", "org.freedesktop.login1.Manager", "LidClosed", "Docked"], { timeoutMs: 5_000 });
      if (ran.code !== 0) return { closed: null, docked: null };
      const [closed = null, docked = null] = parseLogindBools(ran.stdout);
      return { closed, docked };
    },
    async battery() {
      return linuxBattery(await supplies());
    },
    async hot() {
      return linuxHot(await zones());
    },
    async mute(record) {
      const using = await muteTool();
      if (using === "pactl") {
        const outputs: MutedOutput[] = [];
        for (const name of parsePactlSinks((await run("pactl", ["list", "short", "sinks"], { timeoutMs: 5_000 })).stdout)) {
          if (/Mute:\s*no/i.test((await run("pactl", ["get-sink-mute", name], { timeoutMs: 5_000 })).stdout)) outputs.push({ id: name, name });
        }
        if (!outputs.length) return { by: "pactl", outputs };
        await record({ by: "pactl", outputs });
        for (const output of outputs) await run("pactl", ["set-sink-mute", output.id, "1"], { timeoutMs: 5_000 });
        return { by: "pactl", outputs };
      }
      if (using === "wpctl") {
        const outputs = parseWpctlSinks((await run("wpctl", ["status"], { timeoutMs: 5_000 })).stdout)
          .filter((sink) => !sink.muted)
          .map((sink) => ({ id: sink.id, name: sink.name }));
        if (!outputs.length) return { by: "wpctl", outputs };
        await record({ by: "wpctl", outputs });
        for (const output of outputs) await run("wpctl", ["set-mute", output.id, "1"], { timeoutMs: 5_000 });
        return { by: "wpctl", outputs };
      }
      return null;
    },
    unmute,
    async sleepNow() {
      await run("systemctl", ["suspend"], { timeoutMs: 10_000 });
    },
    async afterRelease() {
      // logind keeps checking a closed lid and suspends by itself once the inhibitor is gone (unless docked).
    },
  };
}
