import { execFile } from "node:child_process";
import { access, chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Journal } from "./platform.js";

/** A journal on disk that cannot be read: what it recorded is unknown, so safe defaults are put back. */
export const UNREADABLE = "unreadable" as const;

/** How long a hold is trusted without the runtime renewing it. Past this the guard undoes it. */
export const LEASE_MS = 3 * 60_000;

/**
 * The files a hold keeps in `<data>/awake`: `journal.json` (what was changed and how to put it back), `restore.sh`
 * (the same as a script, for the guard on macOS and Linux) and `lease` (until when the runtime vouches for it).
 * Each is written to a temporary file and renamed into place, before the change it records is made.
 */
export class AwakeFiles {
  constructor(readonly dir: string) {}

  get journalPath() {
    return join(this.dir, "journal.json");
  }

  async readJournal(): Promise<Journal | typeof UNREADABLE | null> {
    let text: string;
    try {
      text = await readFile(this.journalPath, "utf8");
    } catch {
      return null;
    }
    try {
      const value = JSON.parse(text) as Journal;
      if (typeof value === "object" && value !== null && value.version === 1) return value;
    } catch {
      // Not JSON: below.
    }
    // Kept aside for a person to look at; the guard's script (restore.sh) stays until the undo has worked.
    await rename(this.journalPath, `${this.journalPath}.unreadable-${Date.now()}`).catch(() => undefined);
    return UNREADABLE;
  }

  /** Adds a change to the journal (and the guard's script), on disk, before the change is made. */
  async record(change: Partial<Journal>, script: (journal: Journal) => string | null, pid = process.pid): Promise<Journal> {
    const read = await this.readJournal();
    const current: Journal = read && read !== UNREADABLE ? read : { version: 1, pid, startedAt: new Date().toISOString(), ...(read === UNREADABLE ? { unknown: true } : {}) };
    const next: Journal = { ...current, ...change, version: 1, pid };
    await this.write("journal.json", `${JSON.stringify(next, null, 2)}\n`, 0o600);
    const text = script(next);
    if (text !== null) await this.write("restore.sh", text, 0o700);
    return next;
  }

  async renewLease(now: number, pid = process.pid): Promise<void> {
    await this.write("lease", `until=${Math.floor((now + LEASE_MS) / 1000)}\npid=${pid}\n`, 0o600);
  }

  /** Runs the guard's own undo script (macOS and Linux), where there is one. True when it ran and succeeded, or there is none. */
  async runRestoreScript(): Promise<boolean> {
    const script = join(this.dir, "restore.sh");
    if (process.platform === "win32" || !(await access(script).then(() => true, () => false))) return true;
    return new Promise((resolve) => execFile("/bin/sh", [script], { timeout: 60_000 }, (error) => resolve(!error)));
  }

  /** Forgets the hold: everything it recorded has been put back. */
  async clear(): Promise<void> {
    await Promise.all(["journal.json", "restore.sh", "lease"].map((name) => rm(join(this.dir, name), { force: true })));
  }

  async write(name: string, text: string, mode: number): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const target = join(this.dir, name);
    const temp = `${target}.${process.pid}.tmp`;
    await writeFile(temp, text, { mode });
    await chmod(temp, mode).catch(() => undefined);
    await rename(temp, target);
  }
}
