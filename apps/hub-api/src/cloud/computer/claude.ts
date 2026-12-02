/**
 * Claude Code on the web (docs/43). Anthropic starts a cloud session only from an interactive terminal
 * (`claude --cloud "<task>"`; with `--print` Claude Code refuses: "Starting a new cloud session with --cloud
 * is interactive only"), and offers no way for a program to read a cloud session's state. So the computer
 * opens a terminal window in the run's folder running exactly that, with the person's own Claude Code and
 * sign-in, and the run is handed off: Ensemble links to claude.ai/code and follows it no further. The model,
 * its 1M window and thinking level go with `--model` and `--effort`, which Claude Code itself passes with
 * `--cloud` when it moves a session to the cloud.
 */
import { CLOUD_OFFERS, claudeLaunch, type CloudAgentState, type CloudRunState, type SubscriptionAgent } from "@ensemble/shared-types";
import { claudeBinary } from "../../subscriptions/detect.js";
import { openLink } from "../../workspace/handoff.js";
import { CloudStartError, noScreen, type CloudRepo } from "./tool.js";
import type { CloudTuning } from "./run.js";

export { noScreen };

const NO_SCREEN = "Claude Code on the web starts only from a terminal window, and this computer has no screen to open one. Start it from a computer with a desktop.";

export async function detectClaudeCloud(agent: SubscriptionAgent | undefined, checkedAt: string): Promise<CloudAgentState> {
  const base = { id: "claude-code" as const, checkedAt };
  if (!agent) return { ...base, ready: false, problem: "Claude Code is not on this computer." };
  if (agent.signedIn === false) return { ...base, ready: false, problem: "Sign in to Claude Code with your claude.ai plan (claude auth login)." };
  if (noScreen()) return { ...base, ready: false, problem: NO_SCREEN };
  return { ...base, ready: true };
}

/** Claude Code's arguments for a cloud session: the model, its window and thinking level as `claudeLaunch` makes them, then the task. */
export function claudeCloudArgs(prompt: string, tuning?: CloudTuning): { args: string[]; model: string | null } {
  const launch = claudeLaunch({ model: tuning?.model ?? null, effort: tuning?.effort ?? null, context: tuning?.context ?? null });
  return { args: [...(launch.model ? ["--model", launch.model] : []), ...(launch.effort ? ["--effort", launch.effort] : []), "--cloud", prompt], model: launch.model };
}

export async function startClaudeCloud(input: { prompt: string; repo: CloudRepo; tuning?: CloudTuning }, open: typeof openLink = openLink): Promise<{ state: CloudRunState; summary: string }> {
  if (!input.repo.folder) throw new CloudStartError(`${CLOUD_OFFERS["claude-code"].name} starts from a folder on this computer whose branch is on GitHub. Choose the folder in Assign.`);
  if (noScreen()) throw new CloudStartError(NO_SCREEN);
  const claude = await claudeBinary();
  if (!claude) throw new CloudStartError("Claude Code is not on this computer. Install it, or the Claude app, and sign in.");
  const cloud = claudeCloudArgs(input.prompt, input.tuning);
  await open({ url: null, commands: [], terminal: { folder: input.repo.folder, program: claude.path, args: [...(claude.args ?? []), ...cloud.args] } }).catch((error: unknown) => {
    throw new CloudStartError(`A terminal window could not be opened on this computer, and Claude Code starts cloud sessions only from one: ${error instanceof Error ? error.message.slice(0, 160) : String(error)}`);
  });
  const now = new Date().toISOString();
  const unpushed = input.repo.unpushed ? ` ${input.repo.unpushed} commit${input.repo.unpushed === 1 ? " is" : "s are"} not pushed yet, so the cloud session does not see ${input.repo.unpushed === 1 ? "it" : "them"}.` : "";
  return {
    state: {
      agent: "claude-code",
      ref: null,
      url: CLOUD_OFFERS["claude-code"].home,
      status: "handed_off",
      vendorStatus: null,
      progress: "Started from a terminal window on this computer",
      repo: input.repo.repo,
      base: input.repo.base,
      model: cloud.model,
      startedAt: now,
      syncedAt: now,
    },
    summary: `Started in Claude Code on the web from a terminal window on this computer, on ${input.repo.repo}${input.repo.base ? ` (${input.repo.base})` : ""}. Follow it, and open its pull request, at claude.ai/code. Ensemble cannot read a cloud session's progress: mark the task done in Ensemble when it is.${unpushed}`,
  };
}
