/**
 * Judging a tool call from another coding agent (Claude Code, and later ACP
 * agents) by the run's own rules: the mode (Ask, Review only, Run unattended),
 * folder trust, the sandbox's outside-path rule, the person's git choice and the
 * internet setting. The same rules Ensemble's own agent follows
 * (`tools.ts`, `trust.ts`); this only translates the other agent's tool names.
 *
 * The hard floor comes first: a command on its list of dangerous commands
 * (device-tools/dangerous.ts) is refused whatever the mode.
 *
 * A refusal goes back to that agent as the tool's answer, with a reason, so
 * it carries on (no run is ended because one call was refused). Anything that
 * needs the person becomes a Needs me card, answerable from the app, the web,
 * the phone or `ensemble needs`.
 */
import { readFileSync } from "node:fs";
import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { ASKPASS_OFF_LIMITS, checkGit, expandHome, gitCommand, GuardError, harmlessPath, inAskpass, isNeverProgram, isRemoteProgram, NETWORK_DEVICE, OTHER_ENVIRONMENTS, outsideRefusal, protectedPaths, shellPath, showsEnvironments, within } from "../guard.js";
import { gitSubcommand } from "../clone.js";
import { ghSandboxRefusal, runTrustedGh } from "../git-gate.js";
import { pushWithSignIn } from "../publish.js";
import { githubApiToken } from "../../lib/git-auth.js";
import { atEachPlace, braceExpand, everyValue, knownValues, MAX_COMMAND, parseShell } from "../shell-parse.js";
import { dataVolumeAlias, withinAnyCase } from "../path-case.js";
import { followedWords, linkTargets, searchedWords, searchProgram } from "./search-words.js";
import {
  fileOperands,
  programOpensFiles,
  allowOrRefuse,
  askPerson,
  assignedValues,
  attachedValues,
  cloneForAgent,
  ESCAPE_TOOL,
  floorReads,
  floorRefusal,
  gate,
  granted,
  outsideArgs,
  outsideFloor,
  optionGlobRefusal,
  outsidePath,
  plainArgs,
  quietArgs,
  realOutside,
  RUN_RULE_SOURCE,
  RUN_TOOL_GROUP,
  runSkillRead,
  segmentReadsOnly,
  unseenMessage,
  unseenPath,
  valuedProgram,
  valuedSegment,
  withListings,
  WRITE_TOOL,
  type JobContext,
} from "../tools.js";
import { gitChange, gitWrites } from "../git-read.js";
import { autoPickAnswer, autoPickNote } from "../ask-timers.js";
import { askInSlices, resumeAsk, type SlicedAnswer } from "./ask-slices.js";
import type { ShellSegment } from "../shell-parse.js";
import { dangerousCommand, dangerousMessage } from "../../device-tools/dangerous.js";
import { inSkillFolder, skillRootsHere, skillScript } from "./skills.js";
import { inAgentState } from "./agent-state.js";

/** `signal` aborts when the agent stops waiting for this answer (its call timed out or was cancelled): a question it asked is withdrawn. */
export type EngineCall = {
  tool: string;
  input: Record<string, unknown>;
  signal?: AbortSignal;
  /** `ask_person` of an agent with its own MCP time limit: answer within this long, else hold the card for its next call (engines/ask-slices.ts). */
  sliceMs?: number;
  /** That next call: the card it is waiting on. */
  waitingFor?: string;
};
/** `note`: said to the agent with an allow, such as that nobody answered its question and Ensemble picked (workspace/ask-timers.ts). */
export type EngineAnswer = {
  decision: "allow" | "deny";
  message?: string;
  updatedInput?: Record<string, unknown>;
  note?: string;
  /** Nobody has answered yet and the card stays open: the agent calls again with this to keep waiting (a `deny` to anything else). */
  waitingFor?: string;
  /** The question a sliced answer is to (its call may carry only `waitingFor`). */
  question?: string;
};

/**
 * Ensemble's own tools on the run's MCP server that touch nothing outside Ensemble, passed without a
 * prompt: `ask_person` (the question itself is judged when it asks, as AskUserQuestion), the run's own
 * result and evidence (a file it attaches is judged there, as a read: evidence/run-tools.ts), the
 * person's own board in Chat only (/api/engine/tool refuses other runs), and a saved secret used by
 * reference, where the owner's allowed destinations and the run's scope decide (credentials/secret-http.ts).
 * The run's browser and capture tools follow its mode, like any MCP tool.
 */
/**
 * The run's own Ensemble tools that pass without a prompt; ensemble_act and ensemble_app_call change things and are
 * asked about like a command. ensemble_find_skill and ensemble_load_skill read skills on this computer (workspace/run-skills.ts).
 * web_search, web_read and web_map only read the public web, in this computer's own browser,
 * and refuse by themselves when the run has the internet off (its browser operation is loopback-only). A team lead's
 * run tools start its roles' threads, which the person turned on with the team and which ask for their own calls in
 * the lead's mode or a narrower one (roles/team-run.ts).
 */
export const ENSEMBLE_OWN_TOOLS = ["ask_person", "report_result", "attach_evidence", "ensemble_list_tasks", "ensemble_search", "ensemble_create_task", "ensemble_context", "ensemble_actions", "ensemble_apps", "ensemble_find_skill", "ensemble_load_skill", "secret_http", "web_search", "web_read", "web_map", "ensemble_delegate", "ensemble_message_role", "ensemble_team", "ensemble_answer_role"] as const;

const ALLOW: EngineAnswer = { decision: "allow" };
const READS = new Set(["Read", "Glob", "Grep", "LS", "NotebookRead"]);
/** Reads that go through everything under a folder. */
const SEARCHES = new Set(["Grep", "Glob"]);
const WRITES = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const SHELLS = new Set(["Bash", "PowerShell"]);
/** Bookkeeping tools that touch nothing outside the agent itself. */
export const HARMLESS: ReadonlySet<string> = new Set([
  "TodoWrite", "TodoRead", "Task", "Agent", "ExitPlanMode", "BashOutput", "KillShell", "KillBash", "Skill", "SlashCommand", "ToolSearch",
  "ListMcpResourcesTool", "ReadMcpResourceTool",
  ...ENSEMBLE_OWN_TOOLS.map((name) => `mcp__ensemble__${name}`),
]);

/**
 * Whether the OS sandbox the command runs in closes keys, sign-ins and Ensemble's data to reads: Claude Code's sandbox
 * (its settings' `denyRead`) and the one Ensemble runs its own commands in (sandbox/spawn.ts). Codex's, Copilot's and
 * Cursor's sandboxes limit writes only, so a read there is held by this judge alone.
 */
function sandboxClosesReads(ctx: JobContext, unsandboxed: boolean): boolean {
  return ctx.sandboxed && !unsandboxed && (ctx.job.provider === "claude-code" || ctx.ownCommands === true);
}

const str = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);

/** A file tool's path from `root`, `~` expanded and every `..` kept: a link before it decides where it leads (`realOutside`). */
const toolPath = (root: string, path: string): string => {
  const expanded = expandHome(path);
  return isAbsolute(expanded) ? expanded : `${root}${sep}${expanded}`;
};

function refused(result: { result: unknown } | null): EngineAnswer {
  if (!result) return ALLOW;
  const body = result.result as { error?: string; note?: string } | undefined;
  return { decision: "deny", message: [body?.error, body?.note].filter(Boolean).join(" ") || "Not allowed in this run." };
}

/** A path outside the folder: the hard floor first, then the mode (`outsidePath`). `asked`: the person was just asked about it. */
async function outside(ctx: JobContext, path: string, write: boolean, options: { command?: string; withdrawn?: AbortSignal } = {}): Promise<EngineAnswer & { asked?: boolean }> {
  const real = await realOutside(path);
  if (harmlessPath(real) || harmlessPath(path)) return ALLOW;
  // The agents' own skill folders are read in every mode, as the agent reads them when it loads a skill; so are the skills
  // this run was given (some in Ensemble's data, which the floor shuts otherwise).
  if (!write && ((inSkillFolder(real) && !outsideRefusal(real, false)) || runSkillRead(ctx, real))) return ALLOW;
  // The run's own agent's state for its own session, like its temporary folder: read anywhere in it, written only in its
  // scratch (Copilot's session-state files, Claude Code's folder for the session), and each write kept with the run's outside changes.
  if (inAgentState(ctx, real, write) && !(await floorRefusal(real, write))) {
    if (write) await ctx.event("outside", { action: "outside", path: real, zone: "agent-state" });
    return ALLOW;
  }
  const verdict = await outsidePath(ctx, real, write, options);
  return verdict.held ? { ...refused(verdict.held), asked: verdict.asked } : { decision: "allow", asked: verdict.asked };
}

/** Every path a file tool's input names: its own fields, and `paths` (GitHub Copilot's searches, a patch's files). */
export function pathsOf(input: Record<string, unknown>): string[] {
  const many = Array.isArray(input.paths) ? input.paths : [input.paths];
  return [str(input.file_path), str(input.path), str(input.notebook_path), str(input.filePath), ...many.map(str)].filter((value): value is string => Boolean(value));
}

/** At most this many places outside the folder for one Glob, where each may need its own question. */
export const MAX_SEARCH_PLACES = 4;
/** At most this many folders outside the folder for one Grep. */
export const MAX_GREP_PLACES = 8;

/**
 * Where a Glob looks, from each folder it names or else `root` (`globRoots`). Null when its pattern cannot be judged:
 * too many brace words, or, with `capped` (a judge that may ask about each place), more than `MAX_SEARCH_PLACES` places
 * outside `root` (`{/opt/a,…,/opt/z}/*` would otherwise ask once for each). The folders it names are not among them.
 */
export function searchRoots(root: string, named: string[], pattern: unknown, capped = true): string[] | null {
  const roots = new Set<string>();
  for (const base of named.length ? named.map((path) => toolPath(root, path)) : [root]) {
    const found = globRoots(pattern, base);
    if (!found) return null;
    for (const one of found) roots.add(one);
  }
  const home = resolve(root);
  if (capped && [...roots].filter((one) => !within(home, resolve(one))).length > MAX_SEARCH_PLACES) return null;
  return [...roots];
}

