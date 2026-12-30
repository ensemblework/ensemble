/**
 * The person's own AI subscriptions as model providers and coding agents. Each runs as that
 * vendor's own agent on the person's paired computer, signed in with the vendor's own sign-in:
 * Claude Code (the CLI, or the copy the Claude app ships), Codex (the CLI, or the copy the ChatGPT
 * app ships), Cursor's agent, Copilot CLI, Grok Build, OpenCode, Gemini CLI, Google Antigravity, Mistral
 * Vibe, Qwen Code and Kimi Code.
 * Ensemble never holds their credentials. docs/30.
 */
import { z } from "zod";

export const SUBSCRIPTION_PROVIDERS = ["claude-code", "codex", "cursor-agent", "copilot-cli", "grok-cli", "opencode", "gemini-cli", "antigravity", "mistral-vibe", "qwen-code", "kimi-code"] as const;
export type SubscriptionProvider = (typeof SUBSCRIPTION_PROVIDERS)[number];

export function isSubscriptionProvider(provider: string | null | undefined): provider is SubscriptionProvider {
  return (SUBSCRIPTION_PROVIDERS as readonly string[]).includes(provider ?? "");
}

export type SubscriptionInfo = {
  /** What people call the subscription. */
  label: string;
  /** The plan it runs on. */
  plan: string;
  /** The program that does the work, in the app or as the command-line tool. */
  program: string;
  /** Where the person gets it, when the computer has neither the app nor the tool. */
  install: { label: string; url: string };
};

export const SUBSCRIPTION_INFO: Record<SubscriptionProvider, SubscriptionInfo> = {
  "claude-code": {
    label: "Claude",
    plan: "Claude Pro, Max, Team or Enterprise",
    program: "Claude Code, from the Claude app or the claude command",
    install: { label: "Get the Claude app", url: "https://claude.ai/download" },
  },
  codex: {
    label: "ChatGPT",
    plan: "ChatGPT Plus, Pro, Business or Enterprise",
    program: "Codex, from the ChatGPT app or the codex command",
    install: { label: "Get the ChatGPT app", url: "https://openai.com/chatgpt/download/" },
  },
  "cursor-agent": {
    label: "Cursor",
    plan: "a Cursor plan",
    program: "Cursor's agent (the cursor-agent command)",
    install: { label: "Install Cursor's agent", url: "https://cursor.com/cli" },
  },
  "copilot-cli": {
    label: "Copilot",
    plan: "a Copilot plan",
    program: "Copilot CLI (the copilot command)",
    install: { label: "Install Copilot CLI", url: "https://github.com/features/copilot/cli" },
  },
  "grok-cli": {
    label: "Grok",
    plan: "SuperGrok or an X Premium plan",
    program: "Grok Build (the grok command)",
    install: { label: "Install Grok Build", url: "https://x.ai/cli" },
  },
  opencode: {
    label: "OpenCode",
    plan: "the providers you signed in to in OpenCode (Zen, Claude, ChatGPT, Copilot…)",
    program: "OpenCode (the opencode command)",
    install: { label: "Install OpenCode", url: "https://opencode.ai/download" },
  },
  "gemini-cli": {
    label: "Gemini",
    plan: "your Google account (Gemini Code Assist or Google AI plan)",
    program: "Gemini CLI (the gemini command)",
    install: { label: "Install Gemini CLI", url: "https://github.com/google-gemini/gemini-cli" },
  },
  antigravity: {
    label: "Antigravity",
    plan: "your Google account (Google Antigravity)",
    program: "Google Antigravity's agent server, which Ensemble installs",
    install: { label: "Install with Sign in", url: "https://antigravity.google" },
  },
  "mistral-vibe": {
    label: "Mistral",
    plan: "your Mistral plan (Le Chat Pro, Team or Enterprise) or a Mistral API key",
    program: "Mistral Vibe (the vibe command)",
    install: { label: "Install Mistral Vibe", url: "https://docs.mistral.ai/vibe/code/cli/install-setup" },
  },
  "qwen-code": {
    label: "Qwen",
    plan: "your Qwen account (Qwen Plus or Pro) or a provider key set up in Qwen Code",
    program: "Qwen Code (the qwen command)",
    install: { label: "Install Qwen Code", url: "https://github.com/QwenLM/qwen-code" },
  },
  "kimi-code": {
    label: "Kimi",
    plan: "your Kimi Code plan or a Moonshot AI API key",
    program: "Kimi Code CLI (the kimi command)",
    install: { label: "Install Kimi Code", url: "https://github.com/MoonshotAI/kimi-code" },
  },
};

