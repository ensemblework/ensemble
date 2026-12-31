import { answerFor, answerPending, askBeforeBrowsing, browseFiles, connectedHooks, evidenceUpload, webAccess, connectHook, formatNodeCards, formatPending, HOOK_TOOLS, listPending, nodeCards, listTrusted, trustFolder, trustSharing, untrustFolder, webApprovals, type HookTool, type TrustSharing } from "./approvals.js";
import { formatSessions, listSessions } from "./sessions.js";
import { agentAppNotes, localComputer } from "./agent-apps.js";
import type { ChildProcess } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { hostname, homedir } from "node:os";
import { resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { normalizeApiBase, loadConfig, saveConfig, loadToken, saveToken, clearToken } from "./config.js";
import { bearerHeaders, fetchJson, HttpError } from "./http.js";
import { resolveLauncherCommand } from "./launcher.js";
import { detectInstallMethod, dailyUpdateNotice, installCliUpdate } from "./update.js";
import { VERSION } from "./version.js";
import { signIn, signOut } from "./login.js";
import { resolveCliPaths, readJsonFile } from "./paths.js";
import { openBrowser } from "./browser.js";
import { formatAwake, getAwake, macSetupCommand, parseAwakeArgs, setAwake, sleepNow } from "./awake.js";
import { AWAKE_SUDOERS_FILE } from "@ensemble/shared-types/awake";
import type { CliPaths } from "./paths.js";
import {
  ALREADY_RUNNING_EXIT,
  clearRunnerPidIf,
  DesktopOwnsRuntimeError,
  defaultSidecarDir,
  readRunnerPid,
  resolveSidecarDir,
  runningRunner,
  runtimeLockHolder,
  sidecarAvailable,
  sidecarErrorMessage,
  startRunner,
  stopRunner,
  tailLog,
  waitForOtherRuntime,
  withLocalApi,
  localJson,
} from "./sidecar.js";
import { addFolder, folderLine, folderRequest, listFolders, listKeys, pruneLines, pruneSkills, removeFolder, removeKey, remoteStatus, setKey, withAdminApi } from "./local-commands.js";
import { allowSecret, formatKey, formatSecrets, listSecrets, modeLine, removeSecret, secretKey, secretsMode, setSecret } from "./secrets.js";
import { readSecret } from "./secret.js";
import { chooseEditors, configuredEditors, detectEditors, parseEditorNames, removeEditor, setupEditor } from "./editors.js";
import { commandWithSubcommand, isExecutableOnPath } from "./launcher.js";
import { installRunnerService, uninstallRunnerService } from "./services.js";
import { runMcp } from "./mcp.js";
import { addedLines, addLocalServer, listLocalServers, localServerLines, parseMcpAdd, refreshLocalServer, removeLocalServer } from "./local-mcp.js";
import { addCustomTool, customToolLines, listCustomTools, parseToolAdd, removeCustomTool, toolAddedLines, TOOLS_USAGE } from "./local-tools.js";
import { runSkillsCommand } from "./skills/command.js";
import { formatSandbox, sandboxSetup, sandboxStatus } from "./sandbox.js";
import { captureSites, formatCapture, formatSites, parseSitesArgs, runCaptureScript } from "./capture.js";
import { forgetLogin, formatLogins, listLogins, parseBrowserArgs, readLoginInput, saveLogin } from "./logins.js";
import { formatEngines, formatSearchServices, formatSearchTests, listSearchServices, parseSearchArgs, removeSearchService, saveSearchService, searchDoctorLines, searchStatus, testSearchServices } from "./search-services.js";
import { COMMAND, DOWNLOAD_URL, TESTING } from "./channel.js";

type ArgsOptions = NonNullable<ParseArgsConfig["options"]>;
type ParsedArgs = {
  values: Record<string, string | boolean | undefined>;
  positionals: string[];
};

const HELP = `Ensemble ${TESTING ? "Testing " : ""}${VERSION}: your tasks and coding agents, in the terminal.

  ensemble            Open Ensemble here. Two tabs:
                        Tasks  runs on this computer, and what needs you (answer with a click,
                               a number key, or /allow /deny /answer)
                        Chat   Ensemble Code: ask about this folder, plan, and hand work to
                               Ensemble's agent, Claude Code, Codex, Cursor or GitHub Copilot
                      Ensemble starts on this computer if it is not running, and keeps running
                      tasks after you leave.
  ensemble login      Sign in, so tasks you assign on ensemblework.com run here.

Inside the app, type / for commands: /run, /allow, /deny, /answer, /profile, /agent, /model,
/keys, /trust, /hooks, /login, /status, /help.

Scripts and automation: ensemble help commands
`.replace(/\bensemble\b/g, COMMAND).replace("ensemblework.com", TESTING ? "test.ensemblework.com" : "ensemblework.com");

const COMMANDS_HELP = `Ensemble ${VERSION}: commands for scripts and automation (the app does all of this too).

Usage:
  ensemble login [--api URL] [--name NAME] [--mcp-only] [--no-browser]
  ensemble logout
  ensemble status [--json]
  ensemble mcp
  ensemble mcp setup [editor...] [--all] [--print] [--hosted]
  ensemble mcp remove <editor>
  ensemble mcp editors
  ensemble mcp add <name> [--env NAME[=VALUE]]… -- <command> [args…] | mcp local [list] | refresh <id> | remove <id>
  ensemble tools [list] | add-http <name> --url URL --description TEXT … | add-script <name> --description TEXT … -- <command> [args…] | remove <name>
  ensemble runner [start] [--foreground] | stop | restart | status | logs [-f] | install | uninstall
  ensemble folders [list] | add <path> [--label L] [--read-only] [--repo] | remove <label>
  ensemble keys [list] | set <provider> | remove <provider>
  ensemble secrets [list] | set <NAME> [--allow ORIGIN] | remove <NAME> | allow <NAME> <ORIGIN...>|--none | mode [named|all] | fingerprint
  ensemble needs [list] | answer <n> <allow|deny|option number|"answer">
  ensemble sessions [list] [--json]
  ensemble skills [list] [--space S] [--json] | sync [--json] | where [name] | get <name> | add <source> | prune [path]
  ensemble trust [list] | add [path] | remove <path> | share [on|off]
  ensemble approvals [status] | on | off | websites [ask|allow]
  ensemble browse [status] | on | off
  ensemble evidence [status] | on | off
  ensemble awake [status] [--json] | on | off | lid on|off | mute on|off | tray on|off | max-hours <hours> | setup | sleep
  ensemble web [status] | files|edit|terminal on|off
  ensemble hooks [list] | connect <tool> | disconnect <tool>
  ensemble sandbox [status] | setup
  ensemble capture [status] [--json] | setup [--dry-run] [--json] | sites [list] | sites add|remove never|preview <site>
  ensemble browser logins [list] | save-login <site> [--totp] | forget-login <site>
  ensemble search [status] | set brave | set searxng <address> | remove brave|searxng | test
  ensemble doctor
  ensemble update
  ensemble version | --version | --help`.replace(/\bensemble\b/g, COMMAND);

const HELP_BY_COMMAND: Record<string, string> = Object.fromEntries(Object.entries({
  login: "Usage: ensemble login [--api URL] [--name NAME] [--mcp-only] [--no-browser]",
  logout: "Usage: ensemble logout",
  status: "Usage: ensemble status [--json]",
  mcp: "Usage: ensemble mcp | ensemble mcp setup [editor...] [--all] [--print] [--hosted] | ensemble mcp remove <editor> | ensemble mcp editors\n       ensemble mcp add <name> [--id ID] [--cwd DIR] [--env NAME[=VALUE]]… -- <command> [args…] | ensemble mcp local [list] | refresh <id> | remove <id>\n`add` sets up a local MCP server on this computer: its command and environment stay here, and your own chats and the runs on this computer can use its tools while it is online (the web sees only its name and tools). `--env NAME` takes the value from this shell. `ensemble mcp` offers these servers to the editor it runs for as ensemble_local_tools and ensemble_local_call.",
  runner: "Usage: ensemble runner [start] [--foreground] | stop | restart | status | logs [-f] | install | uninstall",
  folders:
    "Usage: ensemble folders [list] | add <path> [--label L] [--read-only] [--repo] | remove <label>\nFolders the web may run tasks in. A folder is worked in place. --repo shares a git repository instead: every run from the web works in its own clone of it and may end in a pull request.",
  keys: "Usage: ensemble keys [list] | set <provider> | remove <provider>",
  secrets:
    "Usage: ensemble secrets [list] | set <NAME> [--allow ORIGIN] | remove <NAME> | allow <NAME> <ORIGIN...>|--none | mode [named|all] | fingerprint\nSecrets for the agents that run tasks on this computer (API keys, tokens), kept here, encrypted; no model sees a value. `set` reads the value without showing it, or from stdin.\n  allow        where a secret may be sent by reference (https://api.stripe.com). A secret with a destination is never put in a run's environment: runs call that service with the secret_http tool, and git over https to it signs in with it. --none makes it an environment secret again.\n  mode         all (compatibility mode, the default): a run that names no secrets gets every environment secret, and a program it runs can read them. named: a run gets only the secrets its run profile, task or node step names.\n  fingerprint  the key Ensemble on the web encrypts secrets for; compare it with the secret card and this computer's details on the web.",
  needs: "Usage: ensemble needs [list] | answer <n> <allow|deny|option number|\"answer\">\nQuestions and approvals waiting on this computer, including pushes and folder trust, then what your Ensemble Node nodes wait on (answered on Node or in Ensemble).",
  skills:
    "Usage: ensemble skills [list] [--space S] [--json] | sync [--json] | where [name] [--space S] | get <name> [--space S] | add <source> [--skill NAME]… [--all] [--yes] [--space S] [--json] | prune [path] [--json]\nYour skills (learned from your work, and added from a library) as this computer keeps them for editors connected through `ensemble mcp`, which find and load them from here. `sync` brings the copy up to date now (Ensemble and `ensemble mcp` also do it themselves); `where` prints the folder; `get` prints one skill's text. `add` reads a GitHub repository, folder or SKILL.md link, a skills.sh link or an `npx skills add` command on this computer (private repositories with your GitHub token or the GitHub CLI's login, which stay here), shows what it holds and adds the skills you pick to your library, turned on, after you say yes; without a terminal, or with --json, it adds only with --yes. --space takes a space's name or id. `prune` takes out the skill folders an older Ensemble wrote into run folders (`ensemble-*`, `owner-*` and `library-*` in `.claude/skills`, `.github/skills` and the like, with their `.ensemble/skills.json` record and `.git/info/exclude` lines), only while they are as it wrote them: in the folder given, or in every folder this computer's runs used. The runner does it by itself when it starts.",
  sessions: "Usage: ensemble sessions [list] [--json]\nThe coding-agent sessions on this computer, newest first: one conversation with Claude Code, Codex, Copilot or another agent, carried across the tasks continued in it (Continue an earlier task resumes it).",
  trust: "Usage: ensemble trust [list] | add [path] | remove <path> | share [on|off]\nTrusted folders on this computer: in Ask, agents run commands there without asking, and coding agents load the folder's own settings. No mode needs one; Ensemble's own workspace is always trusted.\n`share` shows or sets whether they are trusted in Claude Code, Codex, GitHub Copilot CLI, Cursor and Gemini CLI too (on by default).",
  tools:
    `${TOOLS_USAGE}\nYour own tools that are not MCP, kept on this computer; your own chats and this computer's runs can call them while it is online, and the web sees only each tool's name, description and input schema.\n  add-http     sends the tool's input as JSON (the query for GET and DELETE) to one address from here. Put {{NAME}} in a header for a saved secret (ensemble secrets set NAME, then ensemble secrets allow NAME <origin>); the model never sees it.\n  add-script   runs one program here, without a shell, with the input as JSON on stdin; what it prints is the answer, and a non-zero exit is an error.\n  --read-only  it only reads, so a chat calls it without asking; otherwise each call asks you first.`,
  hooks:
    "Usage: ensemble hooks [list] | connect <claude|codex|copilot-cli|cursor> | disconnect <tool>\nSends permission prompts and questions from tasks Ensemble opens in these tools to Needs me, while the tool's own prompt still works. The hook signs in with a key that can ask Ensemble but never answer.",
  approvals:
    "Usage: ensemble approvals [status] | on | off | websites [ask|allow]\nOn (default): you can approve anything for this computer from the web or phone, and the mode, internet and limits chosen there apply here.\n`websites`: allow (default) lets your nodes open and capture public web sites without asking; ask makes them ask you once per site first. This computer's own addresses and its network's (a router, a NAS) always ask.",
  browse:
    "Usage: ensemble browse [status] | on | off\nOn (default): Ensemble on the web shows the files of tasks run here: the text of the files a run changed, sent when it ends, and any file or folder in a task's folder, read from here when you open it. Never git's own files or files of keys and secrets.",
  awake:
    "Usage: ensemble awake [status] [--json] | on | off | lid on|off | mute on|off | tray on|off | max-hours <hours> | setup | sleep\nKeep this computer awake while Ensemble's runs are active here (on by default), with the lid open or closed; it sleeps as usual once they finish. The hold ends below 20% battery on battery, when the computer runs too hot, or after the longest hold (2 hours by default).\n  on | off          keep awake while Ensemble works\n  lid on|off        also when the lid is closed (on by default)\n  mute on|off       mute the sound while the lid is closed and Ensemble keeps it awake (on by default)\n  tray on|off       the runner's tray icon in a desktop session (on by default)\n  max-hours <h>     the longest one hold lasts, 1 to 24 whole hours\n  setup             macOS: lets Ensemble hold a closed lid; asks for your password once\n  sleep             end the hold and put the computer to sleep now\nThese settings are this computer's own, shared with the Ensemble app here.",
  evidence:
    "Usage: ensemble evidence [status] | on | off\nOn (default): files a run's agent attaches for you (screenshots, reports, logs), and the screenshots and videos a run or a node captures here, go to Ensemble on the web, for you only. Off: they stay on this computer, and the web shows their names as on this computer, not uploaded. Keys, .env files and anything holding a saved secret are never attached.",
  web:
    "Usage: ensemble web [status] | files on|off | edit on|off | terminal on|off\nWhat Ensemble on the web may do on this computer (each on by default):\n  files     show the files of tasks run here, and the code in the Code tab (the same switch as `ensemble browse`)\n  edit      change code from the web's Code tab: accept or reject an agent's changes, edit files, commit, push, pull\n  terminal  open the terminal from the web, for you signed in there in your browser; the same allow-list as here\nNever git's own files or files of keys and secrets.",
  sandbox:
    "Usage: ensemble sandbox [status] | setup\nThis computer's OS sandbox (macOS Seatbelt, Linux bubblewrap or Landlock, Windows sandbox account). It is off by default: a run uses it when its run profile turns the sandbox on. No Docker. On Windows, `setup` asks for permission once; the Ensemble app and the CLI share it.",
  browser:
    "Usage: ensemble browser logins [list] | save-login <site> [--totp] | forget-login <site>\nLogins saved on this computer for Ensemble's browser. When a page your agents or nodes open asks you to sign in, its card offers \"Use saved login\": the browser fills the saved user name and password (and a one-time code from a saved seed) itself. No model, agent or run sees them, and nothing is sent to Ensemble on the web. They are kept in Ensemble's data folder, encrypted with this computer's local key.\n  save-login    asks for the user name, then the password without showing it (or reads them from stdin, one per line). --totp also asks for the one-time-code seed. Sites are https, or this computer's own http://localhost.\n  forget-login  deletes the site's saved login.",
  capture:
    "Usage: ensemble capture [status] [--json] | setup [--dry-run] [--json] | sites [list] | sites add|remove never|preview <site>\nWhat Ensemble Node can capture on this computer: screenshots and video of web pages, Electron apps, other desktop apps (on a private virtual display) and terminals. `setup` installs Playwright's Chromium and ffmpeg into Ensemble's data folder, and prints the one command for system packages; it never runs sudo.\n`sites` lists the sites you never want captured (no screenshot, video, page reading or live view) and those whose captures you preview before anything is sent; `add` and `remove` change them. A site is a host (example.com, which covers its subdomains) or an address (https://mail.example.com). They are kept on this computer only.",
  search:
    "Usage: ensemble search [status] | set brave | set searxng <address> | remove brave|searxng | test\nSearch services that web search on this computer asks before its free engines (DuckDuckGo, Mojeek), which sometimes ask for a check and stop answering for a while. They are kept on this computer, encrypted; no model or run sees a key, and nothing is sent to Ensemble on the web.\n  status       the services saved here, then each free engine's state on this computer: answering or paused, why, and its searches and checks over the last 7 days.\n  set brave    asks for your Brave Search API key without showing it (or reads it from stdin). Brave's free plan is enough for most people: https://brave.com/search/api/\n  set searxng  your own SearXNG's address, such as https://search.example.com or http://localhost:8888. Its settings must allow the JSON format (`json` under `search: formats:` in settings.yml).\n  test         one search on each, to see that it answers.\nBRAVE_SEARCH_API_KEY and SEARXNG_URL in the environment work too, when nothing is saved here.",
  doctor: "Usage: ensemble doctor",
  update: "Usage: ensemble update",
}).map(([key, value]) => [key, value.replace(/\bensemble\b/g, COMMAND)]));

function parsed(args: string[], options: ArgsOptions = {}, allowPositionals = true): ParsedArgs {
  const result = parseArgs({
    args,
    options: {
      help: { type: "boolean", short: "h" },
      ...options,
    },
    allowPositionals,
    strict: true,
  });
  return {
    values: result.values as Record<string, string | boolean | undefined>,
    positionals: result.positionals,
  };
}

function requirePositionals(values: string[], usage: string, count = 1): void {
  if (values.length < count) throw new Error(usage);
}

function stringOption(values: ParsedArgs["values"], key: string): string | undefined {
  const value = values[key];
  return typeof value === "string" ? value : undefined;
}

async function maybeUpdateNotice(command: string | undefined): Promise<void> {
  // mcp talks to an editor over stdio and runner may be a login service; neither has a person reading stderr.
  if (!command || command === "mcp" || command === "runner" || !process.stderr.isTTY) return;
  try {
    const notice = await dailyUpdateNotice({ paths: resolveCliPaths() });
    if (notice) console.error(notice);
  } catch {
    // A failed update check must never break the requested command.
  }
}

async function commandLogin(args: string[]): Promise<void> {
  const result = parsed(args, {
    api: { type: "string" },
    name: { type: "string" },
    "mcp-only": { type: "boolean" },
    "no-browser": { type: "boolean" },
  });
  if (result.values.help) return void console.log(HELP_BY_COMMAND.login);
  const paths = resolveCliPaths();
  const sidecarDir = resolveSidecarDir(import.meta.url);
  const login = await signIn({
    apiBase: stringOption(result.values, "api"),
    name: stringOption(result.values, "name"),
    mcpOnly: Boolean(result.values["mcp-only"]),
    noBrowser: Boolean(result.values["no-browser"]),
    paths,
    onCode(code, url, opened) {
      console.log(`Code: ${code}`);
      console.log(`Open: ${url}`);
      if (!opened && !result.values["no-browser"]) console.error("Open the URL above in your browser to continue.");
    },
  });
  if (login.paired) await offerSandboxSetup(sidecarDir, paths);
  console.log(`Logged in${login.email ? ` as ${login.email}` : ""}.`);
  if (login.paired) {
    console.log(`This computer is paired as "${login.name}". Tasks you assign to it from Ensemble run here.`);
    console.log("");
    console.log("Next:");
    console.log(`  ${COMMAND} folders add <path>    share a folder the agent may work in`);
    console.log(`  ${COMMAND} keys set <provider>   save a model key on this computer (google, openai, anthropic, …)`);
    console.log(`  ${COMMAND} runner install        start the runner now and at every login`);
    console.log(`  ${COMMAND} search set brave      steadier web search with your own Brave Search key (optional)`);
    console.log(`  ${COMMAND} mcp setup             connect your editors`);
  } else {
    if (!login.hasRunner) console.log(`This install has no runner. Install the full CLI to run tasks on this computer: ${DOWNLOAD_URL}`);
    console.log("");
    console.log(`Next: ${COMMAND} mcp setup    connect your editors`);
  }
}

async function commandLogout(args: string[]): Promise<void> {
  const result = parsed(args);
  if (result.values.help) return void console.log(HELP_BY_COMMAND.logout);
  for (const warning of await signOut()) console.error(warning);
  console.log("Logged out.");
}

async function commandMcp(args: string[]): Promise<void> {
  const subcommand = args[0];
  if (subcommand === "setup") return commandMcpSetup(args.slice(1));
  if (subcommand === "remove") return commandMcpRemove(args.slice(1));
  if (subcommand === "editors") return commandMcpEditors(args.slice(1));
  if (subcommand === "add") return commandMcpAdd(args.slice(1));
  if (subcommand === "local") return commandMcpLocal(args.slice(1));
  const result = parsed(args, { api: { type: "string" } });
  if (result.values.help) return void console.log(HELP_BY_COMMAND.mcp);
  await runMcp({ api: stringOption(result.values, "api") });
}

async function commandMcpSetup(args: string[]): Promise<void> {
  const result = parsed(args, {
    all: { type: "boolean" },
    print: { type: "boolean" },
    hosted: { type: "boolean" },
    api: { type: "string" },
  });
  if (result.values.help) return void console.log(HELP_BY_COMMAND.mcp);
  const paths = resolveCliPaths();
  const config = await loadConfig(paths);
  const apiBase = normalizeApiBase(stringOption(result.values, "api") || config.apiBase);
  const token = await loadToken(paths);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  const launcher = resolveLauncherCommand({
    argv1: process.argv[1],
    sidecarAvailable: await sidecarAvailable(sidecarDir),
  });
  let editors = parseEditorNames(result.positionals);
  if (editors.length === 0) {
    const detected = detectEditors().filter((row) => row.found);
    if (result.values.all) editors = detected.map((row) => row.editor);
    else {
      if (!process.stdin.isTTY) {
        console.log(detected.map((row) => `${row.editor}${row.printOnly ? " (print-only)" : ""}`).join("\n") || "No supported editors detected.");
        return;
      }
      editors = await chooseEditors();
    }
  }
  if (editors.length === 0) {
    console.log("No editors selected.");
    return;
  }
  for (const editor of editors) {
    const resultLine = await setupEditor(
      editor,
      { hosted: Boolean(result.values.hosted), apiBase, token, launcher },
      { printOnly: Boolean(result.values.print) },
    );
    console.log(resultLine.message);
  }
}

async function commandMcpRemove(args: string[]): Promise<void> {
  const result = parsed(args);
  if (result.values.help) return void console.log(HELP_BY_COMMAND.mcp);
  requirePositionals(result.positionals, "Usage: ensemble mcp remove <editor>");
  const [editor] = parseEditorNames([result.positionals[0]!]);
  const removed = await removeEditor(editor);
  console.log(removed.message);
}

async function commandMcpAdd(args: string[]): Promise<void> {
  if (args[0] === "--help" || args[0] === "-h") return void console.log(HELP_BY_COMMAND.mcp);
  const request = parseMcpAdd(args);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  const server = await withAdminApi({ sidecarDir, run: (discovery) => addLocalServer(discovery, request) });
  for (const line of addedLines(server)) console.log(line);
}

/** `ensemble mcp local [list] | refresh <id> | remove <id>`: this computer's local MCP servers (`remove` alone is an editor's). */
async function commandMcpLocal(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.mcp);
  const subcommand = args[0] && !args[0].startsWith("-") ? args[0] : "list";
  const rest = subcommand === "list" ? (args[0] === "list" ? args.slice(1) : args) : args.slice(1);
  if (!["list", "refresh", "remove"].includes(subcommand)) throw new Error(HELP_BY_COMMAND.mcp);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  if (subcommand === "list") {
    parsed(rest);
    const servers = await withAdminApi({ sidecarDir, run: (discovery) => listLocalServers(discovery) });
    if (!servers.length) return void console.log("No local MCP servers on this computer. Add one with `ensemble mcp add <name> -- <command> [args]`.");
    for (const server of servers) for (const line of localServerLines(server)) console.log(line);
    return;
  }
  const result = parsed(rest);
  requirePositionals(result.positionals, `Usage: ensemble mcp local ${subcommand} <id>`);
  const id = result.positionals[0]!;
  if (subcommand === "refresh") {
    const server = await withAdminApi({ sidecarDir, run: (discovery) => refreshLocalServer(discovery, id) });
    for (const line of localServerLines(server)) console.log(line);
    return;
  }
  await withAdminApi({ sidecarDir, run: (discovery) => removeLocalServer(discovery, id) });
  console.log(`Removed ${id}. Your chats and runs no longer see it.`);
}

