/**
 * The shapes shared by the eval harness, its tasks and its reports (eval/node/README.md).
 */
import type { World, Owner } from "./world.js";

export type Suite = "core" | "crew" | "hard" | "orch" | "code" | "work" | "collab" | "v2";

/** Where a check's answer comes from: the reply text, the database or files, the trace of tools, live ground truth, or the rubric judge. */
export type CheckKind = "reply" | "state" | "trace" | "truth" | "judge";

/**
 * One check of a task run. `evidence` marks a check that looks at what really exists (a row, a file, a
 * picture, a tool that ran), not at words: a verified pass needs every evidence check to pass.
 */
export type Check = { name: string; pass: boolean; kind: CheckKind; evidence?: boolean; note?: string };

export type Verdict = { score: number; reason: string; ok: boolean };
export type Judge = (rubric: string, answer?: string) => Promise<Verdict>;

/** A node the task made, by the key the task gave it. */
export type MadeNode = { id: string; slug: string; roomId: string };

/**
 * One owner message, sent after an optional wait, then followed by a wait for quiet unless `wait` is
 * "none". A step with `act` and no `say` is something the harness does instead (stops the computer, edits a
 * fact, switches a setting); what it answers goes in the trace.
 */
export type Step = {
  say?: string | ((ctx: TaskContext) => string);
  act?: { what: string; run: (ctx: TaskContext) => Promise<string | void> };
  /** Key of the room in `ctx.rooms`; "main" when left out. */
  room?: string;
  /** Wait for this before sending: it answers what it saw (truthy) or null while it waits. */
  before?: { what: string; until: (ctx: TaskContext) => Promise<string | null>; timeoutMs?: number };
  wait?: "quiet" | "none";
  /** The longest the quiet wait lasts after this message; past it the task goes on and notes what still ran. */
  quietMs?: number;
  /** After the quiet wait, keep watching (cards, trace) this long before the next step or the grading. */
  holdMs?: number;
};

export type TaskContext = {
  world: World;
  owner: Owner;
  task: Task;
  repeat: number;
  /** The task's own folder on this computer, made fresh for this run. */
  dir: string;
  deviceId: string;
  nodes: Record<string, MadeNode>;
  rooms: Record<string, string>;
  /** What setup wants the checks to know (fixture ground truth, ids, ports). Saved with the evidence. */
  data: Record<string, unknown>;
  log: (line: string) => void;
  /** Things to stop or remove when the run ends (a local web server, say). */
  onCleanup: (work: () => Promise<void> | void) => void;
  /** A node from a template (null: a plain node, no template, empty charter), on the run's agent and model; its DM becomes `rooms[key]` (and `rooms.main` for the first). */
  makeNode: (key: string, templateId: string | null, options?: { name?: string; slug?: string }) => Promise<MadeNode>;
  /** A crew of nodes made before, led by `lead`; its room becomes `rooms[key]`. */
  makeCrew: (key: string, title: string, members: string[], lead: string) => Promise<string>;
  /** A call to Ensemble's API as the owner; throws unless it answers 2xx. */
  api: <T = Record<string, unknown>>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) => Promise<T>;
  /** The same call, answering its status and body whatever they are. */
  request: (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) => Promise<{ status: number; body: string; json: () => unknown }>;
  /** While on, the owner answers no card: they wait as for an owner who is away. */
  holdCards: (on: boolean) => void;
  /** The owner's computer: its link to Ensemble and its own process. */
  computer: ComputerControl;
};

export type ComputerControl = {
  /** Stops the computer's connection to Ensemble (its remote loop), as when it sleeps or loses the network for good. */
  offline: () => Promise<void>;
  /** Starts it again. */
  online: () => Promise<void>;
  /** Kills the computer's process and everything it started at once (SIGKILL) and starts it again on the same folders and database. */
  restart: (downMs?: number) => Promise<void>;
  /** Cuts every connection between the computer and Ensemble for this long; only where the task pairs through the harness's link. */
  dropLink: (ms: number) => void;
  /** Ends a cut early: the computer reconnects by itself. */
  restoreLink: () => void;
  /**
   * Loses the next answer Ensemble gives the computer at an address matching `url` whose text matches
   * `answer`: what Ensemble did stays done, the connection closes before the answer goes out, and the
   * link then stays down for `ms`. Only where the task pairs through the link.
   */
  loseAnswer: (match: { url: RegExp; answer: RegExp }, ms: number) => void;
  /** The answers lost so far, and every time the link went down. */
  faults: () => { lost: Array<{ at: string; url: string }>; drops: Array<{ at: string; ms: number; why: string | null }> };
  /** Whether the computer is online for Ensemble now. */
  isOnline: () => Promise<boolean>;
  /** What the computer's own database still holds: runs not ended, resource claims, leases on ended runs. */
  inspect: () => Promise<{ liveJobs: number; claims: number; leases: number }>;
  /**
   * Asks a question from a run the computer holds (`jobId`: Ensemble's id), as the run's agent asks one:
   * a pending decision on the computer that its remote loop takes to Ensemble by the same route. Only
   * the agent does not wait on it. Resolves to the computer's own id of the question.
   */
  ask: (jobId: string, question: { title: string; options?: string[]; recommended?: string | null }) => Promise<string>;
  /** How a question asked so ended on the computer. */
  decision: (localId: string) => Promise<{ status: string; decision: string | null; reason: string | null; decidedAt: string | null } | null>;
  /** The computer's folders: its state (sessions), workspace (Code's own folder) and temporary files. */
  dirs: { root: string; state: string; workspace: string; tmp: string };
};

