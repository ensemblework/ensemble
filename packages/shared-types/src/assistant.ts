import { z } from "zod";
import { ToolsOff } from "./tools-off.js";
import { AutonomyLevel } from "./enums.js";
import { CODE_ENGINES, ContextTier } from "./subscriptions.js";
import { CloudPlace } from "./cloud-runs.js";
import { TeamChoice } from "./skills.js";

export const AssistantToolArea = z.enum(["tasks", "projects", "context", "skills", "reminders", "runs", "apps"]);
export type AssistantToolArea = z.infer<typeof AssistantToolArea>;

/**
 * Areas inside Ensemble the assistant may change. "apps" (connected apps such as
 * Google Calendar or a remote MCP server) is not listed here: it has its own
 * switch, assistant.connectedAppWrites, and every app write waits for Apply.
 */
export const ASSISTANT_WRITE_AREAS: readonly AssistantToolArea[] = AssistantToolArea.options.filter((area) => area !== "apps");

export const AssistantToolInfo = z.object({
  name: z.string(),
  area: AssistantToolArea,
  description: z.string(),
  isWrite: z.boolean(),
  risk: z.enum(["low", "medium", "high"]),
  undoable: z.boolean(),
});
export type AssistantToolInfo = z.infer<typeof AssistantToolInfo>;

export const AssistantPageContext = z.object({
  path: z.string(),
  label: z.string().optional(),
  taskId: z.string().optional(),
  projectId: z.string().optional(),
  meetingId: z.string().max(64).optional(),
  selection: z.string().max(2000).optional(),
  surface: z.object({
    kind: z.enum(["desk", "board", "context", "widgets"]),
    tab: z.string().max(40).optional(),
    filters: z.record(z.union([z.string().max(200), z.number(), z.boolean(), z.null()])).optional(),
    selectedIds: z.array(z.string().uuid()).max(100).optional(),
    visibleIds: z.array(z.string().uuid()).max(100).optional(),
    tiles: z.array(z.object({ key: z.string().max(100), title: z.string().max(200).optional(), c: z.number().int().min(1).max(12), r: z.number().int().min(1).max(8) })).max(100).optional(),
  }).optional(),
});
export type AssistantPageContext = z.infer<typeof AssistantPageContext>;

export const AssistantToolCallState = z.enum(["ok", "failed", "awaiting_approval", "applying"]);
export type AssistantToolCallState = z.infer<typeof AssistantToolCallState>;

/**
 * A workspace record an assistant reply or tool result names: its id for links and later calls,
 * and the title shown instead of the id. `kind` is a mention kind, or `page`, `meeting` or `reminder`.
 */
export const AssistantRef = z.object({
  kind: z.string().max(20),
  id: z.string().max(200),
  label: z.string().max(200),
  /** A short qualifier (email, due date, status) that tells two records with one title apart. */
  detail: z.string().max(80).optional(),
});
export type AssistantRef = z.infer<typeof AssistantRef>;

/** The most characters a held call's picture keeps (`AssistantToolCall.picture`). */
export const PICTURE_MAX = 96_000;

export const AssistantToolCall = z.object({
  id: z.string(),
  name: z.string(),
  area: AssistantToolArea.optional(),
  arguments: z.unknown().optional(),
  input: z.record(z.unknown()).optional(),
  summary: z.string().optional(),
  state: AssistantToolCallState.optional(),
  isWrite: z.boolean().optional(),
  durationMs: z.number().optional(),
  href: z.string().optional(),
  undoEntryId: z.string().optional(),
  error: z.string().optional(),
  /** Records the result names, so a reply can show their titles and link to them instead of printing ids. */
  refs: z.array(AssistantRef).optional(),
  /** The space the call acted in, when a turn reaches more than one (an Ensemble Node acting for its owner). */
  space: z.object({ id: z.string(), name: z.string() }).optional(),
  /**
   * A held write's picture of what it will do (SVG markup Ensemble drew: writing in the person's hand, a diagram),
   * shown beside `summary` while the call waits; dropped once it is applied or declined.
   */
  picture: z.string().max(PICTURE_MAX).optional(),
});
export type AssistantToolCall = z.infer<typeof AssistantToolCall>;

export const AssistantStreamFrame = z.discriminatedUnion("type", [
  z.object({ type: z.literal("status"), text: z.string() }),
  /** Records the model was shown before it answers (workspace snapshot, mentions, history), sent before any text. */
  z.object({ type: z.literal("refs"), refs: z.array(AssistantRef) }),
  z.object({ type: z.literal("tool"), call: AssistantToolCall }),
  z.object({ type: z.literal("pending"), call: AssistantToolCall, preview: z.string() }),
  z.object({ type: z.literal("delta"), text: z.string() }),
  z.object({ type: z.literal("done") }),
]);
export type AssistantStreamFrame = z.infer<typeof AssistantStreamFrame>;