/** `ensemble tools [list] | add-http | add-script | remove <name>`: your own tools that are not MCP, kept on this computer. */
async function commandTools(args: string[]): Promise<void> {
  if (args[0] === "--help" || args[0] === "-h" || (args[0] !== "add-script" && (args.includes("--help") || args.includes("-h")))) return void console.log(HELP_BY_COMMAND.tools);
  const subcommand = args[0] && !args[0].startsWith("-") ? args[0] : "list";
  if (!["list", "add-http", "add-script", "remove"].includes(subcommand)) throw new Error(HELP_BY_COMMAND.tools);
  const rest = subcommand === "list" ? (args[0] === "list" ? args.slice(1) : args) : args.slice(1);
  const request = subcommand === "add-http" ? parseToolAdd("http", rest) : subcommand === "add-script" ? parseToolAdd("script", rest) : null;
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  if (request) {
    const tool = await withAdminApi({ sidecarDir, run: (discovery) => addCustomTool(discovery, request) });
    for (const line of toolAddedLines(tool)) console.log(line);
    return;
  }
  if (subcommand === "list") {
    parsed(rest);
    const tools = await withAdminApi({ sidecarDir, run: (discovery) => listCustomTools(discovery) });
    if (!tools.length) return void console.log("No tools of your own on this computer. Add one with `ensemble tools add-http` or `ensemble tools add-script`.");
    for (const tool of tools) for (const line of customToolLines(tool)) console.log(line);
    return;
  }
  const result = parsed(rest);
  requirePositionals(result.positionals, "Usage: ensemble tools remove <name>");
  const name = result.positionals[0]!;
  await withAdminApi({ sidecarDir, run: (discovery) => removeCustomTool(discovery, name) });
  console.log(`Removed ${name}. Your chats and runs no longer see it.`);
}

