---
name: Ensemble Node
description: Chat with AI teammates, where the conversation stays a conversation and the work sits beside it.
colors:
  bg: "#141414"
  sidebar: "#1B1B1B"
  panel: "#1F1F1F"
  raised: "#262626"
  bubble: "#252525"
  line: "#2D2D2D"
  ink: "#EDEDED"
  muted: "#A3A3A3"
  faint: "#8C8C8C"
  accent: "#D7B56F"
  accent-ink: "#14120F"
  ok: "#3FB950"
  warn: "#D29922"
  danger: "#F85149"
  private: "#B296F0"
  bg-light: "#FFFFFF"
  sidebar-light: "#FAFAFA"
  panel-light: "#FFFFFF"
  raised-light: "#F4F4F4"
  bubble-light: "#F1F1F1"
  line-light: "#E5E5E5"
  ink-light: "#0A0A0A"
  muted-light: "#5C5C5C"
  faint-light: "#6B6B6B"
  accent-light: "#876324"
  accent-ink-light: "#FFFFFF"
  ok-light: "#1A7F37"
  warn-light: "#9A6700"
  danger-light: "#CF222E"
  private-light: "#6C4CAA"
  node-gold: "#D7B56F"
  node-blue: "#7FB3D5"
  node-coral: "#E07A5F"
  node-sage: "#81B29A"
  node-lavender: "#B39DDB"
  node-sand: "#F2CC8F"
  node-teal: "#5FB4A2"
  node-pink: "#E8A3B5"
typography:
  display:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 600
    lineHeight: "2.25rem"
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: "2rem"
  title:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: "20px"
    letterSpacing: "-0.01em"
  section:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: "20px"
  body:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: "22px"
    fontFeature: '"cv11", "ss01"'
  body-small:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "13.5px"
    fontWeight: 400
    lineHeight: "20px"
  body-ui:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: "1.25rem"
  control:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.5
  name-line:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "12.5px"
    fontWeight: 500
    lineHeight: "16px"
  label:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: "16px"
  code:
    fontFamily: '"SF Mono", SFMono-Regular, ui-monospace, "Geist Mono", Menlo, Consolas, monospace'
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: 1.6
rounded:
  sm: "6px"
  md: "8px"
  lg: "12px"
  xl: "16px"
  bubble: "18px"
  tray: "20px"
  composer: "24px"
  full: "9999px"
