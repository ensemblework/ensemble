import type { EntityRef } from "./entity-text";
import type { FileQuote } from "./original-files";
/** What Ensemble's `/api/node/*` routes send (Ensemble docs/35). */

/** Kept shapes, plus puff and capsule so a node saved before they were removed still type-checks. */
export type AvatarShape = "orb" | "square" | "spark" | "hex" | "leaf" | "compass" | "pebble" | "bloom" | "gumdrop" | "puff" | "capsule";
/** Dots, happy, and sleepy are the set in the picker. line, wide, star, and soft are older saves. */
export type AvatarEyes = "dot" | "happy" | "sleepy" | "line" | "wide" | "star" | "soft";
export type Avatar = { shape: AvatarShape; color: string; eyes: AvatarEyes };

/** `parentNodeId`: a temporary helper's node (it works in a read-only task room and reports to that node). */
export type NodePublic = { id: string; ownerId: string; slug: string; name: string; role: string; avatar: Avatar; status: "active" | "paused"; parentNodeId?: string | null };
/** What a helper may do: read (the default), run its own agent sessions, or use the computer's tools too. */
export type HelperGrant = "read" | "sessions" | "computer";
export type NodeFull = NodePublic & {
  /** Its role in the owner's Roles in Ensemble (Skills › Roles); `role` is that role's name. */
  roleId?: string | null;
  charter: string;
  provider: string | null;
  model: string | null;
  runProfileId: string | null;
  /**
   * computerWork "ask": starting work on the owner's computer waits for an approval card (default: on its own).
   * `grant`: what a helper may do, as its parent granted (read when not said). `createNodes`: nodes and
   * crews it makes are proposed on a card (ask, the default) or made at once (auto). `helpers`: helpers
   * working at once (4 when not said; 0: no limit; the account allows twice this).
   */
  autonomy: { sharedRooms?: "ask" | "auto"; computerFiles?: boolean; computerWork?: "auto" | "ask"; answerAgentQuestions?: boolean; grant?: HelperGrant; createNodes?: "ask" | "auto"; helpers?: number; permissionMode?: "ask" | "review" | "unattended" };
  /** How long its chat model thinks, when the model takes a level (default low: nodes answer fast). */
  effort?: "low" | "medium" | "high";
  /**
   * How this node treats agent permissions. Ask: every significant permission waits.
   * Review only: tool calls go ahead and only a decision waits (the default).
   * Run unattended: it takes the recommended path unless it is truly blocked.
   * Set per node, beside its model. Absent means Review only.
   */
  permissionMode?: "ask" | "review" | "unattended";
  templateId: string | null;
  createdAt: string;
};

/** `lead`: in a crew, the crew's lead; in a room, this person's lead node (their representative). */
export type NodeMember = { id: string; kind: "node"; handle: string; accountId: string; representative: boolean; lead: boolean; node: NodePublic | NodeFull };
export type PersonMember = { id: string; kind: "person"; handle: string; accountId: string; role: string; name: string; responsibility: string | null; me: boolean };
export type Member = NodeMember | PersonMember;

/**
 * plan: a lead's plan for its crew, with its steps; cards of the steps carry its id in `planId`.
 * request: a peer request's public card in a room with other people, updated in place.
 */
export type MessageKind = "text" | "approval" | "run" | "status" | "error" | "plan" | "request" | "files";

export type PlanStepStatus = "waiting" | "working" | "done" | "blocked" | "skipped" | "stopped";
/** review: an independent check of another node's build or writing, with a verdict per acceptance criterion. */
export type StepKind = "build" | "verify" | "review" | "write" | "research" | "other";
/** Who does a step: another node, the node's own work lane, an agent session, or a helper. */
export type StepExecutor = "node" | "self" | "session" | "helper";
/**
 * A step's result, separate from whether it ran: unknown until reported, unverified when nobody reported.
 * partial: part of it is done (its report says what is left); uncertain: it ran, but whether it worked is not
 * known; stopped: it was stopped. None of those three counts as done.
 */
export type StepOutcome = "unknown" | "done" | "pass" | "fail" | "blocked" | "unverified" | "partial" | "uncertain" | "stopped";
/** How strong a check's evidence is: A a file or record made and measured now, B output seen in the session, C recollection. */
export type EvidenceStrength = "A" | "B" | "C";
/** `done` is the status of plans made before outcomes existed: they ended. `replanning`: the lead's one turn to re-plan stuck steps. */
export type MissionStatus = "draft" | "running" | "replanning" | "reporting" | "succeeded" | "partially_completed" | "failed" | "stopped" | "done";

/** One check a worker ran (Ensemble's node/report.ts). */
export type Check = {
  id?: string;
  name: string;
  verdict: "pass" | "fail" | "blocked" | "skipped";
  detail?: string;
  evidence?: string[];
  strength?: EvidenceStrength;
  rerun?: { command: string; cwd?: string; expects: "exit_0" | { outputMatches: string } };
};
/** What a build produced and a verification tested: a commit, or a content hash when nothing was committed. */
export type Candidate = { repo?: string; folder?: string; branch?: string; commit?: string; contentHash?: string; url?: string };
/** retry: tried again after it was stuck; amend: redone with what changed since it worked from it. */
export type AttemptReason = "first" | "repair" | "retest" | "nudge" | "retry" | "amend";
/** `remaining` and `ownerDecision` come from its report (reports v2): what is left, and the one decision only the owner can make. */
export type Attempt = { n: number; reason: AttemptReason; outcome: string; summary: string | null; checks?: Check[]; candidate?: Candidate; remaining?: string[]; ownerDecision?: string; startedAt: string | null; endedAt: string | null };
export type BlockedBy = "needs_owner" | "login_required" | "missing_access" | "environment" | "no_report" | "no_progress" | "unknown";
/** What a worker reported at the end of its work: on a run card (`data.report`) and in a step's attempts. */
export type StepReport = {
  outcome: "done" | "pass" | "fail" | "blocked" | "partial" | "uncertain" | "stopped";
  summary: string;
  checks?: Check[];
  subject?: Candidate;
  evidence?: Array<{ kind: string; ref: string; caption?: string; strength?: EvidenceStrength }>;
  blockedBy?: BlockedBy;
  /** What is left, in order (a partial or blocked result). */
  remaining?: string[];
  /** The one decision only the owner can make, when there is one. */
  ownerDecision?: string;
};

