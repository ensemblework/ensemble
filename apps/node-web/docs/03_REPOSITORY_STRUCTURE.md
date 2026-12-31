# 03 · Repository structure

`packages/document-viewers` contains the reused Ensemble Word, PDF and PowerPoint viewers, their parsers/worker, a small Node UI adapter, licence and `provenance.json`. `scripts/sync-document-viewers.mjs` refreshes the canonical source files from an Ensemble checkout; dependency libraries remain lazy-loaded by file format.

`packages/brand` mirrors Ensemble's `packages/brand` (the Woven Chorus mark, its morph and `web-activity/`, the agent activity player) with licence/hash provenance; refresh with `scripts/sync-brand.mjs`. `components/motion/` holds Ensemble's loading and working animations (LocalSpinner, skeletons and the splash, the agent activity mark), while `working-status.tsx` varies general waiting copy without inventing task progress.

```
ensemble-node/
├── apps/node-web/               the website (Next.js 15)
│   ├── DESIGN.md                the design system: palette, type, radii, layout, components and named rules
│   ├── PRODUCT.md, .impeccable/ product facts and the agreed direction for the design tooling
│   ├── app/
│   │   ├── page.tsx             landing (signed in → /chat)
│   │   ├── health/route.ts      /health: the commit this build was published from
│   │   ├── login/               sign in / create account (email, providers, Turnstile)
│   │   ├── welcome/             onboarding: verify, account, first node or crew, connect a computer (links to Ensemble)
│   │   └── (app)/               signed-in shell (resizable sidebar, workspace menu, live stream, ⌘K search)
│   │       ├── chat/            home: ask a node, requests to join, the chats where something waits for you, your nodes, recent conversations
│   │       ├── r/[roomId]/      a conversation: messages, cards, search, pins, filters, composer
│   │       ├── c/[cardId]/      a card's short address (a sign-in card's QR code): its conversation, its remote view
│   │       ├── n/[nodeId]/      a node: look, charter, model, files on my computer, shared-room rule, memory, pause, delete
│   │       ├── new/             create a node (from scratch or a template: handle, look, instructions), a crew (from
│   │       │                    suggestions and existing nodes) or a room (with requests to join)
│   │       ├── requests/        requests to join rooms: accept with 1–3 nodes and a lead, or decline
│   │       ├── search/          search every conversation
│   │       ├── computers/       opens Settings → Computers
│   │       ├── routines/        routines by node: pause, run now, edit, delete, runs and a run's card
│   │       ├── sessions/        session identity, recency, recorded node/crew usage and original-file cards
│   │       ├── connections/     connected apps, the same list as in Ensemble
│   │       ├── activity/        old address redirects home
│   │       └── settings/        account, credits, links to the pages above and to Ensemble, computers, browsing, sign out
│   │                            (inside Ensemble: only Node's own settings)
│   ├── components/
│   │   ├── files/               split workspace and file list (workspace.tsx), lazy original editor,
│   │   │                        floating selection action, on-demand shared-copy reader (shared-file.tsx),
│   │   │                        document/sheet previews, file/selection cards,
│   │   │                        canonical theme mapping and account-saved theme picker
│   │   ├── chat/                room view, message (actions, reactions, replies, tools a reply used) and cards,
│   │   │                        run card and its work log (run-card.tsx, work-log.tsx), the session parts of a run
│   │   │                        card (session.tsx: settings, queue, controls), a worker's report (report.tsx),
│   │   │                        evidence and files gallery: pictures and the lightbox, videos and sound in a player,
│   │   │                        compact file cards and separate downloads (evidence.tsx), every owner card's
│   │   │                        frame and its checkpoint (owner-card.tsx), every owner card by its type, shown
│   │   │                        in the chat or inside its plan's card (approval-card.tsx), a question from the computer
│   │   │                        (computer-card.tsx), a run's question or permission (run-decision-card.tsx), a
│   │   │                        command to run as administrator (sudo-card.tsx), captures held for the owner to check
│   │   │                        (held-captures.tsx), a run's live view (live-view.tsx), plan card (plan-card.tsx), helper
│   │   │                        threads (helper-thread.tsx), the questions strip above the composer (ask-tray.tsx), a plan's
│   │   │                        or run's one-line receipt in the chat (receipt.tsx), rooms with
│   │   │                        other people: their cards (room-cards.tsx: a request and its owner's card, a
│   │   │                        disclosure, status cards, a node's proposal, a lead asking to add a node to its
│   │   │                        crew) and each person's own side
│   │   │                        (room-people.tsx: the trust sheet, shareable items, away, a new request), the room's
│   │   │                        work (room-board.tsx: the Board; room-work.tsx: the offer to join its space, the one
│   │   │                        question when work starts, the lead's notes, the catch-up, results, decisions;
│   │   │                        room-space.tsx: linking its space, closing my tasks, the steward), composer, attachments
│   │   │                        (attachments.tsx: paperclip menu, Files picker, shelf, drop and paste; also on the
│   │   │                        start page), files on a message and Save on my computer (file-chips.tsx), rich text and code blocks
│   │   │                        (code-block.tsx), settings drawer (DM, crew, room), search panel, pinned bar and drawer,
│   │   │                        a device code for the owner (device-code-card.tsx), a node's live terminal or
│   │   │                        browser (live-card.tsx), a turn's trace in a drawer (trace-view.tsx), a stuck
│   │   │                        plan step's one decision (plan-decision-card.tsx)
│   │   ├── motion/              Ensemble's loaders: LocalSpinner (loading.tsx), skeletons and the splash
│   │   │                        (skeletons.tsx), the agent activity mark and still knot (agent-activity-mark.tsx),
│   │   │                        one moving mark per view (activity-view.tsx)
│   │   ├── work/                work beside the chat: the tree nested under the open chat in the list (work-tree.tsx),
│   │   │                        the panel that opens a plan, session or question on the right or as a sheet
│   │   │                        (work-panel.tsx), and which item is open (work-store.ts)
│   │   ├── shell.tsx            recent-chat sidebar, workspace menu, phone sheet, layout, auth guard, ⌘K search
│   │   ├── active-place-gate.tsx Node live in one place: "open in another window", Use here, Go to Today
│   │   ├── embed-bridge.tsx     inside Ensemble's Nodes tab: the handshake, the host's messages, every other link
│   │   │                        into Ensemble, where Node is, and the quiet "Sign in to Ensemble" note
│   │   ├── sidebar-frame.tsx    desktop resize handle, keyboard and saved width
│   │   ├── appearance-provider.tsx, appearance-settings.tsx
│   │   │                        browser-local mode, suite colours, chat backgrounds and quiet mode
│   │   ├── node-preview.tsx     Create's live preview of the node being made: face, name, handle, a first exchange
│   │   ├── node-life.tsx, node-companion.tsx, room-avatar.tsx
│   │   │                        local visits, interactive node portraits, smooth crew/room graph handoffs
│   │   ├── node-expressions.ts  bounded GSAP greetings, happy morphs, winks, blinks and twinkles
│   │   ├── routines.tsx         routines: the list, the form (schedules in a time zone, events, webhooks),
│   │   │                        a webhook's token shown once, runs and a run's card; a node's routines
│   │   │                        embedded: one list and assignee-aware form for assistant and node routines
│   │   ├── sessions.tsx         compact session inventory, original-file cards and confirmed native deletion
│   │   ├── model-picker.tsx     every model a node can use, grouped (included, own keys, AI plans)
│   │   ├── node-picker.tsx      my nodes as checkboxes with a Lead radio
│   │   ├── email-chips.tsx      emails as chips
│   │   ├── invites.tsx          the requests-to-join inbox
│   │   ├── secret-box.tsx       a node's request for a secret: password box encrypted for the computer, its route and key
│   │   ├── login-box.tsx        a sign-in card or a human check: Sign in here (the remote view), Open on your
│   │   │                        phone (a QR code), the window on the computer, a login typed and encrypted for the
│   │   │                        computer, the saved login, the code a site asks for, Not now
│   │   ├── takeover-view.tsx    the remote view: the page from the computer on a phone or a laptop, taps, drags,
│   │   │                        press and hold, the box that types into it, its keys, the time left and +15 min,
│   │   │                        I'm done, reconnecting; a live browser (Take control, Hand back) or terminal
│   │   ├── terminal-view.tsx    a live terminal's screen drawn with React, its keys, the phone's box and key bar, Fit
│   │   ├── countdown.tsx        the time left on a card or in the remote view, ticking
│   │   ├── qr-code.tsx          a QR code as a picture phones read (loaded only when shown)
│   │   ├── decision-answer.tsx  answering a run's own questions and run approvals on its run card
│   │   ├── credits.tsx, connect-computer.tsx (computer lists, what each can capture, whether its desktop
│   │   │                        apps can be used, links to pair one), turnstile.tsx
│   │   ├── node-memory.tsx      a node's memories: markers, add, edit, pin, archive or restore, delete
│   │   ├── node-avatar.tsx      Node signature faces (shape, a colour shaded in its own hue, eyes that fit the shape),
│   │   │                        compatible morph outlines, shape-specific working motion, and the appearance picker
│   │   ├── handle-input.tsx     a node's handle after its @
│   │   ├── model-logo.tsx       canonical local model/vendor and agent marks
│   │   ├── connector-logo.tsx, tool-icon.tsx
│   │   │                        shared local vendor logos and generic tool fallbacks
│   │   ├── brand.tsx, ui.tsx    mark; buttons, fields, switch, setting row, drawer, menus, pausable notification timers,
│   │   │                        External (new-tab links)
│   ├── lib/
│   │   ├── original-files.ts, file-buffers.ts
│   │   │                        original references, line quotes, pane bounds and memory-only save queues (tested)
│   │   ├── api.ts, config.ts    Ensemble API client (credentials: include), downloads, uploads to Files with
│   │   │                        progress and cancel; URLs and links into Ensemble, in the shapes the Hub reads
│   │   ├── embed.ts, embed-client.ts
│   │   │                        Node inside Ensemble: messages and their checks, Hub paths from links, frame-ancestors,
│   │   │                        the Nodes tab's badge (tested); the browser's embedded state and the one link choke point
│   │   ├── work-tree.ts         a conversation's work from the loaded messages: questions, plans, sessions, helpers (tested)
│   │   ├── room-presence.ts, use-room-presence.ts
│   │   │                        room presence: tells Ensemble while a chat is open in front of you, so its questions
│   │   │                        hold their alert a minute (rules tested); the hook the open chat runs
│   │   ├── link-label.ts        a bare link's chip label, GitHub pull requests and issues as owner/repo #N (tested)
│   │   ├── environment.ts       testing or production; refuses a build that mixes them (tested)
│   │   ├── appearance.ts, node-life.ts, sidebar.ts
│   │   │                        validated local preferences, pre-hydration theme, palette contrast,
│   │   │                        bounded visits and four-day rest, sidebar width limits (tested)
│   │   ├── working-motion.ts    one local working cue across visible sidebar/chat portraits (tested)
│   │   ├── motion-delay.ts, use-delayed-flag.ts
│   │   │                        Ensemble's loader delays: 250 ms, 350 ms for agent marks (tested)
│   │   ├── conversations.ts     cross-kind recency, live previews and read/snapshot reconciliation (tested)
│   │   ├── model-brand.ts       actual model/provider signature identity (tested)
│   │   ├── connector-logos.ts   catalog aliases, asset metadata and connector tool identity (tested)
│   │   ├── hooks.ts             queries, mutations, the event stream
│   │   ├── live.ts              who is thinking / writing right now (text batched per frame, per room), and the reply a sent message waits for
│   │   ├── stream.ts            the event stream's health: reopening it, spotting a silent one, "Reconnecting…"
│   │   ├── jump.ts, toast.ts    open a conversation at a message; short notes on screen
│   │   ├── entity-text.ts       node replies name records by title, not id (tested)
│   │   ├── seal.ts, secret.ts   the sealed box (WebCrypto; identical to Ensemble's shared-types seal.ts, checked
│   │   │                        against the same seal-vectors.json) and the secret card's route, words and answer
│   │   ├── login.ts             the sign-in card: sign-in or human check, a command's sign-in, how a typed login and
│   │   │                        a code travel, sealed for the computer, the card's short link, and its words (tested)
│   │   ├── next-path.ts         where to go back to after signing in to Node (tested)
│   │   ├── countdown.ts         time left in words and digits, when "+15 min" shows (tested)
│   │   ├── device-code.ts, live-session.ts
│   │   │                        a device code's card and a live session's card in words (tested)
│   │   ├── terminal.ts          a live terminal's frames, colours, lines and cursor, its keys, fitting (tested)
│   │   ├── qr.ts                a QR code encoder (byte mode, the standard's levels and masks), drawn with whole
│   │   │                        pixels per module and its quiet zone (tested)
│   │   ├── sudo.ts              a command run as administrator: the password sealed for the computer, bound to the
│   │   │                        card and the command's hash, and its words (tested)
│   │   ├── checkpoints.ts       which owner cards are still open (and read again after a gap in the stream), each
│   │   │                        settled card's one line, a computer's answer, the agent's own calls' and a stuck plan
│   │   │                        step's answers (tested)
│   │   ├── trace.ts, memory.ts  a turn's trace in words (its line, parts, calls and own calls, what it was given,
│   │   │                        decisions, the answer check, the report); a node's memories and their markers (tested)
│   │   ├── file-types.ts        what a file is by its name, else its type: its family (icon) and label (tested)
│   │   ├── file-preview.ts      which files preview as text in the chat (Markdown, code, JSON, text), their first
│   │   │                        lines, 200 KB at most, folded when there are many (tested)
│   │   ├── owner-settings.ts    the run profile a node's sessions use, and asking before a new website (tested)
│   │   ├── takeover.ts, takeover-channel.ts
│   │   │                        a takeover session (secret sealed for the computer, frames as a stream or one at a
│   │   │                        time and the page they show, a terminal's screens, numbered input sent at once with
│   │   │                        several on their way and sent again while the link is down, more time, control, end),
│   │   │                        the remote view's input (typing as it changes, taps, drags, press and hold, the
│   │   │                        pointer at rest or dragging, fitting the picture)
│   │   │                        and its channel (WebCrypto; identical to Ensemble's shared-types takeover.ts,
│   │   │                        checked against the same takeover-vectors.json) (tested)
│   │   ├── plan.ts, session.ts, evidence.ts, threads.ts, work.ts, routines.ts, rooms.ts, room-work.ts, trust.ts, cards.ts, captures.ts
│   │   │                        pure helpers (tested): a plan card's statuses, outcomes, held steps, attempts and
│   │   │                        ledger; a session's settings, actions, queue edits and its agent's name and id;
│   │   │                        which evidence shows inline, plays as sound or only downloads, held and kept files, a
│   │   │                        video's poster, length and shape, why a file could not be read, how many files and
│   │   │                        how large; a task a node's message is about; helper threads, where they
│   │   │                        show and what a helper may do; what is working in a room; a routine's schedule
│   │   │                        presets and cron, the form's checks and what it sends, runs in words, time zones;
│   │   │                        a room's Room and My crew (which tab a message is in, each tab's unread and marker,
│   │   │                        a live reply's tab, Share to room), status cards, away, a peer request's states and
│   │   │                        checks; a room's work (its space, the Board's groups and task words, work modes, page
│   │   │                        roles, the lead's notes, digests, results, decisions);
│   │   │                        a lead's trust settings (defaults, merging, what changed); owner cards in words;
│   │   │                        why a capture is held, a paused live view, a live picture's details, what a
│   │   │                        computer can capture and whether its desktop apps can be used
│   │   ├── text.ts, markdown.ts, chat.ts, models.ts, crew.ts, ensemble.ts, decisions.ts, work-log.ts, attachments.ts
│   │   │                        pure helpers (tested): chat filters, reactions, days, search highlights, emails,
│   │   │                        what a message sends and a retry sends again, the attachment shelf and pasted
│   │   │                        files, what Files refuses before an upload, who may open a file on a message,
│   │   │                        model groups, new nodes and crew drafts (unique names and handles, as Ensemble
│   │   │                        makes them, and why one is refused), connection status, how a run's
│   │   │                        question is answered and which run it belongs to, a run's steps as a work log
│   │   └── types.ts             what /api/node/* and the Ensemble routes Node reads send
│   └── public/
│       ├── brand/              Ensemble mark
│       ├── doodles/            sparse local SVG chat backgrounds, painted with theme colours
│       ├── providers/          canonical model/agent marks, provenance and licence notices
│       └── connectors/         vendor assets, provenance manifest and licence/trademark notice
├── docs/                        these guides; research/; design/pre-v0/
├── .agents/skills/              coding agents' UI/UX skills (Copilot cloud, Codex); sources pinned in
│                                skills-lock.json, restore with `npx skills install`, refresh with `npx skills update`
└── .github/                     workflows/test-web.yml (testing: checks, publish node-test),
                                 workflows/ci.yml (checks for main), workflows/deploy.yml and
                                 actions/vercel-deploy (publish main on Vercel)
```

