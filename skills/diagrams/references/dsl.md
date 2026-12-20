# The diagram language

The rules and examples behind the diagrams skill: every shape, edge and style property, the edit operations, and worked examples. The language itself is specified in Ensemble's `docs/21_BLOCK_DIAGRAMS_DSL.md`.

## Direction and curves

- `direction down` for flows, orgs, and decision trees. Fit vertically in the editor does the same.
- `direction right` for architecture, pipelines, ER-ish maps, and repo maps. Fit horizontally does the same.
- Leave `layout` out of a new diagram. The editor places the blocks when it opens. A `layout` that puts blocks or group frames on top of each other is dropped by `hub_create_diagram` and `hub_update_diagram` (locked positions stay), and the result says `layoutDropped`. Blocks stacked on purpose (`z`) and text boxes do not count. Text that reads clean is saved as written, comments included.
- `curve` defaults to `straight`. Set `curve elbow` for architecture and ER-ish maps (right-angle connectors). Set `curve curved` only when a flow should feel soft. One diagram-level line is enough.
- Add `curve` on a single edge only when that edge should differ: `edge api > cache curve curved : "optional"`.
- `spacing 56 72` gives layout more room between blocks and between rows; add it only when the person asks for a looser or tighter diagram.

## Types

A `type` line, first in the text, picks a kind with its own conventions: `flowchart`, `architecture`, `current-state`, `state`, `sequence`, `gantt`, `radar`, `venn` or `sankey` (below). Leave it out for a plain block diagram. Conventions and budgets are adapted from diagram-design (cathrynlavery/diagram-design, MIT).

- `focal` after a block's label: the one or two blocks the picture is about, drawn in amber. Never more than two.
- `external` after a label: something outside the system, drawn dashed.
- `flag "Retyped by hand"` after a label: a pain point, a short red tag on the block. Keep it under 32 characters.
- `footer "Orders take two days to reach the ledger"`: a bar under the diagram with the one sentence it argues. Only a claim the source makes.
- `current-state`: one top-level `group` per team, system or zone, written in the order they should read left to right; lines may run back.
- Budget for every typed diagram: 9 blocks, 12 lines, 2 focal blocks. Past it is a warning that `hub_validate_diagram` reports; cut or split rather than save it.

```udl
type architecture
title Checkout
direction right
curve elbow

node web "Shop" shape browser
node api "Checkout API" focal shape server
node db "Orders" shape cylinder
node pay "Card processor" external shape cloud

edge web > api
edge api > db
edge api > pay : "charge"
```

## Sequence diagrams

`type sequence` has its own statements; lifelines read left to right as declared, messages top to bottom as written. Use it when the order of messages is the point (a login, an API call with a retry); a picture of what talks to what is an architecture diagram.

- `participant api "API"` per party, `actor user "Customer"` for a person; `focal` and `external` as on blocks. At most 5.
- `edge app > api : "GET /items"` is a call, `edge api --> app : "200"` its reply (dashed), `edge app ~~> queue : "event"` sent without waiting. Calls and replies draw the activation bars; add `activate` / `deactivate` only when the source says something stays busy. At most 12 messages.
- `alt "token expired" { … } else "other error" { … }` for branches (two at most), `opt "first order" { … }` for something that only sometimes happens, `loop "every page" { … }` for repeats.
- No `layout`, `direction`, `group` or shapes: the text's order is the layout. `hub_edit_diagram` takes only `patch` on a sequence; for bigger changes send the whole text with `hub_update_diagram`.
- A Mermaid `sequenceDiagram` the person pasted is read as it is and saved in this language.

```udl
type sequence
title Place an order

actor user "Customer"
participant shop "Shop" focal
participant pay "Card processor" external

edge user > shop : "place order"
edge shop > pay : "charge"
alt "approved" {
  edge pay --> shop : "ok"
  edge shop --> user : "confirmation"
} else "declined" {
  edge pay --> shop : "declined"
  edge shop --> user : "try another card"
}
```

## Charts

`gantt`, `radar`, `venn` and `sankey` have their own statements too, and draw themselves from the text, like a sequence: no `layout`, `direction`, `group` or shapes, and `hub_edit_diagram` takes only `patch`. Mark at most two things `focal`.

