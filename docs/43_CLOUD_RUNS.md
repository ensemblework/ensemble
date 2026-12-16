# 43 · Cloud runs: a task in your agent's own cloud

Run a task in a coding agent's own cloud, on your plan, instead of on your computer. One of your paired computers starts the run with the agent's own sign-in, and the run keeps going in the vendor's cloud when that computer sleeps or is off. Ensemble syncs it whenever the computer is online.

Ensemble runs no cloud of its own here: the work runs where the vendor runs it, and your plan pays for it as it would in the vendor's app.

## Which agents have a cloud

| Agent | Its cloud | How your computer starts it | Followed and stopped by Ensemble | Where the work lands | Plans |
| --- | --- | --- | --- | --- | --- |
| Codex | Codex cloud | `codex cloud exec`, with your ChatGPT sign-in; Codex 0.175 and later, which have no `codex cloud`: `codex --cloud` in a terminal window on your computer (one with a screen) | Followed; not stopped (Codex has no way to stop a cloud task from outside its app). Neither when started with `codex --cloud` | A diff in Codex: open a pull request there, or apply it on a computer | ChatGPT Plus, Pro, Business, Enterprise or Edu |
| GitHub Copilot | Copilot cloud | GitHub's agent tasks API, with your GitHub connection in Ensemble, gh's sign-in or a GitHub token on the computer | Followed; not stopped | A draft pull request on a `copilot/` branch | A paid Copilot plan, where the repository allows the cloud agent |
| Cursor | Cursor cloud | Cursor's Cloud Agents API, with a Cursor API key: the one in Settings, Models, else `CURSOR_API_KEY` on the computer | Followed, with its conversation; stopped | A `cursor/` branch, with a pull request when you ask for one | Cursor Premium, Super, Ultra or a team plan |
| Claude Code | Claude Code cloud | `claude --cloud`, in a terminal window on your computer (one with a screen) | Neither: Anthropic starts a cloud session only from an interactive terminal and gives no way to read one | A `claude/` branch on GitHub; open the pull request from the session | Claude Pro, Max, Team or Enterprise |

Copilot's cloud agent needs a GitHub sign-in Ensemble can use: your GitHub connection in **Settings → Connections** is enough, as is `gh auth login` or a GitHub token on the computer. Copilot CLI's own sign-in stays in the system keychain, where other programs cannot use it. Cursor's cloud agents need a Cursor API key for the same reason. When one is missing, Assign, the Agents tab and **Your agents' clouds** say so with a link to the fix.

The other agents run on your computer only:

| Agent | Why |
| --- | --- |
| Grok Build | It has no cloud runs |
| OpenCode | Its GitHub agent uses your own runners and keys |
| Gemini CLI | Google has no cloud runs for it, and Jules, its cloud agent, is shutting down |
| Antigravity | Its remote agents start only from Antigravity; Google does not let other apps start them |
| Mistral Vibe | Vibe on the web starts only from Le Chat; Vibe no longer hands work to it |
| Qwen Code, Kimi Code | They have no cloud runs |

## Where you choose it

| Where | How |
|---|---|
| Assign to agent | **Runs on** → the agent's cloud ("Codex cloud"…), or **Agent's cloud** with another agent or Auto |
| Run profiles (Settings → Agents) | **Runs in**: the computer or the agent's cloud |
| Settings → Models, Model tiers | **Runs tasks in**, per tier: where tasks done with Auto at that tier run |
| Agents tab | **Cloud** beside the agent picker: each message runs in the agent's cloud |
| Ensemble assistant and its routines | When you ask, with a cloud run profile, or with Auto by the task's tier |
| The CLI | `/run` with a cloud run profile |

Automations (follow-ups after a fetch, AI after documents and meetings), the assistant's own chat, and pages' AI are not offered it: they are short, and run on your computer or Ensemble's server.

## Start a cloud run

