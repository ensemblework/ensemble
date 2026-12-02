# 04 · Personal skills and learning

Write a personal skill to tell the assistant and assigned agents how you like work done. Open **Skills** in the space where you want to use it, then edit its Markdown instructions. Skills keep version history. App actions use typed tools and playbooks instead ([11](11_HOW_THE_ASSISTANT_WORKS.md)).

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
| Workspace agent brief (`workspace/agent.ts`, `taskSkills`) | Only the enabled skills linked to the task (`skillIds`), never one with a dedicated `scope.purpose`; up to 6, each body cut to 900 characters |
| Context Bridge brief (`bridge/service.ts`, `rankSkills`) | Enabled skills ranked: linked on the task +5, scope mentions the repository +3, the project +2, the task type +2. The top 3 with a score (else the top 3), bodies excerpted to 1,800 characters. Only current bodies; version history is never exposed |
| Hub assistant (`assistant/state.ts`) | The names and descriptions of enabled skills (up to 12, not one with `scope.purpose`) in its instructions; it reads a body with `hub_read_skill` when one applies |
| Ensemble Node (`node/skills.ts`) | One catalogue with Ensemble's bundled skills (§2.1): the enabled skills (not one with `scope.purpose`) whose name, description or first 1,000 characters share words with the turn's request, one line each, in a turn its owner started and reads alone, and the best one's body in full (up to 1,500 characters) when the request has its keywords or name; `node_skill` reads one in full by its name ([35 §5.6](35_ENSEMBLE_NODE.md#56-context-db-memory-and-skills-implementation-reference)). Node turns leave the assistant's own list out |

Workspace runs record the supplied skills' ids and content signatures in `Run.skillIds` and `Run.skillSignatures`, including an explicit empty list when none were supplied, and set each supplied skill's `lastUsedAt` (`keepRunContext` in `workspace/run-context.ts`). A run's sheet in Runs names them (*Skills given*, each opening on the Skills page). A coding agent's `SKILL.md` carries Ensemble's front matter only; a block at the top of a body is left out (`skillInstructions` in `lib/skill-body.ts`). The instruction fingerprint and linked context pack keep their provenance ([06 §4](06_MODULE_WORKSPACE_AND_SURFACES.md#4-evidence-and-review)).

A skill is guidance, never a permission, credential or schedule.

### 2.1 Ensemble's bundled skills

Ensemble's own skills are `SKILL.md` files in the repository's `skills/<name>/` folder, written in Ensemble's words. Each has the frontmatter every agent harness reads: `name` (the folder's name), `description` (when to use it, starting "Use when", under 500 characters), `license`, and `metadata` with `priority` (`p0` for the process skills), `keywords` (the words and phrases that call for it), `tools` (it is offered only when the turn has one of them; none: always) and `source` (where its method comes from; adapted MIT texts are listed in `THIRD_PARTY_NOTICES`). The body is the guidance, as lines to follow, with no headings.

| Priority | Skills |
| --- | --- |
| p0 (process) | `planning`, `verify-before-done`, `clarify-intent`, `debugging`, `delegation`, `independent-review`, `stuck-recovery` |
| p1 | `research`, `writing`, `connected-apps`, `browser-tasks`, `desktop-tasks`, `recording`, `memory-notes`, `routine-design`, `shopping`, `screenshots`, `sign-in`, `travel`, `web-files`, `web-task` |

`packages/prompts` embeds them at build time (`scripts/generate.mjs` writes `src/skills.generated.ts`, exported as `SKILLS`), so the API, the desktop sidecar and the CLI read no file at run time; the generator refuses a skill whose frontmatter or wording breaks these rules, and `pnpm prompts:check` fails while the module is out of date. Each bundled skill's body fits the 1,500 characters a node gets in full (`src/node/skills.test.ts` checks it). Ensemble Node chooses among them for each turn ([35 §5.6](35_ENSEMBLE_NODE.md#56-context-db-memory-and-skills-implementation-reference)).

## 3. Morning brief instructions

