/**
 * Cursor's cloud agents (docs/43), through Cursor's Cloud Agents API with a Cursor API key: the one saved in Settings,
 * Models (on the account, or on this computer), else CURSOR_API_KEY in this computer's environment (the variable
 * Cursor's agent reads for its own headless sign-in). Cursor's agent on the computer otherwise signs in with a browser
 * login no other program may use, and starts a cloud agent only from its interactive prompt, so a key is the one way a
 * program can. Endpoints follow Cursor's API v0 (cursor.com/docs/cloud-agent/api/endpoints).
 */
import { cursorCloudStatus, type CloudAgentState, type CloudRunState } from "@ensemble/shared-types";
import { env } from "../../config.js";
import { resolveCredential } from "../../runtime/credentials.js";
import { cursorCloudLimits } from "../quota.js";
import { CloudStartError, type CloudRepo } from "./tool.js";

const API = "https://api.cursor.com/v0";
export const CURSOR_KEY_MISSING = "Cursor's cloud agents need a Cursor API key (Settings, Models); the browser sign-in of Cursor's agent cannot start them.";

type CursorAgent = {
  id?: string;
  name?: string;
  status?: string;
  summary?: string;
  source?: { repository?: string; ref?: string };
  target?: { branchName?: string; url?: string; prUrl?: string; autoCreatePr?: boolean };
};

async function cursorKey(): Promise<string | null> {
  const credential = await resolveCredential(env.ENSEMBLE_DEV_USER_ID, "cursor").catch(() => null);
  return credential?.secret || process.env.CURSOR_API_KEY?.trim() || null;
}

async function call<T>(key: string, method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Basic ${Buffer.from(`${key}:`).toString("base64")}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000),
    redirect: "error",
  });
  const text = await response.text();
  if (!response.ok) {
    let message = text.slice(0, 200);
    try {
      const parsed = JSON.parse(text) as { error?: unknown; message?: unknown };
      message = String(parsed.error ?? parsed.message ?? message).slice(0, 200);
    } catch {
      // Not JSON: the text as it came.
    }
    const error = new Error(response.status === 401 || response.status === 403 ? `Cursor refused the API key (${response.status}). ${CURSOR_KEY_MISSING}` : `Cursor answered ${response.status}: ${message}`);
    (error as Error & { status?: number }).status = response.status;
    throw error;
  }
  return (text ? JSON.parse(text) : {}) as T;
}

export async function detectCursorCloud(checkedAt: string): Promise<CloudAgentState> {
  const base = { id: "cursor-agent" as const, checkedAt };
  const key = await cursorKey();
  if (!key) return { ...base, ready: false, problem: CURSOR_KEY_MISSING };
  try {
    const me = await call<{ userEmail?: string; apiKeyName?: string }>(key, "GET", "/me");
    const limits = await cursorCloudLimits(key, me.userEmail ?? null);
    return { ...base, ready: true, account: me.userEmail ?? me.apiKeyName ?? null, ...(limits ? { limits } : {}) };
  } catch (error) {
    return { ...base, ready: false, problem: (error instanceof Error ? error.message : String(error)).slice(0, 300) };
  }
}

function stateOf(state: CloudRunState, agent: CursorAgent): CloudRunState {
  return {
    ...state,
    ref: agent.id ?? state.ref,
    status: agent.status ? cursorCloudStatus(agent.status) : state.status,
    vendorStatus: agent.status ?? state.vendorStatus ?? null,
    url: agent.target?.url?.startsWith("https://") ? agent.target.url : state.url,
    branch: agent.target?.branchName ?? state.branch ?? null,
    pullRequest: agent.target?.prUrl?.startsWith("https://") ? agent.target.prUrl : (state.pullRequest ?? null),
    progress: agent.name ? agent.name.slice(0, 300) : state.progress,
  };
}