export const EntityMentionKind = z.enum(["people", "project", "repo", "task", "deliverable", "skill", "diagram", "plot", "dataset", "file", "page", "meeting"]);
export type EntityMentionKind = z.infer<typeof EntityMentionKind>;

export const MentionKind = z.enum(["people", "project", "repo", "task", "deliverable", "skill", "diagram", "plot", "dataset", "file", "page", "meeting", "date"]);
export type MentionKind = z.infer<typeof MentionKind>;

export const AssistantWritePolicy = z.enum(["immediate", "preview", "needs-me"]);
export type AssistantWritePolicy = z.infer<typeof AssistantWritePolicy>;

export const ActAs = z.enum(["general", "student", "engineer", "teacher", "lawyer", "researcher", "manager", "aspirant", "maker"]);
export type ActAs = z.infer<typeof ActAs>;

export const AssistantSettings = z.object({
  allowedWriteAreas: z.array(AssistantToolArea).default([...ASSISTANT_WRITE_AREAS]),
  writePolicy: AssistantWritePolicy.default("immediate"),
  model: z.string().default("auto"),
  reasoningEffort: z.string().optional(),
  defaultTier: z.enum(["easy", "medium", "high", "max"]).default("medium"),
  /**
   * The tier an inline "Ask Ensemble" (@ensemble in a page, task, deliverable or meeting notes) runs on.
   * On an AI plan each page keeps one short-lived chat with the person's agent: later asks there continue
   * it, one at a time, and it is deleted 30 minutes after the last answer (hub-api assistant/ask-sessions.ts).
   */
  askTier: z.enum(["easy", "medium", "high", "max"]).default("medium"),
  /** One line about the person's work in the assistant's instructions, and suggested actions. Never a tone, permissions or tools. */
  actAs: ActAs.default("general"),
  /** Lets the assistant propose changes in connected apps (calendar events, documents, MCP tools). Each one still waits for Apply. */
  connectedAppWrites: z.boolean().default(true),
});
export type AssistantSettings = z.infer<typeof AssistantSettings>;

// ── appearance ─────────────────────────────────────────────────────────────

export const AppFont = z.enum(["system", "inter", "plex", "georgia", "mono"]);
export type AppFont = z.infer<typeof AppFont>;

export const AccentPreset = z.enum(["gold", "indigo", "tide", "ember", "rose", "brass", "orchid", "moss", "sky"]);
export type AccentPreset = z.infer<typeof AccentPreset>;

export const MotionTheme = z.enum(["expressive", "minimal-quiet", "minimal-dot"]).transform(() => "expressive" as const);
export type MotionTheme = z.infer<typeof MotionTheme>;

export const AppColorTheme = z.enum(["ensemble", "aubergine", "graphite", "lagoon", "aurora", "juniper", "blueprint"]);
export type AppColorTheme = z.infer<typeof AppColorTheme>;

/** The faint pattern behind the work area. `theme`: the color theme's own artwork (or none); `none`: plain. */
export const AppDoodle = z.enum(["theme", "none", "constellation", "orbits", "galaxy", "stardust", "ripples", "network", "contours", "waves", "weave", "dots", "circuits", "graph"]);
export type AppDoodle = z.infer<typeof AppDoodle>;

export const AppearanceSettings = z.object({
  theme: z.enum(["dark", "light", "system"]).default("dark"),
  colorTheme: AppColorTheme.default("ensemble"),
  doodle: AppDoodle.catch("theme").default("theme"),
  textScale: z.number().min(80).max(130).default(100),
  font: AppFont.default("system"),
  /** Legacy motion choices normalize to the single Expressive system. */
  motion: MotionTheme.default("expressive"),
  reduceMotion: z.boolean().default(false),
  sidebarAutoCollapse: z.boolean().default(false),
  pagesPanelSide: z.enum(["left", "right"]).default("left"),
  /** Ensemble's right-click menu; off, the browser's own menu shows everywhere. */
  contextMenu: z.boolean().default(true),
  /** Curated accent. Ignored while accentCustom is set. */
  accent: AccentPreset.default("gold"),
  /** User-picked #rrggbb. Null means the preset is in use. */
  accentCustom: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable()
    .default(null),
});
export type AppearanceSettings = z.infer<typeof AppearanceSettings>;

/** Code-space theme. Stored on the user, not the whole app. No database migration: settings are a JSON document. */
export const IdeThemeFavourite = z.object({
  id: z.string().min(1).max(240),
  label: z.string().min(1).max(80),
  kind: z.enum(["dark", "light", "hc"]),
  source: z.enum(["builtin", "openvsx", "import"]),
});
export type IdeThemeFavourite = z.infer<typeof IdeThemeFavourite>;