spacing:
  joined: "2px"
  xs: "4px"
  sm: "8px"
  md: "12px"
  card: "14px"
  lg: "16px"
  group: "20px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "6px 14px"
    height: "36px"
  button-primary-small:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.sm}"
    padding: "4px 10px"
    height: "28px"
  button-ghost:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "6px 14px"
    height: "36px"
  button-ghost-hover:
    backgroundColor: "rgb(45 45 45 / 0.7)"
  button-quiet:
    textColor: "{colors.muted}"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "6px 14px"
    height: "36px"
  button-quiet-hover:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
  button-danger:
    backgroundColor: "rgb(248 81 73 / 0.1)"
    textColor: "{colors.danger}"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    padding: "6px 14px"
    height: "36px"
  icon-button:
    textColor: "{colors.muted}"
    rounded: "{rounded.md}"
    size: "36px"
  icon-button-hover:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
  send-button:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.full}"
    size: "36px"
  input:
    backgroundColor: "rgb(38 38 38 / 0.5)"
    textColor: "{colors.ink}"
    typography: "{typography.body-ui}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  composer:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.composer}"
    padding: "6px"
  bubble-node:
    backgroundColor: "{colors.bubble}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.bubble}"
    padding: "8px 14px"
  bubble-own:
    backgroundColor: "color-mix(in srgb, #D7B56F 24%, #141414)"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.bubble}"
    padding: "8px 14px"
  bubble-own-dm:
    backgroundColor: "color-mix(in srgb, #7FB3D5 24%, #141414)"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.bubble}"
    padding: "8px 14px"
  bubble-private:
    backgroundColor: "color-mix(in srgb, #B296F0 16%, #141414)"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.bubble}"
    padding: "8px 14px"
  receipt:
    backgroundColor: "rgb(237 237 237 / 0.06)"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.full}"
    padding: "6px 10px 6px 12px"
    height: "36px"
  receipt-hover:
    backgroundColor: "rgb(237 237 237 / 0.1)"
  receipt-selected:
    backgroundColor: "rgb(237 237 237 / 0.16)"
  ask-line:
    backgroundColor: "rgb(210 153 34 / 0.09)"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.full}"
    padding: "6px 14px 6px 12px"
    height: "36px"
  ask-line-open:
    backgroundColor: "rgb(210 153 34 / 0.16)"
  checkpoint:
    backgroundColor: "rgb(237 237 237 / 0.05)"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.full}"
    padding: "4px 12px 4px 6px"
    height: "32px"
  link-chip:
    backgroundColor: "rgb(237 237 237 / 0.07)"
    textColor: "{colors.ink}"
    rounded: "7px"
    padding: "0.05em 0.45em"
  status-pill:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.muted}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "1px 6px"
  status-pill-warn:
    backgroundColor: "rgb(210 153 34 / 0.14)"
    textColor: "{colors.warn}"
  unread-count:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.full}"
    padding: "0 6px"
    height: "18px"
  card-frame:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.bubble}"
    padding: "14px"
  ask-tray:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.tray}"
    padding: "0 14px 14px"
  code-block:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.ink}"
    typography: "{typography.code}"
    rounded: "{rounded.lg}"
    padding: "2px 12px 12px"
  chat-row:
    textColor: "{colors.ink}"
    typography: "{typography.body-small}"
    rounded: "{rounded.md}"
    padding: "6px 8px"
  chat-row-active:
    backgroundColor: "{colors.raised}"
  work-row:
    textColor: "{colors.muted}"
    typography: "{typography.name-line}"
    rounded: "{rounded.sm}"
    padding: "0 6px 0 8px"
    height: "28px"
  work-row-selected:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
  menu:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.lg}"
    padding: "4px"
  menu-item:
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "6px 8px"
    height: "32px"
  menu-item-hover:
    backgroundColor: "{colors.raised}"
  toast:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "8px 12px"
  segmented:
    backgroundColor: "{colors.raised}"
    rounded: "{rounded.md}"
    padding: "2px"
  segmented-selected:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
  switch-on:
    backgroundColor: "{colors.accent}"
    rounded: "{rounded.full}"
    height: "20px"
    width: "36px"
  switch-off:
    backgroundColor: "{colors.line}"
    rounded: "{rounded.full}"
    height: "20px"
    width: "36px"
---

# Design System: Ensemble Node

## Overview

**Creative North Star: "The Quiet Messenger"**

Node is a messenger first. You open a chat and read it like any messaging app: grey bubbles on the left, yours on the right, one pill composer at the foot. The room itself is neutral and still, built from the greys of Ensemble's Agents tab (after ORCA), so that colour can mean something. Each node speaks in its own signature colour, you speak in Satin Gold (in a DM, in your node's colour), and amber appears only where something waits for you. The work those nodes do (plans, coding-agent sessions, questions) never stacks up as cards in the timeline. It sits on a side ledger, nested under the open chat in the chat list and opened in full in a panel on the right, while the chat keeps one pill-shaped receipt for each.

The density is a working tool's: 13px controls, 15/22 message text, 28px work rows, 48px faces in the list, a 4px spacing rhythm. Depth comes from five neutral surfaces a few steps apart and from hairlines; real shadow is kept for what floats over the page. Motion is short (100 to 260ms), eases out, arrives from where a thing was opened, and stops for reduced motion and the app's own Motion off. The node faces are the one place with character in motion: canvas-drawn signatures whose expressions are fixed.

Rejected by the owner: a chat timeline of stacked bordered cards and status pills; coloured edge highlights of any kind; uppercase kickers and eyebrows; a vendor's logo standing in for a node's face.

**Key Characteristics:**
- A neutral grey room in dark and light; three more palettes repaint the same roles.
- Colour belongs to voices and states: node colours, gold for you, amber for "needs you", violet for private.
- GrokBot bubbles: 18px corners that tighten to 6px where a sender's bubbles join, names in the node's colour, one pill composer.
- Work nested beside the chat, as in ORCA's sidebar: a tree under the open chat, a right panel, one receipt line in the chat.
- No coloured edges: selection is a fill, attention a dot, structure a neutral hairline.
- Elevation is a hairline ring inside a soft shadow, only for what floats.
- Geist throughout, SF Mono for code, sentence case everywhere.

