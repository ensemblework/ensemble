# 04 · Personal skills and learning

Write a personal skill to tell the assistant and assigned agents how you like work done. Open **Skills** in the space where you want to use it, then edit its Markdown instructions. Skills keep version history. App actions use typed tools and playbooks instead ([11](11_HOW_THE_ASSISTANT_WORKS.md)).

Skills come in two kinds (`skillKind` in `packages/shared-types/src/skills.ts`). **Learned** skills are yours: written by you or learned from your completed work (§4). **Library** skills are added from a source, such as a folder of a GitHub repository, a skills.sh link or a `SKILL.md` address (§9). Ensemble fetches a library skill and keeps its text as it was fetched; it never learns into one or rewrites one. The Hub assistant, the completed-work learning and Ensemble Node use learned skills only; agents you assign work to and editors connected through the Context Bridge get both (§2).

Ensemble Node also comes with Ensemble's own skills (planning, checking work before saying it is done, debugging, research, shopping and more, §2.1). Your enabled personal skills join them: a node lists the ones that fit your message, gets the best one in full when your words call for it plainly, and reads any other in full when it starts that kind of work. A personal skill with the same name as one of Ensemble's replaces it for your nodes.

## 1. Storage and editing

A new skill starts with a plain body: the headings *When to use* and *How I like it done*, with no front matter and no rules of its own (`NEW_SKILL_BODY` in `routes/skills.ts`). A name that makes a slug already in use gets a number (`release-notes-2`); slugs are at most 60 characters, so a long one is cut to fit its number. The Skills page edits the name and the description in fields above the body (each saves when it loses focus; an empty name keeps the old one).

Edit the body on the Skills page. It saves 900 ms after you stop typing; typing still waiting is saved when you open another skill or leave the page (a keepalive request on `pagehide`). A save on its way is not cancelled by opening another skill, and a save that fails waits again so leaving sends it. The server's copy replaces the editor only when nothing typed is waiting. Each body change creates a version; the newest **three** versions are kept, including the current one. Editing the body removes older versions. A version's note says who edited: *edited* for the space's owner, *edited by <name>* for someone the space is shared with.

Open history and choose **View** on a retained version to read it, then **Restore** it from there. Restoring publishes it as a new version, so the version counter keeps increasing; it drops typing not yet saved, takes the same row lock as an edit, refuses with 409 when the skill changed since the version on screen (`expectedVersion`), keeps three versions and is recorded in the ledger (`skill.restore`). Disable a skill to stop using it: task runs do not get it, and a task's Skills picker offers it only to unlink it (marked *off*). The Skills page's delete button appears on hover or keyboard focus, and is always visible on touch devices. Delete permanently removes the skill, its retained versions and feedback immediately, without a confirmation popup, retention window or Undo. A disabled or deleted skill is ignored even when a task still links to it.

The page keeps the order it loaded in while it is open (turning a skill off does not move it), and the open skill is always in the address (`?skill=`). Search reads names, descriptions and bodies; no match says so. A link to a deleted skill says *This skill was deleted*. Each card says where the skill came from in words (*Written by you*, *Learned from 12 completed items*, *Starter skill*, *Draft*), and the open skill shows when a run last used it (`lastUsedAt`). The UI does not expose test/score controls, raw evidence or an unfinished learning promotion. The test and score API routes remain available to clients (§6).

