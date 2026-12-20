import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** The Ensemble app's tray read the runtime this recently: the CLI's helper stays away. */
const APP_TRAY_MS = 15_000;
let appTrayAt = 0;

/** The app's tray reads `GET /api/desktop/awake` every few seconds with `x-ensemble-tray: desktop`. */
export function noteTray(header: unknown): void {
  if (header === "desktop") appTrayAt = Date.now();
}

export function appTrayShowing(now = Date.now()): boolean {
  return now - appTrayAt < APP_TRAY_MS;
}

/** The variables a tray icon needs to reach the person's desktop, or null on a computer without one (a server, SSH). */
export function desktopSession(input: { platform: NodeJS.Platform; env: NodeJS.ProcessEnv; userEnvironment?: () => string; managerName?: () => string }): NodeJS.ProcessEnv | null {
  if (input.platform === "win32") return {};
  if (input.platform === "darwin") {
    try {
      const read = input.managerName ?? (() => execFileSync("/bin/launchctl", ["managername"], { encoding: "utf8", timeout: 5_000 }));
      return read().trim() === "Aqua" ? {} : null;
    } catch {
      return null;
    }
  }
  if (input.platform !== "linux") return null;
  if (input.env.WAYLAND_DISPLAY || input.env.DISPLAY) return {};
  // A login service can start before the desktop session; the session puts its display in systemd's user environment.
  let text = "";
  try {
    const read = input.userEnvironment ?? (() => execFileSync("systemctl", ["--user", "show-environment"], { encoding: "utf8", timeout: 5_000 }));
    text = read();
  } catch {
    return null;
  }
  const found: NodeJS.ProcessEnv = {};
  for (const line of text.split("\n")) {
    const match = /^(WAYLAND_DISPLAY|DISPLAY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|XDG_CURRENT_DESKTOP)=(.*)$/.exec(line.trim());
    if (match) found[match[1]!] = match[2];
  }
  return found.WAYLAND_DISPLAY || found.DISPLAY ? found : null;
}

/** The helper sits beside the sidecar's Node (`sidecar/bin/ensemble-tray`), only in the CLI's package. */
export function trayHelperPath(execPath = process.execPath, platform = process.platform): string {
  return join(dirname(execPath), "bin", platform === "win32" ? "ensemble-tray.exe" : "ensemble-tray");
}

/** Where "Open Ensemble" goes: the web app of this runtime's channel. */
export function webAppAddress(appDataDir: string): string {
  return basename(appDataDir).includes("testing") ? "https://test.ensemblework.com/today" : "https://app.ensemblework.com/today";
}

/**
 * A CLI runtime in a desktop session shows the CLI's tray icon while the Ensemble app's own tray is not there:
 * it starts the helper, starts it again after the app quits, and never after the person hid it.
 */
export function startTrayHelper(input: { appDataDir: string; wanted: () => boolean; log: (message: string) => void }): () => void {
  const helper = trayHelperPath();
  if (process.env.ENSEMBLE_RUNTIME_OWNER !== "cli" || process.env.ENSEMBLE_TRAY === "off" || !existsSync(helper)) return () => {};
  const discovery = process.env.ENSEMBLE_DISCOVERY_FILE?.trim() || join(input.appDataDir, "api.json");
  let child: ChildProcess | null = null;
  let hidden = false;
  let wasWanted = true;
  const check = () => {
    // `ensemble awake tray off|on`: off takes the icon away; on again also brings back one hidden from its menu.
    const wanted = input.wanted();
    if (wanted && !wasWanted) hidden = false;
    wasWanted = wanted;
    if (!wanted) {
      child?.kill();
      return;
    }
    if (child || hidden || appTrayShowing()) return;
    const session = desktopSession({ platform: process.platform, env: process.env });
    if (!session) return;
    const started = spawn(helper, ["--discovery", discovery, "--open", webAppAddress(input.appDataDir), "--parent", String(process.pid)], {
      env: { ...process.env, ...session },
      stdio: "ignore",
      windowsHide: true,
    });
    child = started;
    started.on("error", (error) => {
      input.log(`the tray icon could not start: ${error.message}`);
      hidden = true;
    });
    started.on("exit", (code) => {
      if (child === started) child = null;
      // 0: the person chose "Hide this icon"; 4, or a failure to load: no tray on this desktop. Neither is retried.
      // 3 (the app's tray took over) and a kill (`tray off`) leave it to the next check.
      if (code === 0 || (code !== 3 && code !== null)) hidden = true;
    });
  };
  // A moment first, so an app that is opening with this runtime can say its tray is there.
  const first = setTimeout(check, 10_000);
  // Every 5 seconds is cheap (no process starts unless one is due), and `tray off` takes effect at once.
  const timer = setInterval(check, 5_000);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
    child?.kill();
    child = null;
  };
}