async function commandMcpEditors(args: string[]): Promise<void> {
  const result = parsed(args);
  if (result.values.help) return void console.log(HELP_BY_COMMAND.mcp);
  for (const row of detectEditors()) {
    console.log(`${row.editor}\t${row.found ? "found" : "not found"}${row.printOnly ? "\tprint-only" : ""}${row.path ? `\t${row.path}` : ""}`);
  }
}

async function commandRunner(args: string[]): Promise<void> {
  const subcommand = args[0] && !args[0].startsWith("-") ? args[0] : "start";
  const rest = subcommand === "start" ? (args[0] === "start" ? args.slice(1) : args) : args.slice(1);
  if (!["start", "stop", "restart", "status", "logs", "install", "uninstall"].includes(subcommand)) throw new Error(HELP_BY_COMMAND.runner);
  const paths = resolveCliPaths();
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (subcommand === "start") {
    const result = parsed(rest, { foreground: { type: "boolean" } });
    if (result.values.help) return void console.log(HELP_BY_COMMAND.runner);
    if (result.values.foreground) return runForeground(sidecarDir, paths);
    const session = await startRunner({ sidecarDir, paths });
    const running = session ? session.discovery : await runningRunner(paths);
    if (session?.service) {
      console.log(`Started the login service (${session.service}); the runner runs on http://127.0.0.1:${session.discovery.port}. Logs: ${paths.runnerLog}`);
      return;
    }
    if (!session?.child) {
      console.log(running?.owner === "desktop" ? "The Ensemble app is running this computer's Ensemble. Tasks run there; nothing else to start." : "Runner is already running.");
      return;
    }
    console.log(`Runner started on http://127.0.0.1:${session.discovery.port}. Logs: ${paths.runnerLog}`);
    return;
  }
  if (subcommand === "stop") {
    parsed(rest);
    console.log((await stopRunner(paths)) ? "Runner stopped." : "Runner was not running.");
    return;
  }
  if (subcommand === "restart") {
    parsed(rest);
    await stopRunner(paths);
    const session = await startRunner({ sidecarDir, paths });
    console.log(session ? `Runner restarted. Logs: ${paths.runnerLog}` : "Runner is already running.");
    return;
  }
  if (subcommand === "status") {
    parsed(rest);
    await printRunnerStatus(paths);
    return;
  }
  if (subcommand === "logs") {
    const result = parsed(rest, { follow: { type: "boolean", short: "f" } });
    if (result.values.help) return void console.log(HELP_BY_COMMAND.runner);
    await printLogs(paths.runnerLog, Boolean(result.values.follow));
    return;
  }
  if (subcommand === "install") {
    parsed(rest);
    if (!(await sidecarAvailable(sidecarDir))) throw new Error("Runner service install needs the full Ensemble CLI with the packaged sidecar.");
    const launcher = commandWithSubcommand(resolveLauncherCommand({ argv1: process.argv[1], sidecarAvailable: true }), "runner").command;
    await mkdir(paths.logsDir, { recursive: true });
    // The service takes over from a runner started by hand. The app's runtime is left alone; the service waits for it.
    try {
      if (await stopRunner(paths)) console.log("Stopped the runner that was already running; the service starts it again.");
    } catch (error) {
      if (!(error instanceof DesktopOwnsRuntimeError)) throw error;
      console.log("The Ensemble app is running this computer's Ensemble. The service starts the runner when the app quits.");
    }
    console.log(await installRunnerService({ home: homedir(), launcher, logPath: paths.runnerLog }));
    return;
  }
  if (subcommand === "uninstall") {
    parsed(rest);
    for (const warning of await signOut(paths)) console.warn(warning);
    console.log(await uninstallRunnerService({ home: homedir() }));
    // Ending a Windows scheduled task leaves its child running. The app's own runtime stays.
    await stopRunner(paths).catch((error: unknown) => {
      if (!(error instanceof DesktopOwnsRuntimeError)) throw error;
    });
  }
}

