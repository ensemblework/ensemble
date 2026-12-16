/**
 * Cloud runs (docs/43): a task run in the coding agent's own cloud, on the person's own plan, instead
 * of on their computer. The person's computer starts it with the agent's own tool and sign-in, then
 * may go offline: the run goes on in the vendor's cloud, and the computer syncs it whenever it is
 * online. Ensemble holds none of the vendor's sign-ins, and never runs a cloud run of its own.
 */
import { z } from "zod";
import { UsageWindow, type CodeEngine } from "./subscriptions.js";

/**
 * The computer-side protocol (capabilities `cloudRuns`): 1 starts a cloud run a claim carries
 * (`cloud`), follows it, stops it where the vendor allows, and reports which agents can start one
 * (`cloudAgents`); 2 also starts an Agents-tab message's, from the folder the turn names by path and
 * with the thread so far. A computer without it never gets a cloud run.
 */
export const CLOUD_RUNS_API = 2;

/** The coding agents whose vendor has a cloud Ensemble can start on the person's plan. */
export const CLOUD_AGENTS = ["codex", "copilot-cli", "cursor-agent", "claude-code"] as const;
export type CloudAgent = (typeof CLOUD_AGENTS)[number];

export function isCloudAgent(value: string | null | undefined): value is CloudAgent {
  return (CLOUD_AGENTS as readonly string[]).includes(value ?? "");
}

export type CloudOffer = {
  /** What the vendor calls it. */
  name: string;
  /** How the computer starts it, in a few words. */
  startsWith: string;
  /** What the computer needs before it can start one. */
  needs: string;
  /** Ensemble reads its state and result while it runs. */
  follows: boolean;
  /** Ensemble can stop it. */
  stops: boolean;
  /** Where its work ends up. */
  lands: string;
  /** The plans that include it. */
  plans: string;
  /** How the plan counts it. */
  usage: string;
  /** It draws on the same allowance as the agent on the computer. */
  sharedLimits: boolean;
  /** What else it uses that the agent on the computer does not. */
  alsoUses?: string;
  /**
   * What it needs to know about where to work: a Codex environment (a repository the person set up
   * in Codex), a GitHub repository, or a folder on the computer whose branch is on GitHub.
   */
  where: "environment" | "repository" | "folder";
  /** Where the person sets it up. */
  setup: { label: string; url: string };
  /** Where the person sees their runs. */
  home: string;
  /** Which of the model, thinking and context picked in Ensemble the cloud takes, in one line. */
  tuning: string;
};

