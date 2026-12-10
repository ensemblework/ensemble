# How Ensemble can stand out

*This is my analysis and recommendation, based on `01`–`03`. Treat it as a proposal to argue with, not a verdict.*

---

## 1. The problem with "context bridge to AI agents" as the pitch

Your instinct is right: **work context feeding AI agents is the valuable layer.** But in 2026 everyone reached the same conclusion:

- Notion 3.8 is literally titled "Context for your agents." It names Claudes, Muses, GrokBots and Dots, ships MCP, a Skills API, per-agent permissions and change history, lets you use your ChatGPT plan, and has open-sourced Lore as shared agent memory.
- Granola raised $125M to become the source of meeting context for agents (MCP plus APIs plus an "agent brief").
- Supermemory and Mem0 sell memory and context through MCP to every coding agent.

So **"we connect your context to agents" is now a feature claim, not a differentiator.** Notion can make the same claim tomorrow, to a far larger audience.

What Notion and the memory layers **can't easily say** is what happens *after* the agent reads the context: **the work runs on your machine, with your agents and subscriptions, and comes back with proof, attached to the task it came from.** That closed loop is Ensemble's real asset.

---

## 2. Positioning

### Who it's for (the wedge)
**Builders who already run coding agents.** Solo founders, indie developers, researchers, and AI-native teams of 2–15 who pay for one or more of Claude Code, Codex, Cursor or Copilot and juggle tasks, docs, meetings and several agents across tools.

Why this group:
- They feel the pain today: agents are strong but forget everything, and the work context is scattered.
- They already have the subscriptions, so Ensemble doesn't have to pay for frontier models. This fixes the "small included models" weakness.
- They are the audience for Orca, T3 Code, Multica, Conductor and Linear agents, and none of those holds the knowledge layer.
- They buy bottom-up and talk publicly (X, HN, Discord), which suits a solo-founder distribution budget.

### One-line options (pick one and test it)
1. **"Your work, briefed for every agent you run."**
2. **"The work hub for your own agents: context in, proof out."**
3. **"Tasks, docs and meetings that your Claude Code, Codex and Cursor actually understand, running on your machine, with receipts."**