/**
 * The form login services run. It stays attached to the sidecar, passes stop
 * signals on, and exits 0 when stopped on purpose so launchd (SuccessfulExit
 * false) and systemd (Restart=on-failure) only restart it after a crash. While
 * another runtime holds the data folder (it holds the runtime lock, or answers)
 * it waits for that one to stop instead of exiting, which would make the
 * service restart in a loop; so it does when its own runtime finds another one
 * took the data folder (exit 75).
 */
async function runForeground(sidecarDir: string, paths: CliPaths): Promise<void> {
  let child: ChildProcess | undefined;
  let stopping = false;
  const onSignal = (signal: NodeJS.Signals) => {
    stopping = true;
    if (child && child.exitCode === null && child.signalCode === null) child.kill(signal);
    else process.exit(0);
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
  try {
    let announced = false;
    for (;;) {
      if ((await runtimeLockHolder(paths)) || (await runningRunner(paths))) {
        if (!announced) {
          const other = await runningRunner(paths);
          console.log(
            other?.owner === "desktop"
              ? "The Ensemble app is running this computer's Ensemble. This runner starts when the app quits."
              : "Another runner is already running. This one starts when it stops.",
          );
          announced = true;
        }
        await waitForOtherRuntime(paths);
        continue;
      }
      const session = await startRunner({ sidecarDir, paths, foreground: true });
      if (!session?.child) {
        // Another launcher started one at the same moment: wait for it above.
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        continue;
      }
      const running = session.child;
      child = running;
      announced = false;
      console.log(`Runner started on http://127.0.0.1:${session.discovery.port}. Logs: ${paths.runnerLog}`);
      const outcome = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
        if (running.exitCode !== null || running.signalCode !== null) return resolve({ code: running.exitCode, signal: running.signalCode });
        running.once("error", reject);
        running.once("exit", (code, signal) => resolve({ code, signal }));
      });
      child = undefined;
      if (running.pid) await clearRunnerPidIf(running.pid, paths);
      const onPurpose = stopping || outcome.code === 0 || outcome.signal === "SIGTERM" || outcome.signal === "SIGINT";
      if (onPurpose) {
        console.log("Runner stopped.");
        return;
      }
      if (outcome.code !== ALREADY_RUNNING_EXIT) throw new Error(`Runner exited ${outcome.code ?? outcome.signal ?? "without a code"}. Logs: ${paths.runnerLog}`);
    }
  } finally {
    process.off("SIGTERM", onSignal);
    process.off("SIGINT", onSignal);
  }
}

async function printRunnerStatus(paths = resolveCliPaths()): Promise<void> {
  const discovery = await runningRunner(paths);
  const pid = await readRunnerPid(paths);
  console.log(`running: ${discovery ? (discovery.owner === "desktop" ? "yes (started by the Ensemble app)" : "yes") : "no"}`);
  console.log(`data: ${paths.dataHome}`);
  if (pid) {
    console.log(`pid: ${pid.pid}`);
    if (pid.startedAt) {
      console.log(`started: ${pid.startedAt}`);
      console.log(`uptime: ${formatDuration(Date.now() - Date.parse(pid.startedAt))}`);
    }
  }
  if (discovery) {
    const status = await remoteStatus(discovery);
    console.log(`paired: ${status.paired ? "yes" : "no"}`);
    console.log(`enabled: ${status.enabled ? "yes" : "no"}`);
    console.log(`folders: ${(status.folders ?? []).length}`);
    for (const folder of status.folders ?? []) console.log(`  ${folderLine(folder)}`);
  }
  const lines = await tailLog(paths.runnerLog, 10);
  if (lines.length) console.log(`last logs:\n${lines.map((line) => `  ${line}`).join("\n")}`);
}

async function printLogs(file: string, follow: boolean): Promise<void> {
  for (const line of await tailLog(file, 100)) console.log(line);
  if (!follow) return;
  let offset = 0;
  try {
    offset = (await readFile(file)).length;
  } catch {
    offset = 0;
  }
  setInterval(() => {
    const stream = createReadStream(file, { start: offset });
    stream.on("data", (chunk) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      offset += buffer.length;
      process.stdout.write(buffer);
    });
    stream.on("error", () => undefined);
  }, 1000);
  await new Promise(() => undefined);
}