export type RequirementStatus = "open" | "in_progress" | "accepted" | "failed" | "deferred" | "cancelled";
export type Requirement = { id: string; text: string; status: RequirementStatus; acceptance: Array<{ id: string; text: string; mandatory: boolean }> };

/** How a plan's builds share its folder (Ensemble docs/35 §8.15), and how an integration step combines them. */
export type ParallelMode = "serial" | "worktrees" | "snapshots";
export type IntegrateHow = "merge" | "rebase" | "patch";
/** A plan's constraints, written once for every step (contract 3): the fields the card shows. */
export type PlanConstraints = {
  computer?: string;
  folder?: string;
  repos?: string[];
  branch?: string;
  publish?: "none" | "commit" | "push" | "pr";
  order?: "serial" | "parallel_ok";
  parallel?: ParallelMode;
  integrate?: IntegrateHow;
  notes?: string[];
};
/** A check's pass that a later change in the same place no longer covers: what it tested, the step that changed it, and to what. */
export type StaleAfter = { step: string; handle: string; candidate: string; at: string; tested?: string };

/** How a step's agent runs go, as the owner asked. */
export type StepRun = { agent?: string; model?: string; effort?: string; context?: "default" | "long_context" };

/** A plan step. Fields after `endedAt` come with outcomes (contract 2 and later); older cards leave them out. */
export type PlanStep = {
  id: string;
  nodeId: string;
  handle: string;
  name: string;
  brief: string;
  after: string[];
  status: PlanStepStatus;
  result: string | null;
  progress: string | null;
  startedAt: string | null;
  endedAt: string | null;
  kind?: StepKind;
  executor?: StepExecutor;
  verifies?: string | null;
  requirementIds?: string[];
  run?: StepRun;
  /** Waiting, but an earlier step failed, is blocked or unverified: `heldBy` is that step's id. */
  held?: boolean;
  heldBy?: string | null;
  outcome?: StepOutcome;
  attempt?: number;
  attempts?: Attempt[];
  sessionId?: string | null;
  /** An integration step: the builds it brings in (step ids). */
  integrates?: string[];
  /** A check that passed, after which another step changed what it tested. */
  staleAfter?: StaleAfter | null;
};

/** The routine whose run started a mission (`data.routine` on its card): `trigger` is the routine's "when" in words. */
export type PlanRoutine = { id: string; runId: string; title: string; notify: RoutineNotify; trigger?: string };

/**
 * A plan card (`kind: "plan"`): Ensemble's projection of a mission. `kind: "self"` is a node's own
 * piece of work, one step. Contract 1 cards have only the type, lead, status and steps.
 */
export type PlanData = {
  type: "plan";
  version?: number;
  contract?: number;
  missionId?: string;
  kind?: "plan" | "self";
  leadNodeId: string;
  leadHandle: string;
  leadTurnId?: string | null;
  originRoomId?: string;
  originPrivate?: boolean;
  status: MissionStatus;
  goal?: string | null;
  constraints?: PlanConstraints | null;
  requirements?: Requirement[];
  deferred?: Array<{ requirementId: string; reason: string }>;
  steps: PlanStep[];
  /** A routine's run: its card is listed with the routine, not in the chat (its message's `planId` is the routine's id). */
  routine?: PlanRoutine | null;
  /** The lead's latest one-line note on the card, and when it was written: what it said while the plan changed. Older servers send none. */
  note?: PlanNote | null;
};

export type PlanNote = { text: string; at: string };

/** Agent settings of a run, as asked (`requested`), as sent to the engine (`resolved`) and as the engine said (`observed`). */
export type RunSettingValues = { agent?: string; model?: string; effort?: string; context?: string; fast?: boolean | string };
export type RunSettings = { requested?: RunSettingValues | null; resolved?: RunSettingValues | null; observed?: RunSettingValues | null };

/** A queued message of an agent session, in the order it will run. */
export type QueuedRun = { jobId: string; title: string; prompt: string; position: number };
/**
 * The agent session a run card belongs to (`data.session`), kept current by Ensemble. `agent` is the
 * name shown ("Claude Code") and `agentId` the agent's id ("claude-code"); cards from before
 * `agentId` carry the id in `agent`.
 */