`e2e/live-session.mjs` covers a node's live terminal and browser. `e2e/embed.mjs` frames the site in a stub Hub and covers Node inside Ensemble. `e2e/chat-ui.mjs` is the isolated local browser fixture for chat navigation, live arrivals and responsive interaction; `e2e/chat-send.mjs` for what a send shows (the node working at once, Stop, Retry, the stream reconnecting); `e2e/runtime-cards.mjs` is the same for plan, session and work cards, evidence, helper threads and stopping work; `e2e/routines.mjs` for Routines; `e2e/rooms-v2.mjs` for rooms with other people; `e2e/rooms-v3.mjs` for the work of a room with other people; `e2e/files.mjs` for files in the chat (every kind a node sends, the owner's own files and the composer's refusals); `e2e/node-settings.mjs` for a node's and a crew's settings list; `e2e/chat-cards.mjs` for the cards in the chat (a computer's question, a command as administrator, checkpoints, a node for a crew, the "needs you" marks, file previews and tall screenshots); `e2e/sessions.mjs` for Sessions; `e2e/captures.mjs` for held captures, a run's live view, posters and what a computer can capture. Usage is in [05](05_UI_AND_UX.md#browser-regression).

## Where a change belongs

| Change | Where |
| --- | --- |
| A screen, a card, styling | `apps/node-web` |
| A pure rule the screens share (filters, names, groups, statuses) | `apps/node-web/lib/*.ts`, with a test next to it |
| What a node can do, routing, approvals, runs, a route, a table | Ensemble: `apps/hub-api/src/node/` (+ Ensemble `docs/35_ENSEMBLE_NODE.md`) |
| A new Hub tool nodes should have | Ensemble's assistant registry: every Hub tool is a node tool too |
| The CLI's Node tab | Ensemble: `apps/cli/src/tui/node.ts`, `app.tsx` |
| Sign-in behaviour | Ensemble: `routes/auth*.ts` (Node only calls them) |
| Open Node windows and the one live place (Use here, Go to Today) | `components/active-place-gate.tsx`, `lib/active-place.ts`, `lib/api.ts`; admission, expiry and independent pools in Ensemble's `lib/active-places.ts` |
| Node inside Ensemble's Nodes tab (the bridge, embedded chrome, links into the Hub, framing) | `lib/embed.ts` (rules, tested), `lib/embed-client.ts`, `components/embed-bridge.tsx`, the `embed:` Tailwind variant, `next.config.ts`; the Hub's side is Ensemble's `apps/hub-web` |
| Hosting, environments, deploys, CI | `.github/workflows/`, `.github/actions/vercel-deploy/`, `apps/node-web/lib/environment.ts`, the Vercel projects ([04](04_DEPLOYMENT_AND_DNS.md)) |
