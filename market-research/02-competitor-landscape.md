# Competitor landscape (December 2026)

**Overlap** = how much of Ensemble's job the product does. **Threat** = my judgement of the risk to Ensemble's wedge (see `04`). Facts are as reported in the sources in `05-sources.md`.

---

## A. Workspaces becoming agent homes

### Notion: the biggest strategic threat
- **What it is now:** Notion 3.0 (Sept 2025) rebuilt Notion AI as Agents that can do anything a user can do in the workspace. Custom Agents then added schedules and triggers. 2026 brought the iOS Agents app, Workers, calendar tools, External Agents (3.6), a Developer Platform (3.5), Agent skills for teams (3.7), AI Meeting Notes that can trigger agents, and Notion Notetaker (1 Dec 2026).
- **Notion 3.8, "Context for your agents" (13 Oct 2026):** this is Ensemble's core pitch. Notion positions itself as the shared place any agent (it names Claudes, Muses, GrokBots and Dots) can read from, so users can switch agents without starting over. It adds MCP connections to 150+ tools, a Skills API that syncs skills into GitHub for ChatGPT, Claude and others, column-level permissions for people *and agents*, a history of every change by person or agent, MCP admin controls, and **using your ChatGPT plan inside Notion with no markup**. It also publishes an official "set up Notion for your agent" prompt, and **Lore**, an MIT-licensed shared memory for Claude Code, Codex and Cursor backed by a Notion page.
- **Pricing:** Custom Agents moved to credits at $10 per 1,000 on 4 May 2026. From 19 Oct 2026 Business and Enterprise seats include Standard and Select credit pools (reported as 1,500 and 500 per seat per month).
- **Doesn't do:** run *your* coding agents on *your* computer, track Git worktrees, review diffs, or keep run evidence for code. Its AI is limited to Business and Enterprise.
- **Overlap:** high (pages, tasks, meetings, context, agents, MCP). **Threat:** very high.

### Linear: owns "assign the issue to an agent"
- Agents show up as users you can mention and assign; partners include Cursor, Copilot, Codex, Devin, Warp and Sentry. **Linear's own cloud coding agent** turns issues into draft PRs using Claude Code or Codex, can pick up Triage items automatically, and handles review comments and rebases. Coding sessions use adaptive routing, configurable cloud environments, and mobile review.
- Marketplace agents include Cyrus, Comma ("your own Codex or Claude Code or a cloud worker") and an integration that sends issues to Claude Code or Codex on the team's own machines, which directly overlaps Ensemble's paired-computer runs.
- **Doesn't do:** personal knowledge, people and meeting graphs, a docs-first workspace, or local-first use.
- **Overlap:** medium-high (board plus agent delegation). **Threat:** high for engineering teams.

### ClickUp: Brain 2 and Super Agents
- Super Agents (Dec 2025), Brain 2 (mid 2026), a Super Agent builder with a library of 500+ skills, Codegen acquired (Nov 2025). AI costs **$9 per user per month (Brain AI) or $28 (Everything AI)** plus Super Credits; per reviewers, some teams saw bills jump.
- **Overlap:** medium (an all-in-one work OS with agents). **Threat:** low-medium. It's aimed at business teams, not people running coding agents.

### Others worth watching
- **Asana AI Studio, Monday, Jira with Rovo:** agents inside enterprise project management. Low threat to the wedge.
- **Craft, Capacities, Tana, Anytype, Obsidian:** personal knowledge tools adding AI and MCP. Low-medium. They compete for the "my notes and graph" user.

---

## B. Coding-agent control planes (ADEs and orchestrators)

These overlap Ensemble's **Code tab, Runs and CLI**. None of them holds work context such as people, meetings or docs, which is Ensemble's opening.

| Product | Key facts | Overlap | Threat |
|---|---|---|---|
| **Codex app (OpenAI)** | Desktop "command center for agents": threads by project, worktrees, automations, diff comments. On Windows since March 2026. Folded into the ChatGPT desktop app alongside **ChatGPT Work** (July 2026). Over 5M weekly Codex users. | High | High: it's free with ChatGPT |
| **Cursor 3 "Glass"** | Agents Window: parallel agents in local worktrees, cloud sandboxes or SSH, with handoff from local to cloud | High | High for Cursor users |
| **Claude desktop / Claude Code** | First-party app with Claude Code and Cowork-style task work | High | High |
| **T3 Code** (Theo, MIT) | Open-source "bring your own subscription" control plane for Codex, Claude Code, Cursor, Grok, OpenCode and Antigravity; web, desktop and **mobile**; over 200k users; passed 20k GitHub stars on 27 Aug 2026 | High (Code tab) | Medium-high: free, loved, fast-moving |
| **Orca** (stablyai, MIT) | An ADE for fleets of parallel agents: worktrees, Ghostty-class terminals, Design Mode, native GitHub and Linear, SSH worktrees, account switching and usage tracking, **mobile companion**, about 6.3k commits. *Ensemble's Code tab is explicitly laid out like Orca.* | High (Code tab) | Medium-high |
| **Conductor** | Polished Mac app for Claude Code and Codex. Added cloud workspaces, shared team conversations, an API and MCP server, Routines, and an iOS app (2 Oct 2026). Pro is about $50 a month. | Medium-high | Medium |
| **Superset** | Source-available (ELv2) workspace for any CLI agent: remote and cloud hosts, CLI plus MCP server, automations, iPhone app. Pro about $15–20 per seat. | Medium-high | Medium |
| **Nimbalyst** | Open source; session kanban, linked task board, visual editors for agent artifacts (mockups, diagrams, specs), iOS app | Medium-high | Medium |
| **Vibe Kanban** | Kanban over coding agents; the company (Bloop) **shut down on 10 Apr 2026**, and the project is now community-maintained | Medium | Low. It shows the business risk of a "kanban for agents" alone. |
| **Agent Orchestrator, Gas Town, Emdash, crystl** | Free or open-source fleet orchestrators | Medium | Low |

