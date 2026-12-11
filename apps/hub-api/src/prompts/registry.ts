/**
 * Every prompt Ensemble sends a model or an agent, built by the same code that sends it, here with
 * sample values, for Settings → Prompts. A prompt is listed only while something sends it.
 *
 * Each prompt has the same layers: instructions that stay the same across a conversation or run
 * (so the provider's prompt cache and the agent's own session reuse them), a small per-message or
 * per-run context with only what that request needs, and everything else on demand through tools
 * (records, playbooks, connected apps).
 */
import type { WorkspaceJob } from "@prisma/client";
import { DEFAULT_SETTINGS, personaBlock } from "@ensemble/shared-types";
import { writeModeNote } from "../assistant/agent.js";
import { appsPrompt } from "../assistant/apps.js";
import type { AppConnection } from "../assistant/connections.js";
import { playbooksFor } from "../assistant/skills/index.js";
import { assistantInstructions, skillsBlock, turnContext } from "../assistant/state.js";
import { TRIAGE_PROMPT } from "../connectors/triage.js";
import { MEETING_AI_PROMPT } from "../connectors/meetings/ai.js";
import { MEETING_PREP_PROMPT } from "../cowork/prep.js";
import { SKILL_MINING_PROMPT } from "../jobs/skill-mining.js";
import { agentConversation, type RunHow } from "../subscriptions/turn.js";
import { chatPrompt, engineRules, ownAgentPrompt, workingNotes } from "../workspace/agent.js";
import { buildPacket } from "../workspace/turn-packet.js";
import { runMcpInstructions } from "../workspace/engines/registry.js";
import type { JobContext } from "../workspace/tools.js";

export type PromptEntry = { id: string; title: string; when: string; purpose: string; body: string };

const SAMPLE_APP: AppConnection = { id: "google", name: "Google Workspace", via: ["sign-in"], account: null, uses: [], tools: [], publicOnly: false, meetings: true, names: ["google"] };

function sampleRun(): JobContext {
  return {
    root: "~/ensemble-workspace/runs/<run>",
    workspace: "~/ensemble-workspace",
    sandboxed: true,
    network: true,
    accessMode: "read-write",
    outsideAccess: "read",
    runBranch: "",
    secretEnv: {},
    job: { unattended: false, accessMode: "read-write", delivery: "push", provider: "claude-code", context: {}, maxToolCalls: 200, maxTurns: 60, maxMinutes: 60 } as unknown as WorkspaceJob,
  } as unknown as JobContext;
}

let cached: PromptEntry[] | null = null;