export const CLOUD_OFFERS: Record<CloudAgent, CloudOffer> = {
  codex: {
    name: "Codex cloud",
    startsWith: "codex cloud exec",
    needs: "Codex signed in with ChatGPT, and a Codex cloud environment for the repository",
    follows: true,
    stops: false,
    lands: "A diff in Codex: open a pull request there, or apply it on a computer",
    plans: "ChatGPT Plus, Pro, Business, Enterprise or Edu (not Free or Go)",
    usage: "Counts toward your plan's Codex limits, the same 5-hour and weekly windows as Codex on your computer. A cloud task uses more of them than a local message.",
    sharedLimits: true,
    where: "environment",
    setup: { label: "Codex environments", url: "https://chatgpt.com/codex/settings/environments" },
    home: "https://chatgpt.com/codex",
    tuning: "Codex cloud picks its own model and thinking for cloud tasks.",
  },
  "copilot-cli": {
    name: "Copilot cloud",
    startsWith: "GitHub's agent tasks API",
    needs: "A GitHub sign-in Ensemble can use: your GitHub connection (Settings, Connections), gh auth login, or a GitHub token on the computer",
    follows: true,
    stops: false,
    lands: "A draft pull request on a copilot/ branch",
    plans: "A paid Copilot plan, where the repository allows the cloud agent",
    usage: "Uses your Copilot AI credits, the same allowance as Copilot on your computer.",
    sharedLimits: true,
    alsoUses: "GitHub Actions minutes or cloud sandbox time for the agent's machine",
    where: "repository",
    setup: { label: "Copilot cloud settings", url: "https://github.com/settings/copilot/coding_agent" },
    home: "https://github.com/copilot/agents",
    tuning: "It takes the model when GitHub offers it to the cloud agent, else uses GitHub's choice. GitHub sets its thinking and context.",
  },
  "cursor-agent": {
    name: "Cursor cloud",
    startsWith: "Cursor's Cloud Agents API",
    needs: "A Cursor API key in Settings, Models, and Cursor connected to GitHub",
    follows: true,
    stops: true,
    lands: "A cursor/ branch, with a pull request when you ask for one",
    plans: "Cursor Premium, Super, Ultra or a team plan (not Plus)",
    usage: "Draws on your Cursor plan's usage pool, shared with the editor and the CLI. Other vendors' models bill at API prices.",
    sharedLimits: true,
    alsoUses: "on-demand spend past the included usage, up to the spend limit set in Cursor, which stops cloud agents when it is reached",
    where: "repository",
    setup: { label: "Cursor integrations", url: "https://cursor.com/dashboard?tab=integrations" },
    home: "https://cursor.com/agents",
    tuning: "It takes the model when Cursor offers it to cloud agents, else uses your Cursor default.",
  },
  "claude-code": {
    name: "Claude Code cloud",
    startsWith: "claude --cloud, in a terminal window",
    needs: "Claude Code signed in with a claude.ai plan, and a folder whose branch is on GitHub",
    follows: false,
    stops: false,
    lands: "A claude/ branch on GitHub; open the pull request from the session",
    plans: "Claude Pro, Max, Team or Enterprise",
    usage: "Counts toward the same 5-hour and weekly limits as the rest of your Claude use.",
    sharedLimits: true,
    where: "folder",
    setup: { label: "Claude Code cloud", url: "https://claude.ai/code" },
    home: "https://claude.ai/code",
    tuning: "It takes the model, thinking and 1M context picked here.",
  },
};

/** Why an agent's vendor offers no cloud run Ensemble can start, in words for the person. */
export const NO_CLOUD: Record<Exclude<CodeEngine, CloudAgent>, string> = {
  "grok-cli": "Grok Build has no cloud runs.",
  opencode: "OpenCode runs on your computer only. Its GitHub agent uses your own runners and keys.",
  "gemini-cli": "Google has no cloud runs for Gemini CLI, and Jules, its cloud agent, is shutting down.",
  antigravity: "Antigravity's remote agents start only from Antigravity itself. Google does not let other apps start them.",
  "mistral-vibe": "Mistral's Vibe on the web starts only from Le Chat. Vibe no longer hands work to it.",
  "qwen-code": "Qwen Code has no cloud runs.",
  "kimi-code": "Kimi Code has no cloud runs.",
};

export function cloudOfferFor(engine: string | null | undefined): CloudOffer | null {
  return isCloudAgent(engine) ? CLOUD_OFFERS[engine] : null;
}

/** The model a cloud run asks its vendor for: null for the agent's own default ("", "default", "auto"). */
export function cloudModel(model: string | null | undefined): string | null {
  const id = (model ?? "").trim();
  return id && !/^(default|auto)$/i.test(id) ? id.slice(0, 200) : null;
}

/** Why `engine` cannot run in its own cloud, or null when its vendor has one. */
export function noCloudReason(engine: CodeEngine): string | null {
  return isCloudAgent(engine) ? null : NO_CLOUD[engine];
}

const BRANCH = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*\/$)[A-Za-z0-9._/-]{1,200}$/;
export const GITHUB_REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

/**
 * What a cloud run needs to know beyond the task (an assignment's or a run profile's): the Codex
 * environment, the branch it starts from, and whether Cursor opens a pull request. The repository is
 * the assignment's (`repoUrl`) or its folder's own GitHub remote.
 */
