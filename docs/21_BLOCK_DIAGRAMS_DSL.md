# 21 · Block diagrams: Ensemble diagram language

Describe a diagram with one statement per line, or edit its blocks on the canvas. Give each block an ID and a shape named in words, then connect the IDs. Agents usually write the initial diagram; people can refine it in the editor. Ensemble builds the JSON, lays out the blocks and draws them for you.

The editor stores the text. Dragging, connecting, renaming, locking, and reorganizing write back into the same language, with positions kept in a `layout` section at the bottom. A canvas edit changes only the statements it touched (`patchDiagram` in `src/patch.ts`): a moved block rewrites its `layout` row, a renamed block its `node` line, a new line goes after the other lines. A block the text already had, whose line named no shape, stays plain: `shape rectangle` is written there only where the line already said it. A block added on the canvas names its shape, a rectangle too. Comments, blank lines, the order of statements, short forms and lines the parser skipped stay as they were. The result is parsed again and must draw the edited diagram; if it does not, the edge lines and layout rows are rewritten too, and only then is the whole diagram printed. The assistant's `hub_edit_diagram` writes the same way.

Minimum window for the editor: **1024 × 640** CSS pixels. Below that, Ensemble shows a **read-only preview** with pan, zoom, Fit, SVG download and Back to diagrams. Editing controls, dragging nodes, connecting and renaming are disabled; the minimum is unchanged (`apps/hub-web/components/diagrams/editor.tsx`, `canvas.tsx`, `nodes.tsx`).

## One diagram

Start with this login flow. Change the labels to describe your own process, add or remove nodes, and connect them by their IDs.

```udl
title Login flow
direction down

node start "Start" shape circle
node form "Enter login" shape parallelogram
node check "Valid?" shape diamond
node home "Dashboard" shape rounded
node err "Show error" shape rounded color red
node db "Users DB" shape cylinder

edge start > form
edge form > check
edge check > home : "yes"
edge check > err : "no"
edge err > form
edge form -- db : "lookup"
```

Rules of thumb:

- Quote every label.
- Give every block an id (`start`, `check`, `db`) and refer to that id from lines.
- Put the shape on the block, not on the line.
- Leave positions out until someone has dragged or pressed Reorganize. The printer adds a `layout` section.

## Editor

Open **Diagrams** to browse the card grid. Choose **New diagram**, then a template or Blank.

Each card shows the diagram’s drawing (`app/(hub)/diagrams/page.tsx`) (`components/diagrams/diagram-thumb.tsx` renders the SVG once the card nears the screen; a diagram whose blocks have no stored position yet, such as one written as text by an agent or the API, is placed first with `laidOut` in `layout-client.ts` (only the blocks without a position; saved ones stay), as the page card and page exports do), its title and when it changed.

Search filters by title; Recent or Name sorts. Blank is the first template. Open a card’s ⋯ menu to download PNG, SVG, PDF or JPG without opening the diagram, or choose Delete and confirm on the card.

The editor (`components/diagrams/editor.tsx`, styles in `diagrams.css`) keeps Back to Diagrams in the app bar. Its toolbar holds the editable title, save state, Share, **Canvas only**, **More actions** (Explain this diagram, Duplicate, Version history) and **Export** (PNG, SVG, PDF, JPG; Copy as image; Copy as Mermaid). On the canvas, controls float:

