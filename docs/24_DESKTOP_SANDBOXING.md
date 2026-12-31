# 24 · Workspace sandboxing and execution permissions

Choose a run mode, working folder and access limits when assigning work. The same controls apply in the desktop app, CLI and permitted server execution. Use [Workspace and assigned agents](06_MODULE_WORKSPACE_AND_SURFACES.md) to start a run and review its result.

## 1. The OS sandbox is off by default

The OS sandbox (§2) is an ordinary option, off by default. Settings → Agents → **Sandbox by default** turns it on for new tasks; a run profile or the Assign dialog turns it on for its own runs. It is permissive: it keeps keys, sign-ins, Ensemble's own data, other accounts and the system closed, and lets the everyday side effects of a coding run through (§3, Developer folders); a command it still stops is the one boundary case that can leave it (§3, Outside the sandbox). With it off, everything else still applies to every run: the floor (§3, §6), the run mode (§4), folder trust and the judge ([30](30_ENGINES.md)). `ensemble sandbox setup` and the sandbox status keep working for people who turn it on.

The Assign dialog, the assistant (in Ensemble and through the MCP), Ensemble Node and the CLI send the run profile's choice; a request to `POST /api/agent/assign` that leaves `sandbox` out follows Sandbox by default (`sandboxFor` in `workspace/assign.ts`). A server whose own runner runs code (`ENSEMBLE_SERVER_RUNNER` on, and not the desktop app's or the CLI's runtime) keeps its runs in the sandbox unless the request turns it off, and keeps the settings saved on it as they are.

Settings saved before the sandbox was made off by default hold it on by default. At startup, `switchSandboxBetaOff` (`lib/sandbox-beta.ts`) turns Sandbox by default and every saved run profile's sandbox off once, in the hosted server's database and in the desktop app's and the CLI's local database, and records it in the owner's `ui.sandbox-beta` preference. Every settings save records it too, so a choice made afterwards, the sandbox turned on included, is kept.

## 4. Trust and run modes