export const IdeThemeSettings = z.object({
  activeId: z.string().min(1).max(240).default("builtin:ensemble-default"),
  favourites: z.array(IdeThemeFavourite).max(3).default([]),
  /** Code's interface font and code font (hub-web `lib/code-fonts.ts`); an unknown one reads as the default. */
  font: z.string().max(40).default("geist"),
  codeFont: z.string().max(40).default("system"),
});
export type IdeThemeSettings = z.infer<typeof IdeThemeSettings>;

// ── models & orchestration ─────────────────────────────────────────────────

export const ModelProvider = z.enum([
  "openai",
  "anthropic",
  "google",
  "mistral",
  "kimi",
  "qwen",
  "copilot",
  "cursor",
  "ollama",
  "openrouter",
  // Models the operator hosts on Azure and pays for, metered in Ensemble credits (included.ts).
  "ensemble",
  // The person's own AI subscription, run by that vendor's agent on their paired computer (subscriptions.ts).
  "claude-code",
  "codex",
  "cursor-agent",
  "copilot-cli",
  "grok-cli",
  "opencode",
  "gemini-cli",
  "antigravity",
  "mistral-vibe",
  "qwen-code",
  "kimi-code",
  "mock",
]);
export type ModelProvider = z.infer<typeof ModelProvider>;