**Gantt** (`type gantt`): work on a timeline. Up to 12 tasks and milestones.

- `task api "API" start 2026-03-02 weeks 2`; a length is `weeks N`, `days N` or `end DATE` (the last day counted in). `after api, ui` starts a task when those end; with neither, it starts when the task above it ends. Dates are `YYYY-MM-DD`; with no dates at all the axis counts weeks.
- `milestone ship "Ship" after beta` is a diamond on one day. `phase "Build" { … }` groups tasks. `done` fills a bar in, `today 2026-03-24` draws a today line.

```udl
type gantt
title Launch plan
today 2026-03-24
phase "Build" {
  task api "API" start 2026-03-02 weeks 2 done
  task ui "Web app" after api weeks 3 focal
}
phase "Launch" {
  task beta "Beta" after ui days 10
  milestone ship "Ship" after beta focal
}
```

**Radar** (`type radar`): a few options scored on the same 3 to 5 axes. Up to 5 series.

- `axis cost "Cost", speed "Speed", fit "Fit"`, then `series ours "Our plan" 8 6 7 focal` with one score per axis in the same order. `scale 0 10` fixes the range; leave it out and it runs from 0 to a round number above the top score.

**Venn** (`type venn`): where two or three groups overlap. Never four.

- `set eng "Engineering" 40`; give every set a size or none, so areas stay honest. `overlap eng design "Prototypes"` labels where two meet, `overlap eng design product "Us" focal` where all three do.

**Sankey** (`type sankey`): an amount splitting and merging from stage to stage. Up to 3 stages and 12 flows.

- `flow budget > eng 120`, one line per flow, no cycles; `node eng "Engineering"` only to give a label or mark `focal`; `unit "k$"` after each amount.

```udl
type sankey
title Where the budget goes
unit "k$"
flow budget > eng 120
flow budget > sales 60
flow eng > salaries 90 focal
flow eng > tools 30
flow sales > salaries 40
flow sales > ads 20
```

A Mermaid `gantt`, `radar-beta` or `sankey-beta` the person pasted is read as it is and saved in this language.

## Shapes

Leave `color` off. The shape already has a colour.

| Shape | Means |
|---|---|
| rectangle | a step, module, or service with no stronger shape |
| rounded | a screen |
| diamond | a decision |
| circle | start or end |
| cylinder | a database or store |
| server | a service or machine |
| parallelogram | input or output data |
| document | a file or report |
| cloud | something outside this system |
| actor | a person |
| hexagon | a check or a gate |
| note | a note stuck on the diagram |
| trapezoid | a manual step |
| queue | a message queue or event stream (Kafka, SQS, a topic) |
| subroutine | a step defined elsewhere (a predefined process) |
| browser | a web app or website |
| delay | a wait |
| start | where a state machine starts (a solid dot; its label is not drawn) |
| end | where a state machine ends (a dot in a ring; its label is not drawn) |

`text` is a caption, not a block. It cannot take an arrow.

Colour overrides are rare. `color red` on an error step is enough. Do not paint every block.

## Edges

- `edge a > b` is a solid arrow.
- `edge a --> b` is dashed.
- `edge a -- b` has no arrowhead. Use it for a lookup or a relationship that is not a step.
- `edge a > b : "yes"` labels the line. Keep labels to one or two words.
- Two blocks can have several lines between them, drawn side by side: write a request and its reply as two lines, `edge app > api : "calls"` and `edge api > app : "answers"`, when both are in the source. `edge a > a : "retry"` is a loop, drawn above the block.
- In a state machine the states are `rounded`, and a transition's label is `event [guard] / action`, each part only when it applies: `edge placed > paid : "pay [card ok] / send receipt"`. These labels may be longer than two words. Start from a `start` block and finish in an `end` block.
- A chain `edge a > b > c` is two edges. Prefer separate lines so each can have a label.

## Edit operations and styling