1. Open **Assign** on the task and choose Codex, GitHub Copilot, Cursor or Claude Code.
2. Under **Runs on**, choose the agent's cloud ("Codex cloud", "Copilot cloud"…). With another agent, or Auto, the choice is **Agent's cloud**: it switches to a cloud agent that one of your computers can start now, else one signed in there, else Codex. When no paired computer runs Ensemble 0.9.10 or later, Assign names the computers to update (`ensemble update`) and does not send the run.
3. Check **Starts from**: the computer that starts it. A computer that is offline starts it when it is back. In the desktop app kept local only, **This computer** comes first: the app starts the run itself.
4. Under **Where it works**, name what the cloud clones:
   - **Repository**: a GitHub repository (`owner/repo`). Empty: the folder's remote, or the repository linked to the task.
   - **Folder on** the computer: a shared folder whose `origin` is on GitHub; its current branch is the starting branch unless you name one. Claude Code cloud needs one, and sees only what was pushed. On **This computer** it is any folder, by its path (**Choose…** browses).
   - **Codex environment**: the environment in Codex the task runs in, which names the repository. Empty: the environment named after the repository, else your only one.
   - **Starting branch**, and for Cursor, **Open a pull request when it finishes**.
5. Press **Assign**.

The run's mode, sandbox, git limits, internet, connected-app tools and minute limits are your computer's settings, so Assign hides them: the vendor's cloud runs with its own.

**Model, thinking and context.** The agent picker and **Thinking and context** stay in Assign, the Agents tab, run profiles and each tier when the run is in the cloud. The run keeps the choice, and its cloud takes what its vendor lets another program set:

| Cloud | What it takes |
| --- | --- |
| Claude Code cloud | The model, thinking level and 1M context, as on the computer (`--model`, with `[1m]` for the 1M window, and `--effort`) |
| Copilot cloud | The model, when GitHub offers it to the cloud agent on your plan. GitHub refuses another (422), and the run starts again with GitHub's choice. GitHub sets the thinking and context, and a run gh starts uses GitHub's choice |
| Cursor cloud | The model, when Cursor offers it to cloud agents (its API can name a model differently from its agent). A model Cursor refuses (400 or 422) is left out, and the run uses your Cursor default |
| Codex cloud | Neither through `codex cloud exec`, which picks no model: Codex cloud runs its own. With `codex --cloud` (Codex 0.175 and later), the window gets the model and thinking level (`-m`, `-c model_reasoning_effort`), and Codex may still choose its own |

A run whose model its cloud did not offer says so on its card and in its run sheet. The run sheet names the cloud and its status, and shows as the reported model only the one the vendor says it took. Cloud vendors report no token counts, so a cloud run's tokens read *Not reported*, never zero.

**Run profiles.** In **Settings → Agents → Run profiles**, a profile for Codex, GitHub Copilot, Cursor or Claude Code has **Runs in**: the computer, or the agent's cloud (with the Codex environment, and Cursor's pull request choice). Quick assign, the assistant and the CLI's `/run` use it as Assign does.

**Model tiers.** In **Settings → Models → Model tiers**, a tier on Codex, GitHub Copilot, Cursor or Claude Code has **Runs tasks in**: your computer or the agent's cloud. Tasks done with Auto at that tier (Assign, Quick assign, the assistant and its routines) then run in that cloud, started from the computer the task goes to, when that computer can start it now; otherwise on the computer, so the setting never blocks a run. Choosing a computer under **Runs on** in Assign keeps that run there. Chats and automations that use the tier's model are unchanged.

**The Agents tab.** With Codex, GitHub Copilot, Cursor or Claude Code picked, **Cloud** beside the agent runs each message in the agent's cloud, from the thread's folder (its GitHub remote and current branch: push your commits first) on a computer that starts cloud runs. The cloud starts a session of its own, so each message starts a new run there with a record of the thread so far (each message and its reply, newest kept). The turn says where it is, with **Open in** and when it last synced. A cloud turn takes no steer: send the next message when it is done, or stop following it. The default run profile's **Runs in** sets where the chip starts; a fork's first message runs on the computer.

