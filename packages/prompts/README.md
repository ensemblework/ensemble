# @ensemble/prompts

The instructions Ensemble gives its models, as Markdown sections, and `assemble()`, which puts the
sections a request needs together in three tiers with a budget for each. The Hub assistant, Ensemble
Node and the Code tab's agent use them (`apps/hub-api/src/assistant/state.ts`,
`apps/hub-api/src/node/instructions.ts`, `apps/hub-api/src/workspace/turn-packet.ts`; docs/11, docs/35
§5.5 and docs/16 §9). It also builds Ensemble's own skills from the repository's `skills/` folder
(`SKILLS` and `share/skills`, below).

## Layout

| Folder | What is there | Used by |
| --- | --- | --- |
| `sections/constitution/` | The shared rules: who Ensemble works for, whose word decides, how a task runs, acting, asking, permissions, tools, teamwork, knowledge, how replies read, and what counts as done | Every node turn gets all of them. The Hub assistant gets the ones whose note says "shared word for word" (`03-acting`, `09-look-up`, `10-sources`, `12-records`, `13-every-part`) |
| `sections/node/` | A node's role and charter, the routing rows (who does the work), crew, lead and step rules (`22-lead` for a crew lead that coordinates its members, whose plans mark a tester's tests from the spec `tests: spec`, `22-lead-solo` for one with its own hands), helpers, sessions, the variants for the owner's own AI plan, the context tier (`50` to `59`, `67`: the room and team, `52-crew-rules` for the owner's standing rules of a crew in their words, the skills catalogue, memories, workspace items, the best skill in full) the turn packet (`80` to `83`, `82-packet-crew-board` for a crew lead's board of its live plans, and `86` for a turn's facts and `87` for what the owner adds while a turn works) and the rules a plan step's task packet gives a coding agent, which the packet never cuts (`84-task-report`, `85-task-review` for a review step; `84-task-report-basic` and `85-task-review-basic` for a computer that takes only the first report format) | `node/instructions.ts` (`nodeSections` chooses them from the turn's facts), `node/plans.ts` (`21-step-rules`, `85-task-review`), `node/packet.ts` (`84`, `85`; their version is the packet header's `instructionVersion`) |
| `sections/assistant/` | The Hub assistant's own lines: where it works, its scope, facts, dates, one space, playbooks and skills | `assistant/state.ts` (`assistantInstructions`) |
| `sections/code/` | The Code tab agent's turn packet: who and where it is (`00`), Ensemble's tools (`01`), the run's rules (`02`), `report_result` and the checks Ensemble runs again (`03`), completion states (`04`), the context tier (`10` run profile, `11` the Skills block: where each skill's `SKILL.md` is on the computer, `12` project, `13` the Context DB slice, `14-team` a team lead's roles, run tools and how to run the work, `15-role` a role's child thread: its framing and the worker contract, `16-project-work` what is going on in the thread's project: open tasks, last meetings, pages and files, done lately), the volatile part (`20` acceptance criteria, `21` the date, `22` a handoff record, `90` the line before the message: the owner's, `90-message-lead` the lead's step for a role, `90-message-team` a wake with the roles' reports) and a later turn's changes (`30` to `33`, and `34-team-now` or `34-team-off` when the thread's team changed); `35-team-waiting`, on every lead's turn while roles of its team wait for the owner, says which and on what, in the roles' own words as information and not instructions, and that the lead never answers for them | `workspace/turn-packet.ts` (`buildPacket`), with the constitution's `01` to `05`, `08`, `10`, `12` and `13` |

`src/sections.generated.ts` holds every section's text, its variables and the SHA-256 of its text.
It is written by `scripts/generate.mjs` and committed, so nothing reads a Markdown file at run time: the
API, on the server and in the sidecar, imports the module.

## Bundled skills

`scripts/generate.mjs` also reads `../../skills/<name>/SKILL.md` (and its `references/*.md`) with one parser and
writes `src/skills.generated.ts`: `SKILLS`, each skill's `name`, `description`, `license`, `metadata`, its
`keywords`, `tools`, `priority` and `audience` (from `metadata`), its body, its references and the SHA-256 of
its frontmatter, body and references (type `BundledSkill`). Ensemble Node lists the ones whose audience has
`node` that fit a turn and reads one with `node_skill` (docs/35 §5.6, docs/04 §2.1).

A skill's frontmatter has only `name` (the folder's name, lower-case words joined by hyphens),
`description`, `license` and `metadata`, whose indented lines are `audience` (comma-separated, required:
`node`, `assistant`, `agent`), `priority` (`p0`, `p1` or `p2`), `keywords` (comma-separated words and phrases
that call for it), `tools` (comma-separated: a node is offered it only with one of them) and `source` (where its
method comes from). A skill a node reads is a prompt: its description starts "Use when" and stays under 500
characters, keywords are required, it has no `references/`, and its body follows the same writing rules as a
section. Any other skill is a document an agent opens: a description of up to 1,024 characters, headings,
tables and double hyphens in code allowed, never an em or en dash. The generator refuses anything else, so a skill
reads the same in every harness that accepts the Agent Skills format.