/** "default" sends no level. Which of the others a model takes is in model-efforts.ts. */
export const ReasoningEffort = z.enum(["default", "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]);
export type ReasoningEffort = z.infer<typeof ReasoningEffort>;

export const ModelTier = z.object({
  provider: ModelProvider.default("google"),
  model: z.string().default("gemini-3.5-flash-lite"),
  effort: ReasoningEffort.default("default"),
  /** The context window, for models that offer more than one (Copilot's long_context). Unset: the model's default. */
  context: ContextTier.optional(),
  /**
   * Tasks this tier's coding agent does run in that agent's own cloud (docs/43), when its vendor has one and a
   * computer here starts cloud runs; else on the computer. Chats and automations that use the model are unchanged.
   */
  cloud: z.boolean().optional(),
});
export type ModelTier = z.infer<typeof ModelTier>;

// Cheapest first: a fresh install should not spend much until someone chooses otherwise.
export const ModelSettings = z.object({
  easy: ModelTier.default({ model: "gemini-3.5-flash-lite", effort: "minimal" }),
  medium: ModelTier.default({ model: "gemini-3.5-flash-lite", effort: "low" }),
  high: ModelTier.default({ model: "gemini-3.5-flash", effort: "medium" }),
  max: ModelTier.default({ model: "gemini-3.5-flash", effort: "high" }),
  embedding: z.string().default("text-embedding-3-large"),
  ollamaUrl: z.string().default("http://127.0.0.1:11434"),
  /** The person's own paired computers (the CLI, the desktop app) may use these keys for their model calls. */
  keysOnComputers: z.boolean().default(true),
  /**
   * The paired computer that runs tiers set to a subscription (claude-code, codex, …). Null: the
   * computer seen most recently that has that agent.
   */
  computer: z.string().max(80).nullable().default(null),
});
export type ModelSettings = z.infer<typeof ModelSettings>;

export const OutsideAccess = z.enum(["none", "read", "read-write"]);
export type OutsideAccess = z.infer<typeof OutsideAccess>;

/** The waits Settings › Agents offers before Ensemble answers a question nobody answered, in minutes. */
export const DECISION_WAIT_MINUTES = [15, 30, 60, 120, 240, 480, 1440] as const;

/** Ensemble's own limits on a run before it had none: 40 model turns, 60 minutes. */
const LEGACY_LIMITS = { maxTurns: 40, maxMinutes: 60 } as const;

export const OrchestrationSettings = z.object({
  dailyHighRiskLimit: z.number().int().min(0).max(500).default(20),
  sandboxNetwork: z.boolean().default(true),
  runWithoutAsking: z.boolean().default(true),
  placeByPriority: z.boolean().default(true),
  maxConcurrentJobs: z.number().int().min(1).max(8).default(3),
  /**
   * The owner's own limits on a coding agent's run; read them through `runLimits`. Null: none. The
   * defaults are Ensemble's old ones, saved with every owner's settings before runs had no limits of
   * Ensemble's own, and still written so an older API reads what is saved: they count as none unless
   * the owner set them (`ownLimits`).
   */
  maxTurns: z.number().int().min(5).max(200).nullable().default(LEGACY_LIMITS.maxTurns),
  maxMinutes: z.number().int().min(5).max(480).nullable().default(LEGACY_LIMITS.maxMinutes),
  /** The limits above the owner set in Settings, so one equal to an old default is theirs. */
  ownLimits: z.array(z.enum(["maxTurns", "maxMinutes"])).max(2).default([]),
  planWithTaskModel: z.boolean().default(true),
  requireTestsBeforeCommit: z.boolean().default(true),
  /**
   * Settings → Agents → Sandbox by default. The OS sandbox is in beta, so new code tasks run without
   * it unless the person turns it on (docs/24 §1).
   */
  defaultExecution: z.enum(["sandbox", "native"]).default("native"),
  /**
   * Beyond the Ensemble workspace, what the agent may do with a path outside
   * its work folder without asking: read it (default), read and write it, or
   * nothing (applied where the OS sandbox enforces it). Changing a folder that
   * is not covered asks once per folder; Run unattended may change the
   * person's own folders unless this is "none". Keys, dotfiles, Ensemble's
   * data and code stay refused.
   */
  outsideAccess: OutsideAccess.default("read"),
  /**
   * Only sessions Ensemble opened send prompts through its hook. Normalize older saved
   * values while keeping other editor sessions in their own app.
   */
  editorRequests: z.enum(["ensemble", "all"]).default("ensemble").transform(() => "ensemble" as const),
  defaultDelivery: z.enum(["review-first", "unattended"]).default("review-first"),
  /**
   * A task of a project, given to the person's own coding agent with no folder: it works in the project's
   * own folder, which the agent's app shows as that project, with the project's brief in AGENTS.md,
   * CLAUDE.md and GEMINI.md (workspace/agent-projects.ts). Off: a new folder per run.
   */
  projectFolders: z.boolean().default(true),
  /** A task that mentions (or depends on) another task continues that task's agent session when it can (workspace/linked-session.ts). */
  linkedSessions: z.boolean().default(true),
  /** Delete the agent's saved session when its tasks are deleted, or retired after the completed window (workspace/session-cleanup.ts). */
  cleanSessions: z.boolean().default(true),
  /**
   * How long an agent's question with options waits in Needs me before Ensemble answers it with the
   * agent's recommended option (workspace/ask-timers.ts). Null: it waits for the person. Permissions
   * always wait.
   */
  decisionWaitMinutes: z
    .number()
    .int()
    .refine((value) => (DECISION_WAIT_MINUTES as readonly number[]).includes(value), "Use 15, 30, 60, 120, 240, 480 or 1440 minutes.")
    .nullable()
    .default(60),
});
export type OrchestrationSettings = z.infer<typeof OrchestrationSettings>;

/**
 * A run's minutes and turns as the owner set them; null: no limit. A saved 60 minutes or 40 turns
 * the owner did not set is Ensemble's old default, so no limit.
 */
export function runLimits(orchestration: { maxTurns?: number | null; maxMinutes?: number | null; ownLimits?: readonly string[] }): { maxTurns: number | null; maxMinutes: number | null } {
  const limit = (key: keyof typeof LEGACY_LIMITS) => {
    const value = orchestration[key] ?? null;
    return value === LEGACY_LIMITS[key] && !orchestration.ownLimits?.includes(key) ? null : value;
  };
  return { maxTurns: limit("maxTurns"), maxMinutes: limit("maxMinutes") };
}

/** Ask, Review only (commands run without asking; only decisions reach the person), Run unattended. */
export const RunMode = z.enum(["ask", "review", "unattended"]);
export type RunMode = z.infer<typeof RunMode>;

/** A git branch name: no leading dash, no "..", no spaces or special characters. */
export const BRANCH_NAME = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*\/$)[A-Za-z0-9._/-]{1,200}$/;

/**
 * A code run that ends in a pull request (docs/24 §5.1). Ensemble pushes the run's branch and opens it
 * into `base`, any branch the person names (empty: the repository's default branch); `merge`: ask the
 * person on Needs me, merge when its checks pass, or leave it open.
 */
export const PullRequestPlan = z.object({
  base: z
    .string()
    .trim()
    .max(200)
    .refine((value) => value === "" || BRANCH_NAME.test(value), "Give a branch name git accepts.")
    .default(""),
  merge: z.enum(["ask", "auto", "never"]).default("ask"),
});
export type PullRequestPlan = z.infer<typeof PullRequestPlan>;

/** Why `branch` cannot be the branch a run's pull request comes from (git's and GitHub's own rules), or null. */
export function pullRequestHeadRefusal(branch: string, base: string): string | null {
  if (!BRANCH_NAME.test(branch)) return `“${branch.slice(0, 80)}” is not a branch name git accepts.`;
  if (base && branch === base) return `A pull request cannot come from ${base} into itself. Name another branch for the run.`;
  return null;
}

/**
 * Roles (beta, off by default; docs/35 §8.3): the kinds of work a node hands to an agent run, each of which
 * may get its own agent and model (`RoleMap`, sparse: a role left out inherits). Ensemble Node resolves a
 * plan step's run by its role (apps/hub-api/src/node/roles.ts).
 */
export const NODE_ROLES = ["architecture", "implementation", "research", "review", "security", "design", "test", "docs", "writing", "general"] as const;
export type NodeRole = (typeof NODE_ROLES)[number];
export const RoleChoice = z
  .object({
    agent: z.enum(CODE_ENGINES).optional(),
    model: z.string().trim().max(240).optional(),
    effort: ReasoningEffort.optional(),
  })
  .strict();
export type RoleChoice = z.infer<typeof RoleChoice>;
export const RoleMap = z.record(z.enum(NODE_ROLES), RoleChoice);
export type RoleMap = z.infer<typeof RoleMap>;

export const RunPlace = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("checkout") }),
  z.object({
    kind: z.literal("folder"),
    label: z.string().trim().min(1).max(200).regex(/^[^/\\\0\r\n]+$/, "Use a shared folder's name, not a path."),
    path: z.string().trim().min(1).max(1000).optional(),
  }),
]);
export type RunPlace = z.infer<typeof RunPlace>;

