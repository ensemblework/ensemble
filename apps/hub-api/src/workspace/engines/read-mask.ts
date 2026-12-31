/**
 * A read-deny around Codex, GitHub Copilot and Cursor on Linux (docs/24 §3, "Keys closed to the agents' own tools").
 *
 * Those agents' own sandboxes limit writes only: a program they start, a script they write, Codex's commands it counts as
 * safe and Cursor's own grep never reach Ensemble's judge, so nothing kept them out of `~/.ssh` or Ensemble's data. With
 * the run's sandbox on, Ensemble now starts the agent itself inside a thin Linux sandbox that hides those places and
 * nothing else: the rest of the computer, the network, the agent's own sign-in and its own sandbox work as before.
 * - bubblewrap: the whole system is mounted back as it is, and each closed folder is covered by an empty one (a closed
 *   file by an empty device). The agent's own sandbox, bubblewrap or Landlock, nests inside.
 * - Landlock (where bubblewrap is blocked, as on Ubuntu 24.04): Landlock only grants, so everything is granted except the
 *   closed places, by walking from `/` down to each one and granting its siblings.
 * Soft by design: when the wrapper cannot start on this computer (checked once), the agent starts as before and the run
 * records why. macOS cannot nest one Seatbelt sandbox in another, and Windows keeps these agents' sign-ins in the
 * account's own credential store, so both start the agent as before (#482).
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { posix } from "node:path";
import { ensembleDataDenies } from "../data-denies.js";
import { SECRET_PATHS } from "../guard.js";
import { linuxSandbox } from "../sandbox/spawn.js";
import type { LinuxBackend } from "../sandbox/linux.js";

const { isAbsolute, join, relative } = posix;

export type MaskedEngine = "codex" | "copilot" | "cursor";

/** Each agent's own sign-in among the closed places: the agent reads it to reach its model, so it stays open to that agent alone. */
const OWN_SIGN_IN: Record<MaskedEngine, string[]> = {
  codex: [".codex/auth.json"],
  // Copilot signs in with the GitHub CLI's account when it has no token of its own.
  copilot: [".config/gh"],
  cursor: [],
};

type Fs = {
  exists: (path: string) => boolean;
  isDirectory: (path: string) => boolean;
  list: (path: string) => string[];
  real: (path: string) => string;
};

const DISK: Fs = {
  exists: existsSync,
  isDirectory: (path) => {
    try {
      return statSync(path).isDirectory();
    } catch {
      return false;
    }
  },
  list: (path) => {
    try {
      return readdirSync(path);
    } catch {
      return [];
    }
  },
  real: (path) => {
    try {
      return realpathSync(path);
    } catch {
      return path;
    }
  },
};