/** A run card's `data.session`: `nodeId` is the node that manages the session (it can be handed over). */
export type RunSession = { id: string; nodeId?: string | null; status: string; agent?: string | null; agentId?: string | null; model?: string | null; computer?: string | null; folder?: string | null; queue: QueuedRun[] };
/** `GET /api/node/sessions/:id`. Here `agent` is the agent's id and `agentName` the name shown: the other way round from a card's `data.session`. */
export type SessionDetail = {
  id: string;
  /** The node that manages the session now; null when none does (started in the Hub or the CLI). */
  nodeId: string | null;
  status: string;
  agent: string | null;
  agentName?: string | null;
  model: string | null;
  computer: string | null;
  folder: string | null;
  running: { jobId: string; title: string; prompt: string } | null;
  queue: QueuedRun[];
  runs?: SessionRunRow[];
};
/** One of a session's recent runs, newest first, as `GET /api/node/sessions/:id` lists them. */
export type SessionRunRow = {
  jobId: string;
  title: string;
  prompt: string | null;
  status: string;
  position: number | null;
  summary: string | null;
  error?: string | null;
  settings?: RunSettings | null;
  /** Its run card, when it has one in Node: the message and the conversation it is in. */
  messageId: string | null;
  roomId?: string | null;
  createdAt: string;
  finishedAt: string | null;
};
/**
 * One of the owner's agent sessions (`GET /api/node/sessions`), most recently active first: `agent` is
 * its id and `agentName` its name; `nodeId` the node that manages it, null when none does (a session
 * started in the Hub or the CLI); `title` its first task and `latestTask` its newest.
 */
export type SessionSummary = {
  id: string;
  nodeId: string | null;
  /** Its newest run card in Node; null for a session from the Hub or the CLI that has none. */
  card?: { messageId: string | null; roomId: string | null } | null;
  status: string;
  agent: string;
  agentName: string;
  model: string | null;
  computer: string | null;
  folder: string;
  title: string;
  latestTask: string;
  summary: string;
  runs: number;
  /** Sessions this one started (sub-agents, child threads) that Ensemble recorded: deleted with it. */
  children?: number;
  lastActiveAt: string;
  deletion?: { state: "pending" | "deleted"; error?: string; until?: number } | null;
  usedBy?: Array<{ node: { id: string; name: string; slug: string }; room: { id: string; title: string; kind: string } | null }>;
  files?: import("./original-files").OriginalEntry[];
};
/** `POST /api/node/sessions/:id/control`. replace: stop the run and the queue, then send this. */
export type SessionAction = { action: "queue" | "steer" | "replace" | "stop"; prompt?: string; title?: string; queued?: "keep" | "drop" };

/** A file a run attached as evidence (`data.evidence` on a run card), read with `GET /api/node/evidence/:id`. */
export type EvidenceItem = {
  id: string;
  kind: string;
  name: string;
  mime: string;
  size?: number | null;
  caption?: string | null;
  requirementId?: string | null;
  createdAt?: string | null;
  /** Kept on the computer that made it (evidence upload is off there): listed, never opened here. */
  local?: boolean;
  /** Held for its owner's preview (a secret on screen, a desktop app's window, a site they see first): never shown inline. */
  held?: boolean;
  holdReason?: string | null;
  /** A video's poster image, its own evidence id. */
  poster?: string;
  /** What capture measured. */
  width?: number;
  height?: number;
  durationMs?: number;
};
/** Evidence a message shows (`data.media`: node replies, plan reports, approved drafts, shared messages). A video names its poster (`posterId`). */
export type MediaItem = { evidenceId: string; kind: string; name: string; mime: string; caption?: string | null; size?: number | null; posterId?: string; width?: number; height?: number; durationMs?: number };
/** A run's evidence or a node's own captures as Ensemble lists them (`GET /api/node/evidence?jobId=|nodeId=`, a run card's `data.evidence`). */
export type CardEvidence = {
  id: string;
  kind: string;
  name: string;
  mime: string;
  size: number;
  caption?: string;
  requirementId?: string;
  createdAt: string;
  local?: true;
  held?: true;
  holdReason?: string;
  poster?: string;
  preview?: string;
  width?: number;
  height?: number;
  durationMs?: number;
};

/** The latest picture of a run's browser tab (`GET /api/node/live/:jobId`), or why there is none. */
export type LiveFrame = {
  /** The picture as a data URL; null when the view is paused or there is none. */
  image: string | null;
  at: string | null;
  /** The computer's tab it shows (`t3`): a takeover controls that tab. */
  tab: string | null;
  url: string | null;
  title: string | null;
  width: number | null;
  height: number | null;
  /** `sensitive` (a sign-in), `controlled` (you are taking it over), `private_site` or `secret_on_screen`. */
  paused: string | null;
};

/** `refs`: the records the call's result names (Ensemble's AssistantRef): ids for links, titles to show. */
export type ToolChip = { id: string; name: string; state?: string; summary: string | null; href: string | null; refs?: EntityRef[] };
export type HeldCall = { callId: string; name: string; summary: string; input: Record<string, unknown> };

/** A file on a message (`data.files`): a reference to a Document in the sender's Ensemble Files. */
export type MessageFile = { id: string; name: string; kind: string; size: number };

/** Ensemble's Files (`GET /api/documents`, `POST /api/documents`), the fields Node reads. */
export type FileRecord = { id: string; filename: string; mediaType?: string; kind: string; byteSize: number; textStatus: string; createdAt: string };
/** Hosted accounts have caps (null: none); `maxFileBytes` is the largest single file this server keeps. */
export type FileUsage = { count: number; bytes: number; maxCount: number | null; maxBytes: number | null; maxFileBytes: number };

export type Message = {
  id: string;
  roomId: string;
  seq: number;
  authorKind: "human" | "node" | "system";
  authorAccountId: string;
  authorNodeId: string | null;
  kind: MessageKind;
  body: string;
  /** `files` on a person's message; `replyTo`, `tools`, `reactions`, card fields and more by kind. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: Record<string, any> & { files?: MessageFile[]; replyTo?: ReplyTo; fileQuotes?: FileQuote[] };
  private: boolean;
  mentions: Array<{ kind: "human" | "node"; id: string }>;
  rootMessageId: string | null;
  clientId: string | null;
  /** A card shown inside this plan's card, not in the timeline. */
  planId?: string | null;
  createdAt: string;
  /** Set while a message this tab sent is on its way. */
  sending?: boolean;
  failed?: string;
};