/** Why a saved place cannot run, checked again by the assignment API and the computer. */
export function runPlaceProblem(
  place: RunPlace | undefined,
  deviceId: string | null,
  computer: { name: string; online: boolean; folders: readonly string[] } | null,
): string | null {
  if (deviceId && !computer) return "This profile's computer is no longer paired. Choose another computer.";
  if (place?.kind !== "folder") return null;
  if (!deviceId) return place.path ? null : "Choose the folder again on the computer where this profile runs.";
  if (!computer!.online) return `${computer!.name} is offline. Open Ensemble there before assigning.`;
  if (!computer!.folders.includes(place.label)) return `${computer!.name} no longer shares “${place.label}”. Choose the folder again.`;
  return null;
}

export function runPlaceLabel(place: RunPlace | undefined, computer?: string | null): string {
  return place?.kind === "folder" ? `${place.label}${computer ? ` on ${computer}` : ""}` : "Its own checkout";
}

/**
 * A saved set of Assign options, picked in one click from the Assign dialog,
 * the board or the CLI. At most three per person; one can be the default.
 * Continuing an earlier task and a branch name stay per-assignment choices.
 */
export const RunProfile = z.object({
  id: z.string().min(1).max(40),
  name: z.string().trim().min(1).max(40),
  /** Kept for older clients; the kind of run follows from the agent and where it runs. */
  kind: z.enum(["research", "code"]).default("code"),
  /** A preferred paired computer. Null: this computer for a saved folder, else the usual runner. */
  deviceId: z.string().max(100).nullable().default(null),
  /** Where runs work on that computer. Unset: its own checkout. A path is kept for this computer's local runner. */
  place: RunPlace.optional(),
  /** Who does the work: Ensemble's own agent, or the person's own coding agent on their computer (CODE_ENGINES). */
  engine: z.enum(["ensemble", ...CODE_ENGINES]).default("ensemble"),
  /** `provider::model`, or empty for the task's tier. With an engine: its model name, or empty for its default. */
  model: z.string().max(240).default(""),
  effort: ReasoningEffort.default("default"),
  /** The model's context window, where it offers more than one (Claude, GitHub Copilot). Unset: the default. */
  context: ContextTier.optional(),
  /** The model's fast mode, where it has one (Claude Code, Codex). */
  fast: z.boolean().optional(),
  branchMode: z.enum(["as-is", "new"]).default("as-is"),
  /** Git for the run: `push` lets the agent commit, push any branch and work with pull requests; `local` and `commit` are limits the person picks. */
  delivery: z.enum(["local", "commit", "push"]).default("push"),
  askBeforePublish: z.boolean().default(false),
  mode: RunMode.default("review"),
  /** The OS sandbox, in beta: off unless the person turns it on (docs/24 §1). */
  sandbox: z.boolean().default(false),
  useCredentials: z.boolean().default(false),
  network: z.boolean().default(true),
  markDone: z.boolean().default(true),
  maxMinutes: z.number().int().min(1).max(480).nullable().default(null),
  maxToolCalls: z.number().int().min(5).max(500).nullable().default(null),
  maxTurns: z.number().int().min(3).max(200).nullable().default(null),
  instructions: z.string().max(2000).default(""),
  /** End each run in a pull request Ensemble opens into this base (empty: the default branch), and whether to merge it. */
  pullRequest: PullRequestPlan.nullable().default(null),
  /**
   * The saved secrets a run with this profile may have on the computer, by name. Empty: the computer's
   * mode decides (every environment secret in compatibility mode, none in named mode; docs/35 §8.7).
   */
  secrets: z.array(z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/)).max(20).optional(),
  /** Connected-app tools a run with this profile may not use (tools-off.ts). Empty: every connected one. */
  toolsOff: ToolsOff.optional(),
  /** Roles (beta): this profile's agent and model per kind of delegated work, over the global ones. Used only while Roles are on. */
  roles: RoleMap.optional(),
  /** A team of agent roles (`/api/roles`) saved with this profile. Unset: none. */
  team: TeamChoice.optional(),
  /**
   * Where runs go: the profile's computer (unset), or the agent's own cloud on the person's plan, started
   * from that computer (cloud-runs.ts, docs/43). Only for an agent whose vendor has a cloud.
   */
  target: z.enum(["computer", "cloud"]).optional(),
  /** A cloud run's Codex environment, starting branch and pull request choice. */
  cloud: CloudPlace.optional(),
});
export type RunProfile = z.infer<typeof RunProfile>;
export const MAX_RUN_PROFILES = 3;
export const QUICK_PROFILE_ID = "quick";

