# TL;DR

## The market in one paragraph

Late 2026 has three crowded races, and Ensemble is running in all three at once:

1. **Workspaces turning into agent homes.** Notion (Agents, Custom Agents, and 3.8 "Context for your agents"), ClickUp (Brain 2 and Super Agents) and Linear (agents as assignees, plus Linear's own cloud coding agent on Claude Code or Codex).
2. **Coding-agent control planes.** Codex app, Cursor 3 "Glass", Claude's desktop app, T3 Code (over 200k users, MIT), Orca (MIT, mobile companion), Conductor, Superset, Nimbalyst, and Multica (an open-source board where agents are teammates).
3. **Always-on personal agents with their own computers.** OpenAI Dots, Meta Muse, xAI Grok Bot, Anthropic Claude Duet (research preview since 21 Oct 2026), OpenClaw and Hermes Agent.

A fourth layer sits underneath: **context and memory for agents**, with Mem0, Supermemory, Granola's MCP and APIs, Notion MCP and Notion's Lore.

## The uncomfortable findings

- **"A context bridge to AI agents" is no longer unique.** In October 2026 Notion made it the headline of its 3.8 release: a shared context home for any agent, with MCP, skills that sync across agents, and the option to use your ChatGPT plan inside Notion. Granola, Supermemory and Mem0 all sell "context for agents" over MCP too. The *idea* can't be the moat; the *quality and the loop* have to be.
- **Multica is the nearest twin.** It is an open-source board where coding agents are teammates. It has squads with a leader agent, a local runtime daemon, skills that build up over time, autopilots on a schedule, and self-hosting. That is most of Ensemble's Board, Runs and Node crews.
- **Linear now runs coding agents itself.** For a team that already lives in Linear, "assign the issue to an agent" is a solved problem.
- **The always-on agents (Dots, Muse, Grok Bot) have huge distribution** and their own cloud computers. Ensemble Node competes with them for "my AI teammate", and it can't win on reach.
- **Ensemble's breadth is its biggest risk.** About 630k lines of code and over 16k lines of docs cover tasks, pages, boards, meetings, files, diagrams, plots, whiteboard, routines, a Code IDE, Node crews, a CLI, a desktop app, quick capture and more. Every surface competes with a focused, funded product.

## Where Ensemble is genuinely ahead

These come from the code, not the marketing.

1. **Work context and agent execution in one loop.** A task carries its people, project, repo, meetings, files and skills. Ensemble turns that into a **brief**, sends it to *your* coding agent (12 engines) on *your* computer with *your* subscription, and records evidence: traces, checks run again, Apply and Undo, Needs me. Notion holds context but doesn't run your agents on your machine. Orca and T3 Code run agents but hold no work context. Linear does both only for issues and code.
2. **The same context, everywhere.** Hub assistant, Node, CLI, desktop, and any MCP client (Claude, ChatGPT, Cursor, Grok Build) all read one graph with one set of permissions.
3. **Bring your own subscriptions, with no markup**, across 12 coding agents. Plan usage and rate limits are tracked in one place.
4. **Trust and governance built in**: Apply and Undo, a hash-linked ledger, run evidence, a sandbox (beta), and credentials sealed so the model never sees them. This matters next to OpenClaw's security incidents and the black-box always-on agents.
5. **Artifacts agents can edit**: a diagram DSL written *for agents*, plots as data and specs, and pages with block-level edits.
6. **Open source (FSL, becoming MIT after two years), self-hostable, and a local-only desktop mode.**

## Recommendation (my view)

**Pick the wedge: *"the work hub for people who run their own coding agents."*** The audience is solo builders and small AI-native teams of 2–15 who already pay for Claude Code, Codex or Cursor and want one place where tasks, docs and meetings become briefs that any of their agents can pick up, with proof of what each agent did.

- Lead with the **brief → run → evidence → back to the page** loop, and show it in one 60-second demo.
- Make **"switch agents without losing context"** provable with real cross-engine handoff, then publish an eval showing agents with an Ensemble brief beat agents without one (`eval/node/` is already there to build on).
- **Interoperate before you replace.** Add two-way sync with Linear, Notion and GitHub Issues so nobody has to migrate before trying it.
- **Fix the credibility gaps** before marketing: semantic search (the vector columns exist but nothing uses them), hosting that doesn't run on a home server, getting the iPhone app (today only in Expo Go) into the App Store, and the stale landing page.
- **Freeze** the low-leverage surfaces (whiteboard and stylus, desk tiles, weekly-recap tiles) until the wedge has traction.

Full reasoning is in `04-how-to-stand-out.md`. The open-source projects Ensemble can learn from, or copy code from where the licence allows, are in `06-open-source-alternatives.md`, with a shortlist of 12 at the end.