/** A glob's part that matches more than one name: a wildcard, a set, or braces left after expansion. */
const WILD_PART = /[*?[{]/;

/** Said when a Grep names more folders outside the run's than Ensemble asks about at once. */
const GREP_TOO_WIDE = `This search names more than ${MAX_GREP_PLACES} folders outside the run's folder, more than Ensemble asks about at once. Search fewer folders at a time.`;

/** Said when a glob looks in more places than Ensemble judges at once. */
export const GLOB_TOO_WIDE = "This pattern looks in more places than Ensemble judges at once. Use a simpler pattern, or search fewer folders at a time.";

/**
 * The folders a glob looks in, from `base` (the folder the tool searches, a full path): one for each of its brace lists'
 * words (`{src,~/.ssh}/x` looks in two), `~` expanded first (`~/..` is the folder holding the home folder), a relative
 * one from `base`. Each is the folder before the first part with a wildcard, its `..` kept for `realOutside` to follow
 * through links as the system does, and one more `..` for each that climbs back past the wildcard:
 * `/data/skills/<a wildcard>/../../<a wildcard>.json` looks in `/data`. A pattern without a wildcard looks in its own folder.
 * Null when the brace lists make more words than can be judged (`braceExpand`).
 */
export function globRoots(pattern: unknown, base: string): string[] | null {
  const text = str(pattern)?.trim();
  if (!text) return [];
  const words = braceExpand(text);
  if (!words) return null;
  const roots = new Set<string>();
  for (const word of words) {
    const expanded = expandHome(word);
    const parts = expanded.split(process.platform === "win32" ? /[\\/]/ : "/");
    let wild = parts.findIndex((part) => WILD_PART.test(part));
    if (wild < 0) wild = parts.length - 1;
    // How far back past the wildcard the rest may climb: a `**` may match no folder at all, any other part one.
    let depth = 0;
    let lowest = 0;
    for (const part of parts.slice(wild)) {
      if (part === "..") lowest = Math.min(lowest, --depth);
      else if (part && part !== "." && part !== "**") depth += 1;
    }
    const folder = [...parts.slice(0, wild), ...Array<string>(-lowest).fill("..")].join("/");
    const absolute = isAbsolute(expanded) || /^[A-Za-z]:[\\/]/.test(expanded);
    roots.add(absolute ? folder || "/" : folder ? toolPath(base, folder) : base);
  }
  return [...roots];
}

/** The files a patch in the apply_patch form adds, changes, deletes or moves to (`*** Update File: …`, `*** Move to: …`). */
export function patchPaths(text: unknown): string[] {
  if (typeof text !== "string") return [];
  const found = [...text.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)].map((match) => match[1]!.trim()).filter(Boolean);
  return [...new Set(found)];
}

/** The patch text of an apply_patch call, however the agent sent it. */
function patchText(input: Record<string, unknown>): string {
  return [input.value, input.input, input.patch, input.content, input.diff, input.text].find((value): value is string => typeof value === "string" && value.includes("*** ")) ?? "";
}

/** Rough shell split: each program's argv, quotes honoured (`parseShell`). */
export function shellSegments(command: string): string[][] {
  return parseShell(command, "/").map((segment) => segment.argv).filter((argv) => argv.length > 0);
}

/** A redirect's file the shell expands (a variable, a command's output, a glob, a process substitution): not the file judged. */
const EXPANDED_TARGET = /[$`*?[]|[<>]\(…\)/;

/**
 * A POSIX shell command whose every program only reads files in the work folder (`quietArgs`:
 * links and globs followed), writes no file and gets no `VAR=value` in front: what the person's
 * own Claude Code, Codex and Copilot run without asking. Read-only git also needs the sandbox.
 * A command the shell may read otherwise than the parse (`unsure`: a here-document, a carriage
 * return, a `cd` it does not follow) is never one, nor one that reads a file named by an
 * expansion (`cat < "$f"`). Each program is judged in every folder it may run in.
 */
export async function quietCommand(root: string, parsed: ShellSegment[], sandboxed: boolean): Promise<boolean> {
  if (!parsed.some((segment) => segment.argv.length)) return false;
  for (const segment of atEachPlace(parsed)) {
    if (segment.unsure || segment.assigned || segment.fed || !within(root, segment.cwd)) return false;
    if (segment.redirects.some((redirect) => EXPANDED_TARGET.test(redirect.path))) return false;
    if (segment.redirects.some((redirect) => redirect.write && !harmlessPath(shellPath(segment.cwd, redirect.path)))) return false;
    if (!segment.argv.length) continue;
    if (!(await segmentReadsOnly(segment))) return false;
    if (!sandboxed && segment.argv[0]!.split(/[\\/]/).pop()!.replace(/\.exe$/i, "") === "git") return false;
    if (!(await quietArgs(root, segment.argv, segment.cwd))) return false;
  }
  return true;
}

/** Programs that change files whatever they are given. */
const WRITERS = new Set([
  "rm", "rmdir", "unlink", "shred", "mv", "cp", "ln", "install", "touch", "mkdir", "mkfifo", "mknod", "chmod", "chown", "chgrp", "chattr", "truncate", "dd", "tee", "patch",
  "rsync", "split", "csplit", "tar", "unzip", "zip", "gzip", "gunzip", "bzip2", "bunzip2", "xz", "unxz", "zstd",
]);
/** Package managers, and the words that make them install, remove or update packages (writing the folder's modules and lock files). */
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun", "pip", "pip3", "pipx", "uv", "poetry", "pdm", "conda", "mamba", "micromamba", "gem", "bundle", "bundler", "composer", "cargo", "go", "deno", "dotnet", "brew", "apt", "apt-get", "dnf", "yum", "pacman", "apk", "port"]);
const PACKAGE_WRITES = new Set(["install", "i", "in", "ci", "add", "a", "remove", "rm", "r", "uninstall", "un", "update", "up", "upgrade", "dedupe", "prune", "link", "unlink", "rebuild", "sync", "lock", "get", "tidy", "vendor", "init", "create", "new", "import", "patch", "version", "pack", "publish", "venv"]);

type Access = { kind: "reads" } | { kind: "writes"; why: string } | { kind: "unknown" };

/**
 * Toolchains whose version flag prints their version and exits, running nothing of the folder: often a reader's first
 * step. Not yarn (a project's `.yarnrc.yml` names the yarn it runs), cargo, rustc or dotnet (a project's toolchain file can
 * name one in the folder), nor a build tool that reads the project's own settings first (`mvn`, `gradle`).
 */
const VERSION_FLAGS: ReadonlyMap<string, readonly string[]> = new Map([
  ["node", ["-v", "--version"]], ["npm", ["-v", "--version"]], ["pnpm", ["-v", "--version"]], ["bun", ["-v", "--version"]], ["deno", ["-V", "--version"]],
  ["python", ["-V", "--version"]], ["python3", ["-V", "--version"]], ["pip", ["-V", "--version"]], ["pip3", ["-V", "--version"]], ["uv", ["-V", "--version"]],
  ["ruby", ["-v", "--version"]], ["gem", ["-v", "--version"]], ["go", ["version"]], ["java", ["-version", "--version"]], ["javac", ["-version", "--version"]],
  ["gcc", ["--version"]], ["g++", ["--version"]], ["cc", ["--version"]], ["clang", ["--version"]], ["clang++", ["--version"]], ["make", ["-v", "--version"]],
  ["cmake", ["--version"]], ["git", ["--version"]], ["docker", ["-v", "--version"]], ["php", ["-v", "--version"]], ["perl", ["-v", "--version"]],
]);

/** `node -v`, `python3 --version`, `go version`: a toolchain named alone (never a program in the folder), with its version flag and nothing else. */
function versionCheck(root: string, segment: ShellSegment): boolean {
  const [program, flag, ...more] = segment.argv;
  if (!program || !flag || more.length || segment.assigned || segment.fed || segment.globs?.length || !within(root, segment.cwd)) return false;
  return !/[\\/$`]/.test(program) && (VERSION_FLAGS.get(program)?.includes(flag) ?? false);
}

/** The temporary folders a read-only run may write scratch files in, by their real paths (`scratchFile`). */
const SCRATCH_ROOTS = ["/tmp", "/var/tmp", "/dev/shm", "/private/tmp", "/private/var/tmp", "/var/folders", "/private/var/folders"];

