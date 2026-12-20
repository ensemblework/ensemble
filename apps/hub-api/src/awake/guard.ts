import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { run } from "./exec.js";
import { guardTaskArgs, WINDOWS_HELPER } from "./windows.js";

/**
 * The guard: a small check the system itself runs (a LaunchAgent every minute on macOS, a systemd user timer
 * every minute on Linux, a Task Scheduler task at sign-in on Windows). It does nothing unless a hold's lease has
 * lapsed with its changes still recorded, that is, Ensemble stopped without undoing them; then it undoes them.
 */
export const GUARD_SCRIPT = `#!/bin/sh
# Ensemble keep-awake guard. Does nothing unless Ensemble changed this computer's sleep or sound and then stopped
# renewing its lease (it quit or crashed while holding). Then it runs restore.sh, which undoes those changes.
dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 0
[ -f "$dir/restore.sh" ] || exit 0
until=0
if [ -f "$dir/lease" ]; then until=$(sed -n 's/^until=\\([0-9][0-9]*\\)$/\\1/p' "$dir/lease" | head -n 1); fi
now=$(date +%s)
[ "\${until:-0}" -gt "$now" ] && exit 0
if /bin/sh "$dir/restore.sh"; then rm -f "$dir/restore.sh" "$dir/lease" "$dir/journal.json"; fi
exit 0
`;

/** The testing channel keeps its own data folder, so its guard is a second one, never the same job. */
function suffix(dir: string): string {
  return basename(dirname(dir)).includes("testing") ? ".testing" : "";
}

export function guardNames(dir: string) {
  const s = suffix(dir);
  return {
    label: `com.ensemblework.awake-guard${s}`,
    unit: `ensemble-awake-guard${s ? "-testing" : ""}`,
    task: `Ensemble Keep Awake Guard${s ? " (testing)" : ""}`,
  };
}

function xml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function guardPlist(input: { label: string; script: string }): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xml(input.label)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>${xml(input.script)}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>StartInterval</key>
  <integer>60</integer>
  <key>ProcessType</key>
  <string>Background</string>
</dict>
</plist>
`;
}

export function guardUnits(input: { unit: string; script: string }): { service: string; timer: string } {
  const quoted = input.script.includes(" ") ? `"${input.script.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"` : input.script;
  return {
    service: `[Unit]
Description=Ensemble keep-awake guard: undoes Ensemble's sleep and sound changes if it stopped without doing so

[Service]
Type=oneshot
ExecStart=/bin/sh ${quoted}
`,
    timer: `[Unit]
Description=Run the Ensemble keep-awake guard every minute

[Timer]
OnStartupSec=1min
OnUnitActiveSec=1min

[Install]
WantedBy=timers.target
`,
  };
}

async function writeIfChanged(path: string, text: string, mode = 0o644): Promise<boolean> {
  const current = await readFile(path, "utf8").catch(() => null);
  if (current === text) return false;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text, { mode });
  return true;
}

/** Puts the guard in place (once). True when it is there; a computer without the service manager returns false. */
export async function installGuard(input: { dir: string; platform: NodeJS.Platform; home?: string }): Promise<boolean> {
  const home = input.home ?? homedir();
  const names = guardNames(input.dir);
  if (input.platform === "win32") {
    await writeIfChanged(join(input.dir, "helper.ps1"), WINDOWS_HELPER);
    if ((await run("schtasks.exe", ["/Query", "/TN", names.task], { timeoutMs: 15_000 })).code === 0) return true;
    return (await run("schtasks.exe", guardTaskArgs({ name: names.task, script: join(input.dir, "helper.ps1") }), { timeoutMs: 15_000 })).code === 0;
  }
  const script = join(input.dir, "guard.sh");
  await writeIfChanged(script, GUARD_SCRIPT, 0o700);
  if (input.platform === "darwin") {
    const plist = join(home, "Library", "LaunchAgents", `${names.label}.plist`);
    const changed = await writeIfChanged(plist, guardPlist({ label: names.label, script }));
    const domain = `gui/${process.getuid?.() ?? ""}`;
    const loaded = (await run("/bin/launchctl", ["print", `${domain}/${names.label}`], { timeoutMs: 10_000 })).code === 0;
    if (loaded && !changed) return true;
    if (loaded) await run("/bin/launchctl", ["bootout", `${domain}/${names.label}`], { timeoutMs: 10_000 });
    return (await run("/bin/launchctl", ["bootstrap", domain, plist], { timeoutMs: 10_000 })).code === 0;
  }
  if (input.platform === "linux") {
    const units = guardUnits({ unit: names.unit, script });
    const base = join(process.env.XDG_CONFIG_HOME?.trim() || join(home, ".config"), "systemd", "user");
    const service = await writeIfChanged(join(base, `${names.unit}.service`), units.service);
    const timer = await writeIfChanged(join(base, `${names.unit}.timer`), units.timer);
    const changed = service || timer;
    if (changed) await run("systemctl", ["--user", "daemon-reload"], { timeoutMs: 15_000 });
    return (await run("systemctl", ["--user", "enable", "--now", `${names.unit}.timer`], { timeoutMs: 15_000 })).code === 0;
  }
  return false;
}

/** Takes the guard away again (keep awake switched off, nothing recorded). */
export async function removeGuard(input: { dir: string; platform: NodeJS.Platform; home?: string }): Promise<void> {
  const home = input.home ?? homedir();
  const names = guardNames(input.dir);
  if (input.platform === "win32") {
    await run("schtasks.exe", ["/Delete", "/TN", names.task, "/F"], { timeoutMs: 15_000 });
    return;
  }
  if (input.platform === "darwin") {
    const plist = join(home, "Library", "LaunchAgents", `${names.label}.plist`);
    await run("/bin/launchctl", ["bootout", `gui/${process.getuid?.() ?? ""}/${names.label}`], { timeoutMs: 10_000 });
    await rm(plist, { force: true });
  }
  if (input.platform === "linux") {
    const base = join(process.env.XDG_CONFIG_HOME?.trim() || join(home, ".config"), "systemd", "user");
    await run("systemctl", ["--user", "disable", "--now", `${names.unit}.timer`], { timeoutMs: 15_000 });
    await rm(join(base, `${names.unit}.service`), { force: true });
    await rm(join(base, `${names.unit}.timer`), { force: true });
    await run("systemctl", ["--user", "daemon-reload"], { timeoutMs: 15_000 });
  }
  await rm(join(input.dir, "guard.sh"), { force: true });
}