1. `hub_list_diagrams` if you do not have the id, then `hub_get_diagram`.
2. Prefer `hub_edit_diagram`. A locked block cannot be removed or moved. Rename and colour changes keep the lock. Ids and layout lines stay.
3. `add_node` needs `label` and usually `shape`. `add_edge` needs `from` and `to`; it adds a line, unless the same line (same way round, same label) is already there, which it then changes (its curve). `rename_node` needs `id` and `label`. `set_node` sets `shape`, `color`, `align` (`left`, `center`, `right`) or `valign` (`top`, `middle`, `bottom`). `set_curve` sets the diagram curve, and the lines drawn the old default way follow it; with `edge` it sets that one line. `set_edge` changes one line, by `id` or by `from` and `to` (its id when several lines join them): `label`, `curve`, `line` (`solid`, `dashed`, `dotted`; or `dashed` true/false), `arrows` (`end`, `start`, `both`, `none`), `width` (px), `head` (arrowhead px), `lineColor` (a palette name or hex; null is the usual colour), `wrap` (label width in px, 40 to 480), `autoSides` (true: both ends pick the facing sides again) and `via` (points the line passes through; `[]` removes them). `patch` is one unique `find` / `replace`.
4. Text size and emphasis (`font 16`, `bold`, `italic`, `underline`), line width (`width 2`), arrowhead size (`head 14`), bends (`bend 30`), dotted lines (`dotted`), line colours (`color red`), label widths (`wrap 240`), waypoints (`via 120 40, 120 200`), label placement in a block (`align left`, `valign top`) and stacking (`z 2`) are written in the text after the other properties. Use them only when the person asks; a new diagram needs none of them.
5. The Apply card shows the added, removed, and changed blocks. Do not describe a change you did not send.
6. Validate, then the write. A full `hub_update_diagram` text replace must still contain the layout and locks you did not mean to drop.

## Common mistakes

- A diagram where a table, a sentence or a chart in Plots would say it better.
- Boxes that were not in the repo, project, task, or message.
- Every block the same shape, or the same label on every line.
- More than two `focal` blocks.
- A diagram of a whole company when the task is one route.
- More than 20 blocks in one picture, or a typed diagram past 9 blocks and 12 lines: split it into an overview and a detail.
- Colours on every node.
- `curve` on every edge when the diagram already sets it.
- New ids for blocks that already exist.
- Rewriting `layout` and clearing locks.
- Saying the diagram exists before Apply.
- A second diagram when they asked to edit the one in the list.

## Worked examples

### A well-known system: the transformer, from its standard design

```udl
title Transformer (encoder-decoder)
direction up
curve elbow

node inputs "Input tokens" shape parallelogram
node in-embed "Input embedding" shape rectangle
node in-pos "Positional encoding" shape circle
group encoder "Encoder × N" {
  node enc-attn "Multi-head self-attention" shape rectangle
  node enc-norm1 "Add & norm" shape rectangle
  node enc-ff "Feed forward" shape rectangle
  node enc-norm2 "Add & norm" shape rectangle
}
node outputs "Output tokens (shifted right)" shape parallelogram
node out-embed "Output embedding" shape rectangle
node out-pos "Positional encoding" shape circle
group decoder "Decoder × N" {
  node dec-masked "Masked multi-head self-attention" shape rectangle
  node dec-norm1 "Add & norm" shape rectangle
  node dec-cross "Multi-head cross-attention" shape rectangle
  node dec-norm2 "Add & norm" shape rectangle
  node dec-ff "Feed forward" shape rectangle
  node dec-norm3 "Add & norm" shape rectangle
}
node linear "Linear" shape rectangle
node softmax "Softmax" shape rectangle
node probs "Output probabilities" shape document

edge inputs > in-embed
edge in-pos > in-embed : "added"
edge in-embed > enc-attn
edge enc-attn > enc-norm1
edge in-embed --> enc-norm1 : "residual"
edge enc-norm1 > enc-ff
edge enc-ff > enc-norm2
edge enc-norm2 > dec-cross : "keys, values"
edge outputs > out-embed
edge out-pos > out-embed : "added"
edge out-embed > dec-masked
edge dec-masked > dec-norm1
edge dec-norm1 > dec-cross : "queries"
edge dec-cross > dec-norm2
edge dec-norm2 > dec-ff
edge dec-ff > dec-norm3
edge dec-norm3 > linear
edge linear > softmax
edge softmax > probs
```

