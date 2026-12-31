# 25 · Remote tasks on your computer

Pair a computer to run work there from Ensemble on the web. In Assign, choose that computer and the folder it offers. It uses the same local runtime as the desktop app and CLI, and enforces its own execution rules.

The web keeps assignments, progress, decisions, results and bounded review metadata. Read [Workspace and assigned agents](06_MODULE_WORKSPACE_AND_SURFACES.md) for execution and [Sandboxing](24_DESKTOP_SANDBOXING.md) for access limits.

## 2. Pairing and local state

Sign the [desktop app](DESKTOP.md) into your account, or run `ensemble login`. Open the browser approval page at `/link`, check the code and approve the computer.

Both use the same runtime and data folder, so a computer is one device whichever paired it: the second one keeps the existing pairing when it is with the same server. A desktop app kept local only never pairs, and `ensemble login` there refuses to (`--mcp-only` still works).

Editor context access and permission to run tasks are separate. A web logout does not unpair a computer; CLI logout, unpair and revocation do.

The device token is an encrypted `model_credentials` row in the local database (`remote/store.ts`).

Each pairing also makes the computer's sealing key pair, which the web encrypts secrets for: the private key in `seal-key.json` (0600, encrypted with the runtime's local key), the public key reported as `capabilities.sealKey` and pinned on the device row (§4.9, [35 §8.7](35_ENSEMBLE_NODE.md#87-secrets)). Unpairing deletes it.

`remote.json` holds switches, labels, folder mappings and the installation's id (§8); `api.json` lets the CLI and desktop app find the loopback API. Never commit either file or expose the token. The runtime connects outward to `ENSEMBLE_REMOTE_API`; `ENSEMBLE_SITE_URL` sets the UI origin, not the remote API. Desktop and CLI share one runtime lock and discovery path, not two databases ([26 §4](26_CLI.md#use-the-cli-alongside-the-desktop-app)).

**One runtime per pairing on the web's side.** Each runtime process names itself with a random id on its event stream and its calls (the `x-ensemble-instance` header, `INSTANCE_HEADER` in `remote/contract.ts`), so the web tells two runtimes of one computer apart. It keeps only the newer one's stream: when a runtime opens its stream, the streams other runtimes of that device opened before end with the frame `device.replaced` (`publishRuntimeStream` in `devices/revoke-notify.ts`, on the Redis bus that carries revocations, so every API process closes its own), and the owner's AI activity log gets a `server.log` warning. A runtime replaced this way stops its remote loop and connects again after 30 seconds (`timing().replacedMs` in `remote/contract.ts`, `remote/loop.ts`); by then one that does not hold the computer's runtime lock has stopped by itself. A stream that sends no id (an older runtime) is never closed this way.

An assistant turn goes to the first runtime that reads it (§4.9). A request that changes something on the computer (`session.delete`, `assistant.session.delete`, `project.delete`, a Code write through `code.request`) goes to the first runtime that claims it: `POST /api/devices/self/code-requests/:id/claim` (`claimRequest` in `devices/file-relay.ts`) answers that runtime 200 (and again later), any other 409 "This request was picked up by another Ensemble on this computer." (it then leaves the request: `claimedHere` in `remote/client.ts`), and 410 when nobody waits; an answer posted by another runtime than the one that claimed it is refused with 409. A server without the route answers 404, and the runtime then acts on the request without a claim.

Pairing does not copy local data to the account; a local-only app's one-time move does ([DESKTOP](DESKTOP.md) §1.3).

## 1. Execution and ownership

`WorkspaceJob.deviceId` targets a paired computer. The host worker and its recovery path skip those jobs. The computer claims the assignment, creates a local job (local `deviceId` null) and runs the normal queue, agent and engine path.

When `POST /api/devices/self/claim` claims queued work, `devices/routes.ts` moves the agent-owned task to In progress and publishes both `task` and `workspace` events on the task's space channel. The open board, task details and run queue refresh without a page reload or tab switch. Work waiting for an offline computer or a queue slot stays in To do.

The host's spec carries task context and execution choices (and `steer`, the change for a run that continues one a node interrupted: [41 §1](41_AGENT_SESSIONS.md#1-coding-sessions)), never shell argv. A folder is a label the computer shares, resolved there; the one exception is a turn of the Code tab's agent, which names the folder Code has open by its path (`codeFolder`), and the computer runs it only in a repository its own Code API may open (§4.7). Hosted email verification and account quotas apply.

A cloud run is not run on the computer: it claims it, starts it in the agent's own cloud and follows it there, and the run goes on while the computer is off ([43](43_CLOUD_RUNS.md)).

An offline computer leaves an existing job queued; work never falls back to the server or another device. A run in a run profile's saved folder requires that computer online and still sharing the folder when assigned; a folder chosen for one run is queued as before. Removing the share after queueing makes the computer refuse the run with `UNKNOWN_FOLDER`, not create a checkout. `remote/client.ts`, `accept.ts`, `policy.ts`, `store.ts` and `devices/routes.ts` implement this boundary.

**Continue an earlier task.** Assign's "Continue an earlier task" on a computer lists, from `GET /api/agent/earlier-runs?deviceId=&taskId=` (`devices/earlier.ts`), the code runs that ran (or are queued to run) on that computer, under its current pairing or an earlier one of it (§8): each chain of continued runs once, by its newest step, the task's own first (and chosen by default).

Assigning checks the earlier run was on that computer; the computer maps it to its own run by the web job id (`context.hostedJobId`, `remote/accept.ts`) and works in that run's folder, uncommitted work included, after it finishes (the chain's resource key). The same agent resumes its own session there ([41 §1](41_AGENT_SESSIONS.md#1-coding-sessions)).

On a desktop with no computer chosen, `GET /api/workspace/checkouts` lists this server's own runs whose folder still exists.

## 4. Hosted interfaces

### 4.2 Stored model and job data

The host stores device identity and capabilities, the task and job spec, lease state, decisions, progress, logs, evidence, the settings the agent reported (`observed_settings`) and result, including the worker's own report (`workspace_jobs.report`, §4.11).

Ensemble on the web stores no file contents from a computer, with one exception: the files a run's worker attaches for its owner (§4.11), unless that computer turned it off. The files a run changed are listed by name and line counts, and their text is read from the computer when opened (§4.6). A desktop app or local server does keep changed-file copies; relays are transient everywhere.

Local secrets stay local. The exception runs the other way: with *Settings → Models* `keysOnComputers` on (the default), `GET /api/devices/self/model-keys` gives the computer the account's model keys for its own model calls, except keys with a custom base URL; the ledger records once a day which providers' keys a computer read.

The owner's enabled skills go the same way, to the computer's copy in `<data>/skills` ([26 §3.1](26_CLI.md#31-your-skills-on-this-computer)). The runtime asks for `GET /api/devices/self/skills/manifest` with `If-None-Match` when its event stream opens, on the frame `skills.changed {spaceId}`, and on a heartbeat six hours after its last check (`remote/skills.ts`); a `304` is the usual answer, and a changed body comes from `GET /api/devices/self/skills/:id/body`. The server sends `skills.changed` to every paired computer of the space's owner once a change is saved ([04 §2.2](04_MODULE_SKILL_FORGE.md#22-skills-on-your-computer) lists what counts; the Skills module goes through `setOwnModule` in `lib/own-modules.ts`, in Settings, by the assistant or by a marketplace desk). `saveSettings` given a caller's transaction sends nothing; the caller tells the computers after it commits. Changes to one space within 3 seconds are one frame (`skills/notify.ts`).

### 4.4 Web UI

Open **Assign** and choose an available computer. **Where it works** restores the run profile's saved folder. The shared-folder quick list stays available beside **Choose**, which opens the Code tab's folder picker on that computer. Choosing an unshared folder there asks first, then saves a label in that computer's `remote.json` and publishes it immediately (`POST /api/code/folders/trust` with `share: true`, Code API 7; the web refuses the call to an older computer and while *Change code from the web* is off there). The path mapping stays on the computer; the profile can keep its picked path as well as the label.

A share made this way is marked `source: "web"` (`trustFolder` in `lib/code-browse.ts`). The computer runs a task in it only while `webEdit` is on and otherwise refuses with `WEB_EDIT_OFF` (`planLocalJob` in `remote/policy.ts`); sharing the same label with `ensemble folders add` makes it an ordinary share. Every run names its folder by label (`folderLabel`), whether it comes from a profile or one Assign, and keeps the share's `folder` or `repo` behaviour: a repository share is always worked on in a clone.

The assistant can queue the same job from chat ("do this on my machine") with `hub_assign_to_agent` after the person presses Apply; it goes through `createJob` like the dialog, so the computer's checks are unchanged ([11 §8.3](11_HOW_THE_ASSISTANT_WORKS.md#83-running-work-code-and-settings)).

Cards show last contact, queue/run/wait/interruption state, model and result. A run's review opens Code on the computer that ran it. Failure to load capabilities shows an error and grants nothing.

### 4.5 Attachments and task context

Claims carry bounded task, page, source and skill context; embedded owned diagrams come as source.

**Skills.** A computer reporting `capabilities.skillRefs` 1 gets the skills a run names as references: each one's id, name, description and `sha256` (the hash of its text the skill keeps, `body_sha256`, as the skills manifest gives it; no text is read or sent), in a Code tab turn's `packet.skills` and `packet.roleSkills` and, for a task run, in `skills` (`{space, skills}`: the task's linked skills, at most 6, never for a node's run, a chat turn or a cloud run). It finds each in its copy of the owner's skills by id and hash, syncs once when one is missing or older there (waiting at most 4 seconds), and fetches a text it still lacks from the device's body route (`ownerSkillsHere` in `workspace/run-skills.ts`); the accepted task run keeps them as `context.linkedSkills` and `skillSpace` (`remote/accept.ts`). A space the account does not own (shared with the person) is not in that copy, so its skills come with their text. An older computer gets the texts in the packet, as before, no `skills`, and no `cloud.skills` (its `CloudSpec` would refuse the claim's `cloud` and run the task on the computer). A space with Skills off gives none. How the agent is pointed to them: [04 §2.3](04_MODULE_SKILL_FORGE.md#23-the-skills-block-pointers-not-copies).

The description also has a **Context from Ensemble** section (`workContext` in `context/graph/packet.ts`, at most 5,000 characters, inside the description's 20,000): the meeting the task came from with the words asked, the project, people and their roles, dependencies, related open work and how similar work went.

While the job holds its lease, the run's `ensemble_context` and `ensemble_search` ([30 §9](30_ENGINES.md#9-the-workers-report-and-evidence)) ask the web for more with `POST /api/devices/self/jobs/:id/context` (`{name, args}` → `{text}`; the device token and `x-ensemble-job-lease`), answered for the job's space only; a wrong or expired lease is a 409.

`remote/accept.ts` downloads only the attached originals the current lease authorizes, at most **100 MB total**, then remaps hosted page references to the local copies.

### 4.6 A task's files on the web

`remote/files.ts` sends changed-file text before completion: at most **100 files**, **256 KB/file**, **3 MB/run**.

The server rechecks paths and redaction and stores `JobFile` copies for at most **30 days**, except **Ensemble on the web, which keeps none** (`keepsRunFileText` in `lib/hosted-access.ts`): its claim carries `keepsFileText: false` so a computer sends no text, and `POST /api/devices/self/jobs/:id/files` drops any that an older computer still sends (answer `{ stored: 0 }`).

There, `GET /api/agent/jobs/:id/file` always reads live. Metadata reports additions, deletions and line counts; renames can appear as delete + add. Unsafe cloned Git configuration is never run to inspect changes.

The changed files include those outside the run's folder: other folders the run was allowed to write, and repositories the folder's own snapshot does not cover (a nested repository, or any repository when the folder is not one). The first write in such a repository snapshots it, so only the run's changes are listed (`workspace/outside-changes.ts`); they are named `~/…`.

When the run folder itself has no changes, the review covers the repository it changed most. Such a file is read only because the run's own evidence lists that exact path, under the same file rules and the outside floor ([24 §3](24_DESKTOP_SANDBOXING.md#3-work-folder-and-outside-access); `readChangedFile` in `workspace/folder-read.ts`).

Live `GET /api/agent/jobs/:id/tree` and `/file` ask the computer for its current authorized folder through `devices/file-relay.ts` and time out rather than act as remote shell access. Text views are bounded and redacted; secrets, Git internals, links leading outside, hard links and unsafe path races are refused by `workspace/folder-read.ts` on both ends.

Only the person whose computer ran the job reads its file text; other shared-space members see metadata. The computer must still offer the task folder. `browseFiles` (*Show task files on the web*, `ensemble browse on|off`) is checked again locally; turning it off hides stored copies and refuses live reads.

### 4.7 The Code tab and terminal on the web

`POST /api/devices/:id/code` accepts only the calls listed in `remote/contract.ts`; `remote/code.ts` runs them through the local API. It is for the computer's owner, in a signed-in browser or on their phone with its `mobile` key ([26 §4](26_CLI.md#sign-in-the-phone-app)); never for the assistant or any other key. Relays hold transient request, answer and output state, never a second checkout.

The local switches `browseFiles`, `webEdit` and `webTerminal` are on by default and checked on every call. Secret paths are refused, and redacted views cannot be written back. Binary and oversized files follow the view and refusal limits in [16](16_CODE_TAB.md). Code's allowed folders are set on the computer, or from the web when the folder picker trusts one ([16 §1](16_CODE_TAB.md#open-a-folder)): Code API 6 (`CODE_API`, CLI 0.8.3+) adds the picker (`GET /api/code/browse`, `POST /api/code/browse/folder`, `POST /api/code/folders/trust`) and branches (`GET`/`POST /api/code/branches`, `POST /api/code/branches/switch`). Browsing needs *Show task files on the web*; a new folder, trusting one (added to the folders Code can use) and a branch need *Change code from the web*. The picker lists only the home folder's working places and the folders Code can use, never system folders or the root. A computer on an older Code API gets "Update Ensemble on … to 0.8.3 or later" for these calls only: the picker lists the repositories it knows and the branch menu shows the branch without changing it.

Ensemble Node's file workspace uses the same Code relay with `codeApi: 3` (CLI/desktop 0.6.4+), through its own browser-only `/api/node/files/open` route. The inner `GET/PUT /api/code/node-file` resolves an original from a local opaque source ID or a held run's exact changed path, including non-Git folders.

Saves require the current byte hash and preserve encoding and permissions; stale versions conflict rather than overwrite. Safe downloads use bounded chunks from a short-lived computer-side snapshot. `node-file-sources.json` stores paths and pending metadata only. The Node origin does not open the Hub's terminal endpoints.

Full contract: [35 §8.18](35_ENSEMBLE_NODE.md#818-original-files-in-the-node-workspace).

Runtime 0.6.5 reports canonical `fileId` and `modifiedAt` with each changed run file, and `updatedAt` per direct-file reference. These are metadata only. Node can resolve a quoted file to its last recorded editor across turns and sessions without confusing separate checkouts, and queue a question directly into the editing agent session.

File reads also report modification time so an open binary preview refreshes after a change. Older runtimes remain compatible, but cannot supply provenance they did not record.

Runtime 0.6.6 applies file-scoped protection to provenance-backed original reads and saves. A parent folder too broad or sensitive to grant as a whole execution root does not block a safe generated file in it. The exact file's secret, runtime, symlink/hardlink and write-floor checks still apply; node tools retain their existing folder execution guards.

The web terminal opens for the person signed in to Ensemble on the web in their browser, on Ensemble's own page, or in the Ensemble app on their phone (its `mobile` key); other API keys, bridge and device tokens, agents and the assistant are refused (`requireWebPerson` in `devices/web-person.ts`). The `Origin` check applies to the browser's cookie only. Ctrl+C stops a command. Commands follow `workspace/terminal-exec.ts`: allowed programs and arguments, any folder *Open a folder* accepts, hardened Git, confirmation for destructive actions, OS confinement, time and output limits.

It is not a raw shell or an assistant tool. See [16](16_CODE_TAB.md#5-the-terminal-for-you-only).

**The agent's turns.** Code's threads ([16 §9](16_CODE_TAB.md#9-the-agent)) queue chat runs for the computer like Assign, with `surface: "code"`. A thread in a folder: the web keeps the folder's path as `context.codeFolder` and offers the turn only to a computer reporting `capabilities.codeAgent` 1 (the refusal names the computer's version); the claim carries `chat`, `surface` and `codeFolder`; `planLocalJob` makes it a chat turn (no pull request, the branch as it is) and refuses it while *Change code from the web* (`webEdit`) is off, and `codeFolderHere` (`remote/accept.ts`) keeps it only in a repository the local Code API may open (`codeRepoRoots`: the workspace, the folders Code can use, run checkouts and reviewed repositories). A thread with no folder works in a new folder of the computer's workspace and needs neither the capability nor the switch; a computer without the capability runs it as a task run that continues its session. Later turns continue the run this computer made and keep one local task for the thread, off its board. With `capabilities.codeAgent` 2 the claim also carries the turn packet's facts (`packet`, the web's Context DB slice, project, linked skills, acceptance criteria and time zone, in place of the task brief's context), the run profile's `profileInstructions` and `fork` (offered only to such a computer); the computer builds the packet (its skills by reference, [04 §2.3](04_MODULE_SKILL_FORGE.md#23-the-skills-block-pointers-not-copies)), writes the handoff record, runs the reported checks again, and its `complete` carries `codeTurn` (the completion record, the packet without its hashes, the skills and the handoff record), which the web keeps on its run with its own ids ([16 §9](16_CODE_TAB.md#9-the-agent-implementation-reference)). Accepting or discarding a turn's changes through the web's relay records it on the web's run too.

**A thread's team** ([16 §9](16_CODE_TAB.md#work-as-a-team)). A team message, and every turn of a role's child thread, goes only to a computer reporting `capabilities.team` 1; an older one is refused with its version, as a fork is. The claim carries `team` (`TeamSpec` in `roles/orchestration.ts`: a lead's resolved `roles`, a child's `role` with its worktree, a wake's `wake`, and `step` when the message is the lead's), which `acceptClaimed` keeps on the local job's context (`teamContextOf`); the packet's facts carry the role's skills (`roleSkills`). The lead's run tools go to the web under the job's lease (`POST /api/devices/self/jobs/:id/team`, `client.jobTeam`), only in the computer owner's own space: the web makes each child thread with this computer and the lead's folder (by its path), and this computer claims it like any turn. A child in its own worktree gets it made here from the folder (`teamWorktree` in `remote/accept.ts`, on its branch), and each of its runs may write the repository's git folder; a later turn whose worktree the clean-up removed gets it made again from its branch, in the lead's folder (`role.worktree.source`) when that is one Code may use here; a worktree that cannot be made fails that turn with the reason. A role that may not change files gets `accessMode: "review"`, which `planLocalJob` keeps for a Code turn. The web wakes the lead when the computer's `complete` ends the last of its roles. A lead's turn ending here removes the team's worktrees whose branches are merged (one that handed out a step leaves them, as a follow-up may be on its way from the web, unless that turn was stopped), as does a turn of the thread with its team off, and sends what became of each with its `complete` (`codeTurn.worktrees`), which the web keeps for the Team panel. A round the web settles with no wake (Stop team while the lead is idle, the wake cap) leaves them until the thread's next turn here. A later turn of a Code thread holds its first turn's folder in the web's queue too, and a read-only role holds it as a reader, so readers run side by side there as here ([24](24_DESKTOP_SANDBOXING.md#two-runs-one-folder)).

### 4.9 Subscriptions and included models

**Run provenance.** A computer sends `runContext` with a job's `complete`: instruction version, supplied skill ids and SHA-256 signatures, and prompt-part hashes and sizes (`workspace/run-context.ts`). Once the leased completion is kept, the web creates or updates the run's own context pack, never links a computer's local pack id ([06 §4](06_MODULE_WORKSPACE_AND_SURFACES.md#4-evidence-and-review)). The field is read apart from the rest of `complete`: one that does not fit is logged and not kept, and the job still completes. It is optional for older computers and ignored by older servers.

#### Continue an agent session

Agent sessions: a computer with `capabilities.sessions` 1 runs a job that continues another in the agent's own session (Claude `--resume`, Codex thread resume, ACP `session/load`) and takes the claim's `steer`. A run that would start a new session may continue one of the computer's own: the computer decides when it takes the job, from the claim's `related`, `sessionChoice` and `newSession`, and reports the decision (`POST /api/devices/self/jobs/:id/session-choice`, under the job's lease), which links the run on the web too ([41 §4](41_AGENT_SESSIONS.md#4-choosing-a-session)).

An older computer ignores those fields and starts a new session. With `capabilities.sessionDelete` 1 it deletes sessions on `session.delete`, which the web also sends on its own for sessions of retired work ([41 §6](41_AGENT_SESSIONS.md#6-deleting-and-cleaning-up)).

Ensemble Node continues sessions only on such a computer, or one reporting 0.4.18 or later ([35 §8.2](35_ENSEMBLE_NODE.md#82-which-session)).

#### Delete a saved agent session

Session deletion: `capabilities.sessionDelete` 1 handles owner-confirmed `session.delete {id,jobIds}` after the jobs stop. The runtime resolves its own job records and native session IDs, deletes the agent's saved history, and acknowledges only success. Project files and sign-ins stay; absent local records or native failures are explicit, not treated as a completed cloud-only delete.

Native methods and retries: [35 §8.9](35_ENSEMBLE_NODE.md#89-session-control-from-the-card).

#### Reuse an answer for a run

Answers for the run: a computer with `capabilities.runAnswers` 1 takes a permission answered on the web or in the Node chat *for this run* (`scope: "session"`): it keeps the answer as a rule of its run, which covers the same command with other arguments, edits in the run's folder and the same site ([30 §5](30_ENGINES.md#5-prompts-from-the-tools-and-answering-in-either-place)).

The web refuses that answer for an older computer with "Update Ensemble on <computer> …"; a question or a push is always answered once.

A question nobody answers is answered on the web at its deadline ([02 §3.3](02_MODULE_INTERACTION_HUB_UI.md#33-needs-me)), never by the computer's own Ensemble for a run it took from the web (`decideAtFor` in `workspace/ask-timers.ts` skips a job of web origin). The computer reads that answer as a one-time answer marked `auto: true` (`deviceDecision` in `src/lib/decisions.ts`; also on the `decision.answered` frame). This computer's Ensemble applies it as Ensemble's own answer, scope `auto` (`judgeAnswer` in `remote/policy.ts` passes `auto` for a question only, `followAnswer` in `remote/loop.ts`), so its agent is told the pick was not the person's, as on the web; an older one applies it as any other answer. With its question it sends `recommendedByAgent` and, for a form's field, `form` (`relayDecisions` in `remote/loop.ts`): the web picks the recommended option only when that is the agent's own; from a computer that does not say, it asks the agent to choose. A question sent without `toolName` is stored as `question (unknown)`, which Ensemble never answers, and so is one sent with `confirm` or a tier of `high_risk` or `run_branch_push`.

#### Save a secret on the computer

Secrets for runs ([35 §8.7](35_ENSEMBLE_NODE.md#87-secrets)): a computer takes `secret.save` frames on its event stream, keeps the value encrypted in its own `run_secrets` with where it may be sent (`allow`), and answers on `/api/devices/self/code-requests/:id` with only whether it saved it (`{saved, name, sealed, allow}`).

Whatever the computer sends back has every saved value hidden (`hideSecretsDeep`). Ensemble Node's secure box sends them; `ensemble secrets` manages them on the computer.

#### Secret and sign-in compatibility

| Capability | Frame | Meaning |
| --- | --- | --- |
| `secrets: 1` | `secret.save {id, name, value}` | The value over TLS through the server (compatibility) |
| `secrets: 2` and `sealKey {kid, alg, spki, fingerprint}` | `secret.save {id, name, decisionId, sealed: {v, kid, epk, iv, ct, aad}}` | A box sealed in the browser for this computer's key: opened, checked (its device id and key, the card, the name, a site it trusts, the expiry) and taken once here (`remote/secrets.ts`, `credentials/`). A plain `value` still works. |
| `secretsMode: all \| named` | None | How runs that name no secrets get them here (`ensemble secrets mode`) |
| `secretHttp: 1` | `node.tool.request {tool: "secret_http", …}` | A node's request by reference (§4.10) |
| `takeover: 2` | `takeover.start {id, takeoverId, tab, loginId? \| jobId?, sealed, endsAt}`, `takeover.input {takeoverId, seq, iv, ct}`, `takeover.end {id?, takeoverId, done, reason?}` | The owner controls a tab from the web, end to end (§10.1): the channel's secret sealed for this computer (purpose `takeover`), encrypted input in order (the server relays it in sequence order), I'm done or Stop. A sign-in's takeover shows a clean browser (the start's answer says `mode: "clean"`, or `"tab"` with a `note` when it could not start), each frame's header says which page it shows (`url`, `site`, `title`, `popup`, `mode`), and the computer ends it itself when the sign-in is seen done (reason `signed_in` or `passed`). A server takes any version from 1 (`TAKEOVER_MIN_API`) |
| `takeover: 3`, `live: 1` | `takeover.start {…, kind?, operation?, view?}`, `takeover.control {id, takeoverId, on}` | Live views of a node's own tab or terminal session (§10.4): `kind` `browser` or `terminal` (its session id as `tab`), the node's `operation` that must own it, `view` `watch` or `control`; `takeover.control` switches and is answered `{view}`; `takeover.extend {takeoverId, endsAt}` moves any takeover's end later, never past an hour after it started |
| `cliLogins: 1` | None | A node's command that needs a sign-in (§4.10): its codes go to `/api/devices/self/nodes/device-codes`, a page it opens through `BROWSER` to this computer's sign-in browser and `/api/devices/self/nodes/logins` |
| `logins: 2` | `login.resolve {id, loginId, decisionId, action, sealed?, v?}` | The owner's answer to a sign-in card (§10.1): a saved login, a window on the computer's screen, a check (`done`, or `check` from the chat), a login sealed for this computer (purpose `login`), the one-time code the site then asks for (`code`, sealed the same way), or not now. A sign-in carries its `purpose` (`sign_in` or `human_check`), and the computer says at `/logins/:loginId/state` when one ended by itself. The answer is a status (`signed_in`, `passed`, `needs_code` with what the site asks, `waiting`, …) and a sentence, never a value; to a server that does not send `v: 2` it says `signed_in` for `passed` and `failed` for `needs_code` |

The web pins the first `sealKey` a computer reports (at pairing, or on its first report after updating) on its `devices` row and encrypts only for that key; a later different key changes nothing until the computer is paired again (`credentials/device-key.ts`). `GET /api/devices` returns each computer's pinned `sealKey` and `sealKeyMismatch`.

#### Choose which secrets a run receives

**Which secrets a run gets.** A claim may carry `secrets` (protocol 6): the names the run may have, possibly none. The computer keeps the list on the local job (`context.secrets`) and gives the run only those (`secretScopeOf` and `runSecretEnv` in `lib/run-secrets.ts`).

Ensemble Node's runs always carry it, and so does a run whose run profile names secrets ([35 §8.7](35_ENSEMBLE_NODE.md#87-secrets)).

Without the list, the computer's mode decides (`credentials/mode.ts`): every environment secret in `all`, the compatibility mode and the default; none in `named`. A secret with allowed destinations is never put in an environment: a run uses it by reference, with `secret_http` or git (`credentials/run-env.ts`). A computer that reports `capabilities.secretScope` 1 applies the list; an older one ignores it and has neither evidence upload nor node tools.

#### Use an AI subscription in chat

The assistant can run turns on AI subscriptions signed in on a paired computer through `subscriptions/` and the assistant-turn routes; this needs CLI 0.3.10+ or desktop app 0.3.7+ there (`capabilities.assistantTurns` 1 or more, `ASSISTANT_TURNS_MIN`). Offline sign-ins are not offered. This is separate from engine assignment and personal API keys ([30](30_ENGINES.md)).

One runtime runs a turn. The first `GET /api/devices/self/assistant-turns/:id` takes it for the runtime that asked (`pickTurn` in `subscriptions/relay.ts`, by its `x-ensemble-instance`, §2), which may read it again; any other runtime of that computer gets 409 "This turn was picked up by another Ensemble on this computer." and leaves the turn (`answerAssistantTurn` in `remote/assistant.ts`), and its file reads, tool calls, reply text and `done` are refused with 409 too. A turn taken by a runtime that sends no id (an older one) takes posts from any runtime of that computer; a second read is still refused.

A computer answers at most three turns at once (`COMPUTER_TURNS_AT_ONCE` in `subscriptions/turn-slots.ts`) and refuses one more with `done {error: {problem: "busy"}}` (`remote/assistant.ts`; an older computer says only "This computer is already answering 3 assistant messages."). The web never hands it more: one more turn for that computer waits on the web, with the status line "Waiting for <computer> to finish another message; this one starts when it does.", and is handed over when one of its turns ends (`runOnComputer` in `subscriptions/relay.ts`): a conversation's turn before a node's work turns (a plan step's), first come first served within each (`TurnPriority`). A node's turn gives its place among the server's node turns back while it waits and takes it again before it starts (`withComputerWait`, `node/queue.ts`), so a busy computer never holds up another computer's turns. A turn the computer refuses as busy anyway (turns the web did not count) keeps its place in line, holding its slot so the turns behind it stay behind it, and goes again after 5 seconds, then twice as long after each refusal, up to a minute. Only a turn that waited as long as a node's turn waits for an offline computer (`offline.waitMinutes` in `node/heuristics.ts`, 30 minutes by default; `computerWaitMs`) ends with an error (`ComputerBusy`, kind `computer_busy`).

The computer also reports the agents' apps it has that come without the agent (`capabilities.agentApps`: `cursor-app`, `vscode-copilot`). `agents.setup {agent}` asks it to install that agent with the vendor's installer in a terminal window and sign in; the web sends it only to a computer that reports the app, and asks an older one to update ([30 §8](30_ENGINES.md#8-your-ai-subscriptions-for-the-assistant)).

Each agent in `capabilities.agents` carries its plan's usage windows (`limits`, `limitsAt`, `usageNote`). A computer that reports `capabilities.agentUsage` 1 reads them again on its own on `agents.usage` and sends a heartbeat; an older one gets `agents.refresh`. A run's readings of the plan before and after it go with its complete as `totals.planUsage` ([30 §8.1](30_ENGINES.md#81-your-plans-usage-implementation-reference)).

The reply the computer sends with `done` is the agent's last message; its earlier messages are streamed for the working row only ([30 §8](30_ENGINES.md#8-your-ai-subscriptions-for-the-assistant)). A computer with an older Ensemble (`assistantTurns` below 8) sends every message of the turn joined; for its Copilot and ACP turns, Ensemble Node takes the short progress lines that lead such a reply out before posting it.

#### Send chat attachments to the agent

A computer that reports `assistantTurns: 2` (`ASSISTANT_TURN_FILES`) takes the files attached to the message: the turn's spec lists them (`files`), and the computer downloads each with `GET /api/devices/self/assistant-turns/:id/files/:fileId` (`assistantFile` in `remote/client.ts`, at most the listed size plus 64 KB, stopped with the turn).

The route answers only the device the turn went to, only for a file on that turn's list (404 otherwise, or when the file is gone), and 410 once the turn ended; it sends the bytes with the file's media type, `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. A computer that reports 1 gets no file list; a note after the message names the files and says Ensemble on that computer must be updated to receive them.

How each agent is given the files: [30 §8](30_ENGINES.md#8-your-ai-subscriptions-for-the-assistant).

#### Keep one agent session per chat

A computer that reports `assistantTurns: 3` (`ASSISTANT_TURN_SESSIONS`) keeps one agent session per chat: the spec carries `session: { key, history }` (the conversation id and the chat so far), and the computer resumes that chat's session or starts one with the history ([41 §5](41_AGENT_SESSIONS.md#5-assistant-chats-on-an-ai-plan)).

Its `done` says whether the turn went on in the earlier session (`result.resumed`), which the web records with the turn's `model.call` metric (`session: { key, resumed }`). An older computer gets the history in front of the message instead.

From 0.8.0, a turn that started a new session in place of the chat's earlier one also says why (`result.restart: { reason, error }`, [41 §5](41_AGENT_SESSIONS.md#5-assistant-chats-on-an-ai-plan-implementation-reference)), and the web records it in the same metric. A turn whose session the person used in the agent's own app since Ensemble's last turn carries those exchanges (`result.outside: { app, turns, earlier }`), which the web saves into the chat before the turn's message. A batch on `/stream` may carry a `status` line for the chat while the computer waits ("Waiting for the ChatGPT app…"). An older server ignores both, and a reason it does not know is dropped without failing the turn.

#### Use the agent’s own tools

A computer that reports `assistantTurns: 4` (`ASSISTANT_TURN_OWN_TOOLS`, CLI and desktop 0.7.15) runs a chat, Ask Ensemble or a routine with the agent's own tools too (`ownTools` on the spec), each call judged by the hard floor in the turn's folder through `POST /api/engine/assistant/ask` on its own runtime ([30 §8](30_ENGINES.md#8-your-ai-subscriptions-for-the-assistant)).

An older one runs them with Ensemble's tools only.

#### A node's turn with the agent's own tools

A computer that reports `assistantTurns: 5` (`ASSISTANT_TURN_NODE_TOOLS`) runs an Ensemble Node's turn with the agent's own tools too: the spec carries `ownTools` and the node's policy (`node`), and no `maxTurns` (no limit). Each own call is judged there by the node's folder policy (`nodeOwnJudge` in `subscriptions/node-own-tools.ts`), and one its owner must answer goes to `POST /api/devices/self/assistant-turns/:id/ask {capability, target, label, scope, operation, what}` (`assistantAsk` in `remote/client.ts`), which the web holds while it waits for the owner's card, at most 90 seconds. The answer is `{decision: "allow", grant: {id, scope: once|mission|always, target, until?}}` (the computer keeps the grant as its own rule) or `{decision: "deny", message, waiting?}`; `waiting` means the turn parks, so the computer refuses the turn's later calls with the same message, and two seconds after that answer the web stops the run with `assistant.stop {id, park: true}`: the computer stops the agent and keeps the chat's agent session as after a turn that ended, so the turn the owner's answer wakes goes on in it ([35 §8.13](35_ENSEMBLE_NODE.md#813-the-nodes-own-tools-on-the-computer)). `capability` is `run`, `files`, `read` (a read that names no path) or `http`; `target` is a folder, an address's origin, `program:<name>` (a program that changes the system, answered for the run at most), `tool:<server>/<tool>` or `tool:<name>` (a tool Ensemble does not know, answered for the run at most) or `unnamed:<hash>` (a call that names no path, answered once). The computer keeps a grant as its rule of that kind (`own:write`, `own:origin`, `own:program`, `own:tool` in `decision_rules`), apart from the node's computer tools' rules: an `always` one with no end, a `mission` one (for this run) with the turn's plan or conversation (`sessionId`) until `until` (`expiresAt`: when the web stops answering from that answer, 30 days after it was given, `OWN_ANSWER_DAYS`; from a web that sends none, 30 days after it arrived), in place of an older one for the same. Such a rule kept before rules carried an end lapses 30 days after it was kept; a lapsed rule leaves the rules the next time the computer reads them. Calls asking about the same thing at once share one ask. The route answers only the device the turn went to and the runtime that read it (410 once the turn ended, 409 for another runtime or a turn that does not ask).

The agent's own calls go to the web with the reply's batches on `/stream` (`tools`: id, name, summary, start or end, ok, whether it can change something; at most 50 a batch), and while one runs the computer posts a batch at least every 60 seconds, so a long build is not taken for silence. A computer before 5 gets a node's turn with Ensemble's tools only and `maxTurns` 64, the most it takes.

A computer that reports `assistantTurns: 6` (`ASSISTANT_TURN_FOLLOW_UPS`) takes another message of a turn it ran (the reply its agent did not write, what an Ensemble Node's answer check found missing, a false claim to correct): the spec carries the turn's own `session.position` and `session.resume: "only"`, and no history. The computer gives it to the chat's session only when that session took the turn (its place is right after it) and refuses it otherwise, without running the agent or saving a session. The web sends such a message only to the computer that ran the turn, never another one, and none to an older computer ([41 §5](41_AGENT_SESSIONS.md#5-assistant-chats-on-an-ai-plan-implementation-reference)).

A computer that reports `assistantTurns: 9` (`ASSISTANT_TURN_ALL_WEB`, CLI 0.9.13) lets Cursor's agent and OpenCode search and read the web with their own tools in a node's turn while Ensemble's web beta is off (`ownWeb` on the spec, which an older computer, or another ACP agent, gets only for Claude Code, Codex and Copilot). Their other tools stay refused, and each request is checked there against an allowlist of that agent's own web calls as it sends them, with what it announced for the call (`answerOwnWeb` in `subscriptions/own-web.ts`): a web search passes; a page read passes only when every address in its title and input, with or without a scheme, is an http(s) address that resolves to public addresses, on no site the owner never wants captured, with no key in it, and one with no address is refused ([35 §5.6](35_ENSEMBLE_NODE.md#56-memory-skills-and-your-workspace)). The address check is best-effort: the agent resolves the name again when it fetches and follows redirects itself. As with `hub_read_web_page` and Claude Code's WebFetch, a public address can still carry data in its query.

A computer that reports `assistantTurns: 7` (`ASSISTANT_TURN_OTHERS`) takes an Ensemble Node's turn that someone other than its owner can steer (another person's message, a room others read, a room-bound turn, a disclosure draft): the spec carries `others`, and the computer runs it with none of the owner's own MCP servers on any agent, or refuses it where the agent cannot leave them out ([30 §8](30_ENGINES.md#8-your-ai-subscriptions-for-the-assistant)). The web sends such a turn to an older computer only for Claude Code, which never loads them, and for Codex and Copilot from `assistantTurns: 6` (`ASSISTANT_TURN_FOLLOW_UPS`), which leave them out from then on; for any other agent it says to update Ensemble there.

#### Keep a turn through a restart or a lost connection

A computer that reports `assistantRelay: 1` (`ASSISTANT_RELAY_API`, a key of its own apart from `assistantTurns`) keeps a relayed turn through a dropped connection (`remote/assistant.ts`): a reply batch on `/stream` stays on the computer until the web has it and goes again with its own `seq` (the web drops a `seq` it already has), and `done` goes again until the web has it, for at most 10 minutes, waiting 0.5, 1, 2, 4, 8 and then 15 seconds between tries. A turn's spec that carries `relay: 1` (the web sends it to such a computer) also takes each tool call with the computer's own `callId`: the computer sends a call again with that id, for at most 90 seconds, until the web answers, and the web runs it once per id and gives one sent again the first one's answer, waiting for it while it runs (`relayedCall` in `subscriptions/relay.ts`). A call the web never answers is answered on the computer as one whose outcome is unknown and may already have happened ("Check whether it took effect before you call it again"); the agent's same call again (same name and input) then goes with that call's id, so the web gives that call's answer instead of running it twice. An own-tool ask the web never answers is refused, so its call does not run. No answer means the connection failed or a gateway answered 502, 503 or 504. An older computer sends each once, and to a server whose spec has no `relay` a computer sends no call twice.

A computer that restarts mid-turn opens its event stream again with a new runtime id (`x-ensemble-instance`): a turn the old runtime took, whose stream is gone, is cut off at once (`runtimeConnected`, `TurnCutOff`), and a turn no runtime read yet is offered to the new one. A runtime whose stream ended and that says nothing about its turn for 90 seconds (no request, and none of the turn's calls running on the web) has it cut off too (`runtimeDisconnected`); one that reconnects or keeps talking keeps it. The old runtime, should it still run, gets `assistant.stop {id}`, and its later posts about the turn get 410. A cut-off turn goes on where it was: an Ensemble Node's turn as after a server restart ([35 §5.1](35_ENSEMBLE_NODE.md#51-lanes)), resumed in the same agent session and told which calls may already have happened; a chat as another message of the turn in the same session on the same computer (`assistantTurns: 6`), told what ran and what may have. A computer that cannot take that message ends the chat with what stays done and that the rest may already have happened.

A relayed turn also ends when its computer sends nothing for 10 minutes (no reply text, status line, tool call or own call; `QUIET_MS` in `subscriptions/relay.ts`). One of Ensemble's tools running, or an owner's answer awaited, is working, not silence; a turn that keeps working has no time limit.

#### Remove a chat’s agent history

A computer that reports `assistantSessionDelete: 1` (`ASSISTANT_SESSION_DELETE_API`) takes the frame `assistant.session.delete {id, key}` when the person deletes a chat (and 30 minutes after an inline Ask Ensemble's last answer, for that page's session: [41 §5](41_AGENT_SESSIONS.md#5-assistant-chats-on-an-ai-plan)), drops that chat's agent session (`remote/assistant-session-delete.ts`) and answers through `POST /api/devices/self/code-requests/:id` with `{ deleted: true, found }`.

Requests it missed while away are sent when its event stream (`GET /api/devices/self/events`) next opens ([41 §6](41_AGENT_SESSIONS.md#6-deleting-and-cleaning-up)).

#### Remove a deleted project from Codex

A computer that reports `projectDelete: 1` (`PROJECT_DELETE_API` in `remote/contract.ts`) takes the frame `project.delete {id, projectId}` once an Ensemble project has been in Trash 10 minutes (`workspace/project-delete.ts`), removes the Codex projects Ensemble made for it there from the ChatGPT app's sidebar and from Codex (`remote/project-delete.ts`; [41 §3](41_AGENT_SESSIONS.md#3-in-the-agents-own-apps)) and answers through `POST /api/devices/self/code-requests/:id` with `{ deleted: true, found, owed }`. One that reports `projectDelete: 2` also takes `project.delete {id, projectId, folder: true}` at once when an Ensemble Node is deleted, from the delete itself while it is online. It removes the node's project folder and index entry first, while the folder holds only Ensemble's own files, then its Codex projects, whose failing never keeps the folder. It adds `folder` to its answer (`removed`, `kept` with why in `kept`, `none`, or `failed`) ([41 §6](41_AGENT_SESSIONS.md#6-deleting-and-cleaning-up)).

`owed`: the ChatGPT app is open, or Codex has not deleted one yet, so the computer keeps the removal and finishes it itself (every 2 minutes, and when its runtime starts).

The web asks every computer paired to the project's account and every one that ran a Codex task of the project: an online one from the scheduler's minute tick, again at most every 5 minutes until it confirms, and one that was away when its event stream next opens.

The requests wait per computer in the `projects.codex-project-deletes` preference for up to 90 days; those of a project back from Trash, or of a computer no longer paired, are dropped. The desktop app and the CLI runtime remove the Codex projects of their own deleted projects themselves, from the same minute tick.

#### Use included models on a paired computer

A paired desktop app or CLI calls included models through `/api/devices/self/included` and `/api/devices/self/included/turn`. The device token identifies the account; Azure credentials stay on the host, and usage counts against that account's credits and the global ceiling ([33](33_INCLUDED_AI.md)).

### 4.10 A node's own tools on the computer

A node can run a command, take a screenshot of a terminal, run one approved command as the administrator, read git, call a development server on the computer, change or share a file, and browse and capture (§10) without starting an agent session ([35 §8.13](35_ENSEMBLE_NODE.md#813-the-nodes-own-tools-on-the-computer)).

Each call goes to the computer as a `node.tool.request` frame on its event stream, like `code.request` (`askDeviceFor` in `devices/file-relay.ts`). The computer judges it and answers once on `/api/devices/self/code-requests/:id` (`device-tools/answer.ts`).

Only a computer that reports `capabilities.nodeTools` (`NODE_TOOLS_API`) gets these frames; for an older one the node is told "Update Ensemble on <computer>". Version 2 adds `terminal`, `sudo`, files `share` and calls without a folder; version 3 (`NODE_TOOLS_RUN_STOP`) adds `run_stop`.

`capabilities.nodeFiles` 1 (`NODE_FILES_API`) adds a folder to files `share` (zipped here), any file up to 100 MB (`NODE_FILE_MAX_BYTES`), and files `save`. A computer that reports `capabilities.live` (`LIVE_API`) also takes `live` calls: terminals kept open between calls (§10.4). One that reports `capabilities.desktop` (`DESKTOP_API`) takes `desktop` calls: its agent screen and its owner's real screen (§11), `desktop {name, input, operation, uploadId?, inlineImage}`, answered as a `NodeDesktopAnswer`.

##### Run a command

Checks the command like an agent's (`workspace/guard.ts`: allowed programs, arguments, folders; git against the run profile's git ceiling; no `git push` or `fetch`) and runs it under the OS sandbox with the folder writable and the profile's network choice. Named saved secrets go into that command's environment only.

Sign-ins it needs go to the owner (`capabilities.cliLogins`, `device-tools/cli-logins.ts`, below)

Request: `run {folder?, command, cwd?, timeoutSec ≤ 900, background?, secrets?}`.

##### Capture a terminal screen

Runs the command in a pseudo-terminal of `columns` × `rows` (util-linux `script` on Linux, the BSD one on macOS), checked and sandboxed like `run`, but able to list the computer's processes where that is safe (`hostPids`, [24 §2](24_DESKTOP_SANDBOXING.md#2-os-sandbox-backends)), so htop and top show the real system.

`keys` are typed once it started: text, or a key name in braces (`{Enter}`, `{Escape}`, `{Tab}`, arrows, `{PageUp}`, `{Home}`, `{F1}`…`{F12}`, `{Ctrl+C}`, `{Alt+x}`), arrows as the program asked for them (application cursor keys).

After `seconds`, or when it ends if sooner, its screen is replayed in a headless terminal (`@xterm/headless`, `capture/screen.ts`) and rendered by Chromium to a PNG in the operation's evidence folder, with its colours, saved secret values and key shapes hidden; then it is stopped (SIGTERM, SIGKILL a second later).

Without a pseudo-terminal (Windows, or no `script`) the command runs as `run` does and its output becomes a transcript image (`device-tools/terminal.ts`)

Request: `terminal {folder?, command, seconds ≤ 60, columns, rows, keys?, title?, operation, uploadId, network}`.

##### Run an approved administrator command

One command as the administrator, which the owner approved on a card in the chat. Never in the OS sandbox. The command must be the card's (`commandHash` is its SHA-256).

The owner's password, when given, is a box sealed in their browser for this computer (purpose `sudo`, the card as the decision, the hash as the name), opened and checked like any sealed box ([35 §8.7](35_ENSEMBLE_NODE.md#87-secrets), `credentials/seal.ts`) and taken once (`claimOnce` in `credentials/replay.ts`; a password sudo did not accept frees the card for a new box).

It is typed into `sudo -S -k -p ""` on its input, never in an argument, the environment, a log or the output; where sudo needs no password it is not typed at all. Without one: `sudo -n -k`. The system's own sudo only (`/usr/bin/sudo`), with a clean environment. Output, time limit and running on as for `run`; the answer's `error` says when the password was not accepted or is needed.

Not on Windows (409) (`device-tools/sudo.ts`)

Request: `sudo {folder?, command, commandHash, cardId, sealed?, timeoutSec ≤ 1800}`.

##### Stop a node command

Stops that node's `run` or `sudo` still running here, and the processes it started (`stopNodeCommand` in `device-tools/run.ts`); not judged, since it only ends the node's own work. Answered 200 `{stopped}`, false when it is not running here (it ended, or this computer restarted). The server asks only a computer that reports version 3; on an older one the command ends at its time limit

Request: `run_stop {runId}` (`nodeTools` 3).

##### Read Git state

`status`, `diff`, `log`, `show` or `branch` (list only), read-only and sandboxed; options that write, run programs or leave the folder are refused (`device-tools/git.ts`)

Request: `git {folder?, op, args?}`.

##### Call a local development server

`http` or `https` only, no user name or password, and every address the name resolves to must be loopback; the connection uses the checked address, and each of at most 5 redirects is checked again. Ensemble's own local port is refused (`device-tools/http.ts`)

Request: `http {url, method?, body?}`.

##### Write, move or delete files

Inside the folder only: no link, no hard link, no key, credential or `.env` file, no `.git`; a write is at most 1 MB, a move never overwrites, delete removes files only (`device-tools/files.ts`)

Request: `files {action: write\|move\|delete, folder?, path, to?, content?}`.

##### Share a file or folder

A file becomes the node's evidence, to show its owner in the chat: checked like an attached file (no link or second name, no key, credential, `.env` or history file, nothing in a key folder or git's, not Ensemble's data or another account's, no saved secret value, at most 100 MB, its bytes what its kind says), copied into the operation's evidence folder and kept and sent like a capture (§4.11), with its caption.

Its kind comes from its name: `.md`, `.markdown`, `.txt`, `.log`, `.csv`, `.json` and `.pdf` are reports, pictures images, `.mp4`, `.webm`, `.mov` videos, anything else a file (`device-tools/share.ts`).

An archive (a `.zip`, an Office file, a `.tar`, a `.tar.gz`) is also read for its entries: one the name rules refuse (`.env`, a key, `.git/…`), or a saved secret value in its first 256 MB, refuses it (`archiveProblem` in `device-tools/zip.ts`).

With `nodeFiles` 1, `path` may be a folder (`.` for the whole one): it is zipped here into `<folder>.zip` (kind `file`), each file read and checked as above and its text redacted as a shared text file's is; links, special files, what the floor refuses and dependency and cache folders (`node_modules`, `.venv`, `__pycache__`, `.next`, `.cache`, …) are left out and named in the answer; at most 10,000 files, 1 GB read and a 100 MB zip (`zipFolder`, written with `node:zlib`, no ZIP64)

Request: `files {action: share, folder?, path, caption?, operation, uploadId}`.

##### Save a chat attachment to the computer

A file of the owner's Ensemble Files (a chat attachment) is written at `path` in the folder: fetched once from `GET /api/devices/self/node-files/:downloadId`, refused unless it is `size` bytes with that SHA-256, at most 100 MB.

The same path rules as `write` (no link or second name, no key, credential or `.env` file, no `.git`); a file already there is replaced only with `overwrite` (409 otherwise, before anything is fetched), and a folder at `path` is 409 too. Judged like a write (capability `files`: the first use of a folder asks) (`runNodeSave` in `device-tools/files.ts`)

Request: `files {action: save, folder?, path, downloadId, size, sha256, overwrite?}` (`nodeFiles` 1).

##### Call a service with a saved secret

A request with a saved secret put in where `{{NAME}}` appears in a header or the body, only to the secret's allowed origins, never in the address, no redirects followed; the answer has the value hidden (`credentials/secret-http.ts`, `capabilities.secretHttp`). The allowed destinations are the owner's answer, so no Needs me card is asked for

Request: `secret_http {ref, url, method?, headers?, body?}`.

##### Keep a terminal open or watch a browser tab

A terminal kept open for the node (§10.4, `device-tools/terminal-sessions.ts`): `terminal_open` is judged like `run` in its folder (the policy below, capability `run`) and starts the shell; the other actions are on the node's own session, each line it submits judged as it is typed. `browser_tab` checks the node's tab is its own and watches it for a live card.

Answered with a `LiveAnswer` (`session`, `screen` as text with secrets hidden, `cursor`, `atPrompt`, `ended`, `exitCode`, `controlled`)

Request: `live {action: terminal_open\|terminal_send\|terminal_read\|terminal_close\|browser_tab, folder?, session?, title?, text?, keys?, waitMs?, lines?, columns, rows, tab?, liveId?, operation, network}` (`capabilities.live` 1).

##### Browse and capture for a node

One browser or capture tool of §10 (`device-tools/capture.ts`) for the node's tool operation (`node:<nodeId>:<mission>`), writing into its evidence folder `<data>/evidence/node/<digest>`. Opening or capturing a page is judged per address (capability `browse`), starting an app per folder (`run`, `resolveToolFolder`); calls on the operation's own tabs, apps and files are not asked about. A page file (§10.1, *Page files*), or the address the operation's browser shows one at, is judged as the folder that holds it (capability `browse`, scope `folder`): the innermost folder the owner shares with Ensemble, or the node's own folder, which never asks (`pageFolders`); anywhere else it is refused, naming the folders by label. The call then opens page files from that folder alone. A helper's call carries the folders its node gave it (`pageFolders`, labels or full paths): its page files open only from those, a shared folder by its label or a full path's real folder inside one, never a folder that only has the same name elsewhere.

With `network` false, only this computer's own addresses. Each file it writes is recorded as the node's evidence and sent under `uploadId` (§4.11); the answer (`NodeCaptureAnswer`) carries the tool's summary and result, each file's id and whether it is held or kept here, and what was not kept

Request: `browser {name, input, operation, uploadId, network}`, `capture {…}` (protocol 7, `capabilities.browser` 1).

#### Choose a folder for node tools

**Folders.** A folder is one this computer shares (by its label) or a full path Ensemble may hand to an agent (`resolveWorkFolder`). A call that names none works in the node's own folder, `<workspace>/nodes/<handle>` (the node's `nodeSlug`, else the start of its id), made with mode 0700 on first use and refused when a link or a file is in its place (`ownToolFolder`).

Ensemble's run folders (`<workspace>/runs/<name>`) and every node's folder (`<workspace>/nodes/<handle>`), and folders inside them, count as the node's own too (`isEnsembleWorkFolder`): the floor still applies there. A link, the home folder itself, a system folder, Ensemble's data folder and folders that hold keys, sign-ins, Ensemble's git helper or its code are refused (`device-tools/folders.ts`).

The sandbox also denies the secret folders and files in the home folder (`SECRET_PATHS` in `workspace/guard.ts`, which includes `SECRET_HOME_PATHS`), Ensemble's data folder (with the run secrets, the key that encrypts them and the browser profile folder) and its git helper, inside any folder (`nodeToolDenies`).

#### Approve a node’s operation

**Who decides** (`device-tools/policy.ts`, on the computer). In order:

1. The hard floor: the folders above, and the list of dangerous commands (`device-tools/dangerous.ts`; disks, the system, the home folder and keys, power, accounts, the network, packages the system needs, fork bombs, consent, permission and security settings, and as the administrator open shells, piped downloads and keys) for `run`, `terminal`, `sudo`, the command of `capture_app_start` and each line a node submits in a live terminal. 403, and no answer opens it; the computer's ledger keeps `node.tool.refused` with the rule.
2. The node's own folder (and Ensemble's run and node folders), and public web pages (a name that is not local and resolves only to public addresses, `publicWebAddress` in `device-tools/http.ts`): allowed without asking. On this computer `ensemble approvals websites ask` (`askBeforeBrowsing` in `remote.json`) makes public pages ask too. A blank tab (`about:blank`, the start of a recording) opens nothing and never asks. Where the sandbox is weak, commands in the node's own folder still ask once per mission.
3. The owner's answers for this computer: rules in `decision_rules` with `source` `node-tools`, one per folder or web address (`toolName` `folder` or `origin`), for the mission (`sessionId`) or always.
4. Unattended (the node's run profile runs unattended, and the node does not ask first): allowed inside the sandbox.
5. Attended: 428 with `body.ask` (`NodeToolAsk`; capability `run`, `git`, `files`, `read` for sharing a file, `http` or `browse`). The server raises one card with *Once*, *This mission* and *Always for this folder* (or *for this address*). The answer goes back with the node's next call it covers (`grants`: *Once* and *This mission* only with a call of the same plan or conversation, *Always* with any, never an answer about the agent's own calls), and the computer keeps *This mission* and *Always* as its own rules.

A `sudo` call is not judged per folder: its card is the owner's answer for that exact command.

The answers count only while the computer accepts approvals from the web (`acceptWebApprovals`); with it off, a call without a rule here is refused (409). Where the sandbox is weak (no OS sandbox, or `capabilities.sandbox` `advisory` or `ask`), the floor is best effort: *Always* does not cover commands, which ask once per mission instead.

#### Read command results and long output

**Answers.** 200 with the result (a `NodeCaptureAnswer` for `terminal`, whose result is `{screen, exitCode, ended}`, and for files `share`); 202 for a command still going; 403 for the hard floor; 404 for a missing path; 409 when switched off or not possible here. What a command prints is redacted for saved secret values and key shapes.

An answer carries at most 64 KB (`NODE_TOOL_INLINE_BYTES`, the start and the end). Longer output goes in order, in chunks at line ends, to `/api/devices/self/tool-runs/:runId/output`, at most 1 MB per command.

The server keeps it in Redis for 6 hours under the run's id, never in the database (`devices/tool-runs.ts`). A command still going after 60 seconds (`NODE_TOOL_FOREGROUND_MS`), or started with `background`, runs on.

Its last chunk says how it ended (`exitCode`, and `timedOut` when it was killed at its limit), and the server wakes the node once (`enqueueTurn`, reason `tool`), except for a run the node stopped, a sign-in a newer attempt replaced, or a sign-in that ran out of time ([35 §8.16.4](35_ENSEMBLE_NODE.md#8164-sign-ins-a-command-needs)). Stopping remote work stops these commands too.

#### Complete a command’s sign-in

**Sign-ins a command needs** ([35 §8.16.4](35_ENSEMBLE_NODE.md#8164-sign-ins-a-command-needs)).

While a `run` command runs, foreground or background, its output is watched for a sign-in code (`device-tools/device-codes.ts`: Microsoft's device login, GitHub's one-time code, AWS SSO, Google's device page, any "open ‹page› and enter the code ‹code›"); each code goes to `POST /api/devices/self/nodes/device-codes` as it appears, and again with `status` `done` (exit code 0) or `expired` when the command ends.

On Linux and macOS the command runs with `BROWSER`, and `xdg-open`, `sensible-browser`, `x-www-browser`, `www-browser` and `gio` (Linux) or `open` (macOS) first on its `PATH`, set to helpers in `<workspace>/.cache/tmp/ensemble-signin-<run>/bin`: a helper writes an http(s) address to a file there and exits, and passes anything else to the real program. The folder is removed when the command ends, whether or not its answer went through.

The runtime reads that file every 300 ms, opens each page (public https pages and this computer's own addresses only, five per command) in the node's own tab, raises a sign-in for it (`source: "cli"`, done when a page reaches the command's own `redirect_uri` on this computer or the command ends well) and posts it at `POST /api/devices/self/nodes/logins`; declined or expired, the command is stopped. A command with a sign-in answers as soon as the owner is asked (`deviceCodes`, `signInPages` in the answer): in the foreground it goes on in the background then; a background one with a `login` word in it waits up to 8 seconds for its prompt first.

#### What node operations record

**Ledger.** Each call writes one entry on the computer (`node.tool.run`, `node.tool.terminal`, `node.tool.terminal_session` (open and close) and `node.tool.terminal_line` (each line's program, never its text), `node.tool.sudo`, `node.tool.git`, `node.tool.http`, `node.tool.files.*`, `node.tool.browser`, `node.tool.capture`, `node.tool.ask` and `node.tool.refused`) and one on the server (`node.device_tool.<tool>`). A command's sign-ins add `node.cli_login` (and `node.cli_login.refused`) on the computer and `node.device_code` on the server, with the site and status, never the code.

They keep the program or operation and the folder or origin, never the output; `node.tool.sudo` keeps only the command's SHA-256, the folder and the exit code.

### 4.11 The worker's report and evidence

#### Read the worker’s report

**Report.** A run's worker reports its own result with `report_result`, or `.ensemble/result.json` when its agent has no MCP ([30 §9](30_ENGINES.md#9-the-workers-report-and-evidence)). The computer validates it as a `StepReport` (`node/report.ts`) and keeps it on its local job. `complete` sends it as `report` (protocol 6). `capabilities.reports` 2 says its `StepReport` takes the current format (`partial`, `uncertain` and `stopped` outcomes, evidence `strength`, `remaining`, `ownerDecision`, `provenance`); a plan step's packet for a computer without it asks only for the first format ([35 §6.2](35_ENSEMBLE_NODE.md#62-plans-and-missions)), and a review's checks from it count as strength `A`. The local runtime of the CLI and the desktop app reports it (`deviceCapabilities` in `remote/loop.ts`).

The server checks the shape again, redacts it and keeps it on the job (`workspace_jobs.report`); an invalid report is dropped with a warning.

#### Check the work before the task is done

An assigned run (a task given to a coding agent, a node's session run, a plan step handed to one) is not done on its agent's word when it has checks. The claim carries `acceptance`: the commands the task's description, notes or page, or its node's plan step, say pass or are to be run in their acceptance criteria, when each is a test, lint, build or typecheck command written plainly inside the run's folder (`acceptanceChecksFor` and `isCheckCommand` in `workspace/acceptance-checks.ts`, [16 §9](16_CODE_TAB.md#9-the-agent-implementation-reference); never the brief's information sections; the folder a criterion names when it is there). A computer with `capabilities.runVerification` 1 runs them again when the agent says it is done, with the checks the agent reported, as it runs a Code tab turn's (the exit code decides; uncertain and not run apart; the run's folder and the agent's PATH and HOME). It holds each of the server's commands to `isCheckCommand` again first, runs a file only when it is in the run's folder right before it runs (at the real path it checked) and a package script only when the package.json where it runs has it (`checkCommandAt`), and unless the run is unattended asks its owner once on one card (tool `run checks`, relayed to the web like any question) before it runs them. It keeps the completion record on its run, holds its own task back the same way, and sends the record with `complete` as `completion` (`runCompletionOf`, scrubbed). Without `acceptance` from an older server, it reads the commands from its copy of the task, up to the brief's first information section.

The web keeps the record on its run and decides the task by it (`taskStatusAfter` in `workspace/completion.ts`, `finishDeviceJob`): passed, done when the run says to mark it done; failed, blocked with the failure as its question; uncertain or not run, finished, not verified (`waiting_approval`, Ready for review). The claim keeps the status it left the task in on the job's context (`taskStatusAtStart`), and the run's end moves the task only from that status (`settleTask`): one its owner set meanwhile stands, and the run keeps a `task_kept` event. A run from such a computer that had checks but brought no record back is not verified either; a check that came without a command stays the agent's word and decides nothing. A run without checks ends as before, and so does every run of a computer without the capability: it ships with the computer's release.

#### Receive files from a run

**Evidence.** Each file the worker attaches is uploaded before `complete`, while the run holds its lease (`evidence/upload.ts`, also during the run):

- `POST /api/devices/self/jobs/:id/evidence`, authenticated like progress: the device token and the job's lease in `x-ensemble-job-lease`. The body is the file's bytes (`application/octet-stream`). `x-ensemble-evidence` carries `EvidenceMeta` as base64url JSON: `{id, kind, name, size, sha256, mime?, caption?, requirementId?, local}`.
- The computer reads the file again from the run's evidence folder, under the same checks as when it was attached, and sends it only if it is unchanged. Text is redacted before it goes.
- The server checks it again: the size, the digest, credential names, and the type sniffed from the bytes (it never trusts the name or the computer). Text is redacted again. Then it stores the bytes where Files keeps uploads ([32 §5](32_FILES.md#evidence-from-agent-runs)), lists the file on the run's card in Ensemble Node and writes `evidence.upload` to the ledger. The same `id` again answers with the stored file.
- Answers: 201 (stored), 200 (already stored), 400 (bad description, size or digest), 413 (over 100 MB), 415 (type does not match the kind), 422 (credential file), 409 (lease, another run's id, or 100 files already), 404 (no such job).
- Every kind (`screenshot`, `image`, `video`, `trace`, `report`, `log`, `file`) is at most 100 MB (`evidenceLimit` in `evidence/limits.ts`).

#### Keep run evidence on the computer

**Off on this computer.** `ensemble evidence off` (`evidenceUpload` in `remote.json`, reported as `capabilities.evidenceUpload`) keeps the files here. Only their description goes up, with `local: true` and no bytes. The card shows them as "on this computer, not uploaded", and reading one answers 409. A server without the route (404) gets nothing more for that run.

#### Handle screenshots and recordings

**Captures** (protocol 7). What a run's browser and capture tools write is recorded as its evidence where it lies, with no attach step (`evidence/captures.ts`), and goes the same way. `EvidenceMeta` may also say:

| Field | Meaning |
| --- | --- |
| `held`, `holdReason` | Held for the owner's preview: like `local`, no bytes come with it; the server lists it held and shows its preview card ([35 §8.16](35_ENSEMBLE_NODE.md#816-browsing-and-capture)) |
| `variantOf`, `variant` | A video's `poster` or small `preview` image, sent after the video |
| `details` | What capture measured: `width`, `height`, `durationMs`, `fps`, `frames`, `codec` |

A server before protocol 7 gets no held file and none of these fields.

A node's tool answer (`NodeCaptureAnswer`) also gives each held screenshot of a screen what it shows (`shown`), for the server's check that the owner's own message asked for exactly it; the server then releases it with `evidence.request` instead of posting a card ([35 §8.16.5](35_ENSEMBLE_NODE.md#8165-your-screen)).

#### Files requested outside a run

**Upload ids.** A file the web asks for outside a run's lease goes to `POST /api/devices/self/evidence-uploads/:uploadId`, with the same headers and checks but no lease: the web makes the id (`evidence/grants.ts`, in Redis) for one device and account, and for one purpose: `new` (a node's tool call: files of that node operation, rows with no job, at most 100 per operation), `release` or `preview` (one file this computer keeps). 410 when nobody waits for it any more.

#### Preview, release or discard a held file

**Files kept here** (held, or upload off) are asked for with `evidence.request {id, evidenceId, action, uploadId?}` on the event stream, answered like a Code answer (`evidence/requests.ts`): `preview` sends the file under the upload id for its owner's eyes (the server keeps it five minutes in Redis, at most 32 MB); `release` sends it the same way and marks it released here (409 with evidence upload off); `discard` deletes it, its poster and preview, here.

The file is read again by the same rules as any upload: unchanged since it was recorded, no saved secret value in it, text redacted.

### 4.12 Worktrees for parallel work

An Ensemble Node mission may build in parallel in one repository ([35 §8.15](35_ENSEMBLE_NODE.md#815-parallel-work-in-one-repository)). Its runs' claims carry `mission` (optional; older servers leave it out):

| Field | Meaning |
| --- | --- |
| `id`, `step` | The mission and its step. Kept on the local job (`context.mission`) with the shared folder's path, which never leaves the computer. |
| `worktree` | `{name, branch?, detached?, reuse?}`: work in the git worktree `<workspace>/worktrees/<name>` of the shared folder, on `branch` (made from the folder's last commit, or taken as it is when it exists), or detached for a snapshot. `reuse`: a check of a build, in that build's worktree. |
| `port` | The development-server port the step holds; its packet names it. |
| `integrates` | An integration step's worktrees, removed after its run succeeds. |

- **Making one** (`prepareWorktree` in `workspace/worktrees.ts`, from `remote/accept.ts`). With Ensemble's own git (hooks off), like a run's separate copy ([24 §3](24_DESKTOP_SANDBOXING.md)). Only of a shared folder that is a git repository's own top folder, with a commit and a config that starts nothing. A folder shared as a repository gets a worktree instead of a fresh clone. The local job then works in place in the worktree, on its branch as it is (the web's branch, pull request and Git choice for this run do not move it), and may write the repository's own git folder, which every worktree shares, so its commits land. A check reuses the build's worktree as it is; a snapshot that is gone cannot be checked again. A continued run (a repair, a retest) stays in its run's folder.
- **When it cannot be made** (not a repository, no commit, a folder in the way), the run works in the folder itself. The ledger's `remote.claim` entry says why, and this computer's queue makes runs in one folder take turns.
- **Removing.** After an integration run succeeds, each worktree it brought in goes, only when clean and when nothing would be lost: a branch keeps its commits; a detached one must already be in the folder's history. Never forced. The rest stay for the person (`git worktree list` shows them).
- **Capability.** A computer that does this reports `capabilities.worktrees` 1. The web gives a parallel build on an older computer the folder itself, one step at a time, and its packet says to update Ensemble there. The new field and capability need no new protocol: an older computer ignores `mission`.
- **Folder claims.** Runs of one mission that meet in a folder outside their own take turns there without asking (`context.mission.id`; [24 §3](24_DESKTOP_SANDBOXING.md)).

## 5. Local execution and permissions

`planLocalJob` validates the hosted spec against shared folders, local settings, available engines and models, and code, sandbox and Git rules. Local conflict locks and budgets apply. A "trusted" flag from the server is not local trust.

### 5.1 Phone approvals

`acceptWebApprovals` (*Accept approvals from the web and phone*, `ensemble approvals`) is **on by default**. When on, the web's run settings apply and supported risky decisions can be confirmed remotely. When off, risky answers stay on the computer and web settings can only narrow local permissions.

The sandbox (off by default; [24 §1](24_DESKTOP_SANDBOXING.md#1-the-os-sandbox-is-off-by-default)) follows the same rule: the web's choice while the computer accepts web settings; otherwise the web can only turn it on, and the computer's own Settings → Agents → Sandbox by default decides (`planLocalJob`, then `sandboxFor`).

The computer checks its own pending decision and action hash; the first valid answer wins, and a timeout never allows.

A task from the web is limited in git only by the person's own choices: its Git choice (No limits by default), its branch (current, a new one by name, or an existing one), *Use my git sign-in* for private and SSH repositories (applied when the computer accepts web settings), and a pull request into any branch ([24 §5](24_DESKTOP_SANDBOXING.md#5-git-and-credentials)).

Pushes and `gh` use the computer's own sign-in; Ensemble puts no branch, push or merge rule of its own on it. Merging a pull request Ensemble opened waits for the person's Allow on Needs me unless the task said to merge when checks pass ([24 §5.1](24_DESKTOP_SANDBOXING.md#51-pull-requests)).

A web confirmation is an authenticated session action, not a device-verified signature over each decision.

### 5.2 Rate limits

Pairing, heartbeat and progress, file browsing, code, subscriptions and model calls have their own buckets in `lib/rate-limit.ts` and the relays. Account quotas and device/lease checks still apply.

## 6. Shared spaces

A run can belong to a shared space while running on a member's own computer. Members see permitted progress and results; execution decisions and file text belong to the person running it. Revocation, sharing access and the computer's switches are each checked ([29](29_SHARING.md#4-agent-runs-in-a-shared-space)).

## 7. What synchronizes

Assignments, bounded context and attachments, progress, decisions, results, usage and review metadata cross the protocol, plus model keys and the owner's skills as described in §4.2. So do the worker's report and the files it attaches, unless the computer keeps them (§4.11), and the bounded answers of a node's tool calls (§4.10).

The local database, arbitrary folder contents, the local ledger and other credentials do not.

## 8. Device lifetime and removal

Rename a computer from your account; its next heartbeat keeps the saved name. To end its remote access, revoke it on the web or unpair it locally. This stops remote work and turns, and removes the device token. Local work follows its own lifecycle. Losing the network alone does not revoke the computer.

A computer paired again is the same computer to the web when it is the same installation (`capabilities.installId`, kept in `remote.json` through unpairing); for pairings made before that, the newest computer with the same name and platform, or the only one on that platform (`devices/successor.ts`). Its earlier runs then show on it, open in Code and the file view, and run again there.

Packaged launchers set `ENSEMBLE_INSTALL_PATH`; on each heartbeat the runtime checks it, and once the executable has been missing on every check for 10 minutes it stops remote work, tries to revoke itself and drops the pairing even when the host is unreachable (`remote/installed.ts`, `remote/loop.ts`).

The wait is for package upgrades, which remove the launcher for a moment (Homebrew relinks `bin/ensemble`, Scoop swaps `current`); before it, an upgrade with the runner running unpaired the computer. The web's online dot can stay until the heartbeat window passes.

## 3. Lease, heartbeat and interruption

While runs are active the runtime keeps the computer awake, the lid closed included, so a task assigned from the web or a phone is not cut off by sleep; it lets the computer sleep once they finish ([DESKTOP §12](DESKTOP.md#12-keep-awake-while-ensemble-works)).

`devices/constants.ts` sets a **120-second lease** and a **90-second online window**; the computer heartbeats every 30 s (`remote/contract.ts`). A cloud run's lease is 14 days (`CLOUD_LEASE_MS`), renewed by each sync and never shortened by a heartbeat ([43](43_CLOUD_RUNS.md#data-and-protocol)). Heartbeats and progress extend only a held lease, and the scheduler sweeps expiry, so the interruption shown can lag the expiry by up to a minute.

Claims and writes are fenced by device and lease token: another device or a stale token cannot complete the job. A missed lease marks the attempt Interrupted, settles open run and decision state and keeps partial work. Sleep, app exit and network loss are interruptions, not completion.

The server cannot tell a computer that was switched off from one that only lost its connection, so the computer settles each run it held when it is back (`reconcile` in `remote/loop.ts`, `devices/recover.ts`, protocol 5):

| On the computer | What happens |
| --- | --- |
| The run kept going, or finished while the computer was cut off | **Reattach** (`POST …/reattach`): the same run gets a new lease and goes on; its open questions are asked on the web again; a finished run then reports. Nothing runs twice. |
| The run was cut off because Ensemble quit (a restart, a power cut, a crash) | **Carry on** (`POST …/resume`): a new run continues it in the same folder and the agent's own session, told why it stopped (`resume` on the claim; tagged *resumed n/2* on the web). |

A run is reattached or carried on only when its lease ran out (or the computer restarted before it did), the person has not stopped it, run it again or paused the agent, and only for the computer that ran it (or the same computer paired again, §8).

Carry-ons stop after `MAX_AUTO_RESUMES` (2) per task chain and are not made for a run interrupted more than 24 hours ago; the next interruption stays for Run again. Runs in a shared space and chat messages are never carried on by themselves. A run the web no longer wants stops on the computer.

After an outage of the server itself (no heartbeat from any computer for a lease period), leases that ran out meanwhile get one more lease period when it starts. The claim refuses past the person's concurrent-run limit, so a run that ends wakes their computers that have queued work, and each heartbeat also claims.

The event stream only wakes the computer; persisted job and lease state is authoritative. File and code relays use scoped Redis keys with short lifetimes; assistant turns on a subscription live in the API process's memory (`subscriptions/relay.ts`). Decision waits also poll the database, because a second API process does not share the in-memory bus.

## 10. Browser and capture on the computer

The local runtime has a browser broker (`apps/hub-api/src/browser/`) and a capture service (`apps/hub-api/src/capture/`).

Ensemble Node's device tools and a coding agent's run MCP server both call them ([35 §8.16](35_ENSEMBLE_NODE.md#816-browsing-and-capture)), through one tool layer: `runBrowserTool` and `runCaptureTool` validate a call and run it for one **operation** (a job attempt, or a node's tool operation), and `browserToolDefinitions()` and `captureToolDefinitions()` give each tool's JSON Schema.

The server never runs a browser.

The desktop app's sidecar and the CLI's runner configure both when the hub starts (`startCaptureRuntime` in `capture/runtime.ts`, from `index.ts` on the computer only): the owner's privacy rules (the values of their saved secrets, read again at most every 5 seconds, and this computer's site lists, below), the OS sandbox for apps (§10.2) and logging. A runner (not a short-lived admin runtime for a CLI command) also cleans up after a crashed runtime and starts the janitors.

When the runtime stops, every tab, app, display and recording ends.

### 10.1 Browser broker

| Setting | Value |
| --- | --- |
| Browser | Playwright's Chromium (`playwright-core`, pinned in hub-api). `ENSEMBLE_CHROMIUM` names one; else full Chromium before the headless shell (headless runs it as the real browser, which sites block far less), the revision Playwright expects in `<data>/playwright` or Playwright's own cache, else the newest other revision, else an installed Chrome (`browser/chromium.ts`) |
| How sites see it | As this computer's Chrome: no `--enable-automation`, Blink's `AutomationControlled` off, `navigator.webdriver` false, the user agent of its version without `HeadlessChrome`, and the computer's language (`Accept-Language`) and time zone (`browser/launch.ts`). An emulated device keeps its own user agent |
| Profiles | One persistent profile per name in `<data>/browser/<profile>` (default `default`): sign-ins stay between tasks. `private: true` opens a separate context for one operation, which can emulate a Playwright device. Names ending in `-signin` or `-clean` are the clean browsers' own folders (`browser/clean.ts`), never a profile |
| Session cookies | Chromium keeps only cookies with an expiry, and drops the rest when a profile's last page closes. The broker writes a profile's session cookies to `<data>/browser/<profile>/ensemble-session-cookies.json` (mode 0600) every 30 s, before its browser closes or restarts and before its last page closes, never from a browser with no page, and puts them back when the browser starts or opens a page again (`browser/session-cookies.ts`) |
| Window | Headless, unless a tab asks for one (`headed`) and the computer has a display (`DISPLAY` or `WAYLAND_DISPLAY` on Linux; always on macOS and Windows) |
| Leases | A tab belongs to the operation that opened it; any other gets `not_yours`. Each use renews its lease (10 minutes). The janitor (every 15 s) closes expired tabs, a profile's browser 5 minutes after its last tab, and a private context 30 s after. A held tab (`holdTab`: a sign-in waits on it) never expires, and when its page or browser closes without Ensemble closing it, it opens again under the same id at the page it showed, without a window (at most three times in ten minutes; `tabState` says `moving` meanwhile, and `whenTab` waits for it). A window a page opens (a payment or sign-in popup) is a tab of the same operation with `openedBy` its opener: the tool whose action opened it says so (`opened` in its result, with its tab, title and site; a click, a key or typing waits 300 ms for one), and it shares its opener's lease: using either renews both, and neither expires while one of them is held. The broker's `tabClosed` event says why each tab closed (`agent`, `lease`, `release`, `shutdown`, `page`) |

#### Open and interact with a browser tab

Tools: `browser_open` (http and https, or a page file by its full path, below), `browser_tabs` (with the windows its pages opened: `popup`, `openedBy`), `browser_close`, `browser_login_needed` (hand the tab to the owner to sign in or to pass a human check, `purpose`, below), `browser_login_check` (check a waiting sign-in now, as when the owner says they did it), `browser_snapshot` (the accessibility tree with `[ref=…]` references, cut at 24,000 characters by default), `browser_click`, `browser_type`, `browser_press`, `browser_wait` (a selector, a text, a URL glob or a time), `browser_screenshot` (the viewport by default, one element, the full page when asked, another viewport size), `browser_console`, `browser_network_errors`, `browser_record` (a video, or a Playwright trace; started with `url` instead of `tab`, it records a new blank tab and then opens the page in it, so the video shows the page opening: on a node this is three calls any computer answers, a blank tab, the recording, the page; with `seconds` it stops by itself after that long and returns the file in the same call, the node waiting it out and stopping it as any stop on an older computer), `browser_upload` and `browser_download`.

`browser_open` and `browser_snapshot` say when the page is a human check or blocks automated browsing (a visible captcha frame of reCAPTCHA, hCaptcha, Cloudflare, DataDome, PerimeterX or Arkose; "Robot or human?", "Are you a person or a robot?", Cloudflare's "Just a moment…", Google's unusual traffic, Amazon's robot check and its 503, Akamai's Access Denied, an ALTCHA page or one titled "Captcha"; `browser/human-check.ts`), with `humanCheck` in the result, so the work hands the tab to its owner or uses another source.

There is no script evaluation and no raw CDP, so no tool reads cookies or storage. An operation of work with the internet off (`loopbackOnly`) opens and loads only this computer's own addresses (localhost, 127.0.0.0/8, ::1); every other request of its tabs, and of capture's private tabs for it, is aborted.

**Page files.** A static page in a folder the work may read opens by its full path, `~/…` or a `file://` URL, in `browser_open`, `browser_view`, `browser_extract` and `capture_screenshot`, `capture_video` and `capture_check` (`url`), with no server to start and nothing to approve beyond the folder itself (`browser/local-pages.ts`). The folders are the operation's `localRoots`: a coding agent's run folder and the folders it was let into, for reading too (`evidence/capture-tools.ts`); for a node, the one folder its call was judged in (§4.10, [35 §8.16](35_ENSEMBLE_NODE.md#816-browsing-and-capture)). The page never opens as `file:`, since a `file:` page can load any other file (a frame of a key file shows in a screenshot) and list any folder, while an `http` page reaches no `file:` at all. Instead the page's own folder, with its subfolders and never the folders above it (the page's scripts can fetch whatever is served), is served to that operation's tabs from a one-off address of this computer, `http://<32 random hex>.localhost:<random port>/`, bound to 127.0.0.1, so addresses from that folder's top (`/assets/app.js`) work, and it stops when the operation's last tab closes (a close, an expired lease, the work's end). A page that loads files from a folder above its own (`../shared.css`) shows them missing. The server answers only `GET` and `HEAD` for its own host name and port (another `Host`, as with DNS rebinding or a guessed port, gets 404), and only a real file whose real path, links followed, stays in that folder: never a hidden file or folder (a dotfile, `.git`, `.env`), a key, certificate or credential file (`refusedPath`, `credentialPathReason`), Ensemble's data (`outsideRefusal`), a hard-linked file or one over 100 MB, and never a folder listing (a folder serves its `index.html` or nothing). Each file is opened without following a link and checked again against its path, so a link swapped in meanwhile is caught: on Linux by the opened descriptor's own path; on macOS and Windows, where Node cannot read it, by the file's identity before and after the open, which a link swapped in and back again between those checks escapes (the race needs something writing in the served folder at that moment). Answers carry `Cache-Control: no-store`, `Referrer-Policy: no-referrer` (the address is never sent to other sites) and `Cross-Origin-Resource-Policy: same-origin`. Opening a page outside the folders, through a link that leads out, with `..`, a hidden or key file, or a folder without an `index.html` is refused with what to do instead. The work reads the page's own `file://` URL wherever it would see the address (a tab, a screenshot's `url`, network errors). The owner's privacy rules apply as to any page: a page file showing a saved secret or key is held for preview, and `localhost` among the never-captured sites covers page files. The address is this computer's own, so work with the internet off opens page files too, and cookie banners are not closed on them.

Recordings a closing tab finishes (a close, the work's end, an expired lease) are kept, held as they were watched, for the work to take (`takeFinished`).

#### Read websites and shop with browser tools

Every browser tool's input is read the way the agent plainly meant it before it is checked (`parseLeniently`, [11 §4](11_HOW_THE_ASSISTANT_WORKS.md#4-tool-contract-and-execution)): for a tool that only reads, `seconds` for `timeoutMs`, a tab by its number, a key it does not take left out and named in the result (`inputRead`); a tool that acts (a click, typing, opening a page) gets only plain key aliases, and anything else is refused with what it accepts. A tool that only reads a tab (`browser_snapshot`, `browser_screenshot`, `browser_extract`, `browser_wait`, `browser_console`, `browser_network_errors`, `browser_login_check`) given a tab that is gone reads the tab the work used last, and says so; a tool that acts on a tab never guesses one.

**Web tools** (`browser/web.ts`, `browser/shop/`): one call each for what a small model would otherwise do in several. `browser_view`, `browser_fetch` and `browser_extract` with a `url` are judged like `browser_open` (public pages open without asking); `browser_shop` asks only for a shop named by an address on this computer's network; `browser_flights`, which opens only the public flight sites, asks once for all of them ("Google Flights, ixigo and Kayak") where the owner asks before browsing. A page file in `browser_view` or `browser_extract` is never read again in a clean browser and takes no `location`; `browser_fetch` takes web addresses only.

##### View a website

Opens the page in a tab, closes banners, sets the place when given (Amazon's ZIP; the browser's geolocation), takes a screenshot (of what `focus` names, else the top of the page) and returns its text as Markdown (6,000 characters). A site that refuses the browser (an HTTP/2 or connection error, a short 403 or 429, "Access Denied", a page that stays empty) is read once more in a clean browser: `mode: "clean"`, read-only, no tab. A human check keeps its tab (`humanCheck: true`) for `browser_login_needed`

Request: `browser_view {url, focus?, fullPage?, location?, name?}`.

##### Capture a focused screenshot

Closes consent banners first. `focus` ("the stock chart", "price table", "search results") is found, scrolled into view below a fixed header and captured with a 16-pixel margin (`focusFound`, `focusOn`); one that scrolls inside a box of its own or sits outside the page is scrolled into view by its box (`placeForShot` in `browser/focus.ts`), and a clip with no area is the visible page instead

Request: `browser_screenshot {focus?}`.

##### Fetch a file

Downloads a file with the browser's cookies (`context.request`, at most 10 redirects): up to 100 MB, its type sniffed from its bytes. PDF, Markdown, text, CSV and JSON are kept as a report, images as images, videos as videos, anything else as a file. A busy server (408, 425, 5xx, a dropped connection or a time-out) is asked up to three times. A web page is not saved: its text comes back instead (`page: true`, read as `browser_extract` reads it, secrets hidden), with a note to fetch the file's own link

Request: `browser_fetch {url, name?, tab?}`.

##### Save a browser download

Saves a download into the evidence folder: the one clicking `ref` starts, else the latest the tab started (waiting for one if needed). When the tab shows a PDF (Chromium's viewer) or another file instead of downloading it, that file is fetched as `browser_fetch` does

Request: `browser_download {tab, ref?, timeoutMs?}`.

##### Extract page text

The page's main content as Markdown (headings, lists, tables as Markdown tables, links without tracking parameters), its JSON-LD and microdata products (`Product`, `Offer`, `AggregateOffer`, `ItemList`) and the prices it shows (`browser/extract.ts` on `browser/html.ts`, a small HTML reader with CSS selectors)

Request: `browser_extract {tab? \| url?, focus?, maxChars? = 12,000}`.

##### Set the browser location

Resolves "Wisconsin", "Madison, WI", "53703", "US", "India" and world cities, "London" and "Paris, France" (`browser/location.ts`).

- A US state is its capital's ZIP, about 45 US cities their own, a ZIP its state, and two letters a US state first.
- Countries resolve by name.
- About 80 major cities outside the US resolve as their country, with their own coordinates and time zone (`WORLD_CITIES`; the result names the time zone). US places come first: "Paris, TX" is Texas.
- A city in a named country that is not known here ("Leeds, England") takes the country's coordinates, and says so.
- A place it does not know is refused with what to give instead, and says a place is optional: without it, read the page as it is and answer, and mention the place only if it changed the answer (eval-v2 finding 21).

It sets the browser's geolocation, and on Amazon its "Deliver to" ZIP (its dialog, else the endpoint the dialog calls; read back from the header), on Best Buy its US site

Request: `browser_set_location {location, site?, tab?}`.

##### Compare products across stores

Searches each store (default Amazon, Walmart, Target, Best Buy, Costco; in India Amazon.in, Flipkart and Croma; recipes also for Newegg, eBay, GameStop, B&H; any other shop by its domain or an address with `{query}`), three at once, each in its own tab: cleaned, the place set where the store takes one (Amazon's "Deliver to" ZIP; Target's `GuestLocation` cookie, so it ships to the ZIP asked; a US place is always set: New York 10001 when none is given), offers read (the recipe's cards, else JSON-LD, else prices beside product links; Indian prices in lakhs such as ₹1,24,199 read whole), and the place each store's page shows ("Deliver to Madison 53703", "Ship to 53703", "Delivering to Bengaluru 560076", Croma's "Pincode Mumbai, 400049"), with a note where it could not be set (Walmart keeps its own).

A store is searched for the query without the words that only say what to leave out ("standalone", "alone", "only", "no bundle", "not a bundle"). Offers are ranked by whether each is the product asked for (`browser/shop/match.ts`), and each says so: `match`, `close` (nothing contradicts it, but its title does not say everything asked, or it is refurbished, or a bundle nobody ruled out) or `other`, with why ("CFI-2116A01Y: the Slim with a disc drive", "E Chassis, Disc Edition: the Slim with a disc drive", "a bundle (Fortnite Bundle)"):

- For a product family it knows (the PS5: "PS5", "PlayStation 5", "PlayStation®5"), the model and the disc drive come from the title's model number (CFI-1xxx the 2020 model, 2xxx the Slim, 7xxx the Pro; A with a disc drive, B digital), its chassis (A to C the 2020 model, D to F the Slim) or its words ("Slim", "Disc Edition", "Standard", "Digital Edition"). A listing whose model or drive differs from the one asked is `other`; a bundle (a "Bundle" or "Combo", "+ a game", an extra controller; never the pre-installed Astro's Playroom) is `other` when the owner said not a bundle ("PlayStation 5 Slim with 2 Games" and a "… Pack" are bundles, not accessories). A tier the owner did not name (the Pro of "PS5 console") is `close`. Accessories and other devices (a stand, skin, cover, controller, disc drive, VR2, Portal, games, memberships, anything "for" the product) and look-alikes (retro consoles with built-in games) are left out.
- Any other product is matched by its words (and what stores write for them: "ps5" for "PlayStation 5"), accessories, refurbished and sponsored results after it. A word of one or two letters and a number count whole ("Series X" is not "Series S", "iPhone 15" not "150"; a size counts with its unit, "128 GB" or "128GB"), and a title that adds a tier the owner did not name (Pro, Plus, Max, Mini, Ultra, Lite, S, X, SE, FE, XL) is `close`, never the match.

When none of a store's listings is a `match` and the query names more than the product (a family it knows: its plain name, "PS5 console"; else the query without "disc", "digital", "standard", "edition" or "version"), the same tab searches the store's own site once more for that, waits for its tiles and reads them; the offers of both searches are ranked together, the page shown is the one whose best listing fits better, and `searched` lists both once the second was read (a second search that showed a human check or did not load is said in the note, not listed). A store whose search refused this browser or failed ("Something went wrong") is `blocked` first, never "no such product". A store whose listings were read but none is a `match` or `close` could not be confirmed there: `no_results` with the closest listings, each with why it is not the product, and "Couldn't confirm a PS5 Slim with a disc drive, not a bundle at Amazon (amazon.in): none of the 16 listings read is it (16 accessories or other devices); the closest are given".

Stock is the card's own words ("Currently unavailable", "Only few left"), and the summary says "listed, no out-of-stock mark" for a listing without any. A store whose page asks for a delivery pincode (Croma's "Update pincode", "Not Available at pincode …") says stock depends on the pincode, since none is set (look only): "Stock depends on your pincode (shown without yours: “Not Available at pincode Mumbai, 400049”)", never "out of stock".

One screenshot each, from the first product down once the grid's pictures have loaded; none of a human check, and none of a grid that never filled in.

Status per store: `ok`, `human_check` (its tab kept for the owner's card; a check that appears after the page, such as a press-and-hold once the search is refused, counts too), `blocked` (the page, or its search service, refused the browser and a clean browser got no further), `no_results` (what it listed instead, or 3,000 characters of its text when no listing could be read) or `error`. At most 150 seconds

Request: `browser_shop {query, stores?, location?, max? = 3}`.

##### Look up flights

One-way fares for a route and a day, look only (`browser/flights/`). `from` and `to` are airport codes or cities (about 45 cities have their airport's code: Bengaluru BLR, Delhi DEL, Mumbai BOM, London LHR…), `date` a day ("2026-12-04", "4 December 2026", "Dec 4"; a day without a year is the next one). The day is judged by this computer's own date, its owner's, not UTC's: one that has passed, one more than a year ahead, a year outside 2000 to 2100, or a phrase such as "next Friday" is refused, so the node works it out from today's date. Each site opens its own search link for that day in a tab of its own (`FLIGHT_SOURCES` in `flights/parse.ts`): Google Flights' query link (`/travel/flights?q=Flights to DEL from BLR on 2026-12-04 oneway`, in rupees between Indian airports) and ixigo's results link together, then Kayak's only while neither gave fares. No form is filled; the one control chosen on a page is ixigo's own sort by price, which its link cannot ask for, and only once its own fields show the route and the day and the buy guard lets it (`safeSort`: a sort by price, never "Book" or a price lock).

A page is read until its fare list stops growing (Google Flights at most 15 seconds, the others 25; the call at most 120): Google Flights' fares from each result's label (price, stops, airline, both times with their day, duration), any other site's from its tiles' text (an airline, two times, a duration and a price since the price before; filters and a strip of other days' prices are not flights). The route and the day are the site's own search fields, never words elsewhere on the page: Google Flights' query fields ("Where from? Bengaluru BLR", "Where to? New Delhi DEL", the Departure field), ixigo's origin, destination and departure-date fields, Kayak's title ("BLR to DEL, 4/12"); a page without them is `unconfirmed` and its fares are not used. A site is skipped, with why, when it shows a human check, an error page (HTTP 400 or above, "Page not found"), another route or day in its own fields (or Google results of another day), a sign-in wall, no own fields, or no fares in time. A skipped site gives no fares and no link, and no screenshot is ever taken; every tab is closed once read. The cheapest fares of the sites that answered come first, `max` of them (default 5), each with its site and link, all in one currency: rupees between Indian airports, else the one most fares are in. Fares in another currency are listed apart and never ranked against those, since no conversion is known; the same flight on two sites counts once, at its lower fare in the same currency.

`browser_shop` refuses a search for flights (flight words with a trip in them: two places, "flights from" or "to", a route such as BLR to DEL; or a flight site among its stores; never "flight jacket" or "flight simulator") and names `browser_flights`; the server refuses it too, for a computer of any version. A computer reports `capabilities.browser: 4` for `browser_flights`.

Request: `browser_flights {from, to, date, adults? = 1, cabin? = economy, max? = 5}`.

##### Search the web

`web_search`, `web_read` and `web_map` are Ensemble's web search and reading, a beta off unless the owner turns it on in Node's Settings › Browsing (`node.ensembleWeb`; [35 §5.6](35_ENSEMBLE_NODE.md#56-memory-skills-and-your-workspace)). Off, no node is offered them, and the Hub's chat sends no `web.request`. The setting is Ensemble Node's: only a node's coding run (its sessions, its plan's steps) follows it. Such a run's job carries the node's owner's setting (`ensembleWeb` on the spec, `devices/routes.ts`); off, the computer leaves the three out of the run's tools (`/api/engine/tools`) and refuses them at `/api/engine/tool` (`webOff` in `routes/engine.ts`), so the coding agent searches with its own tools under the run's rules; Ensemble's own agent leaves out its `web_search` and `fetch_url` too (`toolSpecs` in `workspace/tools.ts`). A node's run made on the runtime that runs it (a desktop runtime, with no claim) carries `webOff` from when it is made (`nodeWebOff` in `workspace/assign.ts`). Any other run (the Hub's, Code's) carries no `ensembleWeb` and keeps them all. An older computer ignores the field and keeps them, as before.

`web_search` searches the web in this computer's browser (`browser/search`). It needs no key, costs Ensemble nothing, and works for any agent. Each engine's page opens in Ensemble's own `search` profile, which no tool call may open or sign in to and which reaches only the public web (see Read pages below), and is read from its HTML (`engines.ts`). The engines are DuckDuckGo (its html page, then its lite page) and Mojeek, in that order. Google, Yahoo and Bing are not asked: their terms forbid automated queries or scraping.

Keyless sources made for programs come first where they cover the search (`browser/search/sources.ts`), asked from this computer under the name Ensemble-Research with its address, each at its own pace (`research/http.ts`):

- A search on `news.ycombinator.com` asks Hacker News's search (Algolia's API: each story's discussion link, points, comments and date; `freshness` as its date filter).
- One on `github.com` asks GitHub's repository search (`freshness` as `pushed:>`), with no token unless one is configured for Ensemble (`ENSEMBLE_GITHUB_TOKEN`; a `GITHUB_TOKEN` in the owner's shell is never sent).
- One on `arxiv.org` asks arXiv's API, one request every 3 seconds (`freshness`: newest first, kept to the time asked by each paper's date).
- One on a `wikipedia.org` site asks Wikipedia's search API, one request at a time, in the site's language (`de.wikipedia.org`), else the market's. It has no date filter, and the answer says so when `freshness` is asked.
- One on `stackoverflow.com`, another Stack Exchange site (`unix.stackexchange.com`, `superuser.com`, `serverfault.com`, `askubuntu.com`, `mathoverflow.net`) asks the Stack Exchange API on that site, one request a second, with no key (`freshness` as its `fromdate`). Each question comes with its votes, its answers, whether one is accepted and its tags. When the API asks for a wait (`backoff`), or refuses (its `error_message`, such as its daily limit for a keyless caller), it is not asked again until then, and the answer says why.
- One on `developer.mozilla.org` asks MDN's own search, in the market's language where MDN has it (`fr`, `de`, `ja`…), else English. It has no date filter.
- One on `npmjs.com` asks npm's registry search: each package's version, description and weekly downloads, kept to the time asked by its last release.
- One on `pypi.org` looks the words up as project names (PyPI has no search API): the words joined (`python dateutil` is `python-dateutil`), then each telling word, three at most. A longer question looks up nothing. Kept to the time asked by each project's newest release.
- `site:` written in the query counts as `sites` does.
- When they cover every site asked and find something, no engine is asked.
- On no site, Wikipedia, Stack Overflow and MDN also answer when the engines give fewer than three results about the query (none answering, each paused or checking). They are asked at the same time, and their results come in that order whichever answers first.
- The owner's sites never captured: no result from one is given, and no source that reads one is asked (its site or its API's host: Algolia's copy of Hacker News counts as `news.ycombinator.com`); the answer says it was not asked.
- Marginalia is not used: its public key is for experiments and its data is licensed for non-commercial use.

When no engine or source can answer, the answer says search is not available on this computer for now, and to read the sources for the question with `web_read`, use the agent's own web search, or a search service with a key ([Your own search service](#your-own-search-service)). When no search service was asked, it adds that the owner can give this computer's search one with `ensemble search set`.

##### How the engines are asked

The first engine that is not paused answers. Its results count when they are about the query: two of its words in the title or snippet, or, for a `site:` query, the site (deep research's `aboutQuery`). With fewer than three such results, a check, an empty page or an error, the next engine is asked, two at most per search, all within 25 seconds (inside the Hub's 30-second wait). DuckDuckGo's second page is asked only when its first could not be read. Each result has its title, its link out of the engine's redirect (tracking parameters and fragment removed), its site, its snippet and its date when the engine shows one. The answer says how each engine and source answered, in plain words the model can quote (“DuckDuckGo showed its anomaly page; it is not asked again until 14:20 (this computer's time)”, “Mojeek was not asked: it was asked a moment ago (one search every 10 seconds)”), and asks the model to give that reason, nothing more, if it tells its owner why.

A computer that searches a lot is soon refused by every engine, so the engines are asked sparingly. Their state is kept in `<data>/web/engines.json` across restarts:

- The same search within 15 minutes is answered from a cache of 500 searches, which keeps every result whatever `max` asked.
- So is a search in the same family, when in no doubt. The same filters and market are needed, and at least 60% of its telling words (two at least) in a recent search. Words keep their symbols, and one-letter words stay (“c++”, “c#”, “node.js”, “2”).
  - Both must have the same marks (`sameMarks`): numbers and versions, words with symbols, negations (not, no, without, never), opposites (ascending and descending, min and max, best and worst, before and after…) and tiers (pro, plus, mini, ultra, lite, se…).
  - Every word of the new search must be in the results reused, three of which are about it (`aboutQuery`).
  - “British Museum opening times Monday” takes the results of “British Museum opening hours”. These are asked afresh: “iPhone 16 price” after “iPhone 15 price”, “… 15 Pro” after “… 15”, “descending” after “ascending”, “c#” after “c++”, “not safe” after “safe”, “British Museum Elgin marbles”.
  - A search waiting its turn for an engine checks again when its turn comes, so a model's rewordings sent at once ask once.
- One engine is asked at most every 10 seconds and 20 times an hour, and all engines together 60 times an hour. Parallel searches take their turn per engine (`reserve`), so none skips the pace or the budget. The wait for a turn never runs past the search's time, and a turn that comes too late asks nothing and counts nothing.
- A check is never passed, waited out or clicked: DuckDuckGo's anomaly page, Mojeek's ALTCHA page, a captcha the broker sees, a refusal. The engine pauses 30 minutes, doubling with each check in a row up to 6 hours. An answer ends the run of checks, and so does a quiet stretch: a check that comes 6 hours or more after the last pause ended pauses 30 minutes again (`STRIKES_DECAY_MS`). A page that only repeats the query (a search for "captcha" that finds nothing) is not a check: the page's own words are read without the query, never its markup.
- A page with results the parser does not know is `parser_stale`, never read as "no results".
- `ensemble search status` shows each engine's state on this computer (`engineReport`, from the same file): answering, or paused until when, why and after how many checks in a row, and its searches and checks over the last 7 days (one row per day, `REPORT_DAYS`), so normal use can be told apart from a computer that searches a lot. Only counts and the pause's reason are kept, never a query.

Request: `web_search {query, freshness? (day, week, month), sites?, market?, max? = 8}`.

##### Your own search service

The owner can bring a search service of their own (`browser/search/services.ts`): a Brave Search API key (its free plan is enough for most people) or the address of their own SearXNG, set with `ensemble search set brave` or `ensemble search set searxng <address>` ([26](26_CLI.md)). Each is asked before the engines, which show checks to a computer that searches a lot, unless the keyless sources for the sites asked already answered; the requests are the server's own (`research/keyed-search.ts`), Brave's key only in its header and a SearXNG's user name and password only in a Basic header. A service that refuses its key or is over its limit rests a while and the answer says so. They are kept in `search-services.json` in Ensemble's data folder (mode 0600), each value encrypted with this computer's local key; no run reads the file (`workspace/data-denies.ts`), nothing is sent to the web, and `ensemble search` and `ensemble doctor` show only each one's name and a hint (the key's first and last characters, the SearXNG's host). `BRAVE_SEARCH_API_KEY` and `SEARXNG_URL` in the runtime's environment count too when none is saved. The routes (`/api/search-services`, `routes/search-services.ts`) answer only on the owner's own computer; each change is in the ledger (`search.service.save`, `search.service.remove`) with the service's name, never its value. `ensemble search test` runs one search on each.

##### Read pages and map a site

`web_read` reads public pages into clean Markdown on this computer (`browser/read`). It follows Firecrawl's method without running its service:

- **A plain fetch first,** through save-file.ts's guards under Ensemble's own name (`EnsembleReader`). Every hop's address is checked as it connects, and every redirect hop against the owner's never-captured sites. This computer's browser reads the page instead when the site refuses the fetch (401, 403, 429, 451, 503, slow or unreachable) or the fetch gives under 400 characters of text, or a page that asks for JavaScript.
- **The browser only on the public web.** It uses Ensemble's `search` profile, whose Chromium sends all of its network through a proxy of its own on 127.0.0.1 (`browser/public-proxy.ts`), this computer's addresses included (`<-loopback>`). The proxy resolves each name itself and connects only when every address is public, to the address it checked; anything on this computer or its network (private, loopback, link-local, `localhost`, `.local`, `.internal`, IPv6 forms of them) is refused. So no redirect hop, subresource, popup, WebSocket, worker or name that resolves differently the second time reaches it. HTTPS goes through as a tunnel, so sites see Chromium's own connection. WebRTC outside the proxy is off, service workers are blocked and a popup closes at once. A page whose final address is not public is not read. There is no clean-browser fallback, which has no such guard. A check in the browser is never passed: the page is named as not read. A page its scripts are still filling is read again, three times at most, and secrets are hidden as in `browser_extract`.
- **Links that do not read as pages** are rewritten first (Firecrawl's `rewriteUrl`). A Google Doc or Slides deck goes to its HTML export, a Sheet to its HTML table with its tab, a Drive file to its download. Published ones (`/d/e/`) stay as they are.
- **Markdown** comes from `browser/extract.ts`, with the page's furniture left out: its navigation, header, footer, cookie and ad blocks as for `browser_extract`. Blocks named by their whole class or id as a sidebar, share or social bar, menu, breadcrumbs, widget, modal, pop-up or language selector are left out too (Firecrawl's `excludeNonMainTags`); `#main` always stays. With `focus`, the part about it comes with the main text, and `maxChars` holds for the browser path too.
- **Metadata:** title, description, language, canonical link, site name, type, image, published and modified times, author. With `links`, the page's links too: absolute, without tracking parameters or fragments, 200 at most.
- **PDFs** are read as text through the file reader. A PDF with no text fails with its reason.
- **Batches:** up to 10 pages, three at once, one site's pages a second apart, 45 seconds in all. A page not read says why. These are never read: a site the owner never wants captured, Ensemble itself, an address on this computer or its network, and any web page in work with the internet off.

`web_map` lists a site's pages. It reads the site's sitemaps (robots.txt's, else `/sitemap.xml`; `.gz` sitemaps unpacked, at most 20 MB; a sitemap index's sitemaps, five at most), else the links of the page given and of those pages, two levels deep, a second apart. Only what robots.txt allows every crawler (`User-agent: *`) is listed. The longest rule wins and Allow wins a tie. Wildcards are matched in linear time (`robotsMatch`), never by a regular expression a site's rule could make backtrack, with at most 500 rules of each kind and 512 characters a rule. Paths and rules are compared as RFC 9309 says (`robotsPath`): `/%7Ejoe` is `/~joe`, `%e3` is `%E3`, and an encoded reserved character such as `%2F` stays encoded. It lists only the site's own pages, each checked against the never-captured sites, 100 at most, and optionally only addresses holding `search`.

Requests: `web_read {url? | urls? (up to 10), focus?, maxChars? = 12,000, links?}`, `web_map {url, search?, max? = 100}`.

A Hub chat reaches the same three tools through `web.request` (`capabilities.web` 1, `device-tools/web-request.ts`): `{id, name: web_search | web_read | web_map, input}`, answered once with the tool's result, run in operation `web:chat`. The Hub asks only the acting person's own computer (docs/11). Any other name is refused (400). The computer's policy judges each request as it does a node's call (`webToolScope`, `decide`): public pages pass, unless the owner asks before browsing; then, or for an address on this computer's network, the request is declined (428), since a chat cannot ask there, and the Hub uses its own search. Each request is in the ledger (`web.request.run`, `web.request.declined`) with its tool and target, never its output. The browser starts when first needed; a computer without one says so (503).

##### Read interactive controls

Only controls with their refs (links with where they go), headings, landmarks and short texts, at most 8,000 characters

Request: `browser_snapshot {mode: "interactive"}`.

##### Find on the page, choose an option, wait a text away

`browser_find` gives only the snapshot lines that contain every word of `query` (any case), each with its ref and the element it sits in (`browser/find.ts`): a price, a product name or a button without the whole tree. `browser_select_option` chooses options of a `<select>` by label, else value (`capabilities.browser` 3; a custom dropdown is clicked open instead). `browser_wait {textGone}` waits until a text is no longer shown (a loading message), as `text` with `state: "hidden"`, which a node sends that way to a computer of any version.

Request: `browser_find {tab, query, max?}`, `browser_select_option {tab, ref, values}`, `browser_wait {tab, textGone}`.

##### Clicks that buy

No agent buys, pays, books, rents, donates, takes a paid subscription or adds to a cart through the browser tools (`browser/risky.ts`). A control counts by its role and accessible name: a button, link, menu item or submit input named "Place your order", "Pay now", "Pay ₹54,990", "Proceed to checkout", "Continue to payment", "Make payment", "Add to cart", "Buy now", "Book now", "Rent now", "Donate $10", "Subscribe for $9.99/month", "Start free trial", a paid fare lock ("Lock Price @₹519"), the same in German, Spanish, French, Italian, Portuguese and Hindi ("Jetzt kaufen", "Jetzt bestellen", "Zahlungspflichtig bestellen", "Comprar ahora", "अभी खरीदें"), or a button whose name starts with buy, purchase, pay, book, reserve, rent, order or donate, or the same verb in German, Spanish, Portuguese, French or Italian ("Kaufen", "Bestellen", "Pagar", "Comprar", "Finalizar pedido", "Payer", "Acquista", "Reservar"). Not a purchase: a link to a product or offer ("Buy PS5 games", "Check out our deals"), a card or heading that mentions "Add to Cart", "Track order", "Order history", "Pay later options", "Buy now, pay later" (a way to pay shown beside a product), "Book a demo", a newsletter's "Subscribe". On a checkout, cart, payment or booking page an unnamed button is refused too, since it cannot be told apart, and an element with no role of its own (a clickable `<div onclick>`) is judged by its words as a button (`moneyClickAt`).

- **`browser_click`:** the computer reads the accessible name of the element and of the control it sits in (an icon in a button): `aria-labelledby`, `aria-label`, a field's label, its text with its images' `alt`, its title (`accessibleLabel` in `browser/broker.ts`, read in the page so the agent's refs stay valid).
- **`browser_type {submit: true}` and `browser_press` Enter or Space:** the focused element (or the field typed into) and every submit control of its form are checked the same way (`enterTargets`).
- **Fail closed:** a target that cannot be read is not pressed ("What this would press could not be read"); a tab that is gone, another work's or paused keeps its own error.
- **On the node's side, for a computer of any version:** a click is judged on the latest snapshot of that tab the node read (or one read for it), kept per node, computer and tab and dropped after any action on the tab; a `ref` the snapshot does not show is refused; `submit` in a form with a buying control is refused; and Enter or Space on a computer before `capabilities.browser` 3 (which cannot check focus itself) is refused while the page shows a buying control.

The refusal says to report the item, price and total, and that the owner does it themselves in a `live_view` takeover. Not covered: desktop control clicking a buy button by its position on the screen.

#### Consent banners and page overlays

Page hygiene (`browser/hygiene.ts`) runs after `browser_open` (unless `clean: false`), in every web tool, and before a screenshot (consent only, so a dialog the work opened stays): the buttons of OneTrust, Cookiebot, TrustArc (also in its frame), Quantcast, Didomi, Usercentrics (its shadow DOM), Sourcepoint (its frame), Google's Funding Choices and a dozen more; Google's and Yahoo's consent pages; Amazon's "Deliver to …" toaster; then, in dialogs and fixed overlays, a button whose whole text is an accept word inside a consent banner or a close word ("No thanks", "×").

Never a button that buys, subscribes, signs up or in, downloads or asks for notifications or a location. At most 2.5 seconds; the answer says what it closed. Pages at this computer's own addresses are apps under test and are left as they are.

#### Read a page in a clean browser

The clean browser for read-only views (`browser/clean-view.ts`) is a `CleanBrowser` with its own profile beside each work profile, `<data>/browser/<profile>-clean` (agents cannot open profiles ending in `-clean` or `-signin`), kept warm three minutes after its last read.

It only navigates, takes a screenshot and reads the HTML through the DOM domain; its screenshot is evidence like any capture, held when its text shows a saved secret or the site is preview-first. Work with the internet off never uses it.

A computer reports `capabilities.browser: 2` for these tools (4 for `browser_flights`, 5 for `web_search`, 6 for `web_read` and `web_map`); the server tells a node to update Ensemble on an older one.

#### Control what captures may show

What a capture never shows:

- Password, one-time-code and card fields, and elements marked `data-ensemble-sensitive`, are masked in screenshots, in every frame of the page (`SENSITIVE_SELECTOR`), and their values are hidden in snapshots, also when a placeholder puts the value on a line of its own.
- The owner's saved secret values (as written, and as escaped inside a quoted snapshot value) and key-shaped strings are hidden in snapshots, titles and console text. A screenshot, video or trace of a page that shows one comes back `held: true` with the reason: the owner previews it before it is sent.
- Page addresses and titles in tool results and the live view have secret query values (`?token=`, `code=` and the like), saved secrets and key shapes hidden.
- Sites the owner marks never captured are refused for screenshots, snapshots, reads (`browser_extract`, `browser_fetch`) and the live view, and a read's refusal tells the agent not to read the site any other way (no archive or third-party copy) and to tell its owner; a video that reaches one records none of its frames and is held. Sites marked preview-first are held. The two lists are this computer's own (`captureSites` in `remote.json`: `ensemble capture sites`, [26](26_CLI.md)); a site is a host, covering its subdomains, or an exact origin.
- `browser_type` refuses a saved secret value. Uploads take only regular files with one name from the operation's evidence folder or folders the caller allows, never credential files (`.env*`, keys, certificates) or files containing a saved secret, up to 50 MB; the file is read by descriptor and checked again after opening. Downloads go into the evidence folder, up to 100 MB.
- A trace records every page of its browser, so it starts only when every page there is this work's and none is in a sign-in. A trace of the shared profile has screenshots only, no page source or network data; a private tab's trace has both, and is held when a page shows a filled password, code or card field.

#### Privacy while signing in or taking control

**Sensitive tabs.** `markSensitive(tab, on)` is for a sign-in or a takeover, not for agents. While on, the tab refuses snapshots, screenshots, recordings, console and network reads and every action; `browser_wait` for a URL still works. A video drops its frames, a trace of its browser (whichever tab started it) is stopped and deleted, and console and network entries are not kept.

#### Watch a run’s browser activity

**Live view.** An operation's `onLiveFrame` receives a small JPEG of its most recently used tab about every 3 s (masked, quality lowered to keep it near 60 KB). It pauses, saying why, for a sensitive tab, a site the owner marked and a page that shows a secret. The broker keeps no frame.

For a run from the web, the remote loop sends each frame to `ROUTES.liveFrame` under the hosted job and its lease (`remote/live.ts`; protocol 7, at most about 220 KB); a run started here, and a node's own browsing, have no live view ([35 §8.16](35_ENSEMBLE_NODE.md#816-browsing-and-capture)).

#### Sign in or pass a human check

**Sign-ins** (design B11, [35 §8.16.1](35_ENSEMBLE_NODE.md#8161-signing-in); `logins/`).

After `browser_open`, a click, a key press or a submitted `browser_type`, the tool layer asks `checkForLogin` whether the page wants the owner's account (`logins/detect.ts`: one password field that is not a new-password form, a sign-in address with a user name or code field, a 401, or a known identity provider).

On another site in the shared profile it raises a sign-in at once; on this computer's own addresses, in a private tab, or for a site already answered for this work it only adds a hint.

`browser_login_needed {tab, origin?, purpose?, signedIn?, reason?}` raises one on purpose: `purpose` is `sign_in` (default) or `human_check`, and a page that shows a human check (`browser/human-check.ts`) with no sign-in form on it is raised as `human_check` whatever was asked. A raised sign-in (`logins/requests.ts`) marks the tab sensitive, holds it (two hours at most; above: a crash or a closed window opens it again rather than ending the sign-in, and only a tab that is gone ends it), brings a window already on the screen to the front, and puts `login` (with its `purpose`) in the tool's result: a node's answer carries it (`NodeCaptureAnswer.login`) and the server raises the card; a run's call waits in `awaitRunLogin` (`logins/run.ts`) after telling the server (`ROUTES.runLogin`, protocol 8), or asking on Needs me when no card is raised (withdrawn when the sign-in is seen done).

#### How a sign-in is checked

**Seen done.** While a sign-in waits, its page is looked at every 2 s and after each load (`logins/watch.ts`): the node's tab, or the clean browser while the owner uses one. A sign-in counts as done only by a change: the page asked first (a sign-in form, a code, an identity provider, another site, a challenge), and now it is the site (its origin or another address of the same site) with no password or code field, not a step of signing in (`/forgot`, `/verify`, consent, account choice, sign-out) and not a human check, loaded, with the site's sign-in state changed meanwhile (a cookie that is not analytics, consent or bot management, or a sign-in key in its local storage). A declared `signedIn` condition replaces the page rules and needs no storage change. A human check counts as passed when its challenge is gone and the page has loaded, seen twice in a row (in the node's tab, after the challenge was seen there).

Done, the sign-in ends `signed_in` or `passed`, the tab is given back, and the computer tells the server at `ROUTES.loginState` (`via`: `computer`, `window`, `takeover` or `check`). `browser_login_check {tab}` and `login.resolve` `check` run the same check at once without the history (a human-check page is never signed in): `{status: "signed_in" | "passed" | "waiting", message}`.

#### Sign in in a clean browser

**The clean browser** (`logins/clean-signin.ts`, `browser/clean.ts`).

Signing in from the web (a takeover) and in a window on this computer happen in a Chromium Ensemble drives only with real input and the screen (`Input.*`, `Page.startScreencast`) and reads only through the browser's protocol (a DOM snapshot, `Storage.getCookies`, `DOMStorage`), never a page script, so Google lets the owner sign in and Cloudflare's checkbox works there.

It is the full Chromium the broker uses (never the headless shell), with the profile's user agent, language and time zone and the broker's extra switches, in the profile's own folder `<data>/browser/<profile>-signin` (kept, so the owner stays signed in to identity providers there; a private tab gets a folder for the session only).

It opens at the node tab's page, with the tab's cookies for the site (not an identity provider's), follows the windows a page opens (the newest is shown and takes input; when it closes, its opener again), and is watched as above.

Done: its cookies for the site and for every host its pages went to (the identity providers), session ones too, move into the tab's browser (`context.addCookies`), with the site's local storage (a command's sign-in, `source: "cli"`, ends there: the command got its answer on this computer); the tab opens where the clean browser ended (or reloads) and must then pass the check itself, else the sign-in keeps waiting with why (a human check ends `passed`, saying when the site still shows its check to the tab). A clean browser without a window waits 10 minutes for the next sign-in, then closes; a window closes when its sign-in is over. A warm one does not keep the runtime's process alive.

#### Ways to answer a sign-in card

The owner's answer comes as `login.resolve` (`logins/answer.ts`):

| Action | On this computer |
| --- | --- |
| `saved` | Fills the login saved for the site (`logins/store.ts`): user name, password, then a code from a saved seed (RFC 6238), one step at a time, pressing Enter (`logins/fill.ts`). Refused for a human check |
| `local` | Opens the clean browser in a window on this computer's screen at the tab's page (`shown`); a clean browser without a window for the profile restarts with one, carrying its session cookies, unless a sign-in from the web uses it (`busy`). Where it cannot start, the profile's own browser comes to the screen (`showTab`, which restarts it with a window, reopening its tabs). Without a screen, `no_window` |
| `done`, `check` | Checks now: the clean browser's page when one is open (done, its session moves into the tab), else the tab |
| `typed` | Opens the box sealed for this computer (purpose `login`, the card as decision, the sign-in's id as name, a trusted site, unexpired, taken once), checks the site inside is the sign-in's, fills it; signed in only when the page moved on (another address, or fewer sign-in fields) and passes the check. When the site then asks for a one-time code, `needs_code` with what it asks ("Enter the 6-digit code from your authenticator app."); when it waits for an approval on the owner's phone, `waiting` with the number to tap when the page shows one. With `save`, keeps it as a saved login once signed in. Refused for a human check |
| `code` | The code the site asks for, in a box sealed the same way (`{origin, code}`): filled into the code field, then checked; a code the site does not take is `needs_code` again |
| `decline`, `expire` | Ends it |

The signed-in check is the work's condition (`urlPattern`, a glob matched without the query, or `selector`), else: on the site, with no password or code field, and no user name field on a sign-in address, and not a human check. Signed in or passed, the tab is unmarked and given back; ended any other way, it is first navigated to `about:blank`.

The answer (`LoginResolution`) is only a status and a sentence; a server that does not send `v: 2` hears `signed_in` for `passed` and `failed` for `needs_code`. The work's end (`releaseOperation`) and a stopped remote connection end its sign-ins (the second closes the clean browsers too).

#### Take control of the browser

**Taking over** (design B21, [35 §8.16.2](35_ENSEMBLE_NODE.md#8162-taking-over-the-browser); `takeover/`). `takeover.start` brings the channel's secret sealed for this computer: opened and checked like a secret box (this computer and key, the takeover as decision, the tab as name, a trusted site, unexpired) and taken once.

The tab must be the waiting sign-in's, or the run's (its hosted job mapped to the local job that owns the tab); one that is opening again is waited for up to 20 s.

The computer derives one AES-256-GCM key per direction (HKDF-SHA-256; `takeover/channel.ts`, the same messages and fixed vectors as the browser's `@ensemble/shared-types` takeover.ts) and marks the tab sensitive. A sign-in's takeover opens the clean browser (above) and streams its page shown (`mode: "clean"`); a run's, or a sign-in's when the clean browser cannot start (no Chromium with a window, a launch failure, or `ENSEMBLE_CLEAN_SIGNIN=off`), streams the tab itself (`mode: "tab"`, with a `note` saying why).

Both use Chromium's screencast (`Page.startScreencast`, JPEG at up to 1280 pixels). Each frame goes, encrypted with the next number, to `ROUTES.takeoverFrame`, one at a time, a newer one replacing any that waits; its header is `{t: "frame", w, h, url, site, title, popup, mode}` (`url` without its query; `popup`: a window the page opened).

`takeover.input` is applied in order: in the clean browser at once, a message's commands sent together and then waited for (`CleanSignIn.inputs`), through `Input.dispatchMouseEvent` (with the buttons held and a click count), the wheel, keys as a keyboard sends them (`takeover/keys.ts`: a printable key or Enter is a `keyDown` with its text, Enter's being `\r`; Tab, Backspace, Delete, Escape, the arrows, Home, End, Page Up and Down without; Shift, Control, Alt and Meta held as modifiers; a character no US key makes, and text from the page's box or Paste, inserted with `Input.insertText`); in the tab through Playwright's mouse and keyboard. A message numbered at or below the last, or one that does not open, is refused and counted.

It ends on `takeover.end` (I'm done runs the sign-in's check), the sign-in seen done (reason `signed_in` or `passed`, after its session moved into the tab), its time (`endsAt`, at most `ENSEMBLE_TAKEOVER_SECONDS`, 15 minutes; `takeover.extend` moves it later, never past an hour after the start), a minute without input or ping, the tab closing, the clean browser closing (`closed`, or `not_carried` when the site did not take the session in the tab), or `stopRemoteWork`; ending it itself, the computer says so at `ROUTES.takeoverState`. A tab it marked sensitive is given back; a sign-in's stays paused for its card, and its clean browser stays warm.

The computer reports `capabilities.takeover: 3`.

#### Save or forget a site login

**Saved logins.** `<data>/logins.json`, mode 0600: per site (an https origin, or this computer's own http address) the user name, password and an optional one-time-code seed, each encrypted with the runtime's local key (`lib/secrets.ts`), with when it was saved and last used. Kept apart from run secrets and never sent anywhere: the server hears only whether one is saved for the site of a card.

`ensemble browser logins`, `save-login`, `forget-login` ([26](26_CLI.md)) use the local `GET`, `PUT` and `DELETE /api/browser/logins` (refused on the web). The computer reports `capabilities.logins: 2`.

#### Keep browser profiles private

**Denied to runs.** `browserDeniedPaths()` returns `<data>/browser` and `<data>/capture`: the profiles' cookies (with their session cookies' file and the clean browsers' folders) and capture's lease file.

They are in Ensemble's own data, which the guard refuses and every OS sandbox backend denies wherever this runtime keeps it, the testing CLI's folder and `ENSEMBLE_DATA_HOME`'s included (`ensembleDataDenies`, [24 §3](24_DESKTOP_SANDBOXING.md#3-work-folder-and-outside-access)).

### 10.2 Capture service

| Target | Screenshot | Video |
| --- | --- | --- |
| `web` | A URL opened in a private tab (viewport, device, full page, element), or one of the operation's tabs | Real time or frame-stepped |
| `electron` | The app's window, from Playwright's Electron launch with the app's own `node_modules/electron` | Real time or frame-stepped |
| `gui` | Any program started by `capture_app_start` on a private virtual display, grabbed with `ffmpeg -f x11grab` | Real time |
| `terminal` | A transcript (with its colours) as HTML, or rendered to PNG by Chromium; a node's terminal screen (§4.10) the same way (`htmlScreenshot`) | None |
| `desktop` | On Linux, the owner's real screen at full size through desktop control (§11, `desktop/control/capture.ts`), held for their preview | On Linux, the same, in real time |

#### Capture an app on a private display

**Virtual displays** (Linux). Each app gets an Xvfb server that picks a free display (`-displayfd`), takes no TCP connections and accepts only its own cookie, kept in a private folder in `$XDG_RUNTIME_DIR` (else the temporary folder) so that an app in the OS sandbox can still read it; plus the first window manager installed (openbox, matchbox, fluxbox, icewm, jwm, xfwm4, metacity, twm).

The app's environment has that display and no Wayland socket or session bus, so it never opens on the owner's screen.

#### Access limits for captured apps

**Apps run in the OS sandbox.** An app started for capture runs its own code, so it starts through the runtime's `wrapCommand` (`configureCapture`; `captureAppWrapper` in `capture/sandbox.ts`), which confines it as `prepareSpawn` does for agent commands ([24](24_DESKTOP_SANDBOXING.md)): its folder and the cache writable, the agent environment (no credential variables, the cache's home) plus the variables the call gave it, Ensemble's data, keys and the browser profiles denied.

On Linux the sandbox gives the app back what its private display needs and nothing more: that display's X socket, bound read-only at `/tmp/.X11-unix/X<n>` under the sandbox's own `/tmp` (`sockets` in `SandboxPolicy`, bubblewrap; Landlock shares `/tmp`), and its cookie's folder; another display, the owner's included, is out of reach.

The app's internet follows the work's setting; an Electron app keeps the computer's network, because Playwright drives it over a local debugging port, and runs without Chromium's own sandbox, which cannot nest inside the OS sandbox. Electron goes through a small launcher script that does the same. The folder may not be the home folder, a system folder, or one that holds keys or Ensemble's data.

Without a wrapper, `capture_app_start` is refused unless the call says the owner allowed this work to run apps unsandboxed (`unsandboxedApps`). Its window is found by process id (its own or a child's) through xdotool, wmctrl or xwininfo with xprop; else by title; else as the only window; else the whole display is used.

#### Choose how to record video

**Frame-stepped video** freezes the page's time and moves it one frame at a time: Playwright's clock for timers, animation frames, `Date` and `performance.now()`; the Web Animations API for CSS animations and transitions (those running when recording starts are seeked from their beginning); and `window.__ensembleSeek(ms)` for code with its own clock.

Each frame is a masked screenshot, so frame n is at exactly n/fps seconds however busy the computer is. Real-time video takes the page's screencast and resamples it to a constant rate.

#### Video formats and duration

**Media.** MP4 (H.264) when a system ffmpeg has `libx264` or `libopenh264`; otherwise WebM (VP9 or VP8) with Playwright's own ffmpeg. `ENSEMBLE_FFMPEG` names an ffmpeg to try first; each one found is asked what it can encode (`capture/ffmpeg.ts`). Each video has a poster (`<name>.poster.jpg`, or `.png` for a desktop app) and a preview no wider than 320 pixels (`<name>.preview.jpg` or `.png`).

Videos stop at two minutes unless the caller raises the limit (`maxVideoMs`, the owner's setting). Size, length, frames and dimensions are read from the written file (`capture/probe.ts`). Files never overwrite each other.

#### Review captured app content

**Privacy.** Web and Electron captures are masked and scanned as in §10.1; a real-time video of an Electron window records no frames of a site the owner never wants captured. A desktop app's window cannot be checked for secrets here, so its captures are always held.

Transcripts and terminal screens are redacted before they are written (a line of a screen that shows a secret is drawn as plain text, the secret replaced), so they are not held.

#### When captured apps stop

**Leases.** Displays, window managers, apps and recordings are process groups under leases (`capture/leases.ts`, recorded in `<data>/capture/leases.json`), and each process carries its lease's id in `ENSEMBLE_CAPTURE_LEASE`. An app's lease runs 30 minutes from its last use. The janitor (every 10 s) ends leases that expired and leases whose process ended; an app's display goes with it.

When the runtime exits it kills them all. At start-up (`startCapture`, or the first capture) it stops what a runtime that is no longer running left behind. A group is signalled only while its leader is the process recorded (by start time), or, once the leader is gone, while a member still carries the lease's id (read from `/proc` on Linux), so a reused process id is never hit.

#### Check captured output

**Checks before sending** (`capture_check`, in the `Check` shape of `node/report.ts`):

| Kind | Passes when |
| --- | --- |
| `app` | The app still runs after `aliveSec` (3 s by default); a window is open, with the expected title; its output shows no crash |
| `image` | The image is not blank: no colour covers 99.5% of it, and its contrast is above 1.5 |
| `text` | The page or window shows every expected string, in its text or accessible names |

### 10.3 What a computer can capture

`captureCapabilities()` reports the browser and its revision, each ffmpeg and its encoders, the video format, the virtual display pieces, and for each target whether screenshots and video work, with the reason when not. On macOS it also reports the Screen Recording permission, which web pages and Electron apps do not need.

| | Web | Electron | Other apps | Real desktop |
| --- | --- | --- | --- | --- |
| Linux (X11, Wayland or no screen) | Yes | With Xvfb | With Xvfb and the system's ffmpeg | Through desktop control (§11), once the owner allowed it at the computer |
| macOS | Yes | Yes; the window shows on the screen | No | No |
| Windows | Yes | No | No | No |

`ensemble capture status` prints this. A paired computer reports a summary on every heartbeat (`capabilities.capture`: `browser` (a Chromium for Ensemble is installed), `video` (`mp4`, `webm` or null), `targets` (each with `screenshot`, `video` and `reason`; `terminal` also `tui`: full-screen programs are captured as their screen, which needs Chromium and a pseudo-terminal, so not on Windows) and `setup` (whether `ensemble capture setup` or one system command would add something)), with `capabilities.browser` 1: the web offers a node's browser and capture calls only to such a computer, and says to update Ensemble, or to run `ensemble capture setup`, otherwise.

`ensemble capture setup` installs Playwright's Chromium and ffmpeg into `<data>/playwright` with Playwright's own installer and prints the one command for system packages, for example `sudo apt install xvfb ffmpeg openbox xdotool`; it never runs sudo ([26](26_CLI.md)).

A recording (`browser_record` with a video, `capture_video` of a page or Electron app) that finds no video encoder installs Playwright's ffmpeg on first use (`capture/encoder.ts`: no administrator rights, never a system package, one install at a time per data folder). An agent's call starts that download, so it is pinned:

- Ensemble fetches the archive itself, from Playwright's own HTTPS mirrors in Playwright's order (`cdn.playwright.dev/dbazure/…`, `playwright.download.prss.microsoft.com/dbazure/…`, `cdn.playwright.dev`), with no download-host override from the environment. Each redirect must stay on those hosts over HTTPS or it is not followed. A mirror that fails, answers an error, sends more than the archive's size or does not finish within 60 s gives way to the next. Playwright's own installer is not used here: on some computers it timed out at 30 s on every try where a plain fetch took 2 s.
- The archive's SHA-256 must be the one pinned in `encoder.ts` for this platform (Linux x64 and arm64, macOS x64 and arm64, Windows x64; Playwright's build 1011, the one playwright-core 1.63 installs). The binary is unpacked into a private staging folder inside `<data>/playwright` (created with mode 0700), where no encoder search looks, and its own SHA-256 checked. Only then does it move to `<data>/playwright/ffmpeg-1011`, with Playwright's `INSTALLATION_COMPLETE` marker. A mismatch deletes it unrun and the call says so. A platform, or a playwright-core with another ffmpeg revision, that has no pinned checksum downloads nothing by itself: the call says the owner runs `ensemble capture setup`.
- The install runs in the background. A recording waits for it at most 15 s, then answers "Ensemble is installing its video encoder (about 2 MB); try the recording again in a minute."
- A finished install is written to the ledger (`capture.encoder_installed`: what, from which address, its SHA-256, where it lives; a refused one is `capture.encoder_refused`) and told once, as one line in the result of the recording that first uses it (`note`; for `browser_record`, in the summary of the call that starts it).
- A failed install is not tried again for ten minutes (for that data folder), a work with the internet off downloads nothing, and the error then says the owner runs `ensemble capture setup` (never sudo).

`ensemble capture setup` is separate: the owner runs Playwright's installer by hand, with their own environment.

### 10.4 Live terminals and live views

A node keeps terminals open on this computer between its calls, and its owner watches them, and the node's own browser tabs, live from Node ([35 §8.17](35_ENSEMBLE_NODE.md#817-live-terminal-and-browser)). The computer reports `capabilities.live: 1` (`LIVE_API`) and `takeover: 3`.

#### Open a live terminal session

**Terminal sessions** (`device-tools/terminal-sessions.ts`).

`live {action: "terminal_open"}` is judged like `run` in its folder (§4.10; the node's own folder by default) and starts a shell, bash (`--noprofile --norc -i`, no history file, no history expansion, `EDITOR`, `VISUAL` and `FCEDIT` set to `false` and its prompt variables read-only, all before its first prompt) or else `sh -i`, in a pseudo-terminal (`script`, as `terminal` starts one) under the OS sandbox: its folder writable, the denials of §4.10, the internet as the node's run profile says, no credentials.

Without the OS sandbox or `script` (Windows) it is refused (409). Its output is replayed in a headless xterm with 1,000 lines of scrollback; output waiting to be drawn past 2 MB pauses the shell until the screen catches up.

The prompt carries OSC 133 marks (`133;B` where typing starts, and from bash's `PS0` `133;C` when a command starts), so the computer knows when the shell waits at its prompt and what the line typed there says.

| Action | What the computer does |
| --- | --- |
| `terminal_open {folder?, title?, columns, rows}` | A session `ts` + 12 hex digits, at most 3 open per node; answers once the first prompt shows |
| `terminal_send {session, text?, keys?, waitMs?}` | Types `text` (a new line is Enter; no other control character, 400) then each named key (`namedKey` in `device-tools/terminal.ts`: Enter, Tab, Escape, Backspace, arrows, Home, End, PageUp, PageDown, Delete, F1–F12, Ctrl+A…Ctrl+Z; arrows as the program asked for them). Ctrl+O, Ctrl+X, Ctrl+V and Alt keys are refused (400): they run or insert a line unjudged. Before each Enter (or Ctrl+J, Ctrl+M) the input is judged: the node's own record of what it typed since the prompt (a line continued with `\` or an open quote is one command) and, at the prompt, the input as the screen shows it (so a command recalled with Up, or typed by the owner, counts). Whether the cursor is at the prompt is read from the screen (the prompt's row), not from a mark a program could print. The hard floor's dangerous commands always; at the prompt also the programs no agent runs (`checkProgram`, `sudo` among them), those that need the internet where it is off, by name (a script run by its path is allowed, as `bash -c` would run it), `fc` and history expansion (`!!`, `^old^new`), which run earlier lines unjudged. A refused input is dropped (Ctrl+C at the prompt, Ctrl+E Ctrl+U in a program) and the answer is 403. After an Enter it answers when the prompt is back or after `waitMs` (3 s), else once the screen is quiet or after `waitMs` (1 s). While the owner controls the session from the web, 409 |
| `terminal_read {session, lines?}` | The screen, or its last `lines` with the scrollback |
| `terminal_close {session}` | Stops the shell and everything it started |
| `browser_tab {tab, liveId}` | Checks the tab is the node's operation's, and watches it: once it is gone (checked every 5 seconds, and at once when the broker closes it), its live card ends, with `closed_by_node` when the node closed it (`browser_close`) |

A session ends on `terminal_close`, its shell exiting (`exited`, with its exit code), 30 minutes with nobody typing or watching (`idle`, `LIVE_IDLE_MS`), 4 hours (`max`, `LIVE_MAX_MS`), or `stopRemoteWork` (`stopped`); the computer then posts `ROUTES.liveEnded`. Another node's session is not found (404); one that has ended answers `{ended: true}`.

The screen the node reads and the owner sees has saved secret values and key shapes hidden, line by line as `capture/screen.ts` hides them (`screenRows`, `bufferLines`). The computer's ledger keeps `node.tool.terminal_session` (open and close, with the folder and shell) and `node.tool.terminal_line` (each submitted line's program), never what was typed or shown.

#### Resize a live terminal

**Size.** The terminal starts at `columns` × `rows` (120 × 32 from the node). A small helper started with the shell reads a new size from a pipe in the cache (`<workspace>/.cache/live/<session>/size`) and sets it on the terminal (`stty … < /dev/tty`), which tells the program in front; the owner's screen size (`tty-size`) goes there, and the node's size comes back when nobody watches.

#### Watch or control a node’s terminal and browser

**Live views** (`takeover/terminal-view.ts`, `takeover/session.ts`). `takeover.start` with `kind: "terminal"` names the session as `tab` and the node's `operation`; the start box is checked and taken once as for any takeover (§10.1), with the session's id as its name.

Each frame is the whole screen, sent when it changed, at most 10 a second (`TERMINAL_FPS`; changes in between go in the next), up to two on their way at once: `packMessage({t: "frame", kind: "terminal", cols, rows, cursor: {x, y}, title}, utf8 JSON {rows})`, each row as runs `{t, fg?, bg?, b?, i?, u?, dim?}` (colours as `#rrggbb`; a row with a secret drawn plain). A frame refused while the web is still starting the takeover is sent again.

Input is `{t: "tty", text}`, `{t: "tty-key", key}`, `{t: "tty-size", cols, rows}` and `{t: "ping"}` (a browser's `text` and `key` events are taken too), applied whether the owner watches or controls: it is their shell, and it is not judged. Control (`takeover.control {on}`) makes the node's `terminal_send` wait (409).

With `kind: "browser"` and `operation` the tab must be the node's; `view: "watch"` streams it as a takeover does while the node keeps it (not sensitive, input ignored but pings), and control marks it controlled and sensitive (the node is refused on it, as in a sign-in) and applies input; handing it back gives the tab back. A window the shown page opens (`page.on("popup")`, a tab of the same work in the broker) is shown instead, its frames saying `popup: true` with its title and site, and its opener again when it closes; under control it is paused for the node too. A tab's frames come from Chromium's screencast at a level `takeover/quality.ts` sets (watching 1024 pixels wide at JPEG quality 45, control 1280 at 55; a step smaller while frames take over 250 ms to send, a step better after five seconds of quick ones), at most two on their way at once, none like the last. A view ends as a takeover does (Stop, its time, a minute without input or ping, `stopRemoteWork`) or when its session or tab ends (`ended`, `tab_closed`, `closed_by_node` when the node closed the tab); the session or tab goes on after a view ends.

## 11. Desktop control on the computer

On Linux the local runtime works on two screens for Ensemble Node and coding runs (`apps/hub-api/src/desktop/control/`), each through its own helper process (`apps/hub-api/desktop-helper/linux/ensemble_desktop.py`): the **agent screen**, a private headless GNOME Shell of the agent's own that nobody sees unless they watch it, and the **owner's screen**, their real screen, keyboard and pointer. On macOS and Windows it works on the owner's screen only, through Cua Driver, which the Ensemble app carries, and on Windows the `ensemble` command line too (macOS §11.9 and §11.10, Windows §11.11 and §11.12). A node reaches them with `node.tool.request` and `tool: "desktop"` (`capabilities.desktop: 1`, `DESKTOP_API`; `device.ts`); a coding run through its MCP server (`run-tools.ts`, listed and answered by `evidence/capture-tools.ts`). [35 §8.16.5](35_ENSEMBLE_NODE.md#8165-your-screen) says what the owner sees.

Tools (`tool-specs.ts`): `desktop_status`, `desktop_apps`, `desktop_open`, `desktop_observe`, `desktop_act` (up to 20 steps: `click`, `double_click`, `right_click`, `move`, `drag`, `scroll`, `type`, `key`, `press`, `set_text`, `select`, `toggle`, `focus`, `wait`, `open`), `desktop_zoom`, `desktop_record` (`start`, `save`, `discard`) and `desktop_handoff` (`ask`, `release`, `status`). `desktop_apps`, `desktop_open`, `desktop_observe`, `desktop_act` and `desktop_record` take `screen` (`agent` or `owner`); `desktop_act` takes `foreground`, `desktop_observe` takes `screenshot`, and `desktop_observe` and `desktop_zoom` take `share` (§11.7).

### 11.1 Two screens and background mode

| Screen | What it is | For |
| --- | --- | --- |
| `agent` | A headless GNOME Shell started on the first call that needs it, private to the agent (§11.3). It ends `ENSEMBLE_AGENT_SCREEN_IDLE_MINUTES` (default 10) after its last call, with remote work (`stopRemoteWork`) and with the runtime; `ENSEMBLE_AGENT_SCREEN_SIZE` sets its size (default `1600x1000`) | Apps the agent opens itself: the default |
| `owner` | The owner's real screen through the desktop portal (§11.2), once they allowed it at the computer | An app or session already open there, or when the owner asks to watch |

`Desktops` (`screens.ts`) gives each screen its own `DesktopService` and helper. A call works on the screen it names, else the one its capture id or its recording belongs to, else where its controller last worked, else the agent screen (on macOS and Windows, which have none, the owner's screen); `desktop_open` without a screen opens on the agent screen wherever its readiness says it can start (`Desktops.opening`). It never moves to the other screen by itself: an agent screen that cannot start answers why, with the fix (`unavailable`), and is tried again after 3 minutes. Every result names its screen; `desktop_act` also names its mode (`agent_screen`, `background`, `foreground`). `desktop_status` reports both screens without starting the agent screen, and without starting the owner's helper where the owner's screen is not ready (`desktopReadiness`: no desktop session, missing libraries), whose reason it gives; `desktop_handoff` is for the owner's screen only.

On the owner's screen `desktop_act` runs in the **background** unless `foreground` is true: only steps on an element id run, through AT-SPI, without moving the pointer, typing on the keyboard or changing the focus: `press`, a left `click`, `type` (inserted at the element's caret), `set_text`, `select` (in its container's selection, else its own action), `toggle`, and `scroll`, which brings the element into view. Any other step is `refused` with `needs_screen` ("Needs the screen: ask to use the owner's screen (foreground: true asks them once) or use the agent screen.", on macOS and Windows without the agent screen), and nothing reaches the pointer or keyboard. A `press` on an element without an action is refused the same way: only moving the focus to it would do something. `foreground: true` asks the owner once per mission for their pointer and keyboard (`NodeToolAsk` target `screen:owner`, label "the pointer and keyboard"; a coding run asks its person); `desktop_open` on the owner's screen asks the same, since the app takes the front. Unattended work goes ahead.

`desktop_observe` with `screenshot: false` reads one app's elements without a picture: it needs no screen control and goes on while the owner has the computer. Its element ids may be aimed at; coordinates need a look with a screenshot (`observation_required`). After a batch, the fresh look is of the same kind as the one the batch aimed at, and of elements only while the owner has the computer.

### 11.2 The helper

| Part | What it does |
| --- | --- |
| Process | `python3 ensemble_desktop.py --state-dir <data>/desktop` for the owner's screen, and `--state-dir <data>/desktop/agent-screen --agent-screen 1600x1000` for the agent screen, started on first use by `HelperProcess` (`helper-process.ts`) with the desktop session's variables only (bus, display, language: `helperEnv`); it fills a missing one from the systemd user manager. The owner's helper ends 10 minutes after the last call. The agent screen's helper answers `hello` once its screen is up (at most 40 s) and has 15 s to end the screen when it stops. Both start again after a crash, at most 5 times in 10 minutes |
| Protocol | JSON-RPC 2.0, one JSON object per line on stdin and stdout, one request at a time (`desktop_helper/rpc.py`, `protocol.ts`, `HELPER_PROTOCOL` 1); `hello` answers the version and methods. Every request carries `deadline_ms`, 1.5 s less than the runtime waits; a request the runtime stops waiting for is ended with the helper (`SIGKILL`), never done later. Errors carry `data.kind` (`consent_needed`, `no_session`, `element_gone`, `unsupported_here` and others) and `data.ran` (`no`, `maybe`, `yes`); one the helper did not expect that is an app's or the desktop's own refusal (a GLib error, often without a message) says so, with what to do instead. `cancel` notifications stop a request between its steps: the runtime sends one when the work the request is for ends (`DesktopService.release`, the service stopping); `event` notifications say the session started or closed, or a recording stopped |
| Screen and input | On the owner's screen, the desktop portal: `RemoteDesktop` with keyboard and pointer, `ScreenCast` of every monitor with the cursor in the picture, `persist_mode` 2. The app id `com.ensemblework.Ensemble` is registered through the `Registry` portal where there is one, with a `.desktop` file of that name written to `~/.local/share/applications` if missing (its program is `sh -c ensemble`: the portal takes an app id only when it finds the entry's program on its own PATH). The restore token is kept in `<data>/desktop/portal-restore-token` (mode 0600) and replaced at every start, so after the owner allowed it once, screen control starts without asking. Stopping it from the desktop's own screen-sharing indicator deletes the token: the next start asks again. Mutter's private remote desktop interfaces of the owner's session are not used. On the agent screen, Mutter's `ScreenCast` and `RemoteDesktop` of that screen's own compositor, on its private bus (`desktop_helper/mutter.py`): it is the agent's own, so nobody is asked. Pointer positions go to Mutter in the stream's frame pixels: logical pixels times the monitor's scale (`mapping.logical_to_stream`), kept inside the frame |
| Frames | Each monitor's PipeWire stream through GStreamer (`pipewiresrc` into an `appsink` that keeps the latest frame). A look waits until two frames match or 1.5 s pass and is a JPEG at most 1568 pixels on its long side |
| Accessibility | AT-SPI: applications and windows, one window's elements with ids (`e1`, `e2`: role, name, states, actions, box inside the window; a password field's text is never read), an element's action, focus, selection (`Selection`), scrolling into view (`Component.scroll_to`) and text (`EditableText`: set whole, or inserted at the caret). A press runs the element's press action (`press`, `click`, `activate`, `jump`, `toggle`, `open` or `select`, in any case), else its first action that is neither a toolkit's own widget action (GTK 4's `clipboard.copy`, `menu.popup`) nor a focus move (Qt's `SetFocus`); an element without one is given the keyboard instead, never in the background. GTK 4 apps do not let accessibility move their keyboard (`GrabFocus` fails without a message): an element that has it already is not asked, and one that does not get it is reported with what to do (click it by its position). The address of the page each browser window shows: `DocURL` (Firefox) or `URI` (Chromium browsers, GNOME Web); a browser window whose page or address cannot be read is reported without one (§11.6) |
| Apps | Installed apps from their `.desktop` files, each marked `sandbox` (`snap`, `Flatpak`) when it starts in one. An app opens with `gio launch` in a systemd scope of its own (`systemd-run --user --scope`), so it outlives the owner's helper. An app that starts by D-Bus (`DBusActivatable`) opens from its command line instead, through a copy of its entry without that key in the helper's `launchers/` folder (`apps.exec_entry`): `gio launch` sends the D-Bus request and exits, and the bus drops a request whose sender left before the app took its name, so the app would start without a window. One with no command line is asked over D-Bus by the helper, which waits for its answer. The answer says how far it got (`accepted`, `process`, `window`, `inspectable`, `focused`) |
| Typing | Key symbols through the portal (Mutter's `RemoteDesktop` on the agent screen), 8 characters at a time. Text or keys aimed at an element give it the keyboard first; when its app keeps the keyboard elsewhere (GTK 4), text for an editable element goes in through AT-SPI at its caret and the step says so, and keys, or text for an element that is not editable, are refused with what to do (click it by its position, then type without an element). Characters the keyboard layout cannot type go in through AT-SPI at the caret, else, on the owner's screen, the portal's clipboard and Ctrl+V, after which the clipboard's earlier text is offered again (other content, such as an image, is not). Between chunks the helper checks the window in front, and on the owner's screen pauses 120 ms and reads the idle time: input since its last key, or another window in front, stops the typing (`stopped`: `owner_input`, `focus_moved`), and the step is `partial`; owner input also gives them the takeover lease. A saved secret (`secret`) never goes through the clipboard or insertion at the caret: typed by keys, or set whole into the focused password field through AT-SPI when the layout cannot type it, or not at all (`secret_untypeable`) |
| Recording | The same frames into a second GStreamer pipeline: H.264 in MP4 where an encoder works (`vah264lpenc`, `vah264enc`, `openh264enc`, `x264enc`), else VP8 in WebM; finished with an end of stream, then decoded whole for its real duration, a poster frame and a 320-pixel preview |
| Readiness | `status` proves each fact with a probe: the session type, portal versions, consent, capture, input, accessibility, the encoder, the screen lock and idle time (GNOME's `ScreenSaver` and `IdleMonitor`, read only); on the agent screen it says no consent is needed. AT-SPI ends the process when it finds no accessibility bus, so the helper looks for one first (`a11y.bus_problem`: `AT_SPI_BUS_ADDRESS`, else `org.a11y.Bus` on the session bus, checked again after 10 s): without one, accessibility is `unavailable` with the fix, and calls that need it fail with `a11y_unavailable`. `--check` prints the libraries' state and whether the agent screen can start (`agent_screen`) as one line of JSON without a session |

### 11.3 The agent screen

`desktop_helper/agent_screen.py` starts it and keeps it apart from the owner's session; each point is what keeps the owner's session untouched:

| Part | How |
| --- | --- |
| Compositor | `gnome-shell --headless --wayland --no-x11 --wayland-display ensemble-agent-<8 hex> --virtual-monitor 1600x1000 --mode=ensemble-agent`: no display (KMS) and no input device, only a render node. Its runtime folder is `$XDG_RUNTIME_DIR/ensemble-agent-<8 hex>` (mode 0700), holding its Wayland socket, session bus and AT-SPI bus, so none of the owner's sockets of those names is ever replaced. Its log is `<data>/desktop/agent-screen/shell.log` |
| Session bus | A `dbus-daemon` of its own whose only services are settings (dconf), the permission store, and apps that start by D-Bus: never the owner's keyring, file systems, document portal, indexer or calendar, and none that starts a snap or Flatpak app. It starts them itself, never through systemd (no `--systemd-activation`), with the screen's runtime folder and its display as an absolute `WAYLAND_DISPLAY` from the start. Its own AT-SPI bus (`at-spi-bus-launcher`), found through `org.a11y.Bus` on it. Settings, data, cache and state live in `<data>/desktop/agent-screen/`, with no lock, no blanking, no welcome tour and no animations |
| Shell mode | The session mode `ensemble-agent` (`<data>/desktop/agent-screen/shell/gnome-shell/modes/ensemble-agent.json`, read through `XDG_DATA_DIRS`): no system menu (power, network, Bluetooth, location), overview, search, run dialog or settings, and none of the shell's polkit, network, keyring or mount agents, which act for the owner's session on the system bus (GeoClue keeps one location agent per user, which a second shell would take). `org.gnome.desktop.lockdown disable-lock-screen` keeps the screen from locking when the owner's session does. The panel shows the clock, the screen's own screencast indicator and input sources |
| Apps | Started in `app-ensemble-agent-<app id>-<8 hex>` scopes with the screen's runtime folder, bus and display, and private settings folders; the owner's installed apps and home folder are the same. They get a system bus of their own with no service on it (a second `dbus-daemon`, `DBUS_SYSTEM_BUS_ADDRESS`) and, first on their `PATH`, a `pkexec` that refuses: polkit counts every process of this user outside a login session as the owner's session, so a request to mount, install, locate or power off would otherwise ask the owner on their own screen, or be allowed without asking. When the screen stops, those scopes are stopped first, so their apps exit on a signal; what its bus started (settings, the permission store, an app another app asked for) ends with the bus. No sound (`PULSE_SERVER` leads nowhere) and no X11 apps (no Xwayland) |
| Snap and Flatpak apps | Never started there. `snap run` gives a snap the runtime folder `/run/user/<uid>/snap.<name>` whatever it is given, where `wayland-0` links to the owner's display, and its confinement allows only `/run/user/<uid>/wayland-N`: such an app reaches only the owner's screen. `apps.launch` on the agent screen refuses them (`unsupported_here`), and the runtime does before any card, from the catalogue's `sandbox`. The session's `XDG_DATA_DIRS` leaves out `/var/lib/snapd/desktop` and Flatpak's exports, a system entry that starts one (such as `snap-handle-link.desktop`) is hidden by a `Hidden=true` entry of the same name in the session's own data folder, which is read first (`mask_sandboxed_entries`), and `snap` and `flatpak` first on the apps' `PATH` refuse |
| Browsers | Chromium-family browsers (Chrome, Chromium, Edge, Brave, Vivaldi) open on a page the agent can read, not on their first-run screens (a "Sign in to Chrome" page has no address, so the floor refuses typing there): the session's own data folder holds an entry of the same name (`browser_entries`, marked `X-Ensemble-Browser`), which `apps.launch` starts (`own_entry`) and the session's GLib reads first, whose every command line adds `--no-first-run --no-default-browser-check --force-renderer-accessibility` (without the last, Chrome gives no page's address to accessibility, so every page is unknown). Each browser's profile there, under the session's own config folder, is marked past its first run (`First Run`), its What's New page seen (`browser.last_whats_new_version` in Local State), and starts on a blank page of its own (`start.html`, a file page whose address can be read; `about:blank` and the browser's own pages give none). Entries of browsers that went are removed at the next start |
| Shared | The user's PipeWire (`PIPEWIRE_RUNTIME_DIR`), which carries the frames, and the computer's system bus for the compositor itself |
| Leftovers | A helper that died leaves its folder and processes: the next start ends the processes it recorded (checked by their start time, so a reused process id is left alone) and removes the folder |

`DesktopService.liveFrame` and `liveFrames` give a live view small JPEG frames (PNG on macOS) of either screen (at most 1024 pixels on the long side by default, quality 60, at most 10 a second), kept nowhere and with no capture id.

### 11.4 One controller, and the owner first

`DesktopService` (`service.ts`, one per screen: `index.ts`) runs one call at a time. One controller drives a screen: a node's mission (`node:<nodeId>:<mission>`) or a run (`run:<jobId>`); another gets `busy` with its place in line. A claim lapses 90 s after its last call, not while its recording runs or, once the recording has stopped unsaved, for 10 minutes (`RECORDING_SAVE_MS`): then the recording is dropped and the claim lapses. Releasing a controller (a run ending) cancels its call that is going on. Each call has its time (`desktopTimeoutMs` in `tool-specs.ts`, less the way there and back): `desktop_act` 90 s plus 45 ms for each character its `type` steps type, at most 270 s, and a `type` step 5 s plus 45 ms a character (`typingMs`), so the longest text a step takes (5,000 characters) fits. `desktop_status` and `desktop_apps` need no claim. Screen control of the owner's screen ends 5 minutes after the last call (not while recording), with remote work (`stopRemoteWork`) and with the runtime.

Everything else in this section is about the owner's screen: on the agent screen there is no lease, idle time, lock or consent.

The owner takes the computer over by using it: input at the computer while the agent drives it (Mutter's idle time shorter than the time since the agent's own last input) gives them the **takeover lease** (`lease.ts`). The agent's input and screenshots are then refused (`owner_has_control`) until two minutes pass without input there, or `desktop_handoff release` after 15 quiet seconds. Each change of the lease bumps its counter: a look or a batch of steps it overlapped is discarded, and earlier looks are stale. `desktop_handoff ask` gives the lease to the owner itself, with a notice on the screen, and waits for them; with reason `consent` it starts screen control, so the portal's dialog shows meanwhile, and answers at once when screen control is on already. A locked screen refuses everything (`screen_locked`).

Background steps and looks at elements only go on while the owner holds the lease or types in another app: they never touch the owner's input. In the app whose window is in front while the owner used the computer in the last two minutes (input that was the agent's own does not count), they wait for the owner to switch away or stop, at most 15 s (`ownerWaitMs`), and otherwise do not run (`owner_using_app`). Foreground input also waits while the owner used the keyboard or pointer in the last 5 s (`owner_has_control`).

### 11.5 Looking and acting

Every screenshot gets a capture id (`cap_` and 12 hex digits) bound to its controller, its screen's logical geometry, the portal session and its time (`ledger.ts`). Coordinates are taken only on the controller's latest look or a zoom of it, on a screen that is still the same; others are refused (`stale_capture`). A failed look leaves an observation debt: only `wait` and `open` run until a look works. Input that ran makes the look before it stale. A point maps from the image to the centre of the screen pixel it shows, in the screen's logical pixels, clamped inside that screen (`mapping.ts`). An element id aims at the element itself through AT-SPI.

| Verdict | Meaning |
| --- | --- |
| `confirmed` | Its effect was seen: AT-SPI says so (the field holds the text, the element has the focus, its states changed, the text that has the keyboard changed after a key), or the screen changed and settled |
| `partial` | Part of it happened: characters the layout could not type, typing stopped by the owner's input or another window in front, a field holding other text, an app started without a window, or an app opened in the foreground that did not come to the front ("it did not come to the front") |
| `no_effect` | It ran, and the screen, settled before and after, did not change, or the driver read the field back without the text it sent |
| `refused` | The floor, a stale look, the owner's lease, the screen lock or the background (`needs_screen`) stopped it; it did not run |
| `not_run` | An earlier step stopped the batch, the owner must answer first, or it could not be done this way (an element gone, or one with no action to press that its app keeps the keyboard from), with what to do instead |
| `unknown` | It was sent and its effect was not seen (the screen kept changing, or there was no screenshot to compare), or the helper did not answer in time (`ran: maybe`) |

Each step also says whether it ran (`no`, `maybe`, `yes`). A batch stops at the first step that is not `confirmed`, or `unknown` after it ran, and answers with a fresh look. On macOS and Windows a verdict starts from the driver's own account of the action (§11.10, §11.12).

The model's screenshots are kept in `<data>/desktop/captures` (the latest 40, mode 0600) and reach the owner only when shared (§11.7). A node on Ensemble's API gets each one in the call's answer (`inlineImage`, `NodeDesktopAnswer.image`) as a picture with the tool's result. An agent on its owner's subscription, and a coding run, get a `[desktop screenshot cap_…]` line, which the computer that took it turns into an `ensemble-image:` line (`images.ts`, on `/api/engine/assistant/tool` and `/api/engine/tool`) that `scripts/ensemble-ask-mcp.mjs` gives the agent as an image.

### 11.6 The hard floor and sensitive apps

Refused whatever the mode or any answer (`floor.ts`):

- Clicking, typing or pressing in Ensemble's own windows (`com.ensemblework.*`, its app names and program files, `Ensemble.exe` and `ensemble-capture.exe` on Windows, and window titles: `Ensemble`, `Ensemble Node`, and a Hub page's `… · Ensemble` in an app that is not a browser), on an Ensemble page in a browser (`ensembleAppOrigin`, or a browser window titled with a Hub page's title and the browser's name: "Today · Ensemble - Avast Secure Browser"), and typing in a terminal that shows the `ensemble` command line (on Windows also "Command Prompt - ensemble …" or the program's path as its title). Wayland tells no app where other windows are, so a click or drag by position is refused while an Ensemble window or page shows on the screen at all; element actions stay exact. On macOS, where the driver says where each window is and which is in front, a click or drag is judged by the window at its points, and outside every window (the menu bar) by the app in front (`windowAt`). On Windows it is judged by the window Windows itself finds at each point, as the driver's click does (the session probe's `windows`: `WindowFromPoint`, its top-level window and that window's process, at the pixel the click lands on and the one before it): a window cloaked on another virtual desktop is not there, though the driver lists it on the screen, and an untitled popup is, though the driver does not list it. When the probe cannot say, a click is judged as on Wayland.
- The same for a browser window whose page or address cannot be read (`unknown_page`): it may be showing Ensemble. Clicks by position are refused while one shows, and typing and element actions in it. On macOS that is every window of a browser, also one minimised, hidden or on another Space, whose elements can still be pressed; a browser is an app known by its bundle id (among them Safari and its web apps, `com.apple.Safari.WebApp.*`, and DuckDuckGo, Orion, Comet, Yandex, Waterfox and LibreWolf) or any app LaunchServices would open an https link with (read through `osascript` every ten minutes). On Windows that is every window of a browser known by its program file (Chrome, Edge, Firefox, Brave, Opera, Vivaldi, Arc and other Chromium and Firefox builds) or registered with Windows as one (`Clients\StartMenuInternet` in HKCU and HKLM, and the https handler the owner chose, read by the probe every ten minutes: Avast Secure Browser, Iron, Supermium and the like), minimised or off the screen too; another app's window whose last look showed a web document with an Ensemble address (UI Automation gives Chromium and WebView2 documents' addresses as their value) is an Ensemble page.
- Typing into the desktop's own password prompts (polkit, keyrings; on macOS any window of `SecurityAgent`, `coreautha`, `UserNotificationCenter` or `AuthenticationServicesAgent`). On Windows any action at all in `consent.exe`, `CredentialUIBroker.exe`, `LogonUI.exe` and the like (toolkit `Prompt`), and nothing while User Account Control's secure desktop or the lock screen holds the input (§11.11): only the owner answers them.
- Typing text that holds a saved secret's value or a key's shape, and typing text into a password field. A saved secret goes by reference, `$NAME`, only into a password field: one saved without destinations into any, one limited to websites only on their pages (`secrets.ts`). Its value never comes back.

A refusal is in the computer's ledger (`node.tool.refused` with its rule). Password managers, system settings, terminals, and banking or wallet apps (`sensitive.ts`; on Windows among them Settings, Control Panel, Registry Editor, the Microsoft Store, Windows Security, PowerShell, Command Prompt, Windows Terminal and Credential Manager, by name or program file) are asked about, never refused for being sensitive, on either screen (a snap or Flatpak app does not start on the agent screen at all, §11.3): apps on the agent screen run as the owner, with their files. A click, drag or scroll by position asks about every sensitive app with a window showing, not only the one in front, since the desktop does not say which window the point is in; on macOS and Windows, only about the app whose window is at the point (on Windows, the one Windows finds there; when the probe cannot say, every one that shows). For a node the call answers 428 with `NodeToolAsk` `{capability: "desktop", scope: "app", target: <app id>, screen: "agent" | "owner"}`; the owner's card names the screen ("wants to use Terminal on its own screen", or "on your screen") and offers **This mission**, one answer per app and mission, kept as an `app` rule (`device-tools/policy.ts`). An app the service launched keeps the catalog's id and name it was asked about under at its launch, by its process and the name the desktop shows it under (`gateApp`: Settings, `org.gnome.Settings`, runs as gnome-control-center), when both are the same kind of sensitive app, so one app is one card. Unattended, they are allowed. A coding run asks its person once per app (`allowOrRefuse`, `desktop_app`); a read-only run only looks.

### 11.7 Recordings and evidence

`desktop_record start` records one monitor of a screen into the work's evidence folder under a hidden name; `save` stops it, decodes it, writes its poster and preview, links it to a new name (never over another file) and hashes it.

- One recording runs at a time on each screen. `maxSec` is the length asked, 120 s unless said otherwise, at most 600.
- It keeps going past `maxSec` by half again, at least 15 s more (`recordingCapSec`: 10 → 25 s, 120 → 180 s, 600 at most), and stops by itself only then. So opening an app, typing an address or a page loading after `start` is not cut off before `save`.
- `save` also writes the video's last frame as a screenshot (`media.check`'s `last_path`, Linux) and returns it with the answer, so the agent sees how the clip ends. With it, the answer says to send the clip only if that frame shows what was asked.
- One that stopped at its length limit says it may end before the result. The agent should discard it and record again with everything ready first, never sending a clip cut off before the result.
- A web page opening is filmed with `browser_record {url, seconds}` instead (finding 20 of eval-v2). A recording that stopped by itself and is not saved within 10 minutes is dropped, and one the helper lost (it stopped) is deleted at once: no hidden `.desktop-recording-*.part` file stays in an evidence folder, and the first use of desktop control in a runtime removes ones a stopped runtime left. `desktop_observe` and `desktop_zoom` with `share: true` copy that look's screenshot, the picture the model got, into the work's evidence folder (`screenshot.jpg`, `screenshot-2.jpg`, a zoom's `screenshot-detail.png`, never over another file: `DesktopService.shareCapture`), on either screen; a look at elements only has none to share (`bad_input`). For a node the server grants the upload first (`uploadId`) and the tool's answer says when no picture came back. A saved recording, a shared screenshot, and `capture_screenshot` and `capture_video` with `target: "desktop"` (`capture.ts`), become evidence held for the owner's preview (§4.11). A screenshot also says what it shows (`shown`: the app in front and its window, the other apps showing and what flags it, read from accessibility at the moment of its picture, the windows with a look that `share`s; `shownOnScreen` in `owner-asked.ts`), which the server uses to send one the owner asked for without the preview ([35 §8.16.5](35_ENSEMBLE_NODE.md#8165-your-screen)); a recording says nothing of the kind and always keeps the preview. On macOS and Windows the recording is cua-driver's, checked from its MP4 index, without a poster or preview (§11.10, §11.12).

### 11.8 Readiness and requirements

A Linux, macOS or Windows computer reports `capabilities.desktop: 1` and `capabilities.desktopReadiness` (`ready`, `session` `wayland`, `x11`, `macos`, `windows` or `none`, `consent` `remembered` or `ask`, `recorder`, `reason` for the owner's screen, `agentScreen` with `ready`, `version` and `reason`, and on macOS `permissions`, `background` and `note`, which says when Cua Driver's own daemon answers on its socket, `~/Library/Caches/cua-driver/cua-driver.sock`, and which the Hub's Connected computers list shows in an ⓘ, §11.9, and on Windows `background` and `checks`: `interactive`, `uia`, `screenshot` and the main monitor's `scale`) on its heartbeat (`readiness.ts`); the capture summary's `desktop` target says the same for the owner's screen. The server offers desktop calls only to a computer with `capabilities.desktop` (a computer without it is answered with its readiness's reason, or that it needs an update) and, except `desktop_status`, only when one of its screens is ready or, on macOS and Windows, `background` is true.

On Linux both screens need Python 3 with GObject bindings, AT-SPI and GStreamer's PipeWire source: on Ubuntu or Debian `python3-gi gir1.2-atspi-2.0 gir1.2-gstreamer-1.0 gstreamer1.0-pipewire gstreamer1.0-plugins-good` ([26](26_CLI.md)). The owner's screen needs a desktop session with `xdg-desktop-portal` (RemoteDesktop and ScreenCast). The agent screen needs the user's PipeWire running, `dbus-daemon`, `at-spi-bus-launcher` and a GNOME Shell whose help lists `--headless`, `--virtual-monitor` and `--wayland-display`.

On macOS it needs macOS 13 or later (15 or later for video), the Ensemble app installed (it carries Cua Driver), and Accessibility and Screen Recording turned on for Cua Driver, never for Ensemble itself (§11.9). The readiness comes from a short-lived Cua Driver started the way desktop control starts it: its `check_permissions` and a 32-pixel screenshot, checked again after a minute while one fails and after ten minutes once all work. It is `ready` only when Accessibility, Screen Recording and the screenshot all worked; `background` when Accessibility alone works, so elements can be read and pressed without screenshots. In the app's own runtime a second check, read-only (the driver in embedded mode without the launcher, so its answer is the app's), reports it not ready (`ready` and `background` false, so a node gets no desktop call but `desktop_status`) while Ensemble itself holds either grant, which everything it starts would inherit: "System Settings › Privacy & Security: turn Ensemble off under Accessibility and under Screen & System Audio Recording (desktop control uses Cua Driver, which has grants of its own)."

On Windows it needs Windows 10 or 11 with the Ensemble app or the `ensemble` command line (each carries Cua Driver, §11.11), Windows PowerShell 5.1 for the session probe, and the owner's own signed-in session: not a service's session 0, not a disconnected remote desktop. The readiness comes from the session probe's `state` and a short-lived Cua Driver's 32-pixel screenshot, checked again after a minute while one fails and after ten minutes once all work. It is `ready` only when the session is interactive, UI Automation answers and the screenshot is not black; `background` when the session is interactive and UI Automation answers (a locked screen or a User Account Control prompt fails only the screenshot, and says so). `consent` is `remembered`: Windows asks nothing. `recorder` is `mp4` only where ffmpeg is installed (§11.12).

### 11.9 macOS: setup and permissions

On macOS the owner's screen is driven by Cua Driver (cua-driver, MIT, [github.com/trycua/cua](https://github.com/trycua/cua/tree/main/libs/cua-driver)) at the version pinned in `apps/hub-api/desktop-helper/macos/cua-driver.json`: 0.56.6. `scripts/fetch-cua-driver.mjs` checks its universal (arm64 and x86_64) release archive against the pinned SHA-256 and copies `CuaDriver.app` out of it unchanged (bundle id `com.trycua.driver`, signed with Cua AI's Developer ID, team `YCK386LBJ7`, and notarized) into the app's sidecar at `sidecar/bin/CuaDriver.app` ([DESKTOP.md](DESKTOP.md)). `MacosCuaDriver` (`drivers/macos-cua.ts`, on the adapter it shares with Windows, `drivers/cua-adapter.ts`) speaks the helper protocol of §11.2 to `DesktopService` and turns each request into MCP tool calls over the driver's stdin and stdout (`drivers/mcp-stdio.ts`, which skips any line that is not a JSON-RPC message object); a driver that reports another version is not used.

| Part | How |
| --- | --- |
| Process | `ensemble-disclaim <CuaDriver.app>/Contents/MacOS/cua-driver mcp --direct`, started on first use. `ensemble-disclaim` (`desktop-helper/macos/disclaim.c`) replaces itself with the driver (`posix_spawn` with `POSIX_SPAWN_SETEXEC`, so the process id and the pipes stay) after `responsibility_spawnattrs_setdisclaim`, which makes the driver its own responsible process. It starts nothing when that fails, and nothing but the Cua Driver beside it (the same file once links are resolved) as `mcp --direct`: anything else exits 64. The driver gets `HOME`, `USER`, `LOGNAME`, `LANG`, `TMPDIR`, `LC_*`, a system `PATH`, its own folder `<data>/desktop/cua-driver` (`CUA_DRIVER_RS_HOME`), `DO_NOT_TRACK=1`, `CUA_DRIVER_RS_TELEMETRY_ENABLED=0`, `CUA_TELEMETRY_ENABLED=0`, `CUA_DRIVER_RS_UPDATE_CHECK=0`, `CUA_DRIVER_PERMISSION_MODE=standard` and `CUA_DRIVER_DISABLE_RUN_SCRIPT=1` (`cuaDriverEnv`), and nothing else of the runtime's environment: no model key or token. It answers on the runtime's pipes only: `--direct` starts no daemon and opens no socket (the daemon's, `~/Library/Caches/cua-driver/cua-driver.sock`, would answer any process of the user). Every call has a deadline; one answered late ends the driver (`SIGKILL`) and is `ran: maybe`. A request whose work ended (its run let go) or that began before desktop control stopped goes no further at its next driver call (`ran: yes` once it acted); stopping waits 4 s for the request under way, then kills the driver. It starts again after a crash, at most 5 times in 10 minutes |
| Where it runs | Any runtime on the Mac that finds the driver and its launcher: in `ENSEMBLE_CUA_DRIVER_DIR`, beside the sidecar's Node (`<sidecar>/bin`), or in the Ensemble app installed in `/Applications` or `~/Applications`, so a runtime the `ensemble` command line started uses the app's. Without it, desktop control answers that a Mac needs the Ensemble app |
| Permissions | Accessibility (reading and acting in other apps) and Screen Recording (screenshots and recordings), held by Cua Driver: macOS lists and asks about "Cua Driver", and its grants follow Cua's signature, so they stay through Ensemble's updates. Ensemble itself needs neither, so nothing else it starts (`computer_run` commands, coding agents, MCP servers) inherits them; any of them can still run Cua Driver itself (below). They are proven by the driver's `check_permissions` and a real screenshot before screen control starts. A check that finds one missing has macOS ask the owner, at most once in ten minutes for the same missing grants, through Cua Driver's own permission host (`open -n -W -g <CuaDriver.app> --args __permissions-host-request --result-file <file in the user's temporary folder>`, Accessibility first), so the prompt names Cua Driver; the driver then starts again, since macOS keeps a process's answer. The fix is said word for word: "System Settings › Privacy & Security › Accessibility: turn on Cua Driver, the desktop driver Ensemble starts (macOS lists it once it has asked; otherwise click +, press ⌘⇧G and paste <path of CuaDriver.app>).", and the same with "Screen & System Audio Recording" ("Screen Recording" before macOS 15). Elements alone need only Accessibility |

**What the grants allow outside Ensemble.** Once Cua Driver holds Accessibility and Screen Recording, any command that runs as the owner can drive the screen through it, an agent's own shell included (`computer_run`, a coding agent's terminal): it can start Cua Driver's daemon (`<CuaDriver.app>/Contents/MacOS/cua-driver serve`, which makes itself its own responsible process) and send it tools (`cua-driver call <tool>`), or start its direct mode through `ensemble-disclaim`. That takes screenshots and recordings and presses any element without asking, Allow on Ensemble's own card included. Ensemble's floor and asks (§11.6) cover Ensemble's desktop tools only. The Seatbelt sandbox allows by default and does not stop it (a sandboxed command cannot reach the daemon's socket, but direct mode needs none), and a copy of the signed bundle elsewhere keeps its identity and its grants. `ensemble-disclaim` starts nothing but Cua Driver, but that is no boundary: any program can disclaim responsibility itself. It is the same on Linux, where any process of the user can read and press other apps' elements through AT-SPI. Turn Cua Driver off in both lists when desktop control is not wanted. A standalone install of Cua Driver has the same bundle id and team, so it shares the grants, and `desktopReadiness.note` says when Cua Driver's daemon is running. A process Ensemble starts can also make macOS ask for a grant under Ensemble's name; if the owner allows it, the readiness check of §11.8 reports desktop control not ready until they take it back. A runtime the `ensemble` command line started in a terminal is that terminal's: what it starts inherits the terminal's grants, which Ensemble does not check.

### 11.10 macOS: how control works and limits

How each part of desktop control works on a Mac through Cua Driver (§11.9), and what it cannot do there:

| Part | How |
| --- | --- |
| Screen | The main display at its full pixel size (`get_desktop_state`, written to a file in `<data>/desktop/cua/shots` and read back, or in the answer when the driver will not write it): a look is a PNG at most 1568 pixels on its long side, a zoom is cut from a full-size capture (`drivers/png.ts`), and whether the screen changed is a hash of a 400-pixel capture without the menu bar. Coordinates go to the driver in the display's pixels, divided by how much smaller than the display its latest picture was: the driver reads a desktop action's x and y in that picture's pixels (`cua-adapter.ts`) |
| Elements | `list_apps` and `list_windows` (the app in front, every window's place and order), and `get_window_state` of an app's front window, tree only: ids `e<index>` for the driver's element tokens, roles in AT-SPI's words (`push button`, `text`, `password text`, `check box`, `switch`, `page tab`), name, value (never a password field's), states, actions, and the box inside the window in points. Which element has the keyboard is not read. Every window of a browser counts as a page that cannot be read (§11.6), also one that does not show |
| Background steps | On an element id, through accessibility, without the owner's pointer or keyboard: `press`, `toggle` and a left `click` (`click` with the element's token), `set_text`, and `select` by name (`set_value`), `type` (`type_text` into the element), `key` (`press_key` or `hotkey` to the element) and `scroll` (into view). `type` and `key` aimed at an element go this way in the foreground too; `focus` is not available. `desktop_open` and `open` steps open the app behind the owner's windows (`launch_app` never takes the front), without asking for the owner's screen |
| Foreground steps | With the owner's pointer and keyboard (asked once per mission, §11.1): `click`, `move`, `drag` and `scroll` at the display's pixels (`scope: "desktop"`, `delivery_mode: "foreground"`), and `key` (`cmd`, `option`, `ctrl`, `shift`, `fn` with `Return`, `Escape`, `Tab`, `BackSpace`, arrows, `F1` to `F12` or one character) and `type` to the app in front. `type` goes 8 characters at a time. Before each chunk it checks the window on top (`list_windows`), and every fourth chunk the app in front too; it stops, `partial`, when the app or window in front changed, a password prompt opened or the floor refuses the window now in front, when the owner used the keyboard or mouse after the last chunk (`HIDIdleTime` 40 ms shorter than the time since it, the clock read before `ioreg`, after a 120 ms pause), which gives the computer back to the owner, when one more chunk would not fit in the call's time, saying how many characters went in and where to go on, and before the next chunk when its run ended or desktop control stopped. A failure once something was typed is `ran: yes` with the count, so a retry does not type it twice. An `open` step in the foreground brings the app to the front (`bring_to_front`), which only activates it: input just before it stays the owner's |
| Verdicts | The driver's `effect`: `confirmed` (it read the value or state back), `partial`, and `suspected_noop`, which is `no_effect`; `unverifiable` goes on to §11.5's checks, so it is the screen's verdict, or `unknown` after a look at elements only. A refusal did not run: `background_unavailable` and the driver's other foreground-only cases are `needs_screen`, a stale element token is `element_gone`, a missing grant is `consent_needed` with its fix |
| Idle, lock and notices | `ioreg`: `HIDIdleTime` and `CGSSessionScreenIsLocked`. `desktop_handoff`'s notice is a notification (`osascript`) |
| Recording | The driver's `start_recording` with video (ScreenCaptureKit, H.264 in MP4, macOS 15 or later; earlier ones answer `unsupported`) into `<data>/desktop/cua/recordings/<id>`; saving moves the MP4 alone into the evidence folder and deletes the folder with the driver's notes of each action. Length, size and frames come from the MP4's index (`drivers/mp4.ts`). A saved secret is never filled in while a recording runs |
| Agent screen | None: calls work on the owner's screen, and one that names the agent screen answers that macOS has none |

The `desktop-tasks` skill (`skills/desktop-tasks/SKILL.md`) gives the agent the way of working on a Mac's or Windows PC's owner's screen, with Apple Reminders (add, title, Return), Clock (alarms under its Alarms tab) and Notepad (type, read it back) as the worked examples, and Microsoft Store installs through `winget` with `computer_run`.

### 11.11 Windows: setup and the session probe

On Windows the owner's screen is driven by Cua Driver's `cua-driver.exe`, the same project and version as on macOS, pinned with the SHA-256 of each architecture's release archive and of the program itself in `apps/hub-api/desktop-helper/windows/cua-driver.json`. `scripts/fetch-cua-driver.mjs --windows x64|arm64` takes the program out of the archive unchanged and, on Windows, checks its Authenticode signature (valid, signed by Cua AI, Inc.); the Ensemble app's sidecar and the `ensemble` command line's both carry it at `sidecar/bin/cua-driver.exe` ([DESKTOP.md](DESKTOP.md)). `WindowsCuaDriver` (`drivers/windows-cua.ts`) shares the macOS driver's mapping of the helper protocol onto MCP tool calls (`drivers/cua-adapter.ts`).

| Part | How |
| --- | --- |
| Process | `cua-driver.exe mcp --direct --no-overlay`, started on first use: the driver's runtime in its own process, on the runtime's pipes only. It starts no daemon and opens no named pipe or port (only `cua-driver serve` would), and draws no cursor of its own. Its UIAccess worker, `cua-driver-uia.exe`, is not shipped. It gets Windows' own variables (`SystemRoot`, `windir`, the user's folders, `TEMP`, the `PATH` with ffmpeg's folder when ffmpeg is found), its folder `<data>\desktop\cua-driver` (`CUA_DRIVER_RS_HOME`) and the same telemetry, update and script switches as on macOS (`windowsCuaDriverEnv`), and nothing else of the runtime's environment: no model key or token. Deadlines, a late answer ending the driver, cancelling and restarts are as on macOS (§11.9) |
| Where it runs | `ENSEMBLE_CUA_DRIVER_DIR`, else beside the sidecar's Node (`<sidecar>\bin`). Without it, desktop control answers that this Ensemble was installed without Cua Driver |
| Permissions | None: Windows has no grant for reading other apps' elements or sending input, so any program the owner runs, an agent's own shell included, can already do what Cua Driver does, and a copy of it inherits nothing. Apps that run as administrator are out of reach (Windows keeps a program's input from apps with more rights): the driver refuses them (`background_uipi_blocked`), and the agent is told to hand them to the owner. An Ensemble that itself runs as administrator gives the driver the same rights, which `desktop_status` says (`driver`) |
| Session probe | `powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File desktop-helper\windows\probe.ps1` (Windows PowerShell 5.1, with a little C# compiled by `Add-Type`), started with the driver and speaking the helper protocol of §11.2 (`windowsProbeCommand`, with Windows' own variables only). It reads and shows only: idle time (`GetLastInputInfo`), the desktop that gets input (`OpenInputDesktop`: `Default` while the owner's desktop shows; the lock screen and User Account Control's secure desktop take it), whether `consent.exe` runs, the session (its id, 0 for a service's, its connect state, whether its window station shows), whether Ensemble runs as administrator, UI Automation, the monitors with their DPI, the window with the keyboard (`GetForegroundWindow`), the windows DWM cloaks (on another virtual desktop, a suspended app's frame: the driver lists them on the screen, desktop control does not count them as showing), the top-level window and process at screen points (`windows`, §11.6), the browsers Windows has registered (`browsers`), and the handoff's notice, a toast. It never sends input, takes no screenshot and opens no port. Where a policy blocks it, idle time, the lock and User Account Control prompts cannot be read, and `desktop_status` says so (`session`: `untested`) |
| Readiness | The probe's `state` and a 32-pixel screenshot that must not be black (§11.8) |

**User Account Control and the secure desktop.** Nothing can type or click on Windows' secure desktop, which a User Account Control prompt and the lock screen take. While it holds the input, every look and step on the owner's screen is refused (`screen_locked`), typing stops between chunks, and for User Account Control the agent is told: "A User Account Control prompt is open on Windows' secure desktop: only your owner can answer it (nothing can type or click there). Hand it to them with desktop_handoff, saying what it is for, and wait." A prompt that shows on the owner's desktop instead (`consent.exe`, `CredentialUIBroker.exe`, `LogonUI.exe`) is refused by the floor (§11.6). A Microsoft Store app is installed with `computer_run`: `winget install --id <Store id> --source msstore --accept-package-agreements --accept-source-agreements`; when that asks for User Account Control, the agent hands the prompt to the owner and waits.

### 11.12 Windows: how control works and limits

How each part of desktop control works on Windows through Cua Driver (§11.11), and what it cannot do there:

| Part | How |
| --- | --- |
| Screen | The main display at its full pixel size (`get_desktop_state`). The driver is per-monitor DPI aware, so pictures, window places and clicks are all in screen pixels at any scale; `desktop_status` gives the scale (`dpi`). A look is a PNG at most 1568 pixels on its long side, and whether the screen changed is a hash of a 400-pixel capture without its bottom 6% (the task bar's clock). A black test screenshot does not start screen control. Clicks go to the driver as on macOS (§11.10). Other monitors are reached through their windows' elements |
| Elements | `list_apps`, `list_windows` (each window's program file, place and order, and whether it is minimised or off the screen; one the probe says DWM cloaks does not show) and `get_window_state` of an app's front window: UI Automation's control types in AT-SPI's words (`Button` is `push button`, `Edit` `text`, a password field `password text`, `CheckBox` `check box`, a button that toggles `toggle button`, `TabItem` `page tab`), name, value (never a password field's), states (`editable`, `checked`, `selected`) and actions (`press`, `toggle`, `select`, `expand`, `set value`, `text`, `scroll`). An app's id is its installed entry's (what `desktop_apps` lists), else its program file. Which element has the keyboard is not read |
| Background steps | On an element id, through UI Automation, without moving the owner's pointer or taking the focus: `press`, `toggle`, `select` and a left `click` (`click` on the element's token: Invoke, Toggle, SelectionItem or ExpandCollapse), `set_text` (`set_value`), `type` (`type_text` on the token, added to the end of the element's text; a classic Win32 text box of a window that never had the focus drops it, and the step is `no_effect`, saying to click into the field in the foreground), `key` (`press_key` or `hotkey` posted to the element's window; a combination its app takes only from the keyboard is refused as needing the screen) and `scroll` into view. `desktop_open` and `open` steps start the app without activating its window (`launch_app`; a packaged app by its AppUserModelID), without asking for the owner's screen; an app that already runs with a window is used as it is, since Windows would start a second copy, and the wait for a new window also takes one that shows under another process of the same app (one that ran already, or a packaged app's host) |
| Foreground steps | As on macOS (§11.10), with Windows' keys: `ctrl`, `alt`, `shift` and `win` (a Mac's `cmd` is `ctrl`) with `Return`, `Escape`, `Tab`, `BackSpace`, `Delete`, arrows, `F1` to `F12` or one character, sent to the app in front. `type` goes 8 characters at a time with the same checks between chunks, except that the window typing goes to is the one with the keyboard (the probe's `GetForegroundWindow`), compared before every chunk, so another window taking the keyboard stops it at the next chunk even when the windows' order stays (an always-on-top window above both); the owner's input is the probe's idle time, and a prompt or the secure desktop taking the input stops it too. When the probe does not say which window has the keyboard, nothing is typed and no key is sent. An `open` step in the foreground brings the app to the front (`bring_to_front`); when Windows' foreground lock keeps another window there, its window is raised but the step is `partial` ("it did not come to the front"), and a click into the window brings it forward. The no-name key `bring_to_front` presses for the lock is the agent's input, not the owner's |
| Verdicts | As on macOS. A refusal for a window of an app that runs as administrator says to hand it to the owner |
| Idle, lock and notices | The session probe (§11.11) |
| Recording | The driver's `start_recording` with video, through ffmpeg (`gdigrab`, H.264 in MP4), which Ensemble does not include: found on the `PATH`, in winget's folders, Chocolatey's or `C:\tools\ffmpeg`. Without it `recorder` is null and recording answers `unsupported` with the fix: "install it (winget install Gyan.FFmpeg), then restart Ensemble". Saving and checking are as on macOS |
| Agent screen | None: calls work on the owner's screen, and one that names the agent screen answers that Windows has none |

## 12. Your own tools on the computer

A local (stdio) MCP server runs on one paired computer, which keeps its command, arguments, folder and environment; the web learns only its name and tools. Add one with `ensemble mcp add <name> [--env NAME[=VALUE]] -- <command> [args…]` ([26](26_CLI.md)); `--env NAME` takes the value from the shell, so a token is never typed on a command line. The runtime saves it in `local-tools.json` in its state folder (mode 0600, at most 20 servers), starts it at once to read its tools, and keeps one connection per server while it is used (`local-tools/`). `ensemble mcp local` lists them and says which did not start and why; `ensemble mcp local refresh <id>` reads the tools again.

**What the web sees.** The heartbeat's capabilities carry `localMcp: 1` and `localServers`: each server's id, name, state (`ready` or `error` with the reason) and tools (name, title, description, input schema, whether it only reads, whether it destroys), at most 60 tools a server and 8,000 characters a schema; never its command, arguments or environment (`localToolCapabilities`).

**Who can use it.** The owner's own assistant chats and agent turns (`localDevices: "own"`: every computer the owner paired and has not revoked), and the runs on that computer (`localDevices: [that computer]`, with the run's job as the caller). A guest in a shared space, a node's turn, an API key, an OAuth grant and an outside app reach none. The tools are named `local_<server>_<hash>_<tool>`, at most 60 together in a chat; a write tool asks for approval like any other app's.

**The Tools picker.** Each server is one app, `localmcp:<device id>:<server id>`, with `source: "local"` and the computer's name; a tool is switched off as `localmcp:<device id>:<server id>/<tool>`. It is blocked "<Computer> is offline" while that computer is offline, and "Set up on <Computer>" while its server did not start.

**A call.** The web checks the computer is the caller's and online, then relays `localmcp.request {server, tool, input, caller, owner}` (`askDeviceFor`, 75 s). The computer checks the server and tool against its own list again (404 for one it does not have, 409 for a server that did not start), calls it, and answers with its text and structured content, at most 60,000 characters; the call is in its AI activity log. A computer revoked after the tools were listed is refused at the next call. An editor on that computer reaches the same servers through `ensemble mcp`, whose `ensemble_local_tools` and `ensemble_local_call` call the runtime's loopback API.

### 12.1 Tools that are not MCP

A tool of the owner's own can also be one web request or one script, declared on the computer with a name, a description, a JSON Schema for its input (checked with `providerSafeSchema`; a schema the models would need trimmed is refused) and whether it only reads (`ensemble tools add-http` / `add-script`, [26](26_CLI.md)). It is kept beside the local servers in `local-tools.json`, at most 30 (`local-tools/custom.ts`).

- **A web request** (`--url`, `--method`, default POST, `--header 'Name: value'`): the input goes as JSON in the body for POST, PUT and PATCH, or as the query for GET and DELETE. The address is https, or http to this computer itself; it never holds a user name, a password or a secret. A header may name one saved secret as `{{NAME}}`; the call then goes through `secret_http` ([35 §8.7](35_ENSEMBLE_NODE.md)): only to the origins the owner allowed for it (`ensemble secrets allow NAME <origin>`), the value never seen by the model and hidden in the answer, and the use is in the ledger as `secret.use` with `via: "custom_tool"`. A redirect is never followed, and an answer is cut at 64 KB.
- **A script** (`--cwd`, `--env NAME[=VALUE]`, then `--` and the program with its arguments): run on the computer without a shell, with the input as JSON on its stdin and its stdout as the answer; a non-zero exit is an error with the end of its stderr. It is stopped after 60 seconds.

**What the web sees.** `localCustom: 1` and `localCustomTools`: each tool's id (`<name>-<6 hex>`), name, title, description, input schema, whether it only reads, its kind (`http` or `script`) and state (`error` when its program is not found); never its address, headers, secret's name, program, arguments or environment (`reportedCustomTool`).

**Who can use it** is the same as a local server's. It is offered as `local_tool_<hash>_<name>` before the servers' tools, a tool that does not only read asks for approval, and in the Tools picker it is one app, `custom:<id>`, with `source: "custom"` and the computer's name, blocked the same way. A call is relayed as `localtool.request {tool, input, caller, owner}`; the computer checks the tool is still declared with that id (404) and can run (409), runs it, answers with its text (at most 60,000 characters), and ledgers `localtool.call` with the tool and who it was for, never the input or output. Ensemble's servers never run the owner's code.

Not in scope: running code on Ensemble's servers, and sharing one computer's server or tool with another computer.

## In the code

### 4.1 Account and device routes

| Method | Route | Purpose |
| --- | --- | --- |
| POST | `/api/devices/pair`, `/api/devices/register` | Issue (a signed-in page or the phone app) / redeem a pairing code |
| GET | `/api/devices/self` | The paired computer's own id and the account it belongs to (device token) |
| GET | `/api/devices` | The person's computers and capabilities (a signed-in page or the phone app) |
| PATCH / DELETE | `/api/devices/:id` | Rename / revoke an owned computer |
| POST, GET | `/api/devices/:id/code`, `/api/devices/:id/terminal`, `/api/devices/:id/terminal/output` | Code and terminal relay for the browser and the phone app (§4.7) |
| DELETE | `/api/devices/self` | Device-initiated removal |
| POST | `/api/devices/self/heartbeat`, `/api/devices/self/claim` | Refresh state and leases; claim eligible work |
| GET | `/api/devices/self/jobs/:id/attachments/:fileId` | Download an attached original (§4.5) |
| POST | `/api/devices/self/jobs/:id/progress`, `/ask`, `/files`, `/evidence`, `/complete` | Report, ask a saved question, send changed-file text (§4.6) and the files the worker attached (§4.11), settle with the worker's report. Progress may carry `observed` (what the agent says it runs with: `model`, `effort`, `context`, `contextTokens`, `fast`) when it changes, and complete `totals.observed` ([30 §3.4](30_ENGINES.md#34-what-the-agent-says-it-runs-with)) |
| POST | `/api/devices/self/jobs/:id/team` | A team lead's run tool (`{name, args}` → `{text}`: `ensemble_delegate`, `ensemble_message_role`, `ensemble_team`, `ensemble_answer_role`) under the job's lease (`x-ensemble-job-lease`), in the computer owner's own space: the role's child thread is made here, for the same computer (§4.7) |
| POST | `/api/devices/self/jobs/:id/reattach`, `/resume` | After an outage: take back a run that kept going, or carry on one lost to a restart (§3) |
| GET | `/api/devices/self/cloud-runs` | The cloud runs this computer started and follows: each with its lease, the request, its last state and whether it was stopped; one whose lease ran out is listed for 30 days to be taken back with `/reattach` ([43](43_CLOUD_RUNS.md)) |
| GET / POST | `/api/devices/self/cloud/github`, `/api/devices/self/jobs/:id/copilot` | Whether the person's GitHub connection reaches Copilot's cloud agent; a Copilot cloud run's start or read made by the web with that connection, for the computer holding the run's lease. The token stays on the web ([43](43_CLOUD_RUNS.md)) |
| GET / POST | `/api/devices/self/decisions/:id`, `/api/devices/self/decisions/:id/close` | Read an answer / close a decision answered locally, or withdraw it (`expired`) when the agent stopped waiting |
| POST | `/api/devices/self/file-requests/:id`, `/code-requests/:id`, `/terminal-runs/:runId/output`, `/tool-runs/:runId/output` | The computer's answers to relayed requests, and the longer output of a node's command (§4.10); 409 for an answer from another runtime than the one that claimed the request (§2) |
| POST | `/api/devices/self/code-requests/:id/claim` | A runtime takes a relayed request that changes something on the computer before it acts on it; 409 when another runtime of that computer took it, 410 when nobody waits (§2) |
| POST | `/api/devices/self/evidence-uploads/:uploadId` | A file the web asked for by an upload id: a node's capture, or a held file released or previewed (§4.11) |
| GET | `/api/devices/self/node-files/:downloadId` | A file of the owner's Ensemble Files a node puts on this computer (files `save`, §4.10), once, by the download id the web gave that call (410 for another computer or a second fetch) |
| POST | `/api/devices/self/node-file-changes` | Original-file references collected by a node's tools and commands; authenticated device and owned turn, one private card updated per turn/computer ([35 §8.18](35_ENSEMBLE_NODE.md#818-original-files-in-the-node-workspace)) |
| POST | `/api/devices/self/jobs/:id/live` | The latest small picture of a run's browser tab, under its lease (§10.1) |
| POST | `/api/devices/self/nodes/device-codes`, `/api/devices/self/nodes/logins` | A sign-in code a node's command printed (`NodeDeviceCodePost`, again with `status` when it ended), or a sign-in page it opened (`NodeCliLoginPost`): the server finds the command's conversation by its run id (`operation`) and posts the owner's card; 404 when no such command of that node runs on this computer (`capabilities.cliLogins`, §4.10) |
| POST | `/api/devices/self/takeovers/:id/frames`, `/api/devices/self/takeovers/:id/state` | A takeover's encrypted frames (the server keeps only the latest, for 30 s; 410: nobody controls it any more), and that this computer ended it itself, with why (`signed_in` and `passed` when the sign-in in it was seen done; protocol 8, §10.1) |
| POST | `/api/devices/self/live/:liveId/ended` | A node's terminal session or watched tab ended on this computer (`LiveEndedPost {reason, exitCode?}`): its live card ends (`capabilities.live`, §10.4) |
| POST | `/api/devices/self/jobs/:id/logins` | A run's agent waits for its owner to sign in, under its lease: the server raises the card where the run is followed and answers its id, or `null` (protocol 8, §10.1) |
| POST | `/api/devices/self/logins/:loginId/state` | A sign-in the computer saw end by itself (`logins` 2: signed in, a human check passed, its work gone, its time out, or a problem while it waits): that computer's card follows, and its node is woken unless its own `browser_login_check` already told it ([35 §8.16.1](35_ENSEMBLE_NODE.md#8161-signing-in)) |
| POST | `/api/devices/self/logins/:loginId/state` | A sign-in changed on this computer by itself (`LoginStatePost {status, message?, via?}`: seen done, its tab or work gone, its time run out, or a problem the card should show): the server updates its card (`logins: 2`, §10.1; a 404 is ignored) |
| GET | `/api/devices/self/model-keys` | The account's model keys (§4.2) |
| GET | `/api/devices/self/skills/manifest` | The enabled skills of every space the account owns (`SkillManifest`: each skill's SHA-256, kind, source, licence, and each space's *Let editors find my skills*), with an `ETag`; `304` for a matching `If-None-Match` (§4.2) |
| GET | `/api/devices/self/skills/:id/body` | One of those skills' `SKILL.md` text, `ETag` its SHA-256 |
| GET / POST | `/api/devices/self/included`, `/api/devices/self/included/turn` | Included models (§4.9) |
| GET / POST | `/api/devices/self/assistant-turns/:id` and `/files/:fileId`, `/tool`, `/ask`, `/stream`, `/done` | Assistant turns on a subscription and the files on their message (§4.9); `/ask` asks a node's owner about one of the agent's own calls; 409 for a runtime other than the one that read the turn first |
| POST | `/api/devices/self/activity` | This computer's part of its owner's AI activity log (`ActivityPost`, at most 200 entries: its agents' tool calls, agent tasks' prompts and answers, errors and warning or error log lines), stored on the account it is paired with; a run named by its web id is kept only when it is that account's ([07 §1.4](07_MODULE_GOVERNANCE_AUDIT_METRICS.md#14-the-ai-activity-log)) |
| GET | `/api/devices/self/events` | Wake-up stream; a newer runtime's stream ends an older one's with `device.replaced` (§2) |

`scope=device` is not an account token; device routes have their own allowlist and authentication. Pairing does not allow minting other tokens.



### 4.3 Local routes

`GET /api/remote`, `POST /api/remote/pair`, `/unpair`, `/folders`, `/skills/prune` (`ensemble skills prune`, [04 §2.3](04_MODULE_SKILL_FORGE.md#23-the-skills-block-pointers-not-copies)) and `DELETE /api/remote/folders/:label` manage the runtime locally, and so do `GET`/`POST /api/remote/local-mcp`, `POST /api/remote/local-mcp/:id/refresh`, `/:id/call` and `DELETE /api/remote/local-mcp/:id` for local MCP servers (§12), and `GET`/`POST /api/remote/local-tools` and `DELETE /api/remote/local-tools/:id` for the tools that are not MCP (§12.1). A hosted job cannot set Code folders, trust or web-control settings. [26](26_CLI.md) lists the CLI commands.



### 4.8 Protocol and compatibility

`remote/contract.ts` and the computer's receiver define the supported operations; each job records its protocol (changed-file text needs protocol 3, Code and terminal relays protocol 4, secret scopes, the worker's report, evidence and node tools protocol 6, held captures, a video's poster and preview, a node's browser and capture tools, `evidence.request` and the live view protocol 7, sign-ins (`login` in a browser answer, `login.resolve`, `ROUTES.runLogin`, and with `logins: 2` `ROUTES.loginState`) and takeovers (`takeover.*`, `ROUTES.takeoverFrame`, `ROUTES.takeoverState`) protocol 8, the `sub_agent` events that record a run's children protocol 9, a claim's `cloud` and progress's `cloud` state protocol 10, sent only to a computer with `capabilities.cloudRuns`: [43](43_CLOUD_RUNS.md)).

An optional field an older server does not know is left out by it, so it needs no new protocol: `observed` on progress and complete is one (2 November 2026), a claim's `mission` another (§4.12), a claim's `project` (the brief of the task's Ensemble project for a run by the person's own agent, which the computer keeps in the project's folder: [41 §2](41_AGENT_SESSIONS.md#2-one-folder-per-project)) a third, `related`, `sessionChoice` and `newSession` (what the computer chooses the run's agent session with: [41 §4](41_AGENT_SESSIONS.md#4-choosing-a-session)) more, a claim's `acceptance` with complete's `completion` (a run's checks run again on the computer: §4, *Check the work before the task is done*) another, a claim's `keepsProcesses` (a node's session run outside a plan or a chat turn keeps what its agent left running when it ends: [24 §6](24_DESKTOP_SANDBOXING.md#6-commands-and-processes)) another, and a claim's `team` (a thread's team, §4.7, sent only to a computer with `capabilities.team`) the latest; what the web does with `completion` waits for `capabilities.runVerification`.

Until a computer runs a release that sends it, its runs show their observed settings as "not reported", except the agent's model from its `engine` event.

The server and UI check advertised capabilities and name the update an outdated computer needs: the coding agents a runtime can run are in `capabilities.engines` (`deviceEngines` in `devices/labels.ts`; a runtime without the list has Claude Code, Codex and Cursor's agent), so GitHub Copilot is refused for an older one. Existing jobs keep their own protocol and evidence.



### 10.5 Tests and limits

`src/logins/logins.test.ts` and `src/node/logins.integration.test.ts` cover sign-ins and saved logins, `src/logins/signin.integration.test.ts` sign-ins seen done, human checks, the clean browser (a popup followed, its session moved into the node's tab, a window on the computer) and one-time codes, `src/takeover/takeover.test.ts` and `src/node/takeover.integration.test.ts` taking over, `src/device-tools/terminal-sessions.test.ts` and `src/node/live.integration.test.ts` live terminals and live views, `src/browser/clean.test.ts` the clean browser ([35 §11](35_ENSEMBLE_NODE.md#11-verification)).

`src/browser/broker.integration.test.ts` and `src/capture/capture.integration.test.ts` drive a headless Chromium against a local server, including a one-second CSS animation recorded at 30 fps and checked frame by frame in the encoded video; `src/browser/browser.test.ts`, `src/capture/capture.test.ts` and `src/capture/leases.test.ts` cover the rest without a browser; `src/capture/runtime.test.ts` the owner's privacy rules as the runtime gives them, and `src/capture/sandbox.test.ts` an app in bubblewrap reaching its own display's socket and cookie and not another display, Ensemble's data or a credential variable.

The web tools: `src/browser/web-tools.test.ts` without a browser (the HTML reader, Markdown, products and prices, links, places, focus scoring, the interactive snapshot, every store recipe on its markup, ranking), `src/browser/shop/match.test.ts` (which listing is the product: PS5 model numbers, chassis, disc or digital, bundles and accessories on Flipkart, Amazon.in and Croma tiles; the query's search words; stock at a pincode; the summary) and `src/browser/web-tools.integration.test.ts` with one (hygiene, focused screenshots, `browser_view` with a place, a clean-browser read and a human check, `browser_fetch` and `browser_download` of a PDF, `browser_extract`, and `browser_shop` over fixture stores, in India too: the second search, a store that lists no such product, stock at a pincode).

Flights: `src/browser/flights/flights.test.ts` (airports, dates and the computer's own day, each site's link, fares from Google Flights' labels and ixigo's and Kayak's tiles, route and day by each site's own fields, the pages that are no fare list, one currency at a time, the sort the buy guard lets, `browser_shop`'s refusal only with a trip) and `src/browser/flights/flights.integration.test.ts` with a browser (a check moves on to the next site, ixigo's sort chosen only on the right route and day, a 404 and another route move on to Kayak, no picture, no tab left open).

`apps/hub-api/scripts/browser-live-check.mjs` runs them against the real sites (not in CI). Parts that need Xvfb, Electron or an H.264 encoder skip, saying so, where those are missing.

There is no text recognition in images, so a desktop app's captures and pictures of a screen are held for the owner's preview; only a screenshot of a screen the owner's own message asked for, with nothing flagged, skips it ([35 §8.16.5](35_ENSEMBLE_NODE.md#8165-your-screen)). Other desktop apps on macOS, anything on Windows beyond web pages and its real screen, and on macOS the real screen outside the Ensemble app, are not captured.

### 12.2 Tests

`src/local-tools/local-tools.test.ts` starts a real stdio server (`test-fixtures/echo-mcp.mjs`) and covers the saved file, capabilities without commands or environment, a relayed call, the computer's own checks and limits; `src/assistant/local-mcp-tools.test.ts` covers who is offered which tools, switches, the relay, offline and revoked computers, the Tools catalog and the Connected apps block; `apps/cli/src/local-mcp.test.ts` covers `ensemble mcp add`. `src/local-tools/custom-tools.test.ts` covers the tools that are not MCP: what a declaration may hold, what the web is told, a web request with a saved secret (sent only to an allowed origin, its value hidden) and without one (GET input in the query, no redirect followed), a script with its input on stdin and its failures, and the computer's checks of a call; `local-mcp-tools.test.ts` covers offering them, their switches, the relay and the Tools picker; `apps/cli/src/local-tools.test.ts` covers `ensemble tools add-http` and `add-script`. What needs a real paired computer (a server or a script started by the desktop app, a long-running call) is checked by hand.

### 11.13 Tests and limits

`apps/hub-api/desktop-helper/linux/tests` (`python3 -m unittest` in `desktop-helper/linux`) cover the helper's message framing and error codes, the agent screen's browser entries (first-run and accessibility flags on every command line, the profile past its first run and What's New, its own start page, gone browsers' entries removed, the session's own entry launched), coordinate mapping (pointer positions on monitors scaled 1, 1.25 and 2), key names and app ids; with stand-ins for AT-SPI and the portal (`tests/fakes.py`), page addresses in Chromium, GNOME Web and Firefox shaped trees and unreadable pages, typing that stops on owner input or another window in front, secrets kept off the clipboard, the clipboard's text given back, a background press refused, an app that keeps its keyboard (GTK 4's refused `GrabFocus`), presses that never run a text field's widget actions or a focus move, an app's refusal named as one, and an app gone while the apps are listed; and the agent screen's commands, environment, its apps' system bus and `pkexec`, bus configuration, shell mode, scopes and leftovers; snap and Flatpak apps told apart, refused there, left out of its data folders and services, masked (checked through GLib) and refused by `snap` and `flatpak`; apps that start by D-Bus started from their command line on either screen, or asked and waited for when they have none (`tests/test_launch.py`); and the real helper started with no session or accessibility bus (`tests/test_no_a11y.py`), which answers `unavailable` and ends cleanly. `src/desktop/control/desktop.test.ts` drives `DesktopService` against a stand-in helper process speaking the protocol (`fake-helper.mjs`, which also plays the agent screen): one call at a time, `busy` with places, stale and other-screen captures, the observation debt, the takeover lease and its counter, `ran: maybe` and a restart after a request is not answered in time, recordings (a new name, never over a file, hashed, held), the hard floor, the owner's pointer and keyboard and a sensitive app each asked once per mission through `runNodeDesktop` (an app it opened once, under the name its process later shows), background steps and their `needs_screen` refusals, the wait in the app the owner uses, looks at elements only, the agent screen without owner checks, an agent screen that cannot start, how a call picks its screen, unreadable pages, typing stopped part way, a release cancelling the request going on, clicks asking about every sensitive app that shows, secrets typed whole or not at all, unsaved, lost and leftover recordings, screenshots shared as held evidence for a node and a coding run, `desktop_status` starting no helper for a screen that cannot work, a snap app refused on the agent screen before any card, typing into an element whose app keeps its keyboard (through accessibility when it is text, else refused with what to do), and a key confirmed by the text it changed.

`src/desktop/control/macos.test.ts` drives `MacosCuaDriver` under `DesktopService` against a stand-in cua-driver (`fake-cua-driver.mjs`) that speaks MCP with the macOS tools' shapes: the helper command (the launcher with the driver, the app's own check in embedded mode), its environment and the pinned version, a driver of another version refused, readiness with each grant off and on and with the Ensemble app holding one itself, the asks with their fixes, macOS asked once through Cua Driver's permission host, and a fresh driver once they are given, looks (the PNG's size, the display, elements in AT-SPI's words, the picture in the driver's answer when it will not write a file), verdicts from `effect` and from refusals, pointer and keyboard steps refused in the background, apps opened behind the owner's windows, keys to an element, foreground clicks in display pixels judged by the window under them, recordings before and from macOS 15, a late answer ending the driver, the agent screen's answer, a browser window off the screen refused, browsers told apart by LaunchServices and web-app bundles and Ensemble's windows by their titles, typing in chunks stopped when the window on top changes (the app in front every fourth chunk) or the owner types, the longest text finishing in its time and a shorter time ending in a `partial` with the count, a failure after three chunks answered `ran: yes` with what was typed, a run ending during typing stopping it within one chunk and stopping desktop control returning at once (a chunk the driver does not answer ends with the driver after the grace, `ran: maybe`), the daemon note from a socket that answers, and lines that are not MCP messages (`null`, arrays, numbers, a 10 MB line, bytes that are not UTF-8) skipped. `desktop.test.ts` sends the same kind of lines from the Linux helper's stand-in. `src/desktop/control/windows.test.ts` drives `WindowsCuaDriver` under `DesktopService` against the same stand-in with the Windows tools' shapes (`platform: "windows"`) and a stand-in session probe (`fake-windows-probe.mjs`) over the helper protocol: the commands (`cua-driver.exe mcp --direct --no-overlay` with Windows' own variables and no secrets, the probe under PowerShell 5.1) and the pin; readiness for a service's session 0, a disconnected session, no UI Automation and a black screenshot; looks in the display's own pixels at 150% and UI Automation's elements in AT-SPI's words; background steps on elements (text added through the token and read back, and a classic text box that drops it said to have taken nothing) and pointer and keyboard steps refused without the screen, apps opened behind the owner's windows, an open step in the foreground that Windows' foreground lock keeps behind (`partial`, and its no-name key not taken for the owner's input); the floor for Ensemble's program file and titles, a minimised browser window, a web view showing Ensemble (and not one that does not), a User Account Control window and clicks judged by the window under them; clicks judged by the window the probe finds at their point (Ensemble's window under one cloaked on another virtual desktop, Ensemble's untitled popup) and, when it cannot say, refused while Ensemble shows with every sensitive app that shows asked; registered browsers and browser windows titled with a Hub page's title; sensitive Windows apps asked by one id; the secure desktop refusing looks and typing with the handoff text; the owner's screen asked for once per mission; clicks landing on the screen pixels aimed at after the driver's smaller pictures; keys Windows took but did not see read (`ran: maybe`); typing in chunks stopped by another window on top, by Ensemble taking the keyboard while the windows' order stays (at the next chunk), the owner's input and User Account Control, a run ending, a failure after three chunks and a chunk not answered (`ran: maybe`), and nothing typed or pressed when the probe does not say which window has the keyboard; recording without and with ffmpeg; Windows' key names and where ffmpeg is found. `.github/workflows/desktop-windows-smoke.yml` runs `apps/hub-api/scripts/desktop-windows-smoke.ts` on GitHub's Windows Server 2022 (x64) and Windows 11 (arm64) runners, in their interactive session, for pull requests that change desktop control, the Windows helper or the fetch script: the pinned driver fetched and its signature checked, readiness, Notepad opened behind the other windows, text typed into it there through its element (confirmed and read back, or `no_effect` and absent), Notepad brought to the front (or the step saying it did not come there), a click into its text by its place on a screenshot, "Ensemble 0.9.1 on Windows" typed in front in 8-character chunks and read back through UI Automation, a screenshot checked for its size and that it is not blank (kept as an artifact), keys, recording or its honest absence, the probe's `windows` and `browsers`, the floor refusing a window of `Ensemble.exe` by element and its untitled popup over Notepad by position, a self-cloaked window over it listed as not showing and a click there judged by the window Windows finds, typing that stops after the first chunk when Ensemble takes the keyboard behind an always-on-top window, a browser registered under `StartMenuInternet` that the program list does not know treated as one (its window titled "Today · Ensemble - Iron" refused as an Ensemble page) (the windows come from `scripts/desktop-windows-smoke-windows.cs`), and Notepad closed without saving (alt+F4 in front, then "Don't save" by its element when asked). It logs every action it asks the driver for with the answer. On the arm64 runner Windows' first sign-in privacy screen (`WWAHost.exe`) covers the desktop and keeps the foreground, so a click lands on it: there the smoke names that window, reports the steps that need the owner's screen as not checked, with a warning on the job's page (`--foreground-may-be-held`), closes Notepad through its File menu's Close window in the background, and the background steps must pass. `disclaim.test.ts` builds `disclaim.c` with stand-ins for what only macOS has (its own path, `POSIX_SPAWN_SETEXEC`, the disclaim) on Linux, as it ships on a Mac: it starts the Cua Driver beside it as `mcp --direct` on the caller's pipes, and exits 64 for any other program, a copy or link elsewhere, any other subcommand or flag, or no Cua Driver beside it. The Mac build runs it once beside a stand-in Cua Driver (`scripts/build-disclaim.mjs`). No test runs on a Mac.

Clicks by position cannot tell windows apart on Wayland, so the floor refuses them on the owner's screen while Ensemble shows. A verdict from the screen sees a change, not that it was the right one: the fresh look is for the model to check. Apps that keep one instance per home folder rather than per session (a browser's profile in the home folder) open on the agent screen only when they do not run on the owner's. A program on the agent screen that starts a snap by its full path (`/snap/bin/firefox`) passes it the agent screen's display, which a snap's confinement does not allow. Apps on the agent screen reach no service on the computer's system bus, but a setuid program started by its full path (`/usr/bin/pkexec`) ignores the private bus, so polkit still asks the owner on their screen without an Ensemble card first. Owner input is noticed in the pause after each 8 typed characters, not during them. The agent screen's GNOME Shell registers with GDM and follows logind for the owner's session as any GNOME Shell does; if it crashes, the system's crash reporter may tell the owner on their screen.

Desktop control works on Linux, macOS and Windows. On macOS and Windows it sees and aims at the main display only. Every window of a browser counts as a page that cannot be read, so clicks by position on one, and element actions in it, are refused: web pages go through the browser tools. Which element has the keyboard is not read, so a saved secret goes only into a password field named by its element id. On Windows an app that runs as administrator, a User Account Control prompt and the lock screen are out of reach, video needs ffmpeg, and text typed into an element goes to the end of its text (UI Automation has no caret to insert at); a classic Win32 text box (Windows 10's Notepad) takes no text in the background until its window has had the focus, and a title bar's buttons (Close, Minimize) do not work as elements (the driver posts a click the title bar ignores): keys in the foreground do (alt+F4); a web view's page is known only from its last look, so another app's window is judged by the address its elements showed then. macOS 15 and later can ask the owner again from time to time to keep allowing Cua Driver to record the screen; until they answer, screenshots fail with `consent_needed`. The first time macOS opens Cua Driver's permission host it may ask the owner to confirm opening an app from the internet.

### 9. Tests and limits

API, device and remote tests cover lease fencing, ownership, local-policy narrowing, decisions, attachments, file and code relays and revocation; `src/devices/runtime-instances.integration.test.ts` and `src/remote/runtime-claims.test.ts` cover two runtimes with one pairing (turns, claims, streams). Sleep/wake, provider subscriptions and installed releases need their own environment.

Captures: `src/evidence/captures.test.ts` (tool results as evidence: kept, held, variants, a file with a saved secret deleted, one outside the work's folder refused), `src/evidence/capture-run.integration.test.ts` (a run's browser and capture tools through its MCP server) and `src/node/capture.integration.test.ts` (a node's, through `node.tool.request` against a simulated computer running the real tool layer; upload ids; held captures previewed, released and discarded through `evidence.request`; the live view).

Evidence and node tools: `src/evidence/files.test.ts` (a link to a key, a hard link, `.env`, a file swapped after the check, a file outside the evidence folder, a saved secret value, sizes and kinds), `src/evidence/evidence.integration.test.ts` (the upload route's lease, sizes, sniffed types, active formats only as downloads, each kind's type and disposition, redaction, the run card, owner-only reads, a computer that keeps its files, the blob store and its sweep), `src/evidence/report.integration.test.ts` (the MCP tools into `job.report` and the evidence folder; the `.ensemble/result.json` fallback), `src/device-tools/device-tools.test.ts` (the policy, the node's own folder, public web pages, the hard floor and its dangerous commands, loopback-only HTTP with redirects, read-only git, file changes and sharing, a folder shared as a zip with what it leaves out, archives refused by what they hold, the 100 MB cap, an attachment saved by its download id, long output and background commands, sign-in codes and pages a command opens, and the OS sandbox denying keys, Ensemble's data and the browser profile), `src/device-tools/dangerous.test.ts` (the list of dangerous commands), `src/device-tools/terminal.test.ts` (keys, the pseudo-terminal taking keys from a socket as Node passes them and giving back the program's exit code, a screen's colours and hidden secrets, and programs in a pseudo-terminal in the sandbox kept as PNG evidence; skipped without an OS sandbox, `script` or Chromium), `src/device-tools/sudo.test.ts` (sudo replaced: its arguments and input, the password hidden and wiped, refusals, sealed boxes and their reuse), `src/workspace/sandbox/os-escape.test.ts` (a process monitor lists the computer's processes but reads and signals none) and `src/node/device-tools.integration.test.ts` (the relay round trip with a fake computer, one Needs me card per folder, an older computer, owner-only tools, an attachment fetched once by that computer only and saved, `hub_save_file {attachment}`, a zipped folder in the reply's media, a long command waking its node once, a sign-in command's code on one owner-only card, and a node run getting only the secrets it names). macOS and Windows sandboxes are not exercised there.

Worktrees for parallel work: `src/workspace/worktrees.test.ts` (a build's worktree on its branch, its check in the same one, a snapshot, what is refused, and removing only what loses nothing, in a real repository) and `src/node/parallel.integration.test.ts` (the claim's `mission`, and two builds claimed at once).

There is no automatic move to another computer, full database sync, mid-command replay or inbound remote shell or tunnel. A compromised browser session can use whatever the computer's switches allow; local switches and OS rules are the boundary. Redaction is bounded and does not prove content has no sensitive data.
