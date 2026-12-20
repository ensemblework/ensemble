import { execFile, spawn, type ChildProcess } from "node:child_process";

export type Ran = { code: number; stdout: string; stderr: string };

/** Runs a program without a shell. Never throws: a missing program or a timeout comes back as a non-zero code. */
export function run(command: string, args: string[], options: { timeoutMs?: number; input?: string } = {}): Promise<Ran> {
  return new Promise((resolve) => {
    const child = execFile(
      command,
      args,
      { timeout: options.timeoutMs ?? 15_000, maxBuffer: 2_000_000, windowsHide: true, encoding: "utf8" },
      (error, stdout, stderr) => {
        const code = error ? (typeof (error as { code?: unknown }).code === "number" ? ((error as { code: number }).code) : 127) : 0;
        resolve({ code, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      },
    );
    if (options.input !== undefined) child.stdin?.end(options.input);
  });
}

/** Starts a process that holds something for as long as it lives (an inhibitor, an assertion). */
export function hold(command: string, args: string[]): ChildProcess {
  const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
  child.stderr?.setEncoding("utf8");
  child.on("error", () => undefined);
  return child;
}

/** Quotes a value for a POSIX shell script. */
export function shQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** Waits until a held process has started (or failed), so a missing program is noticed now, not later. */
export function started(child: ChildProcess, settleMs = 600): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => finish(child.exitCode === null && !child.killed), settleMs);
    child.once("error", () => finish(false));
    child.once("exit", () => finish(false));
  });
}