- **The dock** (bottom centre): **Draw** where drawing is on in the space ([Ink](#ink)); rectangle, rounded, diamond, circle and database in one click; **Add block** with every shape; **Text box**; **Lock**; **Reorganize** with a menu for Fit vertically, Fit horizontally, *Flow* (down, right, up, left: writes `direction` and reorganizes), *Lines* (straight, curved, elbow for every line drawn the usual way: writes `curve`) and *Spacing* (compact, normal, roomy: writes `spacing` and reorganizes). On a canvas narrower than 640 px the one-click shapes hide, and below 790 px when the dock has **Draw**, so Draw, the dock and the zoom group keep one row on an iPad in landscape (**Add block** still has every shape). A new block or text box lands in the middle of what the canvas shows (moved to the nearest clear spot), and the view stays where it is.
- **Opening a diagram whose blocks have no stored position** (written as text, or a block an agent added): only those blocks are placed (`placeMissing` in `layout.ts`), each where layout would put it next to a block it is joined to, then into the nearest clear spot; every saved position stays. A diagram with no positions at all is laid out from scratch. The canvas shows "Arranging blocks…" until that is done (at most 6 seconds), then fades in fitted. The positions are saved with the next edit.
- **Zoom** (bottom left; centred with the dock on a narrow canvas): out, the zoom level (click for 100%), in, fit, and *Snap to grid* (`ZoomPill` in `canvas.tsx`). Snap to grid is kept per browser (`components/diagrams/grid.ts`): with it on, a dragged block or selection lands on the 18 px dot grid where no other block's edge is in reach, a resized one takes grid sizes, and an arrow key moves to the next grid line.
- **The format bar** (top centre) while something is selected.
- **Canvas only** puts the canvas in the browser's full screen with the title and save state at the top left and Export and Exit at the top right. In the desktop app's window, which draws its own title bar, and in the Linux app, the canvas fills the window below the title bar instead ([DESKTOP §3.1](DESKTOP.md#31-shell-and-webview)).

Every tool is a 32 px button (40 px on touch screens) with a tooltip that names it and its shortcut (`components/diagrams/toolbar.tsx`). Menus on the canvas are drawn inside it, so they still show in full screen; ↑ and ↓ move through them and Esc closes them.

## Working on the canvas

- **Reorganize** runs layout again and writes the new `layout` section. Locked blocks stay put.
- **Fit vertically** and **Fit horizontally** do the same with a compact top-down or left-to-right direction, and they update the `direction` line.
- **Lock** on the selection, or `locked` in the text, is the same flag.
- **Add a text box** inserts a `text` statement.
- **Add a block** inserts a `node` statement.
- **Resize** a selected block or text box from its corners and sides. It cannot go smaller than its text needs: the label on at most three lines with its longest word unbroken, and about half the shape's default size (`minNodeSize` in `shapes.ts`; a circle stays round). The size is the block's `layout` width and height. Renaming keeps a size you chose unless the new text no longer fits.
- **Alignment guides.** While you drag a block, a selection of blocks or a group, the box around everything moving snaps its left, centre or right edge to another block's (and its top, middle or bottom), within 6 screen pixels, and a red guide shows the match. While you resize, the edge you drag snaps the same way, and the width or height snaps to another block's, marked on both. Hold Alt to move or resize without snapping. Written for Ensemble (`components/diagrams/snap.ts`) after how Excalidraw (MIT) and draw.io (Apache-2.0) snap; React Flow's helper-lines example is a paid Pro example and is not used.
- **The format bar** floats over the canvas while something is selected: text size (−/+), **B**, *I*, U for blocks, text boxes and line labels (also ⌘B / ⌘I / ⌘U, Ctrl on Windows and Linux); for blocks the shape (every shape), five quick colours (blue, green, amber, red, purple, each with a light and a dark version), *A* for the shape's own colour and a menu with all ten palette colours and any hex colour; for blocks and text boxes the text's place (left, centre, right; and for blocks top, middle, bottom) and *Bring to front* / *Send to back*; line width, arrowhead size, straight / curved / elbow, the line's colour (the same menu), the label's width (−/+ by 20 px, when the line has a label), solid / dashed / dotted, the arrowheads (at the end, at the start, both ends, none), *Auto sides* or *Fixed sides*, *Straighten* (removes bends and waypoints) and the label for lines; and align left, centre, right, top, middle, bottom, same width and same height (as the first selected), and space evenly (three or more) for several blocks. With one block or text box selected, X, Y, W and H fields set its position and size exactly (Enter or leaving the field keeps a value; it never goes below what its text needs). *Group* puts the selection in a new group and opens its name for typing; with a group selected, the bar offers *Rename the group* and *Ungroup* (its members stay, one level up). Every change is written to the text like any other canvas edit.
- **Line labels.** Double-click a line (or its label), or use the pen in the format bar, to type its label. Enter keeps it, Esc cancels. While typing, the label's pill is the one focus edge (accent border and a 1 px ring); the field inside draws none. A label longer than 160 px wraps onto more rows, at the same words on the canvas and in exports (`edgeLabelLines` in `layout.ts`). Select the line and drag its label to slide it along the line; that writes `at` (see [Lines](#lines)).
- **A selected line's handles** (`components/diagrams/edge.tsx`): a filled dot at each end, its label, and its shape handles (see [Lines](#lines)). Drag an end onto another point of its block or onto another block to move it there; dropped inside a block away from its points, that end picks the side facing the other block. A line drawn from one block to another starts with both ends picking their sides (*Auto sides*), so it follows the blocks; a loop keeps the two points it was drawn between.
- Lines are drawn by `edgeRoute` (`src/route.ts`), shared by the canvas and the SVG export, so a bent or thick line and its arrowhead look the same in both. Each end follows its block live while it is dragged or resized. The stroke stops under the arrowhead, so a thick line never pokes past the tip.
- Export is PNG, JPG, PDF or SVG of the whole diagram, from the same geometry, in the editor or from the download menu on each row of the Diagrams list (`components/diagrams/download-menu.tsx`). Exports (`renderDiagramSvg` in `src/svg.ts`) draw frames, then lines, then blocks and text boxes, then line labels, then the diagram's ink on top (its `overlay` option), as the canvas does, and leave lock marks out. *Settings › Data › Download this space* and page exports include every diagram as PNG, SVG and source text, ink included.
- `GET /api/diagrams/:id/svg` (`routes/diagrams.ts`) returns the same drawing with its ink: blocks without a saved position are placed with `placeMissing`, as in the editor. `theme=light|dark` (default light) picks the colours and `title=0` leaves the title out. For a client that draws the ink itself over the picture (the phone app's diagram screen, with its pen), `ink=0` leaves the ink out and `boxes=1` marks each block and text box with its id and box in diagram coordinates (`data-block`, `data-box="x y w h"`), so ink hangs on them as in the editor. Drawings are cached by diagram version and the ink page's `seq`, since ink writes leave the version alone. Today's Diagrams tile asks for the viewer's theme without the title. The phone's `mobile` key reads it and the diagram's ink routes as the signed-in page does (`routes/mobile-diagram-ink.integration.test.ts`).
- **Editing requires at least 1024 × 640 CSS pixels.** Smaller windows show only a read-only pan/zoom preview and SVG download, under *Preview only. Editing needs a bigger window.* (the size is in its ⓘ). The preview opens no smaller than 75%, so the labels can be read; pan to see the rest.
## Ink

Where the space has drawing on, people write and draw on the canvas by hand ([build decision D3](stylus-drawing-build.md#d3-diagrams-ink-on-the-react-flow-canvas)). The diagram's text never changes: ink is the diagram's drawing (`target_kind = diagram`), saved on its own and drawn by the ink layer inside React Flow's viewport, so it pans and zooms with the blocks (`components/diagrams/diagram-ink.tsx`).

- **A pen draws** (Apple Pencil, S Pen, a laptop pen); a finger and a mouse keep panning, dragging blocks, connecting lines and selecting. The first pen touch shows the drawing tools at the top of the canvas (pen, highlighter, eraser, lasso, colours, widths, undo, redo); the format bar moves below them.
- **Draw** in the dock (Alt+Shift+D) lets a mouse draw too. Pressing it again, Esc or Done goes back to selecting. Draw and the drawing tools show once the diagram's ink has loaded, for people who can edit the diagram, in any window at least 600 px wide: in a smaller window (an iPad in portrait or Split View) the blocks are a read-only preview, but a pen still writes. Phones and public links (even edit links) show the ink read only.
- **Ink inside a block or text box** (the stroke's box within the block's) hangs on it, and so does a **ring around a block** (a closed loop whose box holds exactly one block): it moves with the block, stretches when the block is resized, hides when the block is deleted and comes back when the block does (undo, version history, the same id typed again). Other ink is free, in diagram coordinates. Group frames do not hold ink, so ungrouping keeps it in place, but **free ink inside a group's frame moves with the frame** when the frame is dragged, as one undo step. A block whose id changes in the text (relabelling a block written without an id, or importing Mermaid again) leaves its ink hidden. **More** then says how many ink marks lost their block, with *Show where they were* (free ink where it last was) and *Delete them*; the server deletes ink hidden for 30 days.
- **One selection:** strokes taken with the lasso drop the selected blocks and lines, and selecting a block lets go of the strokes. With strokes selected, Delete removes them, the arrow keys nudge them, and Esc lets go; otherwise Delete removes blocks as before. Esc never acts on ink from inside a dialog or while the drawing tools' colour menu is open. The strokes' Delete button sits above, below, or beside them, wherever it covers no block, line label, or bar.
- **Undo** steps back through strokes and diagram edits in the order they were made, from the keyboard, the text pane, or the drawing tools. A stroke someone else erased since is passed over. In a small window, where the blocks are read only, undo covers the ink alone; where the diagram is read only and ink cannot be drawn, ⌘Z does nothing, as before, and never undoes something elsewhere in Ensemble.
- **Save state** in the toolbar covers the ink too: *Saved on this device* means the ink waits in the browser to be sent.
- **Exports**, the download menu, page and space exports and `GET /api/diagrams/:id/svg` draw the ink over the diagram (ink on a deleted block is left out); a picture widened by far-away ink is drawn smaller rather than past the browser's canvas limits (about 16 M pixels, 16,384 px a side). **Duplicate** first sends ink still waiting in the browser, then copies the ink with its block ids; when the space is at its ink limit the copy is made without it and says so. A **public link** shows the ink, read only.

## Undo, saving and shortcuts

- **Undo** (⌘Z / Ctrl+Z, redo ⇧⌘Z / Ctrl+Y) is one history for the text pane, the canvas and the ink, kept by `components/diagrams/history.ts` (an ink step holds its place there; the ink layer keeps what it changed): undo in the text steps back through canvas edits too, and on the canvas it steps back through typing. A word typed, the title, and a run of arrow-key nudges are each one step (changes of one kind less than 1.5 s apart). It works wherever focus is in the editor, also after Delete leaves focus on the page; in a field (the title, a label) the field's own undo applies.
- **Saving.** Edits save 0.8 s after the last change. When the diagram was saved somewhere else in the meantime (another tab, a person it is shared with, an applied assistant edit), autosave stops and a bar over the canvas offers **Reload** (take the saved version), **Keep mine** (save these edits over it; the other version stays in Version history) and a copy button for the text. A failed save (offline) shows *Not saved* and tries again after 2 s, doubling up to 30 s, with one notice per run of failures.
- On a diagram, Alt+Shift+R reorganizes, Alt+Shift+L locks the selection, Alt+Shift+N adds a text box, Alt+Shift+D turns the Draw tool on or off, Alt+Shift+F shows only the canvas, ⌘B / ⌘I / ⌘U style the selected text, and Delete removes the selection. ⌘/Ctrl + = (or +) and ⌘/Ctrl + − zoom the canvas in and out and ⌘/Ctrl + 0 fits the diagram, like the zoom buttons; the browser's page zoom keys do this only while the diagram is open and the cursor is not in the text. **Lock** needs a selection: with nothing selected its tooltip says to select blocks or text boxes first. Line labels sit above the blocks on a background, so a block does not hide them; a selected block comes above them (`components/diagrams/edge.tsx`). Dragging several selected blocks moves them all and saves all of them. Esc leaves the canvas-only view. `g` then `d` opens the diagram list from anywhere.

Package: `packages/block-diagrams`. It has no React and no DOM. The Hub UI is only the renderer and the save buttons.

### History browser

**More actions › Explain this diagram** shows layout and connection facts in a compact overview. Expand Notes, Blocks and groups, or Connections for the authored text and full topology. Shape and layout direction describe the drawing without inferring each block’s purpose or the direction of its arrows (`components/diagrams/diagram-explanation.ts`).

**More actions › Version history** (`components/diagrams/diagram-more.tsx`) opens the shared `components/history/version-history.tsx` dialog also used by pages. Entries are grouped by day and show the saved time and title; Restore asks once before it replaces the diagram.

When the work a diagram was drawn from has changed, a notice under the top bar offers **Refresh with AI**, which asks the assistant with the current diagram as context.

## Shapes

Choose one of the twenty-one shapes below. You can use any alias in the first column; saving writes the canonical name from the second column.

| Write this | Means | Typical use |
|---|---|---|
| `rectangle`, `rect`, `box`, `square`, `process` | rectangle | a step, a service, a default block |
| `rounded`, `round`, `pill`, `stadium`, `state` | rounded | a screen, a softer step, or a state |
| `diamond`, `decision`, `choice`, `if`, `rhombus` | diamond | a question |
| `circle` | circle | start or end |
| `ellipse`, `oval` | ellipse | start or end when you want it wider |
| `cylinder`, `database`, `db`, `datastore`, `storage` | cylinder | a database or store |
| `server`, `rack` | server | a process or machine |
| `triangle`, `delta` | triangle | a merge or a marker |
| `parallelogram`, `io`, `input`, `output`, `data` | parallelogram | input or output |
| `document`, `doc`, `file` | document | a file or report |
| `cloud` | cloud | an external system or network |
| `actor`, `person`, `user`, `stick` | actor | a person |
| `hexagon`, `hex`, `prepare`, `preparation` | hexagon | preparation, or a firewall-style node |
| `note`, `sticky`, `comment` | note | a note stuck to the diagram |
| `trapezoid`, `trap`, `manual` | trapezoid | a manual step |
| `queue`, `mq`, `message-queue`, `topic`, `stream`, `kafka` | queue | a message queue or event stream (a cylinder on its side) |
| `subroutine`, `subprocess`, `predefined`, `function` | subroutine | a step defined elsewhere (flowchart "predefined process") |
| `browser`, `web`, `webapp`, `website`, `window`, `frontend`, `ui` | browser | a web app or site (a browser window) |
| `delay`, `wait`, `dshape` | delay | a wait (flat on the left, round on the right) |
| `start`, `initial`, `initial-state`, `start-state` | start | where a state machine starts: a solid dot, its name not drawn |
| `end`, `final`, `final-state`, `end-state` | end | where a state machine ends: a dot in a ring, its name not drawn |

Unknown names become a rectangle, with a warning. A close miss (`dimond`) becomes the nearest shape, with a warning. Names shorter than 4 letters are not guessed, so `box` stays an alias and `red` stays a color.

Colors: `slate` (also `gray` / `grey`), `red`, `orange`, `amber` (also `yellow`), `green`, `teal`, `blue`, `indigo`, `purple` (also `violet`), `pink`. A `#rgb` or `#rrggbb` value is also kept. Anything else is ignored, with a warning.

A block's label sits in the middle of the block unless the block says `align left|right` (across) or `valign top|bottom` (down); a text box's words start at the left unless it says `align center|right`. `z 2` stacks a block or text box over those with a lower `z` (the default is 0, and among equals the one written later is on top); lines stay under the blocks and line labels over them.

Leave `color` off and the shape picks its own soft fill, with a stronger border and readable text. The same names are drawn lighter on a light canvas and deeper on a dark one. `color red` (or any name, or a hex) replaces that default.

| Shape | Default colour | Used for |
|---|---|---|
| rectangle, rounded, parallelogram, subroutine | blue | a step or process |
| diamond, document, note | amber | a decision, or paper |
| circle, ellipse | green | a start or an end |
| cylinder, queue | teal | a database, store or stream |
| server, browser | indigo | a service, machine or web app |
| triangle, trapezoid, delay | orange | a marker, a manual step or a wait |
| cloud | purple | an outside system |
| actor | pink | a person |
| hexagon | red | a gate or a check |
| start, end | slate | where a state machine starts and ends |

### Ports

Every shape has eight connection points on its outline:

`n` `ne` `e` `se` `s` `sw` `w` `nw`

Also accepted: `top`, `right`, `bottom`, `left`, `topright`, `topleft`, `bottomright`, `bottomleft`, and the compass words `north`, `south`, `east`, `west`, `northeast`, `northwest`, `southeast`, `southwest`.

```udl
title Query path
direction right

node api "API" shape server
node db "Users DB" shape cylinder

edge api.right > db.left : "query"
```

The printer writes the short names (`api.e`, `db.w`). If you leave the port off, each end uses the side facing the other block: the bottom and top when the other block is more below (or above) than beside it, otherwise the right and left (`closestPorts` in `shapes.ts`). That choice is not written back until you drag an end onto a point (or pick *Fixed sides*, which pins both ends where they are drawn); *Auto sides* clears both. A line with waypoints uses the sides facing its first and last waypoint. When two or more lines leave a diamond from the same point, the one most in line with it keeps that point and the others leave from the side point facing their block, so a decision's *yes* and *no* never share a point (`routeHints` in `route.ts`).

Rectangle points are the midpoints of the four sides and the four corners. Cylinder points sit on the top ellipse, the side of the body, and the bottom ellipse. A diamond's `ne` is the midpoint of the upper-right edge, not the corner of the bounding box. The other shapes follow the same rule: the point is on the stroke, not the box around it.

## Lines

| You write | Meaning |
|---|---|
| `edge a > b` | solid arrow into `b` |
| `edge a -> b` or `edge a => b` | same as `>` |
| `edge a --> b` | dashed arrow |
| `edge a -- b` | solid line, no arrow |
| `edge a .. b` | dashed line, no arrow |
| `edge a <> b` | arrow at both ends |
| `edge a <--> b` | dashed, both ends |
| `edge a < b` | arrow into `a` |
| `edge a > b : "yes"` | label on the line |
| `curve curved` | every line on this diagram is a curve, unless a line says otherwise |
| `edge a > b curve elbow` | this line turns at right angles |
| `edge a > b curve straight` | this line stays straight even when the diagram default is curved |
| `edge a > b width 2.5` | a thicker line, 0.5 to 8 px (default 1.5) |
| `edge a > b head 16` | a longer arrowhead, 6 to 40 px (default 10) |
| `edge a > b bend 40` | the middle of the line pulled 40 px to the side (negative is the other side); a straight line then turns once at that point, a curve bulges, and on an elbow line the middle run moves 40 px |
| `edge a > b : "yes" at 0.3` | the label 30% of the way along the line (0 is the start, 1 the end); without `at` it finds a clear spot near the middle |
| `edge a > b dotted` | a dotted line (with any arrow: `edge a <> b dotted`) |
| `edge a > b color red` | the line and its arrowheads in a palette colour (or `color #336699`); the label stays in the diagram's ink |
| `edge a > b : "a longer label" wrap 240` | the label wraps at 240 px instead of 160 (40 to 480) |
| `edge a > b via 120 40, 120 200` | the line passes through these points (canvas px), in order; `bend` is ignored while it has any |
| `edge a > a : "retry"` | a loop: out of the top of `a` and back into it, outside the block, with its label above; when another line already meets the top it moves to the right, the left or the bottom (`a.e > a.e` puts it on the right, `a.w > a.s` runs between two points) |
| `edge a > b : "yes" font 12 bold` | the label's size and emphasis (see [Text size and emphasis](#text-size-and-emphasis)) |

A chain `edge a > b > c` is two lines. The label, if you add one, belongs to the last hop. A fan `edge a > b, c` is two lines that share the label.

`curve` is `straight` (the default), `curved`, or `elbow`. Elbow is an orthogonal path: it leaves a port, turns at a right angle, and enters the other port. An elbow line with no waypoints and no bend goes around the blocks in its way (`routeAll` in `route.ts`, `routeAround` in `avoid.ts`): A* on a grid made of the lines just outside the blocks near its ends, with a cost for each turn and for running along a stretch an earlier line already uses, so lines that share an end fan out. The route is worked out when the line is drawn and never written to the text; while a block is dragged its lines turn the simple way and route again when it is dropped. Straight and curved lines go straight (or through their waypoints). Put `curve` once at the top of the diagram, and again on a line only when that line should differ. The printer omits a line's curve when it matches the diagram.

```udl
title Curves
direction right
curve elbow

node api "API" shape server
node db "Users DB" shape cylinder
node cache "Cache" shape cylinder

edge api > db
edge api > cache curve curved : "optional"
```

**Several lines between two blocks.** A request and its answer, or a path and its retry, are separate lines: each keeps its own label and arrowheads, and they are drawn in their own lanes, 14 px apart, so they never sit on each other (`routeHints` in `route.ts`). Loops on one block nest outside each other. The canvas draws another line between joined blocks like any other; the assistant's `add_edge` adds a new line unless the same line (same way round, same label) is already there, which it then changes.

`dotted`, `color`, `width`, `head`, `bend`, `at`, `wrap`, `via` and the text style come after the label (when the label is quoted) and are written by the printer in that order: `edge a > b : "calls" curve curved dotted color red width 2 head 14 bend -30 at 0.4 wrap 200 via 200 40 font 12 italic`. In an unquoted label, words such as `bold` stay part of the label.

A bend moves with the blocks: it is a distance from the straight line between the two ends, so the line keeps its curve when either block is dragged.

On the canvas, select a line to see its shape handles. On a straight or curved line, drag the dot at its middle to bend it (dragging it back near the straight line snaps it straight); on a bent straight line, or one with waypoints, the small dots halfway along each run drag out a new waypoint, each waypoint (a square) drags to move, and a double-click removes it. On an elbow line every run has a bar that drags it sideways; the run that meets a block gets a short stub first, so the line still leaves the block straight. The middle run of a plain three-run elbow keeps its offset as `bend`, so it moves with the blocks; any other run writes its corners as `via`. Waypoints stay where they are when one block moves, move along when both of a line's blocks move together, and are dropped by Reorganize for lines whose blocks it moved. Drag the label to slide it along the line. Nothing else changes a line's shape: layout and Reorganize never bend a line, and a label without `at` is placed where it is drawn, sliding along its line to the nearest spot clear of blocks, group titles and other labels (`labelSpots` in `layout.ts`), without writing anything to the text. A label whose line is not selected lets the pointer through to a block under it, so a label never stops a block from being dragged; click the line, or its label where no block is under it, to select it.

## Text size and emphasis

Blocks, text boxes and line labels take `font <px>` (8 to 48) and the words `bold`, `italic` and `underline`, after the other properties. Without them the text is plain at its usual size: 13 px in a block, 12.5 in a text box, 11 on a line.

```udl
title Release
direction right

node build "Build" shape rectangle font 16 bold
node ship "Ship it" shape rounded color green italic
text warn "Freeze on Fridays" font 14 bold underline

edge build > ship : "green CI" font 12 bold width 2 head 14
```

A size outside 8–48 is kept inside it, with a note. A block that is too small for its text after a style change grows until the text fits.

## Groups

Use a group to draw a labeled frame around related blocks or text. Put its members inside braces or indent them beneath the group. Groups can contain other groups.

Braces:

```udl
title Checkout
direction down

group edge "Edge" {
  node web "Web app" shape rounded
  node mobile "Mobile app" shape rounded
}
group backend "Backend" {
  group data "Data" {
    node db "Orders" shape cylinder
    node cache "Cache" shape cylinder
  }
  node api "API" shape server
}

edge web > api
edge mobile > api
edge api > db
edge api > cache
```

Or indentation, four spaces or a tab (a tab counts as two spaces). A less-indented line closes the open indented group. Braces close only with `}`.

```udl
title Indented group
direction down

group backend "Backend"
  node api "API" shape server
  node db "Orders" shape cylinder

node user "Customer" shape actor

edge user > api
edge api > db
```

Deleting or ungrouping a group on the canvas keeps its members and moves them up to the parent.

On the canvas, **Group** in the format bar puts the selected blocks, text boxes and groups in a new group inside the group they share (or at the top); its name opens for typing, and a double-click on any group's title renames it. Drag a block or text box into another group's frame to move it into that group; drag it out of its own group's frame to move it out (frames are measured as they were before the drag, so moving a block around inside its group keeps it there; Alt skips this). A group left with nothing in it goes away. In the text the block's line moves into the group's braces; comments elsewhere stay.

On the canvas a frame is drawn around its members: 16 px at the sides and bottom, 40 px on top for the title, and at least as wide as the title. Drag a group by its title or its border to move it with everything inside it, as one undo step. Click the title to select the group; Lock and Delete then act on it.

The inside of a frame lets clicks through, so the blocks in it stay easy to grab (`apps/hub-web/components/diagrams/canvas.tsx`, `nodes.tsx`).

## Text boxes

Add a text box for a free-standing caption or note. You can drag it, but cannot attach connectors to it.

```udl
title Cutoff
direction down

node job "Nightly job" shape server
text caption "Runs at 02:00. Pages the on-call person if it fails."
```

`textbox` is the same keyword as `text`. The note *shape* (`shape note`) is a block with a folded corner. Use `text` when you only want words.

## Diagram types

An optional `type` line, usually the first, says what kind of picture this is. A diagram without one is a plain block diagram. Each type adds a few conventions and a budget for how much fits.

| `type` | For | Reads |
|---|---|---|
| `flowchart` | steps and questions | down |
| `architecture` | services, the stores they call, and what sits outside | right |
| `current-state` | how things work today, one column per team or zone, with the pain points marked | right |
| `state` | the states one thing goes through | right |
| `sequence` | messages between a few parties, in the order they are sent | down |
| `gantt` | tasks and milestones on a timeline, by phase | right |
| `radar` | a few options scored on the same axes | round |
| `venn` | where two or three groups overlap | none |
| `sankey` | amounts flowing from stage to stage | right |

The first four are graph types: the same blocks, lines and groups as a plain diagram, laid out on the canvas. The last five are chart types: each has its own statements and draws itself from them, described below from [Sequence diagrams](#sequence-diagrams) to [Sankey diagrams](#sankey-diagrams). A chart has no blocks to drag; the editor shows the drawing next to the text, the same picture as cards and exports, and `hub_edit_diagram` changes it only with `patch`.

`type block` is the same as no type. Short words work too (`flow`, `arch`, `current`, `state-machine`, `it current state`, `seq`, `timeline`, `roadmap`, `spider`). An unknown word is a warning and the diagram stays a plain block diagram.

Three words after a block's quoted label change how it reads:

- `focal` marks the one or two blocks the picture is about. They are drawn in amber with a heavier border, in light and dark.
- `external` marks something outside the system (a vendor, a partner, a bank). It is drawn dashed on a paler fill.
- `flag "words"` pins a short red tag to the block's top-right corner, for a pain point. The tag shows up to 32 characters.

`footer "words"` draws a bar under the whole diagram: the one sentence the picture argues.

In a `current-state` diagram each top-level group is a column (a team, a system or a zone), kept left to right in the order the groups are written, even when a line runs back. It reads `right` unless a `direction` line says otherwise.

```udl
type current-state
title Orders today
curve elbow

group sales "Sales" {
  node crm "CRM" shape server
}
group ops "Operations" {
  node sheet "Order sheet" shape document flag "Retyped by hand"
}
group finance "Finance" {
  node ledger "Ledger" shape cylinder
  node bank "Bank" shape cloud external
}

edge crm > sheet
edge sheet > ledger
edge bank > ledger : "statement"
footer "Orders take two days to reach the ledger"
```

A typed diagram has a budget: up to 9 blocks, 12 lines and 2 `focal` blocks. Past it `hub_validate_diagram` and the editor warn; the diagram still saves and draws. Split a bigger picture in two, or group what repeats. Plain block diagrams have no budget.

The *Architecture* and *Current state* templates start from these types. The types, their conventions and budgets are adapted from [diagram-design](https://github.com/cathrynlavery/diagram-design) (MIT).

## Sequence diagrams

`type sequence` draws lifelines side by side in the order they are declared, and messages from top to bottom in the order they are written.

```udl
type sequence
title Token refresh

actor user "Customer"
participant app "App"
participant api "API" focal
participant idp "Identity provider" external

edge user > app : "open items"
edge app > api : "GET /items"
edge api --> app : "401"
alt "token expired" {
  edge app > idp : "refresh"
  edge idp --> app : "new token"
} else "other error" {
  edge app --> user : "sign in again"
}
edge app > app : "cache"
edge app ~~> api : "usage event"
footer "One refresh, then retry"
```

- `participant id "Label"` is a lifeline in a box; `actor id "Label"` is a person, drawn as a figure. `node id "Label"` works as `participant`. `focal` and `external` work as on blocks.
- A message is `edge from > to : "label"`. `edge` is optional, and so is the colon before a quoted label. The arrow says what kind of message it is: `>` (or `->`, `->>`) is a call, a solid line with a filled head; `-->` is a reply, dashed with a filled head; `~~>` (or `-)`) is sent without waiting, with an open head. `reply` or `async` after the label does the same as the arrow.
- A message from a lifeline to itself is drawn as a loop to its right.
- A call opens an activation bar on the lifeline it reaches, and the reply that goes back to the caller closes it. `activate id` and `deactivate id` add or end a bar by hand.
- `alt "condition" { … } else "otherwise" { … }` draws branches, `opt "condition" { … }` something that only sometimes happens, and `loop "every page" { … }` something that repeats. A frame can hold other frames. `end` closes a frame too. Only `alt` splits with `else`, and two branches read best.
- `title` and `footer` work as in every diagram. A sequence diagram has no `layout`, `direction`, `curve` or `group`: its places come from the order of the text.
- Budget: 5 lifelines and 12 messages. Past them `hub_validate_diagram` and the editor warn.

A message to a lifeline that was never declared adds it, with a warning. The editor shows the drawing next to the text, the same picture as cards and exports; change it in the text. The *Sequence* template starts from a sign-in with an `alt` frame.

Message kinds, frames with an operator tab and the lifeline budget are adapted from [diagram-design](https://github.com/cathrynlavery/diagram-design) (MIT).

## Gantt charts

`type gantt` draws one row per task, in the order written, against a time axis.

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
  task docs "Docs" start 2026-03-23 end 2026-04-10
  milestone ship "Ship" after beta, docs focal
}
footer "Ship by late April"
```

- `task id "Label"` is a bar. It starts on `start DATE`, or `after` one or more tasks (when the last of them ends), or, with neither, when the task written above it ends. Its length is `weeks N`, `days N` or `end DATE`, the last day counted in. Dates are written `YYYY-MM-DD`.
- `milestone id "Label"` is a diamond on one day: a date, or `after` tasks.
- `phase "Label" { … }` groups tasks under a heading. Tasks outside any phase are fine.
- `focal` draws a task or milestone in the accent colour, `done` fills its bar in and adds a tick.
- `today DATE` draws a dashed line with a *today* tag.
- A plan with no dates at all counts in weeks from its start (*Week 1*, *Week 2*).
- A line joins each task to the tasks it waits for.
- Budget: 12 tasks and milestones together, 2 focal.

## Radar charts

`type radar` puts the axes round a centre, the first pointing up, and draws each series as a closed shape.

```udl
type radar
title Vendor comparison
scale 0 10

axis cost "Cost"
axis speed "Speed"
axis support "Support"
axis security "Security"
axis fit "Fit"

series ours "Our plan" 8 6 7 9 5 focal
series them "Competitor" 6 8 5 6 7
```

- `axis id "Label"` adds a spoke; several can share a line, separated by commas.
- `series id "Label"` then one score per axis, in the order of the axes. Too few scores are drawn at the lowest score, extra ones are left out, both with a warning.
- `scale MIN MAX` sets the range. Without it the range runs from 0 to a round number above the highest score.
- Rings mark each fifth of the range, and their values sit on the top spoke only. Only a `focal` series has dots at its scores, so the one to read stands out.
- Budget: 3 to 5 axes and up to 5 series.

## Venn diagrams

`type venn` draws two or three overlapping circles.

```udl
type venn
title Where we fit
set eng "Engineering"
set design "Design"
set product "Product"

overlap eng design "Prototypes"
overlap design product "Research"
overlap eng design product "Us" focal
```

- `set id "Label"` is a circle. A number after the label is its size: give every set a size and the circles' areas compare honestly; give none and they are drawn the same.
- `overlap a b "Label"` names where two sets meet, and `overlap a b c "Label"` where all three do. A `focal` overlap is filled in the accent colour, a `focal` set drawn in it.
- A fourth set is an error: four circles cannot show every overlap.
- Copy as Mermaid gives a flowchart with a block for each set and overlap, since Mermaid has no Venn diagram.

## Sankey diagrams

`type sankey` draws amounts as ribbons, each as wide as its amount, from stage to stage left to right.

```udl
type sankey
title Where the budget goes
unit "k$"

node budget "Budget"
node eng "Engineering"
node sales "Sales"

flow budget > eng 120
flow budget > sales 60
flow eng > salaries 90 focal
flow eng > tools 30
flow sales > salaries 40
flow sales > ads 20
```

- `flow a > b 120` moves an amount from one node to another; `flow` is optional, and `->` works too. A node needs no line of its own: `node id "Label"` only gives it a label or makes it `focal`.
- Nodes that only send are the first stage; every other node sits one stage past the furthest node that flows into it. Within a stage, nodes are ordered so ribbons cross as little as they can.
- Each node is as tall as the larger of what comes in and what goes out, and shows that amount, followed by the `unit` if there is one.
- A flow that would go round in a circle is an error and is left out. Ribbons have no arrowheads: the direction is left to right.
- Budget: 3 stages and 12 flows.

Gantt bars, radar rings and spokes, honest Venn radii and Sankey ribbons follow [diagram-design](https://github.com/cathrynlavery/diagram-design) (MIT). The *Gantt*, *Radar*, *Venn* and *Sankey* templates start from these examples.

## Layout and locked blocks

Positions are not part of the story of the diagram. They live in `layout`, one block per line:

```text
layout
  id x y width height [locked]
```

`x` and `y` are the top-left of the block in CSS pixels. Reorganize rewrites this section.

**Fit vertically** lays the diagram top to bottom with tighter spacing and writes `direction down`. **Fit horizontally** lays it left to right and writes `direction right`. Both leave locked blocks where they are. Reorganize keeps the direction the diagram already has.

`spacing 56 72` sets the room layout leaves between blocks in a row and between rows (8 to 240 px; one number sets both). It wins over the fit presets. Without it Reorganize uses 32 and 40 (44 between rows when lines are elbows). Written after a `layout` section without braces, it ends the rows, unless a block is named `spacing` (then the line is that block's row).

`locked` on a block, a text box, a group, or a layout line means Reorganize, Fit vertically, and Fit horizontally will not move it. A locked group also holds every member that already has a position. The first time something has no position, layout assigns one. After that, the lock keeps it.

On the canvas, a locked block, text box or group, and everything in a locked group, cannot be dragged or resized; a group that holds a locked block stays where it is. Unlock first (Lock, Alt+Shift+L). A locked group shows a lock on its title.

A dragged block lands exactly where it is dropped. Nothing else is pushed aside; group frames refit around their members. Reorganize is what separates blocks.

When a diagram opens with a saved layout whose blocks or group frames cover each other (`layoutOverlaps`; a text box over a block, or a block with a stacking order `z`, is on top on purpose and does not count), the editor shows *Some blocks overlap.* with **Tidy up**. Tidy up runs Reorganize as one undoable change and keeps locked items where they are. Dismissing the notice hides it until the diagram is opened again.

```udl
title Floor
direction right

node lobby "Lobby" shape rectangle locked
node desk "Desk" shape rectangle
node room "Room" shape rectangle

edge lobby > desk
edge desk > room

layout
  lobby 40 48 168 64 locked
  desk 280 48 168 64
  room 520 48 168 64
```

## What the parser forgives

These are warnings or skipped lines. They do not wipe the diagram.

1. One statement per line. Blank lines are ignored. A line whose first non-space characters are `#` or `//` is a comment.
2. A line that is not a statement is an **error**, named with its line number, and skipped. Blocks and lines around it still exist.
3. A missing `)`, `]`, or closing quote is a **warning**. The statement is still used.
4. A missing `:` before a line label is a **warning**. The leftover words become the label.
5. Shape and color names ignore case, spaces, and underscores. The alias table above is exact and does not warn.
6. A shape within two single-character edits of a known name (and at least 4 letters long) is a **warning**, and that shape is used. Otherwise the block is a rectangle and the parser warns.
7. An unknown color is a **warning** and the block keeps the default color.
8. An endpoint that was never declared creates a rectangle and warns. Prefer declaring blocks yourself so the shape is right.
9. Declaring the same id twice warns. The later line wins.
10. Keywords may be uppercase. `block`, `connect`, and `link` mean `node` and `edge`. `pinned` means `locked`.
11. A `}` with no group, or a layout row for an unknown id, is reported and skipped.
12. If the first real line is `flowchart`, `graph`, `sequenceDiagram`, `gantt`, `radar-beta` or `sankey-beta`, the whole text is read as Mermaid. Style, class, and click lines in Mermaid warn and are ignored.

```udl-loose
title Loose reading
direction down

node start "Start" (circle
node choice "Valid?" shape dimond
edge start > choice yes
edge choice > "Dashboard"
```

The broken line in the middle does not remove the blocks around it:

```udl-broken
title Still here
direction down

node start "Start" shape circle
this line is nonsense !!!
node next "Next" shape rectangle

edge start > next
```

## Mermaid import

A flowchart copied from Mermaid is accepted as-is. After import, Save writes Ensemble text (ids, `shape` words, `edge` lines). Supported piece of Mermaid:

- Header `flowchart` or `graph`, with `TD`, `TB`, `BT`, `LR`, `RL`.
- Shapes: `[rect]`, `(rounded)`, `([stadium])`, `[[subroutine]]`, `[(cylinder)]`, `((circle))`, `{diamond}`, `{{hexagon}}`, `[/parallelogram/]`, `[\parallelogram\]`, `[/trapezoid\]`, `[\trapezoid/]`, `>triangle]`.
- Arrows: `-->`, `---|label|`, `-->|label|`, `-- text -->`, `---`, `-.->`, `==>`, `<-->`.
- `subgraph id [Label]` … `end`.

```mermaid
flowchart TD
  start([Open the app]) --> check{Signed in?}
  check -->|yes| home[Home]
  check -->|no| login[Sign in]
  login --> check
  db[(Accounts)]
  login --> db
```

A text whose first line is `sequenceDiagram` is read as a Mermaid sequence diagram: `participant` and `actor` (with `as`), messages (`->>`, `->`, `-->>`, `-->`, `-)`, `--)`, `-x`; a `+` or `-` after the arrow is dropped, since calls and replies draw their own bars), `alt` / `else` / `opt` / `loop` / `end`, `activate`, `deactivate` and `title`. Notes and the other frames are left out, and the first warning names them. Copy as Mermaid writes a sequence diagram back as `sequenceDiagram`.

Three more Mermaid chart types are read the same way, each with a warning that names what was left out:

- `gantt`: `title`, `section` (a phase), and tasks with `done`, `crit` (focal) and `milestone`, an id, a start date or `after`, and a length in days or weeks or an end date. Dates must be `YYYY-MM-DD`; `excludes`, `axisFormat` and other settings are left out.
- `radar-beta`: `title`, `axis`, `curve` with a list of scores, `min` and `max`.
- `sankey-beta`: one `source,target,value` row per flow; a name that is not a plain id becomes a node with that label.

Copy as Mermaid writes a Gantt, radar or Sankey diagram back the same way.

Other Mermaid diagram types (class, ER) are not this importer. Describe them with the statements above.

## More examples

### System architecture

The billing API is what the picture is about, so it is `focal`; the email provider belongs to someone else, so it is `external`.

```udl
type architecture
title Billing system
direction right

node user "Customer" shape actor
node web "Billing site" shape rounded
node gw "Gateway" shape hexagon

group platform "Platform" {
  node api "Billing API" shape server focal
  node pay "Payments" shape rectangle
  node db "Ledger" shape cylinder
  node bus "Events" shape parallelogram
}

node mail "Email provider" shape cloud external

edge user > web
edge web > gw
edge gw > api
edge api > pay
edge api > db
edge api > bus
edge pay > mail : "receipt"
```

### Network

```udl
title Office network
direction right

node people "Staff" shape actor
node wifi "Wi-Fi" shape cloud
node fw "Firewall" shape hexagon
node sw "Core switch" shape rectangle
node app "App server" shape server
node db "Directory" shape cylinder
node wan "Internet" shape cloud

edge people > wifi
edge wifi > sw
edge sw > fw
edge fw > wan
edge sw > app
edge app > db
```

### Data pipeline

```udl
title Nightly warehouse
direction right

node src "App database" shape cylinder
node extract "Extract" shape parallelogram
node clean "Clean rows" shape rectangle
node check "Quality ok?" shape diamond
node warehouse "Warehouse" shape cylinder
node report "Daily report" shape document
node alert "Page on-call" shape note

edge src > extract : "snapshot"
edge extract > clean
edge clean > check
edge check > warehouse : "yes"
edge warehouse > report
edge check > alert : "no"
```

### Decision tree

```udl
title Refund
direction down

node ask "Refund asked" shape rectangle
node window "Inside 30 days?" shape diamond
node used "Item used?" shape diamond
node approve "Approve refund" shape rounded color green
node deny "Deny" shape rounded color red
node review "Manual review" shape note

edge ask > window
edge window > used : "yes"
edge window > deny : "no"
edge used > review : "yes"
edge used > approve : "no"
```

### Org chart

```udl
title Support team
direction down

node lead "Team lead" shape actor
node alex "Alex" shape actor
node blair "Blair" shape actor
node chen "Chen" shape actor

edge lead > alex
edge lead > blair
edge lead > chen
```

### State machine

States are `rounded` blocks (`shape state` is the same), with a `start` dot where it begins and an `end` ring where it finishes; neither draws its name, which still shows on hover, in Explain and in references. A line is a transition, labelled `event [guard] / action`: what happens, the condition in square brackets, and what the system does after a slash. Leave out any part that does not apply (`deliver`, `pay [card ok]`, `/ send receipt`). A transition back into the same state is a loop, drawn above the state. These conventions are adapted from [diagram-design](https://github.com/cathrynlavery/diagram-design) (MIT). The *State machine* template starts from this diagram.

```udl
title Order status
direction right

node begin "Start" shape start
node placed "Placed" shape rounded
node paid "Paid" shape rounded
node shipped "Shipped" shape rounded
node done "Done" shape end

edge begin > placed
edge placed > paid : "pay [card ok] / send receipt"
edge placed > placed : "pay [card declined] / retry"
edge paid > shipped : "ship / email tracking"
edge shipped > done : "deliver"
```

### Shapes on one diagram

```udl
title Shape key
direction right

node step "Step" shape rectangle
node screen "Screen" shape rounded
node ask "Ask" shape diamond
node begin "Begin" shape circle
node wide "Wide start" shape ellipse
node store "Store" shape cylinder
node host "Host" shape server
node mark "Mark" shape triangle
node io "Input" shape parallelogram
node file "File" shape document
node net "Network" shape cloud
node who "Person" shape actor
node prep "Prepare" shape hexagon
node sticky "Sticky" shape note
node hand "By hand" shape trapezoid

edge step > screen
edge screen > ask
edge ask > begin
edge begin > wide
edge wide > store
edge store > host
edge host > mark
edge mark > io
edge io > file
edge file > net
edge net > who
edge who > prep
edge prep > sticky
edge sticky > hand
```

### Short form

The canonical form is `node` / `edge`. A short line is accepted when it is obviously a block (it has a shape) or obviously a line (it has an arrow).

```udl
title Short form
direction down

start "Start" (circle)
form "Enter login" (parallelogram)

start > form
```

## Grammar

```text
document   = { statement }
statement  = type | title | direction | curve | spacing | node | edge | group | text | footer | layout | comment | blank

comment    = "#" rest-of-line | "//" rest-of-line
blank      = empty line

type       = "type" [":" | "="] kind-name
kind-name  = "block" | "flowchart" | "architecture" | "current-state" | "state" | "sequence"
           | "gantt" | "radar" | "venn" | "sankey" | alias
title      = "title" [":"] rest-of-line
footer     = "footer" quoted-label
direction  = ( "direction" | "dir" ) [":"] direction-name
direction-name
           = "down" | "up" | "left" | "right"
           | "tb" | "td" | "bt" | "lr" | "rl"
           | "top-down" | "bottom-up" | "left-right" | "right-left"

spacing    = "spacing" number [ number ]
curve      = "curve" curve-name
curve-name = "straight" | "curved" | "elbow"

node       = ( "node" | "block" ) id quoted-label { role } { property }
           | id quoted-label shape-marker
           | label shape-marker

edge       = [ "edge" | "connect" | "link" ] endpoint { arrow endpoint } [ ":" label ] [ "curve" curve-name ] { line-look }
           | [ "edge" | "connect" | "link" ] endpoint arrow endpoint { "," endpoint } [ ":" label ] [ "curve" curve-name ] { line-look }
line-look  = "width" number | "head" number | "bend" number | "at" number | "wrap" number | "color" color | "dotted" | "via" point { "," point } | text-style
point      = number number

group      = "group" id [quoted-label] ["locked"] "{" { statement } "}"
           | "group" id [quoted-label] ["locked"] newline
               indented statements

text       = ( "text" | "textbox" ) id quoted-label [ "align" align ] [ "z" number ] ["locked"] { text-style }

layout     = "layout" [ "{" ] { layout-line } [ "}" ]
layout-line= id x y [width height] ["locked" | "pinned"]

id         = letter { letter | digit | "_" | "-" }
endpoint   = id-or-quoted-label [ "." port ]
arrow      = ">" | "->" | "=>" | "→" | "-->" | "~~>"
           | "--" | ".."
           | "<>" | "<->" | "<-->"
           | "<" | "<-" | "<--"
property   = "shape" shape | "color" color | "align" align | "valign" valign | "z" number | "locked" | "pinned" | text-style
           | "(" [shape-list] | "[" [shape-list]
role       = "focal" | "external" | "flag" quoted-label
text-style = "font" number | "bold" | "italic" | "underline"
align      = "left" | "center" | "centre" | "right"
valign     = "top" | "middle" | "bottom"
shape-list = value { "," value } [missing ")" or "]"]
shape-marker = property that names a shape
```

A `type sequence` text has its own statements:

```text
sequence   = { type | title | footer | lifeline | message | frame | else | close | activation | comment | blank }
lifeline   = ( "participant" | "actor" | "node" ) id [quoted-label] { "focal" | "external" | "actor" }
message    = [ "edge" ] id message-arrow id [ ":" ] [ label ] [ "reply" | "async" ]
message-arrow
           = ">" | "->" | "->>" | "=>" | "→"      call
           | "-->" | "-->>"                     reply
           | "~~>" | "~>" | "-)" | "--)"        async
frame      = ( "alt" | "opt" | "loop" ) [label] "{"
else       = [ "}" ] "else" [label] [ "{" ]
close      = "}" | "end"
activation = ( "activate" | "deactivate" ) id
```

The other chart types:

```text
gantt      = { type | title | footer | today | phase | close | task | milestone | comment | blank }
today      = "today" date
phase      = ( "phase" | "section" ) label [ "{" ]
close      = "}"
task       = "task" id [quoted-label] [ "start" date | date | "after" id { [","] id } ]
             [ ( "weeks" | "days" ) number | number ( "weeks" | "days" ) | "end" date ] { "focal" | "done" }
milestone  = "milestone" id [quoted-label] [ date | "after" id { [","] id } ] { "focal" | "done" }
date       = YYYY "-" MM "-" DD

radar      = { type | title | footer | scale | axis | series | comment | blank }
scale      = "scale" number [ number ]
axis       = "axis" id [quoted-label] { "," id [quoted-label] }
series     = ( "series" | "curve" ) id [quoted-label] { number } [ "focal" ]

venn       = { type | title | footer | set | overlap | comment | blank }
set        = ( "set" | "circle" ) id [quoted-label] [number] [ "focal" ]
overlap    = "overlap" id id [id] [quoted-label] [ "focal" ]

sankey     = { type | title | footer | unit | node | flow | comment | blank }
unit       = "unit" quoted-label
node       = "node" id [quoted-label] [ "focal" ]
flow       = [ "flow" ] id ( ">" | "->" | "=>" ) id [":"] number [ "focal" ]
```

Keywords are case-insensitive. A colon right after a keyword is optional (`title: Login`). Comments are whole lines only, so a label may contain `#`.

Ids are the map keys. Matching is case-insensitive. If a line names a label instead of an id and two blocks share that label, the first one wins and the parser warns.

## In the code

### Pipeline

```text
text  →  parse  →  model (JSON)  →  layout  →  render
```

1. **Parse.** Each line is read on its own. A line that cannot be read is reported with its line number and skipped. Every other line still applies.
2. **Model.** Version 1 document. Blocks, groups, lines, text boxes, and positions are maps keyed by stable ids (see [JSON model](#json-model)).
3. **Layout.** ELK layered layout, with crossing minimisation (`packages/block-diagrams/src/layout.ts`). Groups are laid out as frames around their members, nested groups inside their parent, so sibling frames never cover each other or a block outside them. Line labels get room between layers. Layout never changes a line: where a label sits along its line is worked out when it is drawn. Locked blocks keep their x,y. This runs in a web worker when the browser allows it.
4. **Render.** The Hub draws with React Flow. The same geometry (SVG paths and the 8 ports) lives in a DOM-free package, so another renderer can replace it.

`parseDiagram(text)` also accepts a Mermaid `flowchart`, `graph`, `sequenceDiagram`, `gantt`, `radar-beta` or `sankey-beta`. The editor then rewrites it as Ensemble text. Chart types skip layout: `src/charts.ts` sends each to its own module (`sequence.ts`, `gantt.ts`, `radar.ts`, `venn.ts`, `sankey.ts`), which parses, prints, places, draws, explains and converts to and from Mermaid.

`src/diagnostics.test.ts` checks a 500-node input against a 250 ms CPU-time budget. Parallel-process preemption is not counted as parser work; browser/UI responsiveness is a separate measurement.

### JSON model

Schema version is `1`. Do not author this by hand. It is the contract between the parser, the layout, the canvas, and the database. Ids are keys so a later collaboration layer can store each map as a Y.Map. The row in the database also has its own integer `version` that increments on each save. That number is the document revision, not this schema version.

```json
{
  "version": 1,
  "meta": { "type": "architecture", "title": "Login flow", "direction": "down", "curve": "straight", "spacing": { "node": 32, "layer": 40 }, "footer": "One login for every app" },
  "nodes": {
    "start": { "label": "Start", "shape": "circle", "color": null, "group": null, "locked": false, "font": { "size": 16, "bold": true, "italic": false, "underline": false } },
    "db": { "label": "Users DB", "shape": "cylinder", "color": null, "group": "backend", "locked": false, "align": "left", "valign": "top", "z": 1, "role": "focal", "flag": "Slow at peak" }
  },
  "groups": {
    "backend": { "label": "Backend", "parent": null, "locked": false }
  },
  "edges": {
    "e1": {
      "from": { "node": "start", "port": null },
      "to": { "node": "db", "port": "n" },
      "label": "lookup",
      "line": "solid",
      "arrow": { "start": "none", "end": "arrow" },
      "curve": "straight",
      "width": 2,
      "head": 14,
      "bend": -30,
      "at": 0.4,
      "via": [{ "x": 120, "y": 40 }],
      "color": "red",
      "wrap": 200
    }
  },
  "texts": {
    "caption": { "text": "Draft", "group": null, "locked": false }
  },
  "layout": {
    "start": { "x": 40, "y": 40, "w": 104, "h": 104 }
  }
}
```

`font` (on nodes, texts and edges), `align` and `z` (nodes and texts), `valign` (nodes), and `width`, `head`, `bend`, `at`, `via`, `color` and `wrap` (edges) are optional; a document without them is plain text and default lines. `meta.spacing` is optional. `meta.type` is one of `flowchart`, `architecture`, `current-state`, `state`, `sequence`, `gantt`, `radar`, `venn` or `sankey`, and absent for a plain block diagram; `meta.footer`, and a node's `role` (`focal` or `external`) and `flag`, are optional too. `direction` is `down`, `up`, `left`, or `right`. `curve` is `straight`, `curved`, or `elbow`, on the diagram and on each line. A document saved before curves existed is read as `straight`. `line` is `solid`, `dashed` or `dotted`.

A chart type keeps everything in `chart`, whose `kind` is the type, and leaves `nodes`, `edges`, `groups`, `texts` and `layout` empty. A Gantt chart's `chart` holds `today` and `phases` (each a `label`, or `null` for tasks outside a phase, and its `tasks`, each with `id`, `label` and any of `start`, `after`, `length` as `{ count, unit }`, `end`, `milestone`, `role`, `done`); a radar chart's `min`, `max`, `axes` and `series` (`values` in axis order); a Venn diagram's `sets` (with an optional `size`) and `overlaps` (`sets`, `label`); a Sankey diagram's `unit`, `nodes` and `flows` (`from`, `to`, `value`). A sequence diagram looks like this:

```json
{
  "chart": {
    "kind": "sequence",
    "participants": [{ "id": "app", "label": "App" }, { "id": "api", "label": "API", "role": "focal" }],
    "steps": [
      { "kind": "message", "from": "app", "to": "api", "label": "GET /items", "style": "call" },
      { "kind": "frame", "frame": "alt", "label": "token expired" },
      { "kind": "message", "from": "api", "to": "app", "label": "401", "style": "reply" },
      { "kind": "else", "label": "" },
      { "kind": "end" }
    ]
  }
}
```

`color` is a palette name, a hex color, or `null`. `port` is one of the eight names, or `null`.

`direction: down` flows top to bottom. `right` flows left to right.