/**
 * Starts a cloud agent with the model asked for (`model`, null for Cursor's default). Cursor offers cloud agents only some
 * models, named as in its API's model list, which can differ from the names its agent on the computer uses: a model it
 * refuses (400 or 422) is dropped, and the agent starts with the account's default.
 */
export async function startCursorCloud(input: { prompt: string; repo: CloudRepo; pullRequest: boolean; model?: string | null }): Promise<CloudRunState> {
  const key = await cursorKey();
  if (!key) throw new CloudStartError(CURSOR_KEY_MISSING);
  const body = {
    prompt: { text: input.prompt },
    source: { repository: `https://github.com/${input.repo.repo}`, ...(input.repo.base ? { ref: input.repo.base } : {}) },
    target: { autoCreatePr: input.pullRequest },
  };
  const model = input.model?.trim() || null;
  const fail = (error: unknown): never => {
    throw new CloudStartError(`Cursor did not start a cloud agent: ${error instanceof Error ? error.message : String(error)}`);
  };
  let agent: CursorAgent | null = null;
  if (model) {
    agent = await call<CursorAgent>(key, "POST", "/agents", { ...body, model }).catch((error: unknown) => {
      const status = (error as { status?: number }).status;
      return status === 400 || status === 422 ? null : fail(error);
    });
  }
  const tookModel = Boolean(agent);
  agent ??= await call<CursorAgent>(key, "POST", "/agents", body).catch(fail);
  if (!agent.id) throw new CloudStartError("Cursor did not say which cloud agent it started.", "failed");
  const now = new Date().toISOString();
  return stateOf({ agent: "cursor-agent", ref: agent.id, url: `https://cursor.com/agents?id=${encodeURIComponent(agent.id)}`, status: "running", repo: input.repo.repo, base: input.repo.base, model: tookModel ? model : null, modelSkipped: model && !tookModel ? model : null, startedAt: now, syncedAt: now }, agent);
}

/** The cloud agent's conversation as log lines: who spoke, then what they said. */
export function cursorLog(messages: Array<{ type?: string; text?: string }>): string {
  return messages
    .filter((message) => typeof message.text === "string" && message.text.trim())
    .map((message) => `${message.type === "user_message" ? "You" : "Cursor"}: ${message.text!.trim()}\n`)
    .join("\n");
}

export async function readCursorCloud(state: CloudRunState): Promise<{ state: CloudRunState; log?: string; summary?: string }> {
  const key = await cursorKey();
  if (!key) throw new Error(CURSOR_KEY_MISSING);
  if (!state.ref) return { state };
  const agent = await call<CursorAgent>(key, "GET", `/agents/${encodeURIComponent(state.ref)}`);
  const next = stateOf(state, agent);
  const conversation = await call<{ messages?: Array<{ type?: string; text?: string }> }>(key, "GET", `/agents/${encodeURIComponent(state.ref)}/conversation`).catch(() => null);
  const log = conversation?.messages ? cursorLog(conversation.messages) : undefined;
  if (next.status === "running" || next.status === "waiting") return { state: next, log };
  const last = conversation?.messages?.filter((message) => message.type === "assistant_message" && message.text?.trim()).at(-1)?.text?.trim();
  const said = (agent.summary ?? last ?? "").slice(0, 4000);
  const where = next.pullRequest ? ` Pull request: ${next.pullRequest}.` : next.branch ? ` Branch: ${next.branch}.` : "";
  return { state: next, log, summary: `${said || `Cursor's cloud agent ${next.status === "finished" ? "finished" : `ended (${agent.status ?? next.status})`}.`}${where}` };
}

/** Stops the cloud agent; Cursor keeps what it pushed. */
export async function stopCursorCloud(state: CloudRunState): Promise<boolean> {
  const key = await cursorKey();
  if (!key || !state.ref) return false;
  await call(key, "POST", `/agents/${encodeURIComponent(state.ref)}/stop`);
  return true;
}
