# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

People who already organise their work in Ensemble and want AI teammates that take a request, plan it, hand out the pieces, run them on their own computer and report back. They use Node all day, on a desktop browser or the desktop app beside their code, and on a phone to answer questions and follow work. Small teams also share rooms, where each person brings their own nodes.

## Product Purpose

Ensemble Node is the chat where you talk to persistent AI teammates ("nodes") like people: one-to-one (a DM), with a crew of your nodes, or in a room with other people and their nodes. A node plans in your Ensemble workspace and does heavy work on the computer you paired. It does that by starting and steering your own coding agents (Claude Code, Codex, GitHub Copilot, Cursor and others), and only with your approval. Success means you hand off a request, can see at a glance what every node and session is doing, answer the few questions that need you, and get a short report back.

## Positioning

Work runs on your own computer, under your own agent subscriptions and run profile, not on a cloud VM. Every node has the Ensemble assistant's tools and shares Ensemble's account, workspace and credits. People and their nodes work together in one room, and each person's private context stays private.

## Operating Context

- Conversations: DMs, crews (with a lead that turns a request into one plan whose steps other nodes carry out), and rooms with up to 10 people.
- What a node produces: messages, plans, agent sessions on the paired computer (with tool calls, files changed, screenshots and reports), and owner-only questions. Those questions include held changes, secrets typed into a sealed box, sign-ins, folder or website permissions, administrator commands, and plan decisions.
- Files: files on messages, original files on connected computers opened beside the chat, and document previews.
- Node will later be embedded inside Ensemble, and can also be used on its own. The two must feel like one product.

## Capabilities and Constraints

- The website is a pure client of Ensemble's API (`/api/node/*`); the logic, orchestration and wire types belong to Ensemble's hub-api. Redesign work changes presentation, not behaviour.
- Owner-only content (cards, private messages) must stay visibly private.
- Node faces are canvas-drawn signature avatars with their own animation (`lib/node-face.js`); their motion is fixed, and only their size may change.
- Stack: Next.js 15, React 19, Tailwind 3, TypeScript 5, lucide icons, TanStack Query. No component library.

## Brand Commitments

- Ensemble's identity: the Woven Chorus mark and the Satin Gold accent (`#D7B56F` dark, `#876324` light), shared with the Ensemble app and CLI.
- Visual kinship with Ensemble's Agents tab (laid out after ORCA): neutral greys, Geist for the interface, SF Mono for code. Node's default theme is that neutral palette, and Ensemble's Deep Petrol stays available as a theme.
- Owner-chosen references: GrokBot's chat (bubbles, each bot's name in its own colour, quiet one-line system notes, a pill composer), and ORCA's agent sidebar with each agent's work nested under it.
- Vendor marks belong to agent sessions and model pickers; nodes always keep their own faces.

## Evidence on Hand

- Screenshots of the current app from the local browser fixtures (`e2e/*.mjs`, which mock the API).
- Inspiration sources cloned read-only outside the repository: ORCA, OpenMausBot, duskbot and OpenDots.
- No customer quotes, metrics or testimonials exist; none may be invented.

## Product Principles

1. The chat is a conversation. Work, plans and sessions get their own place, and the chat shows one quiet line that links to them.
2. What needs you is unmissable but polite. Questions dock where you reply, and once answered they shrink to a receipt.
3. You can see every node's state at a glance: working, waiting on you, done or stopped, without opening anything.
4. Private stays visibly private.
5. One product with Ensemble: the same greys, type, accent and mark.

## Accessibility & Inclusion

Usable on phones with touch (`pointer: coarse`) and on desktops with keyboard only. Respect reduced motion and the app's own Motion off setting. Text contrast meets WCAG AA in both light and dark themes.