## Colors

Neutral greys carry the whole interface; colour is reserved for who is speaking and what needs you. Every colour is a role stored as an RGB triplet (`--bg: 20 20 20`) in `app/globals.css`, repainted per palette and accent by `lib/appearance.ts`, and used through Tailwind (`bg-panel`, `text-ink/75`) so alpha stays composable. The frontmatter lists the default Neutral palette with Satin Gold: dark first, and `-light` for the light theme.

### Primary
- **Satin Gold** (`accent`, #D7B56F dark, #876324 light), with **Gold Ink** (`accent-ink`) on top: Ensemble's shared accent. It fills your own bubbles outside DMs (mixed 24% over the canvas in dark, 18% in light), primary buttons, the send button outside DMs, unread counts and the unread dot. The appearance setting can swap it for Indigo, Tide, Rose or Moss, which take exactly the same role.

### Secondary
- **Node Signature Colours** (`node-gold`, `node-blue`, `node-coral`, `node-sage`, `node-lavender`, `node-sand`, `node-teal`, `node-pink`): each node carries one, chosen with its face. It appears only through that node: its face, its name line and its mentions (text mixed 58% toward ink by `.node-ink` so it holds contrast in both themes; mention washes at 14%), and in its DM your bubbles and the send button (`--chat-tint`).

### Tertiary
- **Needs-You Amber** (`warn`): something waits for you. The needs-you dot, "Needs you" labels, the ask line's wash, the dot on a chat's face, a send blocker's note.
- **Done Green** (`ok`): a finished step's tick, the plan progress fill, added diff lines, success toasts.
- **Danger Red** (`danger`): failures, Stop and Delete (red text on a 10% red wash), removed diff lines, unsent messages.
- **Private Violet** (`private`): anything only you can see: private bubbles (16% mix), the composer while it sends only to your nodes (8% wash), "only you" with its lock.

### Neutral
- **Canvas** (`bg`): the chat timeline; also the darker well under code blocks and notes.
- **List Grey** (`sidebar`): the chat list, the work panel and side drawers.
- **Panel** (`panel`): cards, menus, popovers, the composer, the ask tray, toasts.
- **Raised** (`raised`): hover, the selected row, fields (at 50%), the segmented track.
- **Bubble Grey** (`bubble`): the bubbles of nodes and people.
- **Hairline** (`line`): every structural line and inset ring.
- **Ink** (`ink`): primary text. Translucent ink is the neutral wash family: 5 to 8% for chips and inline code, 6, 10 and 16% for a receipt at rest, on hover and when open, 55% for the keyboard focus ring.
- **Muted** (`muted`): secondary text, idle icons, previews.
- **Faint** (`faint`): timestamps, counts, placeholders, the quietest labels.

Neutral is the default. Deep Petrol (Ensemble's main palette), Graphite and Juniper repaint the same nine neutral roles in `lib/appearance.ts`; components never name a palette's values.

### Named Rules
**The No Coloured Edges Rule.** Nothing is marked by a coloured border, outline, ring, underline or side stripe: not a selection, a question, a private message, a reply quote or a jumped-to message. Selection is a fill (`raised`, or the accent at 10 to 16% for a picked option), attention is a dot or a tick, structure is a neutral `line` hairline, and keyboard focus keeps its neutral ink ring.

**The Gold Is Yours Rule.** Satin Gold marks your own bubbles outside DMs (and your own reactions), primary actions and unread. In a DM your bubbles and the send button take the node's colour instead. Beyond that, gold may only show a control's on state (a switch, a checked menu item, a picked date or option), the caret and text selection. Links and icons are never gold.

**The Visible Privacy Rule.** Whatever only you can see carries the violet tint and a lock with "only you". Privacy never relies on placement or an edge alone.

## Typography

**Display Font:** Geist (with system-ui, sans-serif)
**Body Font:** Geist (with system-ui, sans-serif)
**Label/Mono Font:** SF Mono (with SFMono-Regular, ui-monospace, Geist Mono, Menlo, Consolas)

**Character:** One quiet sans for the whole interface, as in Ensemble's Agents tab, with Geist's `cv11` and `ss01` alternates on. Hierarchy comes from size and three weights (400, 500, 600); mono is for code, commands, paths, language labels and device codes only.

### Hierarchy
- **Display** (600, 30px rising to 36px from 768px, 36px line, -0.025em): the home greeting, "What are we working on?". One per screen at most.
- **Headline** (600, 24px, 32px line): page titles (Settings, Routines, Connections, Create).
- **Title** (600, 15px, 20px line, -0.01em): the chat header, drawer and sheet titles, a card's goal; 13.5px in the work panel header.
- **Section** (600, 14px, 20px line): section names inside panes and settings.
- **Body** (400, 15px, 22px line): message text in bubbles and cards. Inputs on phones never drop below 16px, so iOS does not zoom.
- **Body small** (400, 13.5px, 20px line): text inside cards; chat list names at 500, 600 when unread.
- **Body UI** (400, 14px, 20px line): forms, settings rows, notes.
- **Control** (500, 13px): buttons, receipts, filters; menu rows at 400.
- **Name line** (500, 12.5px, 16px line): a sender's name over their first bubble, chat previews, work rows.
- **Label** (500, 11px, 16px line): timestamps, status pills, "Needs you", "only you"; counts at 10.5px semibold. Numbers are tabular.
- **Code** (400, SF Mono 12.5px, 1.6 line): code blocks; inline code at 0.86em on an 8% ink wash.

### Named Rules
**The Sentence Case Rule.** Section names, labels and pills are sentence case. No uppercase kickers, eyebrows or tracked-out labels; the only tracking is the slight negative on titles and the wide spacing of a device code.

**The One Face Rule.** Geist sets everything a person reads in the interface. No second display face for headings or special moments inside the app.

## Layout

Three columns, as in ORCA and Ensemble's Agents tab. On the left, the chat list: 288px by default, resizable from 248 to 420px and remembered, collapsing to an 80px rail of faces. In the centre, the chat: a column at most 800px wide with 12px side padding, 24px from 768px. On the right, the work panel, only when something is opened: 440px by default, resizable from 360 to 760px, beside the chat from 1024px and a sheet over it below. Below 768px the chat list becomes a left drawer (min(340px, 90vw)) and a 48px phone header appears.

The chat keeps a messenger's rhythm: a new sender's group starts 20px down, and the same sender's next bubble sits 2px under the last. Bubbles take at most 86% of the column on a phone, 72% (yours) or 78% (others) from 768px; cards take 94%, 86% from 768px. A message's actions sit beside its bubble from 1180px on devices that hover, on its top corner otherwise; on touch a 450ms long press opens them. The composer stays docked at the foot above the safe-area inset, and questions dock just above it, folded to one line on touch screens.

Spacing runs on Tailwind's 4px scale: 4 and 8px inside controls, 12px for panel padding, 14px inside bubbles and cards, 16px in drawers, 20px between sender groups, 24px at the column's edge on desktop. `hover:` styles apply only on devices that can hover.

The build differs from the direction contract on two numbers, and the build is canonical: the chat column is 800px (not 760px) and the work panel opens at 440px (not 420px).

### Named Rules
**The Side Ledger Rule.** Plans, agent sessions, helpers and waiting questions live beside the chat: nested on a hairline tree rail under the open chat in the list, and in full in the work panel. The chat gets one receipt line per item, never the card itself.

## Elevation & Depth

Hybrid. Things in the flow of the page (cards, the composer, the ask tray, code blocks, owner cards, tables) are flat: a surface tone plus an inset hairline ring, which draws an edge without a border's layout shift. Only what floats above the page casts a shadow, and that shadow carries its own hairline ring, so a floating surface never needs a border too. Overlays dim the page with a 45% black scrim.

### Shadow Vocabulary
- **Pop** (`box-shadow: 0 0 0 1px rgb(var(--line) / .9), 0 12px 32px -8px rgb(0 0 0 / .45), 0 2px 6px rgb(0 0 0 / .18)`): menus, popovers, drawers, sheets, toasts, tooltips, the mention picker.
- **Float** (`box-shadow: 0 0 0 1px rgb(var(--line) / .7), 0 6px 20px -6px rgb(0 0 0 / .35)`): the small toolbar of a message's actions.
- **Inset hairline** (`box-shadow: inset 0 0 0 1px rgb(var(--line))`): cards, the composer, the ask tray, code blocks, tables, deleted bubbles, others' reactions.
- **Composer focus** (`box-shadow: 0 0 0 1px rgb(var(--ink) / .22), 0 8px 28px -12px rgb(0 0 0 / .5)`): the pill lifts slightly while you type.
- **Field focus** (`box-shadow: 0 0 0 3px rgb(var(--ink) / .06)`, with the border at ink 30%): inputs and compound search fields, on the outer edge only.

### Named Rules
**The Ring, Then Drop Rule.** Elevation is a hairline ring and a soft drop in one shadow (`shadow-pop`, `shadow-float`). Never a border plus a shadow.

**The Flat In The Flow Rule.** Anything that scrolls with the chat stays flat: a surface tone and an inset hairline, no drop shadow.

## Shapes

Soft and round, scaled to the size of the thing. Small controls (icon buttons, menu rows, pills, work rows) use 6 to 8px corners; menus, toasts and code blocks 12px; centred sheets 16px; bubbles and cards 18px; the ask tray 20px; the composer is a pill with 24px corners. What you open or answer from the chat is a full pill: receipts, ask lines, checkpoints, reactions, the send and stop buttons. Faces, dots and person avatars are round; a status dot on a face sits in a 2.5px cut-out of the row's own background. Link chips use 7px corners and inline code 5px.

### Named Rules
**The Joined Corners Rule.** Bubbles have 18px corners. Where one sender's bubbles join, the corners on the sender's side tighten to 6px: the top corner on a follow-on bubble, the bottom corner on any bubble that is not the last.

**The Pill Opens Rule.** In the chat, a full pill is something that opens or answers elsewhere (a receipt, an ask line, a checkpoint). Status that only informs is a small 6px-cornered pill, a dot or an icon.

## Components

### Buttons
Tactile and restrained: they press, they do not glow.
- **Shape:** gently rounded (8px; 6px at the small size), 36px tall (28px small), 13px medium text (12px small).
- **Primary:** Satin Gold with gold ink, 6px by 14px padding. One per decision.
- **Hover / Focus:** primary brightens 10%; ghost and quiet fill with `raised`. Every enabled button presses to 96% over 150ms. Keyboard focus is a 2px neutral ink ring at 55% with a 2px offset, never coloured.
- **Ghost:** `raised` fill, `line` border, ink text; hover fills with `line` at 70%.
- **Quiet:** muted text and no fill until hover.
- **Danger:** red text on a 10% red wash (Stop, Delete), 16% on hover.
- **Icon buttons:** 36px square (32px from 768px), 8px corners, a muted 18px icon (16px from 768px), ink on a `raised` hover.
- **Icons:** lucide at one 1.8 stroke (`svg.lucide` in `globals.css`), 14px beside 12–13px text, 16px on rows and menu items, 20px in empty states. Never decoration, never gold: no sparkles, robots, brains, wands or lightning; Ensemble's work is its knot, a node its face, a model its vendor logo.
- **Send:** a 36px circle in the chat's colour (gold, or the node's in a DM), 35% opacity while there is nothing to send. While a node writes, a 36px ink circle with a stop square replaces it.

### Chips
- **Receipt:** the line a plan or agent session leaves in the chat. A full pill 36px tall, ink at 6% (10% on hover, 16% while open in the panel), with its mark, title, "1/4" progress, a state icon and a chevron that nudges 2px on hover. Pressing scales it to 98%.
- **Ask line:** a waiting question's line. An amber-wash pill (9%, 16% while open in the tray) with the needs-you dot, the question and "Answer" in amber.
- **Checkpoint:** an answered question folded to one line, a 20px round state icon on a 5% ink pill; it opens back into the card, read only.
- **Link chip:** a bare link reads as a chip on 7% ink with the site's mark and a short name ("owner/repo #12"). Links with their own words stay ink, underlined at 30% ink and fully on hover (`.link-quiet` in cards).
- **Status pill:** 11px medium text on a 14% wash of its state colour, 6px corners.
- **Reaction:** a 24px pill; yours on a 22% accent wash, others on `raised` with an inset hairline.
- **Mention:** the node's 16px still glyph and its name in its colour on a 14% wash of that colour; a person's mention is ink on 8% ink.

### Cards / Containers
- **Corner Style:** 18px (`.card-frame`).
- **Background:** `panel`; shown whole in the work panel, the frame drops away and the card sits flat.
- **Shadow Strategy:** the inset hairline only (see Flat In The Flow).
- **Border:** none; the inset ring is the edge.
- **Internal Padding:** 14px.
- **Owner cards** (what only their owner sees) share the frame: a 28px round shield mark (amber wash while waiting), the title, "Only you" and a state pill. Docked in the ask tray (20px corners, `panel`, inset hairline), the tray is their frame: a 40px head with "Needs you · node", "1 of 3" and a fold.
- **Code blocks:** the canvas tone under an inset hairline, 12px corners, the language in 11px mono ("Code" when none) and "Copy", which turns to a green tick and "Copied"; diff lines wash green or red at 12%; at most 420px tall.
- **Tables:** an inset hairline frame with 12px corners, headers on Raised in 12.5px muted, cells 13.5/20 with a hairline between rows and no zebra, numbers right-aligned in tabular figures; a 32px fade at the right edge while more scrolls; Copy, Download CSV and Full screen as quiet 12px text buttons under the frame.
- **Changed files:** a card (18px, Surface, hairline) with "3 files changed" and `+n −m` in mono green and red, then 44px rows: FilePen, FilePlus or FileMinus at 16px, the name in 13.5px medium (struck through when deleted), the folder in faint, ArrowUpRight to open.
- **Plan progress:** an 80px bar 6px tall, ink 10% track, green fill.

### Inputs / Fields
- **Style:** 8px corners, a `line` border, `raised` at 50%, 14px text, a faint placeholder, 8px by 12px padding.
- **Focus:** the border turns ink at 30% with a 3px ink halo at 6%. Compound fields (search with an icon, chips beside an input) show this on the outer edge only, never on the inner input.
- **Error / Disabled:** errors are a line of red 12px text under the field; disabled controls drop to 50% (40% for icon buttons).
- **The composer:** one pill (24px corners, `panel`, inset hairline, 6px padding) holding attach, the text and send. A reply quote, who reads it and anything blocking a send sit on lines inside the pill above the text; valid @mentions tint in the chat's colour as you type. Sending only to your nodes washes the pill violet.

### Navigation
- **Chat list rows:** 8px corners, 6px by 8px padding, a 48px face, the name at 13.5px (semibold when unread), the time or an amber "Needs you", and the latest line at 12.5px. The open chat fills with `raised`; hover with `raised` at 55%. Unread is a gold count; something waiting is an amber dot on the face.
- **Work tree:** under the open chat on a hairline rail indented 32px: 28px rows, 12.5px text, 14px of indent per depth, a 16px node glyph, the agent's mark and a state icon. The selected row fills with `raised`; the "questions for you" row is amber text.
- **State icons:** the still Ensemble knot, 20 by 18px (working), the amber needs-you dot (needs you), a green tick (done), a red cross (failed), a faint minus circle (stopped), a faint hollow circle (waiting).
- **Filters and segmented choices:** 28px text buttons with the chosen one filled `raised`; a segmented control lifts its choice onto `panel` with a hairline and a 1px shadow.
- **Settings lists:** a node's and a crew's settings are rows, never tabs: groups on `panel` with one inset hairline around and between rows, each row 44px tall with a 16px muted icon, its name at 14px, what it is set to in muted 13px at the right and a faint chevron. A row opens its section, headed by Back and its title; Back and Escape return to the row. Actions (Pause, Export chat, Delete) sit under the list.
- **Mobile:** the chat list is a left drawer; the phone header carries the menu, the mark and search, with an amber dot on the menu when something waits.

### Bubbles (signature)
Nodes' and people's bubbles are Bubble Grey on the left, with no face beside them; in a crew or a room the first bubble of a group carries the name line (a 16px face, the name in the node's colour for a node, muted for a person, and the time), and a DM's bubbles carry none (its header names the node). A node at work is one activity line (its 28px face, what it does in muted 13px words with a shimmer, the time after 10s), with its steps folded above the reply. Your bubbles sit on the right in the chat's tint, with the time under the last. Text is 15/22 with 8px by 14px padding. Cards (plans, runs, questions, files) stand on their own without a bubble. A jumped-to message warms its own surface (accent at 20%) and fades back over 600ms; it never gains a ring.

### Node faces (signature)
Faces are canvas-drawn signatures (`lib/node-face.js`): a shape (orb, square, spark, hex, leaf, compass, pebble, bloom) in one of the node colours, with eyes and a fixed working expression for each shape on a 3.8 to 4.9s loop. Sizes in use: 16px (mentions, work rows, name lines), 28px (pickers, the activity line), 48px (chat list; 50px in the rail), 72px (home), 80px (profile), 96px (the preview beside the create form). Only one working face moves at a time; idle lists stay still.

### Motion and live states
- **Timing:** state changes take 100 to 160ms; popovers arrive in 150ms from 4px above at 98%; side drawers in 260ms from 24px on the drawer curve; centred sheets and scrims in 180ms; a new message rises 5px over 160ms. Nothing scales from zero, and surfaces opened from the keyboard (search) appear at once.
- **Working:** Ensemble's agent activity mark: loop exchange while a node waits for its first words, open weave while it writes or a run works. Only one mark moves in a view (the chat, the work panel); list rows keep the still knot. The needs-you dot (7px amber) sends out a fading ring every 2s.
- **Loading:** Ensemble's LocalSpinner (a neutral ring) for ordinary requests, its skeletons for content, its splash while Node opens. Spinners and skeletons appear after 250ms; an agent mark shows its still knot at once and moves after 350ms. Opening is one continuous splash. A running line's text is plain muted text; there is no gradient text.
- **Reduced motion and Motion off** stop every loop and entrance; the device's preference always wins.

### Named Rules
**The Fixed Signature Rule.** A node's face is its canvas signature with its own fixed motion. Change only its size: never redraw, recolour, crop, restyle or re-animate it, and never replace it with a vendor's mark (vendor marks belong to agent sessions and model pickers).

**The Receipt Is The Row Rule.** A receipt in the chat and its row in the work tree are one object. Selecting either opens it in the work panel and highlights both, with a fill.

## Do's and Don'ts

### Do:
- **Do** use the role tokens through Tailwind (`bg-panel`, `text-muted`, `bg-ink/[.06]`) so every palette, accent and theme repaints correctly.
- **Do** show selection as a fill (`raised`, or the accent at 10 to 16% for a picked option) and attention as the amber needs-you dot, a tick or a cross.
- **Do** give a node's name and mentions its own colour through `.node-ink` and `--node`, and set `--chat-tint` to the node's colour in its DM.
- **Do** leave one receipt line in the chat for each plan or session and open it in the work panel; dock questions above the composer.
- **Do** mark everything only you can see with the violet tint and a lock with "only you".
- **Do** lift floating surfaces with `shadow-pop` or `shadow-float`, and frame in-flow surfaces with an inset `line` hairline.
- **Do** keep bubbles at 18px corners, tightening to 6px where a sender's bubbles join.
- **Do** honour reduced motion and Motion off in every animation, and keep `hover:` to devices that can hover.

### Don't:
- **Don't** mark anything with a coloured border, outline, ring, underline or side stripe; structure is a neutral `line` hairline and keyboard focus a neutral ink ring.
- **Don't** use gold for links, icons, dividers or decoration; gold is your bubbles outside DMs, primary actions, unread and a control's on state.
- **Don't** stack bordered cards and status pills in the chat timeline.
- **Don't** pair a border with a drop shadow.
- **Don't** set uppercase kickers, eyebrows or tracked-out labels.
- **Don't** redraw, restyle, recolour or re-animate a node's face, or show a vendor logo in its place.
- **Don't** use gradient text.
- **Don't** colour a person's name or mention; colour is for nodes, and gold is for you.
