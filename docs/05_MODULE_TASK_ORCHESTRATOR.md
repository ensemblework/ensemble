# 05 · Task orchestration and scheduled jobs

Open **Runs** to follow assigned work, see why it is waiting and respond when it needs you. Work runs on your paired computer, or on the server for operators. See [06](06_MODULE_WORKSPACE_AND_SURFACES.md) to assign work, [25](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md) for device leases and [30](30_ENGINES.md) for external engines.

The Hub separates an unfinished run from active execution (`apps/hub-web/lib/run-status.ts`). Queued, claimed/starting, stopping, approval, interrupted and ended jobs have static labels. A reported running job shows Open weave beside its status in task and run detail, including before its first progress line. An open run without a job status stays still, as do queue and dashboard rows. Missing tool results never keep an ended run's loader alive.

## 4. Queue slots and limits

`workspace/queue-policy.ts` serializes claims on the space's user row and takes eligible jobs in assignment order.

Jobs sharing a project, repository, folder/device resource (a folder, or one inside or around it, including folders a running job started changing and the folder a continued run works in: [24](24_DESKTOP_SANDBOXING.md)) or unfinished continuation wait for each other, whatever their engine or model; unrelated work can pass (`queueConflict`).

Each queued card in Up next and the activity panel says why it waits (`queueWait`): the pause, "Same folder as “…”, which is running" (or *waiting for you* when that job waits for the person; repository, project, continues), or every slot in use. The card shows the brief form (`waitingBrief`: *Paused*, *After: <task>*, *Waiting for a free slot*) with the sentence (`waitingFor`) in its tooltip. A run in its own git worktree of a shared folder (an Ensemble Node build in parallel) holds `worktree:<name>` instead of the folder's `label:` key, so it waits only for runs in that worktree (`worktreeKeys` in `workspace/assign.ts`).

Ensemble Node's plan steps also take turns before their runs are made, through resource claims ([35 §8.15](35_ENSEMBLE_NODE.md#815-parallel-work-in-one-repository)).

- `orchestration.maxConcurrentJobs`: 1–8, default **3**. Claimed, Running, Stopping and Waiting jobs use a slot. A cloud run uses none and waits for no other run ([43](43_CLOUD_RUNS.md)).
- When a Needs me question or publishing approval has waited **60 minutes**, one extra job may start (**N+1** total). It is not refilled until fewer than N jobs remain.
- Answering continues the same job without taking another slot.

