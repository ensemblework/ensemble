# Ensemble diagrams: cheat sheet

Create a diagram by describing its nodes and connections. Write one statement per line, put labels in quotes and use IDs to connect nodes. Start with this login flow, then replace the labels and IDs with your own.

```udl
title Login flow
direction down

node start "Start" shape circle
node form "Enter login" shape parallelogram
node check "Valid?" shape diamond
node home "Dashboard" shape rounded color green
node db "Users DB" shape cylinder

edge start > form
edge form > check
edge check > home : "yes"
edge form -- db : "lookup"
```

## Statement reference

Use these statements to control the diagram’s direction, shapes, connections and labels.

```text
type flowchart|architecture|current-state|state|sequence|gantt|radar|venn|sankey     optional, first line
title NAME
direction down|up|left|right
curve straight|curved|elbow
spacing BLOCKS ROWS            room layout leaves, px

node ID "Label" [focal|external] [flag "pain point"] shape SHAPE [color COLOR] [align left|right] [valign top|bottom] [z N] [locked] [font PX] [bold] [italic] [underline]
edge ID > ID [: "label"] [curve straight|curved|elbow] [dotted] [color COLOR] [width PX] [head PX] [bend PX] [at 0-1] [wrap PX] [via X Y, X Y] [font PX] [bold]
edge ID --> ID [: "label"]     dashed arrow
edge ID -- ID                  line, no arrow
edge ID .. ID                  dashed line
edge ID <> ID                  arrows both ends
edge ID < ID                   arrow into the first id
edge FROM.e > TO.w             ports: n ne e se s sw w nw
edge ID > ID                   (again) a second line, in its own lane
edge ID > ID                   (same id twice) a loop, drawn above the block

group ID "Label" {
  node ...
}

footer "The one sentence the picture argues"

text ID "Words you can drag" [align center|right] [z N] [font PX] [bold] [italic] [underline]

layout
  ID x y width height [locked]
```

## Sequence diagrams

```text
type sequence
participant ID "Label" [focal|external]
actor ID "Person"
edge FROM > TO : "call"        solid, filled head; opens a bar on TO
edge FROM --> TO : "reply"     dashed; closes the bar the call opened
edge FROM ~~> TO : "event"     sent without waiting, open head
edge ID > ID : "self"          a loop on one lifeline
alt "condition" { ... } else "otherwise" { ... }
opt "condition" { ... }
loop "every item" { ... }
activate ID / deactivate ID
```

Lifelines go left to right as declared, messages top to bottom as written. Up to 5 lifelines and 12 messages. Text that starts with `sequenceDiagram` is read as Mermaid.

## Charts

```text
type gantt
today 2026-03-24                          a dashed "today" line
phase "Build" { ... }                     a heading over its tasks
task ID "Label" start 2026-03-02 weeks 2  or days N, or end DATE (counted in)
task ID "Label" after ID, ID days 10      starts when those end; with no start, after the task above
milestone ID "Label" after ID [focal]     a diamond on one day
... [focal] [done]                        accent colour; filled bar with a tick
```

```text
type radar
scale 0 10                                optional; otherwise 0 to a round number
axis ID "Label", ID "Label"               3 to 5 spokes, first one up
series ID "Label" 8 6 7 9 5 [focal]       one score per axis, in order; up to 5
```

```text
type venn
set ID "Label" [SIZE] [focal]             2 or 3 circles; sizes make areas honest
overlap ID ID [ID] "Label" [focal]        where they meet
```

```text
type sankey
unit "k$"                                 shown after each amount
node ID "Label" [focal]                   optional, for a label
flow FROM > TO 120 [focal]                "flow" optional; ribbons left to right
```

Up to 12 Gantt tasks and milestones, 5 radar axes and series, 3 Venn sets, and 3 Sankey stages with 12 flows. Text that starts with `gantt`, `radar-beta` or `sankey-beta` is read as Mermaid.

## Choose shapes and connections

Shapes: `rectangle` `rounded` `diamond` `circle` `ellipse` `cylinder` `server` `triangle` `parallelogram` `document` `cloud` `actor` `hexagon` `note` `trapezoid` `queue` `subroutine` `browser` `delay` `start` `end`.

Useful aliases: `db` = cylinder, `decision` = diamond, `doc` = document, `person` = actor, `io` = parallelogram, `box` = rectangle, `kafka` = queue, `web` = browser, `wait` = delay, `state` = rounded, `initial` = start, `final` = end.

State machines: states are `rounded`, the first state comes from a `start` dot and the last goes into an `end` ring (neither draws its name), and each transition is labelled `event [guard] / action`, as in `edge placed > paid : "pay [card ok] / send receipt"`.

Types: with a `type` line, mark the one or two blocks the picture is about `focal` (amber) and anything outside the system `external` (dashed). `flag "words"` pins a red tag on a block. In `current-state` each top-level group is a column, left to right in the order written. A typed diagram warns past 9 blocks, 12 lines or 2 focal blocks.

Two blocks can have several lines (a request and its answer); each is drawn in its own lane. `at` places a label along its line, 0 at the start to 1 at the end. Text sizes are 8–48 px; line `width` 0.5–8, `head` 6–40.

Declare blocks before connecting them. A name used only on an arrow becomes a rectangle. An unknown shape also becomes a rectangle. The parser skips a bad line, but keeps a line with a missing `)` or `:` and warns you.

A text that starts with `flowchart`, `graph` or `sequenceDiagram` is read as Mermaid and then saved as the statements above.

## Arrange and style the diagram

Leave `layout` out when writing a new diagram. The editor fills it in when someone moves a block or presses Reorganize. Reorganize lays each group out as its own frame, clear of the others. `locked` keeps that position on Reorganize, Fit vertically, and Fit horizontally.

`curve` defaults to `straight`. Set it once for the diagram, and again on a line only when that line should differ. `elbow` turns at right angles and goes around blocks. `via` makes a line pass through points; a port (`a.e`) fixes where an end sits, without one it uses the side facing the other block. Fit vertically writes `direction down`. Fit horizontally writes `direction right`.

Leave `color` off for the shape's own soft fill (blue for a step, amber for a decision, green for a start, teal for a database, and so on). `color red` or `color "#336699"` overrides it. The same name is lighter on a light canvas and deeper on a dark one.

Read the [full language reference](21_BLOCK_DIAGRAMS_DSL.md) for more rules and examples.

## In the code

The full language reference is `docs/21_BLOCK_DIAGRAMS_DSL.md`.