/** A word the shell may read as another path than its text: a variable, a command, a glob, braces, `~` or a `..` part. */
const UNSURE_WORD = /[$`*?[\]{}~]|(^|\/)\.\.(\/|$)/;

async function realOrNull(path: string): Promise<string | null> {
  try {
    return await realpath(path);
  } catch {
    return null;
  }
}

/**
 * A redirect's file in the computer's temporary folders and not in the run's folder: a read-only run's scratch, no
 * change to its folder. Only a plain absolute word counts (no variable, command, glob, braces or `..`: the shell would
 * read it otherwise than its text, and `..` after a link goes elsewhere), whose folder exists and is, by its real path,
 * in a temporary folder; a file there that is a link counts by where it points, and one with a second name is not
 * scratch. The system's own temporary folder (`TMPDIR`) counts only when it holds neither the run's folder nor the
 * home folder.
 */
async function scratchFile(root: string, word: string): Promise<boolean> {
  if (!isAbsolute(word) || UNSURE_WORD.test(word)) return false;
  const full = resolve(word);
  if (within(root, full)) return false;
  const parent = await realOrNull(dirname(full));
  if (!parent) return false;
  let real = join(parent, basename(full));
  try {
    if ((await lstat(full)).isSymbolicLink()) {
      const target = await realOrNull(full);
      if (!target) return false;
      real = target;
    }
    // A second name of a file elsewhere (a hard link) writes that file.
    if ((await stat(full)).nlink > 1) return false;
  } catch {
    // No such file yet: the shell makes it in that folder.
  }
  const realRoot = (await realOrNull(root)) ?? root;
  const home = (await realOrNull(homedir())) ?? homedir();
  const roots: string[] = [];
  for (const one of [...SCRATCH_ROOTS, tmpdir()]) {
    const temp = await realOrNull(one);
    if (!temp || temp === "/" || within(temp, home)) continue;
    if (one === tmpdir() && !SCRATCH_ROOTS.includes(one) && within(temp, realRoot)) continue;
    roots.push(temp);
  }
  return roots.some((temp) => within(temp, real)) && !within(root, real) && !within(realRoot, real);
}

/**
 * What one shell segment of a read-only run does to files: `reads` (a program that only reads, its words as judged:
 * `segmentReadsOnly`, with no write redirect; git only where its repository's settings start no program, and without
 * the sandbox only what `quietArgs` passes, as before; with the sandbox, a toolchain's version check), `writes` with why
 * (a program that changes files, a form of git that changes the repository (`gitChange`), a package install, an
 * in-place edit, `--write` or `--fix`, a redirect into a file), or `unknown` (anything else: a test runner, a script, a
 * wrapper that starts another program, git that only reads without the sandbox, a dry run or a listing). A redirect into
 * the temporary folders (`scratchFile`) changes nothing of the folder; one into them by their variable is asked about.
 */
async function segmentAccess(root: string, segment: ShellSegment, sandboxed: boolean): Promise<Access> {
  let unsure = false;
  for (const one of segment.redirects) {
    if (!one.write) continue;
    const full = shellPath(segment.cwd, one.path);
    if (harmlessPath(full) || (await scratchFile(root, one.path))) continue;
    // The temporary folder by its variable (`> $TMPDIR/notes`): the agent can set it, so the person is asked.
    if (TEMP_VARIABLE.test(one.path)) unsure = true;
    else return { kind: "writes", why: `it writes ${one.path}.` };
  }
  const access = await programAccess(root, segment, sandboxed);
  return unsure && access.kind === "reads" ? { kind: "unknown" } : access;
}

/** `$TMPDIR`, `${TMPDIR}`, `$TMP`, `$TEMP` at the start of a redirect's path. */
const TEMP_VARIABLE = /^\$(\{(TMPDIR|TMP|TEMP)\}|(TMPDIR|TMP|TEMP)(?![A-Za-z0-9_]))/;

/** What a segment's program does to files, its redirects aside (`segmentAccess`). */
async function programAccess(root: string, segment: ShellSegment, sandboxed: boolean): Promise<Access> {
  if (!segment.argv.length) return { kind: "reads" };
  const name = programName(segment.argv[0]!);
  const args = segment.argv.slice(1);
  if (name !== "curl" && (await segmentReadsOnly(segment))) {
    const quiet = sandboxed ? name !== "git" || (await quietArgs(root, segment.argv, segment.cwd)) : name !== "git" && (await quietArgs(root, segment.argv, segment.cwd));
    if (quiet) return { kind: "reads" };
  }
  if (sandboxed && versionCheck(root, segment)) return { kind: "reads" };
  if (WRITERS.has(name)) return { kind: "writes", why: `${name} changes files.` };
  if (name === "git") {
    // Only a form that changes the repository is refused; a read the gate cannot let through, a dry run or a listing is asked about.
    const sub = gitChange(segment.argv);
    return sub ? { kind: "writes", why: gitChangeWhy(sub) } : { kind: "unknown" };
  }
  if ((name === "sed" || name === "perl" || name === "ruby") && args.some((arg) => /^-[a-zA-Z]*i/.test(arg) || /^--in-place/.test(arg))) return { kind: "writes", why: `${name} edits files in place.` };
  if (name === "find" && args.some((arg) => arg === "-delete" || arg.startsWith("-fprint") || arg === "-fls")) return { kind: "writes", why: "find deletes or writes files." };
  if (PACKAGE_MANAGERS.has(name)) {
    const words = args.filter((arg) => !arg.startsWith("-")).slice(0, 3);
    // `yarn` and `bundle` alone install; with only their version or help flag they do not.
    const bare = !words.length && (name === "yarn" || name === "bundle") && !args.some((arg) => /^(-v|-V|--version|-h|--help)$/.test(arg));
    if (words.some((word) => PACKAGE_WRITES.has(word)) || bare) return { kind: "writes", why: `${name} installs, removes or updates packages.` };
  }
  if (args.some((arg) => /^--(write|fix)(=|$)/.test(arg))) return { kind: "writes", why: "it rewrites files." };
  return { kind: "unknown" };
}

const gitChangeWhy = (sub: string) => `git ${sub} changes the repository${sub === "config" || sub === "remote" ? "'s settings" : " or its files"}.`;

/**
 * A read-only run's command as a whole: `writes` when any part does, `reads` when every part does, else `unknown`. A
 * command with a heredoc or a carriage return never only reads: what the shell runs may not be what the words show.
 */
export async function readOnlyAccess(root: string, parsed: ShellSegment[], sandboxed: boolean, command = ""): Promise<Access> {
  let unknown = /<<|\r/.test(command);
  // Each segment in every folder it may run in (`atEachPlace`).
  for (const segment of atEachPlace(parsed)) {
    const access = await segmentAccess(root, segment, sandboxed);
    if (access.kind === "writes") return access;
    unknown ||= access.kind === "unknown";
  }
  return unknown || !parsed.some((segment) => segment.argv.length) ? { kind: "unknown" } : { kind: "reads" };
}

const READ_ONLY_HOW = "Read with cat, ls, rg, grep, find, or git status, diff, log, show and blame, and say in your report what should change.";

/** Ensemble runs a clone for the engine (tools.ts `cloneForAgent`); tests replace it. */
let cloneRunner: typeof cloneForAgent = cloneForAgent;
export function setCloneRunnerForTests(runner: typeof cloneForAgent | null): void {
  cloneRunner = runner ?? cloneForAgent;
}

/**
 * `posix`: a POSIX shell reads the command (Bash, not PowerShell or Windows), so its parse holds.
 * `unsandboxed`: the agent asked to run it outside its OS sandbox (Claude Code's retry after the
 * sandbox stopped a command). `cwd`: the folder the agent runs it in, when it says (Codex's
 * approval names it); else the run's folder.
 */
async function shell(ctx: JobContext, command: string, withdrawn?: AbortSignal, posix = true, unsandboxed = false, cwd = ctx.root): Promise<EngineAnswer> {
  // One listing budget for all of the command's glob words (tools.ts `withListings`).
  const verdict = await withListings(() => judgeShell(ctx, command, withdrawn, posix, unsandboxed, cwd));
  if (verdict.decision !== "allow" || !posix || unsandboxed) return verdict;
  return (await signedInRun(ctx, command, cwd)) ?? verdict;
}

/** Ensemble's own push and gh for an engine's sandboxed command (tests replace them). */
let signedIn = { push: pushWithSignIn, gh: runTrustedGh, token: githubApiToken };
export function setSignedInRunnersForTests(runners: Partial<typeof signedIn> | null): void {
  signedIn = { push: pushWithSignIn, gh: runTrustedGh, token: githubApiToken, ...(runners ?? {}) };
}

/**
 * Claude Code's sandbox hides the computer's git and GitHub sign-in from its commands (`~/.ssh`, `~/.config/gh`,
 * `~/.git-credentials`, the keychain), so a `git push` or `gh` it runs there fails. Once the judge has allowed such a
 * command (the run's mode, git choice and internet decided as for any command), Ensemble runs it with the sign-in, as
 * it does for its own agent (`pushWithSignIn`, `runTrustedGh`), and hands the output back as the answer, like a clone.
 * Only a command of its own: in `a && git push` the push still runs in the sandbox.
 */
async function signedInRun(ctx: JobContext, command: string, cwd: string): Promise<EngineAnswer | null> {
  if (!ctx.sandboxed || ctx.job.provider !== "claude-code") return null;
  const parsed = parseShell(command, cwd);
  if (parsed.length !== 1 || parsed[0]!.redirects.length) return null;
  const argv = parsed[0]!.argv;
  const program = (argv[0] ?? "").split(/[\\/]/).pop() ?? "";
  const where = parsed[0]!.cwd;
  if (!within(ctx.root, where)) return null;
  if (program === "git" && gitSubcommand(argv) === "push") {
    const { globals, rest } = gitCommand(argv);
    if (globals.some((arg) => arg !== "--no-pager")) return null;
    try {
      const pushed = await signedIn.push({ prisma: ctx.prisma, userId: ctx.userId, job: ctx.job, root: where, rest, sandboxed: true });
      await ctx.event("command", { command, exitCode: pushed.exitCode, tail: pushed.output.slice(-3000), by: "app" });
      return { decision: "deny", message: `Ensemble ran this push for you with the computer's git sign-in, which the sandbox hides from your commands. Exit ${pushed.exitCode}.\n${pushed.output.slice(-4000)}` };
    } catch (error) {
      if (error instanceof GuardError) return { decision: "deny", message: error.message };
      throw error;
    }
  }
  if (program === "gh") {
    const refused = ghSandboxRefusal(argv);
    if (refused) return { decision: "deny", message: refused };
    const token = await signedIn.token(ctx.prisma, ctx.userId);
    if (!token) return null;
    try {
      const ran = await signedIn.gh({ userId: ctx.userId, cwd: where, args: argv.slice(1), token });
      await ctx.event("command", { command, exitCode: ran.exitCode, tail: ran.output.slice(-3000), by: "app" });
      return { decision: "deny", message: `Ensemble ran this gh command for you with the computer's GitHub sign-in, which the sandbox hides from your commands. Exit ${ran.exitCode}.\n${ran.output.slice(-4000)}` };
    } catch (error) {
      if (error instanceof GuardError) return { decision: "deny", message: error.message };
      throw error;
    }
  }
  return null;
}