const NO_RUNNER = `This install has no runner, so it cannot share folders or keep model keys. Install the full CLI: ${DOWNLOAD_URL}`;

async function commandFolders(args: string[]): Promise<void> {
  const subcommand = args[0] && !args[0].startsWith("-") ? args[0] : "list";
  const rest = subcommand === "list" ? (args[0] === "list" ? args.slice(1) : args) : args.slice(1);
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.folders);
  if (!["list", "add", "remove"].includes(subcommand)) throw new Error(HELP_BY_COMMAND.folders);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  if (subcommand === "list") {
    parsed(rest);
    const folders = await withAdminApi({ sidecarDir, run: listFolders });
    for (const folder of folders ?? []) console.log(folderLine(folder));
    return;
  }
  if (subcommand === "add") {
    const result = parsed(rest, { label: { type: "string" }, "read-only": { type: "boolean" }, repo: { type: "boolean" } });
    requirePositionals(result.positionals, "Usage: ensemble folders add <path> [--label L] [--read-only] [--repo]");
    const request = folderRequest(result.positionals[0]!, { label: stringOption(result.values, "label"), readOnly: Boolean(result.values["read-only"]), repo: Boolean(result.values.repo) });
    const folders = await withAdminApi({ sidecarDir, run: (discovery) => addFolder(discovery, request) });
    for (const folder of folders ?? []) console.log(folderLine(folder));
    return;
  }
  const result = parsed(rest);
  requirePositionals(result.positionals, "Usage: ensemble folders remove <label>");
  await withAdminApi({ sidecarDir, run: (discovery) => removeFolder(discovery, result.positionals[0]!) });
  console.log(`Removed ${result.positionals[0]}.`);
}

async function commandKeys(args: string[]): Promise<void> {
  const subcommand = args[0] && !args[0].startsWith("-") ? args[0] : "list";
  const rest = subcommand === "list" ? (args[0] === "list" ? args.slice(1) : args) : args.slice(1);
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.keys);
  if (!["list", "set", "remove"].includes(subcommand)) throw new Error(HELP_BY_COMMAND.keys);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  if (subcommand === "list") {
    parsed(rest);
    const keys = (await withAdminApi({ sidecarDir, run: listKeys }) ?? []).filter((key) => key.source && key.source !== "none");
    if (!keys.length) {
      console.log("No model keys. Add one on the web (Settings → Models; computers signed in to your account use those keys) or here with `ensemble keys set <provider>`.");
      return;
    }
    const where: Record<string, string> = { you: "this computer", account: "your account", env: "environment", cli: "gh CLI" };
    for (const key of keys) console.log(`${key.provider}\t${where[key.source ?? ""] ?? key.source}\t${key.hint ?? ""}`);
    return;
  }
  const result = parsed(rest);
  requirePositionals(result.positionals, `Usage: ensemble keys ${subcommand} <provider>`);
  if (subcommand === "set") await withAdminApi({ sidecarDir, run: (discovery) => setKey(discovery, result.positionals[0]!) });
  else await withAdminApi({ sidecarDir, run: (discovery) => removeKey(discovery, result.positionals[0]!) });
  console.log(`${subcommand === "set" ? "Saved" : "Removed"} ${result.positionals[0]}.`);
}

async function commandSecrets(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.secrets);
  const subcommand = args[0] && !args[0].startsWith("-") ? args[0] : "list";
  if (!["list", "set", "remove", "allow", "mode", "fingerprint"].includes(subcommand)) throw new Error(HELP_BY_COMMAND.secrets);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  if (subcommand === "list") {
    const { secrets, mode } = await withAdminApi({ sidecarDir, run: listSecrets });
    console.log(formatSecrets(secrets, mode, COMMAND));
    return;
  }
  if (subcommand === "fingerprint") {
    console.log(formatKey(await withAdminApi({ sidecarDir, run: secretKey }), COMMAND));
    return;
  }
  if (subcommand === "mode") {
    const wanted = args[1];
    if (wanted !== undefined && wanted !== "named" && wanted !== "all") throw new Error(`Usage: ${COMMAND} secrets mode [named|all]`);
    const mode = await withAdminApi({ sidecarDir, run: (discovery) => secretsMode(discovery, wanted) });
    console.log(modeLine(mode, COMMAND));
    return;
  }
  const name = args[1]?.trim().toUpperCase();
  if (!name || name.startsWith("-")) throw new Error(`Usage: ${COMMAND} secrets ${subcommand} <NAME>${subcommand === "allow" ? " <ORIGIN...>|--none" : ""}`);
  if (subcommand === "allow") {
    const origins = args.slice(2).filter((arg) => arg !== "--none");
    if (!origins.length && !args.includes("--none")) throw new Error(`Usage: ${COMMAND} secrets allow ${name} <ORIGIN...> (for example https://api.stripe.com), or --none to clear`);
    const allow = await withAdminApi({ sidecarDir, run: (discovery) => allowSecret(discovery, name, origins) });
    console.log(allow.length ? `${name} is used by reference only, sent only to ${allow.join(", ")}; it is no longer put in any run's environment.` : `${name} has no allowed destinations: runs that may have it get it as $${name} again.`);
    return;
  }
  if (subcommand === "set") {
    const allow: string[] = [];
    for (let index = 2; index < args.length; index += 1) {
      if (args[index] === "--allow" && args[index + 1]) allow.push(args[++index]!);
      else if (args[index]?.startsWith("--allow=")) allow.push(args[index]!.slice("--allow=".length));
      else throw new Error(`Usage: ${COMMAND} secrets set <NAME> [--allow ORIGIN]`);
    }
    const value = await readSecret(`Value for ${name} (not shown): `);
    if (!value) throw new Error("Nothing was entered.");
    const saved = await withAdminApi({ sidecarDir, run: (discovery) => setSecret(discovery, name, value, allow.length ? allow : undefined) });
    console.log(saved.allow.length ? `Saved ${name}, used by reference only: runs here send it to ${saved.allow.join(", ")} with secret_http, never seeing it.` : `Saved ${name}. Agent runs on this computer that may have it get it as $${name}.`);
    return;
  }
  await withAdminApi({ sidecarDir, run: (discovery) => removeSecret(discovery, name) });
  console.log(`Removed ${name}.`);
}

async function commandSessions(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.sessions);
  const subcommand = args[0] && !args[0].startsWith("-") ? args[0] : "list";
  if (subcommand !== "list") throw new Error(HELP_BY_COMMAND.sessions);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  const rows = await withAdminApi({ sidecarDir, run: (discovery) => listSessions(discovery) });
  console.log(args.includes("--json") ? JSON.stringify(rows, null, 2) : formatSessions(rows));
}

async function commandSkills(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.skills);
  if (args[0] === "prune") return commandSkillsPrune(args.slice(1));
  const result = parsed(args, { json: { type: "boolean" }, space: { type: "string" }, api: { type: "string" }, skill: { type: "string", short: "s", multiple: true }, all: { type: "boolean" }, yes: { type: "boolean", short: "y" } });
  const paths = resolveCliPaths();
  const config = await loadConfig(paths);
  const skills = result.values.skill;
  await runSkillsCommand(result.positionals, {
    skills: Array.isArray(skills) ? skills.filter((name): name is string => typeof name === "string") : [],
    all: result.values.all === true,
    yes: result.values.yes === true,
    dataHome: paths.dataHome,
    apiBase: normalizeApiBase(stringOption(result.values, "api") || config.apiBase),
    token: await loadToken(paths),
    json: result.values.json === true,
    space: stringOption(result.values, "space"),
  });
}

/** `ensemble skills prune [path]`: the skill folders an older Ensemble wrote into run folders, taken out by the runtime. */
async function commandSkillsPrune(args: string[]): Promise<void> {
  const result = parsed(args, { json: { type: "boolean" } });
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(`This install has no runner. Run \`ensemble skills prune\` from the full CLI: ${DOWNLOAD_URL}`);
  const path = result.positionals[0] ? resolvePath(result.positionals[0]) : undefined;
  const reports = await withAdminApi({ sidecarDir, run: (discovery) => pruneSkills(discovery, path) });
  console.log(result.values.json === true ? JSON.stringify(reports, null, 2) : pruneLines(reports, path).join("\n"));
}