Runs of one agent session ([41 §1](41_AGENT_SESSIONS.md#1-coding-sessions)) run one at a time, in the order of the session's queue (`queue_position`: a queued message last, a steer first, as the owner reorders it), not of `continueFromJobId`. A claim of a session's run and every change to its queue hold the session's lock (an advisory transaction lock), and the claim sets the run's `continueFromJobId` to the session's run that actually ran last (`sessionTurn` in `workspace/sessions.ts`), so resume ancestry is always one true line ([35 §8.9](35_ENSEMBLE_NODE.md#89-session-control-from-the-card)).

A project's tasks done by the person's own agent share the project's folder (`orchestration.projectFolders`), a new run may continue one of the agent's sessions on its computer that fits the task, within one project (`orchestration.linkedSessions`), and the sessions of retired work are deleted from the agents (`orchestration.cleanSessions`); all three are on by default ([41](41_AGENT_SESSIONS.md) §2, §4 and §6).

Minutes, model turns and tool calls are separate per-run budgets; minutes and model turns are the owner's own (none unless set in Settings, Task limits, a run profile or the assignment), and waiting on a person does not use minutes. Provider request concurrency has its own limiter.

## 5. Decisions and publishing

Open **Needs me** to answer questions, approve tool permissions or publishing, and resolve interrupted attempts. Each item shows the pending operation and its saved choices. A checkpoint saves messages, tool arguments, counters, receipts and the working-tree identity.

Answering requeues the same job and resumes without replaying completed writes; a changed tree or stale decision voids the permission. In a shared space only the person whose computer runs the job answers its execution decisions.

**Requests close with their work.** When a run ends (succeeded, failed, cancelled, interrupted or blocked), its pending questions and permissions close as `expired` with the reason "Its work ended.", in the same transaction, whichever path ended it: the computer's complete, the lease sweep, a stop, a restart, a revoked computer. A database trigger does it (`workspace_jobs_close_decisions`, migration `20261102120000_node_session_control`; `WORK_ENDED` in `lib/decisions.ts`), so no path can leave one open.

An editor's own prompts are not a run's and stay. A late answer is refused with "This request ended with its work." and changes nothing (`applyAnswer` in `routes/decisions.ts`); a request found pending after its run ended is closed then.

The trigger cannot tell open pages, so the computer's ends (`announceClosedDecisions` in `devices/settle.ts`) and the Node run watcher send `decision` for each request that closed, and every Needs me drops it at once.

**The first answer wins.** Every answer, from the web, a phone, the CLI or a node (`node_answer_question`, [35 §8.11](35_ENSEMBLE_NODE.md#811-the-watchdog-and-the-agents-questions)), takes the request with a compare-and-set on `pending` (`decideOnce`); the rule it saves is written only by the answer that won. A second answer is told "Already answered." and changes nothing.

A run that needs a go-ahead to publish (a commit, a push, merging a pull request) asks it as one of these requests while it runs, and goes on from the answer; an answer does not cover later, different writes. Rows of the `Approval` table resume nothing: an answer to one is stored and no run reads it, so the Hub's Needs me does not list them ([02 §3.3](02_MODULE_INTERACTION_HUB_UI.md#33-needs-me)).

## 6. Stop, interruption and retry

Choose **Stop everything** in the top bar's activity panel to cancel active model and command activity and start nothing new until you choose **Resume** there (queued jobs keep their place). **Stop everything** on Runs does the same after asking. Choose **Stop** on a task to stop that task, and **Cancel queued** on Runs (`POST /api/agent/cancel-queued`, after asking) to cancel only your own queued tasks. `POST /api/agent/stop-all` also cancels queued jobs. A stopped, failed or interrupted run offers **Run again** in Runs history and its sheet (`POST /api/agent/jobs/:id/retry`). Your partial files and the run evidence remain.

Stop always ends the run: a command is killed with everything in its session, including processes that moved to a process group of their own (`killGroup`, `sessionMembers` in `workspace/runner.ts`; on Windows its process tree, and not a process that starts a session of its own; what a run's end stops: [24 §6](24_DESKTOP_SANDBOXING.md#6-commands-and-processes)); a tool call still going 30 s after Stop is left behind (`untilStopped`, `STOP_GRACE_MS`); and a paired computer that keeps checking in without ending a stopped run for 3 minutes has the run ended on the web (`endUnconfirmedStops` in `devices/settle.ts`), its slot freed and its task back in To do, while the computer keeps being told to stop it.

An external request already accepted may still complete; stopping is not a remote rollback.

On restart, a server job left Running, Stopping or Waiting becomes interrupted and waits for an explicit retry.

Remote jobs stay with their device until lease handling settles them; when the computer is back it reattaches a run that kept going or has one it lost to a restart carried on, at most twice ([25 §3](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#3-lease-heartbeat-and-interruption)). A coding engine that stalls or fails for a passing reason carries on in its own session ([30 §3.1](30_ENGINES.md#31-keeping-a-run-going)).

Unknown mid-command outcomes are never replayed. A stopped checkout can stay reserved until cleanup is safe. Retry starts a new attempt; answering a saved decision resumes the old one, and the UI says which.

## 3. Task state and model selection

`lib/state-machine.ts` allows: Proposed → Todo/Dropped/In progress; Todo → In progress/Dropped/Done/Proposed; In progress → Waiting for approval/Blocked/Done/Todo/Dropped; Waiting for approval → In progress/Done/Blocked/Dropped; Blocked → Todo/In progress/Dropped; Done → Todo; Dropped → Proposed/Todo. Other moves are a 409. Snooze is `snoozedUntil`, not a status.

Owner (`me`, `agent`, `unassigned`, or `node`: one of the person's Ensemble Node nodes or crews, [35 §6.6](35_ENSEMBLE_NODE.md#66-tasks-given-to-a-node-or-a-crew)), status, priority and complexity are separate.

**Requested tasks.** In a space linked to an Ensemble Node room, work one person asks of another becomes a `proposed` task assigned to the person asked, with `requested_by_account_id`, `requested_by_node_id`, `peer_request_id` and `source_ref` `room-request:<id>` ([35 §12.11](35_ENSEMBLE_NODE.md)).

The person asked accepts it (it moves to In progress and keeps what was asked: words they add for their own lead stay theirs) or declines it (Dropped), on the request's card in Node or in the Hub's proposals tile (**Accept · private work**, **Accept · shared run**, **Decline**), or by moving it out of Proposed: to To do or In progress on the board or its page accepts it as private work, and Dropped declines it (the move's reply says so in `answered`, shown as a toast).

Anyone else's move, or a move to another column, is refused with why (403 or 409), and while the request waits nothing else (an assistant tool, for one) moves it out of Proposed. M, A, L and D do not apply to it. A node that makes a task in a shared space is recorded with the person it acted for (`created_by_node_id`, `created_by_account_id`; [29](29_SHARING.md)). A room's steward turns meeting notes into `proposed` tasks the same way (`source_ref` `room-notes:<page>`, requested by the person who asked; [35 §12.14](35_ENSEMBLE_NODE.md)); their assignees accept them like any proposal.

Complexity picks the Low/Medium/High/Max model profile; a complexity the person set is never reclassified. A job on the profile's own model takes its thinking level and context window too (`createJob` in `workspace/assign.ts`); a job on another engine or provider takes neither.

Assignment freezes model, effort and execution settings for that attempt, validated before spending; later Settings changes do not rewrite queued work or evidence. Included models and personal keys are separate sources ([01](01_TECH_STACK_AND_ENVIRONMENT.md#6-model-usage-policy), [33](33_INCLUDED_AI.md)).

## 7. Evidence and feedback

`RunStep` stores the tool, message and reasoning events the engine reports. Job evidence holds the reported model, measured tokens, reported or estimated cost, changed-file metadata, result and run ID; unknown pricing stays unknown. Secrets-file contents are left out of previews.

Run feedback (`POST /api/runs/:id/feedback`) holds up to 100 entries of 4,000 characters and can start a linked follow-up job; it never edits the original. Completed-work learning is part of retention ([04](04_MODULE_SKILL_FORGE.md#4-completed-work-learning)).

## In the code

Assignments use a Postgres-backed workspace queue in hub-api. The Python runtime supplies hosted model calls and plot work; it does not plan or run assignments.

### 1. Execution path

```text
Task / deliverable / assistant / CLI assignment
    → workspace/assign.ts persists a WorkspaceJob
    → workspace/queue-policy.ts claims an eligible job
    → workspace/worker.ts (server) or a paired computer runs it
    → workspace/agent.ts: Ensemble's model/tool loop or an external engine
    → RunSteps, decisions, changed-file evidence → output, review, completion
```

`WorkspaceJob` is durable execution state; `Run` is one attempt and its evidence. Hosted model, connector and agent features need a verified email. Host filesystem execution is limited to verified operators (`lib/hosted-access.ts`); open signup requires `ENSEMBLE_SERVER_RUNNER=off` (`lib/production.ts`). A device claim never grants permission to run on the host.

### 2. Scheduled work

`jobs/scheduler.ts` ticks once a minute in-process (`ENSEMBLE_SCHEDULER=off` disables it). Postgres claims in `jobs/claim.ts` make daily slots idempotent across API processes. Per-account jobs skip accounts without a verified email; an account with no settings row uses defaults.

| Job | Behaviour |
| --- | --- |
| Housekeeping | Expired account-deletion logs, credit months ended over two days ago, pending decisions past `expiresAt`; daily interaction-log and MCP OAuth expiry purges (`purgeMcpOAuth`, [07](07_MODULE_GOVERNANCE_AUDIT_METRICS.md)) |
| Asks' timers | `workspace/ask-timers.ts` `sweepAskTimers`, before expiry: an ask whose alert was held while the person was in its chat (a Code tab thread, or an Ensemble Node room: a decision's `holdUntil`, a node card's `data.holdUntil`; it is in Needs me all along) and whose minute (`ASK_HOLD_MS`) ended alerts, and a question past its `decideAt` is answered with the agent's recommended option (or the agent is told to choose), as the setting says then. A timer per ask does both on time; the sweep covers a restart ([02 §3.3](02_MODULE_INTERACTION_HUB_UI.md#33-needs-me), [35 §8.6](35_ENSEMBLE_NODE.md#86-cards-in-the-chat)) |
| Device leases | `devices/lease.ts` settles expired remote claims as interrupted |
| Deletions on computers | Asks the person's online computers again for what they have not confirmed: a deleted chat's agent session (`assistant/delete-chat.ts`), and the Codex projects of a project 10 minutes in Trash (`workspace/project-delete.ts`, [41 §3](41_AGENT_SESSIONS.md#3-in-the-agents-own-apps)) |
| Blob sweep | At most hourly, only when the server's blob store is on (`jobs/blob-sweep.ts`): removes file originals and plot tables nothing uses once an hour old, and moves plot tables still on disk into the store ([32](32_FILES.md#8-where-files-live), [20](20_PLOTS_DESIGN.md#2-data-ingestion)) |
| Reminders | Dispatch due in-app reminders, including ones missed while down |
| Assistant routines | `routines/service.ts` runs due active routines through the assistant, up to five per person per tick, each in its own conversation with `assistant.defaultTier`. Morning brief is one built-in routine, scheduled at most once per local day. There is no account-wide switch: a paused routine does not run ([02 §3.10a](02_MODULE_INTERACTION_HUB_UI.md#310a-routines)) |
| Stale notices, watchers | Built-in conditions only, not user programs |
| Retention | Daily at/after 03:30 local time; a missed day catches up ([07 §1.1](07_MODULE_GOVERNANCE_AUDIT_METRICS.md#11-completed-and-deleted-data-retention)) |
| Scheduled fetch | Due only with `ENSEMBLE_SCHEDULED_FETCH=on`; even then `fetchAll(..., "schedule")` in `connectors/sync.ts` reads no provider |
| Meeting prep | With Settings › Automations › Prepare for recurring meetings on: a prep brief for each event of a series starting within `minutesBefore` that has earlier notes, at most 3 a tick and once per event (`cowork/prep.ts` `runMeetingPreps`, [03 §7](03_MODULE_CONTEXT_ENGINE.md#7-meeting-context)) |
| Calendar refresh | Every 30 minutes per person with a calendar on Today (`calendar/sync.ts` `refreshCalendarsIfDue`, one claim per 30-minute slot): reads Google Calendar, Outlook and calendar links and merges copies of one event ([03 §2.5](03_MODULE_CONTEXT_ENGINE.md#25-the-today-calendar)). `ENSEMBLE_CALENDAR_REFRESH=off` stops it |

Two in-process workers run beside the scheduler: file summaries (`context/enrich-documents.ts`, every 1.5 s) and the meeting AI pass (`connectors/meetings/ai.ts`, every 3 s, `ENSEMBLE_MEETING_AI=off` stops it, [03 §4.3](03_MODULE_CONTEXT_ENGINE.md#43-meeting-processing)); each honours its switch in `settings.automations`. Sync people is a separate, explicit, metadata-only action.

There is no BullMQ scheduler or mail-to-task pipeline. Local schedules need the local runtime running; hosted schedules do not wake a sleeping computer.

### 8. Code not on this path

The Python `orchestrator/`, `tools/`, `policy.py` and `audit/ledger.py` in `apps/agent-runtime/ensemble_agent` are used only by their tests; assigning a task never runs them. `apps/hub-api/src/workspace/executor.ts` is not imported. Trace the HTTP or assignment entry point before documenting a capability.