/** A request to join a room, as its creator sees it. */
export type RoomInvite = {
  id: string;
  name: string;
  email: string | null;
  status: "pending" | "accepted" | "declined";
  createdAt: string;
  respondedAt: string | null;
  askAgainAfter: string | null;
};

/** dm: me and one node. crew: me and nodes I pick. room: other people too, each with their own nodes. */
/** task: a helper's room, where a node briefs a temporary helper; its owner reads it but does not write. */
export type RoomKind = "dm" | "crew" | "room" | "task";

export type Room = {
  id: string;
  kind: RoomKind;
  title: string;
  createdBy: string;
  lastSeq: number;
  lastMessageAt: string | null;
  leadNodeIds: string[];
  pinned: string[];
  /** Only for the room's creator. */
  invites: RoomInvite[];
  members: Member[];
  unread?: number;
  readSeq?: number;
  /** A room with other people: each tab's own unread and read marker (`readSeq` is the Room's), and the space that holds its work. */
  unreadRoom?: number;
  unreadCrew?: number;
  readSeqCrew?: number;
  spaceId?: string | null;
  last?: Message | null;
  /**
   * A helper's task room: whose helper it is and where its parent was asked (`helper`, from Ensemble's
   * room view; `originPrivate` when it was asked privately). Older servers sent neither; the fields at
   * the top level and in `settings` are read too.
   */
  originRoomId?: string | null;
  originMessageId?: string | null;
  helper?: { parentNodeId?: string | null; helperNodeId?: string | null; originRoomId?: string | null; originMessageId?: string | null; originPrivate?: boolean; planId?: string | null } | null;
  settings?: Record<string, unknown> | null;
  /** A crew's or a room's group mode, from a server that has them: how a message that names several nodes is answered. */
  mode?: GroupMode;
};

/** coordinated: one node answers, the lead hands parts out. independent: each node named answers on its own, then one brings the answers together. */
export type GroupMode = "coordinated" | "independent";

export type Computer = { id: string; name: string; platform: string; online: boolean; lastSeenAt: string | null };
export type Credits = { available: boolean; limit: number; used: number; remaining: number; resetsAt: string; paused: boolean } | null;

/** One of the owner's Roles in Ensemble (Skills › Roles): the one set of roles nodes, crews and Ensemble's teams share. */
export type NodeRole = {
  id: string;
  name: string;
  summary: string;
  /** Ensemble's lead role (the Orchestrator): a crew's lead takes it. */
  leads: boolean;
  templateId: string | null;
  /** What a node with no instructions of its own works by. */
  instructions: string;
  agent: string | null;
  model: string | null;
  effort: string | null;
  skillCount: number;
};

export type NodeTemplate = { id: string; name: string; slug: string; role: string; summary: string; avatar: Avatar; charter: string; hidden?: boolean };
export type CrewTemplate = { id: string; title: string; summary: string; nodes: string[]; lead: string };
/**
 * A model a node can use: included with Ensemble (credits), on the account's own API keys, or an AI
 * plan on a paired computer.
 */
export type ModelOption = {
  provider: string;
  model: string;
  /** Name and version: "GPT-6 Luna (2026-09-22)"; the agent's label for AI plans. */
  label: string;
  group?: "included" | "keys" | "plans";
  vendor?: string;
  role?: "everyday" | "step-up";
  /** A typical turn's credits relative to the 1× model, as on the Hub's cost badge. */
  relativeCost?: number;
  /** Plans only: the computer the agent was found on. */
  computer?: string;
  default: boolean;
};

export type ModelList = { default: string; options: ModelOption[]; problems?: string[] };

/** A request to join a room, waiting for my answer. */
export type IncomingInvite = { id: string; room: { id: string; title: string; people: number }; from: { name: string; email: string | null }; createdAt: string };

export type Limits = { roomPeople: number; nodesPerPerson: number; crewNodes: number; pins: number; reactions: string[]; declineBlockDays: number };

export type SearchResult = { message: Message; room: { id: string; title: string; kind: RoomKind } };

export type ReplyTo = { id: string; seq: number; authorKind: Message["authorKind"]; handle: string | null; excerpt: string };

export type Bootstrap = {
  me: { id: string; name: string | null; email: string; verified: boolean };
  nodes: NodeFull[];
  rooms: Room[];
  computers: Computer[];
  credits: Credits;
  models: ModelList;
  invites: IncomingInvite[];
  limits: Limits;
  templates: { nodes: NodeTemplate[]; crews: CrewTemplate[] };
  /** The owner's Roles in Ensemble. Missing from an Ensemble older than one set of roles. */
  roles?: NodeRole[];
};

export type Run = {
  id: string;
  nodeId: string;
  roomId: string;
  messageId: string | null;
  jobId: string;
  taskId: string;
  title: string;
  status: string;
  progress: string | null;
  summary: string | null;
  computer: string | null;
  createdAt: string;
};

export type Turn = { id: string; nodeId: string; roomId: string | null; reason: string; status: string; model: string | null; credits: number | null; error: string | null; private: boolean; createdAt: string; finishedAt: string | null };

export type RoutineTrigger = "schedule" | "event" | "webhook";
/** always: the node posts the result; needed: only when something failed, changed or needs the owner; never: it is only listed with the routine. */
export type RoutineNotify = "always" | "needed" | "never";
/** What an event routine watches: tasks or pages changing in a space (`space`: its id, `spaceName` its name; the owner's own when left out), gathered over `windowSeconds`. */
export type RoutineEvent = { on: "task" | "page"; actions?: string[]; space?: string; spaceName?: string | null; windowSeconds: number };