**The assistant** starts one when you ask ("run it in Codex cloud"), with a cloud run profile, or with Auto when the task's tier runs its tasks in the cloud; the preview says which cloud, and it waits for Apply like any assignment. Routines are the assistant's turns on a schedule, so a routine that assigns work does the same.

**The CLI.** With a cloud run profile, `/run <what to do>` starts the run from the folder the app was opened in (its GitHub remote and branch), on this computer, and follows it from there.

## While it runs

The run's card says where it is: *Queued for Codex cloud*, *Starting in Codex cloud*, *Working in Codex cloud*, *Waiting for you in Copilot cloud* (the vendor waits for you in its own app), then *Done*, *Failed* or *Stopped in* it. **Open in** the vendor's app, and the pull request when there is one, are on the card and the task.

The computer that started it reads it from the vendor every minute while it is online and sends what changed: the state, a line of what it is doing, its log (Cursor's conversation, and Copilot's session log when gh started it) and its result. The card says *Synced 2 min ago through Studio*. When that computer is off, the card says so and when it last synced; the run goes on in the cloud, and the computer catches up as soon as it is back, even days later.

**Stop** ends a Cursor cloud agent in Cursor. Codex and Copilot cannot be stopped from outside their own apps: their button is **Stop following**, which ends the run in Ensemble, says so, and links to it there.