/** The built-in profile while none is saved: its own checkout, git without limits, Review only. */
export function quickRunProfile(orchestration?: { defaultExecution?: string; sandboxNetwork?: boolean } | null): RunProfile {
  return {
    id: QUICK_PROFILE_ID,
    name: "Quick",
    kind: "code",
    deviceId: null,
    engine: "ensemble",
    model: "",
    effort: "default",
    branchMode: "as-is",
    delivery: "push",
    askBeforePublish: false,
    mode: "review",
    sandbox: orchestration?.defaultExecution === "sandbox",
    useCredentials: false,
    network: orchestration?.sandboxNetwork ?? true,
    markDone: true,
    maxMinutes: null,
    maxToolCalls: null,
    maxTurns: null,
    instructions: "",
    pullRequest: null,
  };
}

/** The profile a run uses: the one named (by id or name), else the default, else the first saved, else Quick. */
export function pickRunProfile(
  settings: { runProfiles: RunProfile[]; defaultRunProfileId: string | null; orchestration?: { defaultExecution?: string; sandboxNetwork?: boolean } | null },
  wanted?: string | null,
): RunProfile {
  const key = wanted?.trim().toLowerCase();
  const named = key ? settings.runProfiles.find((profile) => profile.id.toLowerCase() === key || profile.name.toLowerCase() === key) : undefined;
  return named ?? settings.runProfiles.find((profile) => profile.id === settings.defaultRunProfileId) ?? settings.runProfiles[0] ?? quickRunProfile(settings.orchestration);
}

// ── sources & schedule ─────────────────────────────────────────────────────

export const ConnectorId = z.enum([
  "gmail",
  "google_calendar",
  "outlook",
  "outlook_calendar",
  "github",
  "teams",
  "slack",
  "linear",
  "meeting_notes",
  // Meeting-notes sources with a pasted API key (hub-api connectors/meetings).
  "fireflies",
  "fathom",
  "granola",
  "tldv",
  "krisp",
  "jamie",
  "otter",
]);
export type ConnectorId = z.infer<typeof ConnectorId>;

export const ConnectionSettings = z.object({
  enabled: z.boolean().default(false),
  scope: z.string().default(""),
});
export type ConnectionSettings = z.infer<typeof ConnectionSettings>;

export const FetchSettings = z.object({
  /** Scheduled fetching is paused product-wide until routines replace it; Sync now still works. */
  scheduled: z.boolean().default(false),
  times: z.array(z.string().regex(/^\d{2}:\d{2}$/)).default(["09:00", "16:00"]),
  proposeTodos: z.boolean().default(true),
  lookbackDays: z.number().int().min(1).max(30).default(3),
});
export type FetchSettings = z.infer<typeof FetchSettings>;

export const QuietHours = z.object({
  enabled: z.boolean().default(true),
  from: z.string().default("19:00"),
  until: z.string().default("08:00"),
});
export type QuietHours = z.infer<typeof QuietHours>;

/** Which of the person's model tiers (Settings › Assistant › Models) an automation runs on. */
export const AutomationTier = z.enum(["easy", "medium", "high", "max"]);
export type AutomationTier = z.infer<typeof AutomationTier>;

/** Skill learning waits until at least this many completed tasks and deliverables are past the completed window. */
export const SKILL_LEARNING_MIN_ITEMS = 10;
/** Days skill learning waits for its model (an AI plan on an offline computer) before trying lower tiers, then an included model. */
export const SKILL_LEARNING_WAIT_DAYS = 5;

/**
 * Settings saved before meeting automations were one switch kept `meetingTasks` and `meetingPrep`, and
 * `linkMeetingSeries` (now always on). They become `meetings`: on if either was, their task tier unless it
 * was the old default (Low), and prep's minutes. A `meetings` value saved since wins.
 */
function legacyAutomations(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const { meetingTasks, meetingPrep, linkMeetingSeries: _series, ...rest } = raw as Record<string, unknown>;
  if (!meetingTasks && !meetingPrep) return rest;
  const tasks = (meetingTasks ?? {}) as { enabled?: unknown; tier?: unknown };
  const prep = (meetingPrep ?? {}) as { enabled?: unknown; minutesBefore?: unknown };
  const legacy: Record<string, unknown> = { enabled: tasks.enabled !== false || prep.enabled !== false };
  if (typeof tasks.tier === "string" && tasks.tier !== "easy") legacy.tier = tasks.tier;
  if (prep.minutesBefore !== undefined) legacy.minutesBefore = prep.minutesBefore;
  const saved = rest.meetings && typeof rest.meetings === "object" ? (rest.meetings as Record<string, unknown>) : {};
  return { ...rest, meetings: { ...legacy, ...saved } };
}