async function commandNeeds(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.needs);
  const subcommand = args[0] && !args[0].startsWith("-") ? args[0] : "list";
  if (!["list", "answer"].includes(subcommand)) throw new Error(HELP_BY_COMMAND.needs);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  if (subcommand === "list") {
    const [rows, cards] = await Promise.all([withAdminApi({ sidecarDir, run: listPending }), nodeCards().catch(() => [])]);
    console.log(formatPending(rows));
    if (cards.length) {
      const { nodeWebUrl } = await import("./tui/node.js");
      console.log(`\n${formatNodeCards(cards, nodeWebUrl((await loadConfig()).appUrl))}`);
    }
    return;
  }
  const [number, ...words] = args.slice(1);
  if (!number || !words.length) throw new Error(HELP_BY_COMMAND.needs);
  await withAdminApi({
    sidecarDir,
    run: async (discovery) => {
      const rows = await listPending(discovery);
      const row = rows[Number(number) - 1] ?? rows.find((item) => item.id === number);
      if (!row) throw new Error(`There is no waiting item ${number}. Run \`ensemble needs\` to see the list.`);
      const answer = answerFor(row, words.join(" "));
      await answerPending(discovery, row, answer);
      console.log(answer.decision === "allow" ? `Sent${answer.reason ? `: ${answer.reason}` : ""}. The task continues.` : "Denied. The agent was told.");
    },
  });
}

async function commandTrust(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.trust);
  const subcommand = args[0] && !args[0].startsWith("-") ? args[0] : "list";
  if (!["list", "add", "remove", "share"].includes(subcommand)) throw new Error(HELP_BY_COMMAND.trust);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  if (subcommand === "list") {
    const rows = await withAdminApi({ sidecarDir, run: listTrusted });
    console.log(rows.length ? rows.map((row) => row.path).join("\n") : "No trusted folders yet. Ensemble's own workspace is always trusted. Add one with `ensemble trust add <path>`.");
    const sharing = await withAdminApi({ sidecarDir, run: (discovery) => trustSharing(discovery) }).catch(() => null);
    if (sharing) console.log(`\n${sharingLine(sharing)}`);
    return;
  }
  if (subcommand === "share") {
    const value = args[1];
    if (value !== undefined && value !== "on" && value !== "off") throw new Error("Usage: ensemble trust share [on|off]");
    const sharing = await withAdminApi({ sidecarDir, run: (discovery) => trustSharing(discovery, value === undefined ? undefined : value === "on") });
    console.log(sharingLine(sharing));
    return;
  }
  if (subcommand === "add") {
    const folder = args[1] ?? process.cwd();
    const row = await withAdminApi({ sidecarDir, run: (discovery) => trustFolder(discovery, folder) });
    console.log(`Trusted ${row.path}. In Ask, agents run commands there without asking, and coding agents load its own settings.`);
    return;
  }
  if (!args[1]) throw new Error("Usage: ensemble trust remove <path>");
  const removed = await withAdminApi({ sidecarDir, run: (discovery) => untrustFolder(discovery, args[1]!) });
  console.log(removed ? `No longer trusted: ${args[1]}.` : `${args[1]} was not trusted.`);
}

function sharingLine(sharing: TrustSharing): string {
  if (!sharing.enabled) return "Trust is not shared with other AI tools. Turn it on with `ensemble trust share on`.";
  const found = sharing.tools.filter((tool) => tool.found).map((tool) => tool.name);
  return found.length
    ? `These folders are also trusted in ${found.join(", ")} on this computer. Turn that off with \`ensemble trust share off\`.`
    : "No other AI tools found on this computer to share trust with (Claude Code, Codex, GitHub Copilot CLI, Cursor, Gemini CLI).";
}

async function commandApprovals(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.approvals);
  const subcommand = args[0] ?? "status";
  if (!["status", "on", "off", "websites"].includes(subcommand)) throw new Error(HELP_BY_COMMAND.approvals);
  if (subcommand === "websites" && args[1] !== undefined && !["ask", "allow", "status"].includes(args[1])) throw new Error(HELP_BY_COMMAND.approvals);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  if (subcommand === "websites") {
    const ask = await withAdminApi({ sidecarDir, run: (discovery) => askBeforeBrowsing(discovery, args[1] === "ask" ? true : args[1] === "allow" ? false : undefined) });
    console.log(
      ask
        ? "Websites: ask. Your nodes ask you once per site before they open or capture a web page there."
        : "Websites: allow. Your nodes open and capture public web sites without asking; this computer's own and its network's addresses still ask. Sign-ins and human checks always come to you.",
    );
    return;
  }
  const on = await withAdminApi({ sidecarDir, run: (discovery) => webApprovals(discovery, subcommand === "status" ? undefined : subcommand === "on") });
  console.log(
    on
      ? "Approvals from the web and phone: on. You can approve anything for this computer from Needs me (with a confirm step for pushes and trust), and the run settings chosen there apply here."
      : "Approvals from the web and phone: off. Pushes, folder trust and paths outside a folder are answered only here (`ensemble needs`), and web settings can only narrow.",
  );
}

async function commandBrowse(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.browse);
  const subcommand = args[0] ?? "status";
  if (!["status", "on", "off"].includes(subcommand)) throw new Error(HELP_BY_COMMAND.browse);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  const on = await withAdminApi({ sidecarDir, run: (discovery) => browseFiles(discovery, subcommand === "status" ? undefined : subcommand === "on") });
  console.log(
    on
      ? "Task files on the web: on. Ensemble on the web shows the files tasks here changed, and files in a task's folder when you open them there. Never git's own files or secrets files."
      : "Task files on the web: off. The web shows only file names and line counts for tasks run here.",
  );
}

async function commandAwake(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.awake);
  const parsed = parseAwakeArgs(args);
  if ("error" in parsed) throw new Error(`${parsed.error}\n${HELP_BY_COMMAND.awake}`);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  if (parsed.kind === "setup") {
    if (process.platform !== "darwin") {
      console.log("Nothing to set up here: Ensemble holds a closed lid on this computer without admin rights.");
      return;
    }
    const { userInfo } = await import("node:os");
    const { spawnSync } = await import("node:child_process");
    console.log("Ensemble asks macOS, once, to let it run exactly `pmset -a disablesleep 1` and `0` (sudo asks for your password).");
    const setup = macSetupCommand(userInfo().username);
    const result = spawnSync(setup.command, setup.args, { stdio: "inherit" });
    if (result.status !== 0) throw new Error("The setup did not finish. Nothing was changed.");
    console.log(`Done. While Ensemble's runs are active, this Mac stays awake with the lid closed. Undo: sudo rm ${AWAKE_SUDOERS_FILE}`);
    return;
  }
  if (parsed.kind === "sleep") {
    const runner = await runningRunner(resolveCliPaths());
    if (!runner) throw new Error(`Ensemble is not running, so it is not keeping this computer awake.`);
    await sleepNow(runner);
    return;
  }
  const status = await withAdminApi({ sidecarDir, run: (discovery) => (parsed.kind === "set" ? setAwake(discovery, parsed.patch) : getAwake(discovery)) });
  console.log(parsed.kind === "status" && parsed.json ? JSON.stringify(status, null, 2) : formatAwake(status, COMMAND));
}

async function commandEvidence(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.evidence);
  const subcommand = args[0] ?? "status";
  if (!["status", "on", "off"].includes(subcommand)) throw new Error(HELP_BY_COMMAND.evidence);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  const on = await withAdminApi({ sidecarDir, run: (discovery) => evidenceUpload(discovery, subcommand === "status" ? undefined : subcommand === "on") });
  console.log(
    on
      ? "Evidence upload: on. Files a run's agent attaches (screenshots, reports, logs) go to Ensemble on the web with the run's result, for you only."
      : "Evidence upload: off. Attached files stay on this computer; the web shows their names as on this computer, not uploaded.",
  );
}

async function commandWeb(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.web);
  const [what = "status", value] = args;
  const keys = { files: "browseFiles", edit: "webEdit", terminal: "webTerminal" } as const;
  if (what !== "status" && (!(what in keys) || !["on", "off"].includes(value ?? ""))) throw new Error(HELP_BY_COMMAND.web);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  const change = what === "status" ? undefined : { [keys[what as keyof typeof keys]]: value === "on" };
  const access = await withAdminApi({ sidecarDir, run: (discovery) => webAccess(discovery, change) });
  const word = (on: boolean) => (on ? "on " : "off");
  console.log(`Ensemble on the web, on this computer:
  files     ${word(access.browseFiles)}  task files and code in the Code tab
  edit      ${word(access.webEdit)}  accept/reject, edit, commit, push from the Code tab
  terminal  ${word(access.webTerminal)}  the terminal, for you signed in on the web`);
}