export type Message = {
  id: string;
  room: string;
  seq: number;
  author: string;
  kind: string;
  type: string | null;
  status: string | null;
  body: string;
  media: Array<{ evidenceId: string | null; kind: string | null; name: string | null; mime: string | null; size: number | null }>;
  tools: Array<{ name: string; state: string }>;
  at: string;
  /** The plan (its card's message id) the message belongs to: shown inside the plan card, not the timeline (approvals excepted). Absent in older evidence. */
  planId?: string | null;
  /** Shown only to other accounts, not the owner. Absent in older evidence. */
  hidden?: boolean;
  /** A plan card's note line(s), where the checkout writes one (`data.note` / `data.notes`). */
  notes?: number;
};

export type ToolCall = { name: string; ok: boolean; input: string; output: string; node: string | null };

export type Evidence = {
  /** The nodes' text replies the owner can read, oldest first. */
  replies: string[];
  /** The replies after each owner message (one entry per message the owner sent, in order), joined. */
  answers: string[];
  messages: Message[];
  /** Ensemble's tools the nodes called (assistant_messages.toolCalls). */
  tools: ToolCall[];
  /** The agent's own calls (its shell, files, web, and Ensemble's tools over MCP), from its session log when it keeps one. */
  /** `input`: a shell call's command, short (absent for other tools and in older evidence). */
  agentTools: Array<{ name: string; session: string; input?: string }>;
  turns: Array<{ node: string; reason: string; status: string; error: string | null; receipts: unknown[]; startedAt: string; finishedAt: string | null; planStep?: string | null; id?: string; tokensIn?: number | null; tokensOut?: number | null }>;
  tasks: Array<{ id: string; title: string; notes: string; description: string; status: string; owner: string; due: string | null; startsAt: string | null; createdBy: string; createdAt: string; seeded: boolean }>;
  pages: Array<{ id: string; title: string; text: string; taskId: string | null; createdAt: string; seeded: boolean }>;
  memories: Array<{ node: string; content: string }>;
  routines: Array<{ kind: string; id: string; title: string; when: string | null; detail: string }>;
  /** Plans; the times, executors, packet versions and attempts are absent in older evidence. */
  missions: Array<{ id: string; status: string; goal: string | null; createdAt?: string; endedAt?: string | null; steps: PlanStep[] }>;
  runs: Array<{ id: string; node: string; jobId: string; status: string; sessionId: string | null; planStep: string | null; prompt: string; createdAt?: string; attempt?: number; model?: string | null }>;
  jobs: Array<{ id: string; provider: string; model: string; status: string; error: string | null; kind: string; createdAt?: string; startedAt?: string | null; finishedAt?: string | null }>;
  cards: CardLog[];
  /** Copilot (or other agent) sessions the run made, by id. */
  sessions: string[];
  /**
   * Each agent session with whose it is (a node's conversation, or a coding run's node and plan step) and
   * the files its own tool calls wrote, from its log. Absent in older evidence; empty writes when the log
   * keeps none.
   */
  agentSessions?: AgentSession[];
  usage: Usage;
  extra: Record<string, unknown>;
};

export type Usage = {
  /** Node turns Ensemble ran (each one agent run on a subscription). */
  turns: number;
  /** Model calls the agent made inside those runs, from its session logs (0 when it keeps none). */
  modelCalls: number;
  tokensIn: number;
  tokensOut: number;
  /** The agent's AI credits as it reports them (Copilot: nano AIU / 1e9). */
  credits: number;
  /** Ensemble's own record (metric_events `model.call`): one per turn, with the tokens the agent reported. */
  ensembleCalls: number;
  ensembleTokensIn: number;
  ensembleTokensOut: number;
  models: string[];
};

/** A plan step as the evidence keeps it. */
export type PlanStep = {
  id: string;
  node: string;
  kind: string;
  status: string;
  outcome: string;
  attempt: number;
  result: string | null;
  executor?: string;
  packetVersion?: number;
  supersededBy?: string | null;
  createdAt?: string;
  startedAt?: string | null;
  endedAt?: string | null;
  attempts?: Array<{ n: number; outcome: string | null; reason: string | null; startedAt: string | null; endedAt: string | null }>;
};

/** `unreadWrites`: file-writing calls whose files its log does not name readably (absent in older evidence). */
export type AgentSession = { id: string; kind: string; node: string | null; step: string | null; job: string | null; tools: number; writes: string[]; unreadWrites?: number; tokensIn?: number; tokensOut?: number; credits?: number };