### A flowchart from a page that describes an expense policy

```udl
title Expense approval
direction down

node start "Expense submitted" shape circle
node small "Under $500?" shape diamond
node auto "Auto-approve" shape rectangle
node manager "Manager review" shape actor
node approved "Approved?" shape diamond
node pay "Pay out" shape rounded
node back "Return with a note" shape rectangle color red
node done "Done" shape circle

edge start > small
edge small > auto : "yes"
edge small > manager : "no"
edge manager > approved
edge approved > pay : "yes"
edge approved > back : "no"
edge auto > pay
edge pay > done
edge back --> start : "resubmit"
```

### A task that names three steps

Facts from `hub_get_task`: title “Login”, description “User submits the form. If the password matches Users, open the dashboard. Otherwise show an error.”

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

Link `task` to that task id. Users is in the description, so the cylinder is fair. Do not add “session service”.

### A task, from hub_diagram_context

`hub_diagram_context` for the task returns a description “The clinic web app calls the API. The API stores visits in Postgres.” and a project named “Clinic visits”.

```udl
title Clinic visits
direction right
curve elbow

node app "Clinic web app" shape rounded
node api "API" shape server
node db "Postgres" shape cylinder

edge app > api
edge api > db
```

Link `task` to that task id. Do not add a box the context did not name.

### This monorepo, from hub_repo_overview

`hub_repo_overview` for `ensemblework/ensemble` names apps `hub-web`, `hub-api`, `agent-runtime`, `context-bridge`, and `skill-forge`. Compose services are `postgres` and `redis`. A notable file is `apps/hub-web/components/shell/quick-capture.tsx`. skill-forge is drawn because the overview names it, and it gets no arrow because nothing read says what it calls.

```udl
title ensemblework/ensemble
direction right
curve elbow

node web "hub-web" shape rounded
node api "hub-api" shape server
node agent "agent-runtime" shape server
node bridge "context-bridge" shape cloud
node forge "skill-forge" shape rectangle
node capture "quick-capture" shape rectangle
node db "Postgres" shape cylinder
node cache "Redis" shape cylinder

edge web > api
edge agent > api
edge bridge > api : "read"
edge web > capture
edge api > db
edge api > cache
```

Link `repo` to that id. Postgres and Redis are the compose services. quick-capture is a file under hub-web, so it hangs off the web app. Do not add a queue, an auth service, or a second database.

### A repo description that names parts

Description: “Next.js app. API routes in app/api. Prisma schema for Account and Invoice. Stripe webhooks.”

```udl
title acme/billing
direction right
curve elbow

node web "Next.js app" shape rounded
node api "API routes" shape server
node db "Account and Invoice" shape cylinder
node stripe "Stripe" shape cloud

edge web > api
edge api > db
edge stripe > api : "webhook"
```

Those four names are in the description. Do not add Redis, a queue, or an admin app.

### Architecture with a group

Project summary: “Clinic web app and the worker share one API. The API stores visits in Postgres.”

```udl
title Clinic
direction right
curve elbow

group clients "Clients" {
  node web "Web app" shape rounded
  node worker "Worker" shape server
}
node api "API" shape server
node visits "Visits" shape cylinder

edge web > api
edge worker > api
edge api > visits
```

Link the project id.

### A pipeline from a pasted note

The person pasted: “Nightly job reads the CSV export, writes rows to the warehouse, then the report job builds the PDF.”

```udl
title Nightly import
direction right

node csv "CSV export" shape parallelogram
node load "Nightly job" shape server
node warehouse "Warehouse" shape cylinder
node report "Report job" shape server
node pdf "PDF" shape document

edge csv > load
edge load > warehouse
edge warehouse > report
edge report > pdf
```

### A decision, kept small

Task: “If the PR has tests, merge. If not, request changes.”

```udl
title Review
direction down

node pr "Pull request" shape document
node tests "Has tests?" shape diamond
node merge "Merge" shape rectangle
node changes "Request changes" shape trapezoid

edge pr > tests
edge tests > merge : "yes"
edge tests > changes : "no"
```

