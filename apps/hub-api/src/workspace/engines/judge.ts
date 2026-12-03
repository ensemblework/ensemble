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
import { isAbsolute, relative, resolve, sep } from "node:path";
import { checkGit, expandHome, GuardError, harmlessPath, holdsProtected, isNeverProgram, isRemoteProgram, NETWORK_DEVICE, OTHER_ENVIRONMENTS, outsideRefusal, shellPath, showsEnvironments, within } from "../guard.js";
import { gitSubcommand } from "../clone.js";
import { atEachPlace, knownValues, MAX_COMMAND, parseShell } from "../shell-parse.js";
import {
  allowOrRefuse,
  askPerson,
  assignedValues,
  attachedValues,
  cloneForAgent,
  floorRefusal,
  gate,
  granted,
  outsideArgs,
  outsideFloor,
  outsidePath,
  plainArgs,
  quietArgs,
  realOutside,
  RUN_RULE_SOURCE,
  segmentReadsOnly,
  unseenMessage,
  unseenPath,
  valuedSegment,
  WRITE_TOOL,
  type JobContext,
} from "../tools.js";
import { gitWrites } from "../git-read.js";
import type { ShellSegment } from "../shell-parse.js";
import { dangerousCommand, dangerousMessage } from "../../device-tools/dangerous.js";
import { inSkillFolder, skillRootsHere, skillScript } from "./skills.js";
import { inAgentState } from "./agent-state.js";

/** `signal` aborts when the agent stops waiting for this answer (its call timed out or was cancelled): a question it asked is withdrawn. */
export type EngineCall = { tool: string; input: Record<string, unknown>; signal?: AbortSignal };
export type EngineAnswer = { decision: "allow" | "deny"; message?: string; updatedInput?: Record<string, unknown> };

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
 * asked about like a command. web_search, web_read and web_map only read the public web, in this computer's own browser,
 * and refuse by themselves when the run has the internet off (its browser operation is loopback-only).
 */
export const ENSEMBLE_OWN_TOOLS = ["ask_person", "report_result", "attach_evidence", "ensemble_list_tasks", "ensemble_search", "ensemble_create_task", "ensemble_context", "ensemble_actions", "ensemble_apps", "secret_http", "web_search", "web_read", "web_map"] as const;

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
  // The agents' own skill folders are read in every mode, as the agent reads them when it loads a skill.
  if (!write && inSkillFolder(real) && !outsideRefusal(real, false)) return ALLOW;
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