### Multica: the nearest twin (watch closely)
- An open-source workspace where coding agents are **teammates on a board**. They pick up issues, comment as they work, raise blockers and hand results back for review.
- **Squads** (agents and humans under a leader agent), **Autopilots** (scheduled work), skills that compound, a multi-workspace setup, a **local runtime daemon and CLI**, a cloud or self-hosted server (Docker), and web, desktop and mobile. It works with Claude Code, Codex, Copilot CLI, OpenClaw, OpenCode, Hermes, Gemini, Pi, Cursor Agent, Kimi and Kiro.
- **Overlap:** very high with Board, Runs and Node crews. **Threat:** high. It's simpler to explain than Ensemble.

---

## C. Always-on personal agents (overlap with Ensemble Node)

| Product | Key facts | Threat to Node |
|---|---|---|
| **OpenAI Dots** | Launched at DevDay on 29 Sep 2026 on GPT-6 Astra. Always-on, each with its own cloud computer and browser, 4,000+ apps through plugins, reachable in ChatGPT, Slack and Teams, with Custom Rules for approvals. Pro and Business Premium first, **reached Plus on 2 Dec 2026**; specialist dots for enterprises through Microsoft Agent 365. | High on reach |
| **Meta Muse** | Launched 8 Sep 2026. A personal agent on a "Muse Secure VM" with a Sentinel process that approves outbound actions; pays with Stripe Link; web, iOS, Android and WhatsApp; free tier plus $20 and $100 plans. Reported 902k downloads in its first six days. | Consumer, not work. Medium. |
| **xAI Grok Bot** | Launched 11 Aug 2026. "A team of always-on agents" with their own computers that sign into tools and run 24/7. Bundled with SuperGrok Heavy and Cursor Ultra or Teams. Bots can message each other. | Medium |
| **OpenClaw** (formerly Clawdbot, then Moltbot) | A self-hosted personal agent reached through WhatsApp, Telegram, Slack and others, with full computer access. 100k+ stars within weeks, about 395k by 22 Nov 2026. Its creator joined OpenAI and the project moved to a foundation. Known for **security problems** (exposed instances leaking keys). | Medium. It validates demand; its security record is Ensemble's opening. |
| **Hermes Agent** (Nous Research, MIT) | A self-improving open-source agent: persistent memory, skills it writes itself, cron, subagents. About 265k stars (Nov 2026); Nous raised $75M. | Medium |
| **Anthropic Claude Duet** | Research preview from 21 Oct 2026, waitlist for US Pro and Max. A proactive agent that reads connected apps and messages you first; approvals for consequential actions; checks accounts every few hours | Medium-high. It's the closest to Node's "teammate that briefs you" idea. |
| **Google Gemini Spark** | Announced May 2026 (mentioned in coverage of Dots) | Unknown |

**Read:** "a persistent AI teammate with memory and a computer" is now a big-lab commodity. Ensemble Node can't win on reach. It *can* win on **work context plus your own machine plus your own subscriptions plus governance plus rooms shared with other humans' agents**.

---

## D. Context and memory layers for agents (overlap with Context Bridge)

| Product | Key facts | Threat |
|---|---|---|
| **Notion MCP, Lore and Skills API** | See A. Notion is explicitly pitching itself as the cross-agent context home. | Very high |
| **Granola** | AI meeting notes. $125M Series C at a $1.5B valuation (Mar 2026). MCP server (Feb 2026), personal and enterprise APIs, an "agent brief", and pushing action items into Jira, Linear and Asana. Betting on being the source of meeting context for agents. | Medium-high for the meetings slice |
| **Supermemory** | A memory and context layer. #1 on LongMemEval, LoCoMo and ConvoMem (self-reported). MCP plugins for Claude Code, OpenCode, OpenClaw and Hermes, set up with one command and OAuth. | Medium (infrastructure, could even be a supplier) |
| **Mem0** | Memory layer, about 65.6k stars, first-party MCP, graph memory on its Pro tier | Low-medium (infrastructure) |
| **Zep, Letta, Honcho, Cognee, HydraDB** | Memory infrastructure | Low |
| **Glean, Dust** | Enterprise search and agents across company tools | Low for the wedge (enterprise) |

---

## E. Category map (where Ensemble sits)

```
                    HOLDS WORK CONTEXT (people, docs, meetings, projects)
                                     ▲
            Notion ●                 │                ● Ensemble (the only one in this corner
            ClickUp ●                │                  with local execution as well)
            Granola ●                │      ● Linear (issues only)
                                     │
  CLOUD / VENDOR-HOSTED ◄────────────┼────────────► RUNS YOUR AGENTS ON YOUR MACHINE
   AGENTS                            │                 WITH YOUR SUBSCRIPTIONS
      Dots ● Muse ● Grok Bot ●       │      ● Multica  ● T3 Code  ● Orca
      Codex cloud ● Cursor cloud ●   │      ● Conductor ● Superset ● OpenClaw ● Hermes
                                     │
                                     ▼
                         NO WORK CONTEXT (just sessions, chat, repos)
```

Ensemble's corner (top right) is real but narrow, and others are closing in from three sides: Notion from the top left (it now accepts external agents and your ChatGPT plan), Linear from the top middle (agents on your own machines through partners), and Multica from the bottom right (moving up as it adds a board and skills).