A claim whose `cloud` part the computer cannot read (a newer server's shape) is refused there and reported to the web as failed, with an update as the next step; it never runs on the computer instead (`acceptClaimed` in `remote/accept.ts`, code `CLOUD_UNREADABLE`).

A cloud run has no Needs me questions: the vendor asks in its own app. It cannot reach Ensemble's tools, your computer or the files attached to the task, and its prompt says so. Its prompt carries the text of at most two skills linked to the task or @mentioned in the message, each cut to 3,000 characters (a name to 200), with a line that the task and the person's own instructions come before them when one is a library skill, just before those notes, so a long task cuts them first (`cloudSkills` in `cloud/request.ts`; the claim's `cloud.skills`, only for a computer reporting `capabilities.skillRefs`, [04 §2.3](04_MODULE_SKILL_FORGE.md#23-the-skills-block-pointers-not-copies)).

**Claude Code cloud** opens a terminal window on the computer that runs `claude --cloud "<task>"` in the folder; finish anything Claude asks there. The run then ends in Ensemble as *Opened in Claude Code cloud*, and the task waits for you: follow the session and open its pull request at claude.ai/code, then mark the task done.

**Codex 0.175 and later** have no `codex cloud`, and start a cloud task only from their own screen. The computer then opens a terminal window running `codex --cloud` with the environment (when one is named or matches the repository) and the task. The run ends as *Opened in Codex cloud*, and the task waits for you as it does for Claude Code: follow it at chatgpt.com/codex. A computer whose Codex was updated since its last check tries `codex cloud exec` once, then opens the window.

**Run again** starts a new run in the same cloud.

## When it ends

| Agent | What Ensemble keeps |
| --- | --- |
| Codex | The task's title and diff summary, and the changed files with their line counts; **Open in Codex cloud** to create the pull request, or `codex cloud apply <task>` to apply it on a computer |
| GitHub Copilot | The pull request link |
| Cursor | The cloud agent's summary or last message, and its pull request or branch |
| Claude Code | The session link |

The task moves to Done when the run finished and the assignment said so (**Move the task to Done when it finishes**); a failed run asks you on the task. A run opened in a terminal window (Claude Code, Codex 0.175 and later) never moves its task to Done: the work goes on in the cloud.

## Usage and limits

**Settings → Agents → Your agents' clouds** lists each cloud: whether one of your computers can start a run there now (or what to set up first), the account it runs as, and how your plan counts it. Codex's and Claude's 5-hour and weekly windows show there and under **Starts from** in Assign, as the agent on your computer reports them: cloud runs use the same windows. The ⓘ says what else a cloud uses (Copilot's cloud agent also uses GitHub Actions minutes or cloud sandbox time). Each cloud shows how many runs Ensemble started there in the last 24 hours.

Each cloud's own allowance shows there and under **Starts from** too, below the shared windows, when the vendor tells the computer:

| Cloud | Its own allowance | Read from |
| --- | --- | --- |
| Copilot cloud | **Actions minutes**: this month's minutes against your plan's included ones (Free 2,000, Pro 3,000), till the 1st of next month (UTC) | GitHub's billing usage for your own account, with the GitHub sign-in the cloud uses. The token needs the account's **Plan** read permission (a fine-grained token with Plan read, or a classic token GitHub allows); gh's default sign-in usually lacks it, and then nothing shows |
| Cursor cloud | **On-demand spend**: what you spent this cycle against your spend limit, till the cycle starts again | Cursor's Admin API (`/teams/spend`), with an admin API key; a personal key shows nothing |
| Codex cloud, Claude Code cloud | None of their own: they use the plan's windows above | — |

A cloud that reports its allowance used up, where the vendor then starts nothing more (Copilot past its included minutes with no Actions budget paying for more, Cursor at its spend limit), is held back: Assign, the Agents tab, a tier's cloud under Auto and the computer itself say "Cursor cloud is out of on-demand spend until January 1. Wait for it to start over, or raise the spend limit in Cursor's dashboard." instead of starting a run the vendor would refuse. When the vendor refuses a start for its allowance anyway (an allowance not reported, or one used up since the last check), the run ends blocked with that same sentence instead of the vendor's own words. An allowance not reported never blocks a run. Ensemble cannot show what one run cost: neither GitHub's agent tasks API nor Cursor's API says.

A computer starts cloud runs when its Ensemble reports them (`capabilities.cloudRuns` 1, from 0.9.10), and an Agents-tab message's from `cloudRuns` 2 (0.9.12); the Agents tab offers only computers at 2. An older one is refused with "too old to start", and **Starts from** lists only computers that start them. The desktop app and the CLI both start them. On Windows, a Codex installed with npm is found from the desktop app too (its native `codex.exe` beside the `codex.cmd` shim).

Deleting a task or run in Ensemble leaves the vendor's run, session and branch in place: delete or archive them in the vendor's app.

## In the code

Paths are under `apps/hub-api/src/` unless qualified.

### Data and protocol

- `packages/shared-types/src/cloud-runs.ts`: the clouds (`CLOUD_AGENTS`, `CLOUD_OFFERS`, `NO_CLOUD`), a run's place (`CloudPlace`: `environment`, `base`, `pullRequest`), a computer's report (`CloudAgentState`, read with `parseCloudAgents`), a run's state (`CloudRunState`, `CLOUD_STATUSES`) and the vendors' states mapped onto it (`codexCloudStatus`, `copilotCloudStatus`, `cursorCloudStatus`). `RunProfile.target` and `RunProfile.cloud` keep a profile's choice.
- `POST /api/agent/assign` takes `target: "cloud"` and `cloud` (`workspace/assign.ts`). `cloudRefusal` and `cloudComputer` (`cloud/request.ts`) refuse an agent without a cloud, a chat other than an Agents-tab message (`agentsTabTurn`), a session or a continuation outside one, Ensemble's pull request plan, Claude Code without a folder, a computer without `cloudRuns`, and one whose own check says it cannot start that cloud. The job keeps the request as `context.cloudRun` and no resource keys.
- A tier's `cloud` (`ModelTier.cloud`, Settings → Models): `tierRunsInCloud` in `workspace/assign.ts` sets `target: "cloud"` on a request with no agent, model or `target` named when the tier's agent has a cloud, a computer is named and it can start that cloud now (`cloudComputer`) and `cloudRefusal` has nothing against it. `target: "computer"` keeps it on the computer.
- An Agents-tab message in a cloud (`chat`, `surface: "code"`): `createDeviceJob` drops the continuation and fork, and keeps the thread so far as `cloudRun.thread` (`threadSoFar`/`threadRecord`: each earlier message and its reply, oldest first, at most 6,000 characters, newest kept); the person's message stays the job's `instructions`. `POST /api/agent/threads/:id/steer` answers 409 for a cloud turn (`routes/code-threads.ts`).
- Device protocol 10 (`remote/contract.ts`): a claim carries `cloud` (the request, and the task's linked GitHub repository when the job names none: `cloudClaim`), and only to a computer with `capabilities.cloudRuns` (`devices/routes.ts`; an Agents-tab message's needs 2: `computerStartsCloudTurns`, checked by `cloudComputer`), with the turn's `chat`, `surface` and `codeFolder` and `cloud.thread` (no Agents-tab `packet`: the agent starts from the task in its cloud); progress may carry the run's `cloud` state, kept in `workspace_jobs.cloud` (migration `20261212100000_workspace_job_cloud`), with a `cloud` workspace event at each change of state.
- A cloud run's lease is `CLOUD_LEASE_MS` (14 days, `devices/constants.ts`), renewed by each sync; a heartbeat never shortens it. The lease sweep interrupts a cloud run only when its computer has not synced it for that long; `GET /api/devices/self/cloud-runs` (`cloud/routes.ts`) still lists such a run for 30 days, and its computer takes it back with `/reattach`.
- Queue (`workspace/queue-policy.ts`): a cloud run takes no slot and waits for no folder, repository or project, and the runs on computers do not count it.
- A cloud's own allowance: `CloudAgentState.limits` (`UsageWindow`s; `stops: true` on one whose use-up stops the vendor), read by `cloud/quota.ts` (`copilotCloudLimits`: GitHub's `/users/{user}/settings/billing/usage/summary?product=Actions`, else `/settings/billing/usage`, with `ACTIONS_INCLUDED` per plan; `cursorCloudLimits`: `POST https://api.cursor.com/teams/spend`). `cloudQuotaBlock` (shared-types) holds a run back while a stopping window is at 100% and before its reset: `cloudBlocker` on the web, `cloudComputer` (`cloud/request.ts`) and `createLocalCloudJob` in the Hub, `startCloudRun` on the computer. `cloudQuotaFailure` turns a vendor's refusal for its allowance (`QUOTA_WORDS`) into the same sentence (`cloudQuotaText`), and the run ends blocked.
- `GET /api/workspace` cards carry `cloudAgent`, `cloud` and `deviceLastSeenAt`; `GET /api/subscriptions` carries each computer's `startsCloudRuns` and `cloud`, and `cloudStarted` (runs started in each cloud in the last 24 hours).