async function commandHooks(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.hooks);
  const subcommand = args[0] ?? "list";
  if (!["list", "connect", "disconnect"].includes(subcommand)) throw new Error(HELP_BY_COMMAND.hooks);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  if (subcommand === "list") {
    const connected = await withAdminApi({ sidecarDir, run: connectedHooks });
    for (const [tool, name] of Object.entries(HOOK_TOOLS)) console.log(`${connected.includes(tool) ? "connected    " : "not connected"}  ${tool.padEnd(12)} ${name}`);
    return;
  }
  const tool = args[1];
  if (!tool || !(tool in HOOK_TOOLS)) throw new Error(HELP_BY_COMMAND.hooks);
  const result = await withAdminApi({ sidecarDir, run: (discovery) => connectHook(discovery, tool as HookTool, subcommand === "disconnect") });
  console.log(result.message);
}

async function commandSandbox(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.sandbox);
  const subcommand = args[0] ?? "status";
  if (!["status", "setup"].includes(subcommand)) throw new Error(HELP_BY_COMMAND.sandbox);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  if (subcommand === "status") {
    const caps = await withAdminApi({ sidecarDir, run: (discovery) => sandboxStatus(discovery, true) });
    for (const line of formatSandbox(caps)) console.log(line);
    return;
  }
  if (process.platform === "win32") console.log("Setting up the Windows sandbox. Windows asks for permission once.");
  const result = await withAdminApi({ sidecarDir, run: sandboxSetup });
  console.log(result.message);
  for (const line of formatSandbox(result.sandbox)) console.log(line);
  if (!result.ok) process.exitCode = 1;
}

async function commandCapture(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.capture);
  const subcommand = args[0] && !args[0].startsWith("-") ? args[0] : "status";
  if (!["status", "setup", "sites"].includes(subcommand)) throw new Error(HELP_BY_COMMAND.capture);
  if (subcommand === "sites") {
    const parsedSites = parseSitesArgs(args.slice(1));
    if ("error" in parsedSites) throw new Error(parsedSites.error);
    const sitesDir = resolveSidecarDir(import.meta.url);
    if (!(await sidecarAvailable(sitesDir))) throw new Error(NO_RUNNER);
    const sites = await withAdminApi({ sidecarDir: sitesDir, run: (discovery) => captureSites(discovery, parsedSites.change) });
    for (const line of formatSites(sites)) console.log(line);
    return;
  }
  const result = parsed(args[0] === subcommand ? args.slice(1) : args, { json: { type: "boolean" }, "dry-run": { type: "boolean" } }, false);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(`Capture runs in Ensemble's local runtime, which this install does not have. Install the full CLI: ${DOWNLOAD_URL}`);
  const paths = resolveCliPaths();
  if (subcommand === "status") {
    const caps = await runCaptureScript({ sidecarDir, paths, command: "status" });
    if (result.values.json) return void console.log(JSON.stringify(caps, null, 2));
    for (const line of formatCapture(caps)) console.log(line);
    return;
  }
  if (!result.values.json) console.log("Checking what this computer can capture, and installing what Ensemble can install itself.");
  const setup = await runCaptureScript({ sidecarDir, paths, command: "setup", dryRun: Boolean(result.values["dry-run"]), onProgress: (line) => console.error(line) });
  if (result.values.json) console.log(JSON.stringify(setup, null, 2));
  else {
    for (const step of setup.steps) console.log(`${step.ok ? "done" : "failed"}: ${step.name}. ${step.detail}`);
    console.log("");
    for (const line of formatCapture(setup.after)) console.log(line);
  }
  if (!setup.steps.every((step) => step.ok)) process.exitCode = 1;
}

async function commandBrowser(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.browser);
  const parsedArgs = parseBrowserArgs(args, COMMAND);
  if ("error" in parsedArgs) throw new Error(parsedArgs.error);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  if (parsedArgs.subcommand === "logins") {
    console.log(formatLogins(await withAdminApi({ sidecarDir, run: listLogins }), COMMAND));
    return;
  }
  if (parsedArgs.subcommand === "forget-login") {
    const result = await withAdminApi({ sidecarDir, run: (discovery) => forgetLogin(discovery, parsedArgs.origin) });
    console.log(result.forgotten ? `Forgot the login for ${result.origin}.` : `No login was saved for ${result.origin}.`);
    return;
  }
  const typed = await readLoginInput(parsedArgs.origin, parsedArgs.totp);
  if (!typed.username || !typed.password) throw new Error("Give a user name and a password.");
  const saved = await withAdminApi({ sidecarDir, run: (discovery) => saveLogin(discovery, { origin: parsedArgs.origin, ...typed }) });
  console.log(`Saved the login for ${saved.origin} (${saved.username}${saved.totp ? ", with one-time codes" : ""}). Ensemble's browser fills it when you pick "Use saved login" on a sign-in card; nothing is sent to the web.`);
}

async function commandSearch(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) return void console.log(HELP_BY_COMMAND.search);
  const parsedArgs = parseSearchArgs(args, COMMAND);
  if ("error" in parsedArgs) throw new Error(parsedArgs.error);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  if (!(await sidecarAvailable(sidecarDir))) throw new Error(NO_RUNNER);
  if (parsedArgs.subcommand === "status") {
    const status = await withAdminApi({ sidecarDir, run: searchStatus });
    console.log([formatSearchServices(status.services, COMMAND), ...(status.engines.length ? ["", ...formatEngines(status.engines)] : [])].join("\n"));
    return;
  }
  if (parsedArgs.subcommand === "test") {
    const results = await withAdminApi({ sidecarDir, run: testSearchServices });
    console.log(formatSearchTests(results, COMMAND));
    if (results.some((row) => !row.ok)) process.exitCode = 1;
    return;
  }
  if (parsedArgs.subcommand === "remove") {
    const service = parsedArgs.service;
    await withAdminApi({ sidecarDir, run: (discovery) => removeSearchService(discovery, service) });
    console.log(`Removed ${service === "brave" ? "your Brave Search key" : "your SearXNG"} from this computer.`);
    return;
  }
  const service = parsedArgs.service;
  const value = parsedArgs.address ?? (await readSecret("Brave Search API key (not shown): "));
  if (!value) throw new Error("Nothing was entered.");
  const saved = await withAdminApi({ sidecarDir, run: (discovery) => saveSearchService(discovery, service, value) });
  console.log(`Saved ${saved.name} (${saved.hint}). Web search on this computer asks it first, then the free engines. Check it with \`${COMMAND} search test\`.`);
}

/** At login on Windows, turn the sandbox on while someone is there to approve the prompt. */
async function offerSandboxSetup(sidecarDir: string, paths: CliPaths): Promise<void> {
  if (process.platform !== "win32") return;
  try {
    const caps = await withLocalApi({ sidecarDir, paths, adminOnly: true, run: (discovery) => sandboxStatus(discovery, true) });
    if (caps.osSandbox || !caps.setup?.needed) return;
    console.log("Setting up the Windows sandbox so tasks can run safely here. Windows asks for permission once.");
    const result = await withLocalApi({ sidecarDir, paths, adminOnly: true, run: sandboxSetup });
    console.log(result.ok ? result.message : `${result.message} Run \`ensemble sandbox setup\` later to turn it on.`);
  } catch (error) {
    console.error(`Could not set up the sandbox now (${sidecarErrorMessage(error)}). Run \`ensemble sandbox setup\` later.`);
  }
}

async function statusSummary(): Promise<Record<string, unknown>> {
  const paths = resolveCliPaths();
  const config = await loadConfig(paths);
  const token = await loadToken(paths);
  const sidecarDir = resolveSidecarDir(import.meta.url);
  const runner = await runningRunner(paths);
  const pid = runner ? await readRunnerPid(paths) : null;
  const apiReachable = await checkApi(config.apiBase);
  const tokenValid = token ? await checkToken(config.apiBase, token) : false;
  const remote = runner ? await remoteStatus(runner).catch(() => null) : null;
  const keys = runner ? await listKeys(runner).catch(() => []) : [];
  return {
    version: VERSION,
    account: config.account ?? null,
    apiBase: config.apiBase,
    apiReachable,
    loggedIn: Boolean(token),
    tokenValid,
    deviceName: config.deviceName ?? null,
    pairedAt: config.pairedAt ?? null,
    sidecarPresent: await sidecarAvailable(sidecarDir),
    runnerRunning: Boolean(runner),
    runnerPid: pid?.pid ?? null,
    runnerStartedAt: pid?.startedAt || null,
    remoteEnabled: remote?.enabled ?? null,
    folders: remote?.folders ?? null,
    // The key Ensemble on the web encrypts secrets for, to compare with the web (docs/35 §8.7).
    sealKey: remote?.sealKey?.fingerprint ?? null,
    secretsMode: remote?.secretsMode ?? null,
    modelKeys: runner ? (keys ?? []).filter((key) => key.source && key.source !== "none").map((key) => key.provider) : null,
    node: process.version,
    git: Boolean(isExecutableOnPath("git")),
    editors: await configuredEditors(),
  };
}