export const CloudPlace = z
  .object({
    /** A Codex cloud environment, by its name or id as Codex shows it. Empty: the one that fits the repository. */
    environment: z.string().trim().max(120).optional(),
    /** The branch the run starts from. Empty: the folder's current branch, else the repository's default. */
    base: z.string().trim().max(200).refine((value) => value === "" || BRANCH.test(value), "Give a branch name git accepts.").optional(),
    /** Cursor: open a pull request when it finishes. Copilot always opens one; Codex and Claude leave it to the person. */
    pullRequest: z.boolean().optional(),
  })
  .strict();
export type CloudPlace = z.infer<typeof CloudPlace>;

/** One agent's cloud as a paired computer found it (capabilities `cloudAgents`). */
export const CloudAgentState = z.object({
  id: z.enum(CLOUD_AGENTS),
  /** The computer can start a run there now. */
  ready: z.boolean(),
  /** What to do first, in words for the person, when it cannot. */
  problem: z.string().max(300).nullable().optional(),
  /** The account the run goes to, as the tool reports it (the gh login, the Cursor key's email). */
  account: z.string().max(120).nullable().optional(),
  /** Codex: environments seen in its recent cloud tasks, newest first. */
  environments: z.array(z.object({ id: z.string().min(1).max(120), label: z.string().max(120).nullable() })).max(20).optional(),
  /**
   * An allowance that counts cloud runs apart from the agent's own plan limits, when the vendor reports one (Copilot's
   * Actions minutes, Cursor's on-demand spend limit). Absent, never empty or zero, when it does not.
   */
  limits: z.array(UsageWindow).max(4).optional(),
  /**
   * The agent's tool here starts its cloud only from a terminal window (Codex 0.175 and later, which has no `codex cloud`):
   * the run is handed off there and Ensemble does not follow it.
   */
  handoff: z.boolean().optional(),
  checkedAt: z.string().max(40),
});
export type CloudAgentState = z.infer<typeof CloudAgentState>;