### On the computer

- `cloud/computer/detect.ts` checks each cloud at most every ten minutes and on Check again, reported as `capabilities.cloudAgents`:
  - Codex: signed in with ChatGPT on a plan with Codex cloud, and `codex cloud list --json` answers; its recent tasks give the known environments. A Codex that answers "unrecognized subcommand 'cloud'" (0.175 and later, `codexCloudRetired`) is ready when its `--help` lists `--cloud` and the computer has a screen, and is reported with `handoff: true`.
  - Copilot: a GitHub sign-in that `GET https://api.github.com/agents/tasks?per_page=1` accepts, the first of: `COPILOT_GITHUB_TOKEN`, `GH_TOKEN` or `GITHUB_TOKEN` in the computer's environment (the ones Copilot CLI reads), gh's own sign-in (`gh auth token`), else the person's GitHub connection in Ensemble, checked by the web (`GET /api/devices/self/cloud/github`). Copilot CLI's own sign-in stays in the system keychain, where other programs cannot use it.
  - Cursor: a Cursor key (this computer's, else the account's: `resolveCredential`; else `CURSOR_API_KEY` in the computer's environment) that `GET https://api.cursor.com/v0/me` accepts. Cursor's agent signs in with a browser login no other program can use.
  - Claude Code: installed and not signed out, on a computer with a screen (a Linux one without `DISPLAY` or `WAYLAND_DISPLAY` cannot open the terminal window).
  - A cloud that cannot start yet is checked again after two minutes, so a sign-in made since counts.
- `cloud/computer/run.ts`: `startCloudRun` writes a journal entry before it starts anything (`cloud-runs.json` in the remote state folder), resolves the repository (`cloudRepo` in `cloud/computer/tool.ts`: the job's repository, else the shared folder's `origin` and current branch, else the task's), builds the prompt (`cloud/computer/prompt.ts`: an Agents-tab turn's thread under "Earlier in this conversation", then its message under "Now") and starts:
  - The claim's `model`, `reasoningEffort`, `contextTier` and `fast` become `cloudTuning` (no model for the agent's default: `cloudModel` in shared-types).
  - Codex: `codex cloud exec --env <environment> [--branch <base>] -` with the prompt on stdin; the printed task link gives its id. A Codex with `handoff`, or one that answers "unrecognized subcommand 'cloud'", gets a terminal window running `codex --cloud [--env <id>] [-m <model>] [-c model_reasoning_effort="<level>"] -- "<task>"` (`codexCloudArgs`), after which the run ends as handed off (`cloud/computer/codex.ts`).
  - Copilot: `POST https://api.github.com/agents/repos/<owner>/<repo>/tasks` with the prompt, `create_pull_request`, `base_ref` and `model` (`startAgentTask` in `cloud/agent-tasks.ts`: a 422 with a model starts again without one, kept as the state's `modelSkipped`), with the computer's GitHub sign-in (`via: "api"`), else through the web with the person's GitHub connection (`via: "web"`: `POST /api/devices/self/jobs/:id/copilot`, which checks the run's lease, takes the job's own model and never returns the token). When GitHub refuses to start a task for the plan (403) and gh is signed in, `gh agent-task create -F - -R <owner/repo> [-b <base>]` starts it with gh's own login, its session found later by its repository and start time (`cloud/computer/copilot.ts`).
  - Cursor: `POST https://api.cursor.com/v0/agents` with the source repository, ref, `autoCreatePr` and `model`; refused with a model (400 or 422), again without (`cloud/computer/cursor.ts`).
  - Claude Code: a terminal window in the folder running `claude [--model <model>] [--effort <level>] --cloud "<task>"` (`claudeCloudArgs`, from `claudeLaunch`; `openLink`), after which the run ends as handed off (`cloud/computer/claude.ts`).
  - The state keeps the model the cloud took (`model`) or the one it did not (`modelSkipped`, shown by `CloudRunLine`). `finishDeviceJob` (`devices/finish.ts`) never moves the task of a handed-off run to Done.
  - Every end of a cloud run (finished, handed off, stopped) sends `cloudTotals` (`cloud/computer/run.ts`): the changed files, the model the vendor took and `tokensReported: false`. `GET /api/runs/:id` serves the job's `cloud` (`cloudOf` in `routes/runs.ts`: the state, else the assignment's agent before any state was read).
