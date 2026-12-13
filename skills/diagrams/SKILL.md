---
name: diagrams
description: Draw and edit Ensemble block diagrams from facts already in the workspace. Use when the person asks for a diagram, flowchart, architecture sketch, pipeline, or a picture of a repo, project, or task.
license: FSL-1.1-MIT
metadata:
  audience: assistant, agent
  keywords: diagram, diagrams, block diagram, flowchart, architecture, architecture sketch, pipeline, picture of a repo
---

# Diagrams

You draw by writing Ensemble diagram text and saving it with the diagram tools; the person edits it on the canvas. Every block comes from what you read. The full language (every shape, edge and style property, the edit operations, worked examples) is `references/dsl.md`; the assistant loads it with `hub_how_to` diagram-language.

## Tools

- Read: `hub_list_diagrams`; `hub_get_diagram` (one diagram's text); `hub_explain_diagram` (a plain reading, for anyone who asks what a diagram says); `hub_validate_diagram` (diagnostics, saves nothing); `hub_get_drawing` with `kind: "diagram"` (the pen ink on a diagram, block by block, with the drawings module).
- Facts: `hub_diagram_context` (a task, project, deliverable or page: title, notes, page text, deliverables, tasks, meeting notes, linked repo ids); `hub_read_page`; `hub_repo_overview` (a repository summary from a saved link: never clone or browse GitHub yourself) and `hub_repo_read_file` for one file.
- Write: `hub_create_diagram` (`title`, `text`, and `links` to the task, deliverable, project, repo or page it came from); `hub_edit_diagram` (small edits that keep ids, locks and layout); `hub_update_diagram` (the whole text, or one unique find and replace).
- `hub_draw_like_me` (with the `drawings` module): only when the person asks for a diagram drawn like theirs ("like I draw", "in my style"). The same input as `hub_create_diagram`, drawn with the habits they set on Settings › Handwriting or that Ensemble learned from diagrams they made themselves (layout, edges, the shape of plain blocks); a set habit wins. Notes in their handwriting under blocks: `hub_write_like_me` with `route: "diagram"`.

## Where the blocks come from

- Their own work: only what you read. For a task, project, deliverable or page call `hub_diagram_context` and link its id; for a repository, `hub_repo_overview` once (one or two files with `hub_repo_read_file` when a heading is unclear). A box called "Auth service" is there only if something you read says so; fewer true boxes beat a plausible architecture.
- Pasted text, a tree or a table: only those words.
- A well-known system they name (the transformer, the OAuth 2.0 authorization code flow, a TCP handshake): its standard, textbook design and names, without parts of their own system unless they gave them.
- Too little to go on (a repo name and nothing else): that one box, and say what you could not see.

## What to draw

One diagram per request, unless they asked for several or it will not fit in 20 blocks. A request for a task or a paragraph gets no diagram.

| Kind | When | Direction | Shapes |
|---|---|---|---|
| Flowchart (`type flowchart`) | steps and questions | down | circle start and end, rectangle step, diamond question (edges "yes", "no"), actor person, cylinder store, rounded screen |
| Architecture (`type architecture`) | services and the stores they call | right | server, cylinder, cloud, rounded or browser app; the one or two blocks it is about `focal`, what belongs to someone else `external` |
| Current state (`type current-state`) | how things work today across teams or systems, and where it hurts | right | a top-level `group` per team or zone, in reading order; `flag "…"` on a block where the pain is; `footer "…"` with the one sentence it argues |
| State machine (`type state`) | the states one thing goes through and what moves it | right | start dot, rounded state, end ring; each edge label is `event [guard] / action`; a loop for staying in a state |
| Sequence (`type sequence`) | a few parties and the messages between them, in order | down | `participant` or `actor` per party, up to 5; `edge a > b : "call"`, `-->` reply, `~~>` without waiting; `alt` / `opt` / `loop` frames; up to 12 messages |
| Gantt (`type gantt`) | work on a timeline: tasks, phases, milestones, what waits for what | right | `task id "…" start DATE weeks N` or `after id`; `milestone`; `phase "…" { }`; `done`; `today DATE`; up to 12 tasks and milestones |
| Radar (`type radar`) | a few options scored on the same axes | round | `axis` 3 to 5, `series id "…"` one score per axis, up to 5; `scale MIN MAX` |
| Venn (`type venn`) | where two or three groups overlap | none | `set id "…" [size]`, 2 or 3; `overlap a b "…"` |
| Sankey (`type sankey`) | an amount splitting and merging from stage to stage | right | `flow a > b N`, no cycles, up to 3 stages and 12 flows; `unit "…"` |
| Pipeline | records from a source, through jobs, into a store | right | parallelogram input, server job, cylinder store, document output |
| Org or decision tree | who reports to whom; one question splitting | down | actor; diamond then a short chain per answer |
| Repo map | the parts one repository names | right | rectangle module, a group per area |

## Writing it

- `node api "API" shape server`: a short, stable, lowercase id, then the quoted label. Never reuse or rename an id unless asked; never use `straight`, `curved`, `elbow`, `curve`, `shape` or `color` as one.
- Edges use ids: `edge a > b` solid, `edge a --> b` dashed (optional, async or residual), `edge a -- b` no arrowhead (a lookup), `edge a > b : "yes"` a label of one or two words. One line per edge, so each can have a label.
- Start with a `type` line when one fits the table; it keeps the picture to 9 blocks, 12 lines and 2 `focal` blocks, and `hub_validate_diagram` warns past that. `focal`, `external` and `flag "…"` go right after the quoted label: `node api "API" focal shape server`. Use each only where what you read says so.
- Without a type, 7 to 20 blocks; past that, a `group` frame around a cluster (`group data "Data" { … }`) or a second diagram. Repeated blocks (N layers): draw one and say "× N" in the group's label.
- `direction down` for flows, orgs and decisions; `direction right` for architecture, pipelines and maps, with `curve elbow` for architecture. Leave out `color` (each shape has one) and `layout` (the editor places blocks).

## Check and save

1. `hub_validate_diagram` with the whole text; fix every error and warning (a warning means an invented block or a skipped word) and validate again.
2. Save only when ok is true, with `links` for every record the person pointed at. Do not call the write twice while it waits for Apply.

## Changing a diagram

`hub_get_diagram` first, then `hub_edit_diagram` with small ops (`add_node`, `remove_node`, `rename_node`, `add_edge`, `remove_edge`, `move_to_group`, `set_node`, `set_edge`, `set_curve`, or one `patch`): ids, locks and layout stay. A locked block cannot be removed or moved. `hub_update_diagram` with a whole text must keep the layout and locks you did not mean to drop. Describe only the change you sent.

## Example

A task says: "User submits the form. If the password matches Users, open the dashboard. Otherwise show an error."

```udl
title Login
direction down

node start "Start" shape circle
node form "Submit form" shape parallelogram
node check "Password matches?" shape diamond
node home "Dashboard" shape rounded
node err "Show error" shape rounded
node users "Users" shape cylinder

edge start > form
edge form > check
edge check > home : "yes"
edge check > err : "no"
edge form -- users : "lookup"
```

Link the task. Users is in the description, so the cylinder is fair; a "session service" is not.