/**
 * One occurrence of a routine (Ensemble's `node_routine_runs`): `missionId` is the plan card it
 * started (`GET /api/node/messages/:missionId`), `missionStatus` that mission's status, `items` how
 * many changes or webhook calls it gathered.
 */
export type RoutineRun = {
  id: string;
  trigger: RoutineTrigger | "manual";
  status: "pending" | "starting" | "started" | "skipped" | "failed";
  missionId: string | null;
  missionStatus: string | null;
  error: string | null;
  dueAt: string;
  startedAt: string | null;
  createdAt: string;
  items: number;
};

/**
 * Work a node does by itself (`GET /api/node/routines`, Ensemble docs/35 §6.5): an instruction it does
 * as its own work (`action: "prompt"`) or a saved plan its nodes run (`action: "plan"`). `when` is
 * Ensemble's own words for its trigger; `runs` the newest five.
 */
export type Routine = {
  id: string;
  title: string;
  nodeId: string;
  roomId: string;
  action: "prompt" | "plan";
  instruction: string | null;
  template: unknown | null;
  trigger: RoutineTrigger;
  cron: string | null;
  timezone: string;
  event: RoutineEvent | null;
  webhook: { path: string; hasToken: boolean } | null;
  notify: RoutineNotify;
  status: "active" | "paused";
  when: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
  runs: RoutineRun[];
};

/** A board task blocked or waiting for an approval (`waitingTasks` in `GET /api/node/activity`). */
export type WaitingTask = { id: string; title: string; status: "blocked" | "waiting_approval"; updatedAt: string };

export type Activity = { approvals: Message[]; runs: Run[]; turns: Turn[]; computers: Computer[]; credits: Credits; waitingTasks?: WaitingTask[] };

export type AuthStatus = {
  providers: Array<"google" | "github" | "microsoft">;
  signup: string;
  emailConfigured: boolean;
  emailSignupAvailable: boolean;
  turnstileSiteKey: string | null;
};

/** Ensemble's paired computers (`GET /api/devices`). */
export type Device = {
  id: string;
  name: string;
  platform: string;
  appVersion: string | null;
  /** Labels of the folders the computer shares with Ensemble. */
  folders: string[];
  online: boolean;
  lastSeenAt: string | null;
  revokedAt: string | null;
  /** The key Ensemble encrypts secrets for, pinned when the computer was paired (docs/35 §8.7). Absent: too old for end-to-end encryption. */
  sealKey?: { kid: string; fingerprint: string } | null;
  /** The computer now reports a different key: nothing is sent to it until it is paired again. */
  sealKeyMismatch?: boolean;
  /** What the computer reported on its last heartbeat; `browser` 1 and `capture` say it can browse and capture (docs/25 §10.3). */
  capabilities?: DeviceCapabilities | null;
};

/** What a computer can capture, as it reports it: a Chromium for Ensemble, the video format, each target and whether setup would add more. */
export type CaptureSummary = {
  browser: boolean;
  video: "mp4" | "webm" | null;
  targets: Record<string, { screenshot: boolean; video: boolean; reason?: string }>;
  setup: boolean;
};
/**
 * `takeover` 1: it shows a tab of its browser here for the owner to control; `logins` 1: it hands sign-ins
 * to the owner. 2 for both: sign-ins and human checks in a clean browser it sees through by itself, with
 * the page's details on each frame and codes asked on the card.
 */
export type DeviceCapabilities = { browser?: number; capture?: CaptureSummary | null; takeover?: number; logins?: number; desktop?: number; desktopReadiness?: DesktopReadiness | null; [key: string]: unknown };

/**
 * Whether desktop apps can be used on a computer (Ensemble docs/25 §11.8): the owner's screen (`ready`, its
 * session, whether screen sharing was allowed before, the video format) and the agent's own private screen.
 * Null when the computer could not tell in time.
 */
export type DesktopReadiness = {
  ready: boolean;
  session?: "wayland" | "x11" | "none";
  consent?: "remembered" | "ask";
  recorder?: "mp4" | "webm" | null;
  reason?: string;
  agentScreen?: { ready: boolean; version?: string | null; reason?: string } | null;
};

/** Ensemble's run approval (`GET /api/approvals`); `jobId` when Ensemble names the job too. */
export type ApprovalRecord = { id: string; runId: string; jobId?: string | null; taskId: string | null; kind: string; title: string; preview: unknown; decision: string | null; requestedAt: string };

/** A question from an agent or a tool (`GET /api/decisions`): pending, or with its answer (`?status=recent`). */
export type AgentDecision = {
  id: string;
  source: "cursor" | "claude" | "copilot" | "codex" | "ensemble" | "other";
  /** "permission" or "question" for a run's own cards; an editor hook's event name otherwise. */
  event: string;
  toolName: string;
  title: string;
  detail: {
    command?: string | null;
    server?: string | null;
    options?: string[];
    /** A question also takes an answer of the person's own words. */
    allowCustom?: boolean;
    taskId?: string;
    taskTitle?: string;
    /** The computer job that asked (a run's own cards). */
    jobId?: string;
    deviceId?: string | null;
    deviceName?: string | null;
    tier?: "ordinary" | "run_branch_push" | "high_risk";
    confirm?: boolean;
    recommended?: string | null;
    header?: string | null;
  } | null;
  cwd: string | null;
  sessionId?: string | null;
  canAnswer?: boolean;
  status: "pending" | "decided" | "expired" | "settled";
  /** Once answered: allow or deny, its scope, and the option picked or words typed. */
  decision?: "allow" | "deny" | null;
  scope?: string | null;
  reason?: string | null;
  decidedAt?: string | null;
  requestedAt: string;
  expiresAt: string;
};