/**
 * The coding agents that can do a code task on the person's computer (docs/30 §1–§4), each with
 * their own sign-in. Ensemble's own agent is "ensemble" and is not listed here.
 */
export const CODE_ENGINES = ["claude-code", "codex", "cursor-agent", "copilot-cli", "grok-cli", "opencode", "gemini-cli", "antigravity", "mistral-vibe", "qwen-code", "kimi-code"] as const;
export type CodeEngine = (typeof CODE_ENGINES)[number];
export const ENGINE_LABELS: Record<CodeEngine, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  "cursor-agent": "Cursor",
  "copilot-cli": "Copilot",
  "grok-cli": "Grok Build",
  opencode: "OpenCode",
  "gemini-cli": "Gemini CLI",
  antigravity: "Antigravity",
  "mistral-vibe": "Mistral Vibe",
  "qwen-code": "Qwen Code",
  "kimi-code": "Kimi Code",
};
/** The agents driven through ACP, the Agent Client Protocol, by one shared runner (docs/30 §3.3). */
export const ACP_ENGINES = ["grok-cli", "opencode", "gemini-cli", "antigravity", "mistral-vibe", "qwen-code", "kimi-code"] as const;
export type AcpEngine = (typeof ACP_ENGINES)[number];
export function isAcpEngine(value: string | null | undefined): value is AcpEngine {
  return (ACP_ENGINES as readonly string[]).includes(value ?? "");
}

export function isCodeEngine(value: string | null | undefined): value is CodeEngine {
  return (CODE_ENGINES as readonly string[]).includes(value ?? "");
}

/**
 * Whether the agent runs in its own OS sandbox on that platform ("macos", "darwin", "linux"…): Grok
 * Build, OpenCode, Antigravity, Mistral Vibe and Kimi Code have none Ensemble can turn on, and Gemini CLI
 * and Qwen Code (built from it) have one on macOS only. A run with the sandbox on stops at once with any
 * other (docs/30 §3.3).
 */
export function engineHasSandbox(engine: CodeEngine, platform: string | null | undefined): boolean {
  if (engine === "gemini-cli" || engine === "qwen-code") return /^(mac|darwin)/i.test(platform ?? "");
  // Claude Code's sandbox runs on macOS, Linux and WSL2, not on native Windows.
  if (engine === "claude-code") return !/^win/i.test(platform ?? "");
  return !isAcpEngine(engine);
}

/** A context window a model offers: Copilot's `default` and `long_context` tiers, with their size when the agent says. */
export const ContextTier = z.enum(["default", "long_context"]);
export type ContextTier = z.infer<typeof ContextTier>;

export const ModelContext = z.object({
  id: ContextTier,
  label: z.string().min(1).max(60),
  /** Prompt tokens the tier allows. */
  tokens: z.number().int().positive().max(100_000_000).optional(),
});
export type ModelContext = z.infer<typeof ModelContext>;

export const SubscriptionModel = z.object({
  id: z.string().min(1).max(120),
  label: z.string().min(1).max(120),
  /** Other names the agent takes for the same model (Claude Code's `opus` for the newest Opus). */
  aliases: z.array(z.string().min(1).max(60)).max(8).optional(),
  isDefault: z.boolean().optional(),
  /** Thinking levels the agent takes for this model, when it says. */
  efforts: z.array(z.string().max(20)).max(10).optional(),
  /** The level the model uses when none is chosen. */
  defaultEffort: z.string().max(20).optional(),
  /** Context windows to pick from, smallest first. One entry: the model has a single size. */
  contexts: z.array(ModelContext).max(4).optional(),
  /** Whether the model takes images. */
  vision: z.boolean().optional(),
  /** What a request costs on the plan, as the vendor puts it ("1× premium requests"). */
  cost: z.string().max(60).optional(),
  /**
   * The model has a fast mode (faster output, more of the plan's usage): Claude Code's `fastMode`
   * ("on"), or the Codex service tier that runs it ("priority").
   */
  fast: z.string().min(1).max(40).optional(),
  description: z.string().max(240).optional(),
});
export type SubscriptionModel = z.infer<typeof SubscriptionModel>;

/** What a usage window is: the plan's rolling session (Claude's and Codex's 5 hours), a day, a week, a month or billing period, or something else. */
export const USAGE_KINDS = ["session", "daily", "weekly", "monthly", "other"] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