async function judgeShell(ctx: JobContext, command: string, withdrawn: AbortSignal | undefined, posix: boolean, unsandboxed: boolean, cwd: string): Promise<EngineAnswer> {
  if (command.length > MAX_COMMAND) return { decision: "deny", message: OPAQUE };
  // The hard floor's dangerous commands (wiping disks, locking the owner out, …): refused whatever the mode or anyone's answer.
  const hit = dangerousCommand(command);
  if (hit) return { decision: "deny", message: dangerousMessage(hit) };
  const parsed = parseShell(command, cwd);
  // The hard floor cannot hold paths it cannot tell: refused in every mode, as nobody can judge them on a card either.
  if (parsed.some((segment) => segment.opaque)) return { decision: "deny", message: OPAQUE };
  if (RIPGREP_CONFIG.test(command)) return RIPGREP_CONFIG_REFUSED;
  const segments = parsed.map((segment) => segment.argv).filter((argv) => argv.length > 0);
  // Claude Code's sandbox does not let git write .git/config or hooks anywhere in the run folder, so a
  // clone there always fails: Ensemble clones for it instead, hooks-free (clone.ts). Only Claude Code:
  // its hook passes this answer's message to the model, while Codex and Cursor get a bare decline.
  const cloneAt = ctx.sandboxed && !unsandboxed && ctx.job.provider === "claude-code" ? segments.findIndex((argv) => gitSubcommand(argv) === "clone") : -1;
  if (cloneAt > 0) {
    return { decision: "deny", message: "Run git clone as its own command, with nothing before it: Ensemble does the clone for you, because this run's sandbox does not let git write .git/config or hooks." };
  }
  if (cloneAt === 0) {
    const cloned = await cloneRunner(ctx, segments[0]!, command);
    const rest = cloned.ok && segments.length > 1 ? " The rest of your command after the clone was not run; run it now as its own command." : "";
    return { decision: "deny", message: `${cloned.message}${rest}` };
  }
  // A read-only run's command, judged by `readOnlyAccess` below; a check Ensemble runs again itself in its sandbox (`ownCommands`) follows the mode.
  const readOnly = ctx.accessMode === "review" && !(ctx.ownCommands && ctx.sandboxed && !unsandboxed);
  let remote = false;
  /** Programs that run as the administrator or change the system: asked about on a card in every mode. */
  const system = new Set<string>();
  for (const argv of segments) {
    const program = argv[0]!;
    const name = programName(program);
    if (readsSignIns(name, argv)) return { decision: "deny", message: SIGN_INS };
    if (showsEnvironments(argv)) return { decision: "deny", message: OTHER_ENVIRONMENTS };
    if (isNeverProgram(program) || PRIVILEGE.has(name)) system.add(name);
    if (isRemoteProgram(program)) {
      if (!ctx.network) return { decision: "deny", message: "The internet is off for this run." };
      remote = true;
    }
    // gh and git push act with the person's own GitHub sign-in on this computer; the run's mode decides
    // whether they ask first, like any command. Only the internet setting and the person's git choice can stop them.
    if (program === "gh" || program.endsWith("/gh") || program.endsWith("\\gh.exe")) {
      if (!ctx.network) return { decision: "deny", message: "The internet is off for this run." };
    }
    if (program === "git" || program.endsWith("/git")) {
      const delivery = (["local", "commit", "push"].includes(ctx.job.delivery) ? ctx.job.delivery : "local") as "local" | "commit" | "push";
      try {
        const { action } = checkGit(argv, { delivery, sandboxed: ctx.sandboxed && !unsandboxed });
        if ((action === "network" || action === "push") && !ctx.network) return { decision: "deny", message: "The internet is off for this run." };
        if ((action === "commit" || action === "push") && ctx.accessMode === "review") return { decision: "deny", message: "This run is read-only: no commits or pushes." };
        if (action === "commit" && ctx.job.askBeforePublish && !ctx.job.unattended) {
          const answer = await askPerson(ctx, { event: "permission", toolName: "git commit", title: `Commit in ${ctx.root.split(/[\\/]/).slice(-2).join("/")}`, command }, withdrawn);
          if (answer.decision !== "allow") return { decision: "deny", message: `The person did not approve this commit.${answer.answer ? ` They said: ${answer.answer}` : ""} Leave the changes uncommitted.` };
          return ALLOW;
        }
      } catch (error) {
        if (!(error instanceof GuardError)) throw error;
        // A read-only run says why in its own terms: a commit, a tag or a note changes the repository.
        const sub = readOnly ? gitChange(argv) : null;
        return { decision: "deny", message: sub ? `This run is read only: ${gitChangeWhy(sub)} ${READ_ONLY_HOW}` : error.message };
      }
    }
  }
  // Bash connects a redirect to `/dev/tcp/host/port` or `/dev/udp/…` to that computer.
  if (parsed.some((segment) => segment.redirects.some((redirect) => NETWORK_DEVICE.test(redirect.path)))) {
    if (!ctx.network) return { decision: "deny", message: "The internet is off for this run." };
    remote = true;
  }
  // Every path a program names or a redirect writes, resolved in each folder that program may run in.
  const touched = new Map<string, boolean>();
  /** A read-only run's redirects into the temporary folders: no change to its folder, held to the hard floor alone. */
  const scratch: string[] = [];
  const mark = (path: string, write: boolean) => touched.set(path, (touched.get(path) ?? false) || write);
  const writesIn: string[] = [];
  const roots = [...skillRootsHere(), ...(ctx.skillReads ?? [])];
  // Paths are judged where they really are: a link in the folder can lead out of it, a `..` after one back in.
  const realRoot = await realOutside(ctx.root);
  const placed = atEachPlace(parsed);
  // The hard floor judges each word as written and with every value the command gives its variables put in (`X=…; cat
  // $X`); a path that holds a variable whose value the words may not show is `unseenPath`'s, with the values known for sure.
  const known = knownValues(parsed);
  const values = everyValue(parsed);
  const readable = async (path: string) => !(await outsideFloor(ctx, path, false));
  const held = protectedPaths();
  for (const each of placed) {
    const writes = each.argv.length > 0 && !(await floorReads(each, known));
    const segment = valuedSegment(each, values);
    // A search through folders (`rg KEY ~`, `grep -r KEY /`) reads every file under them, as the Grep tool does (`searchHolds`):
    // refused in every mode, whatever sandbox the agent has (only Claude Code's closes keys and Ensemble's data to its commands).
    const searchRefusal = (await shellSearchRefusal(segment, ctx.root, realRoot, held, readable)) ?? (await followRefusal(segment, realRoot, held, roots, readable)) ?? (await linkRefusal(segment, realRoot, held, readable));
    if (searchRefusal) return searchRefusal;
    // A program the command's own values name (`"${a[0]}" …`) is a file the shell opens; a glob word, with the shell's
    // glob options set, is held to what it could reach.
    for (const path of valuedProgram(each.argv, values)) {
      const message = await floorRefusal(shellPath(each.cwd, path), false, realRoot);
      if (message) return { decision: "deny", message };
    }
    const reach = optionGlobRefusal(each, writes);
    if (reach) return { decision: "deny", message: reach };
    // A git config write to --global, --system or --file writes that file, wherever the command runs (git-read.ts).
    for (const path of gitWrites(segment.argv, segment.cwd)) {
      mark(path, true);
      writesIn.push(path);
    }
    // Running a skill's script (`python3 ~/.agents/skills/x/scripts/search.py …`, or from that folder) reads the
    // skill's folder, never changes it; anything else the command names or redirects to is judged as usual.
    const script = writes ? skillScript(each, roots) : null;
    for (const path of segment.argv.length ? outsideArgs(ctx.root, segment.argv, segment.cwd) : []) {
      const real = await realOutside(path);
      if (writes && inAskpass(real)) return { decision: "deny", message: ASKPASS_OFF_LIMITS };
      if (!within(realRoot, real)) mark(path, writes && !(script !== null && real === script));
    }
    // A `name=value` argument's file (`dd if=~/.ssh/id_rsa`): `dd of=` is a write like any other; the rest only meet the hard floor.
    for (const value of assignedValues(segment.argv)) {
      const full = shellPath(segment.cwd, value.path);
      if (value.write) {
        if (!within(realRoot, await realOutside(full))) mark(full, true);
        continue;
      }
      const message = await floorRefusal(full, false, realRoot);
      if (message) return { decision: "deny", message };
    }
    const realCwd = await realOutside(segment.cwd);
    const scriptFolder = script !== null && inSkillFolder(realCwd, roots);
    if (writes && !within(realRoot, realCwd) && !scriptFolder) mark(segment.cwd, true);
    if (writes && !scriptFolder) writesIn.push(segment.cwd);
    for (const redirect of segment.redirects) {
      // `> /proc/self/cwd/x` is `> x`, `>> /proc/self/root$HOME/.bashrc` is `>> ~/.bashrc` (guard.ts `shellPath`).
      const full = shellPath(segment.cwd, redirect.path);
      if (harmlessPath(full)) continue;
      const real = await realOutside(full);
      if (harmlessPath(real)) continue;
      if (readOnly && redirect.write && (await scratchFile(ctx.root, redirect.path))) {
        scratch.push(full);
        continue;
      }
      if (redirect.write && inAskpass(real)) return { decision: "deny", message: ASKPASS_OFF_LIMITS };
      if (redirect.write) writesIn.push(real);
      if (!within(realRoot, real)) mark(full, redirect.write);
    }
  }
  // The hard floor for every path first, so nobody is asked about a command it refuses anyway.
  for (const [path, write] of touched) {
    if (harmlessPath(path)) continue;
    const message = await outsideFloor(ctx, await realOutside(path), write);
    if (message) return { decision: "deny", message };
  }
  for (const path of scratch) {
    const message = await floorRefusal(path, true);
    if (message) return { decision: "deny", message };
  }
  // Any plain argument can name a file in the folder its program runs in. In a folder outside the run's (`cd ~ && cat
  // .ssh/id_rsa`) each is held to the hard floor; in the run's folder, each a link there leads out of it (`notes` linked
  // to a key). The mode is asked about the folder itself below.
  for (const each of placed) {
    if (!each.argv.length) continue;
    const inside = within(realRoot, await realOutside(each.cwd));
    const writes = !(await floorReads(each, known));
    const segment = valuedSegment(each, values);
    for (const arg of [...plainArgs(segment.argv), ...attachedValues(segment.argv)]) {
      // Even in the run's folder (one that is the workspace), a command that writes never names Ensemble's git helper.
      if (writes && inAskpass(await realOutside(shellPath(segment.cwd, arg)))) return { decision: "deny", message: ASKPASS_OFF_LIMITS };
      // Home paths and absolute paths in the run's folder are `outsideArgs`' (and not paths at all where a program takes text or a pattern).
      if (arg.startsWith("~") || (inside && (isAbsolute(arg) || /[*?[]/.test(arg)))) continue;
      const full = isAbsolute(arg) ? arg : `${segment.cwd}${sep}${arg}`;
      if (inside && within(realRoot, await realOutside(full))) continue;
      const message = await floorRefusal(full, writes, realRoot);
      if (message) return { decision: "deny", message };
    }
  }
  // A file the command opens or redirects to that its words do not show (`cat "$f"`, `> /tmp/$X`, `cat $(echo ~)/.ssh/id_rsa`):
  // the hard floor cannot judge it, so it runs only where the person is asked about the command, unless an OS sandbox
  // closes keys and Ensemble's data to reads (`sandboxClosesReads`). Codex's, Copilot's and Cursor's sandboxes limit
  // writes only, so there the command is held like one outside a sandbox.
  const unseen = sandboxClosesReads(ctx, unsandboxed) ? null : placed.map((segment) => unseenPath(segment, known)).find((word) => word !== null);
  if (unseen && gate(ctx, "command", true) !== "prompt") return { decision: "deny", message: unseenMessage(unseen) };
  // A program `xargs` feeds names to: a link among them leads it out (in every mode); names the command does not show
  // are held like a path it does not show.
  const fed = sandboxClosesReads(ctx, unsandboxed) ? null : await fedRefusal(placed, realRoot, held, readable);
  if (fed && "answer" in fed) return fed.answer;
  if (fed && gate(ctx, "command", true) !== "prompt") return { decision: "deny", message: fedMessage(fed.unseen) };
  let asked = false;
  for (const [path, write] of touched) {
    const verdict = await outside(ctx, path, write, { command, withdrawn });
    if (verdict.decision === "deny") return verdict;
    asked ||= verdict.asked === true;
  }
  for (const name of system) {
    const answer = await systemProgram(ctx, name, command, withdrawn);
    if (answer.decision !== "allow") return answer;
    asked = true;
  }
  const noted = async (answer: EngineAnswer) => {
    if (answer.decision === "allow") {
      for (const path of new Set(writesIn)) await ctx.changes?.note(path, { folder: placed.some((segment) => segment.cwd === path) });
    }
    return answer;
  };
  // A read-only run: an agent's own sandbox leaves the folder it works in writable (Codex's read-only sandbox does not,
  // but its request to run a command does not say whether that command leaves the sandbox). So a command goes ahead
  // only when it plainly reads; one that changes files is refused; anything else is asked about on a card that says
  // the run is read only, or refused when nobody is there to answer. Nothing runs outside the sandbox. A command
  // Ensemble runs itself in its sandbox (a check it runs again, `ownCommands`) is held to the folder's read-only grant there.
  if (readOnly) {
    if (unsandboxed && ctx.sandboxed) return { decision: "deny", message: "This run is read only: nothing runs outside its sandbox." };
    const access: Access = posix ? await readOnlyAccess(ctx.root, parsed, ctx.sandboxed, command) : { kind: "unknown" };
    if (access.kind === "reads") return ALLOW;
    if (access.kind === "writes") return { decision: "deny", message: `This run is read only: ${access.why} ${READ_ONLY_HOW}` };
    if (ctx.job.unattended) return { decision: "deny", message: `This run is read only, and Ensemble cannot tell that this command only reads, so it does not run it with nobody there to ask. ${READ_ONLY_HOW}` };
    return noted(refused(await allowOrRefuse(ctx, "command", true, { toolName: "Bash", title: `This run is read only. Run ${command.slice(0, 110)}? Ensemble cannot tell that it only reads.`, command }, withdrawn)));
  }
  // Outside the OS sandbox: unattended goes ahead; a command whose every outside path is in a folder the
  // person already let the run work in (the reason the sandbox stopped it) goes ahead in Review only; else ask once.
  if (unsandboxed && ctx.sandboxed) {
    const explained = ctx.accessMode === "auto" && touched.size > 0 && [...touched.keys()].every((path) => granted(ctx, path));
    const answer = asked || explained ? ALLOW : refused(await allowOrRefuse(ctx, "escape", true, { toolName: ESCAPE_TOOL, title: `Run ${command.slice(0, 120)} outside the sandbox? The sandbox stopped it.`, command }, withdrawn));
    // Every command that leaves the sandbox is listed on the run's result, an unattended one included.
    if (answer.decision === "allow") (ctx.escapes ??= []).push(command);
    // The person said no: the sandbox's stop stands, and a run that ends on it is not done (completion.ts `sandboxBlocked`).
    else (ctx.sandboxStops ??= []).push(command);
    return noted(answer);
  }
  if (remote && !asked) return noted(refused(await allowOrRefuse(ctx, "remote", true, { toolName: "Bash", title: `Run ${command.slice(0, 120)}? It connects to another computer.`, command }, withdrawn)));
  // Paths outside the folder were judged above; reading inside it asks nobody, and a command the person just approved is not asked again.
  if (asked || (posix && (await quietCommand(ctx.root, parsed, ctx.sandboxed && !unsandboxed)))) return noted(ALLOW);
  return noted(refused(await allowOrRefuse(ctx, "command", true, { toolName: "Bash", title: `Run ${command.slice(0, 140)}`, command }, withdrawn)));
}

/** Programs that run a command as the administrator, asking for a password on a terminal. */
const PRIVILEGE = new Set(["sudo", "su", "doas", "pkexec", "runas", "gsudo"]);
const programName = (program: string) => program.split(/[\\/]/).pop()!.replace(/\.exe$/i, "");

/** The computer's sign-in stores read through their programs (the macOS keychain, the Linux secret service): the hard floor, like their files. */
function readsSignIns(program: string, argv: readonly string[]): boolean {
  if (program === "security") return argv.slice(1).some((arg) => /^(find-generic-password|find-internet-password|dump-keychain|export|export-pkcs12)$/.test(arg));
  if (program === "secret-tool") return argv.slice(1).some((arg) => arg === "lookup" || arg === "search");
  return false;
}
const SIGN_INS = "That reads the computer's saved passwords and keys, which never leave it through an agent.";
const OPAQUE =
  "Which files this command reaches cannot be told from its words (a `cd -` or `popd` with nowhere known to go back to, a `cd`, `~`, `$HOME` or `$PWD` after it sets or empties CDPATH, HOME or PWD, or a command too long or intricate to read: very many programs, paths, glob words, folders or brace-list words). Name the folders and files themselves, or put a long script in a file and run that.";

/**
 * A program that runs as the administrator (sudo and the like) or changes the system (its scheduler, its
 * settings, other programs: osascript, launchctl, crontab…): asked about on a card in every mode,
 * unattended too, and answered at most for this run. A read-only run refuses it.
 */
async function systemProgram(ctx: JobContext, name: string, command: string, withdrawn?: AbortSignal): Promise<EngineAnswer> {
  if (ctx.accessMode === "review") return { decision: "deny", message: "This run is read-only: nothing that changes the computer." };
  const toolName = `program:${name}`;
  const privileged = PRIVILEGE.has(name);
  const rule = ctx.prisma ? await ctx.prisma.decisionRule.findFirst({ where: { userId: ctx.userId, source: RUN_RULE_SOURCE, sessionId: ctx.job.id, toolName }, orderBy: { createdAt: "desc" } }) : null;
  if (rule?.decision === "deny") return { decision: "deny", message: `The person did not allow ${name} in this run.` };
  if (rule?.decision === "allow") return ALLOW;
  await ctx.progress(`Waiting for approval: ${name}`);
  const title = privileged ? `Run as the administrator: ${command.slice(0, 120)}` : `Run ${name}, which changes this computer: ${command.slice(0, 110)}`;
  const answer = await askPerson(ctx, { event: "permission", toolName, title, command }, withdrawn);
  if (answer.decision === "allow") return ALLOW;
  const said = answer.answer ? ` They said: ${answer.answer}` : "";
  return { decision: "deny", message: `The person did not allow this.${said}${privileged ? " Say which command needs the administrator and why, and carry on without it." : ""}` };
}

/**
 * Claude Code's multiple-choice questions. Unattended: the agent's
 * recommended option (Claude marks it "(Recommended)"; else the first) is
 * taken and listed on the task summary. Otherwise each question is a Needs me
 * card with the same options and a typed answer. An option Ensemble picked
 * because nobody answered is marked in the answer itself (`autoPickAnswer`)
 * and comes with a `note` saying so (the hook's `additionalContext`).
 */
const STILL_WAITING = "The person has not answered yet. The question is still on their Needs me.";
const NOT_OPEN = "That question is no longer open. Ask it again with ask_person if you still need an answer.";

/**
 * `ask_person` of an agent that stops waiting on its own (engines/ask-slices.ts): one question, answered
 * within `sliceMs`, or the card held open and the agent told to call again with `waitingFor`.
 */
async function slicedQuestion(ctx: JobContext, input: Record<string, unknown>, sliceMs: number, waitingFor: string | undefined, withdrawn?: AbortSignal): Promise<EngineAnswer> {
  let question: string;
  let answer: SlicedAnswer;
  if (waitingFor) {
    const row = await ctx.prisma.agentDecision.findFirst({ where: { id: waitingFor, sessionId: ctx.job.id, userId: ctx.userId }, select: { title: true } });
    const resumed = row ? await resumeAsk(ctx, waitingFor, sliceMs, withdrawn) : { decision: "unknown" as const };
    if (!row || resumed.decision === "unknown") return { decision: "deny", message: NOT_OPEN };
    question = row.title;
    answer = resumed;
  } else {
    const list = Array.isArray(input.questions) ? (input.questions as Array<Record<string, unknown>>) : [];
    // More than one question (a form) is asked the usual way, waiting as long as the agent does.
    if (list.length !== 1 || ctx.job.unattended) return questions(ctx, input, withdrawn);
    const item = list[0]!;
    const asked = str(item.question);
    if (!asked) return questions(ctx, input, withdrawn);
    question = asked;
    const options = (Array.isArray(item.options) ? item.options : [])
      .map((option) => (option && typeof option === "object" ? str((option as { label?: unknown }).label) : null))
      .filter((label): label is string => Boolean(label));
    const marked = options.find((label) => /\(recommended\)/i.test(label)) ?? null;
    const recommended = marked ?? options[0] ?? null;
    await ctx.progress(`Waiting for your answer: ${question.slice(0, 80)}`);
    answer = await askInSlices(ctx, { event: "question", toolName: "question", title: question, options, allowCustom: true, recommended, recommendedByAgent: Boolean(marked) }, sliceMs, withdrawn);
  }
  if (answer.decision === "waiting") return { decision: "deny", message: STILL_WAITING, waitingFor: answer.waitingFor, question };
  if (answer.decision !== "allow" || !answer.answer) return { decision: "deny", message: "The person did not answer this question. Make a sensible choice, say which in your summary, and continue.", question };
  return {
    decision: "allow",
    updatedInput: { answers: { [question]: answer.auto ? autoPickAnswer(answer.answer) : answer.answer } },
    ...(answer.auto ? { note: autoPickNote(answer.answer) } : {}),
    question,
  };
}

async function questions(ctx: JobContext, input: Record<string, unknown>, withdrawn?: AbortSignal): Promise<EngineAnswer> {
  const list = Array.isArray(input.questions) ? (input.questions as Array<Record<string, unknown>>) : [];
  const answers: Record<string, string> = {};
  const notes: string[] = [];
  for (const item of list) {
    const question = str(item.question);
    if (!question) continue;
    const options = (Array.isArray(item.options) ? item.options : [])
      .map((option) => (option && typeof option === "object" ? str((option as { label?: unknown }).label) : null))
      .filter((label): label is string => Boolean(label));
    const marked = options.find((label) => /\(recommended\)/i.test(label)) ?? null;
    const recommended = marked ?? options[0] ?? null;
    if (ctx.job.unattended) {
      if (!recommended) return { decision: "deny", message: "Nobody is watching this run. Decide yourself and list the decision in your summary." };
      answers[question] = recommended;
      ctx.decisions?.push({ question, options, recommended });
      await ctx.event("decision", { question, options, recommended, by: "unattended" });
      continue;
    }
    await ctx.progress(`Waiting for your answer: ${question.slice(0, 80)}`);
    const answer = await askPerson(ctx, { event: "question", toolName: "question", title: question, options, allowCustom: true, recommended, recommendedByAgent: Boolean(marked) }, withdrawn);
    if (answer.decision !== "allow" || !answer.answer) return { decision: "deny", message: "The person did not answer this question. Make a sensible choice, say which in your summary, and continue." };
    answers[question] = answer.auto ? autoPickAnswer(answer.answer) : answer.answer;
    if (answer.auto) notes.push(autoPickNote(answer.answer));
  }
  return { decision: "allow", updatedInput: { ...input, answers }, ...(notes.length ? { note: notes.join(" ") } : {}) };
}

/**
 * A tool call in an assistant turn on the person's own agent (a chat, Ask Ensemble or a routine:
 * subscriptions/agents.ts), judged by the hard floor alone. The agent's own shell, files and web run as
 * they would in the person's own agent, without asking. Refused whatever the request: the dangerous
 * commands, the privilege, persistence and system-settings programs, and, outside the turn's own folder,
 * what no run may reach (keys and sign-ins, Ensemble's own data and code, start-up items, the system's
 * files, other accounts: `outsideRefusal`). `neverPrograms: false` leaves those programs to the caller
 * (an Ensemble Node's turn asks its owner about them: subscriptions/node-own-tools.ts).
 */
export function judgeFloor(root: string, call: EngineCall, options: FloorOptions = {}): Promise<EngineAnswer> {
  // One listing budget for all of a command's glob words (tools.ts `withListings`).
  return withListings(() => floorJudged(root, call, options));
}

/**
 * `neverPrograms: false` leaves the privilege, persistence and system-settings programs to the caller; `asksFed: true`
 * says the caller asks its owner, each call, about a program `xargs` feeds names the command does not show
 * (node-own-tools.ts), so the floor refuses only the fed names it can see lead to what no run may read.
 */
export type FloorOptions = { neverPrograms?: boolean; asksFed?: boolean };

async function floorJudged(root: string, call: EngineCall, options: FloorOptions): Promise<EngineAnswer> {
  const input = call.input ?? {};
  const guarded = async (path: string, write: boolean): Promise<EngineAnswer | null> => {
    const message = await floorRefusal(toolPath(root, path), write, root);
    return message ? { decision: "deny", message } : null;
  };
  if (SHELLS.has(call.tool)) {
    const command = str(input.command);
    if (!command) return ALLOW;
    if (command.length > MAX_COMMAND) return { decision: "deny", message: OPAQUE };
    const hit = dangerousCommand(command);
    if (hit) return { decision: "deny", message: dangerousMessage(hit) };
    // Run where the agent says (Codex names its working folder), else in the turn's folder.
    const parsed = parseShell(command, str(input.cwd) ? resolve(root, expandHome(str(input.cwd)!)) : root);
    if (parsed.some((segment) => segment.opaque)) return { decision: "deny", message: OPAQUE };
    if (RIPGREP_CONFIG.test(command)) return RIPGREP_CONFIG_REFUSED;
    for (const segment of options.neverPrograms === false ? [] : parsed) {
      const program = segment.argv[0];
      if (program && isNeverProgram(program)) return { decision: "deny", message: `${program.split(/[\\/]/).pop()} is not run by agents in Ensemble (privilege, persistence or system settings).` };
    }
    const known = knownValues(parsed);
    const values = everyValue(parsed);
    const realRoot = await realOutside(root);
    const held = protectedPaths();
    const placed = atEachPlace(parsed);
    // Nobody is asked here: names `xargs` feeds a program that opens them are refused unless they come from a listing
    // in folders with no link out (`fedRefusal`), or the caller asks about them (`asksFed`).
    const fed = await fedRefusal(placed, realRoot, held);
    if (fed && "answer" in fed) return fed.answer;
    if (fed && !options.asksFed) return { decision: "deny", message: fedMessage(fed.unseen) };
    for (const each of placed) {
      if (showsEnvironments(each.argv)) return { decision: "deny", message: OTHER_ENVIRONMENTS };
      const writes = each.argv.length > 0 && !(await floorReads(each, known));
      // Nobody is asked here: a file the words do not show is refused (`unseenPath`); the others are judged with the command's own values put in.
      const unseen = unseenPath(each, known);
      if (unseen) return { decision: "deny", message: unseenMessage(unseen) };
      const segment = valuedSegment(each, values);
      const reach = optionGlobRefusal(each, writes);
      if (reach) return { decision: "deny", message: reach };
      // A search through folders (`rg KEY ~`) reads every file under them, as the Grep tool does (`searchHolds`).
      const searchRefusal = (await shellSearchRefusal(segment, root, realRoot, held)) ?? (await followRefusal(segment, realRoot, held, [])) ?? (await linkRefusal(segment, realRoot, held));
      if (searchRefusal) return searchRefusal;
      // Every path a program names (its plain arguments too, in each folder it may run in) and every redirect.
      const named = segment.argv.length
        ? [...outsideArgs(root, segment.argv, segment.cwd), ...[...plainArgs(segment.argv), ...attachedValues(segment.argv)].map((arg) => shellPath(segment.cwd, arg))]
        : [];
      for (const path of named) {
        const refused = await guarded(path, writes);
        if (refused) return refused;
      }
      // A program the command's own values name (`"${a[0]}" …`) is a file the shell opens to run it.
      for (const path of valuedProgram(each.argv, values)) {
        const refused = await guarded(shellPath(segment.cwd, path), false);
        if (refused) return refused;
      }
      for (const value of assignedValues(segment.argv)) {
        const refused = await guarded(shellPath(segment.cwd, value.path), value.write);
        if (refused) return refused;
      }
      for (const redirect of segment.redirects) {
        const refused = await guarded(shellPath(segment.cwd, redirect.path), redirect.write);
        if (refused) return refused;
      }
    }
    return ALLOW;
  }
  if (READS.has(call.tool) || WRITES.has(call.tool)) {
    const named = pathsOf(input);
    // The floor asks nobody, so no cap on places here: only a pattern whose brace lists cannot be judged is too wide.
    const globbed = call.tool === "Glob" ? searchRoots(root, named, input.pattern, false) : [];
    if (!globbed) return { decision: "deny", message: GLOB_TOO_WIDE };
    const realRoot = await realOutside(root);
    // A Glob with a pattern is searched where the pattern looks from the folder it names (`searchRoots`); that folder is a name.
    const searched = call.tool === "Glob" && globbed.length ? globbed : named;
    for (const path of new Set([...named, ...globbed])) {
      const refused = await guarded(path, WRITES.has(call.tool));
      if (refused) return refused;
      if (SEARCHES.has(call.tool) && searched.includes(path)) {
        const real = await realOutside(toolPath(root, path));
        if (await searchHolds(real, realRoot)) return searchRefused(path);
        const link = await linkOut(real, realRoot, protectedPaths());
        if (link) return linkRefused(link, "this search");
      }
    }
  }
  return ALLOW;
}

const searchRefused = (path: string): EngineAnswer => ({
  decision: "deny",
  message: `${path} holds keys, sign-ins or Ensemble's own data, so it is not searched as a whole. Search a folder inside it.`,
});

/**
 * A search reads everything under its folder (`real`, its real path), so it never starts from one that holds a folder
 * the run may not read (`protectedPaths`: keys and sign-ins, Ensemble's data and git helper, its own code, their names in
 * any case where disks find them so: path-case.ts), in any mode.
 * One in the run's own folder (`realRoot`) does not count, as names there pass; nor one `readable` lets the run read
 * (for a coding agent, what its floor lets it read: the skills it was given, Ensemble's code).
 */
async function searchHolds(real: string, realRoot: string, readable: (path: string) => Promise<boolean> = async () => false, held: readonly string[] = protectedPaths()): Promise<boolean> {
  // `/System/Volumes/Data/Users/me` is `/Users/me` on macOS (path-case.ts `dataVolumeAlias`): both names are judged.
  for (const place of [real, dataVolumeAlias(real)]) {
    if (place === null) continue;
    for (const path of held) {
      if (withinAnyCase(place, path) && !within(realRoot, path) && !(await readable(path))) return true;
    }
  }
  return false;
}

/** Whether `real` is in one of the `held` folders, by its name or its macOS data-volume name (path-case.ts `dataVolumeAlias`). */
function isHeld(real: string, held: readonly string[]): boolean {
  const alias = dataVolumeAlias(real);
  return held.some((one) => withinAnyCase(one, real) || (alias !== null && withinAnyCase(one, alias)));
}

const GLOB_WORD = /[*?[]/;

/** At most this many entries are looked at under a folder for a link a search would follow out of it. */
const LINK_LOOK = 10_000;

/**
 * Why a search that follows links (`followedWords`: `rg -L`, `grep -R`, `find -L`) is refused. From a folder outside the
 * run's (and the skill folders it may read, `allowed`), where its links lead cannot be told. In the run's folder, a link
 * under it (among the first `LINK_LOOK` entries, `.git` aside) that leads into, or to a folder holding, one the run may
 * not read (`searchHolds`) is followed there. Null: it may.
 */
async function followRefusal(segment: Pick<ShellSegment, "argv" | "cwd">, realRoot: string, held: readonly string[], allowed: readonly string[], readable?: (path: string) => Promise<boolean>): Promise<EngineAnswer | null> {
  const words = followedWords(segment.argv) ?? (["rg", "rga"].includes(searchProgram(segment.argv[0] ?? "")) && ripgrepConfigFollows() ? searchedWords(segment.argv) : null);
  if (!words) return null;
  for (const folder of words.length ? words.map((word) => shellPath(segment.cwd, word)) : [segment.cwd]) {
    const real = await realOutside(folder);
    if (!within(realRoot, real) && !allowed.some((one) => within(one, real))) {
      return { decision: "deny", message: `${folder} is outside the run's folder and this command follows links (rg -L, grep -R, cp -L, tar -h, zip -r without -y), so where it reads cannot be told. Run it without following links, or inside the run's folder.` };
    }
    const link = await linkOut(real, realRoot, held, readable);
    if (link) return linkRefused(link, "this command");
  }
  return null;
}

/** The first link under `start` (breadth first, at most `LINK_LOOK` entries, `.git` aside) that leads out of the run's folder into, or to a folder holding, one the run may not read. */
async function linkOut(start: string, realRoot: string, held: readonly string[], readable?: (path: string) => Promise<boolean>): Promise<string | null> {
  let budget = LINK_LOOK;
  const queue = [start];
  while (queue.length && budget > 0) {
    const folder = queue.shift()!;
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if ((budget -= 1) < 0) break;
      const path = join(folder, entry.name);
      if (entry.isSymbolicLink()) {
        const target = await realpath(path).catch(() => null);
        if (!target || within(realRoot, target)) continue;
        const into = isHeld(target, held) && !(readable && (await readable(target)));
        if (into || (await searchHolds(target, realRoot, readable, held))) return path;
      } else if (entry.isDirectory() && entry.name !== ".git") queue.push(path);
    }
  }
  return null;
}

/** At most this many folders outside the run's for one shell search, each judged by its real path; past it, too wide. */
export const MAX_COMMAND_SEARCH_PLACES = 32;

const linkRefused = (link: string, what: string): EngineAnswer => ({
  decision: "deny",
  message: `${link} is a link to a folder or file that holds keys, sign-ins or Ensemble's own data, and ${what} follows links. ${what === "this command" ? "Run it without following links (drop rg -L, grep -R, cp -L or tar -h; give zip -y), or remove the link." : what === "this search" ? "Search a folder without the link, or remove the link." : "Name the files themselves, or remove the link."}`,
});

/**
 * Whether `RIPGREP_CONFIG_PATH` in Ensemble's own environment, which the agents it starts inherit, names a config that
 * makes every `rg` follow links (`-L`, `--follow`): then each `rg` search is held as one that follows them.
 */
function ripgrepConfigFollows(env: NodeJS.ProcessEnv = process.env): boolean {
  const path = env.RIPGREP_CONFIG_PATH?.trim();
  if (!path) return false;
  try {
    return /^\s*(?:-[A-Za-z]*L[A-Za-z]*|--follow)\s*$/m.test(readFileSync(path, "utf8"));
  } catch {
    return false;
  }
}

/** A command that sets ripgrep's config file, which can make every later `rg` follow links (`--follow`) where the words do not show it. */
const RIPGREP_CONFIG = /RIPGREP_CONFIG_PATH/;
const RIPGREP_CONFIG_REFUSED: EngineAnswer = {
  decision: "deny",
  message: "Setting RIPGREP_CONFIG_PATH can make rg follow links where the command does not show it. Give rg its options on the command line.",
};

/**
 * A link the command makes (`linkTargets`: `ln -s ~/.config cfg`, `cp -s`, `mklink /d`, `New-Item -ItemType
 * SymbolicLink`) to a file or folder the run may not read, or to one holding them: a later search, copy or archive that
 * follows links, or a program `xargs` feeds names to, would read through it. Refused in every mode, as the link
 * outlives the command. A relative target is read both from the folder the command runs in and from where the link is
 * made, wider either way.
 */
async function linkRefusal(segment: Pick<ShellSegment, "argv" | "cwd">, realRoot: string, held: readonly string[], readable?: (path: string) => Promise<boolean>): Promise<EngineAnswer | null> {
  const made = linkTargets(segment.argv);
  if (!made) return null;
  const at = made.at === null ? null : shellPath(segment.cwd, made.at);
  const bases = [segment.cwd, ...(at === null ? [] : [at, dirname(at)])];
  for (const target of made.targets) {
    for (const full of new Set(bases.map((base) => shellPath(base, target)))) {
      const real = await realOutside(full);
      if (within(realRoot, real)) continue;
      const into = isHeld(real, held) && !(readable && (await readable(real)));
      if (into || (await searchHolds(real, realRoot, readable, held))) {
        return { decision: "deny", message: `${target} is, or holds, keys, sign-ins or Ensemble's own data, so no link to it is made: a search, copy or archive that follows links would read through it.` };
      }
    }
  }
  return null;
}

/** Options that make a listing print words other than the names under its folders (`find -printf`, `fd --format`, `-exec`). */
const FORMATTED = /^(?:-printf|-fprintf|-fprint0?|-exec|-execdir|-ok|-okdir|--format(?:=.*)?|-x|-X|--exec(?:-batch)?(?:=.*)?|--path-separator(?:=.*)?)$/;
/** A search's options that print parts of lines or other words (`grep -o`, `rg -r X`), or read files (`grep -r`): no line filter then. */
const RESHAPES = /^(?:-[A-Za-z]*[orR]|--(?:only|replace|recursive|dereference|files|file=|file$))/;

/**
 * The folders whose names a program prints, one per line, and nothing else: a listing (`find`, `fd`, `ls`, `tree`,
 * `du`, `git ls-files`) or a search that prints only file names (`rg --files`, `rg -l`, `grep -rl`). Null for any other
 * program, or one given an option that prints other words (`FORMATTED`). What it prints lies under these folders, so a
 * program `xargs` feeds it to opens only files there, or what a link there leads to (`fedRefusal`).
 */
function namedFolders(segment: Pick<ShellSegment, "argv" | "cwd">): string[] | null {
  const argv = segment.argv;
  const name = searchProgram(argv[0] ?? "");
  if (argv.slice(1).some((arg) => FORMATTED.test(arg))) return null;
  if (name === "git") return argv[1] === "ls-files" ? [segment.cwd] : null;
  const searches = ["rg", "rga", "grep", "egrep", "fgrep", "ggrep", "rgrep", "ugrep", "ug", "ag", "ack"].includes(name);
  // rg's -L follows links; grep's, ag's and ack's -L prints the files without a match.
  const letters = name.startsWith("rg") ? "l" : "lL";
  if (searches && !argv.slice(1).some((arg) => new RegExp(`^(?:-[A-Za-z]*[${letters}][A-Za-z]*|--files(?:-with(?:out)?-match(?:es)?)?)$`).test(arg))) return null;
  if (searches && !["rg", "rga", "ag", "ack", "rgrep"].includes(name) && searchedWords(argv) === null) return [segment.cwd];
  if (searchedWords(argv) !== null) return searchedFolders(segment);
  if (["ls", "gls", "dir", "vdir"].includes(name)) {
    const words = argv.slice(1).filter((arg) => !arg.startsWith("-"));
    const folders = words.flatMap((word) => {
      const full = shellPath(segment.cwd, word);
      return GLOB_WORD.test(word) ? (globRoots(full, segment.cwd) ?? [full]) : [full];
    });
    return folders.length ? folders : [segment.cwd];
  }
  return null;
}

/** Programs that pass on some of the lines they read, unchanged, and print nothing else (with no file of their own to read). */
const LINE_FILTERS = new Set(["sort", "uniq", "head", "tail", "grep", "egrep", "fgrep", "rg", "cd", "pushd", "popd"]);

/**
 * A program that `xargs` or `parallel` feeds names to and that opens them (`find . | xargs cat`). The names come from
 * the command's other programs, which the parse does not pair up: each must print only names under folders it names
 * (`namedFolders`) or pass lines on unchanged (`LINE_FILTERS`), and none of those folders may hold a link leading to
 * what the run may not read (`linkOut`, followed, as the fed program opens what a link names). Otherwise the names
 * cannot be told from the command (`unseen`, the program), nor can a fed word that is absolute, from `~` or climbs
 * with `..`, which xargs' `-I` can fill in.
 */
async function fedRefusal(placed: readonly ShellSegment[], realRoot: string, held: readonly string[], readable?: (path: string) => Promise<boolean>): Promise<{ answer: EngineAnswer } | { unseen: string } | null> {
  const fed = placed.filter((segment) => segment.fed && programOpensFiles(segment.argv));
  if (!fed.length) return null;
  const program = fed[0]!.argv[0]!;
  if (fed.some((segment) => segment.argv.slice(1).some((arg) => isAbsolute(arg) || arg.startsWith("~") || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(arg)))) return { unseen: program };
  const folders: string[] = [];
  for (const segment of placed) {
    if (segment.fed || !segment.argv.length) continue;
    const named = namedFolders(segment);
    if (named) {
      folders.push(...named);
      continue;
    }
    const name = searchProgram(segment.argv[0]!);
    const grepLike = ["grep", "egrep", "fgrep", "rg"].includes(name);
    const filters = LINE_FILTERS.has(name) && !(grepLike && segment.argv.slice(1).some((arg) => RESHAPES.test(arg))) && (fileOperands(segment.argv).length === 0 || ["cd", "pushd", "popd"].includes(name));
    if (!filters) return { unseen: program };
  }
  if (!folders.length) return { unseen: program };
  for (const folder of new Set(folders)) {
    const link = await linkOut(await realOutside(folder), realRoot, held, readable);
    if (link) return { answer: linkRefused(link, `${searchProgram(program)}, fed the names by xargs,`) };
  }
  return null;
}

/** The program `xargs` feeds names the command does not show (`fedRefusal`), for a caller that asks about it (`asksFed`). */
export async function fedUnseen(placed: readonly ShellSegment[], root: string): Promise<string | null> {
  const fed = await fedRefusal(placed, await realOutside(root), protectedPaths());
  return fed && "unseen" in fed ? fed.unseen : null;
}

/** Why a program `xargs` feeds names the command does not show (`fedRefusal`) is refused where nobody is asked. */
const fedMessage = (program: string) =>
  `${program}: the files xargs gives it come from output Ensemble cannot follow, so the hard floor cannot judge them where nobody is asked. Feed it from find, fd, ls or rg -l in the run's folder, or name the files.`;

/**
 * Why a shell search is refused (`searchedFolders`, `searchHolds`): it reads through a folder that holds what the run
 * may not read, or names more folders outside the run's than are judged one by one (`rg x ~/a{1..1000}`). Null: it may.
 */
async function shellSearchRefusal(segment: Pick<ShellSegment, "argv" | "cwd">, root: string, realRoot: string, held: readonly string[], readable?: (path: string) => Promise<boolean>): Promise<EngineAnswer | null> {
  const folders = searchedFolders(segment);
  const away = folders.filter((folder) => !within(root, resolve(folder)) && !within(realRoot, resolve(folder)));
  if (away.length > MAX_COMMAND_SEARCH_PLACES) return { decision: "deny", message: "This search names more folders outside the run's folder than Ensemble judges at once. Search fewer folders at a time." };
  for (const folder of folders) {
    if (await searchHolds(await realOutside(folder), realRoot, readable, held)) return searchRefused(folder);
  }
  return null;
}

/**
 * The folders a shell search reads through (`searchedWords` in engines/search-words.ts), as full paths, each once: each
 * its words name (a glob's from its wildcard: `globRoots`), else the one it runs in.
 */
function searchedFolders(segment: Pick<ShellSegment, "argv" | "cwd">): string[] {
  const words = searchedWords(segment.argv);
  if (!words) return [];
  if (!words.length) return [segment.cwd];
  const folders = new Set<string>();
  for (const word of new Set(words)) {
    const full = shellPath(segment.cwd, word);
    for (const folder of GLOB_WORD.test(word) ? (globRoots(full, segment.cwd) ?? [full]) : [full]) folders.add(folder);
  }
  return [...folders];
}

/**
 * A tool call as an agent's hook names it (Claude Code's own names, GitHub Copilot CLI's), in the
 * judge's terms: shells as Bash, file reads as Read, file changes as Write, web pages as WebFetch and
 * searches as WebSearch; anything else as it is.
 */
export function hookCall(name: string, input: Record<string, unknown>): EngineCall {
  const named = pathsOf(input);
  const paths = (more: string[] = []) => {
    const all = [...new Set([...named, ...more])];
    return all.length ? { paths: all } : {};
  };
  if (/^(bash|shell|powershell|run_in_terminal)$/i.test(name)) return { tool: "Bash", input: { command: str(input.command) ?? "", ...(str(input.cwd) ? { cwd: str(input.cwd) } : {}) } };
  if (READS.has(name) || WRITES.has(name) || SHELLS.has(name)) return { tool: name, input };
  if (/^(grep|rg|search)$/i.test(name)) return { tool: "Grep", input: paths() };
  if (/^glob$/i.test(name)) return { tool: "Glob", input: { ...paths(), ...(str(input.pattern) ? { pattern: str(input.pattern)! } : {}) } };
  if (/^(ls|list_dir)$/i.test(name)) return { tool: "LS", input: paths() };
  if (/^(view|read|read_file)$/i.test(name) || (/^str_replace_editor$/i.test(name) && input.command === "view")) return { tool: "Read", input: paths() };
  if (/^apply_patch$/i.test(name)) return { tool: "Write", input: paths(patchPaths(patchText(input))) };
  if (/^(create|edit|write|str_replace|str_replace_editor|delete|move|rename)$/i.test(name)) {
    return { tool: "Write", input: paths([str(input.destination), str(input.new_path), str(input.newPath), str(input.to)].filter((value): value is string => Boolean(value))) };
  }
  if (/^(web_?fetch|fetch|url)$/i.test(name)) return { tool: "WebFetch", input: { url: str(input.url) ?? "" } };
  if (/^web_?search$/i.test(name)) return { tool: "WebSearch", input: { query: str(input.query) ?? "" } };
  return { tool: name, input };
}

export async function judgeEngineCall(ctx: JobContext, call: EngineCall): Promise<EngineAnswer> {
  const { tool, input } = call;
  if (tool === "AskUserQuestion") return call.sliceMs ? slicedQuestion(ctx, input, call.sliceMs, call.waitingFor, call.signal) : questions(ctx, input, call.signal);
  if (HARMLESS.has(tool)) return ALLOW;
  if (READS.has(tool) || WRITES.has(tool)) {
    // Where each path really is: a link in the folder can lead out of it. A Glob's own pattern names places too (`globRoots`).
    const realRoot = await realOutside(ctx.root);
    const named = pathsOf(input);
    const globbed = tool === "Glob" ? searchRoots(ctx.root, named, input.pattern) : [];
    if (!globbed) return { decision: "deny", message: GLOB_TOO_WIDE };
    const fullNamed = named.map((path) => toolPath(ctx.root, path));
    const paths = await Promise.all([...new Set([...fullNamed, ...globbed])].map(async (full) => ({ full, real: await realOutside(full) })));
    const write = WRITES.has(tool);
    if (SEARCHES.has(tool)) {
      // Before anyone is asked. A Glob with a pattern is searched where the pattern looks from the folder it names
      // (`Glob {path: "~", pattern: "notes/*.md"}` looks in `~/notes`), that folder judged by its name below; a Grep, in
      // each folder it names (none: the run's own). What the floor lets the run read counts as readable (the skills it
      // was given, Ensemble's code); keys, sign-ins and Ensemble's data do not (`searchHolds`).
      const searched = new Set(tool === "Glob" && globbed.length ? globbed : fullNamed);
      const readable = async (path: string) => !(await outsideFloor(ctx, path, false));
      const held = protectedPaths();
      for (const { full, real } of paths) {
        if (searched.has(full) && (await searchHolds(real, realRoot, readable, held))) return searchRefused(full);
      }
      // An agent's own search may follow links (OpenCode's, ripgrep with --follow): a link under a folder it walks that
      // leads to what the run may not read is refused, like a shell search that follows links (`linkOut`).
      // A search that names no folder walks the run's own.
      const walked = paths.filter(({ full }) => searched.has(full)).map(({ real }) => real);
      for (const real of walked.length ? walked : [realRoot]) {
        const link = await linkOut(real, realRoot, held, readable);
        if (link) return linkRefused(link, "this search");
      }
      // A link in the folder can lead a place out of it too: never more places searched outside it than questions can cover.
      const away = new Set(paths.filter(({ full, real }) => searched.has(full) && !within(realRoot, real)).map(({ real }) => real)).size;
      if (tool === "Glob" && away > MAX_SEARCH_PLACES) return { decision: "deny", message: GLOB_TOO_WIDE };
      if (tool === "Grep" && away > MAX_GREP_PLACES) return { decision: "deny", message: GREP_TOO_WIDE };
    }
    const inside = paths.filter(({ real }) => within(realRoot, real));
    for (const { full, real } of paths) {
      if (within(realRoot, real)) {
        if (write && [full, relative(realRoot, real)].some((path) => path.split(/[\\/]/).includes(".git"))) return { decision: "deny", message: "Files inside .git are off limits. Use git commands instead." };
        // A run whose folder is the workspace never changes Ensemble's git helper there.
        if (write && inAskpass(real)) return { decision: "deny", message: ASKPASS_OFF_LIMITS };
        continue;
      }
      const verdict = await outside(ctx, full, write, { withdrawn: call.signal });
      if (verdict.decision === "deny") return verdict;
    }
    if (!write) return ALLOW;
    const fulls = paths.map(({ real }) => real);
    if (inside.length || !fulls.length) {
      if (ctx.accessMode === "review") return { decision: "deny", message: "This run is read-only: no file changes." };
      const answer = refused(await allowOrRefuse(ctx, "write", true, { toolName: WRITE_TOOL, title: `${tool} ${pathsOf(input)[0] ?? ""}`.trim(), command: pathsOf(input)[0] }, call.signal));
      if (answer.decision !== "allow") return answer;
    }
    for (const full of fulls) await ctx.changes?.note(full);
    return ALLOW;
  }
  if (tool === "WebFetch" || tool === "WebSearch") {
    if (!ctx.network) return { decision: "deny", message: "The internet is off for this run." };
    return refused(await allowOrRefuse(ctx, "network", true, { toolName: tool, title: `${tool} ${str(input.url) ?? str(input.query) ?? ""}`.trim(), command: str(input.url) ?? undefined }, call.signal));
  }
  if (SHELLS.has(tool)) {
    const command = str(input.command);
    if (!command) return ALLOW;
    const cwd = str(input.cwd) ? resolve(ctx.root, expandHome(str(input.cwd)!)) : ctx.root;
    return shell(ctx, command, call.signal, tool === "Bash" && process.platform !== "win32", input.dangerouslyDisableSandbox === true, cwd);
  }
  // MCP tools and anything new: the mode decides, like a command. The run's browser and capture tools are asked
  // about as one group each, so "Allow for this run" on one covers the others (`ruleKind` in tools.ts).
  if (ctx.accessMode === "review") return { decision: "deny", message: "This run is read-only." };
  const group = RUN_TOOL_GROUP.exec(tool);
  return refused(await allowOrRefuse(ctx, "command", true, { toolName: group ? `mcp__ensemble__${group[1]}` : tool, title: `Use ${tool.replace(/^mcp__/, "").replace(/__/g, " → ")}`, command: tool }, call.signal));
}
