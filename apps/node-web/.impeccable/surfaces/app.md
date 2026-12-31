---
version: 1
slug: "app"
primary_target: "app"
related_targets: ["components"]
---

## Scope

The whole signed-in Ensemble Node app: the chat shell (chat list, chat, right panel), every message and card kind, the composer, files and code, and the secondary pages (home, new, settings, routines, sessions, connections). Mode: Operate.

## Direction contract

THESIS: The conversation stays a conversation. Bubbles, names and one-line receipts fill the chat. Plans, agent sessions and asks live in the chat list beside it, nested under the chat that started them, the way ORCA and Ensemble's Agents tab nest sessions under a project. Refuses the category default: a chat timeline of stacked bordered cards and status pills.

OWN-WORLD: The neutral greys of Ensemble's Agents tab (dark #141414 canvas, #1b1b1b list, #1f1f1f panels, #262626 raised; light #fff / #fafafa / #f4f4f4), hairlines at 8% ink, Geist for the interface, SF Mono for code. Your own bubbles take the chat's colour: the node's in a DM, Satin Gold elsewhere; otherwise gold marks only the primary action and unread. Each node carries its own avatar colour in its name and its mentions; states are semantic (an amber dot when something needs you). No coloured edge highlights anywhere: selection is a fill, attention a dot. Bubbles are soft grey with 18px corners that tighten to 6px where a sender's bubbles join. The composer is one pill.

STORY: You open a chat and read it like a messaging app. You see at a glance in the list that swe-1's Copilot session is running and two questions wait. You answer the question docked above the composer. A session opens on the right with its tool calls and files, and the chat never fills up with cards.

FIRST VIEWPORT: Left, a 288px list. Each row has a 48px face, name, preview and time; under the open chat, tree-indented work rows show the plan with progress, sessions with an app logo, node name and a status dot or the still Ensemble knot, and an "n asks" row. Centre, a 760px column of GrokBot bubbles, each group led by a name line in the node's colour and closed by its 42px face. The pill composer has docked asks stacked above it. Right, a 420px panel for a session, plan or files, shown only when opened.

FORM: Pinned by the owner (seed: none (pinned)): "Work nested in left list (Recommended)", "Neutral, like Ensemble Agents", "GrokBot bubbles", "keep the chat clean like grokbot", "something on the left for such things (see how agents inside ensemble looks like its enspired from the ORCA)". Signature interaction: a receipt line in the chat and its work row in the list are the same object. Selecting either opens it in the right panel and highlights the other.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