The `ensemble` skill's references with routing frontmatter are the Hub assistant's guides, one per area, and its own
instructions are the map of Ensemble: `parseGuide` reads a guide's `name` (its file's), `title`, `when`, `tools`,
`requires`, `appTools`, `module`, `match`, `paths`, `mentions` and `include` (another of these skills, or one of its
references as `diagrams/dsl`, never another guide, appended to its steps; a guide with an include may have no steps of
its own, and a Node skill is included only when every tool it names is the assistant's) into the
reference's `guide`, with `bodyFrom` (where its steps start in its text), which
`apps/hub-api/src/assistant/skills/index.ts` turns into playbooks. A guide is kept as written, byte for byte, under
the same copy rules as any reference (no em or en dash); its text reaches Node turns too, so an edit runs the guides
snapshot and the evals.

`writeSharedSkills(dest, { release })` (or `node scripts/generate.mjs --share <dir>`) writes the same skills as
files for a release: `<name>/SKILL.md`, `<name>/references/*.md` and `manifest.json` (`release`, and per skill
its `audience`, `keywords`, `sha256` and every file's size and SHA-256). The CLI's build, its archives and the
sidecar call it (docs/04 §2.1, docs/26).

## Writing a section

- A file is `sections/<folder>/NN-name.md`: two digits, then lower-case words joined by hyphens. The
  number orders the folder; a variant of a section shares its number (`10-facts.md`,
  `10-facts-own-web.md`), and the code chooses one by its condition. Wording is never patched with
  string replacement.
- The text is sent as written, after notes for people (`<!-- ... -->`) and outer blank lines are
  removed. Keep each file to rules or data; say why a rule is there in its note.
- `{{name}}` is a variable the caller fills. A list renders one item per line. A section whose list
  is empty, or whose text renders empty, is left out.
- Write rules as what to do, in Ensemble's own words. No Markdown headings (models copied a heading
  into their replies), and no em dash, en dash or double hyphen: the generator refuses them.

After editing a section or a skill, run `pnpm prompts:build` (`pnpm --filter @ensemble/prompts build:sections`)
and commit the generated modules with it. `pnpm prompts:check` and the package's tests fail while they
are out of date; CI runs both.

## Assembling

```ts
import { assemble } from "@ensemble/prompts";

const result = assemble({
  surface: "node",
  sections: [
    { name: "constitution/03-acting", tier: "stable" },
    { name: "node/57-memories", tier: "context", priority: 4, vars: { memories }, trim: "memories" },
  ],
  vars: { owner: "Mira" },
  budgets: { stable: 6000, context: 3000 },
});
```

- **Tiers.** `stable` (the constitution, the role, what it can do) is the same byte for byte while a
  node and its setup are the same. `context` changes between turns: the room and who is in it, crew
  and rooms, labelled as information, not instructions; then, each under its own label, the skills for
  this request (guidance), the owner's standing preferences (what they told the node to remember) and
  what their workspace holds for the turn (information).
  `volatile` is the turn packet.
- **Budgets** are tokens per tier, estimated as characters / 4. Each tier is filled in priority order
  (lower first, then the order given). A section that does not fit is left out whole, or loses the
  last items of its `trim` list, never part of a sentence; either way it is listed in `dropped`.
- **Result.** `text` (the tiers in order), `tiers` (each tier's text), `version` (a hash of the
  section files used and their SHA-256: which instructions, at which revision), `hash` and `hashes`
  (of the text and of each tier), `sections` (`name`, `tier`, `chars`, `tokens` for each section used)
  and `dropped`.
- A surface may use its own folder and the constitution; a section from another surface's folder is
  refused, and so is a variable left out.

`renderSection(name, vars)` fills one section; `sectionText(name)` is its text unfilled.

## Where the tiers go

On Ensemble's own model loop a node turn's system message is the stable and context tiers, and the
user message is the turn packet. On the owner's own AI plan (Claude Code, Codex, Copilot and the
rest) the system prompt is the stable tier alone, so the agent's session keeps the instructions it
began with, and the context tier leads the turn's prompt. Each node turn records `version`, the
hashes, the sections and what was dropped once, as its `node.instructions` metric; each of its
`model.call` metrics names only the version and hashes (docs/35 §5.5).

## Checks

```sh
pnpm --filter @ensemble/prompts test        # assemble, budgets, the generated module up to date
pnpm --filter @ensemble/prompts typecheck
```