function covers(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * The places closed to the agent: keys, sign-ins and browser data in the home folder, and Ensemble's own data, less the
 * agent's own sign-in and anything that holds the run's folder or Ensemble's helper scripts (the agent works and starts them there).
 */
export function maskedPaths(engine: MaskedEngine, options: { home?: string; keep?: string[]; denies?: string[]; fs?: Fs } = {}): string[] {
  const fs = options.fs ?? DISK;
  const home = options.home ?? homedir();
  const own = OWN_SIGN_IN[engine].map((name) => join(home, name));
  const keep = (options.keep ?? []).map((path) => fs.real(path));
  const listed = [...SECRET_PATHS.map((name) => join(home, name)), ...(options.denies ?? ensembleDataDenies({ home }))];
  const closed = new Set<string>();
  for (const path of listed) {
    if (own.some((mine) => covers(mine, path) || covers(path, mine))) continue;
    if (!fs.exists(path)) continue;
    const real = fs.real(path);
    if (keep.some((kept) => covers(real, kept))) continue;
    closed.add(real);
  }
  // A closed place inside another closed place is already covered.
  return [...closed].filter((path) => ![...closed].some((other) => other !== path && covers(other, path))).sort();
}

/** bubblewrap: the system as it is, with every closed place covered. */
export function bubblewrapMask(bwrap: string, closed: string[], program: string, args: string[], fs: Fs = DISK): { program: string; args: string[] } {
  // No --new-session: the agent stays in Ensemble's process group, so stopping the run stops it.
  const out = ["--dev-bind", "/", "/", "--die-with-parent"];
  for (const path of closed) {
    if (fs.isDirectory(path)) out.push("--tmpfs", path);
    else out.push("--ro-bind", "/dev/null", path);
  }
  out.push("--", program, ...args);
  return { program: bwrap, args: out };
}

/**
 * Landlock grants only: everything but the closed places, found by walking from `/` down to each closed place and granting
 * the siblings on the way. A folder on the way stays ungranted itself, so a new file made directly in it later (in the home
 * folder, say) cannot be read back; the agent's work folder and its own folders are granted whole.
 */
export function landlockGrants(closed: string[], fs: Fs = DISK, root = "/"): string[] {
  const grants: string[] = [];
  const walk = (folder: string) => {
    for (const name of fs.list(folder).sort()) {
      const path = join(folder, name);
      if (closed.includes(path)) continue;
      // A link (Fedora Atomic's /home to /var/home) would grant its target whole: the target is walked where it really is.
      const real = fs.real(path);
      if (real !== path && closed.some((deny) => covers(real, deny))) continue;
      if (closed.some((deny) => covers(path, deny)) && fs.isDirectory(path)) walk(path);
      else grants.push(path);
    }
  };
  if (closed.length) walk(root);
  return grants;
}

export function landrunMask(landrun: string, closed: string[], program: string, args: string[], env: NodeJS.ProcessEnv, fs: Fs = DISK): { program: string; args: string[] } {
  const out = ["--best-effort", "--ignore-missing", "--log-level", "error", "--unrestricted-network"];
  for (const path of landlockGrants(closed, fs)) {
    if (path.includes(",")) continue;
    out.push("--rwx", path);
  }
  for (const key of Object.keys(env)) if (env[key] !== undefined) out.push("--env", key);
  out.push("--", program, ...args);
  return { program: landrun, args: out };
}

/** Whether the wrapper starts on this computer, checked once per backend. */
const works = new Map<string, string | null>();

function probe(backend: LinuxBackend, wrap: (program: string, args: string[]) => { program: string; args: string[] }): string | null {
  const key = backend.backend === "bubblewrap" ? `bwrap:${backend.bwrap}` : backend.backend === "landlock" ? `landrun:${backend.landrun}` : "none";
  if (works.has(key)) return works.get(key)!;
  const shell = existsSync("/bin/sh") ? "/bin/sh" : "/usr/bin/sh";
  const test = wrap(shell, ["-c", "exit 0"]);
  const result = spawnSync(test.program, test.args, { stdio: "ignore", timeout: 8_000, env: { PATH: "/usr/bin:/bin" } });
  const why = result.status === 0 ? null : `the ${backend.backend} wrapper did not start here${result.error ? ` (${result.error.message})` : ""}`;
  works.set(key, why);
  return why;
}

export function resetMaskProbeForTests(): void {
  works.clear();
}

export type MaskedLaunch = { program: string; args: string[]; masked: boolean; why?: string };

/**
 * How to start the agent: inside the read-deny when the run's sandbox is on and this is Linux, otherwise as given. `keep`
 * names what the agent must reach (the run's folder, Ensemble's helper scripts).
 */
export function maskedLaunch(
  input: { engine: MaskedEngine; sandboxed: boolean; program: string; args: string[]; env: NodeJS.ProcessEnv; keep: string[] },
  options: { platform?: string; backend?: LinuxBackend | null; home?: string; denies?: string[]; fs?: Fs; probe?: boolean } = {},
): MaskedLaunch {
  const plain = { program: input.program, args: input.args, masked: false };
  if (!input.sandboxed || (options.platform ?? process.platform) !== "linux") return plain;
  const backend = options.backend === undefined ? linuxSandbox() : options.backend;
  if (!backend || backend.backend === "none") return { ...plain, why: backend?.reason ?? "this computer has no Linux sandbox" };
  const fs = options.fs ?? DISK;
  const closed = maskedPaths(input.engine, { home: options.home, keep: input.keep, denies: options.denies, fs });
  if (!closed.length) return plain;
  const wrap = (program: string, args: string[]) =>
    backend.backend === "bubblewrap" ? bubblewrapMask(backend.bwrap, closed, program, args, fs) : landrunMask(backend.landrun, closed, program, args, input.env, fs);
  if (options.probe !== false) {
    const why = probe(backend, wrap);
    if (why) return { ...plain, why };
  }
  return { ...wrap(input.program, input.args), masked: true };
}

/** Start-up for an agent the read-deny covers: where it applies, the launch and a line on the run's record. */
export function engineLaunch(
  ctx: { sandboxed: boolean; root: string; event?: (kind: string, data: Record<string, unknown>) => unknown },
  engine: MaskedEngine,
  program: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  keep: string[] = [],
): MaskedLaunch {
  const launch = maskedLaunch({ engine, sandboxed: ctx.sandboxed, program, args, env, keep: [ctx.root, ...keep] });
  if (ctx.sandboxed && process.platform === "linux") {
    void Promise.resolve(ctx.event?.("engine_read_mask", launch.masked ? { engine, masked: true } : { engine, masked: false, why: launch.why ?? null })).catch(() => undefined);
  }
  return launch;
}