/** One of the plan's usage windows as the agent or its vendor reports it (docs/30 §8.1). */
export const UsageWindow = z.object({
  id: z.string().min(1).max(40),
  /** "5-hour limit", "Weekly limit", "Monthly premium requests". */
  label: z.string().min(1).max(60),
  usedPercent: z.number().min(0).max(100),
  /** When the window starts over (ISO time). */
  resetsAt: z.string().max(40).optional(),
  minutes: z.number().int().positive().max(100_000).optional(),
  /** Older computers leave it out: `usageKind` reads it from `minutes`. */
  kind: z.enum(USAGE_KINDS).optional(),
  /** Counted use, when the vendor counts (Copilot's premium requests or AI credits). */
  used: z.number().min(0).max(1e12).optional(),
  limit: z.number().min(0).max(1e12).optional(),
  unit: z.string().min(1).max(40).optional(),
  /** The window covers one model or pool only ("Opus", "Cursor models"); unset: the whole plan. */
  scope: z.string().min(1).max(60).optional(),
  /**
   * At 100% the vendor starts nothing more until `resetsAt` (a cloud allowance such as Copilot's Actions minutes with no
   * paid minutes, or Cursor's spend limit): a cloud run is held back then (docs/43). Unset: 100% may still go on.
   */
  stops: z.boolean().optional(),
});
export type UsageWindow = z.infer<typeof UsageWindow>;

/**
 * Whether an agent's own words say its plan's usage is used up ("Claude AI usage limit reached", "You've hit your usage
 * limit", "out of credits"). Passing rate limits and 429s are not: they clear in seconds.
 */
export function planLimitText(text: string | null | undefined): boolean {
  return Boolean(text) && /usage limit|limit (is )?reached|hit your (usage )?limit|out of (credits|usage)|quota (exceeded|reached|exhausted)|insufficient_quota|plan'?s limit/i.test(text!);
}

/**
 * The usage window that has the agent at its plan's limit now, or null: one at 100% that has not started over yet (or,
 * with no reset time, read in the last hour), for the whole plan or for the model named (`scope` "Opus" for
 * `claude-opus-4-6`). A window of one model never counts for the agent's default model, which it cannot be matched to.
 */
export function usedUpWindow(agent: Pick<SubscriptionAgent, "limits" | "limitsAt" | "checkedAt"> | null | undefined, model: string | null | undefined, now = Date.now()): UsageWindow | null {
  const readAt = Date.parse(agent?.limitsAt ?? agent?.checkedAt ?? "");
  const named = model?.split("::").pop()?.toLowerCase() ?? "";
  return (
    (agent?.limits ?? []).find((window) => {
      if (window.usedPercent < 100) return false;
      const resets = Date.parse(window.resetsAt ?? "");
      if (Number.isFinite(resets) ? resets <= now : !(Number.isFinite(readAt) && now - readAt <= 3_600_000)) return false;
      return !window.scope || (named !== "" && named.includes(window.scope.toLowerCase()));
    }) ?? null
  );
}

/**
 * Where Claude Code sends its requests when it is not Anthropic's own service: a gateway or proxy
 * (`ANTHROPIC_BASE_URL`, `CLAUDE_CODE_USE_GATEWAY`) or a cloud provider (`CLAUDE_CODE_USE_*`). Such a
 * setup has no plan limits, and its models are the ones it is set up with (docs/30 §8).
 */
export const CLAUDE_ENDPOINTS = ["gateway", "bedrock", "vertex", "foundry", "anthropic-aws", "anthropic-google-cloud"] as const;
export type ClaudeEndpoint = (typeof CLAUDE_ENDPOINTS)[number];

export const isClaudeEndpoint = (value: unknown): value is ClaudeEndpoint => (CLAUDE_ENDPOINTS as readonly unknown[]).includes(value);

/** How the plan line names each: "Custom endpoint · No plan limits". */
export const CLAUDE_ENDPOINT_LABELS: Record<ClaudeEndpoint, string> = {
  gateway: "Custom endpoint",
  bedrock: "Amazon Bedrock",
  vertex: "Google Vertex AI",
  foundry: "Microsoft Foundry",
  "anthropic-aws": "Claude Platform on AWS",
  "anthropic-google-cloud": "Claude Platform on Google Cloud",
};