/** Where a glob that names its place looks (`~/notes/*.md`, `/srv/app/src`): the folder before its first wildcard. */
export function globRoot(pattern: unknown): string | null {
  const text = str(pattern)?.trim();
  if (!text || !/^(?:~(?=[\\/]|$)|[\\/]|[A-Za-z]:[\\/])/.test(text)) return null;
  return text.split(/[*?[{]/)[0]!.replace(/[^\\/]*$/, "") || "/";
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
  if (command.length > MAX_COMMAND) return { decision: "deny", message: OPAQUE };
  // The hard floor's dangerous commands (wiping disks, locking the owner out, …): refused whatever the mode or anyone's answer.
  const hit = dangerousCommand(command);
  if (hit) return { decision: "deny", message: dangerousMessage(hit) };
  const parsed = parseShell(command, cwd);
  // The hard floor cannot hold paths it cannot tell: refused in every mode, as nobody can judge them on a card either.
  if (parsed.some((segment) => segment.opaque)) return { decision: "deny", message: OPAQUE };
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
        if (error instanceof GuardError) return { decision: "deny", message: error.message };
        throw error;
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
  const mark = (path: string, write: boolean) => touched.set(path, (touched.get(path) ?? false) || write);
  const writesIn: string[] = [];
  const roots = skillRootsHere();
  // Paths are judged where they really are: a link in the folder can lead out of it, a `..` after one back in.
  const realRoot = await realOutside(ctx.root);
  const placed = atEachPlace(parsed);
  // The hard floor judges each word with the values the command gives its variables put in (`X=…; cat $X`).
  const known = knownValues(parsed);
  for (const each of placed) {
    const writes = each.argv.length > 0 && !(await segmentReadsOnly(each));
    const segment = valuedSegment(each, known);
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
  // Any plain argument can name a file in the folder its program runs in. In a folder outside the run's (`cd ~ && cat
  // .ssh/id_rsa`) each is held to the hard floor; in the run's folder, each a link there leads out of it (`notes` linked
  // to a key). The mode is asked about the folder itself below.
  for (const each of placed) {
    if (!each.argv.length) continue;
    const inside = within(realRoot, await realOutside(each.cwd));
    const writes = !(await segmentReadsOnly(each));
    const segment = valuedSegment(each, known);
    for (const arg of [...plainArgs(segment.argv), ...attachedValues(segment.argv)]) {
      // Home paths and absolute paths in the run's folder are `outsideArgs`' (and not paths at all where a program takes text or a pattern).
      if (arg.startsWith("~") || (inside && (isAbsolute(arg) || /[*?[]/.test(arg)))) continue;
      const full = isAbsolute(arg) ? arg : `${segment.cwd}${sep}${arg}`;
      if (inside && within(realRoot, await realOutside(full))) continue;
      const message = await floorRefusal(full, writes, realRoot);
      if (message) return { decision: "deny", message };
    }
  }
  // A file the command opens or redirects to that its words do not show (`cat "$f"`, `> /tmp/$X`): the hard floor cannot
  // judge it, so it runs only where the person is asked about the command.
  const unseen = placed.map((segment) => unseenPath(segment, known)).find((word) => word !== null);
  if (unseen && gate(ctx, "command", true) !== "prompt") return { decision: "deny", message: unseenMessage(unseen) };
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
  // Outside the OS sandbox: unattended goes ahead; a command whose every outside path is in a folder the
  // person already let the run work in (the reason the sandbox stopped it) goes ahead in Review only; else ask once.
  if (unsandboxed && ctx.sandboxed) {
    const explained = ctx.accessMode === "auto" && touched.size > 0 && [...touched.keys()].every((path) => granted(ctx, path));
    if (asked || explained) return noted(ALLOW);
    return noted(refused(await allowOrRefuse(ctx, "escape", true, { toolName: "Bash (outside the sandbox)", title: `Run ${command.slice(0, 120)} outside the sandbox? The sandbox stopped it.`, command }, withdrawn)));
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
  "Which files this command reaches cannot be told from its words (a `cd -` or `popd` with nowhere known to go back to, a `cd` or `~` after it sets CDPATH or HOME, or a command too long or intricate to read: very many programs, paths, folders or brace-list words). Name the folders and files themselves, or put a long script in a file and run that.";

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
 * card with the same options and a typed answer.
 */
async function questions(ctx: JobContext, input: Record<string, unknown>, withdrawn?: AbortSignal): Promise<EngineAnswer> {
  const list = Array.isArray(input.questions) ? (input.questions as Array<Record<string, unknown>>) : [];
  const answers: Record<string, string> = {};
  for (const item of list) {
    const question = str(item.question);
    if (!question) continue;
    const options = (Array.isArray(item.options) ? item.options : [])
      .map((option) => (option && typeof option === "object" ? str((option as { label?: unknown }).label) : null))
      .filter((label): label is string => Boolean(label));
    const recommended = options.find((label) => /\(recommended\)/i.test(label)) ?? options[0] ?? null;
    if (ctx.job.unattended) {
      if (!recommended) return { decision: "deny", message: "Nobody is watching this run. Decide yourself and list the decision in your summary." };
      answers[question] = recommended;
      ctx.decisions?.push({ question, options, recommended });
      await ctx.event("decision", { question, options, recommended, by: "unattended" });
      continue;
    }
    await ctx.progress(`Waiting for your answer: ${question.slice(0, 80)}`);
    const answer = await askPerson(ctx, { event: "question", toolName: "question", title: question, options, allowCustom: true, recommended }, withdrawn);
    if (answer.decision !== "allow" || !answer.answer) return { decision: "deny", message: "The person did not answer this question. Make a sensible choice, say which in your summary, and continue." };
    answers[question] = answer.answer;
  }
  return { decision: "allow", updatedInput: { ...input, answers } };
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
export async function judgeFloor(root: string, call: EngineCall, options: { neverPrograms?: boolean } = {}): Promise<EngineAnswer> {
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
    for (const segment of options.neverPrograms === false ? [] : parsed) {
      const program = segment.argv[0];
      if (program && isNeverProgram(program)) return { decision: "deny", message: `${program.split(/[\\/]/).pop()} is not run by agents in Ensemble (privilege, persistence or system settings).` };
    }
    const known = knownValues(parsed);
    for (const each of atEachPlace(parsed)) {
      if (showsEnvironments(each.argv)) return { decision: "deny", message: OTHER_ENVIRONMENTS };
      const writes = each.argv.length > 0 && !(await segmentReadsOnly(each));
      // Nobody is asked here: a file the words do not show is refused (`unseenPath`); the others are judged with the command's own values put in.
      const unseen = unseenPath(each, known);
      if (unseen) return { decision: "deny", message: unseenMessage(unseen) };
      const segment = valuedSegment(each, known);
      // Every path a program names (its plain arguments too, in each folder it may run in) and every redirect.
      const named = segment.argv.length
        ? [...outsideArgs(root, segment.argv, segment.cwd), ...[...plainArgs(segment.argv), ...attachedValues(segment.argv)].map((arg) => shellPath(segment.cwd, arg))]
        : [];
      for (const path of named) {
        const refused = await guarded(path, writes);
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
    const glob = call.tool === "Glob" ? globRoot(input.pattern) : null;
    for (const path of [...pathsOf(input), ...(glob ? [glob] : [])]) {
      const refused = await guarded(path, WRITES.has(call.tool));
      if (refused) return refused;
      // A search reads everything under its folder: never one that holds keys, sign-ins or Ensemble's own data or code.
      if (SEARCHES.has(call.tool) && holdsProtected(await realOutside(toolPath(root, path)))) {
        return { decision: "deny", message: `${path} holds keys, sign-ins or Ensemble's own data, so it is not searched as a whole. Search a folder inside it.` };
      }
    }
  }
  return ALLOW;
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
  if (tool === "AskUserQuestion") return questions(ctx, input, call.signal);
  if (HARMLESS.has(tool)) return ALLOW;
  if (READS.has(tool) || WRITES.has(tool)) {
    // Where each path really is: a link in the folder can lead out of it.
    const realRoot = await realOutside(ctx.root);
    const paths = await Promise.all(pathsOf(input).map(async (path) => ({ full: toolPath(ctx.root, path), real: await realOutside(toolPath(ctx.root, path)) })));
    const write = WRITES.has(tool);
    const inside = paths.filter(({ real }) => within(realRoot, real));
    for (const { full, real } of paths) {
      if (within(realRoot, real)) {
        if (write && [full, relative(realRoot, real)].some((path) => path.split(/[\\/]/).includes(".git"))) return { decision: "deny", message: "Files inside .git are off limits. Use git commands instead." };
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
  const group = /^mcp__ensemble__(browser|capture)_/.exec(tool);
  return refused(await allowOrRefuse(ctx, "command", true, { toolName: group ? `mcp__ensemble__${group[1]}` : tool, title: `Use ${tool.replace(/^mcp__/, "").replace(/__/g, " → ")}`, command: tool }, call.signal));
}