/** What `POST /api/decisions/:id/decide` takes. A question's answer is `reason`. */
export type DecisionBody = { decision: "allow" | "deny"; scope: "once" | "session"; reason?: string; confirmed?: true };

/** A computer job behind a run card (`GET /api/agent/jobs/:id`, the fields Node reads). */
export type AgentJob = {
  id: string;
  taskId: string;
  title: string;
  kind: string;
  status: string;
  /** For a coding run, the engine (claude-code, codex, cursor-agent, copilot-cli, …); else the model's provider. */
  provider: string | null;
  model: string;
  /** The model that answered, when the engine said. */
  modelUsed: string | null;
  reasoningEffort: string | null;
  contextTier?: string | null;
  progress: string | null;
  summary: string | null;
  error: string | null;
  turns: number;
  toolCalls: number;
  runId: string | null;
  /** Only for the person whose computer runs it. */
  deviceId?: string | null;
  deviceName: string | null;
  /** True when the run is on my computer: only then may I stop it. */
  yours: boolean;
  folder: string;
  branch: string;
  files: Array<{ path: string; added: number; removed: number }>;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

/** One of the job's milestones (`events`, the last 150). */
export type JobEvent = { id: string; kind: string; data: Record<string, unknown> | null; at: string };

export type JobDetail = { job: AgentJob; log: string; events: JobEvent[] };

/** One tool call in a run step, as the engine trace stores it (previews, never whole files). */
export type RunToolCall = { id?: string; name: string; args?: string; ok?: boolean; output?: string; ms?: number; engine?: string; summary?: string };

/** One step of a run's trace (`GET /api/runs/:id`): a tool call, thinking, a message, or the result. */
export type RunStep = {
  index: number;
  title: string;
  status: "pending" | "running" | "done" | "failed" | "needs_approval" | "skipped";
  output: string | null;
  toolCalls: RunToolCall[] | null;
  reasoning: string | null;
  model: string | null;
  tokensIn: number | null;
  tokensOut: number | null;
  startedAt: string | null;
  endedAt: string | null;
  error: string | null;
};

/** Ensemble's connector store with this account's state (`GET /api/connectors/catalog`). */
export type ConnectorEntry = {
  id: string;
  logo: string;
  name: string;
  vendor: string;
  category: string;
  featured: boolean;
  tagline: string;
  auth: readonly string[];
  provider?: string;
  products?: ReadonlyArray<{ id: string; name: string }>;
  reads: readonly string[];
  writes: readonly string[];
  mcp?: { open?: boolean };
  status: "ready" | "soon";
  state: {
    connected: boolean;
    account: string | null;
    appReady: boolean;
    needsConsent?: string[];
    products: Record<string, boolean>;
    sources: Record<string, { enabled: boolean; lastSyncAt: string | null; lastError: string | null }>;
    mcp?: { status: "pending" | "connected" | "error" | "disabled"; toolCount: number; lastError: string | null; auth?: string; account?: string | null };
  };
};

/** A remote MCP server connected in Ensemble (`GET /api/mcp-connections`). */
export type McpConnection = {
  id: string;
  serverId: string | null;
  name: string;
  url: string;
  status: "pending" | "connected" | "error" | "disabled";
  account?: string | null;
  toolCount: number;
  lastError: string | null;
};

export type Me = {
  user: { id: string; email: string; name: string | null; emailVerified?: boolean };
  verificationRequired: boolean;
};

// ── Rooms with other people (rooms v2, Ensemble docs/35 §12) ─────────────────────────────────────

export type Presence = "online" | "away" | "offline";
export type StatusDetail = "nothing" | "titles" | "details";

/** A person's status card in a room, as the reader may see it (`GET /api/node/rooms/:id/status`, and `@leads status`). */
export type StatusCard = {
  accountId: string;
  name: string;
  handle: string;
  lead: { nodeId: string; handle: string; name: string } | null;
  presence: Presence;
  away: { until: string | null; note: string | null } | null;
  detail: StatusDetail;
  /** They ask to be asked before their status is shared: presence only. */
  asks: boolean;
  missions: Array<{ title: string; status: string; requirements?: Array<{ text: string; status: string }>; steps?: { done: number; total: number } }>;
  tasks: Array<{ title: string; status: string; due?: string | null }>;
};

export type PeerKind = "question" | "share" | "review" | "work";
/** How accepted or started work on a task of the room's board runs: in my own space with a shared result, or in the room's space. */
export type WorkMode = "private" | "shared";
export type RequestStatus = "open" | "answered" | "awaiting_owner" | "approved" | "declined" | "done" | "cancelled";

/** What a person's lead may do for others in a room without asking (their own choices, §12.5). */
export type TrustSettings = {
  status: "answer" | "ask";
  statusDetail: StatusDetail;
  shareSpaceArtefacts: "answer" | "ask";
  shareOther: "ask" | "never";
  workRequests: "ask" | "accept";
  acceptKinds: PeerKind[];
  freeFormAnswers: "allow" | "ask";
};

/** `GET/PUT /api/node/rooms/:id/trust`: my settings for everyone, each other person's own (overrides and what applies), and my monthly budget. */
export type TrustView = {
  defaults: TrustSettings;
  everyone: TrustSettings;
  people: Array<{ accountId: string; name: string; handle: string; overrides: Partial<TrustSettings> | null; effective: TrustSettings }>;
  budget: { credits: number | null; usedThisMonth: number };
};

/** An item I marked shareable in a room: my lead may read it out there (`GET/PUT /api/node/rooms/:id/shareable`). */
export type ShareableItem = { kind: "page" | "task" | "file"; id: string; spaceId: string; title: string; addedAt: string };

export type RequestPerson = { accountId: string; name: string; handle: string | null };
/** A request's reference: a record, a file, a link or a message it is about. */
export type RequestRef = { kind: "task" | "page" | "file" | "link" | "message"; id?: string; title: string; url?: string };
export type RequestCandidate = { repo?: string; commit?: string; url?: string };

/** A peer request as I may see it (`GET /api/node/rooms/:id/requests`); its target also sees their own card and the mission. */
export type PeerRequest = {
  id: string;
  roomId: string;
  kind: PeerKind;
  status: RequestStatus;
  text: string;
  refs: RequestRef[] | null;
  candidate: RequestCandidate | null;
  from: RequestPerson & { nodeId: string | null; nodeHandle: string | null };
  to: RequestPerson & { leadNodeId: string | null; leadHandle: string | null };
  /** The public answer: a message in the room, linked, never copied. */
  answerMessageId?: string | null;
  /** A decline note, for the two people only. */
  answer?: string | null;
  /** For the person asked only: their own words for their lead, and how the work went. */
  brief?: string | null;
  outcome?: string | null;
  requirements?: Array<{ text: string; status: string }>;
  cardId: string | null;
  ownerCardId?: string | null;
  missionId?: string | null;
  /** A work request between editors of the room's space is a proposed task there; a review may point at the requester's task. */
  taskId?: string | null;
  mode?: WorkMode | null;
  createdAt: string;
  updatedAt: string;
  decidedAt: string | null;
};

export type SpaceRole = "owner" | "editor" | "viewer";

/** The space that holds a room's work, as one person sees it (`GET /api/node/rooms/:id/space`), with their offer to join it. */
export type RoomSpaceView = {
  space: { id: string; name: string | null; ownerId: string | null; ownerName: string | null; role: SpaceRole | null } | null;
  offer: { messageId: string; status: "pending" | "joined" | "declined" | "expired" | string } | null;
};

export type BoardPerson = { accountId: string; name: string };
/** A node on the room's board: its name, and its handle in the room (null once it left). */
export type BoardNode = { id: string; name: string | null; handle?: string | null };
/** Who asked for a task: the person, and the node that relayed it. The digest uses the same shape. */
export type BoardRequester = BoardPerson & { node: BoardNode | null };
/** A task of the room's board (`GET /api/node/rooms/:id/board`): who it is with, who asked for it, which node made it for whom. */
export type BoardTask = {
  id: string;
  title: string;
  status: string;
  priority: string | null;
  due: string | null;
  assignee: BoardPerson | null;
  requestedBy: BoardRequester | null;
  peerRequestId: string | null;
  madeBy: { node: BoardNode; for: BoardPerson | null } | null;
  /** My own plan for it, the newest (only I see mine): its card in My crew. */
  plan?: { id: string; status: string } | null;
  updatedAt: string;
};
export type RoomBoard = { space: { id: string; name: string | null; role: SpaceRole | null } | null; tasks: BoardTask[] };

export type PageRole = "contract" | "decisions" | "watched";
/** A page of the room's space the room follows (`GET /api/node/rooms/:id/pages`). */
export type RoomPage = { pageId: string; taskId: string | null; title: string; role: PageRole; watchers: number; watching: boolean; updatedAt: string };

/** A decision logged from the room (`GET /api/node/rooms/:id/decisions`), newest first. */
export type RoomDecision = {
  id: string;
  text: string;
  messageId: string;
  pageId: string;
  saidBy: BoardPerson;
  loggedBy: BoardPerson;
  supersedesId: string | null;
  replaced: boolean;
  at: string;
};

/** The room's steward: one person's node, acting for whoever names it, only when asked. */
export type RoomSteward = { nodeId: string; sponsorId: string; since: string };

/** My own preferences for a room: whether my finished tasks move to Done by themselves. */
export type RoomPrefs = { closeTasks: "auto" | "me" };

/** What I could mark shareable, or give a role, in a room: my space and the room's linked space. */
export type ShareCandidates = {
  spaces: Array<{ id: string; name: string; role: SpaceRole | string; linked: boolean }>;
  items: Array<{ kind: "page" | "task" | "file"; id: string; title: string; spaceId: string; spaceName: string; updatedAt: string; shared: boolean }>;
};

/** A space of mine (`GET /api/spaces`): the ones I own can hold a room's work. */
export type OwnSpace = { id: string; name: string; primary: boolean };

/**
 * A node's memory as its owner's list has it (`GET /api/node/nodes/:id/memory`, Ensemble docs/35 §5.6).
 * The fields after `createdAt` come from a server with memory scopes; an older one sends the words only.
 * `ownerWide`: about the owner, read by all their nodes; `supersededById`: a newer revision replaced it.
 */
export type NodeMemory = {
  id: string;
  content: string;
  createdAt: string;
  key?: string | null;
  scope?: "owner" | "node" | "room" | "project";
  scopeId?: string | null;
  scopeTitle?: string | null;
  ownerWide?: boolean;
  pinned?: boolean;
  archived?: boolean;
  archivedAt?: string | null;
  supersededById?: string | null;
  source?: "node" | "owner";
  authorNodeId?: string | null;
  updatedAt?: string;
  lastUsedAt?: string | null;
};

/** How a node turn ended (`node_turns.outcome`, Ensemble docs/35 §5.7), or where it is while it waits or runs. */
export type TurnOutcome = "queued" | "running" | "waiting_approval" | "done" | "failed" | "parked" | "coalesced" | "skipped" | "retry" | "cancelled";
/** How a reply says its work ended, as its trace's report reads it. */
export type ReplyOutcome = "done" | "partial" | "blocked" | "failed" | "stopped" | "uncertain";
/** Where a turn ran: Ensemble's loop or the owner's agent, who pays for the model, where its tools act, who keeps the conversation. */
export type TurnPlacement = { loop?: "ensemble-api" | "subscription-cli"; inference?: "included" | "owner-key" | "local" | "owner-subscription"; toolsAt?: string | null; conversation?: "ensemble" | "agent-app" };

/** One part of a turn's instructions and its size. */
export type TraceSection = { name: string; tier: string; chars: number; tokens: number };
/** A part left out to fit its tier's budget. */
export type TraceDropped = { name: string; tier: string; reason?: string; tokens: number; items?: number };
/** One of Ensemble's tool calls: how long it ran, the size of its whole result and of what the model was told. */
export type TraceCall = { kind?: undefined; name: string; ms: number; state: string; resultChars: number; shownChars: number; offloaded?: boolean; readOnly?: boolean };
/**
 * One of the agent's own calls on the owner's AI plan (its shell, files, web): how long it ran, the characters
 * of its input and output, and how Ensemble answered it (`asked`: the owner allowed it on a card).
 */
export type TraceOwnCall = { kind: "own"; name: string; ms: number | null; state: "ok" | "failed" | string; inChars: number | "unknown"; outChars: number | "unknown"; verdict: "allowed" | "asked" | "refused" | "unknown" | string };
/**
 * The skills, memories and workspace items the instructions chose, with their scores. A newer server keeps
 * ids, kinds, scores and reasons only: a skill as `skill` (an owner's skill by its id), no words searched,
 * no titles and no memory keys.
 */
export type TraceSelected = {
  config?: { version?: string; hash?: string };
  terms?: string[];
  skills?: Array<{ name?: string; skill?: string; source?: string; score?: number; why?: string[] }>;
  inline?: { name?: string; skill?: string; source?: string; chars?: number; cut?: boolean } | null;
  memories?: Array<{ id: string; scope?: string; key?: string | null; pinned?: boolean; rank?: number; why?: string }>;
  context?: Array<{ group?: string; kind?: string; id: string; title?: string; score?: number | null; why?: string[] }>;
  left?: { memories?: number; context?: number };
};
/** The answer check: what it checked, each round that sent the reply back (or passed it), and whether the last reply passed. */
export type TraceVerification = { checks?: string[]; rounds?: Array<{ round: number; problems: string | null }>; passed?: boolean | null };
/** A conversation turn's report: how it ended, what it posted, the files that reached the owner, what is left. */
export type TraceReplyReport = {
  kind: "reply";
  outcome?: ReplyOutcome;
  stated?: ReplyOutcome;
  chars?: number;
  held?: number;
  messages?: Array<{ id: string; kind: string; type?: string }>;
  artifacts?: Array<{ id: string; kind: string; to: "chat" | "files" }>;
  remaining?: string;
  verified?: boolean | null;
  emptyReply?: boolean;
  falseClaims?: number;
};
/** A plan step's report (its `node_step_report` call), or that it sent none. */
export type TraceStepReport = { kind: "step"; reported?: boolean; tool?: string; outcome?: string; checks?: number; passed?: number; evidence?: number; blockedBy?: string; summary?: string };

/** A turn's trace (`node_turn_traces`): sizes, names, timings and models, never what anyone wrote or what a tool returned. */
export type TurnTraceRecord = {
  nodeId: string;
  createdAt: string;
  instructionVersion: string | null;
  instructionHash: string | null;
  sections: { hashes?: Record<string, string>; list?: TraceSection[]; dropped?: TraceDropped[] } | null;
  toolSchemaHash: string | null;
  toolCount: number | null;
  modelRequested: string | null;
  modelSent: string | null;
  modelReported: string | null;
  provider: string | null;
  effort: string | null;
  placement: TurnPlacement | null;
  tokensIn: number | null;
  tokensOut: number | null;
  credits: number | null;
  costUsd: number | null;
  calls: Array<TraceCall | TraceOwnCall>;
  selected: TraceSelected | null;
  verification: TraceVerification | null;
  report: TraceReplyReport | TraceStepReport | null;
  /** How the loop ran: Ensemble's (`kind: "ensemble"`) or the owner's agent (`kind: "subscription"`). */
  loop: Record<string, unknown> | null;
  error: string | null;
};
/** One decision Node made about a turn (`node_decisions`): routing and, later, skills, memory, context, sessions, models. */
export type TraceDecision = {
  id: string;
  kind: string;
  nodeId: string | null;
  turnId: string | null;
  configVersion: string;
  inputs: Record<string, unknown>;
  scores: unknown;
  choice: Record<string, unknown>;
  ambiguous: boolean;
  createdAt: string;
};
/** The turn itself, as the trace route has it. */
export type TurnRecord = {
  id: string;
  nodeId: string;
  roomId: string | null;
  reason: string;
  private: boolean;
  lane: string | null;
  audience: string;
  triggerMessageId: string | null;
  planId: string | null;
  planStep: string | null;
  attempt: number;
  originTurnId: string | null;
  status: string;
  outcome: TurnOutcome | string | null;
  placement: TurnPlacement | null;
  model: string | null;
  credits: number | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
};
/** `GET /api/node/turns/:turnId/trace`, for the node's owner only: the turn, its trace (null while it runs) and the decisions about it. */
export type TurnTraceView = { turn: TurnRecord; trace: TurnTraceRecord | null; decisions: TraceDecision[] };