type Summary = Awaited<ReturnType<typeof statusSummary>>;

function statusLines(status: Summary): string[] {
  const account = status.account as { email?: string; name?: string } | null;
  const folders = status.folders as Array<{ label: string; path: string; kind?: string; access?: string }> | null;
  const keys = status.modelKeys as string[] | null;
  const editors = status.editors as string[];
  const startedAt = typeof status.runnerStartedAt === "string" ? Date.parse(status.runnerStartedAt) : Number.NaN;
  const row = (label: string, value: string) => `${label.padEnd(15)}${value}`;
  const runnerOff = status.sidecarPresent ? "stopped (start with `ensemble runner start`)" : "not included in this install";
  return [
    row("Version", String(status.version)),
    row("Account", account?.email ? `${account.email}${account.name ? ` (${account.name})` : ""}` : "not logged in (run `ensemble login`)"),
    row("API", `${status.apiBase} ${status.apiReachable ? "(reachable)" : "(unreachable)"}`),
    row("Sign-in", !status.loggedIn ? "none" : status.tokenValid ? "valid" : "rejected (run `ensemble login` again)"),
    row("Computer", status.pairedAt ? `paired as "${status.deviceName}"` : "not paired for tasks"),
    row(
      "Runner",
      status.runnerRunning
        ? `running${status.runnerPid ? ` (pid ${status.runnerPid}${Number.isFinite(startedAt) ? `, up ${formatDuration(Date.now() - startedAt)}` : ""})` : ""}${status.remoteEnabled === false ? ", remote work off" : ""}`
        : runnerOff,
    ),
    row(
      "Folders",
      folders === null
        ? "start the runner to list"
        : folders.length
          ? folders.map((folder) => `${folder.label} → ${folder.path}${folder.kind === "repo" ? " (repository)" : ""}${folder.access === "review" ? " (read-only)" : ""}`).join("\n" + " ".repeat(15))
          : "none (add one with `ensemble folders add <path>`)",
    ),
    row("Model keys", keys === null ? "start the runner to list" : keys.length ? keys.join(", ") : "none (add one on the web in Settings → Models, or `ensemble keys set <provider>`)"),
    row("Secret key", typeof status.sealKey === "string" ? `${status.sealKey} (the web shows this on secret cards)` : status.runnerRunning && status.pairedAt ? "none yet (made on the next report to the web)" : "—"),
    row("Secrets", status.secretsMode === "named" ? "named: runs get only the secrets they name" : status.secretsMode === "all" ? "all (compatibility mode): runs that name none get every environment secret" : "start the runner to see"),
    row("Editors", editors.length ? editors.join(", ") : "none configured (run `ensemble mcp setup`)"),
  ];
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "unknown";
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0 ? `${hours}h ${minutes}m ${seconds}s` : minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

async function checkApi(apiBase: string): Promise<boolean> {
  try {
    const response = await fetch(`${apiBase}/health`, { signal: AbortSignal.timeout(5000), ...(TESTING ? { redirect: "error" as const } : {}) });
    return response.ok;
  } catch {
    return false;
  }
}

async function checkToken(apiBase: string, token: string): Promise<boolean> {
  try {
    const response = await fetch(`${apiBase}/api/bridge/today`, { headers: bearerHeaders(token), signal: AbortSignal.timeout(5000), ...(TESTING ? { redirect: "error" as const } : {}) });
    return response.status === 200;
  } catch {
    return false;
  }
}

async function commandStatus(args: string[]): Promise<void> {
  const result = parsed(args, { json: { type: "boolean" } });
  if (result.values.help) return void console.log(HELP_BY_COMMAND.status);
  const status = await statusSummary();
  if (result.values.json) {
    console.log(JSON.stringify({ ...status, channel: TESTING ? "testing" : "production" }, null, 2));
    return;
  }
  for (const line of statusLines(status)) console.log(line);
}

async function commandDoctor(args: string[]): Promise<void> {
  const result = parsed(args);
  if (result.values.help) return void console.log(HELP_BY_COMMAND.doctor);
  const status = await statusSummary();
  const nodeMajor = Number(process.versions.node.split(".")[0]);
  const checks: Array<[string, boolean, string]> = [
    ["Logged in", Boolean(status.loggedIn), "run `ensemble login`"],
    ["API reachable", Boolean(status.apiReachable), `check your network, or the API address ${status.apiBase}`],
    ["Sign-in accepted", Boolean(status.tokenValid), "run `ensemble login` again"],
    ["Runner included", Boolean(status.sidecarPresent), "install the full CLI: https://ensemblework.com/download"],
    ["Computer paired", Boolean(status.pairedAt), "run `ensemble login` and approve “Run tasks”"],
    ["Runner running", Boolean(status.runnerRunning), "run `ensemble runner start` or `ensemble runner install`"],
    ["Git on PATH", Boolean(status.git), "install git; code tasks need it"],
    ["Node 20 or newer", nodeMajor >= 20, "upgrade Node"],
  ];
  let failed = 0;
  for (const [label, ok, fix] of checks) {
    if (!ok) failed += 1;
    console.log(`${ok ? "ok  " : "fail"}  ${label}${ok ? "" : ` — ${fix}`}`);
  }
  // The OS sandbox is off by default: reported, never a failure.
  const runner = await runningRunner(resolveCliPaths());
  const sandbox = runner ? await sandboxStatus(runner).catch(() => null) : null;
  if (sandbox) console.log(sandbox.osSandbox ? "ok    OS sandbox" : `info  OS sandbox: ${sandbox.setup?.needed ? "not set up. Run `ensemble sandbox setup` to try it." : sandbox.reason}`);
  // An agent's app here without its agent (the Cursor app, VS Code with Copilot): a note, not a failure.
  for (const note of runner ? agentAppNotes(await localComputer(runner)) : []) console.log(`note  ${note.label}: ${note.fix}`);
  // Web search's own services (#453): reported, never a failure; an older runner has no such route.
  const searchServices = runner ? await listSearchServices(runner).catch(() => null) : null;
  for (const line of searchServices ? searchDoctorLines(searchServices, COMMAND) : []) console.log(line);
  console.log("");
  for (const line of statusLines(status).slice(5)) console.log(line);
  if (failed) process.exitCode = 1;
}

async function commandUpdate(args: string[]): Promise<void> {
  const result = parsed(args);
  if (result.values.help) return void console.log(HELP_BY_COMMAND.update);
  console.log(await installCliUpdate(fileURLToPath(import.meta.url)));
}

async function main(argv = process.argv.slice(2)): Promise<void> {
  if (argv.length === 0 && process.stdin.isTTY && process.stdout.isTTY) {
    const { runApp } = await import("./tui/index.js");
    return runApp();
  }
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    console.log(HELP);
    return;
  }
  if (argv[0] === "help") {
    console.log(argv[1] === "commands" ? COMMANDS_HELP : HELP);
    return;
  }
  if (argv[0] === "app") {
    const { runApp } = await import("./tui/index.js");
    return runApp();
  }
  if (argv[0] === "--version" || argv[0] === "version") {
    console.log(VERSION);
    return;
  }
  const command = argv[0]!;
  await maybeUpdateNotice(command);
  const rest = argv.slice(1);
  switch (command) {
    case "login":
      return commandLogin(rest);
    case "logout":
      return commandLogout(rest);
    case "status":
      return commandStatus(rest);
    case "mcp":
      return commandMcp(rest);
    case "runner":
      return commandRunner(rest);
    case "folders":
      return commandFolders(rest);
    case "keys":
      return commandKeys(rest);
    case "secrets":
      return commandSecrets(rest);
    case "needs":
      return commandNeeds(rest);
    case "sessions":
      return commandSessions(rest);
    case "skills":
      return commandSkills(rest);
    case "trust":
      return commandTrust(rest);
    case "approvals":
      return commandApprovals(rest);
    case "browse":
      return commandBrowse(rest);
    case "evidence":
      return commandEvidence(rest);
    case "awake":
      return commandAwake(rest);
    case "web":
      return commandWeb(rest);
    case "tools":
      return commandTools(rest);
    case "hooks":
      return commandHooks(rest);
    case "sandbox":
      return commandSandbox(rest);
    case "capture":
      return commandCapture(rest);
    case "browser":
      return commandBrowser(rest);
    case "search":
      return commandSearch(rest);
    case "doctor":
      return commandDoctor(rest);
    case "update":
      return commandUpdate(rest);
    default:
      throw new Error(`Unknown command "${command}". Run \`ensemble --help\`.`);
  }
}

// `ensemble … | head` closes the pipe early; that is not an error.
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EPIPE") process.exit(process.exitCode ?? 0);
    throw error;
  });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Error: ${message.replace(/\s+/g, " ").trim()}`);
  process.exitCode = 1;
});