- An Agents-tab turn names its folder by path (`codeFolder`): `cloudTurnFolder` in `remote/accept.ts` reads it only when Code may use that folder here, as for a turn that runs here, and the run ends with why otherwise.
- `syncCloudRuns` runs when the connection opens, every minute (`ENSEMBLE_CLOUD_SYNC_MS`), and on a stop. For each listed run it reads the vendor (`codex cloud list --json` pages, `codex cloud status`, `codex cloud diff`; `GET /agents/repos/<owner>/<repo>/tasks/<id>` with the pull request from its artifacts, or `gh agent-task list|view --json` and `view --log` for a run gh started; `GET /v0/agents/{id}` and `/conversation`), posts what changed (or the same state every five minutes, so the card's sync time moves), the new log lines in numbered posts of at most 60 KB, and completes the run when the vendor says it ended. A stop: Cursor's `POST /v0/agents/{id}/stop`, else the run ends with a note. A run claimed but never started, or cut off while starting, ends failed after five minutes and is never started again. A read that fails keeps the last state and tells the card once.
- A cloud run of the computer's own Hub (the CLI's `/run`, the desktop app; `ENSEMBLE_DESKTOP=1`): `createLocalCloudJob` in `workspace/assign.ts` makes the job already taken (`leaseOwner` "cloud") and starts it; `cloud/computer/local.ts` is its sink (this computer's database, journal `cloud-runs-local.json`) and syncs it from start-up. On the desktop app's own Hub, `GET /api/devices` adds `localCloud` (this computer's clouds, `localCloudAgents` in `cloud/computer/detect.ts`), and Assign offers it as **This computer** (`LOCAL_STARTER`, which sends no `deviceId` and the folder's path). A restart of that runtime leaves it running (`recoverServerJobs`), and Stop goes through its sync (`stopJob` in `workspace/worker.ts`).

### In the Hub

Every place that offers the cloud keeps the agent picker and **Thinking and context** (`TuningPicker`), and its ⓘ says what that cloud takes (`CLOUD_OFFERS[agent].tuning`). `components/agent/assign-dialog.tsx` offers the cloud under Runs on for every agent (`cloudStarters`, `suggestedCloudAgent`, `cloudSetupNeed`, `cloudBlocker`, `cleanCloudPlace` in `lib/cloud-runs.ts`), with `CloudRunNote` (and `CloudLimits`, a cloud's own allowance, also in **Your agents' clouds**), `CloudSetupNote` and `CloudPlaceFields` (`components/agent/cloud-run.tsx`). Cards use `cloudJobTone` and `CloudRunLine`. `components/settings/run-profiles.tsx` has **Runs in**; `components/settings/models.tsx` has each tier's **Runs tasks in**, which Assign follows under Auto until Runs on is chosen; `components/settings/cloud-runs.tsx` is **Your agents' clouds**. In the Agents tab (`components/code/agent-view.tsx`), the composer's **Cloud** chip (`ensemble.code.agentCloud`) sends a message with `target: "cloud"` and the model, thinking and context picked (`engineAssign`) from a computer in `cloudStarters`, and a turn shows `CloudRunLine`. The assistant's `hub_assign_to_agent` takes `where: "cloud"` or `"computer"`, a cloud profile, and with Auto the tier's cloud, named in its preview and reply (`assistant/tools/agent-assign.ts`); the CLI's `runRequest` sends a cloud profile's run (`apps/cli/src/tui/model.ts`).

### Tests

`skills/library.integration.test.ts` (an Agents-tab cloud turn claimed without a packet, the same turn on the computer with one), `cloud/cloud.test.ts` (the vendors' output, the environment choice, a queued Copilot job paired with its session, log posts, a computer with no screen for Claude, the prompt with a thread, refusals, the thread record, each cloud's model and thinking arguments, a Codex without `codex cloud`, GitHub's and Cursor's usage answers read as allowances, a vendor's refusal for its allowance), `cloud/cloud-runs.e2e.test.ts` (stand-in `codex` and `gh` on PATH and GitHub's agent tasks API: start, follow, log, end, stop, a run cut off while starting; Copilot ready and started with Copilot CLI signed in and gh not, through the GitHub connection, a token on the computer, or gh's login after the API refuses the plan; the model picked or the vendor's choice for Copilot and Cursor; a Codex without `codex cloud` handed off to `codex --cloud`), `cloud/routes.integration.test.ts` (assignment checks, claims only for computers that start cloud runs whatever the slots, the long lease, the listing, the end and Run again, a hand-off that leaves its task open, a cloud run of the computer's own Hub, the desktop app's own Hub listing its clouds, a tier's cloud under Auto, an Agents-tab message in the cloud with its thread and no steer, and Copilot started and read by the web with the run's model and the GitHub connection without the token leaving it, and a computer whose Cursor spend is used up refused), `apps/hub-web/lib/cloud-runs.test.ts`, `packages/shared-types/src/cloud-runs.test.ts` and the CLI's `model.test.ts`.