### The category to claim
Not "all-in-one workspace" (that's Notion's) and not "ADE" (that's Orca's and T3's). Claim **"agent work hub"** or **"system of record for agent work"**: the place where work is defined with context, handed to any agent, and recorded with evidence.

---

## 3. Five differentiators worth building into moats

Ranked by how defensible each is multiplied by how much users will feel it.

### ① The closed loop: brief → run → evidence → back to the work
- **Today:** briefs, assignment to 12 engines, versioned turn packets, checks run again, Apply and Undo, Needs me, and replies kept on pages. All of it exists but is spread across Board, Runs, Code and Node.
- **Make it the product:** one flow from any task. *Assign → pick an agent → watch → review the evidence → accept → task, page and project update themselves.* A 60-second demo of this loop should be the landing page.
- **Why it's defensible:** Notion has context without local execution. Orca and T3 have execution without context. Linear has both but only for issues and code, with no people, meetings or docs graph. Matching it takes two products' worth of work.

### ② "Switch agents, keep the thread", and prove it
- Notion *claims* you can switch agents without starting over. Ensemble can *show* it: `SessionHandoff`, session continuation, and the same brief in the Hub assistant, Node, CLI, Codex, Claude Code and Cursor.
- **Build:** a visible **handoff card** ("Claude Code did X, here is the state, Codex continues"), with context fingerprints shown to the user.
- **Prove:** publish a benchmark from `eval/node/`, for example "the same 50 real tasks, with and without an Ensemble brief: completion rate, retries, tokens." No competitor publishes this. It turns a marketing claim into evidence and suits a technical audience.

### ③ Your machine, your subscriptions, no markup
- Notion and ClickUp meter agents with credits ($10 per 1,000; $9–28 per user AI add-ons). Dots, Muse and Grok Bot run on *their* cloud computers and plans.
- Ensemble runs on **your** paired computer with **your** Claude, Codex, Cursor or Copilot plans, tracks every plan's limits in one place, and can run in the vendor's own cloud on your plan.
- **Make it a pricing promise:** "We never mark up model usage." Charge for the hub (seats, sync, history, team features), not tokens.

### ④ A trust layer for agent work
- OpenClaw's exposed instances leaking API keys, Grok Build uploading whole Git repositories, and OpenAI's agents posting 53 users' images online were all reported in 2026. Trust is the buying criterion for agents with real access.
- Ensemble already has Apply and Undo, a hash-linked ledger, per-run evidence and traces, sealed secrets, folder trust, a sandbox (beta), and pausing when the owner touches the computer.
- **Package it** as a named feature ("Receipts" or "Agent ledger"): every action by every agent (yours, Node, MCP clients), with what it read, what it changed, and one-click undo. Add a public **security page**, then finish the OS sandbox and turn it on by default.

### ⑤ Artifacts agents can actually edit
- A diagram DSL designed for agents (`22_BLOCK_DIAGRAMS_FOR_AGENTS.md`), plots as data plus specs, pages with block-level edits, and file edits that check the hash first. Agents produce *real, editable work objects*, not just chat text.
- Nimbalyst is the only competitor pushing this, and only for local coding sessions.
- **Lean in:** "Ask any agent for an architecture diagram, a plot or a spec, and it lands as an editable Ensemble object linked to the task."

---

## 4. Interoperate, don't replace (lower the switching cost)

The quickest way to lose is asking a Linear or Notion team to migrate. Instead:

| Move | Why |
|---|---|
| **Two-way sync with Linear, GitHub Issues and Notion** (start with Linear) | Teams keep their tracker, and Ensemble adds the context-plus-execution layer. Imports exist today, but ongoing sync doesn't. |
| **Ensemble as a Linear agent** (register through Linear's agent platform) | Assign an issue to "Ensemble" in Linear, and it builds the brief and runs it on your machine with your subscription. You get distribution through Linear's integrations directory, which already lists agents that run Claude Code or Codex on the team's own machines. |
| **Import from AI apps** (already a proposed task) | Pull Claude, ChatGPT and Codex session outcomes into the graph. This becomes the "system of record for agent work". |
| **Keep MCP great** (OAuth, named tools, honest gaps list) | Ensemble becomes the context source for agents users run elsewhere. |
| **Skills interop** (agentskills.io, SKILL.md, skills.sh) | Already partly there. Match Notion's Skills API by syncing skills both ways with GitHub. |

---

## 5. Gaps to fix before pushing marketing

| Priority | Gap | Suggested fix |
|---|---|---|
| P0 | **Hosting on a home server** | Move the API to a managed host (Fly, Railway or a cloud VM) with backups and a status page. The proposed task of moving more onto the home server goes the wrong way for credibility. |
| P0 | **Stale landing page** | Rebuild around the loop demo, the wedge, the no-markup promise and the security page. |
| P0 | **No semantic retrieval** | Fill the existing pgvector columns with embeddings and do hybrid ranking (words, vectors and graph proximity). Briefs get noticeably smarter. Could use Supermemory or Mem0 as a supplier rather than building it. |
| P1 | **Phone app not in the stores** (the `ensemble-app` iPhone app runs only in Expo Go) | Ship it through TestFlight and the App Store with Needs me, approvals, run status, push notifications and Node chat first. Every competitor in category B has a store app. T3 Code's MIT remote client is a reference (see `06`). |
| P1 | **Onboarding breadth** | A "builder" onboarding path that shows only Tasks, Pages, Runs, Code and Connect. Hide the rest behind modules (the module system exists). |
| P1 | **Keys can't act in shared spaces** | Needed for team adoption through MCP. |
| P2 | **Meeting capture** | Don't build a recorder. Integrate Granola's MCP and API and Notion Notetaker as *sources*, and own the meeting → task → agent step instead. |
| P2 | **Background sync is off** | Turn on scoped, opt-in incremental sync for the sources people actually use (GitHub, Linear, calendar), so briefs aren't stale. |

---

## 6. What to stop or freeze (my view)

Each of these is good work, but none moves the wedge, and each adds surface that has to be maintained, documented and explained:

- The **whiteboard and stylus drawing** preview (two docs totalling about 240k characters)
- More **Today desk and weekly-recap tile** customisation
- Expanding the **Plots** feature set beyond what agents need
- New **Node** consumer features that chase Dots, Muse or Grok Bot (shopping, travel). Keep Node focused on *work*: crews and rooms for software and research tasks.
- **Quick capture** as a separate app (fold it into the desktop app)

A useful rule: *if a feature doesn't make the brief → run → evidence loop better, faster or more trusted, it waits.*

---

## 7. Business model sketch

| Tier | For | Price idea | Includes |
|---|---|---|---|
| Free | Solo trial | $0 | 1 space, 1 paired computer, BYO subscriptions, MCP, 30-day run history, small included models |
| Pro | Solo builder | ~$12–20 per month | Unlimited computers and history, Node crews, routines, mobile app, priority sync |
| Team | 2–15 people | ~$15–25 per seat per month | Shared spaces, rooms, MCP in shared spaces, Linear and GitHub sync, audit export, SSO later |
| Self-host | Privacy-first or companies | Licence or support | FSL already allows internal self-hosting; sell support and updates |

The principle: **charge for coordination, memory and trust, never for tokens.** That clearly separates Ensemble from Notion and ClickUp credits and from Dots-style plan bundles.

---

## 8. Risks to watch

1. **Notion adds local execution** (for example, Notion Workers running on your machine). The window for the wedge narrows, so move fast on ① and ②.
2. **Linear's agent partners add knowledge features.** Being a Linear agent yourself (§4) turns this into a channel instead of a threat.
3. **Multica wins the open-source mindshare for "agents on a board."** Out-differentiate on the knowledge graph, briefs, evidence and Node rooms, and consider contributing interop rather than fighting.
4. **Vibe Kanban's shutdown** shows that "kanban for agents" alone doesn't make a business. The context and trust layers are what's worth paying for.
5. **Solo-founder bandwidth.** About 630k lines across 17 surfaces is a lot to keep correct. Focus is a survival requirement, not just a strategy.

---

## 9. 90-day plan (suggested)

| Weeks | Focus | Output |
|---|---|---|
| 1–3 | Credibility | Managed hosting and status page; new landing page with the loop demo; security page |
| 3–6 | The loop | One-click "Assign → Evidence → Accept" flow from any task; handoff cards; hybrid semantic retrieval for briefs |
| 6–9 | Distribution | Ensemble as a Linear agent; two-way Linear sync (beta); listing in MCP directories; public eval results ("briefs help agents by X%") |
| 9–12 | Retention | Mobile companion (Needs me, approvals, Node chat); builder onboarding path; launch on HN and Product Hunt with the eval |