### A swimlane of handoffs, from a page about how expenses work today

The page says staff submit receipts, Finance retypes each one into the ledger and approves it, and Payroll pays approved ones. One lane per team, in the order the work moves; the pain point is flagged where the page says it hurts.

```udl
type current-state
title Expense reimbursement today
direction right

group staff "Staff" {
  node submit "Submit receipt" shape document
}
group finance "Finance" {
  node retype "Retype into ledger" flag "Typed in twice" shape trapezoid
  node approve "Approve?" shape diamond
}
group payroll "Payroll" {
  node pay "Pay out" shape rectangle
}

edge submit > retype
edge retype > approve
edge approve > pay : "yes"
edge approve --> submit : "no"

footer "Every receipt is typed in twice"
```

### A data model from a schema description

“An account has many invoices; an invoice has line items and may have payments.” One block per entity, a plain line per relationship with its cardinality.

```udl
title Invoicing data
direction right
curve elbow

node account "Account" shape rectangle
node invoice "Invoice" shape rectangle
node item "Line item" shape rectangle
node payment "Payment" shape rectangle

edge account -- invoice : "1..n"
edge invoice -- item : "1..n"
edge invoice -- payment : "0..n"
```

### Layers, each built on the one below

```udl
title Storage stack
direction down

group app "Application" {
  node web "Web app" shape browser
}
group services "Services" {
  node api "API" shape server
}
group data "Data" {
  node db "Postgres" shape cylinder
}

edge web > api
edge api > db
```

### Cutting a crowded picture

A design note lists eleven parts and calls three of them critical. Drawn as listed, the picture passes the budget and has no single subject; `hub_validate_diagram` warns:

```udl-loose
type architecture
title Platform
direction right

node web "Web app" focal shape browser
node mobile "Phone app" focal shape rounded
node cdn "CDN" shape cloud
node lb "Load balancer" shape server
node api "API" focal shape server
node auth "Auth" shape server
node jobs "Jobs" shape server
node queue "Queue" shape queue
node db "Postgres" shape cylinder
node logs "Logs" shape document
node metrics "Metrics" shape document

edge web > cdn
edge mobile > cdn
edge cdn > lb
edge lb > api
edge api > auth
edge api > db
edge api > queue
edge queue > jobs
edge jobs > db
edge api > logs
edge jobs > logs
edge api > metrics
edge jobs > metrics
```

Cut it: the two apps travel together (one block), the CDN and load balancer are on every request (the line says it), logs and metrics are one concern, and the note is about the API. Seven blocks, one focal; offer a second diagram for the jobs side if they want it.

```udl
type architecture
title Platform
direction right
curve elbow

node apps "Web and phone apps" shape browser
node api "API" focal shape server
node auth "Auth" shape server
node queue "Queue" shape queue
node jobs "Jobs" shape server
node db "Postgres" shape cylinder
node obs "Logs and metrics" shape document

edge apps > api
edge api > auth
edge api > db
edge api > queue
edge queue > jobs
edge jobs > db
edge api --> obs
```

### Editing without moving locked blocks

Existing text includes `node desk "Desk" shape rectangle locked` and a `layout` section that places `desk`. The person says “rename Desk to Front desk”.

Prefer `hub_edit_diagram` with one op: `{ "op": "rename_node", "id": "desk", "label": "Front desk" }`. The id stays `desk`. The lock and the layout line stay. Validate if you are unsure, then the write. Do not send a full text that omits `layout`.

### Adding a block without dropping locks

The diagram already has locked `node api "API" shape server`. The person says “add Redis, the API uses it.”

`hub_edit_diagram` ops:

- `{ "op": "add_node", "id": "cache", "label": "Redis", "shape": "cylinder" }`
- `{ "op": "add_edge", "from": "api", "to": "cache", "label": "uses" }`

The Apply preview lists the added block and the added arrow. `api` stays locked.

### Two diagrams instead of one crowded map

A pasted tree has 30 packages. Draw the top-level folders as one diagram (one block per folder, grouped if the paste groups them). Offer a second diagram only for the folder they ask about. Do not draw all 30 packages in one picture.