Choose **Ask**, **Review only** or **Run unattended** in the Assign dialog. You do not need a trusted folder or OS sandbox to choose any mode. The floor in §3, the never-run programs in §6 for Ensemble's own agent and the limits the person chose (Git choice, internet off, read-only folder, `none`) are the only refusals; everything else goes ahead or asks on Needs me. A coding agent's program that runs as the administrator or changes the computer is asked about in every mode, Run unattended too ([30 §1](30_ENGINES.md#1-claude-code-as-the-engine-implementation-reference)). The checks a task's acceptance criteria name, which Ensemble runs again when an assigned run ends, are asked about once per run on one card in Ask and Review only, in trusted folders too, and go ahead only in Run unattended ([16 §9](16_CODE_TAB.md#9-the-agent-implementation-reference)).

| Mode | Behaviour |
| --- | --- |
| Ask | Commands and edits ask, unless the folder is trusted (a saved path rule, or the workspace with Settings → *Run commands in the Ensemble workspace without asking*); commands that only read inside the folder do not; internet use asks; changing another folder asks once for it |
| Review only | Commands, edits and the internet go ahead in the run's folder; only real decisions reach Needs me, plus one question per other folder it changes and before a command to another computer (`ssh`, `scp`, `nc`…) or a command outside the OS sandbox |
| Run unattended | Never waits for a person: works across the workspace and the person's own folders, takes recommended answers and lists them in the result |
| Read-only access | A separate lower-level grant: no file changes, no internet. Ensemble's own agent runs commands with the folder read only in its sandbox; a coding agent runs only commands that plainly read (and, with the sandbox on, version checks and redirects into the temporary folders), is refused one that changes files and is asked about anything else (refused when unattended), as its own sandbox leaves the folder writable ([30 §9](30_ENGINES.md#9-the-workers-report-and-evidence), *Read-only runs*) |

Trust is per computer and path. Ensemble's workspace is always trusted; other folders are trusted by a local decision (`ensemble trust`). System folders, the home folder and Ensemble's source are refused. Trust quiets Ask in that folder and lets an engine load the folder's own settings.

Trust sharing (`trust-share.ts`, `ensemble trust share on|off`, on by default per computer) also marks trusted folders as trusted in Claude Code, Codex, GitHub Copilot CLI, Cursor, Gemini CLI, Qwen Code (`~/.qwen/trustedFolders.json`, Gemini's format) and Mistral Vibe (`trusted` in `~/.vibe/trusted_folders.toml`; a folder Vibe had under `untrusted` moves back there when the mark is removed), so a handed-off task does not stop at their own trust prompt.

Kimi Code has no file to share: a run in a folder trusted by name gets `KIMI_CODE_TRUST_WORKSPACE=1` for that run only. Only installed tools are touched; Ensemble removes only marks it added, and turning sharing off removes them all. The mark list and backups of each edited file sit beside `remote.json`.

A run Ensemble starts carries the same trust: in a folder the person trusted by name (for good or for this task), Claude Code loads the folder's own `.claude/` settings and Codex treats it as trusted, as in their own terminal; in folders inside it, the workspace and fresh clones neither does ([30 §1–§2](30_ENGINES.md)).

In every mode, a command that only reads files inside the folder (`ls`, `cat`, `grep`, git's read-only subcommands such as `git status` or `git log` in a repository that starts nothing of its own…; links and globs followed) runs without asking, for Ensemble's agent and the engines alike (`quietArgs`, [30 §1](30_ENGINES.md#1-claude-code-as-the-engine)).

Tool-call gates apply to Ensemble and in-process external engines; a handoff into a tool's own app or terminal uses that tool's controls ([30](30_ENGINES.md)).

Grok Build, OpenCode, Antigravity, Mistral Vibe and Kimi Code, and Gemini CLI and Qwen Code outside macOS, have no OS sandbox Ensemble can turn on. With the sandbox off (the default) they run as any agent does; with the sandbox on, the Assign dialog runs them with it off and says so, and a request that asks for it stops at once. The judge still answers every call they ask about ([30 §3.3](30_ENGINES.md#33-grok-build-opencode-gemini-cli-antigravity-mistral-vibe-qwen-code-and-kimi-code)).

## 3. Work folder and outside access

Choose a fresh checkout, an earlier run’s folder or a folder of your own. Every choice gets the same boundary checks: symbolic links are resolved, blocked roots are rejected and resource and checkout locks reserve the work. Broad home, system, account, mount and app-data folders cannot be trusted just by naming their path (`blockedReason` in `workspace/guard.ts`, the same rule as the Code tab's terminal, [16 §5](16_CODE_TAB.md#5-the-terminal-for-you-only)).

A path outside the run's folder falls in one of three zones (`zoneOf`, `outsidePath` in `workspace/tools.ts`; `commandGate` in `workspace/trust.ts`):

| Zone | Reading | Changing |
| --- | --- | --- |
| Elsewhere in the Ensemble workspace | Goes ahead | Run unattended: goes ahead. Review only and Ask: asks once for that folder |
| Temporary folders | Goes ahead | Goes ahead, except in Ask |
| Beyond the workspace | Per `outsideAccess` below | Run unattended: goes ahead (unless `none`). Otherwise per `outsideAccess` |

"Asks once for that folder" names the folder, not the file (`grantFolder`): a workspace project (`runs/<name>`, `files/<id>` or a top-level folder), else the repository the path is in, else its own folder. A folder too broad to hand over (the home folder, a disk, Desktop) or one that holds keys, Ensemble's data, its git helper or its code (`holdsProtected`, e.g. `~/.codex` or the workspace root) narrows to the path and is allowed that once only.

Once allowed, the run works there freely for the rest of the run, the grant is kept as a run rule (`RUN_RULE_SOURCE`, tool `outside`) and a task that continues this one inherits it. A read the person allowed where reading asks (`none`) is kept apart (tool `outside-read`) and never lets the run write there. A command that changes the folder asks one question naming the command and the folder; Needs me answers it with **Allow for this run** or **Deny**.

Nothing a mode covers is refused: a folder question the person answers no is the only refusal.

The coding agents' own skill folders (`~/.agents/skills`, `~/.claude/skills`, `~/.codex/skills`, `~/.copilot/skills`, their plugin folders and the others in [30 §10](30_ENGINES.md#10-support-matrix)) and the skill folders a run was given (this install's `share/skills`, its own space in `<data>/skills`, the texts kept for it in `<data>/run-skills`; `JobContext.skillReads`, [04 §2.3](04_MODULE_SKILL_FORGE.md#23-the-skills-block-pointers-not-copies)) are read in every mode, `none` included, and running a skill's script there (`python3 ~/.agents/skills/x/scripts/search.py …`, or from that folder) is a read of it, not a change.

Writing there is a change like any other folder's.

The run's own agent keeps the state of its own session where it always does (`agentState` in `workspace/engines/agent-state.ts`, once the agent reported its session's id as `agentSession`): GitHub Copilot's `session-state/<session>` in `COPILOT_HOME` (else `~/.copilot`); Claude Code's `<session>.jsonl`, `<session>/` and `todos/<session>-*` for the run's folder in `CLAUDE_CONFIG_DIR` (else `~/.claude`); Codex's rollout of the thread in `sessions` (`CODEX_HOME`, else `~/.codex`); Cursor's chat in `~/.cursor/chats`; OpenCode's stored session in its data folder's `opencode/storage` (`XDG_DATA_HOME`, else `~/.local/share`). The agent reads all of it in every mode, `none` included, without a question, as its temporary folder. It writes without a question only in its scratch: Copilot's `session-state/<session>/files` (Ensemble starts Copilot with `--disallow-temp-dir`, so it keeps scratch files there) and Claude Code's `<session>/` folder; each such write is kept with the run's outside changes (an `outside` event, zone `agent-state`). Transcripts, rollouts, chats and stored messages, which the owner reads and a resumed session loads, are judged as usual when written. Only that agent's, only that session's: another session's state (the person's own included), another agent's folders, an agent's config, plans, sign-in or plugins, and key, credential or `.env` files (`credentialPathReason`) are judged as usual, after the hard floor.

`outsideAccess` (Settings → Assistant, or per run under Assign → More options) covers folders beyond the workspace:

| Value | Behaviour |
| --- | --- |
| `read` (default) | Reads go ahead; changing a folder asks once per folder (Run unattended: goes ahead) |
| `read-write` | Reads and changes go ahead |
| `none` | Where the OS sandbox enforces it, reads ask too, and Run unattended refuses (nobody can answer) |

None of these grants keys, browser data, app database or discovery files, or control of another process.

Whatever the setting and mode, `outsideRefusal` (`workspace/guard.ts`) refuses keys, sign-ins and browser data (`SECRET_PATHS`), another account's files (in `/Users`, `/home` or the folder holding the person's home folder, other than their own and `/Users/Shared`), Ensemble's own data (a run reads there only the skill folders it was given, before this floor) and its git sign-in helper (`<workspace>/.askpass`), and refuses writes to the read-only copies of attached files (`<workspace>/files`), start-up files (shell profiles, `.gitconfig`, launch agents), where consent and permissions are kept (`CONSENT_PATHS`: the desktop portal's permission store `~/.local/share/flatpak/db`, `~/.config/dconf`, `~/.local/share/xdg-desktop-portal`, macOS's `~/Library/Application Support/com.apple.TCC`), system folders, Ensemble's own code and the home folder itself.

The device files every program uses (`/dev/null`, `/dev/zero`, `/dev/full`, `/dev/random`, `/dev/urandom`, `/dev/tty`, `/dev/stdin`, `/dev/stdout`, `/dev/stderr`, `/dev/fd/N`, `/proc/self/fd/N`) are never judged (`harmlessPath`). `/dev/shm` is a temporary folder (`inTemp`). A path through the command's own folder or root (`/proc/self/cwd/…`, `/proc/self/root/…`) is judged as the path it leads to, and one through an open file that cannot be followed (`/dev/fd/3/…`) is refused. Another process's environment, memory, command line, open files, folder and root (`/proc/<pid>/environ`, `mem`, `cmdline`, `fd`, `cwd/…`, `root/…`) are refused in every mode and never followed, since they can hold its keys (the Ensemble runtime's tokens among them), as is a `/proc` or `/dev/fd` path that still holds a `..` (`/proc/self/../1/environ`); the command's own `/proc/self` is its own to read. Temporary folders, tool caches and other projects are ordinary outside paths.

### Keys closed to the agents' own tools

Codex's, GitHub Copilot's and Cursor's own sandboxes limit writes only, and some of their calls never reach the judge (Codex's commands it counts as safe, Cursor's own grep and glob, a program or script they start). With the run's sandbox on, on Linux, Ensemble starts each of them inside a thin read-deny of its own (`engines/read-mask.ts`), so nothing they or their commands run can read keys, sign-ins, browser data (`SECRET_PATHS`) or Ensemble's data (`ensembleDataDenies`):

| Linux sandbox | How the places are closed |
| --- | --- |
| bubblewrap | The whole system is mounted back as it is (`--dev-bind / /`), and each closed folder is covered by an empty one, each closed file by an empty device. The network, the process group and the agent's own sandbox are untouched |
| Landlock (where bubblewrap is blocked) | Everything is granted except the closed places, by walking from `/` down to each one and granting its siblings. A link to a folder that holds a closed place is not granted; its target is walked where it really is. A new file made later directly in a folder on that walk (the home folder itself) cannot be read back |

Each agent keeps its own sign-in (Codex `~/.codex/auth.json`; Copilot the GitHub CLI's `~/.config/gh`, which it signs in with), and nothing holding the run's folder, Ensemble's helper scripts or Copilot's MCP file is closed. The wrapper is checked once per computer; where it cannot start, the agent starts as before and the run records why (event `engine_read_mask`). The judge's rules (§3 above, [30 Limits](30_ENGINES.md)) are unchanged: this holds what it is not shown.

Not yet on macOS, where one Seatbelt sandbox cannot start inside another (Codex and Cursor use Seatbelt themselves), or on Windows, where Copilot and Cursor keep their sign-ins in the account's own credential store, which the sandbox account cannot reach. There the agents start as before (#482).

### Protected application data

**Ensemble’s own data** (`workspace/data-denies.ts`, `ensembleDataDenies`) is the desktop app's data folder and the folder this runtime really uses: the testing CLI's (`com.ensemblework.cli.testing`), or wherever `ENSEMBLE_DATA_HOME` (`ENSEMBLE_REMOTE_STATE_DIR`, `ENSEMBLE_DATA_DIR`) puts it, with the database, the key that encrypts saved secrets (`ENSEMBLE_SECRET_KEY_FILE`, `secret.key`), the pairing and its sealing key (`seal-key.json`, `seal-seen.json`), the logins saved for the browser (`logins.json`), the run evidence, the browser profiles and capture's state (`browserDeniedPaths`: `<data>/browser`, `<data>/capture`). It also holds the Ensemble CLI's own sign-in and settings (`credentials.json`, `config.json`; `cliFolders`), on both channels and wherever they are kept: `ENSEMBLE_CONFIG_DIR` or `ENSEMBLE_TEST_CONFIG_DIR`, else `$XDG_CONFIG_HOME/ensemble` and `ensemble-test` (`~/.config/…` by default), or `%APPDATA%\Ensemble` and `Ensemble Testing` on Windows, and the testing channel's data folder wherever this runtime is. `~/.config/ensemble`, `~/.config/ensemble-test` and their Windows folders are also in `SECRET_PATHS`, so the Read tool, shell commands and the hard floor refuse them in every mode.

The key files and `logins.json` are named even before they exist, so a sandbox set up earlier still keeps them shut. A data folder that holds the workspace (the testing CLI keeps `<data>/workspace`) is denied entry by entry, all but the workspace.

The guard refuses these paths, `holdsProtected` keeps any folder holding one from a run, every confined spawn denies them in the OS sandbox whatever its grants (`prepareSpawn`, for Seatbelt, bubblewrap, Landlock and the Windows sandbox), Claude Code's own sandbox closes them to its commands (not to its Read, Grep and Glob tools, which the judge holds), and Codex's keeps them out of the folders it may write, though its commands can still read them. A search through a folder that holds one is refused, by tool and by command, wherever the agent asks the judge about it ([30](30_ENGINES.md), Searches). A run or turn whose folder is the workspace may still not change `.askpass` there (`inAskpass`: the judges, the floor and `jailPath` for Ensemble's own tools refuse it, though names in a run's folder otherwise pass). A run may read its own evidence folder (`<data>/evidence/<job>`: the screenshots and recordings its capture tools made), never change it.

The browser shows a static page file from the run's folder, or one it was let into, by serving the page's own folder (and its subfolders) to the run's own tabs from a one-off address of this computer (`browser/local-pages.ts`, [25 §10.1](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#101-browser-broker)). The runtime reads those files outside the sandbox, so the server sends only real files inside that folder (links followed and checked, each opened file checked again against its path; on macOS and Windows a link swapped in and back between those checks is not caught), never a hidden, key, credential or hard-linked file, Ensemble's data (`outsideRefusal`) or a folder listing, only for its random host name, and stops with the run's last tab. The page is never opened as `file:`, which could load any file on the computer.

The OS sandbox follows the same rules (`runWritable` in `tools.ts`, `engineSandboxPaths` in `engines/claude-code.ts`): a run's commands may write its folder, the cache and every folder the person let it work in; a Run unattended also writes the workspace's own folders (never its dot-folders or `files`) and the person's own folders in the home folder (never dotfiles or app folders).

**Developer folders.** The sandbox is meant to be permissive: it keeps keys, sign-ins, Ensemble's data, other accounts and the system shut, and lets the everyday side effects of a coding run through. A coding agent's commands may also write the package and build caches in the home folder that exist (`DEV_CACHE_HOME` in `workspace/sandbox/dev-access.ts`: `~/.npm`, `~/.pnpm-store`, `~/.cache`, `~/.cargo/registry`, `~/go/pkg/mod`, `~/.gradle/caches`, `~/.m2/repository`, `~/Library/Caches`, the Windows `AppData\Local` caches and the like), never one that holds a protected path; Ensemble's own agent gets its caches in `<workspace>/.cache` through its environment instead (`childEnv`). Commands may start servers on localhost and reach them, with the internet on or off. With the internet on, Claude Code's sandbox proxy, which takes no bare `*`, allows the package registries, toolchain downloads and git hosts in `DEV_NETWORK_HOSTS`; another host goes through Claude Code's own question. Every coding agent is told this at the start of a run (`sandboxRule` in `workspace/agent.ts`), so an `Operation not permitted` reads as the sandbox and not as a bug.

No sandbox grant, for reading or writing, covers a folder that holds a protected path (`holdsProtected`); Claude Code's sandbox denies them, and Codex, whose sandbox has no deny list, gets those roots split into the folders beside them (`openRoots`, links followed).

**A run the sandbox stopped is not done.** When a run ends normally but its last message says the sandbox kept it from the task, and the sandbox did stop something that nobody let through (a command whose output shows the sandbox stopped it: Ensemble's own agent's, or a Claude Code Bash call; or a retry outside the sandbox the person denied, `JobContext.sandboxStops`), the run ends as blocked, not done (`sandboxBlocked` in `workspace/completion.ts`). The task moves to blocked with a question that names what was stopped and how to go on: run it again in Ask or Review only to allow that step, or turn the sandbox off for the task.

When Claude Code's sandbox stops a command, Claude may retry it outside the sandbox; the judge allows that retry in Run unattended, in Review only when every outside path it names is in an allowed folder, and otherwise asks. Codex asks for more access the same way. With the sandbox off there is no OS boundary; only the application and tool checks remain.

**Outside the sandbox.** The sandbox lets ordinary work through, so a command it stops is the exception: a step on the boundary between what a run may do and what it may not. That step can leave the sandbox, once, the same way for every agent:

| Mode | When the sandbox stops a command |
| --- | --- |
| Ask, Review only | One question on Needs me, *Run … outside the sandbox? The sandbox stopped it.*, answered **Allow** or **Deny** (an *Allow for this run* covers later commands of the same kind). Review only goes ahead without asking when every outside path the command names is in a folder the person already allowed |
| Run unattended | No question: nobody is there to answer. The command runs outside the sandbox |
| Read-only access | Never: nothing runs outside the sandbox |

Claude Code asks by retrying with `dangerouslyDisableSandbox`; Codex, with its sandbox on and `on-request`, asks only to leave its sandbox, and its request is judged the same way (`answerCodex`); Ensemble's own agent's command is run again outside the sandbox when its output shows the sandbox stopped it (`command` in `tools.ts`, `RunResult.sandboxDenied`). Every command that ran outside the sandbox is kept on `JobContext.escapes` and listed on the run's result under *Ran outside the sandbox after it stopped them*, marked when nobody was asked. With the sandbox off there is no OS boundary; only the application and tool checks remain.

### Two runs, one folder

If another run is changing the folder, choose whether to wait, use a separate copy or work alongside it. `workspace/folder-claims.ts` applies that decision. A run holds its own folder and each folder outside it that it starts changing (the `grantFolder` folder above), as a `dir:<path>` resource key on its job, until it ends. A read-only run (`review`) with no worktree of its own holds its folder as a reader instead (`read:<path>`, `read-label:<label>`, `readOnlyKeys` in `workspace/assign.ts`): readers of one folder run side by side, a run that changes it waits for them and they for it, and a reader lets an older queued run that changes the folder go first (`sameResource` and `olderChange` in `workspace/queue-policy.ts`), unless its own session's queue puts it before that run (a newer message steered or moved ahead of an older one): there it stands at that run's place (`queueRank` in `workspace/sessions.ts`), so no wait goes round in a circle.

Temporary folders, Ensemble's own (`<workspace>/.cache` and the workspace's other dot-folders), and the workspace or home folder as a whole are never held, and a change elsewhere in a folder that only holds another run's (a parent folder) takes nothing. A change inside a folder another live run on the same computer holds, or to a path that holds one, is settled first by `holdFolder`:

- **Wait until that run finishes** (first choice): the call is held until the folder is free. The wait does not count against the run's minutes, and the engine is not treated as stuck (`waitForRun`).
- **Work in a separate copy**: a git worktree `<workspace>/<name>-<id>` on branch `ensemble/<task>-<id>`, made from the last commit with hooks off. Every later change the run makes to the original is answered with the copy's path and branch, with no further question; the agent commits there, or in a Local only run leaves the changes uncommitted and names the copy in its summary. Offered for a repository's own folder with a commit and a config that starts nothing, and not to Codex or Cursor's agent, which never see why a call was refused.
- **Work alongside it**: both runs hold the folder.

Ask and Review only ask on Needs me, naming the other task, its agent, minutes and progress, and the command when a command makes the change; the one card also answers "work in this folder?", and approves the command it shows. It closes by itself when the other run lets go first, and the folder is then asked about as usual. Run unattended takes the first choice and lists it on the summary.

Two runs of one Ensemble Node mission (`context.mission.id`) take the first choice too, without a card: they wait for each other as their plan says ([35 §8.15](35_ENSEMBLE_NODE.md#815-parallel-work-in-one-repository)); a run of another mission, or one started by hand, is asked as above.

Waiting is not offered when the other run is waiting for a folder this one holds. A job assigned to a held folder, or one inside or around it, waits in the queue ([05](05_MODULE_TASK_ORCHESTRATOR.md)). Reading never takes a folder, and a read-only run holds nothing.

Codex changes the folders its sandbox opens without asking, so folders other runs hold are left out of its writable roots when it starts (changing one goes through its approval, then the above), and each folder it changed on its own (`item/completed` file changes, and commands that write as the judges read them: `writtenOutside` with `segmentReadsOnly`, git's config files included) is held for it from then on.

Changing one another run took after Codex started is a clash: noted on both runs' logs and sent to the person as a notification.

## 5. Git and credentials

Ensemble puts no limit of its own on git or GitHub work: any branch, commit, push (force and deletes included), rebase, pull request or merge is the person's and their agent's call, approved like any other command by the run's mode.

The run's **Git** choice is the person's own limit: **No limits** (`delivery: "push"`, the default), **Commit** (no push), **Local only** (no commits), or **Pull request** (§5.1).

Local only also refuses commit-producing `merge`, `rebase`, `cherry-pick`, `revert`, `tag`, `am`, `notes` and a non-fast-forward `pull`; a commit made another way (a script, say) is undone at the end while file changes stay. Ask before each commit (off by default, under Assign → More options) parks the exact operation; Unattended cannot combine with it.

Ensemble's agent never holds a credential: its `git push`, its fetch and pull with *Use my git sign-in*, and its `gh` commands are run by Ensemble outside the sandbox with the computer's sign-in, exactly as asked (`pushWithSignIn` in `workspace/publish.ts`, `runTrustedGh` in `workspace/git-gate.ts`; the GitHub token from `githubApiToken`: the token saved in Settings, the GitHub connection, or `gh auth token`).

It never receives `ENSEMBLE_GIT_TOKEN`, an askpass that prints it, or an SSH agent socket. Git runs hardened against hooks and fsmonitor (also for the git `gh` runs).

Only what would start a program on the computer is refused there: `git push --receive-pack|--exec`, `git fetch --upload-pack`, git options before the subcommand, and, in a sandboxed run, `gh extension|alias|codespace` and a push into a folder outside the run other than the one it was cloned from.

Claude Code, Codex, Cursor and GitHub Copilot run `git` and `gh` themselves with the computer's sign-in ([30 §1](30_ENGINES.md)). With the sandbox on, Claude Code's sandbox hides sign-in files (`~/.config/gh`, `~/.ssh`, `~/.git-credentials`), so a `git push` or `gh …` it runs as a command of its own is run by Ensemble with the computer's sign-in once the judge allows it, and the output goes back to Claude Code as the answer (`signedInRun` in `engines/judge.ts`, through `pushWithSignIn` and `runTrustedGh`); a push after `&&` still runs in the sandbox and fails there.

In a sandboxed run `checkGit` (`workspace/guard.ts`) also refuses `git config` (or `git -c`) keys outside a safe list (identity, branch and remote settings, push and pull defaults), because hooks, filters, editors, helpers and aliases would run outside the sandbox later.

A saved secret allowed for a git host (`ensemble secrets allow REPO_TOKEN https://github.com`; [35 §8.7](35_ENSEMBLE_NODE.md#87-secrets)) lets a coding agent's git sign in there without the token in its environment, in a run that names it (its run profile or node step): the run gets `GIT_CONFIG_COUNT`/`KEY`/`VALUE` settings (not command-line `-c`, so `checkGit` is not involved) that empty that host's helper list and set Ensemble's helper, which asks this computer's Ensemble over loopback with a token made for the run (`credentials/git-credential.ts`).

Ensemble answers only while the run goes on, for the hosts the secret allows, and stores nothing. The helper hands the token to git, so it is not isolation from the agent's own commands; it needs `curl`, and a sandbox that lets git reach loopback.

The run's branch is the one asked for (`prepareBranch`, `workspace/agent.ts`): the current one, a new branch with exactly the given name (else `ensemble/<job-id>/<slug>`), or an existing branch, in a fresh clone, a continued run or a folder worked in place alike. A clone of a folder shared as a repository gets that folder's own `origin` (any user or token removed from the URL) as `origin`, so pushes, pulls and `gh` reach the real repository; the folder itself is the remote `local`.

Credential redaction recognizes known patterns only; command output can still contain sensitive data.

### 5.1 Pull requests

With **No limits** an agent opens and merges pull requests itself when the task asks (`gh pr create`, `gh pr merge`). A code run can also end in a pull request Ensemble opens (`pullRequest: { base, merge }` on `POST /api/agent/assign`, the Assign dialog's **Pull request** git choice, a run profile, or `hub_assign_to_agent`; `workspace/pull-request.ts`, `lib/github-pulls.ts`):

1. **Where.** In the run's own clone (of a repository URL, or of a folder the computer shares as a repository) or in a folder worked in place; the repository's GitHub `origin` (https or SSH) is read before the agent runs. A chat message, a research task and a read-only run cannot end in one. The run needs the internet.
2. **Which base.** Any branch the person names (`base`); empty means the repository's default branch, asked from GitHub. A computer opens them when it publishes `capabilities.pullRequests` 2 or more; 0.4.10 and 0.4.11 publish 1 and are asked to update.
3. **Which branch.** The branch named at assignment (`branch`; not the base itself), else the run's own `ensemble/<job-id>/<slug>`, made from the base as GitHub has it now (`git fetch <origin> +refs/heads/<base>:refs/ensemble/pr-base/<job>`, then `checkout -B`). Run again continues the earlier run's branch. The agent commits there and may push or open the pull request itself (delivery is No limits).
4. **After a successful run with commits**, with the computer's GitHub sign-in (`githubCloneAuth`, `githubApiToken`): the branch is pushed without force (`git push --porcelain <origin> HEAD:refs/heads/<branch>`; a branch someone else moved on GitHub is not overwritten), the pull request is opened (or the open one for that branch reused; nothing is opened when the work is already in the base or the run ended on another branch) with the run's summary, and then, by `merge`: **ask** (default) puts *Merge pull request #N into <base>?* on Needs me, and on Allow merges; **auto** merges; **never** leaves it open. Before a merge Ensemble waits up to 30 minutes for every check run and commit status on the head commit; a failure leaves it open, and the merge (`merge_method: merge`) names that head commit. The run's summary says what happened, with the link; `pull_request` events record it, and the ledger gets `workspace.pull_request` and `workspace.pull_request_merged`.
5. A step that cannot complete (GitHub refused the push, no GitHub sign-in on the computer) ends the run as blocked with the reason; the commits stay on the branch in the clone.

## 2. OS sandbox backends

Check **Settings → This computer** or run `ensemble sandbox [status] | setup` to see the available sandbox. The status shows its mechanism, strength (`strong`, `reduced` or `advisory`), whether internet-off is enforced, limits and setup steps. `prepareSandbox()` checks once at startup; `refresh` rechecks after setup and `capabilities()` returns the status.

### macOS

**Backend.** Seatbelt (`sandbox-exec` profile)

**Boundary.** Writes only in the work folder; home, keys, other programs' Unix sockets, LaunchServices and Ensemble's data denied; internet off enforced; servers the run starts on localhost reachable with the internet on or off

**Limits and setup.** Not an App Store app sandbox. Named grants get metadata-only traversal of their ancestors (no sibling reads); internet on allows the `mDNSResponder` socket for name lookups; a socket in a folder the run may write (a test database's, a language server's) is allowed, never one in the shared `/tmp` (ssh-agent's) or a protected place; a command may open a new pseudo-terminal (`/dev/ptmx`, which `script` needs for a node's terminals), as bubblewrap's `/dev` allows. The profile refuses to start only programs that change the computer itself (`NEVER_EXECUTABLES`: privilege, persistence, settings, disks, power, consent, `open`); `ssh`, `nc` and the like follow the run's mode, as on Linux and Windows. Apple silicon and Intel get the same profile

### Linux, first choice

**Backend.** bubblewrap (`bwrap` from the distribution)

**Boundary.** Read-only system, home hidden except the work folder and toolchains, `/tmp` is the run's own temporary folder (its `TMPDIR`, shared by its commands), git hooks in writable folders read-only, internet off enforced

**Limits and setup.** Needs bubblewrap and unprivileged user namespaces. Fedora ships bubblewrap; Debian, Kali and Ubuntu servers need `sudo apt install bubblewrap`. Ubuntu 23.10 and later block its user namespaces with AppArmor unless `/usr/bin/bwrap` has an AppArmor profile; most containers block them too. Where it cannot start, the status names the cause and the step that fixes it (`userNamespaceBlock`, `installBubblewrap` in `workspace/sandbox/linux.ts`) and the Landlock fallback below is used

### Linux, fallback

**Backend.** Landlock through the bundled `landrun` (`<sidecar>/bin/landrun`, or `ENSEMBLE_LANDRUN`)

**Boundary.** Writes only in the work folder; home, keys and Ensemble's data unreadable

**Limits and setup.** Strength `reduced`: Unix sockets (ssh-agent, say) are not hidden, and git hooks in writable folders are not kept read-only (Landlock can only grant). Needs Linux 5.19 or later. Internet off needs Linux 6.7+; on older kernels (Debian 12, RHEL 9) a run with internet off is refused. The status says why bubblewrap was not used

### Windows

**Backend.** Anthropic's `sandbox-runtime`

**Boundary.** Commands run as the hidden local account `srt-sandbox` with a restricted token in a job object; it cannot read the person's profile, writes only the work folder and cache, reads toolchain folders on PATH. Internet on goes through a loopback proxy; internet off has no proxy and the firewall rule blocks everything

**Limits and setup.** One admin prompt per computer (`ensemble sandbox setup`, Set up in Settings, or offered at `ensemble login`); shared by CLI and desktop app. No Docker, VM or Hyper-V. Tools installed only for the user must be on PATH; the work folder must be on a local drive

### The same behaviour on every computer

Every backend lets a run do the same ordinary things, so a task that works on one computer works on the others: write its folder, its cache and its temporary folder; read the toolchains installed in the home folder (`TOOLCHAIN_HOME_READS` in `seatbelt.ts` and `LINUX_TOOLCHAIN_HOME` in `linux.ts` list the same tools); start servers on localhost and reach them; and find tools such as rustup, Go, Bun, Deno, Volta, pnpm and pyenv's shims, whose folders Ensemble's agent gets on its `PATH`, with `RUSTUP_HOME`, `PYENV_ROOT`, `RBENV_ROOT` and `VOLTA_HOME` pointing at their installs (`childEnv` in `workspace/guard.ts`). Differences that remain: Landlock does not hide Unix sockets or keep git hooks read-only; Seatbelt and Landlock show every process; Windows reaches the internet only through its proxy, which refuses loopback, so a server on localhost cannot be reached through the proxy there.

### Anything else, or no working backend

**Backend.** none

**Boundary.** `advisory`

**Limits and setup.** Reported with the reason

Nothing falls back silently: `startSandboxed` refuses a confined spawn when no backend works. Callers that pass `advisoryOk` (plots) run unsandboxed and say so. The Assign dialog sends the sandbox off, and says so, when the computer or the agent has none. The web terminal refuses to run without its OS boundary.

**Process monitors** (`hostPids` in `SandboxPolicy`, used by a node's terminal screenshots). Under bubblewrap the command keeps its own PID namespace, so it can signal no process outside it, and gets the system's `/proc` read-only, so htop, top and ps list every process.

That view is used only where the command also cannot read those processes' environment, files, working folder or memory through `/proc`: inside a Landlock domain made by `setpriv` (util-linux 2.40 or later) or the bundled `landrun`, or where the system's own confinement already closes them (Ubuntu's AppArmor profile for bubblewrap).

`probeHostProcesses` in `workspace/sandbox/linux.ts` proves which, once per runtime, by checking that a sandboxed command sees the runtime's own process but cannot read its environment or its root folder. Where nothing passes, the command sees only its own processes. Processes of other accounts show as `nobody` (the user namespace maps only the owner's).

Landlock and Seatbelt have no PID namespace: commands there list every process anyway.

## 6. Commands and processes

The hard floor's list of dangerous commands (`device-tools/dangerous.ts`: wiping or formatting disks, deleting the system, the home folder or the owner's keys, shutting down, locking the owner out of their accounts, the network or remote access, removing packages the system needs, fork bombs, changing consent, permission or security settings; as the administrator also open shells, piped downloads and reading keys) is refused in every mode, before anyone is asked: for a coding agent's shell commands by the judge (`workspace/engines/judge.ts`), and for a node's commands on the computer ([25 §4.10](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#410-a-nodes-own-tools-on-the-computer)).

Consent, permission and security settings (`consent-security`, `changesConsent`, `windowsConsentLine`, `textThatRuns` and `scanCode` in `device-tools/dangerous.ts`) are refused for every command, as the administrator or not, and wrapped or not: `env -S`, a quoted command line, text `echo` or `printf` pipes into a shell or interpreter, an interpreter's `-c`/`-e` code (a `subprocess.run([...])` names the program in its words; read after unquoting, so a `'\''` re-quoting or Perl's `q{…}` hides nothing), a variable that holds a program (`G=gsettings; $G set …`, read again with the variables as set), `find -exec`/`-execdir`/`-ok` and `xargs` running a program (what `xargs` adds from its input reads as unknown, so `xargs gsettings set` is refused), and an encoded PowerShell command (`-EncodedCommand`, decoded; one that does not decode is refused) are all read. The same patterns in a search or a print (`grep`, `rg`, `echo` into a file) are not commands and are not refused. Linux: writes to the portal's `PermissionStore` (`SetPermission`, `SetValue`, `Set`, `Delete`, `DeletePermission`) by any program, `flatpak permission-set/-reset/-remove`, `flatpak override` (not `--show`) and `flatpak document-export`, `gsettings` and `dconf` changes to GNOME's privacy, lockdown, remote-desktop, location and sharing settings (whatever options come first, and any schema or key named through `$` or a substitution), turning the screen lock off or delaying it (`screensaver lock-enabled false`, `lock-delay`, `session idle-delay 0`; a wallpaper or another idle time is fine), `dconf load`/`reset -f` of a folder above them, `grdctl` other than `status`, KDE's lock-screen and remote-desktop files, polkit's rules, `xhost +`, `loginctl unlock-session(s)`/`terminate-*`/`kill-*`, stopping, disabling or masking protective services (AppArmor, auditd, firewalld, ufw, SELinux, fail2ban, antivirus and EDR agents, polkit, the desktop portals, the keyring; a restart is fine) and starting or enabling remote-desktop servers, `ufw disable|reset`, `setenforce 0`, `aa-disable`/`aa-complain`/`aa-teardown`, `setcap`, setuid bits, adding an account to `sudo`, `wheel`, `admin`, `adm`, `root`, `input`, `disk`, `shadow`, `docker`, `lxd` or `libvirt`, any write to a file named `authorized_keys`, and `sshd_config` edits. macOS: `tccutil`, the TCC database (by its folder `com.apple.TCC` or its file name `TCC.db`, so a command run from inside the folder is caught) other than a `SELECT` in the command itself (a script from a file or stdin is refused), `spctl` disables, `csrutil disable|clear`, `defaults write|delete` of the screensaver, login window, firewall, security, TCC and remote-management domains, `systemsetup -setremotelogin`, ARD's `kickstart`, turning the application firewall off, `security authorizationdb write` and trusted certificates, loading screen sharing, `fdesetup disable`, adding to `admin`. Windows: registry writes to the consent store, Terminal Server, Lsa, UAC policies, Winlogon, Defender and firewall keys (`reg add|delete|copy`, `*-ItemProperty`), any `reg import|restore|load`, turning the firewall off or allowing a rule (`netsh`, `Set-NetFirewallProfile`, `New-NetFirewallRule -Action Allow`), stopping or disabling Defender, the firewall or the security center (`sc stop|config`, `Stop-Service`, `Set-Service -StartupType Disabled`) or turning Remote Desktop's service on, Defender disables (`-Disable… $false` turns protection on and is fine) and exclusions, `Enable-PSRemoting` and `winrm quickconfig|set`, adding to Administrators or Remote Desktop Users, and clearing or disabling auditing. The refusal tells the agent to ask its owner, who allows it themselves; reading these settings is not refused. The floor holds for an agent's own `run_command` too (`checkProgram` in `workspace/guard.ts`, through `dangerousArgv`): its program and arguments are checked word by word as given, a shell's `-c` line as a terminal line, an interpreter's code as code, and the argv as a terminal would be given it, so a command refused on one path is refused on the other. Text decoded and run in one go (`base64 -d | sh`, `xxd -r | sh`, `zcat x.gz | bash`, `eval "$(… | base64 -d)"`) is refused as `decoded-run` on every path: what runs cannot be read first. Not covered: desktop control typing such a command into a terminal on the screen, or clicking a system dialog's Allow button; those go through the owner's card for the app or screen it uses. Nor a program name built from pieces when the code runs (`os.system('xh' + 'ost +')`, a string joined, decoded or read from a file inside the program): a static check of the command line cannot see it; the sandbox and the owner's own prompts are what stand there.

Ensemble's agent's `run_command` takes a program and arguments, not a shell string: no pipes, redirects or `&&`; `sh -c` and shell scripts run only in the OS sandbox.

Ensemble's own agent may start any program on the PATH (`checkProgram` in `workspace/guard.ts`; wrappers such as `env`, `nohup` and `timeout` are judged by the program they start) except the never-run list: privilege (`sudo`, `su`, `doas`), persistence and system settings (`crontab`, `launchctl`, `defaults`, `security`, `osascript`…), the machine's power and disks, and killing programs by name (`pkill`, `killall`). A coding agent's command with one of these programs is asked about on a card instead (`systemProgram` in `workspace/engines/judge.ts`).

The person's terminal keeps its allow-list ([16](16_CODE_TAB.md)). Programs that reach another computer (`ssh`, `scp`, `sftp`, `nc`…) need the internet and follow the mode (§4). Interpreters still run code, so the OS sandbox must contain their subprocesses.

A command is over when its own process exits: output still in the pipes is read for 2 seconds (`DRAIN_MS`), so a process it left running (a server, a stuck test worker) cannot hold the result open; the result notes what is still running, and the run's end stops it. The same holds for a coding agent's own program in a task's run or a plan step's run: it starts in a session of its own, which joins the run's commands once the program ends with processes left in it (`engineStarted` and `stopsLeftovers` in `workspace/engines/registry.ts`, `adoptSession`), so a server its agent started and never stopped ends with the run. A Stop while the agent works leaves its program to the engine's own stop. A chat turn's and a node's session run outside a plan keep what they left running, as the person may have asked for a server to look at (on a paired computer the claim says so: `keepsProcesses`). Only a session still the run's is killed: one whose command still runs, or one that still holds a process seen in it when its command ended; a session with nothing left is dropped then, since its id is free for any new process. Limits: on Windows nothing is stopped at the run's end (a timeout or Stop ends the command's process tree with `taskkill /T`, nothing it left behind), and on Linux a process that starts a session of its own (`setsid`, a daemon) is not reached. A timeout or Stop kills the command's whole session, including a process that moved to a process group of its own (`timeout`, a shell with job control). macOS cannot list a session's processes, so there `sessionMembers` (`workspace/runner.ts`) takes the command's process group, every process its members started and every group they lead: a process that left the group after its parent ended is not found.

Child environments are scrubbed of provider, session and device credentials. `runner.ts` enforces timeouts and kills the process tree on stop, keeping partial work; it cannot undo a completed remote write. Internet on/off is a per-run choice; there is no per-domain approval proxy for all traffic.

## 7. Files that run later

Editor tasks, shell startup files, hooks, lifecycle scripts, `.envrc` and build files can run later outside the sandbox. `planted.ts` flags changed ones for review, including inside repositories cloned during the run. A flag does not prove other code safe. `changed-files.ts` reports bounded status and line counts without running unsafe cloned-repository configuration.

## 8. Queue and remote use

`queue-policy.ts` locks conflicting folders, projects, repositories and continuations ([05 §4](05_MODULE_TASK_ORCHESTRATOR.md#4-queue-slots-and-limits)). Permission checkpoints keep exact arguments and tree identity; a stale tree or decision is refused.

A paired computer enforces its own capability, trust and Git settings; a web reply cannot create local trust.

**Screen captures.** A screenshot or recording of a screen (the owner's or the agent screen) is held on the computer for the owner's preview, since nothing can check a picture for secrets. Recordings always keep the preview: what showed while one recorded is not checked. A screenshot skips it only when one sentence of the owner's own message that started the node's turn requests it, aimed straight at its target (their screen, the agent's, or the app in front by its own name, never a window title, which pages, terminals and files set), only that app's window shows on the screen, and nothing flagged it; at most one per message, recorded in the ledger; never from the model's words, an earlier message, another person's, a helper's, or text in a tool or a page. A screenshot stays held whatever was asked when the computer flags it: the windows differ just before and just after the picture, a desktop notification shows, a saved secret's value or a key's shape is in the front app's accessible text (or that text cannot be read), a password manager, banking app or terminal shows, a page of a site the owner never captures or previews first shows (or a browser page that cannot be checked while they keep such sites). Only the accessibility text of the app in front is scanned, never the picture's pixels. Sensitive-app cards before acting are unchanged (one per app, however its window is named), and a coding run's screen captures always stay held ([35 §8.16.5](35_ENSEMBLE_NODE.md#8165-your-screen)). The web's sandbox choice applies there only while the computer accepts web settings; otherwise the web can only turn it on, and the computer's own Sandbox by default decides ([25 §5.1](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#51-phone-approvals)). The hosted worker never runs device jobs, and an expired lease marks the job interrupted instead of moving it to another computer ([25](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md)).

## In the code

These shared controls are implemented in `apps/hub-api/src/workspace`.

### 1. Layers

| Layer | Source | Responsibility |
| --- | --- | --- |
| Assignment | `assign.ts`, route/dialog validation | Persist mode, folder, agent and model, network/Git/sandbox choices and budgets |
| Folder and argument checks | `guard.ts`, `folder-read.ts` | Canonical paths, blocked roots and secret areas, program/argv rules |
| Trust and prompts | `trust.ts`, `trust-share.ts`, `tools.ts` | Run modes, trusted paths, pending decisions, per-run folder grants |
| Git | `git-gate.ts`, trusted clone/publish helpers | Allowed operations and branches, credentials kept out of the agent |
| Child processes | `runner.ts`, `sandbox/spawn.ts`, `sandbox/scrub.ts` | Scrubbed environment, OS confinement, timeouts, process-tree cleanup |
| Backend | `sandbox/seatbelt.ts`, `linux.ts`, `windows.ts` | The per-OS filesystem and network boundary |
| Review | `changed-files.ts`, `planted.ts` | Changed-file evidence and flags for files that can run later |

A prompt or argv allowlist alone is not a sandbox. The API and runtime are trusted application code with access to data and credentials; agent commands and repository/dependency code must stay inside the granted boundary.

### 9. Tests and limits

`lib/sandbox-beta-pglite.test.ts` checks the one-time switch-off (§1) on PGlite, and `assistant/assign-agent.integration.test.ts` that a task assigned with the defaults, Antigravity from the assistant included, reaches its computer without the sandbox. `workspace/sandbox/os-escape.test.ts` runs live escape tests; `workspace/data-denies.test.ts` checks the testing CLI's data folder and one set by `ENSEMBLE_DATA_HOME` against the guard and the live sandbox (the key file and browser cookies unreadable inside a folder the run was given); backend, argv, path, trust and Git tests sit beside their code.

`full-checks.yml` runs them by hand on macOS (Seatbelt), Linux with bubblewrap, Linux with Landlock, and Windows ([37](37_PAUSED_CHECKS.md)); `ENSEMBLE_REQUIRE_OS_SANDBOX=1` makes a missing sandbox fail instead of skip ([01 §8](01_TECH_STACK_AND_ENVIRONMENT.md#8-ci-and-deploys)).

Tests cover the configurations they ran on. Landlock's sockets, toolchain grants, running with the sandbox off, code the person runs later, provider side effects and application compromise remain real boundaries.