/** One agent as a paired computer found it (device capabilities `agents`). */
export const SubscriptionAgent = z.object({
  id: z.enum(SUBSCRIPTION_PROVIDERS),
  /** "app": the copy inside the vendor's desktop app. "cli": the command-line tool. */
  via: z.enum(["app", "cli"]),
  version: z.string().max(80).nullable(),
  /** Null when the tool cannot say before it runs. */
  signedIn: z.boolean().nullable(),
  /** The plan the tool reports (e.g. "max", "plus"), when it reports one. */
  plan: z.string().max(60).nullable().optional(),
  /** The account the tool is signed in with, as it reports it (Copilot's GitHub login). */
  account: z.string().max(120).nullable().optional(),
  models: z.array(SubscriptionModel).max(120),
  /** Whether a model name not in the list may be typed. */
  typedModels: z.boolean().optional(),
  /** Thinking levels the tool takes (Claude Code's --effort), when not per model. */
  efforts: z.array(z.string().max(20)).max(10).optional(),
  /** How much of the plan's usage windows is used, when the agent or its vendor reports it. */
  limits: z.array(UsageWindow).max(12).optional(),
  /** When `limits` was read; older computers read it with the check (`checkedAt`). */
  limitsAt: z.string().max(40).optional(),
  /** Why there are no `limits`, in words for the person ("Grok did not report usage for this account."). */
  usageNote: z.string().max(200).nullable().optional(),
  /** Why the check could not finish, in words for the person. */
  problem: z.string().max(300).nullable().optional(),
  /**
   * Claude Code set up with its own endpoint instead of Anthropic's service: one of `CLAUDE_ENDPOINTS`.
   * A string, so a kind a later computer reports never costs the agent its place in an older list.
   */
  endpoint: z.string().max(40).optional(),
  checkedAt: z.string().max(40),
});
export type SubscriptionAgent = z.infer<typeof SubscriptionAgent>;

