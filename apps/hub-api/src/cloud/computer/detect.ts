/**
 * Which agents' clouds this computer can start a run in now (docs/43), reported to the web in the heartbeat
 * as `capabilities.cloudAgents`. Checked with the vendors' own tools, at most every ten minutes (two while one cannot
 * start), and again when the person asks (Check again) or right before a run starts.
 */
import { CLOUD_AGENTS, type CloudAgent, type CloudAgentState, type SubscriptionAgent } from "@ensemble/shared-types";
import { cachedAgents, detectAgents } from "../../subscriptions/detect.js";
import { detectClaudeCloud } from "./claude.js";
import { detectCodexCloud } from "./codex.js";
import { detectCopilotCloud } from "./copilot.js";
import { detectCursorCloud } from "./cursor.js";

const FRESH_MS = 10 * 60_000;
/** A cloud that cannot start yet is checked again sooner, so a sign-in made since (a GitHub connection, a key) counts. */
const RETRY_MS = 2 * 60_000;
let held: { at: number; rows: CloudAgentState[] } | null = null;
let pending: Promise<CloudAgentState[]> | null = null;

async function check(id: CloudAgent, agents: SubscriptionAgent[], at: string): Promise<CloudAgentState> {
  const agent = agents.find((row) => row.id === id);
  try {
    if (id === "codex") return await detectCodexCloud(agent, at);
    if (id === "copilot-cli") return await detectCopilotCloud(at);
    if (id === "cursor-agent") return await detectCursorCloud(at);
    return await detectClaudeCloud(agent, at);
  } catch (error) {
    return { id, ready: false, problem: `The check did not finish: ${(error instanceof Error ? error.message : String(error)).slice(0, 200)}`, checkedAt: at };
  }
}

export function detectCloudAgents(options: { force?: boolean } = {}): Promise<CloudAgentState[]> {
  if (!options.force && held && Date.now() - held.at < (held.rows.every((row) => row.ready) ? FRESH_MS : RETRY_MS)) return Promise.resolve(held.rows);
  pending ??= (async () => {
    const agents = cachedAgents() ?? (await detectAgents().catch(() => []));
    const at = new Date().toISOString();
    const rows = await Promise.all(CLOUD_AGENTS.map((id) => check(id, agents, at)));
    held = { at: Date.now(), rows };
    return rows;
  })().finally(() => {
    pending = null;
  });
  return pending;
}

/** The last check, without waiting for a new one. */
export function cachedCloudAgents(): CloudAgentState[] | null {
  return held?.rows ?? null;
}

export function forgetCloudAgentsForTests(): void {
  held = null;
}