Open **Routines** at `/routines` to edit Morning brief's instructions, schedule or pause. Morning brief is the account's built-in assistant routine. Its starting instructions follow your profession. Runs use your default assistant model and keep their replies in one conversation. Details: [02 §3.10a](02_MODULE_INTERACTION_HUB_UI.md#310a-routines).

## 4. Completed-work learning

Choose the model in **Settings → Automations → Learn personal skills from completed work**. High is the default tier. When learning is on, the daily retention pass works as follows:

1. Wait for a batch: nothing starts until at least **10** unpinned completed tasks and deliverables (`SKILL_LEARNING_MIN_ITEMS`) are past the completed window (a day early, for the notice). A batch takes the oldest, at most 50 of each.
2. Give at least **24 hours' notice** (a notification naming the model) before learning from the work and moving it to Trash. Pinning an item in Completed keeps it out.
3. Call the model Settings → Automations → *Learn personal skills from completed work* names (`automations.skillLearning.tier`, High by default) with bounded evidence and the current skill bodies. Each item brings its title, type, labels, project, description, notes and page text, the latest finished run's report (its summary and the kinds of results) and what the person wrote for it themselves (their messages, emails or pull request texts linked to the task), within a 90,000-character budget. That is where how they write PR descriptions or emails is learned from.
4. Validate the structured result. New guidance for an existing skill is appended under `## Learned from completed work` as a new version; new slugs become new skills. The miner never edits routines or creates a skill with the reserved slug `morning-brief`.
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
| Find current or disabled skills | `hub_list_skills` |
| Read a body in chunks, with retained version metadata | `hub_read_skill` |
| Create, update (body/name/description/enabled), restore a version or delete | `hub_manage_skill` |

`hub_manage_skill` waits for Apply and uses the skill routes; updates pass `expectedVersion` from `hub_read_skill`, and creation takes the initial body. These tools never start a preview or mining pass.

## 7. Privacy and tests

Skills are space-scoped and follow module and sharing access. Bodies can hold private instructions and learned guidance from the person's work; they are not anonymized. Export follows other space data. A skill's download and its shared view show the instructions without a front matter block. Deletion through `/api/skills/:id` is permanent; it does not put the skill in Trash.

Tests (under `apps/hub-api/src`): `jobs/retention.integration.test.ts` (mining with a fixture model), `test/resources.integration.test.ts`, `test/testing-report.integration.test.ts` and `routes/skills-library.integration.test.ts` (skill routes, the plain new body, restore, off skills, last used), `assistant/workspace-actions.integration.test.ts` (skill tools). They use fixture models, so they cover versioning and retention, not the quality of a live model's output.

## In the code

The code is in `apps/hub-api`: `routes/skills.ts`, `jobs/skill-mining.ts` and `assistant/tools/skills.ts`; Ensemble Node's catalogue is `node/skills.ts`. `apps/skill-forge` is an empty Python package stub; there are no `forge:*` or `ensemble-forge` commands. Skills are the `skills` module. Bundled skills are the root `skills/` folder, embedded by `packages/prompts` (§2.1).

`Skill` holds the current body, name, slug, description, scope, enabled/deleted state and version; `SkillVersion` holds past bodies. Bodies live in the database, not in files. The API returns the newest **three** versions, current included (`KEEP_VERSIONS`), and a body edit deletes older ones.

A skill with provenance `library` is one fetched from a source: `Skill.source` (and `SkillVersion.source` for each version) records where its text came from, `license`, `fetchedAt`, `upstream` the newest commit seen there, and `edited` whether a person changed the body since. Their shapes are in `packages/shared-types/src/skills.ts` (`SkillSource`, `SkillUpstream`), which also defines the `AgentRole` table's API shape and limits. `packages/skill-library` holds the curated catalog (`src/catalog.json`: skills from public repositories pinned by repository, path and ref, their categories and ten template roles) with typed lookups in `src/catalog.ts`.

The Skills page is `apps/hub-web/app/(hub)/skills` with `components/skills/skill-library.tsx`. Morning brief defaults come from `cowork/morning-skill.ts` through `routines/service.ts` at signup; the saved body is `AssistantRoutine.instruction`.

### 6. API

| Method | Route | Behaviour |
| --- | --- | --- |
| GET | `/api/skills`, `/api/skills/:id` | Current records with up to three retained versions |
| POST | `/api/skills` | Create, optionally with an initial body |
| PATCH | `/api/skills/:id` | Edit name/description/body/enabled; optional `expectedVersion` |
| POST | `/api/skills/:id/restore` | Publish a retained version as a new version; optional `expectedVersion` (409 when the skill changed) |
| POST | `/api/skills/:id/test` | Sample output from the Easy model; no tools, no external actions; needs a verified account; normal usage applies |
| POST | `/api/skills/:id/score` | Check a `draft` against the skill's rule lines |
| DELETE | `/api/skills/:id` | Permanently delete the skill, retained versions and feedback |

`/score` reads bullet lines in the body of the form `- must-include: …`, `- must-not-include: …`, `- max-words: N` and `- min-words: N`, and reports pass/fail for each. It is a literal text check, not a quality judgement.

## 8. Roles

Open **Skills › Roles** to make the kinds of work a lead agent can hand off. A role has a name, one line on what it does, skills, the agent and model it runs on (or the lead's own), whether the lead may still do that kind of work itself (*Prefer*) or never does (*Always*), whether it may change files, and instructions. **New role** starts a blank one or one of ten templates (Orchestrator, Builder, Tester, Reviewer, Bug triage, Security auditor, Docs writer, Researcher, Publisher, UI designer), each with its own instructions and catalog skills; *Start from the template text* in a template role's empty instructions brings them back. A template's catalog skills join your Library as the role is made (your browser reads them from GitHub), and *Add skill* adds any Library or Learned skill, or a catalog one, which joins the Library too. The Orchestrator's role is the lead's own: it runs on the thread's agent and is never handed work. A deleted role goes to Trash, with Undo. Pick the roles a Code thread works with from the *Team* chip in the Agents tab ([16 §9](16_CODE_TAB.md#9-the-agent)), and a run's from *Team* under Assign › More options ([06](06_MODULE_WORKSPACE_AND_SURFACES.md#more-options)); the screens are in [02 §3.6](02_MODULE_INTERACTION_HUB_UI.md#36-skills).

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

In the Hub: the Roles tab (`apps/hub-web/components/skills/roles/`: `roles-tab.tsx`, `roles-list.tsx`, `role-editor.tsx`, `new-role-menu.tsx`, `role-skills-picker.tsx`), the Team picker of the Agents composer and Assign (`components/agent/team-picker.tsx`, its rules in `lib/roles.ts`), and catalog skills joining a role, each shown waiting until it is saved (`lib/role-skill-adds.ts`). Role edits go one at a time per role with the role as last read as `_base` (`api.patchRole`); the `roles` event and an Undo refresh the list. Tests: `lib/roles.test.ts`, `lib/role-skill-adds.test.ts`, `components/skills/roles/roles-tab.test.tsx`, `components/agent/team-picker.test.tsx` (with Assign's row) and `components/code/team-chip.test.tsx`.