/** Read a computer's `agents` capability; anything that does not parse is left out. */
export function parseSubscriptionAgents(value: unknown): SubscriptionAgent[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row) => {
    const parsed = SubscriptionAgent.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * Agents' desktop apps that come without the program Ensemble runs (docs/30 §8): the Cursor app
 * (its agent is a separate install, `cursor-agent`) and VS Code with GitHub Copilot (Copilot runs
 * inside VS Code; Ensemble needs Copilot CLI). A computer reports the ones it has (capabilities
 * `agentApps`); with the app and not the agent, Set up installs the agent there with the vendor's
 * own installer, then signs in.
 */
export const AGENT_APPS = ["cursor-app", "vscode-copilot"] as const;
export type AgentApp = (typeof AGENT_APPS)[number];

export type AgentAppInfo = {
  /** The subscription whose agent the app goes with. */
  agent: SubscriptionProvider;
  /** How people call the app: "Cursor app found". */
  name: string;
  /** What Set up adds: "Set up its agent". */
  setsUp: string;
  /** The vendor's own install command, for a person to run themselves, then the agent's sign-in. */
  install: { unix: string; windows: string; login: string };
};

export const AGENT_APP_INFO: Record<AgentApp, AgentAppInfo> = {
  "cursor-app": {
    agent: "cursor-agent",
    name: "Cursor app",
    setsUp: "its agent",
    // What the app's own `cursor agent` runs when the agent is missing.
    install: { unix: "curl https://cursor.com/install -fsS | bash", windows: "irm 'https://cursor.com/install?win32=true' | iex", login: "cursor-agent login" },
  },
  "vscode-copilot": {
    agent: "copilot-cli",
    name: "VS Code",
    setsUp: "Copilot CLI",
    install: { unix: "curl -fsSL https://gh.io/copilot-install | bash", windows: "winget install GitHub.Copilot", login: "copilot login" },
  },
};

export function isAgentApp(value: unknown): value is AgentApp {
  return (AGENT_APPS as readonly unknown[]).includes(value);
}

/** Read a computer's `agentApps` capability; an app this version does not know is left out. */
export function parseAgentApps(value: unknown): AgentApp[] {
  return Array.isArray(value) ? [...new Set(value.filter(isAgentApp))] : [];
}

/**
 * The app a computer has for this subscription while it lacks the agent itself ("Cursor app found.
 * Set up its agent"), or null: the agent is there, or no such app is.
 */
export function appWithoutAgent(id: SubscriptionProvider, agents: readonly Pick<SubscriptionAgent, "id">[], apps: readonly AgentApp[] | null | undefined): AgentApp | null {
  if (agents.some((agent) => agent.id === id)) return null;
  return (apps ?? []).find((app) => AGENT_APP_INFO[app].agent === id) ?? null;
}

/**
 * The computer-side protocol for assistant turns (capabilities `assistantTurns`): 1 runs turns, 2
 * also takes the files attached to the person's message, 3 keeps one agent session per chat, 4 lets
 * the agent keep its own tools in a chat (`ownTools`), judged only by the hard floor, 5 lets an
 * Ensemble Node's turn keep them too (judged by the node's folder policy, with asks relayed to the
 * owner), reports the agent's own calls, and takes a turn with no turn limit, 6 takes another message
 * of a turn in the session that took it (`session.resume: "only"`), never starting a new one, 7 runs a
 * turn someone other than its owner can steer (`others`) with none of the owner's own MCP servers, or
 * refuses it where the agent cannot leave them out, 8 sends a turn's reply as the agent's last message
 * (Copilot and the ACP agents), its earlier messages being commentary, 9 lets Cursor's agent and OpenCode search and
 * read the web with their own tools in a node's turn that asks for it (`ownWeb`, Ensemble's web beta off), each call
 * checked against that agent's own web calls, a read only of public addresses not on a site the owner never wants captured.
 */
export const ASSISTANT_TURNS_API = 9;
/**
 * The first `assistantTurns` where Cursor's agent and OpenCode search and read the web with their own tools (`ownWeb`,
 * subscriptions/own-web.ts); older computers refuse every tool of theirs, so a node there keeps Ensemble's web tools
 * (node/web-beta.ts), as does a node on any other ACP agent.
 */
export const ASSISTANT_TURN_ALL_WEB = 9;
/** The oldest `assistantTurns` that runs assistant turns at all. */
export const ASSISTANT_TURNS_MIN = 1;
/** The first `assistantTurns` that takes the message's files; older computers get Ensemble's text of them in the message. */
export const ASSISTANT_TURN_FILES = 2;
/** The first `assistantTurns` that keeps a chat's agent session; older computers get the chat so far in every message. */
export const ASSISTANT_TURN_SESSIONS = 3;
/** The first `assistantTurns` that runs a chat with the agent's own tools; older computers keep only Ensemble's. */
export const ASSISTANT_TURN_OWN_TOOLS = 4;
/**
 * The first `assistantTurns` that runs an Ensemble Node's turn with the agent's own tools and no turn
 * limit; older computers keep only Ensemble's tools for a node and take at most `ASSISTANT_TURN_MAX_TURNS`.
 */
export const ASSISTANT_TURN_NODE_TOOLS = 5;
/** The most turns a computer before `ASSISTANT_TURN_NODE_TOOLS` takes in one assistant turn. */
export const ASSISTANT_TURN_MAX_TURNS = 64;
/**
 * The first `assistantTurns` that takes another message of a turn (the reply a turn's agent did not write, what
 * the answer check found missing) in the chat's session that took the turn, or refuses it: never in another
 * session or a new one. Older computers get none; their turns end with what they had.
 */
export const ASSISTANT_TURN_FOLLOW_UPS = 6;
/**
 * The first `assistantTurns` that keeps the owner's own MCP servers out of a turn someone else can steer
 * (`others`) on every agent, or refuses it. Older computers load them on Cursor's agent and the ACP agents,
 * and before `ASSISTANT_TURN_FOLLOW_UPS` on Codex and Copilot too, so they get no such turn on those
 * (Claude Code never loads them).
 */
export const ASSISTANT_TURN_OTHERS = 7;
/**
 * The first `assistantTurns` whose reply is the agent's last message on Copilot and the ACP agents. Older computers
 * join every message of the turn, so the web takes the progress narration before an Ensemble Node's answer out
 * (hub-api node/reply.ts `dropNarration`). Claude Code and Codex always sent the last message only.
 */
export const ASSISTANT_TURN_LAST_MESSAGE = 8;
/**
 * The computer-side protocol that keeps a relayed turn through a lost connection (capabilities `assistantRelay`, a key
 * of its own apart from `assistantTurns`): 1 keeps each reply batch until the web has it and sends the turn's end again
 * until the web has it, and where the turn's spec says the web takes call ids (`relay`), sends each of Ensemble's tool
 * calls with its own id (`callId`) and again with that id until the web answers. Older computers send each once.
 */
export const ASSISTANT_RELAY_API = 1;
/**
 * The computer-side protocol for deleting a chat's agent session when the person deletes the chat
 * (capabilities `assistantSessionDelete`, frame `assistant.session.delete`).
 */
export const ASSISTANT_SESSION_DELETE_API = 1;
