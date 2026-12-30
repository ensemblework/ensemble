# 06 · Workspace and assigned agents

Open **Runs** to track and review work assigned from a task, deliverable, Today, the assistant or the CLI. **Up next**, **Working now** and **Needs you** appear above recent run history. `/workspace` opens `/runs`. Read [sandboxing and permissions](24_DESKTOP_SANDBOXING.md) when choosing access, or [external engines](30_ENGINES.md) when using your own agent.

Hosted accounts see their own job board. Running in host folders or checkouts is operator-only; other verified users target their own paired computer ([25](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md)). `GET /api/workspace` can return a null host root or unavailable host sandbox without hiding device jobs. A failed query shows Retry and device guidance.

`components/runs/run-queue.tsx` keeps the `workspace` query and live invalidations, Assign task, Stop everything/Resume, sharing and limits ([02 §3.4](02_MODULE_INTERACTION_HUB_UI.md#34-runs-agent-timeline--trace)). Queue and history retain separate feature/API permissions. The slot count includes waiting jobs; its information popover explains the one-hour, one-extra-slot rule in [05 §4](05_MODULE_TASK_ORCHESTRATOR.md#4-queue-slots-and-limits).

## 1. Assigning

Choose **Assign task** in Runs, or open Assign from the task you want to run. Choose a run profile, agent and computer, then review the folder and permissions below. Setting a task’s owner to Agent alone does not start a run.

### Run profile

Up to three saved profiles plus built-in Quick (Review only, Git No limits, the task's tier, the sandbox as Settings → Agents → Sandbox by default says). The default is the starred profile, else the first saved, else Quick; Quick assign, the CLI and the assistant (`hub_assign_to_agent`) use it unless another is named.

**+ New profile** in the dialog saves the current choices as a profile; Settings → Agents → Run profiles creates one too, edits its agent, computer, folder, where it runs (the computer, or for Codex, GitHub Copilot, Cursor and Claude Code the agent's own cloud: `target`, `cloud`), mode, Git, sandbox, internet, connected-app tools and team, sets the default, renames and deletes.

`RunProfile.place` is optional: absent or `{kind: "checkout"}` keeps its own checkout; `{kind: "folder", label, path?}` saves a folder on the profile's computer. Assign restores it, and **Save to** or **New profile** saves it. A dialog override affects only that run until saved. **Continue an earlier task** is never saved as a profile choice.

Quick assign, `hub_assign_to_agent`, node and crew runs, and the CLI use the saved place unless the assignment names a folder, repository, session or its own checkout. A run in the saved folder blocks if its computer is offline or unpaired, or the folder is no longer shared, and never substitutes another computer or a checkout. Only the saved folder, unchanged, is sent as the profile's `place`; a folder picked in the dialog goes as `folderLabel`, as any one-off choice does. Profiles without a saved folder, and assignments that name their own place, keep the usual fallback: an unpaired computer is replaced by another, and an offline one queues the run.

**Connected-app tools**, under More options in the dialog, start from the profile: which connected apps, or single tools in them, the run may use. A change is for this run only and marks the profile changed until saved with *Save to*; the run keeps its own list, so a later profile edit leaves it as it was ([Context Bridge §5.5](CONTEXT_BRIDGE.md#55-choosing-which-apps-an-agent-may-use)). **Team**, under it, shows once there are roles, in your own space only (a team is the owner's: none in a space shared with you): *Off*, or how many roles and their names, opening the Team picker of the Agents tab (`components/agent/team-picker.tsx`). It starts from the profile's `team`; a change is for this run, marks the profile changed and is kept with *Save to* (which keeps no team for a profile that cannot lead one: Ensemble's agent, the agent's cloud or its app). Where a team cannot work on the run as chosen, the row is off with one line saying why and the fix in its ⓘ, and the run goes without a team ([With a team](#with-a-team)). In Settings the profile's Team field is off the same way, with the reason, for a profile whose team cannot work as saved (Ensemble's agent, This server on the web, its own checkout, an older computer). The run's `team` goes on the assignment ([04 §8](04_MODULE_SKILL_FORGE.md#8-roles)); Quick assign carries the default profile's. Opening the name editor selects the name, so typing replaces it

### Agent

One picker (`components/agent/agent-picker.tsx`): **Auto** (Settings → Models for the task's complexity), Ensemble's included models, the person's own AI plans signed in on the run's computer (Claude Code, Codex, Cursor, GitHub Copilot, Grok Build, OpenCode, Gemini CLI, Antigravity, Mistral Vibe, Qwen Code, Kimi Code; [30](30_ENGINES.md)) with their usage, or a model on an API key.

Only what can run is listed (signed in, key working), plus the current choice with how to fix it; a source tab shows only when there are two or more. Each model lists its cost and context sizes; the closed picker shows the agent, model and cost, and the button beside it sets the thinking level, context window (standard or long; `contextTier`) and fast mode that model takes

### Runs on

Permitted server execution or a paired computer; a coding agent goes to a computer that has it signed in. For Codex, GitHub Copilot, Cursor and Claude Code, the agent's own cloud (Codex cloud, Copilot cloud, Cursor cloud, Claude Code cloud), started from a computer that starts cloud runs (with another agent the choice is **Agent's cloud**, which switches to one; with Auto, a tier set to run its tasks in its agent's cloud in Settings → Models picks it until Runs on is chosen): then Where it works names the repository, folder, Codex environment and starting branch, Mode and the computer's run settings are hidden, and the model, thinking and context stay and go to the cloud as far as its vendor takes them ([43](43_CLOUD_RUNS.md)). Queued work waits if that computer goes offline. A run in a profile's saved folder needs its computer online when assigned. Without a saved computer or folder, Ensemble's agent can research and write on the server

### Kind

Not chosen: work by a coding agent, on a computer or on a server that runs code happens in a folder (`code`, which can also research); otherwise Ensemble's agent researches and writes the task page (`research`; `autoKind` in `workspace/assign.ts`)

### Where it works

Its own checkout (a new folder in the workspace; the agent clones or creates what the task needs), an earlier task's folder (the same agent resumes its own session there; [41 §1](41_AGENT_SESSIONS.md#1-coding-sessions)), or a folder of the person's. **A folder on…** opens the Code tab's `FolderPicker` ([16 §1](16_CODE_TAB.md#open-a-folder)); the shared-folder list stays beside **Choose** as a quick choice. Picking always asks first, then trusts an outside folder once and shares it for runs; a share made this way takes runs only while *Change code from the web* is on there ([25 §4.4](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#44-web-ui)). A folder shared as a repository is still worked on in a clone, and an existing read-only grant still applies.

### Mode

Ask, Review only or Run unattended; none needs a trusted folder ([24 §4](24_DESKTOP_SANDBOXING.md#4-trust-and-run-modes))

### More options

Instructions for this attempt; Git: No limits (default: commit, push any branch, open and merge pull requests with the computer's sign-in), Commit (no push), Local only (no commits), or Pull request (Ensemble opens it into any branch, from a repository named there for its own checkout, then asks before merging, merges when checks pass, or leaves it open; [24 §5](24_DESKTOP_SANDBOXING.md#5-git-and-credentials)); Ask before each commit (off by default); Branch: the agent decides, or an existing or new one by exact name ([16 §4](16_CODE_TAB.md#4-which-branch-the-agent-works-on)); sandbox (marked Beta and off by default, [24 §1](24_DESKTOP_SANDBOXING.md#1-the-os-sandbox-is-off-by-default); the OS capability actually present), internet, outside the workspace (read / read-write / none) and *Use my git sign-in*; opening in the tool's own app or a terminal; budgets (minutes, tool calls, model turns; minutes and turns have no limit unless set here, in the run profile or in Settings, Task limits; time waiting on a person is excluded); Move the task to Done

Outside access is per run, not stored in a profile. The dialog and API validate the combination rather than invent a missing folder, engine or model; an agent or computer with no OS sandbox runs with it off, and the dialog says so.

Settings → Assistant → Models uses the same picker for each complexity tier (Low, Medium, High, Max), so a tier can name a coding agent on the person's plan; Auto then runs that agent (`withTierAgent` in `workspace/assign.ts`).

### With a team

A run with its team on (at least one role besides the lead's own) does not run alone: Ensemble starts the lead's thread of the Agents tab for the task, the same kind of thread a team works in there ([16 §9](16_CODE_TAB.md#team-turns-from-an-assignment)). The assignment's agent, model, mode, Git limit, sandbox, internet, limits, secrets and app choices go to the lead, and every role's turn is held to them. An agent left to Auto is the lead role's own when that role names one ([04 §8](04_MODULE_SKILL_FORGE.md#8-roles)), else the task's tier; the dialog's Auto shows it, and the run is refused with the reason when that agent, its model or its thinking level is not on that computer.

| What | How |
|---|---|
| Where | On the chosen computer (or this computer in the desktop app), only in a folder you chose under Where it works: **A folder on <computer>** with **Choose…**, the run profile's saved folder, or the task's project folder on that computer (Agents), which that choice shows in its list (or its field on this computer) when the team is on. *Its own checkout* and a fresh clone give a team no folder, so it never works in the project's own folder unasked; a shared folder picked by its name alone gives no path for a thread. The thread is in the task's project and named after the task |
| What the lead gets | A first message, *Do this task with your team.*, with your instructions for this attempt, a branch you named, and the task as a mention, so its page, acceptance criteria, linked skills and project brief come with it. The lead plans, hands steps to the roles and is woken with their reports |
| The task | With the agent while the team works: To do, then In progress once the lead starts. When the team has settled (neither the lead nor a role at work, no wake to come) it moves as a run's end does: Done, or waiting for review without *Move the task to Done*, when the lead's last turn succeeded; Blocked with the reason when it failed or the team paused after 30 wakes; back to To do when you stopped the team. Each settle moves the task once, and only for its newest attempt: not after a later team or a run alone started on it, and never over a status you or anyone else set after the team started (reopening it, moving it on). Ready for review and needs you notify once, from the task; the lead's own turns do not |
| On the task page | The team's panel in place of a run's: its state, the roles, who leads, *Open the thread*, Stop (the lead and its roles, or only the roles while the lead waits), how many roles work or need you, and once it settled the lead's last reply, the pull requests and commits its runs reported and *What the lead did* |
| Refused | With the reason, before anything is made: a space shared with you, Ensemble's own agent, the agent's cloud, a computer whose Ensemble is too old to run that agent or to run teams, *Continue an earlier task*, a *Pull request* run (the roles open their own), and *Its own checkout* or a fresh clone (*Teams work in a folder you choose.*, its ⓘ: pick *A folder on <computer>* under Where it works). The dialog's Team row says the same and sends no team; while your roles, or the project folders for a folder still to choose, load, the row reads *Loading the team…* and Assign waits. Quick assign shows the reason and opens the dialog, and sends no team for a profile that can never lead one |

A role's run in Runs sits under the lead's turn that handed it out, in the live lanes (under the lead's card, or a *Started by* line when the lead's turn is not in that lane) and in history, and each one's sheet links to the other ([02 §3.4](02_MODULE_INTERACTION_HUB_UI.md#34-runs-agent-timeline--trace)). Limits stay each run's own: a team shares none.

## 3. Execution

`executeJob` creates a Run and calls the selected engine or Ensemble's model/tool loop with the tools in `workspace/tools.ts`: file operations, commands, context and attachments, questions, page output and finish. `guard.ts`, `trust.ts`, `git-gate.ts` and the OS backend enforce folder, command and Git rules ([24](24_DESKTOP_SANDBOXING.md)).

An external folder can be worked in place and need not be a Git repository.

Mode and trust decide which operations wait. A denied call returns a readable result, not a hint to try another path. Budgets the owner set stop work and keep partial progress; without one a run has no minutes or turn limit of Ensemble's own (Ensemble's own model loop stops a runaway at 200 turns, `RUNAWAY_TURNS`, and keeps its tool-call budget). Unattended picks recommended answers and reports them; it gains no filesystem or Git authority. Otherwise a run's questions and permissions wait in Needs me (an assigned task's run at once with an alert; a Code tab thread's first in the thread while the person is there), and a question with options nobody answers is answered with the agent's own recommended option after the wait set in Settings › Agents (the agent is told it is not the person's approval, and the run's summary lists it), or the agent is told to choose; permissions, and questions that amount to consent (security, cost, deleting things, anything that leaves the computer), always wait (`askPerson` in `workspace/tools.ts`, `workspace/ask-timers.ts`, [02 §3.3](02_MODULE_INTERACTION_HUB_UI.md#33-needs-me)). Engines launched by Ensemble keep its tool-call enforcement; a tool opened in its own app or terminal uses its own settings.

Another editor writing the same folder can change it, so do not edit a folder an active task holds.

Queue slots, checkpoints, Stop and interruption are in [05 §4–§6](05_MODULE_TASK_ORCHESTRATOR.md#4-queue-slots-and-limits).

Success and output are saved before the UI reports them. Research saves the deliverable on the page. Task completion follows the saved assignment; source checkouts stay for review. Deleting Hub records never deletes a person's source folder. A pushed branch is not a merged PR or proof that remote CI passed.

## 4. Evidence and review

Open the job card or the task's **Agent output** to review its Run. Check Results, Files and Traces. The evidence shows the reported model, tokens, reported or estimated cost, bounded changed-file status and line counts, result and run ID. Unknown prices remain unknown. Tool, thinking and message events are recorded, but previews omit secrets-file reads.

Before dispatch, `workspace/run-context.ts` records each workspace agent run's instruction fingerprint in `Run.promptVersion`, the Ensemble-supplied skills in `skillIds` and `skillSignatures`, and a linked `contextPackId`. This covers assigned tasks, research, agent chat and Code tab turns, including runs whose model or engine fails. Skill signatures hash the text each skill had when the run got it (the pasted excerpt, for a session Ensemble Node started), not a later edit. Empty skills are recorded as an empty list; skills loaded independently by the agent are not inferred. Code turns keep their packet's instruction version and retain the skills already in a resumed read-only session; the packet itself (`Run.packet`) is kept only once the agent has the turn, so a turn that fails before then does not count as delivered for the next turn's delta ([16 §9](16_CODE_TAB.md#9-the-agent)). Recording is best-effort: a write that fails is logged and never stops or fails the run. Skill names are cut to 200 characters.

The context pack (`ensemble.run-context/1` in `ContextPack.items`) holds only prompt-part names, SHA-256 hashes, character counts and skill signatures, plus an estimated token count. It retains no prompt, skill body or attachment text. Each run has its own pack; an engine retry updates that pack before dispatch. Runs that fail before prompt preparation and older runtimes have no provenance snapshot, not evidence that no context was used. A paired computer sends this metadata as `complete.runContext`; the web creates a pack under its own task, account and id once the leased completion is kept. A `runContext` that does not fit the schema is logged and not kept; the job completes all the same. Retention deletes an account's packs once no run uses them ([07 §1.1](07_MODULE_GOVERNANCE_AUDIT_METRICS.md#11-completed-and-deleted-data-retention)).

`changed-files.ts` compares start and end snapshots without rename detection and never runs unsafe Git configuration to inspect a cloned repository. `planted.ts` flags changed files that may run later; a flag does not certify the rest as safe.

`routes/job-files.ts` serves authorized job files. For a paired job only the person who ran it reads file text; other shared-space members see metadata. Code opens the run's review on that computer ([16](16_CODE_TAB.md), [25 §4.7](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#47-the-code-tab-and-terminal-on-the-web)).

Run feedback is a tag or a linked follow-up attempt; it never edits recorded output. Run sheets show Results, Files and Traces with resizing, fullscreen and bounded history.

Runs queues stack vertically below 1024 CSS pixels; recent history stays below them. On phones, Runs keeps titles and metadata above the status and actions. Its sheet fills the available width, with scrolling content and fixed header controls. Needs me buttons wrap the full answer, including unbroken words, without overlapping the recommendation.

## 5. Related interfaces

The Hub assistant has its own typed app-action loop ([11](11_HOW_THE_ASSISTANT_WORKS.md)). The Context Bridge reads for every key and makes changes for a key that allows them ([CONTEXT_BRIDGE](CONTEXT_BRIDGE.md)). Engine MCP/chat tools use a run-scoped credential ([30](30_ENGINES.md)). Assigning a task does not send mail, Teams or Slack messages, run arbitrary routines or replay crashed commands.

Queue, assignment, tool, decision, engine and device tests sit beside their modules; OS escape tests use the platform backend. Real models, browsers and installed engines need their own environment.

## In the code

`components/agent/assign-dialog.tsx` and `workspace/assign.ts` persist the assignment as a `WorkspaceJob`. The runner is `workspace/agent.ts`, behind the durable queue in [05](05_MODULE_TASK_ORCHESTRATOR.md). `RunStep` stores the engine’s tool, thinking and message events.

A task assigned to a team: `createJob` hands it to `startTeam` (`roles/team-assign.ts`) when `assignsTeam` says so (a board task, not a chat turn, with its team on). `teamPlaceProblem` refuses with the reason; `teamFolder` takes only the folder the assignment names by path or the profile's saved one; the lead's first turn is checked before its thread is made, and a failure after that deletes the thread (its turn with it) and gives the task back. The thread is a Code thread task with `forTaskId` set to the task, and its first turn carries `context.teamTask {id, markDone}`. The lead's claim (`devices/routes.ts`, `workspace/agent.ts`) moves the task In progress (`teamTaskStarted`); `settleTeam` and the scheduler's `sweepTeams` call `reportTeamTask`, which moves it once the team settled (`teamTaskState`). Each settle is reported once: the thread keeps the lead's turn it settled on (`Task.teamSettledJobId`, claimed in the same transaction as the move), and `teamHoldsTask` lets the thread move the task only while no newer team thread or run is on it and no transition since the thread started is someone else's (any reason outside the team's own). A thread linked to a task does not notify per turn (`teamTaskThread`). `GET /api/agent/jobs?taskId=` adds `team` (`taskTeam`: the newest thread, its state, roles, the lead's latest turn as a card and the results), which `TaskTeamPanel` in `components/agent/job-card.tsx` shows. The dialog's Team row reads `assignTeamBlock`, `teamFolderFor` and `projectFolderFor` (`lib/team-assign.ts`); Settings' profile Team field reads `profileTeamBlock`, and Quick assign `profileLeadsTeam`. Tests: `src/roles/team-assign.integration.test.ts`, `lib/team-assign.test.ts`, `components/agent/team-picker.test.tsx`, `components/agent/task-team.test.tsx`.

### 2. Context and preparation

A Code tab turn gets its turn packet instead of the brief (`workspace/code-turn.ts`, `workspace/turn-packet.ts`; [16 §9](16_CODE_TAB.md#what-the-agent-gets-with-each-message)), and when it ends Ensemble runs the checks it reported again and keeps the turn's states apart on its run (`workspace/completion.ts`).

`brief()` in `workspace/agent.ts` assembles the task as the person wrote it: the title as a heading, the description, linked project/repo and source link, the task page, **Context from Ensemble** (the task's context packet from `context/graph/packet.ts`, at most 5,000 characters: the meeting it came from and the words asked, people and roles, dependencies, related open work, how similar work went; a copy of a task claimed from the web carries it in its description instead), connected-app items and files, this attempt's instructions, the earlier task it continues, the Skills block ([04 §2.3](04_MODULE_SKILL_FORGE.md#23-the-skills-block-pointers-not-copies): the skills linked to the task, `ensemble` for a coding agent, then the finder's best few, each with the path of its `SKILL.md` on the computer; a session Ensemble Node started gets them pasted, under "Skills picked for this task") and today's date. A coding agent (Claude Code, Codex, Copilot, Cursor, the ACP agents) gets it followed by how the run works (`workingNotes`): the folder and what it may change beyond it, only the limits that apply (no internet, read-only, git short of No limits, a pull request Ensemble opens), whether commands wait for approval (or, unattended, to decide and list decisions; how to ask is `ask_person`'s own description), secrets, the report (`report_result`, with `.ensemble/result.json` only for an agent without MCP tools), and the summary to end with.

Ensemble's own agent gets its tool rules as its system prompt (`ownAgentPrompt`) and the brief as the message. `pages/agent-context.ts` adds owned embedded diagram source under its own bound. Source IDs distinguish a saved task from a live connected-app item.

Connected-app items attached to the task or project are included as reference text, up to 12,000 characters (a device claim has its own bound).

File attachments are listed by name and follow the brief as the files themselves (a provider that refuses one gets the request again without it); `view_attachment` opens one again, and `save_attachment` copies an original into the folder under the folder rules. Plots and datasets mentioned on the page come with their settings and a data preview.

External engines get authorized temporary copies ([38](38_AGENT_READABLE_FILES.md)). Device transfer is lease-scoped and capped ([32](32_FILES.md), [25 §4.5](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#45-attachments-and-task-context)).

Fresh code work in its own checkout gets `<workspace>/runs/<slug>` (`prepareFolder` in `workspace/agent.ts`, `workspace/checkout-folder.ts`). Before creating it, the run's selected model names it from the task title and this attempt's instructions; a coding agent uses its own sign-in on the run's computer for a one-off naming request, without keeping another session. A chat turn (`chat: true`: a message to the person's own agent, the Code tab's included) makes no naming request: its folder is named from the title.

Slugs have 3 to 40 lowercase letters, digits and hyphens, at least one letter and no leading or trailing hyphen; spaces, dots, path separators and `runs`, `files`, `projects`, `worktrees`, `.ensemble` and filesystem-reserved Windows device names are refused. An unavailable model or unsafe reply uses the title, else `task-<short suffix>`, and does not block the run.

Names already in the workspace root, `runs/`, `projects/`, `worktrees/` or unfinished jobs get `-2`, `-3` and so on; atomic directory creation keeps simultaneous runs apart. `WorkspaceJob.id` remains the internal UUID and `repoPath` stores the actual folder. The run's checkout row shows its path.

A requested repository is cloned by the trusted helper with the person's configured Git credential, never handed to the agent. An existing user folder is never initialized or reset to run a task. Continuations reuse the earlier folder, branch and context without asking for a new name; UUID-named folders are left in place. They do not recover uncommitted work from a fresh clone.

Paths and permissions are rechecked, and a missing, moved or refused folder blocks the job. Project folders and Node worktrees keep their own naming rules ([30](30_ENGINES.md), [35](35_ENSEMBLE_NODE.md)).