/**
 * Work Ensemble does on its own (Settings › Assistant › Automations), each with a switch and, when it
 * calls a model, the tier it uses. Switched off, the same work stays available as a button.
 */
export const AutomationSettings = z.preprocess(legacyAutomations, z.object({
  /**
   * Meeting automations, one switch and one tier: when a meeting's transcript or notes arrive, a summary,
   * decisions and grounded task proposals to review (meetings/ai.ts); before a meeting of a series that has
   * notes, `minutesBefore` ahead, a short brief of last time and what is still open (cowork/prep.ts).
   */
  meetings: z.object({ enabled: z.boolean().default(true), tier: AutomationTier.default("medium"), minutesBefore: z.number().int().min(5).max(240).default(45) }).default({}),
  /** A short summary of each uploaded file (context/enrich-documents.ts). */
  fileSummaries: z.object({ enabled: z.boolean().default(true), tier: AutomationTier.default("easy") }).default({}),
  /** A notification when an agent finishes a task and its work waits for your review. No model. */
  reviewNotices: z.boolean().default(true),
  /**
   * Personal skills learned from completed work before it moves to Trash (jobs/skill-mining.ts): once at
   * least `SKILL_LEARNING_MIN_ITEMS` items are past their window. Off, completed work moves to Trash unread.
   */
  skillLearning: z.object({ enabled: z.boolean().default(true), tier: AutomationTier.default("high") }).default({}),
}));
export type AutomationSettings = z.infer<typeof AutomationSettings>;

/** Routines: work the assistant does on a schedule. Off, none run and the Routines page is hidden. */
export const RoutineSettings = z.object({
  enabled: z.boolean().default(true),
});
export type RoutineSettings = z.infer<typeof RoutineSettings>;

/** How long an open item can sit untouched before Ensemble asks if it still matters. */
export const StaleNudgeSettings = z.object({
  enabled: z.boolean().default(true),
  untouchedDays: z.number().int().min(1).max(180).default(14),
});
export type StaleNudgeSettings = z.infer<typeof StaleNudgeSettings>;

export const TerminalSettingsShape = z.object({
  enabled: z.boolean().default(true),
  roots: z.array(z.string()).default([]),
  keepReviewCache: z.boolean().default(false),
  branchPrefix: z.string().default("ensemble/"),
  signCommits: z.boolean().default(false),
});
export type TerminalSettingsShape = z.infer<typeof TerminalSettingsShape>;

/**
 * Folders the Code tab may list and review. Separate from `terminal.roots`:
 * the terminal never reads this list and Code never reads the terminal's.
 */
export const CodeSettingsShape = z.object({
  roots: z.array(z.string()).default([]),
  /**
   * The Ensemble projects the Agents sidebar shows although no thread uses them yet (made or picked
   * there), and the folder a project's new threads start in (null: a new folder in Ensemble's workspace).
   * A project with threads shows without an entry here.
   */
  projects: z
    .array(
      z.object({
        id: z.string().uuid(),
        folder: z.string().max(1000).nullable().default(null),
        deviceId: z.string().uuid().nullable().default(null),
        /** The team the project's new threads start with. Unset: no team. */
        team: TeamChoice.optional(),
      }),
    )
    .max(200)
    .default([]),
});
export type CodeSettingsShape = z.infer<typeof CodeSettingsShape>;

/** Highest values an account may choose for its own limits: a system bound, not a product limit. */
export const SHARING_CAPS = { contacts: 500, members: 50, roomPeople: 50, spaces: 100 } as const;

/**
 * An account's own limits (Settings › Sharing › Limits): contacts, people per space it owns, people in an
 * Ensemble Node room it makes (itself included), and spaces it owns (its account's own included). The
 * owner's choice; the defaults keep today's sizes (5 contacts, 2 people per space, 10 per room, 12 spaces).
 */
export const SharingSettings = z.object({
  contacts: z.number().int().min(1).max(SHARING_CAPS.contacts).default(5),
  members: z.number().int().min(1).max(SHARING_CAPS.members).default(2),
  roomPeople: z.number().int().min(2).max(SHARING_CAPS.roomPeople).default(10),
  spaces: z.number().int().min(1).max(SHARING_CAPS.spaces).default(12),
});

