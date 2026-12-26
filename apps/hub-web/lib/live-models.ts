/**
 * The queries each written model shows, for the API's `changed` frame (hub-api lib/live-writes.ts).
 *
 * Every create, update or delete on a model a screen shows sends that frame once it has committed, even where the
 * writer published no event of its own (an agent's run moving on, a connector's triage, a background job, a Node's
 * request). The screens that read those rows refresh at once instead of on the next reload. Keys are query-key
 * prefixes, as in `INVALIDATES` (components/live.tsx).
 */

const TASK = [["tasks"], ["task"], ["desk-live"], ["pages"], ["boards"], ["labels"], ["graph"], ["entities"], ["task-jobs"], ["shell"], ["notifications"], ["code-threads"], ["code-thread"], ["home"], ["completed"], ["deleted"], ["nudges"]];
const PAGE = [["page"], ["pages"], ["boards"], ["labels"], ["standalone-page"], ["home"], ["deleted"]];
const BOARD = [["boards"], ["pages"], ["tasks"], ["labels"]];
/** An agent's run, its turns and its files: Runs, the Agents tab, a task's runs and the top bar. */
const WORK = [["workspace"], ["runs"], ["run"], ["agent-state"], ["task-jobs"], ["job"], ["job-files"], ["reviews"], ["notifications"], ["code-thread"], ["code-threads"], ["task-handoffs"], ["agents-tab-nodes"], ["node-shelf"]];
/** Needs me: agents' questions, run approvals, the bell and the sidebar's count. */
const NEEDS = [["decisions"], ["approvals"], ["node-approvals"], ["node-shelf"], ["shell"], ["notifications"], ["workspace"], ["runs"], ["run"], ["code-thread"]];
const CONTEXT = [["people"], ["projects"], ["project"], ["project-links"], ["repos"], ["code-repos"], ["graph"], ["entities"], ["artifacts"], ["desk-live"], ["widget-feed"], ["context-item"]];
const MEETINGS = [["meeting-note"], ["meetings-imported"], ["meeting-sessions"], ["meeting-session"], ["meeting-cues"], ["meeting-calendar"], ["graph"]];
const DIAGRAMS = [["diagrams"], ["diagram"], ["diagram-revisions"], ["diagram-links"], ["diagram-freshness"]];
const PLOTS = [["plots"], ["plot"], ["plot-workspace"], ["plot-dataset-table"]];
const SHARING = [["spaces"], ["sharing"], ["shared-with-me"], ["space-members"], ["item-shares"], ["public-links"], ["public-link"]];
const CONNECTIONS = [["connections"], ["mcp-oauth-connections"], ["calendar"], ["calendar-feeds"], ["artifacts"], ["shell"]];
const NODE = [["node-approvals"], ["node-shelf"], ["node-chats"], ["node-session"], ["node-message"], ["agents-tab-nodes"], ["shell"]];

/** The assistant's chats: the dock reads its open chat again itself once its own turn is over (components/assistant). */
export const ASSISTANT_CHANGED_EVENT = "ensemble:assistant-changed";
const ASSISTANT = [["assistant-chats"], ["ensemble-replies"]];

/** Model (as the API's Prisma client names it) → query-key prefixes to refresh. `documents` is refreshed by its own rule. */
export const MODEL_KEYS: Record<string, string[][]> = {
  task: TASK,
  taskTransition: [["tasks"], ["task"], ["desk-live"], ["home"]],
  completionRecord: [["completed"], ["desk-live"], ["home"]],
  taskPage: PAGE,
  taskPageMention: [["page"], ["pages"], ["graph"]],
  pageDiscussion: [["comments"], ["page"], ["notifications"]],
  pageRevision: [["page-versions"], ["page-history-current"]],
  pageBoard: BOARD,
  boardLabel: [["labels"], ...BOARD],
  planStep: WORK,
  run: WORK,
  runStep: WORK,
  workspaceSession: WORK,
  workspaceJob: WORK,
  workspaceEvent: WORK,
  sessionChoice: WORK,
  sessionHandoff: WORK,
  agentHandoff: WORK,
  jobFile: WORK,
  jobEvidence: WORK,
  codeReview: WORK,
  codeReviewDecision: WORK,
  device: [["devices"], ["workspace"]],
  notification: [["notifications"], ["shell"]],
  approval: NEEDS,
  agentDecision: NEEDS,
  decisionRule: [["decision-rules"]],
  person: CONTEXT,
  personIdentity: CONTEXT,
  project: CONTEXT,
  projectLink: CONTEXT,
  projectPerson: CONTEXT,
  projectRepo: CONTEXT,
  repo: CONTEXT,
  artifact: CONTEXT,
  contextSuppression: CONTEXT,
  deliverable: [["deliverables"], ["graph"], ["labels"]],
  meetingNote: MEETINGS,
  meetingSession: MEETINGS,
  skill: [["skills"], ["skill"]],
  skillRevision: [["skills"], ["skill"]],
  skillVersion: [["skills"], ["skill"]],
  agentRole: [["roles"]],
  assistantRoutine: [["routines"], ["morning-brief"]],
  assistantConversation: ASSISTANT,
  assistantMessage: ASSISTANT,
  ensembleReply: ASSISTANT,
  reminder: [["reminders"], ["shell"], ["desk-live"]],
  watcher: [["watchers"]],
  blockDiagram: DIAGRAMS,
  blockDiagramRevision: DIAGRAMS,
  diagramLink: DIAGRAMS,
  plot: PLOTS,
  plotDataset: PLOTS,
  widgetLayout: [["layout"], ["home"]],
  mcpConnection: CONNECTIONS,
  syncState: CONNECTIONS,
  calendarFeed: CONNECTIONS,
  importJob: [["imports"]],
  spaceMember: SHARING,
  share: SHARING,
  publicLink: SHARING,
  nodeRun: NODE,
  nodeMessage: NODE,
};

/** Models whose rows are the assistant's chats. */
export const ASSISTANT_MODELS = new Set(["assistantConversation", "assistantMessage", "ensembleReply"]);

/** The `changed` frame's body, read defensively: anything else is ignored. */
export function changedModels(data: unknown): { models: string[]; ids: string[] } {
  const row = data && typeof data === "object" ? (data as { models?: unknown; ids?: unknown }) : {};
  const models = Array.isArray(row.models) ? row.models.filter((model): model is string => typeof model === "string") : [];
  const ids = Array.isArray(row.ids) ? row.ids.filter((id): id is string => typeof id === "string") : [];
  return { models, ids };
}

/** Every query-key prefix a `changed` frame makes stale, once each. */
export function keysForModels(models: readonly string[]): string[][] {
  const seen = new Set<string>();
  const keys: string[][] = [];
  for (const model of models) {
    for (const key of MODEL_KEYS[model] ?? []) {
      const id = JSON.stringify(key);
      if (seen.has(id)) continue;
      seen.add(id);
      keys.push(key);
    }
  }
  return keys;
}