`PATCH /api/skills/:id` locks the row. Hub edits include `_base`: disjoint fields merge, and overlapping changes return 409 `SAVE_CONFLICT` for the person to choose ([02 §5](02_MODULE_INTERACTION_HUB_UI.md#5-state--data-flow)). Without `_base`, an optional `expectedVersion` that differs from the current version returns 409 "The skill changed.

Read it again before editing." The Markdown body is what agents follow.

## 2. Using skills

| Consumer | What it gets |
|---|---|
| Workspace agent brief (`workspace/agent.ts`, `taskSkills`) | Only the enabled skills linked to the task (`skillIds`), never one with a dedicated `scope.purpose`; up to 6, each body cut to 900 characters (a library skill's without its front matter) |
| Code tab turn (`workspace/turn-packet.ts`, `engines/skill-folders.ts`) | The enabled skills linked to the thread's tasks or @mentioned in it, written into the agent's skill folder: `owner-<name>` for learned skills, `library-<name>` for library ones (§9.4) |
| Context Bridge brief (`bridge/service.ts`, `rankSkills`) | Enabled learned skills (the 40 newest) ranked: linked on the task +5, scope mentions the repository +3, the project +2, the task type +2. The top 3 with a score (else the top 3), bodies excerpted to 1,800 characters. Only current bodies; version history is never exposed. Library skills reach editors through find-skill instead |
| Hub assistant (`assistant/state.ts`) | The names and descriptions of enabled learned skills (up to 12, not one with `scope.purpose`) in its instructions; it reads a body with `hub_read_skill` when one applies. Never a library skill |
| Editors through MCP (`ensemble_find_skill`, `ensemble_load_skill`) | The enabled skills of the key's space, learned and library, ranked for the task the agent names; the clearly best one or two in full, a manual-only one never by itself. Read from the computer's copy through `ensemble mcp`, or from the database on the hosted `/mcp`; only while *Let editors find my skills* is on ([CONTEXT_BRIDGE §5.6](CONTEXT_BRIDGE.md#56-finding-the-owners-skills)) |
| Ensemble Node (`node/skills.ts`) | One catalogue with Ensemble's bundled skills (§2.1): the enabled learned skills (not one with `scope.purpose`) whose name, description or first 1,000 characters share words with the turn's request, one line each, in a turn its owner started and reads alone, and the best one's body in full (up to 1,500 characters) when the request has its keywords or name; `node_skill` reads one in full by its name ([35 §5.6](35_ENSEMBLE_NODE.md#56-context-db-memory-and-skills-implementation-reference)). Node turns leave the assistant's own list out. Never a library skill |

`LEARNED_ONLY` (`lib/skill-kinds.ts`, provenance other than `library`) is the one rule the assistant, the learning and Node filter with; `lib/skill-kinds.test.ts` checks every skill query in those files uses it.

Workspace runs record the supplied skills' ids and content signatures in `Run.skillIds` and `Run.skillSignatures` (`source` is `ensemble`, `owner` or `library`), including an explicit empty list when none were supplied, and set each supplied skill's `lastUsedAt` (`keepRunContext` in `workspace/run-context.ts`). A run's sheet in Runs names them (*Skills given*, each opening on the Skills page). A coding agent's `SKILL.md` for a learned skill carries Ensemble's front matter only; a block at the top of a body is left out (`skillInstructions` in `lib/skill-body.ts`). A library skill keeps its own (§9.4). The instruction fingerprint and linked context pack keep their provenance ([06 §4](06_MODULE_WORKSPACE_AND_SURFACES.md#4-evidence-and-review)).

A skill is guidance, never a permission, credential or schedule.

### 2.1 Ensemble's bundled skills

Ensemble's own skills are `SKILL.md` files in the repository's `skills/<name>/` folder, written in Ensemble's words. Each has the frontmatter every agent harness reads: `name` (the folder's name), `description` (when to use it, starting "Use when", under 500 characters), `license`, and `metadata` with `priority` (`p0` for the process skills), `keywords` (the words and phrases that call for it), `tools` (it is offered only when the turn has one of them; none: always) and `source` (where its method comes from; adapted MIT texts are listed in `THIRD_PARTY_NOTICES`). The body is the guidance, as lines to follow, with no headings.

| Priority | Skills |
| --- | --- |
| p0 (process) | `planning`, `verify-before-done`, `clarify-intent`, `debugging`, `delegation`, `independent-review`, `stuck-recovery` |
| p1 | `research`, `writing`, `connected-apps`, `browser-tasks`, `desktop-tasks`, `recording`, `memory-notes`, `routine-design`, `shopping`, `screenshots`, `sign-in`, `travel`, `web-files`, `web-task` |

`packages/prompts` embeds them at build time (`scripts/generate.mjs` writes `src/skills.generated.ts`, exported as `SKILLS`), so the API, the desktop sidecar and the CLI read no file at run time; the generator refuses a skill whose frontmatter or wording breaks these rules, and `pnpm prompts:check` fails while the module is out of date. Each bundled skill's body fits the 1,500 characters a node gets in full (`src/node/skills.test.ts` checks it). Ensemble Node chooses among them for each turn ([35 §5.6](35_ENSEMBLE_NODE.md#56-context-db-memory-and-skills-implementation-reference)).

### 2.2 Skills on your computer

The database holds every skill; each paired computer and each `ensemble mcp` keeps a copy of the enabled ones in `<data>/skills` ([26 §3.1](26_CLI.md#31-your-skills-on-this-computer)), and agents read skills from there. The copy follows a manifest of hashes (`skills/manifest.ts`): one conditional request answers `304` when nothing changed, and only changed texts move. A library skill's other files come from GitHub at the skill's commit, checked by their git blob ids; Ensemble stores none of them. A change to a space's skills, once saved (an edit, on or off, restore, delete, Trash and back, Undo and redo, the miner, the Skills module, the space made, renamed or deleted), tells the owner's computers with `skills.changed` ([25 §4.2](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#42-stored-model-and-job-data)).

A Code tab turn on a paired computer writes a library skill's files from the copy beside the `SKILL.md` it gives the agent, each checked again and recorded in `.ensemble/skills.json` with its blob id, and removes them when they are no longer given (`withStoredFiles`, `writeSkillFolder` in `workspace/engines/skill-folders.ts`).

## 3. Morning brief instructions

Open **Routines** at `/routines` to edit Morning brief's instructions, schedule or pause. Morning brief is the account's built-in assistant routine. Its starting instructions follow your profession. Runs use your default assistant model and keep their replies in one conversation. Details: [02 §3.10a](02_MODULE_INTERACTION_HUB_UI.md#310a-routines).

## 4. Completed-work learning

Choose the model in **Settings → Automations → Learn personal skills from completed work**. High is the default tier. When learning is on, the daily retention pass works as follows:

1. Wait for a batch: nothing starts until at least **10** unpinned completed tasks and deliverables (`SKILL_LEARNING_MIN_ITEMS`) are past the completed window (a day early, for the notice). A batch takes the oldest, at most 50 of each.
2. Give at least **24 hours' notice** (a notification naming the model) before learning from the work and moving it to Trash. Pinning an item in Completed keeps it out.
3. Call the model Settings → Automations → *Learn personal skills from completed work* names (`automations.skillLearning.tier`, High by default) with bounded evidence and the current learned skill bodies (never a library skill's). Each item brings its title, type, labels, project, description, notes and page text, the latest finished run's report (its summary and the kinds of results) and what the person wrote for it themselves (their messages, emails or pull request texts linked to the task), within a 90,000-character budget. That is where how they write PR descriptions or emails is learned from.
4. Validate the structured result. New guidance for an existing learned skill is appended under `## Learned from completed work` as a new version; new slugs become new skills. A draft whose slug is a library skill's becomes a learned skill with the next free slug (`pr-summaries-2`); the library skill is left as it is. The miner never edits routines or creates a skill with the reserved slug `morning-brief`.
5. Write completion summaries and move the batch to Trash in the same transaction as the skill changes. The notification says how many skills changed and, when a fallback answered, which model.

**When the model cannot answer.** A model that is an AI plan on the person's computer is checked first (`pickComputer`): offline, not signed in or not installed counts as unavailable, as does any failed call. The batch then waits and says so (one notification, then at most one every 3 days, `waitingSince`/`noticeAt` on the batch).

After **5 days** of waiting (`SKILL_LEARNING_WAIT_DAYS`) each pass tries the lower tiers in turn (High → Medium → Easy, skipping ones with the same model), then a model included with the person's Ensemble account (`includedConfig()`, or the paired desktop's included catalogue; none in local-only mode), and the notification names the one that answered. Until one does, the work stays in Completed.

**Off.** With learning off (`skillLearning.enabled: false`), work past the window moves to Trash without any model call, a batch threshold or a notice.

An empty result is fine. A skill edited or deleted meanwhile, a reopened or pinned record, or an active job keeps the work for a later pass. The notice state is the per-space `hub.retention-mining` preference. Trash purge then follows its own retention window ([07 §1.1](07_MODULE_GOVERNANCE_AUDIT_METRICS.md#11-completed-and-deleted-data-retention)).

The daily pass runs for each account on its own, so one waiting model never holds up anyone else's.

Learned changes are published directly after the notice; there is no review/accept step. There is no bulk mining of history at first run, no mailbox mining and no automatic creation of scheduled workflows.

## 5. Assistant management

| Request | Tool |
| --- | --- |
| Find current or disabled learned skills | `hub_list_skills` |
| Read a body in chunks, with retained version metadata | `hub_read_skill` |
| Create, update (body/name/description/enabled), restore a version or delete | `hub_manage_skill` |

`hub_manage_skill` waits for Apply and uses the skill routes; updates pass `expectedVersion` from `hub_read_skill`, and creation takes the initial body. These tools never start a preview or mining pass. They work on learned skills only: `hub_list_skills` leaves library skills out, and `hub_read_skill` and `hub_manage_skill` refuse a library skill's id (at the preview and again at Apply) with "That is a library skill… Change it on the Skills page." The same tools answer the Context Bridge's `ensemble_act`.

## 7. Privacy and tests

Skills are space-scoped and follow module and sharing access. Bodies can hold private instructions and learned guidance from the person's work; they are not anonymized. Export follows other space data. A skill's download and its shared view show the instructions without a front matter block. Deletion through `/api/skills/:id` is permanent; it does not put the skill in Trash.

Tests (under `apps/hub-api/src`): `jobs/retention.integration.test.ts` and `jobs/skill-learning.integration.test.ts` (mining with a fixture model, library skills left alone), `test/resources.integration.test.ts`, `test/testing-report.integration.test.ts` and `routes/skills-library.integration.test.ts` (skill routes, the plain new body, restore, off skills, last used), `skills/library.integration.test.ts` (adding, already there, slugs, updates, upstream, edited, restore with its source, limits, the list view, the learned-only consumers, the bridge's fields, Code tab folders), `lib/skill-kinds.test.ts` (every learned-only query uses the rule), `assistant/workspace-actions.integration.test.ts` (skill tools). They use fixture models, so they cover versioning and retention, not the quality of a live model's output. `packages/skill-library` has its own tests on recorded repository trees (§9.1).

## In the code

The code is in `apps/hub-api`: `routes/skills.ts`, `skills/library.ts` (adding and updating library skills), `skills/slugs.ts`, `skills/versions.ts`, `lib/skill-kinds.ts`, `jobs/skill-mining.ts` and `assistant/tools/skills.ts`; Ensemble Node's catalogue is `node/skills.ts`. Reading skills from their sources is `packages/skill-library` (§9.1). `apps/skill-forge` is an empty Python package stub; there are no `forge:*` or `ensemble-forge` commands. Skills are the `skills` module. Bundled skills are the root `skills/` folder, embedded by `packages/prompts` (§2.1).

`Skill` holds the current body, name, slug, description, scope, enabled/deleted state and version; `SkillVersion` holds past bodies. Bodies live in the database, not in files. The API returns the newest **three** versions, current included (`KEEP_VERSIONS`), and a body edit deletes older ones.

A skill with provenance `library` is one fetched from a source: `Skill.source` (and `SkillVersion.source` for each version) records where its text came from, `license`, `fetchedAt`, `upstream` the newest commit seen there, and `edited` whether a person changed the body since. Their shapes are in `packages/shared-types/src/skills.ts` (`SkillSource`, `SkillUpstream`), which also defines the `AgentRole` table's API shape and limits. `packages/skill-library` holds the curated catalog (`src/catalog.json`: skills from public repositories pinned by repository, path, ref and reviewed commit, with their file counts and whether they ship scripts, their categories and ten template roles) with typed lookups in `src/catalog.ts`.

The Skills page is `apps/hub-web/app/(hub)/skills` with `components/skills/` (`skills-page.tsx` the tabs and layout, `skill-library.tsx` Learned, `library-*.tsx` the Library, `add-skills-dialog.tsx` Add skills, `update-review.tsx` and `update-check.ts` updates). Morning brief defaults come from `cowork/morning-skill.ts` through `routines/service.ts` at signup; the saved body is `AssistantRoutine.instruction`.

### 6. API

| Method | Route | Behaviour |
| --- | --- | --- |
| GET | `/api/skills`, `/api/skills/:id` | Current records with up to three retained versions, each with its `kind` (`learned` or `library`) and library fields |
| GET | `/api/skills?view=list` | Every skill without bodies or versions: `kind`, `source` without its file list, `fileCount`, `license`, `upstream`, `edited`, `fetchedAt` (`skillSummary` in `skills/library.ts`) |
| POST | `/api/skills` | Create a learned skill, optionally with an initial body (name 1 to 200 characters, description up to 2,000, body up to 100,000) |
| PATCH | `/api/skills/:id` | Edit name/description/body/enabled, with the same limits; optional `expectedVersion`. A body edit on a library skill sets `edited` |
| POST | `/api/skills/:id/restore` | Publish a retained version as a new version; optional `expectedVersion` (409 when the skill changed). A library skill's version brings back its source |
| POST | `/api/skills/library` | Add library skills: `{items: [{body, source, license?, name?}]}` (at most 50) → `{added, already, errors}` (§9.2) |
| POST | `/api/skills/:id/update` | A library skill's newer text from its source: `{body, source, license?, expectedVersion}` (§9.3) |
| PATCH | `/api/skills/:id/upstream` | The newest commit seen at a library skill's source: `{upstream: {commit, treeSha?, checkedAt}}` |
| POST | `/api/skills/:id/test` | Sample output from the Easy model; no tools, no external actions; needs a verified account; normal usage applies |
| POST | `/api/skills/:id/score` | Check a `draft` against the skill's rule lines |
| DELETE | `/api/skills/:id` | Permanently delete the skill, retained versions and feedback |

`/score` reads bullet lines in the body of the form `- must-include: …`, `- must-not-include: …`, `- max-words: N` and `- min-words: N`, and reports pass/fail for each. It is a literal text check, not a quality judgement.

## 8. Roles

An agent role is a kind of work a lead agent can hand off: a name, a one-line `summary` the lead sees, `instructions` (up to 8,000 characters), the skills it uses (Learned or Library, up to 24), the agent, model and effort it runs on, its hand-off `mode` and whether it may change files (`canEdit`, on by default). Roles are space content in the `skills` module, up to 100 live ones per space (create, Trash restore and Undo refuse one more with 409; Undo keeps its entry for later), stored in `AgentRole` (`agent_roles`); shapes and limits are in `packages/shared-types/src/skills.ts` (`AgentRole`, `AgentRoleInput`, `AgentRolePatch`, `AgentRoleRecord`, `TeamChoice`). The routes are `apps/hub-api/src/routes/roles.ts`.

- **Runs on.** `agent` is a coding agent's engine id (`CODE_ENGINES`); `model` and `effort` are its model and effort. No agent means the lead's own agent, model and effort, so a model or effort given without an agent is not kept.
- **Mode.** `prefer` (the default) or `always`, written into the role's line for the lead.
- **Lead role** (`leads`). The lead's own role: in a team, the thread's agent plans with its instructions and skills and is never handed work; its agent, model, mode and file access do not apply. A space has at most one live lead role (the partial unique index `agent_roles_one_lead`). A second role made from the Orchestrator template is a plain role, `leads: true` on a create or an edit is refused (409) while another role leads, and a lead role that comes back from Trash or Undo while another leads comes back plain.
- **Skills.** Every id in `skillIds` must be a skill of the space that is not deleted (400 otherwise). The API returns a role's `skillIds` and `skills` (id, name, kind, enabled) for its skills that still exist, in the role's order; the stored list keeps the others, so a skill restored from Trash comes back to the role.
- **Slug.** Made from the name when the role is created, unique in the space with Trash included (`reviewer`, `reviewer-2`), and kept when the name changes.

**Templates.** `packages/skill-library/src/catalog.json` holds ten template roles: Orchestrator, Builder, Tester, Reviewer, Bug triage, Security auditor, Docs writer, Researcher, Publisher and UI designer, each with its summary, instructions, mode, `canEdit`, `leads` (the Orchestrator only), catalog skills and a model `tier` hint (`cheap`, `standard` or `strong`). `templateRoleInput` in `src/catalog.ts` turns one into a role's fields. The Orchestrator's instructions carry the default pipeline (plan; build; review, test and bug triage at the same time; a fix loop of at most five rounds, with a fresh Builder thread from round 4; a security audit and a final review; the Publisher last), keep the lead to small answers and tiny edits the person asks for, and end its turn once it hands work off, until Ensemble wakes it with the reports. Every other template starts with one rule that comes before any of its skills: no sub-agents, and no push, merge or release unless the role's instructions allow it and the person approved; none of them carries a skill that hands work to other agents. The Reviewer, Bug triage and Security auditor rank findings Critical, Important, Minor, each with `file:line` and evidence; Bug triage carries a severity rubric; the Publisher never pushes, opens a pull request, merges or releases without the person's approval. `POST /api/roles` with `templateId` takes the template's fields for what the request leaves out and keeps `templateId`; a template's name already in use gets a number ("Reviewer 2"). The server never fetches a template's skills: the person's browser or computer adds them to the Library first and passes their ids in `skillIds`.

**Teams.** A team is a choice of roles, `TeamChoice` `{on, roleIds}` (up to 12 roles), kept in three places:

- each Code turn's job, as `context.team` from `team` on `POST /api/agent/assign` (kept when the team is off; Run again keeps it); `GET /api/agent/threads/:id` returns the latest turn's as `thread.team`;
- a Code project, as the team its new threads start with: `settings.code.projects[].team`, set by `PATCH /api/agent/projects/:id {team}` (its roles must be the space's; null clears it) or the settings `PATCH`;
- a run profile, as `RunProfile.team`.

`resolveTeam` (`apps/hub-api/src/roles/team.ts`) reads a choice that is on: `lead`, the chosen lead role, if any, and `roles`, the others in the person's order. Roles in Trash or of another space, and skills that are off, deleted or of another space, are left out. `teamCatalogLines` writes one line per role for the lead: name and slug, summary, where it runs ("same as you", or agent · model · effort), mode, "Read only." without file access, and its skill names.

**Delete and transfer.** `DELETE /api/roles/:id` moves a role to Trash (`GET /api/deleted` lists it as kind `role`) with an Undo entry; Trash restores it (`roles/store.ts`, under the limit and the one-lead rule) or purges it with the rest ([07 §1.1](07_MODULE_GOVERNANCE_AUDIT_METRICS.md#11-completed-and-deleted-data-retention)). The ledger records `role.create`, `role.edit` and `role.delete`. Moving a computer's local data into an account brings its roles, their skills following the ids those skills get there ([DESKTOP §1.3](DESKTOP.md#13-moving-to-an-account)).

| Method | Route | Behaviour |
| --- | --- | --- |
| GET | `/api/roles` | The space's roles, the lead role first, then by `position` |
| POST | `/api/roles` | Create from fields, or from a template (`templateId`); 409 at 100 roles or for a second lead |
| PATCH | `/api/roles/:id` | Change the fields given; `_base` (the role as last read) refuses an edit that clashes with a newer save (409 `SAVE_CONFLICT`) |
| DELETE | `/api/roles/:id` | To Trash; returns `undoEntryId` |
| POST | `/api/roles/reorder` | `{ids}` first, in that order; the other roles after them as they were |

Tests: `apps/hub-api/src/routes/roles.integration.test.ts` (routes, teams on threads and projects, `resolveTeam`), `src/transfer/transfer.integration.test.ts`, and `packages/skill-library/src/catalog.test.ts` (every template is a valid role).

## 9. Library skills

A library skill is a `SKILL.md` (the Agent Skills format: front matter with `name` and `description`, then instructions) added from where it is published. Its record is a `Skill` with provenance `library`: the text exactly as fetched (front matter included) in `body`, `source`, `license`, `fetchedAt`, `upstream` and `edited`. Every route, version, restore, sharing, Trash and export rule of §1 applies to it as to a learned skill.

### 9.1 Reading a source (the person's side)

Ensemble's server never fetches a skill. The person's side reads it, the browser or the CLI, with `packages/skill-library` (pure TypeScript, fetch given by the caller, no dependencies):

| Module | What it does |
| --- | --- |
| `input.ts` `parseSkillInput` | What a person pastes: `owner/repo`, `owner/repo@skill`, `owner/repo@v1.2.3` or `@<commit>` (a pin), `owner/repo/folder`, `#ref` and `#ref@skill`, `github:`, `git@github.com:`, `skills add` and `skills use` commands run with `npx`, `bunx`, `pnpm dlx` or `yarn dlx` (their `-s` and `--skill` names kept), `npx add-skill`, GitHub repository, `tree`, `blob`, `commit` and raw links, skills.sh links (a pointer to the GitHub repository; skills.sh itself sends no CORS headers), any other address. Refusals have a kind and one line: `empty`, `not_understood`, `local_path` (the CLI reads folders), `unsupported_host` (GitLab, Bitbucket, Azure Repos), `skills_sh_pack`, `project_guidance` (`AGENTS.md`, `CLAUDE.md`) |
| `github.ts` | `resolveCommit`, `repoInfo` (default branch, licence, stars), `listTree` (recursive, `truncated` noted), `rawFile` (raw.githubusercontent.com, outside the API's limit), `gitBlobSha`; errors typed `not_found`, `private_or_missing`, `rate_limited` (with when it resets), `too_large`, `network` |
| `discover.ts` `discoverSkills` | Which folders hold skills, from the tree: a link's folder that is a skill is that skill alone; else a root `SKILL.md`, `skills/` and the agents' folders (`.agents/skills`, `.claude/skills`, `.github/skills`…) and `plugins/*/skills` to depth 3, folders `skills.sh.json` names, Claude plugin `marketplace.json` and `plugin.json` skills, the root one level deep, else any `SKILL.md` to depth 5. Never below `node_modules`, `dist`, `build`, tests, fixtures, examples, `deprecated`, `in-progress` or templates (a skill's own folder may have such a name, `skills/build`, except a test fixture or one right in the folder searched, `template/`), nor a skill the repository installed for its own agents (its `skills-lock.json`). Copies of one skill (impeccable has one in 22 agent folders) come back once, from `skills/`, then plugins, `.agents/skills`, `.claude/skills`, other agent folders, the rest. Labels for a pick list: a marketplace's plugin names, `skills.sh.json` groupings or the `skills/<category>/` folder |
| `skill-md.ts` `parseSkillMd` | Lenient front matter: a BOM, CRLF, `---` or `---yaml`, a YAML subset (maps, lists, quoted, plain, literal and folded block scalars, flow lists and maps) read once, in time linear in the text, without a YAML library or a JS engine; a value with ": " in it is read as text, with a warning. Front matter over 16,384 characters, or with a line over 4,000, is refused before it is read. Missing `description`: not a skill, with the reason. Missing `name`: the folder's. Gives the slug, licence (and a licence file it names), `allowed-tools`, `metadata`, `manualOnly` (`disable-model-invocation: true`, or Codex's `agents/openai.yaml` `allow_implicit_invocation: false`), the keys that would make an agent run something (`leftOut`: `hooks`, `shell`, `context`, `agent`, `model`, `effort`, `paths`), Codex's card text and warnings |
| `flags.ts` `skillFlags` | What to look at before adding, each with its lines and the text matched: runs commands or installs packages (a `hooks` or `shell` key: "Asks to run commands when the skill loads; Ensemble leaves this out"), fetches or posts to web addresses, reads keys, tokens or files outside the project, skips confirmations or approvals (`allowed-tools` in any key form or quoting: "Pre-approves Bash, Read"), has settings Ensemble leaves out (`model`, `context` and the other keys of `leftOut`), has scripts the agent may run, over 100,000 characters. The front matter is read as YAML, the instructions line by line in linear time. Flags inform; only the size refuses |
| `import.ts` | `readSkillSource(input, {fetch, token?})`: the repository at a pinned commit, its skills with body, licence (front matter, a licence file it names, the folder's, the repository's, then GitHub's), files (a root skill lists only its own: text beside it and what its text points to, never repository tooling), flags, warnings and the `SkillSource` to send. A site's `/.well-known/agent-skills/index.json` (or `/.well-known/skills/`) lists its skills; a direct `SKILL.md` address is read as it is. `checkUpstream`, `readLatest`, `updateAvailable` and `diffLines` for updates (§9.3) |

A public repository costs three API requests (the repository, the ref's commit, the tree); SKILL.md files and licences come from raw files, each read once per source (a repository's `LICENSE` serves all its skills). `scripts/build-skill-catalog.mjs` (`pnpm --filter @ensemble/skill-library catalog:build`) sets each catalog skill's `hasScripts`, `fileCount` and stars from the tree at its reviewed pin; a skill with no pin is pinned to the commit its ref points at, and `--refresh` moves every pin there (review the text first). `--installs` also refreshes skills.sh installs, at most 30 requests a minute. It rewrites only the `skills` entries and `generatedAt`. `catalog:check` reports drift (a skill changed upstream since its pin, file counts, scripts) and exits 1 when there is some. The package's tests read recorded repository trees (`src/fixtures`, `scripts/record-fixtures.mjs`), never the network.

### 9.2 Adding

`POST /api/skills/library` (`addLibrarySkills` in `skills/library.ts`) checks each item: `source` against `SkillSource` (a GitHub folder pinned to a commit with its file list, at most 512 files and 16 MiB; an address with the text's SHA-256; or pasted text), the body up to 100,000 characters and read as a `SKILL.md` (no description, or front matter over the caps: refused with the reason). A GitHub source's `url` is a link to its repository on github.com, and a `catalogId` must name a catalog skill at that repository and folder. It adds the skill turned on, named by its front matter (or `name`), its description from the front matter, its licence (`license` given, else the front matter's), and version 1 noted "Added from obra/superpowers · 22f0b46" (an address: its host; text: "pasted text") with the source on the version. A name whose slug is in use gets a number. A source the space already has (the same repository and folder, and file for a skill read from one file, at any commit; or the same address) is not added again: `already` gives the item's index and the skill there. Items are checked one by one, so one bad item does not stop the others (`errors`, by index). Each addition is in the ledger (`skill.add`), and the owner's computers are told to bring their copy in step (`skills.changed`, `skills/notify.ts`). The function takes the space and the ledger actor, so other routes can call it.

### 9.3 Updates

On the person's side, `checkUpstream` looks up each repository's ref once (one API request per repository) and lists the tree only when that commit is not the newest one already seen (the stored `upstream`, else the skill's own commit). A folder skill is compared by its folder's tree id, a root or single-file skill by its file's blob id (`upstream.blobSha`), the same rule as `updateAvailable(source, upstream)`, which the Skills page uses; `changed` is that answer and `missing` says the skill is gone there. Rows marked `record` (changed or not) go to `PATCH /api/skills/:id/upstream`, which changes nothing else, so an unchanged skill in an active repository costs one request on the next check. `readLatest` reads the same folder (or file) at the head of its ref, never another skill: a skill no longer there gives "This skill moved or was removed upstream." `diffLines` (Myers, line numbers on both sides) gives the review.

`POST /api/skills/:id/update` (`updateLibrarySkill`) takes the new text and source with `expectedVersion` (409 when the skill changed since), refuses a learned skill (400), a source other than the skill's (another repository, folder, file or address: 400) and text that is not a skill. It writes a new version noted "Updated from obra/superpowers · a1b2c3d" with its source, takes the description and licence from the new text, sets `fetchedAt`, clears `upstream` and `edited`, and keeps three versions as an edit does; the old text stays in history. It is in the ledger (`skill.update`); an update and a recorded upstream also send `skills.changed`. A person's own body edit sets `edited`, and its version keeps the source the text came from. Restoring a version brings back that version's source; restoring a version Ensemble fetched clears `edited`, any other sets it.

### 9.4 What agents get

| Where | A library skill |
| --- | --- |
| Hub assistant, completed-work learning, Ensemble Node | Never (`LEARNED_ONLY`, §2): not in their skill lists, mentions or search (`hub_search_work` asks `rankedSearch` for learned skills only; the assistant's @ menu offers learned skills only, `learnedSkillsOnly` in `components/mentions/mention-menu.tsx`), and the tools that take any record's id (`hub_read_skill`, `hub_manage_skill`, `hub_delete_entity`, `hub_restore_entity`, `hub_manage_record`) refuse one |
| Task runs | When linked to the task: its instructions without its front matter in the brief, recorded with `source: "library"` |
| Code tab turns | When linked to the thread's tasks or @mentioned: its `SKILL.md` as `library-<slug>/SKILL.md` in the agent's skill folder, with its own front matter cut to the keys that describe a skill (`AGENT_KEYS`: `name`, `description`, `license`, `compatibility`, `metadata`, `allowed-tools`, `disable-model-invocation`, `user-invocable`, `argument-hint`, `when_to_use`; never `hooks` or another key that runs something), `name` set to the folder's, the description on one line (at most 1,024 characters) and `metadata` marked `ensemble.source: "library"` with its id, repository, commit and folder. `.ensemble/skills.json` lists it under `library` with the same marks. The files beside its SKILL.md (references, scripts) come from the computer's copy of the owner's skills when it holds them, each checked against its blob id (`withStoredFiles`, [26 §3.1](26_CLI.md#31-your-skills-on-this-computer)). The packet's skill entry carries `kind`, `license` and `source` (repository, commit, folder); a text over the packet's 40,000 characters is cut there with a line saying so and linking the whole skill. A `library-<name>` folder an older runtime left out of the record is taken as Ensemble's when its SKILL.md carries the mark and that skill's id. Recorded on the run with `source: "library"` ([16 §9](16_CODE_TAB.md#9-the-agent), [30 §10.1](30_ENGINES.md#101-coding-agents-1)) |
| Context Bridge | Listed, readable and found by `ensemble_search` with `skillKind: "library"`, `source` (repository, commit, folder and link, or the address) and `license`, with `trust: "untrusted"` like other third-party text; never in `ensemble_brief`'s `howIWork` ([CONTEXT_BRIDGE](CONTEXT_BRIDGE.md)) |

### 9.5 On the Skills page

The Skills page has three tabs: **Learned** (the skills above, written by you or learned from your work), **Library** and **Roles** ([02 §3.6](02_MODULE_INTERACTION_HUB_UI.md#36-skills)). The Library lists library skills by source; Ensemble never rewrites their text (§9.4 lists who gets them).

**Adding.** Choose **Add skills** on the Library tab. Type to search the catalog of reviewed skills (by category, most installed first), or paste a GitHub repository, folder or `SKILL.md` link, a skills.sh page, `owner/repo` or a command such as `npx skills add owner/repo`; you can also drop a `SKILL.md` on the dialog. Your browser reads public repositories from GitHub itself: Ensemble's server never fetches them. A repository with several skills lists them to choose from; skills already in your Library are listed apart, one over 100,000 characters cannot be added, and a name you already use gets a number (`code-review-2`). Before adding, the preview shows what the skill asks of an agent (running commands, web addresses, keys or files outside the project, skipped confirmations, each with the lines that say so), its text, its licence and commit, and its files. Adding turns it on. A private repository, GitHub's request limit or a site that does not let the browser read the file says so, with the CLI command that can add it (`ensemble skills add owner/repo`).

**What is kept.** Ensemble keeps `SKILL.md` and a list of the skill's other files (references and scripts) with their GitHub ids; the files themselves stay on GitHub, and the detail links each one at the commit it was fetched from. The source line shows the repository, commit, licence (or *No licence*, which may not allow reuse or sharing), how many files and scripts, and when it was fetched or that you edited it. Edit changes the whole `SKILL.md`, front matter included, and marks the skill *Edited*. **Remove from library** asks first, names the roles that use it (it leaves them too), and deletes it.

**Updates.** When the Library opens, your browser asks GitHub whether each source has a newer commit, at most once a day per skill (**Check for updates** on the count line checks now), and only then compares the skill's folder. A newer version shows *Update available* on the card and in the detail; nothing changes until you choose **Review update**: the diff of `SKILL.md` (three lines of context, flags on added lines, new scripts), and a warning when you edited the skill, since your edits are replaced. **Update** replaces the text; the previous one stays in version history. A source that can no longer be reached (deleted, renamed or made private) says so; the skill keeps working as it is.