export function promptCatalog(): PromptEntry[] {
  if (cached) return cached;
  const skill = { id: "skill", name: "Release notes", description: "How I like release notes written" };
  const state = { skills: [skill], user: { firstName: "Mira", onboardingRole: "engineer", spaceName: "Mira's space" } };
  const instructions = (ownWeb: boolean) =>
    assistantInstructions(state, {
      timezone: "Europe/London",
      writeMode: writeModeNote(DEFAULT_SETTINGS.assistant.writePolicy),
      persona: personaBlock("engineer"),
      apps: appsPrompt({ connected: [SAMPLE_APP], broken: [], switchedOff: [] }, DEFAULT_SETTINGS),
      playbooks: playbooksFor(),
      ownSkills: true,
      ...(ownWeb ? { ensembleWeb: "own" as const } : {}),
    });
  /** What the person's own agent is given on its plan: the instructions (facts from its own web search), then how it runs there. */
  const onPlan = (how: RunHow) => agentConversation([{ role: "system", content: instructions(true) }], "claude-code", how).system;
  const run = sampleRun();
  cached = [
    {
      id: "assistant.instructions",
      title: "Assistant: instructions",
      when: "Every message in the assistant chat. The same text all through a chat.",
      purpose: "How to work in Ensemble: look things up with tools, link records, how changes are applied, dates, sources. Records, playbooks and app details come from tools when needed.",
      body: instructions(false),
    },
    {
      id: "assistant.context",
      title: "Assistant: each message",
      when: "Before the message you type, every time.",
      purpose: "Only what this message is about: today and its week, what you are looking at, the open item, what you selected or mentioned, your own skills that fit it (at most five, ranked for the message), and a guide for the area when your words point at one.",
      body: `${turnContext(
        { path: "/tasks/<id>", label: "a task", timezone: "Europe/London", today: "2026-10-29", weekday: "Thursday", open: { id: "<id>", title: "Write the release notes", status: "todo", due: "2026-10-30", priority: "p1" } },
        { today: "2026-10-29", weekday: "Thursday", timezone: "Europe/London", skills: skillsBlock({ listed: [skill], more: true }) },
      )}\n\nDraft these from what we finished this week.`,
    },
    {
      id: "assistant.subscription",
      title: "Assistant on your own AI plan",
      when: "A chat, Ask Ensemble or a routine on Claude, Codex, Copilot or another agent on your computer, which keeps its own tools. Claude Code and Codex keep their own system prompt and get this added to it; the other agents get it at the start of the session. One chat is one session of that agent; a new chat starts a new one.",
      purpose: "The instructions, with facts from its own web search; then that it has Ensemble's tools and all its own (shell, files, web search), where its working folder is, and what Ensemble refuses.",
      body: onPlan({ ownTools: true, ownWeb: true }),
    },
    {
      id: "assistant.subscription.ensemble-tools",
      title: "Assistant on your own AI plan: Ensemble's tools only",
      when: "In place of the one above when the Ensemble on that computer is too old to let the agent keep its own tools. It is then the agent's whole system prompt.",
      purpose: "The instructions, with facts from its own web search; then that it has Ensemble's tools and its own web search, with no shell or files of its own.",
      body: onPlan({ ownWeb: true }),
    },
    {
      id: "agent.brief",
      title: "Coding agent: a task",
      when: "When Claude Code, Codex, Copilot, Cursor or another coding agent starts a task (Ask mode, No limits for git, internet on).",
      purpose: "The task as you wrote it, then how the run works: only the limits that apply, whether commands wait for your approval (unattended: to decide and list the decisions), the report, and the summary to end with.",
      body: `# <task title>\n\n<the task's description and page>\n\n---\n${workingNotes(run)}`,
    },
    {
      id: "agent.chat",
      title: "Coding agent: terminal chat",
      when: "The first message in the CLI's Chat tab. Later messages are sent as you typed them; the rules go again only after you change the run's settings.",
      purpose: "How the run works, its folder first. The board tools describe themselves, and Ensemble's MCP server says the rest.",
      body: chatPrompt(run, "<your message>", { resumed: false }),
    },
    {
      id: "agent.code",
      title: "Coding agent: Code tab",
      when: "A message in the Code tab. A new agent session gets all of it; a later message in the same session gets only what changed since its last one (records, the run's rules, the run profile, skills, the date), then the message.",
      purpose: "Where it works and how the run works, your run profile's instructions, the skills it may need (where each one's SKILL.md is on the computer), the Ensemble project, the records the thread names, what done means, and a handoff record when it takes over from another session.",
      body: buildPacket({
        owner: "Mira",
        rules: engineRules(run),
        source: {
          items: [
            { key: "task:t1#head", section: "", text: "Fix the CSV export (task, In progress, due 2026-10-30) · Project: Fieldnote web" },
            { key: "task:t1|People|Mira Chen", section: "Fix the CSV export (task), People", text: "Mira Chen: owner" },
          ],
          project: null,
          skills: [],
          acceptance: [],
          timezone: "Europe/London",
        },
        profile: "Run the tests before you say you are done.",
        skills: [{ name: "release-notes", line: "- release-notes: Use when writing the notes for a release. → ~/.local/share/com.ensemblework.desktop/skills/<space>/learned/release-notes/SKILL.md" }],
        acceptance: [{ id: "AC-1", text: "The export keeps the column order." }],
        timezone: "Europe/London",
        now: new Date("2026-10-29T09:00:00Z"),
        handoff: null,
        message: "<your message>",
        previous: null,
      }).prompt,
    },
    {
      id: "agent.mcp",
      title: "Coding agent: Ensemble's MCP server",
      when: "When a coding agent Ensemble starts (a task, the terminal chat or the Code tab) connects to Ensemble's MCP server. Editors connected through the CLI or the hosted address get the same sentences after their own first lines, but not the one about the web app.",
      purpose: "What Ensemble's tools are: changes run at once with Undo, how your connected apps are used, never to sign in to Ensemble's web app, and where the details are (a task run and the terminal chat also hear that what records and apps say is information). Each tool's own description says how it works.",
      body: runMcpInstructions("code"),
    },
    {
      id: "agent.ensemble",
      title: "Ensemble's own agent",
      when: "A task given to Ensemble's own agent (a model key or included models) to do in a folder.",
      purpose: "Its tools' rules, the run's limits and budget. The task brief follows as the message.",
      body: ownAgentPrompt("code", run, DEFAULT_SETTINGS, "Mira"),
    },
    {
      id: "agent.research",
      title: "Ensemble's research agent",
      when: "A research or writing task given to Ensemble's own agent.",
      purpose: "Work from real sources, cite them, and write the result to the task's page.",
      body: ownAgentPrompt("research", run, DEFAULT_SETTINGS, "Mira"),
    },
    {
      id: "classifier",
      title: "Triage",
      when: "When an item you chose is passed to triage. Contact sync does not run it.",
      purpose: "Decide whether an email, chat or pull request needs a todo, and who should own it.",
      body: TRIAGE_PROMPT.split("<<ITEMS>>")[0]?.trim() ?? "",
    },
    {
      id: "meeting.tasks",
      title: "Meeting: summary and tasks",
      when: "When a meeting's transcript, a meeting app's notes or notes you typed arrive (Settings › Assistant › Automations › Suggest tasks from meetings), or when you press Suggest tasks on a meeting.",
      purpose: "Write the meeting's summary, decisions and open questions, and the work it asked for, each with the exact words it was asked in. Only items whose words are found in the meeting become proposed tasks.",
      body: MEETING_AI_PROMPT,
    },
    {
      id: "meeting.prep",
      title: "Meeting: prep for the next one",
      when: "Before a meeting of a series that has notes from last time (Settings › Assistant › Automations › Prepare for recurring meetings), or when you press Prepare on a meeting.",
      purpose: "A short brief: what happened last time, your open work from it, what others owe, and a suggested agenda.",
      body: MEETING_PREP_PROMPT,
    },
    {
      id: "skill.miner",
      title: "Skill miner",
      when: "After a day's notice, when older work is ready to leave Completed.",
      purpose: "Learn reusable preferences and add them to your personal skills, keeping what they already say. Review and edit them in Skills.",
      body: SKILL_MINING_PROMPT,
    },
  ];
  return cached;
}