/** Ensemble Node, for all of the account's nodes. */
export const NodeSettings = z.object({
  /** Ask once before a node opens or captures a new website in the browser on the owner's computer (off: public pages need no answer). */
  askBeforeBrowsing: z.boolean().default(false),
  /**
   * What a node's agent sessions ask (questions, permissions, sign-ins) also shows in Ensemble's Needs me
   * and bell, where it can be answered too (on unless turned off in Node's settings). Off: it is answered
   * in the Node chat only. Either way, what is answered or closed anywhere leaves everywhere.
   */
  needsInEnsemble: z.boolean().default(true),
  /**
   * Ensemble web search and reading (beta, off by default and never turned on for anyone): the computer's web_search,
   * web_read and web_map, the Hub's hub_web_search and hub_read_web_page (news too) and deep research, for nodes and
   * crew steps; the Hub's chat asks the computer's search only while it is on. Off, nodes search and read with their
   * connected agent's own web tools on the owner's subscription (docs/35 §5.6).
   */
  ensembleWeb: z.boolean().default(false),
  /** Roles (beta, off by default): an agent and model per kind of work a node hands to an agent run (`global`, sparse). */
  roles: z
    .object({
      enabled: z.boolean().default(false),
      global: RoleMap.default({}),
    })
    .default({}),
});
export type NodeSettings = z.infer<typeof NodeSettings>;

/** Skills for editors connected through MCP (docs/CONTEXT_BRIDGE.md §5.6). */
export const SkillSettings = z.object({
  /** Editors find and load the space's skills with `ensemble_find_skill` and `ensemble_load_skill`. */
  findInEditors: z.boolean().default(true),
});
export type SkillSettings = z.infer<typeof SkillSettings>;

export const Settings = z.object({
  assistant: AssistantSettings.default({}),
  autonomy: AutonomyLevel.default("assist"),
  appearance: AppearanceSettings.default({}),
  ideTheme: IdeThemeSettings.default({}),
  models: ModelSettings.default({}),
  orchestration: OrchestrationSettings.default({}),
  /** Up to three saved Assign settings (`RunProfile`). */
  runProfiles: z
    .array(RunProfile)
    .max(MAX_RUN_PROFILES, "Keep at most three run profiles.")
    .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length, "Run profile ids must be unique.")
    .default([]),
  /** The profile Quick assign uses. Null: the first profile, or the built-in Quick settings. */
  defaultRunProfileId: z.string().max(40).nullable().default(null),
  retentionDays: z.number().int().min(1).max(365).default(30),
  /** Undo stack depth. Never unlimited. */
  undoDepth: z.number().int().min(3).max(20).default(5),
  /** audit_ledger and task_transitions. Separate from Trash retention. */
  historyRetentionDays: z.number().int().min(30).max(365).default(90),
  /** How many recently completed rows a board or list shows before the Completed view. */
  completedVisible: z.number().int().min(3).max(20).default(5),
  /** Side-peek width as a percent of the page. One value for every page, task, deliverable, and project. */
  pageWidth: z.number().int().min(28).max(80).default(50),
  /** Completed tasks and deliverables are soft-deleted after this many days unless pinned. */
  completedRetentionDays: z.number().int().min(1).max(365).default(60),
  /** Done tasks newer than this stay on the Context graph. 0 hides them until "Completed" is ticked. */
  contextReviewDays: z.number().int().min(0).max(365).default(14),
  desktopReminders: z.boolean().default(false),
  terminal: TerminalSettingsShape.default({}),
  code: CodeSettingsShape.default({}),
  fetch: FetchSettings.default({}),
  quietHours: QuietHours.default({}),
  routines: RoutineSettings.default({}),
  staleNudge: StaleNudgeSettings.default({}),
  automations: AutomationSettings.default({}),
  connections: z.record(ConnectorId, ConnectionSettings).default({}),
  /** Per connector-store entry (e.g. google_workspace), which products are switched on. Missing keys use the catalog default. */
  connectorProducts: z.record(z.string(), z.record(z.string(), z.boolean())).default({}),
  timezone: z.string().default("Asia/Kolkata"),
  timezoneMode: z.enum(["auto", "manual"]).default("auto"),
  email: z.string().default("you@ensemble.local"),
  sharing: SharingSettings.default({}),
  node: NodeSettings.default({}),
  skills: SkillSettings.default({}),
});
export type Settings = z.infer<typeof Settings>;

export const DEFAULT_SETTINGS: Settings = Settings.parse({});

export const ASSISTANT_UNAVAILABLE = "The assistant is unavailable right now. Try again in a minute.";

/** Network diagnostics are for operator logs, never a substitute for a model reply. */
export function assistantErrorText(message: string): string {
  return /model runtime|fetch failed|ECONNREFUSED|ENOTFOUND|failed to fetch|networkerror|cloudflare.*(?:tunnel|gateway)|error code:\s*1033|<\/?(?:!doctype|html|head|body|script|style|title)(?:\s|>)/i.test(message) ? ASSISTANT_UNAVAILABLE : message;
}
