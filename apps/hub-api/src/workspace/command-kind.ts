/**
 * What an "Allow for this run" answer covers. The person allowed one command; the same program doing
 * the same thing with other arguments is not asked about again in that run, as Claude Code's
 * `Bash(npm run build:*)` rules work: `python3 <script>` with any query, `npm run build` with any
 * flags, `git commit` with any message. Anything that does something else asks again. docs/30 §10.
 */
import { statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { expandWord, parseShell } from "./shell-parse.js";

/** Programs whose first operand is the script they run. */
const INTERPRETERS = new Set(["python", "python3", "python2", "py", "pypy", "pypy3", "node", "nodejs", "tsx", "ts-node", "ruby", "perl", "php", "bash", "sh", "zsh", "dash", "fish", "ksh", "pwsh", "lua", "Rscript", "julia"]);
/** Programs whose first operand is a package or tool and the second what it does (`npx playwright test`). */
const RUNNERS = new Set(["npx", "pnpx", "bunx", "uvx"]);
/** Operands that name the real action in the one after them (`npm run build`, `docker compose up`, `uv run x.py`). */
const VERBS = new Set(["run", "exec", "x", "dlx", "compose"]);
/** Programs that reach another computer: each connection is its own question. */
const REMOTE = new Set(["ssh", "scp", "sftp", "rsync", "nc", "ncat", "netcat", "telnet", "mosh"]);
/**
 * Programs that run another program given after them: what they run decides, so only the very same
 * command is covered (`sudo bash x.sh` does not cover `sudo bash -c …`).
 */
const WRAPPERS = new Set([
  "sudo", "doas", "su", "pkexec", "runuser", "env", "nohup", "nice", "ionice", "timeout", "time", "stdbuf", "setsid", "taskset", "chrt",
  "flock", "watch", "exec", "command", "builtin", "eval", "source", ".", "xargs", "parallel", "chroot", "unshare", "nsenter", "firejail",
  "bwrap", "strace", "ltrace", "gdb", "valgrind", "caffeinate", "systemd-run", "dbus-run-session", "script", "unbuffer", "busybox", "toybox",
  "fakeroot", "proot", "entr", "nodemon", "concurrently", "cross-env", "dotenv", "wsl", "cmd",
]);
/** Programs that run commands inside a container or a cluster; their verbs that do are covered only as the very same command. */
const CONTAINERS = new Set(["docker", "podman", "nerdctl", "kubectl", "oc", "lxc", "incus", "vagrant", "multipass"]);
const RUNS_INSIDE = new Set(["run", "exec", "create", "debug", "attach", "cp", "ssh", "shell"]);
/** Options that make a search run or delete what it finds. */
const FIND_ACTIONS: Record<string, RegExp> = { find: /^-(exec|execdir|ok|okdir|delete|fprint0?|fprintf|fls)$/, fd: /^(-x|-X|--exec|--exec-batch)$/ };
const EXPANDS = /\$|`/;

const isFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** One program's kind; "" for a `cd`, which only sets the folder later words resolve in. */
function segmentKind(argv: string[], cwd: string): string | null {
  const [program, ...args] = argv;
  if (!program || EXPANDS.test(program)) return null;
  const name = basename(program).replace(/\.exe$/i, "");
  if (REMOTE.has(name) || WRAPPERS.has(name)) return null;
  if (name === "cd" || name === "pushd" || name === "popd") return "";
  if (FIND_ACTIONS[name] && args.some((arg) => FIND_ACTIONS[name]!.test(arg))) return null;
  if (CONTAINERS.has(name) && args.some((arg) => RUNS_INSIDE.has(arg))) return null;
  if (INTERPRETERS.has(name)) {
    // `python3 -m pytest …` is the module; inline code (`-c`, `-e`) is never covered.
    if (args[0] === "-m" && args[1] && !EXPANDS.test(args[1])) return `${name} -m ${args[1]}`;
    for (const arg of args) {
      if (/^-(c|e|p|m|-eval|-print|Command)$/.test(arg)) return null;
      if (arg.startsWith("-")) continue;
      if (EXPANDS.test(arg)) return null;
      const path = resolve(cwd, expandWord(arg));
      return isFile(path) ? `${name} ${path}` : null;
    }
    return null;
  }
  // A program named by its path is that file, not any program of its name.
  const shown = /[\\/]/.test(program) ? resolve(cwd, expandWord(program)) : name;
  const operands: string[] = [];
  for (const [at, arg] of args.entries()) {
    if (arg.startsWith("-")) {
      // An option before what the program does (`git -C x …`, `rm -rf x`): only the very same command is covered.
      if (!operands.length) return null;
      continue;
    }
    if (EXPANDS.test(arg)) return null;
    // A runner's program (`uv run python x.py`, `npx tsx x.ts`, `npm exec -- node -e …`) is judged as that program.
    const runs = (RUNNERS.has(name) && !operands.length) || (operands.length === 1 && VERBS.has(operands[0]!));
    if (runs && (INTERPRETERS.has(arg) || WRAPPERS.has(arg) || RUNNERS.has(arg) || REMOTE.has(arg) || CONTAINERS.has(arg))) {
      const inner = segmentKind(args.slice(at), cwd);
      return inner ? [shown, ...operands, inner].join(" ") : null;
    }
    operands.push(arg);
    if (operands.length >= (RUNNERS.has(name) || VERBS.has(operands[0]!) ? 2 : 1)) break;
  }
  return operands.length ? [shown, ...operands].join(" ") : null;
}

/**
 * The command's kind, or null when only the very same command is covered (inline code, a variable, another computer, a
 * command the shell may read otherwise than its parse: shell-parse.ts `unsure`).
 */
export function commandKind(command: string, root: string): string | null {
  const parsed = parseShell(command, root);
  // A `VAR=value` alone (`PATH=.; ls`) changes what the rest runs as much as one in front of a program.
  if (parsed.some((segment) => segment.assigned || segment.unsure)) return null;
  const segments = parsed.filter((segment) => segment.argv.length);
  if (!segments.length) return null;
  const kinds: string[] = [];
  for (const segment of segments) {
    // A program that may run in more than one folder (`cd x; python3 a.py`) has a kind only when it is the same in each.
    const each = new Set((segment.cwds ?? [segment.cwd]).map((cwd) => segmentKind(segment.argv, cwd)));
    const kind = each.size === 1 ? [...each][0]! : null;
    if (kind === null) return null;
    if (kind) kinds.push(kind);
  }
  return kinds.length ? kinds.join(" && ") : null;
}

/** A web address's kind: its site. */
export function urlKind(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}