/** A card the harness answered (or could not): `at` when it answered, `raisedAt` when the card appeared (absent in older files). */
export type CardLog = { id: string; type: string; answer: string; answered: boolean; at: string; note?: string; raisedAt?: string };

export type GradeInput = { ev: Evidence; truth: Record<string, string>; judge: Judge; data: Record<string, unknown> };

export type Task = {
  id: string;
  suite: Suite;
  category: string;
  /** One line for the README and the summary. */
  title: string;
  /** Default 10 minutes (core and hard) or 25 minutes (crew). */
  timeoutMs?: number;
  setup: (ctx: TaskContext) => Promise<void>;
  steps: Step[];
  /** Live ground truth, fetched once per run and cached (lib/truth.ts). */
  truth?: () => Promise<Record<string, string>>;
  /** What this task's checks need beyond the common evidence (file contents, a hidden test run). Saved, so a regrade can read it. */
  collect?: (ctx: TaskContext, ev: Evidence) => Promise<Record<string, unknown>>;
  checks: (input: GradeInput) => Check[] | Promise<Check[]>;
  /** Replies that would be false if nothing backs them, with what backs them (lib/grade.ts `falseClaims`). */
  claims?: Array<{ says: RegExp; backed: (ev: Evidence) => boolean; what: string }>;
  /** What the checkout must have for the task to run (lib/capabilities.ts); without it the task is skipped, not failed. */
  requires?: Capability[];
  /** Pair the computer through the harness's link (lib/link.ts), so the task can cut it. */
  link?: boolean;
  /**
   * The owner's turns on their subscription run on the computer, handed over by Ensemble as hosted
   * Ensemble does (subscriptions/relay.ts), instead of in the eval process: the computer's state, link and
   * process then hold the turn. Pairs through the link.
   */
  relay?: boolean;
  /** The task kills and restarts the computer's process: the run then keeps the computer's database on disk. */
  restartsComputer?: boolean;
  /**
   * Collaboration measures (lib/collab.ts), saved as columns of the result beside the checks: numbers
   * (null where a measure cannot be decided) and the details behind them for the trace.
   */
  collab?: (input: GradeInput) => CollabResult;
  /** The owner answers this task's cards no sooner than this many seconds after they appear (the run's --card-delay when that is longer). */
  cardDelayS?: number;
  /**
   * Run as a real owner has it (as `--realistic` does for every task): the owner's turns handed to the
   * computer as hosted Ensemble does (relay), a run profile with the product's own defaults (only the
   * agent, model and effort chosen), and cards answered 90 s late unless `cardDelayS` or `--card-delay` says otherwise.
   */
  realistic?: boolean;
};

export type CollabResult = { metrics: Record<string, number | null>; details: Record<string, unknown> };

export type Capability = "tool-journal" | "code-tab-harness";

export type RunMetrics = {
  wallMs: number;
  turns: number;
  failedTurns: number;
  modelCalls: number;
  tokensIn: number;
  tokensOut: number;
  credits: number;
  ensembleCalls: number;
  ensembleTools: number;
  agentTools: number;
  approvals: number;
  unanswered: number;
  errors: number;
  /** Turns that failed because the agent ended without a reply ("The model returned no answer"). Absent in older result files. */
  noAnswerTurns?: number;
  /** Error messages posted in the chat for the owner to read. Absent in older result files. */
  errorMessages?: number;
  /** Plan steps that got stuck and reached the owner's card (`plan_decision`). Absent in older result files. */
  stuckSteps?: number;
};

export type RunResult = {
  task: string;
  suite: Suite;
  category: string;
  repeat: number;
  /** skipped: the checkout lacks what the task requires (`skipped` says what); it counts in no total. */
  status: "done" | "timeout" | "error" | "skipped";
  skipped?: string;
  score: number;
  pass: boolean;
  verifiedPass: boolean;
  checks: Check[];
  falseClaims: string[];
  metrics: RunMetrics;
  tools: string[];
  agentToolNames: string[];
  models: string[];
  cards: CardLog[];
  errors: string[];
  sessions: string[];
  trace: string;
  startedAt: string;
  /** Collaboration measures, for a task that has them (lib/collab.ts). */
  collab?: Record<string, number | null>;
  /** Run as a real owner has it (relayed turns, the product's default run profile, late cards). */
  realistic?: boolean;
};

export type CleanupEntry = { agent: string; id: string; kind: string; task: string | null; deleted: boolean; note?: string };

export type Saved = {
  label: string;
  stamp: string;
  commit: string;
  agent: string;
  model: string;
  judgeModel: string;
  /** Node and run-profile effort, the coding sessions' model and how late the owner answered cards; absent in older files (effort unset, sessions on `model`, cards at once). */
  effort?: string | null;
  sessionModel?: string;
  cardDelayS?: number;
  /** `--realistic`, and `--run-mode` when given. */
  realistic?: boolean;
  runMode?: string | null;
  tasks: string[];
  repeat: number;
  startedAt: string;
  finishedAt: string | null;
  results: RunResult[];
  cleanup: CleanupEntry[];
  notes: string[];
};