/** A computer's `cloudAgents` capability; rows that do not parse are left out. Empty for a computer without `cloudRuns`. */
export function parseCloudAgents(capabilities: unknown): CloudAgentState[] {
  const caps = capabilities && typeof capabilities === "object" ? (capabilities as { cloudRuns?: unknown; cloudAgents?: unknown }) : {};
  if (typeof caps.cloudRuns !== "number" || caps.cloudRuns < 1 || !Array.isArray(caps.cloudAgents)) return [];
  return caps.cloudAgents.flatMap((row) => {
    const parsed = CloudAgentState.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

function cloudRunsLevel(capabilities: unknown): number {
  const value = capabilities && typeof capabilities === "object" ? (capabilities as { cloudRuns?: unknown }).cloudRuns : undefined;
  return typeof value === "number" ? value : 0;
}

/** Whether a computer starts cloud runs at all (capabilities `cloudRuns`). */
export function computerStartsCloudRuns(capabilities: unknown): boolean {
  return cloudRunsLevel(capabilities) >= 1;
}

/** Whether a computer starts an Agents-tab message in a cloud (capabilities `cloudRuns` 2). */
export function computerStartsCloudTurns(capabilities: unknown): boolean {
  return cloudRunsLevel(capabilities) >= 2;
}

/**
 * How a cloud run stands, in Ensemble's words: `starting` (the computer has it), `running`, `waiting`
 * (the vendor waits for the person in its own app), `finished`, `failed`, `stopped`, or `handed_off`
 * (started in a terminal on the computer, which Ensemble cannot follow: Claude Code cloud).
 */
export const CLOUD_STATUSES = ["starting", "running", "waiting", "finished", "failed", "stopped", "handed_off"] as const;
export type CloudStatus = (typeof CLOUD_STATUSES)[number];
const ENDED: ReadonlySet<CloudStatus> = new Set(["finished", "failed", "stopped", "handed_off"]);

export function cloudEnded(status: CloudStatus): boolean {
  return ENDED.has(status);
}

const https = z
  .string()
  .max(2000)
  .refine((value) => {
    try {
      return new URL(value).protocol === "https:";
    } catch {
      return false;
    }
  }, "Links must be https.");

/** A cloud run as its computer last saw it, kept on the job (`workspace_jobs.cloud`). */
export const CloudRunState = z.object({
  agent: z.enum(CLOUD_AGENTS),
  /** The vendor's id for it: a Codex task, a Copilot session, a Cursor agent, a Claude session. Null until known. */
  ref: z.string().max(200).nullable(),
  /** Copilot: the job gh created, while its session is not known yet. */
  job: z.string().max(200).nullable().optional(),
  /**
   * Copilot: how its computer reaches it. `api`: GitHub's agent tasks API with a GitHub sign-in on the computer;
   * `web`: the same API, called by Ensemble on the web with the person's GitHub connection; unset: gh's agent-task.
   */
  via: z.enum(["api", "web"]).nullable().optional(),
  /** Where the person opens it. */
  url: https.nullable(),
  status: z.enum(CLOUD_STATUSES),
  /** The vendor's own word for its state ("in_progress", "ready", "RUNNING"). */
  vendorStatus: z.string().max(60).nullable().optional(),
  /** One line of what it is doing or how it ended. */
  progress: z.string().max(300).nullable().optional(),
  /** owner/repo on GitHub. */
  repo: z.string().max(200).nullable().optional(),
  /** The branch it started from, and the one it works on when the vendor says. */
  base: z.string().max(200).nullable().optional(),
  branch: z.string().max(200).nullable().optional(),
  environment: z.string().max(120).nullable().optional(),
  pullRequest: https.nullable().optional(),
  diff: z.object({ files: z.number().int().min(0), added: z.number().int().min(0), removed: z.number().int().min(0) }).nullable().optional(),
  /** The model it was started with, as the vendor took it. Unset: the cloud's own choice. */
  model: z.string().max(200).nullable().optional(),
  /** The model picked in Ensemble that this cloud did not offer: it ran its own choice instead. */
  modelSkipped: z.string().max(200).nullable().optional(),
  startedAt: z.string().max(40),
  /** The last time its computer read it from the vendor. */
  syncedAt: z.string().max(40),
});
export type CloudRunState = z.infer<typeof CloudRunState>;

/** A job's `cloud` column, when it holds a valid state. */
export function cloudRunOf(value: unknown): CloudRunState | null {
  const parsed = CloudRunState.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** What a cloud run's end makes of its job. A hand-off ends the job; the work goes on in the vendor's app. */
export function cloudOutcome(status: CloudStatus): "succeeded" | "failed" | "cancelled" | null {
  if (status === "finished" || status === "handed_off") return "succeeded";
  if (status === "failed") return "failed";
  if (status === "stopped") return "cancelled";
  return null;
}

/** Codex cloud's task status (`codex cloud list --json`: pending, ready, applied, error). */
export function codexCloudStatus(value: string): CloudStatus {
  const status = value.trim().toLowerCase();
  if (status === "ready" || status === "applied") return "finished";
  if (status === "error") return "failed";
  return "running";
}

/** A Copilot cloud agent session's state (`gh agent-task view --json state`). */
export function copilotCloudStatus(value: string): CloudStatus {
  const state = value.trim().toLowerCase();
  if (state === "completed") return "finished";
  if (state === "failed" || state === "timed_out") return "failed";
  if (state === "cancelled") return "stopped";
  if (state === "waiting_for_user" || state === "idle") return "waiting";
  return "running";
}

/** A Cursor cloud agent's status (`GET /v0/agents/{id}`: CREATING, RUNNING, FINISHED, ERROR, EXPIRED). */
export function cursorCloudStatus(value: string): CloudStatus {
  const status = value.trim().toUpperCase();
  if (status === "FINISHED") return "finished";
  if (status === "ERROR" || status === "EXPIRED") return "failed";
  if (status === "CANCELLED" || status === "STOPPED") return "stopped";
  return "running";
}

/** The card's words for a cloud run: "Working in Codex cloud", "Done in Copilot cloud agent". */
export function cloudStatusLabel(state: Pick<CloudRunState, "agent" | "status">): string {
  const name = CLOUD_OFFERS[state.agent].name;
  switch (state.status) {
    case "starting":
      return `Starting in ${name}`;
    case "running":
      return `Working in ${name}`;
    case "waiting":
      return `Waiting for you in ${name}`;
    case "finished":
      return `Done in ${name}`;
    case "failed":
      return `Failed in ${name}`;
    case "stopped":
      return `Stopped in ${name}`;
    case "handed_off":
      return `Opened in ${name}`;
  }
}

/** "owner/repo" from a GitHub URL (https or ssh) or an owner/repo name; null for anything else. */
export function githubRepoOf(value: string | null | undefined): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  if (GITHUB_REPO.test(raw)) return raw.replace(/\.git$/, "");
  const ssh = /^(?:ssh:\/\/)?git@github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(raw);
  if (ssh) return `${ssh[1]}/${ssh[2]}`;
  try {
    const url = new URL(raw);
    if (url.hostname.toLowerCase() !== "github.com" && url.hostname.toLowerCase() !== "www.github.com") return null;
    const [owner, repo] = url.pathname.replace(/^\/+/, "").split("/");
    if (!owner || !repo) return null;
    const name = `${owner}/${repo.replace(/\.git$/, "")}`;
    return GITHUB_REPO.test(name) ? name : null;
  } catch {
    return null;
  }
}

/** How each cloud's own allowance is fixed when it runs out, in a clause after "until <date>". */
const QUOTA_FIX: Record<CloudAgent, string> = {
  codex: "or check your ChatGPT plan's Codex usage",
  "copilot-cli": "or raise your Actions budget in GitHub's billing settings",
  "cursor-agent": "or raise the spend limit in Cursor's dashboard",
  "claude-code": "or check your Claude plan's usage",
};

/** "January 1": the day an allowance starts over, as the vendor gives it (in UTC, as GitHub and Cursor count). */
export function quotaResetDay(resetsAt: string | null | undefined): string | null {
  const at = resetsAt ? new Date(resetsAt) : null;
  if (!at || Number.isNaN(at.getTime())) return null;
  return at.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
}

/** An allowance's name in a sentence: "Actions minutes", "on-demand spend". */
function quotaName(window: Pick<UsageWindow, "label">): string {
  return window.label.trim().replace(/^On-demand\b/, "on-demand");
}

/**
 * The cloud allowance a computer reported as used up now (docs/43): at 100%, one the vendor stops at (`stops`), and not
 * past its reset. Null when none is, and when the vendor reported none: an allowance that is not known never blocks.
 */
export function cloudQuotaOut(state: Pick<CloudAgentState, "limits"> | null | undefined, now = Date.now()): UsageWindow | null {
  return (
    state?.limits?.find((window) => {
      if (window.stops !== true || window.usedPercent < 100) return false;
      const reset = window.resetsAt ? new Date(window.resetsAt).getTime() : Number.NaN;
      return Number.isNaN(reset) || reset > now;
    }) ?? null
  );
}

/** Why a cloud run cannot start while `window` is used up, in one sentence: "Copilot cloud is out of Actions minutes until January 1, …". */
export function cloudQuotaText(agent: CloudAgent, window: Pick<UsageWindow, "label" | "resetsAt">): string {
  const day = quotaResetDay(window.resetsAt);
  return `${CLOUD_OFFERS[agent].name} is out of ${quotaName(window)}${day ? ` until ${day}` : ""}. Wait for it to start over, ${QUOTA_FIX[agent]}.`;
}

/** Why a cloud run cannot start now because its own allowance is used up; null when nothing reported says so. */
export function cloudQuotaBlock(agent: CloudAgent, state: Pick<CloudAgentState, "limits"> | null | undefined, now = Date.now()): string | null {
  const window = cloudQuotaOut(state, now);
  return window ? cloudQuotaText(agent, window) : null;
}
