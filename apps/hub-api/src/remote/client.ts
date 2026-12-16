/**
 * The Mac's calls to Ensemble on the web. Doc 25 §4.1, and only those routes.
 * The device token stays in this process; it is never written to a child environment.
 */
import { randomUUID } from "node:crypto";
import { EVIDENCE_HEADERS, INSTANCE_HEADER, ROUTES, type ActivityPost, type CodeAnswer, type EvidenceMeta, type FileAnswer, type ChannelMessage, type LiveEndedPost, type LiveFramePost, type LoginStatePost, type NodeCliLoginPost, type NodeDeviceCodePost, type ObservedSettings, type RunLoginPost, type Outcome, type ResultLink, type RunTotals, type SessionChoicePost, type TerminalChunk, type UploadedFile, type UploadedStep } from "./contract.js";
import { cliApiBase, UsageWindow, type CloudRunState } from "@ensemble/shared-types";
import { hideSecretsDeep } from "../lib/redact.js";
import type { FileChangeReport } from "./node-files.js";
import type { OwnAsk, OwnToolEvent } from "../subscriptions/bridge.js";
import type { RunContext } from "../workspace/run-context.js";
import type { AgentTask } from "../cloud/agent-tasks.js";

function channelBase(base: string): string {
  const channel = process.env.ENSEMBLE_CLI_CHANNEL;
  if (channel !== "testing" && channel !== "production") return base;
  try { return cliApiBase(base, channel); }
  catch (error) { throw new RemoteError(400, error instanceof Error ? error.message : "This server belongs to another CLI channel."); }
}

export class RemoteError extends Error {
  readonly expose = true;
  readonly statusCode: number;
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "RemoteError";
    this.statusCode = status || 502;
  }
}

/** This runtime process, on its event stream and its calls (`INSTANCE_HEADER`). */
export const RUNTIME_INSTANCE = randomUUID();

export function remoteApiBase(): string | null {
  const fromEnv = process.env.ENSEMBLE_REMOTE_API?.trim();
  return fromEnv ? channelBase(fromEnv.replace(/\/+$/, "")) : null;
}

/** A base the person typed, or the ENSEMBLE_REMOTE_API override. http(s) only. */
export function checkApiBase(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new RemoteError(400, "Give the address of Ensemble on the web, starting with https://.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new RemoteError(400, "The address has to start with https://.");
  if (url.username || url.password) throw new RemoteError(400, "The address cannot contain a password.");
  return channelBase(url.origin + url.pathname.replace(/\/+$/, ""));
}

export interface HostedClient {
  reportFileChanges?(body: FileChangeReport): Promise<void>;
  unpairSelf(): Promise<void>;
  /** The account this computer is paired with, or null when the server does not say. */
  owner?(): Promise<string | null>;
  heartbeat(body: { runningJobIds: string[]; appVersion: string; capabilities: unknown }): Promise<{ cancel: string[] }>;
  claim(): Promise<{ status: number; body: unknown }>;
  progress(jobId: string, leaseToken: string, body: { status?: string; progress: string; events: unknown[]; logs?: { seqFrom: number; seqTo: number; text: string }; steps?: UploadedStep[]; observed?: ObservedSettings; cloud?: CloudRunState }): Promise<void>;
  /** The cloud runs this computer follows (protocol 10, docs/43); null from a server without the route. */
  cloudRuns?(): Promise<unknown[] | null>;
  /** Whether the person's GitHub connection reaches Copilot's cloud agent (docs/43); null from a server without the route. */
  cloudGithub?(): Promise<{ ready: boolean; account: string | null; problem?: string | null; limits?: UsageWindow[] } | null>;
  /** A Copilot cloud run's GitHub call made by the web with the person's GitHub connection (cloud/routes.ts). */
  copilotTask?(jobId: string, leaseToken: string, body: { op: "start"; repo: string; base: string | null; prompt: string } | { op: "read"; repo: string; task: string }): Promise<{ task: AgentTask; pullRequest?: string | null; model?: string | null; modelSkipped?: string | null }>;
  ask(jobId: string, leaseToken: string, body: Record<string, unknown>): Promise<{ decisionId: string }>;
  decision(decisionId: string, timeoutSeconds: number, signal: AbortSignal): Promise<unknown>;
  /** Answered here: the card on the web closes with the same answer. Older servers answer 404. */
  closeDecision(decisionId: string, body: { decision: "allow" | "deny" | "expired"; reason: string | null }): Promise<void>;
  complete(jobId: string, leaseToken: string, body: { outcome: Outcome; summary: string; results: ResultLink[]; totals?: RunTotals; report?: unknown; codeTurn?: unknown; completion?: unknown; runContext?: RunContext }): Promise<void>;
  /**
   * One file the run's worker attached (protocol 6), its bytes as the body, before complete. "stored" or
   * "refused" (the server said no to this file: not sent again); "unsupported" for a server without the route.
   */
  uploadEvidence?(jobId: string, leaseToken: string, meta: EvidenceMeta, bytes: Uint8Array): Promise<{ result: "stored" | "refused" | "unsupported"; error?: string }>;
  /** Output of a node tool command, in order (protocol 6). False: nobody reads it any more. */
  toolOutput(runId: string, chunk: TerminalChunk & { wake?: boolean; timedOut?: boolean }): Promise<boolean>;
  /**
   * A file the web asked for by its upload id (protocol 7): a node's capture, or a held file the owner
   * released or previews. "gone": nobody waits for it any more.
   */
  uploadEvidenceFile?(uploadId: string, meta: EvidenceMeta, bytes: Uint8Array): Promise<{ result: "stored" | "refused" | "gone"; error?: string; evidence?: unknown }>;
  /** The latest small picture of a run's browser tab (protocol 7). False: the web no longer takes it. */
  liveFrame?(jobId: string, frame: LiveFramePost): Promise<boolean>;
  /** A run's agent waits for its owner to sign in (protocol 8): the card's id, or null when the web raises none for this run. */
  runLogin?(jobId: string, body: RunLoginPost): Promise<{ decisionId: string | null }>;
  /** One encrypted frame of a takeover (protocol 8, B21). False: the takeover is over on the web. */
  takeoverFrame?(takeoverId: string, message: ChannelMessage): Promise<boolean>;
  /** This computer ended a takeover itself. */
  takeoverState?(takeoverId: string, body: { state: "ended"; reason: string }): Promise<void>;
  /** A sign-in changed here by itself (logins 2): seen done, gone, expired. False: the server has no such route. */
  loginState?(loginId: string, body: LoginStatePost): Promise<boolean>;
  /** A node's terminal session or watched tab ended here (`capabilities.live`): its live card ends. */
  liveEnded?(liveId: string, body: LiveEndedPost): Promise<void>;
  /** A sign-in code a node's command printed, or how it ended (`cliLogins`). False: the web has no such command or route. */
  nodeDeviceCode?(body: NodeDeviceCodePost): Promise<boolean>;
  /** A sign-in page a node's command opened (`cliLogins`): the card's id, or null when the web raised none. */
  nodeCliLogin?(body: NodeCliLoginPost): Promise<{ decisionId: string | null }>;
  /** Protocol 5: a new lease for a run this computer still has after its lease ran out, or why not. */
  reattach?(jobId: string, body: { leaseToken: string; status: "running" | "waiting_approval" | "finished" }): Promise<{ leaseToken: string } | { refused: string }>;
  /** Protocol 5: carry on a run this computer lost by restarting; the new run comes with the next claim. */
  resume?(jobId: string, body: { leaseToken: string; reason: string }): Promise<{ jobId: string } | { refused: string }>;
  downloadAttachment?(jobId: string, leaseToken: string, fileId: string, maxBytes: number): Promise<Uint8Array>;
  /** A run's context tool answered on the web for the job's space (workspace/context-tools.ts). */
  jobContext?(jobId: string, leaseToken: string, body: { name: string; args: Record<string, unknown> }): Promise<string>;
  /** A run's Ensemble action (ensemble_actions or ensemble_act) answered on the web for the job's space. */
  jobAct?(jobId: string, leaseToken: string, body: { name: string; args: Record<string, unknown> }): Promise<string>;
  /** A team lead's run tool answered on the web, where the roles' threads are made (roles/team-run.ts). */
  jobTeam?(jobId: string, leaseToken: string, body: { name: string; args: Record<string, unknown> }): Promise<string>;
  /** How this computer chose a claimed run's agent session; the run the web linked it to, or null. False: the web has no such route. */
  sessionChoice?(jobId: string, leaseToken: string, body: SessionChoicePost): Promise<{ continues: string | null } | false>;
  /** A file of the owner's Files a node puts on this computer (files `save`), by the download id the web gave; at most `maxBytes`. */
  downloadNodeFile?(downloadId: string, maxBytes: number): Promise<Uint8Array>;
  /** The text of files the run changed (protocol 3), before complete. */
  uploadFiles(jobId: string, leaseToken: string, files: UploadedFile[]): Promise<void>;
  /** The answer to a `files.request`. */
  answerFiles(requestId: string, answer: FileAnswer): Promise<void>;
  /** The answer to a `code.request` or `terminal.request` (protocol 4). */
  answerCode(requestId: string, answer: CodeAnswer): Promise<void>;
  /**
   * Takes a relayed request that changes something here before acting on it. "taken": another runtime of
   * this computer took it and answers it; "gone": nobody waits for it. A server without the route: "claimed".
   */
  claimRequest?(requestId: string): Promise<"claimed" | "taken" | "gone">;
  /** One chunk of a web terminal command's output, in order. False: the web stopped listening. */
  terminalOutput(runId: string, chunk: TerminalChunk): Promise<boolean>;
  events(onFrame: (event: string, data: unknown) => void, signal: AbortSignal): Promise<void>;
  /** An assistant turn the web handed this computer; null when it has already ended. A 409 (`RemoteError`): another runtime of this computer took it. */
  assistantTurn(turnId: string): Promise<unknown | null>;
  /** A file attached to the turn's message, at most `maxBytes`; null when the turn ended or the file is gone. */
  assistantFile(turnId: string, fileId: string, options: { maxBytes: number; signal: AbortSignal }): Promise<Uint8Array | null>;
  assistantTool(turnId: string, body: { name: string; input: unknown }): Promise<unknown>;
  /** Asks the node's owner about one of the agent's own calls; the web holds it until they answer, at most 90 seconds. */
  assistantAsk(turnId: string, body: OwnAsk): Promise<unknown>;
  /** Reply text in order, with the agent's own calls in a node's turn. `stop`: the person stopped the turn, or it ended. */
  assistantStream(turnId: string, body: { seq: number; text: string; status?: string; tools?: OwnToolEvent[] }): Promise<{ stop: boolean }>;
  assistantDone(turnId: string, body: unknown): Promise<void>;
  /** Entries of the owner's AI activity log made here. False: a server without the route (they stay on this computer). */
  activity?(body: ActivityPost): Promise<boolean>;
}

async function send(base: string, token: string, method: string, path: string, json?: unknown, signal?: AbortSignal): Promise<{ status: number; body: unknown }> {
  channelBase(base);
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, [INSTANCE_HEADER]: RUNTIME_INSTANCE, ...(json === undefined ? {} : { "content-type": "application/json" }) },
      // A saved run secret's value never leaves the computer, whatever a run printed (lib/run-secrets.ts).
      body: json === undefined ? undefined : JSON.stringify(hideSecretsDeep(json)),
      signal,
      ...(process.env.ENSEMBLE_CLI_CHANNEL === "testing" ? { redirect: "error" } : {}),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new RemoteError(0, "Ensemble on the web is not reachable.");
  }
  const text = await response.text();
  const body = text ? safeJson(text) : null;
  // 401: the computer was removed. 403: the caller is not the paired computer.
  // Either one is final; the loop must not wait for the next heartbeat.
  if (response.status === 401 || response.status === 403) throw authError(response.status, body);
  return { status: response.status, body };
}

/** A gateway in front of Ensemble on the web that had no answer from it (it restarts, or the connection behind it dropped). */
export function noAnswer(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { error: text.slice(0, 300) };
  }
}

function messageOf(body: unknown, fallback: string): string {
  if (typeof body === "object" && body !== null && typeof (body as { error?: unknown }).error === "string") return (body as { error: string }).error;
  return fallback;
}

/**
 * Whether this runtime may act on a relayed request that changes something here: it took the request,
 * or the server has no single claims. False when another runtime of this computer took it, nobody waits
 * for it any more, or the claim could not be made (the web then times out and says so).
 */
export async function claimedHere(client: Pick<HostedClient, "claimRequest">, requestId: string): Promise<boolean> {
  if (!client.claimRequest) return true;
  try {
    return (await client.claimRequest(requestId)) === "claimed";
  } catch (error) {
    if (authRejected(error)) throw error;
    return false;
  }
}

/** A device route refused the token. 401 is removal; 403 is the wrong caller. */
export function authRejected(error: unknown): error is RemoteError {
  return error instanceof RemoteError && (error.status === 401 || error.status === 403);
}

function authError(status: number, body: unknown): RemoteError {
  const fallback = status === 403 ? "Only the paired computer can call this." : "This computer is no longer paired.";
  return new RemoteError(status, messageOf(body, fallback));
}

/** `device.revoked` is the frame the server writes before it closes the stream. */
export function deviceRemovedEvent(event: string): boolean {
  return event === "device.removed" || event === "device.revoked" || event === "revoke" || event === "device.revoke";
}

export type AccountKey = { provider: string; secret: string; hint: string; updatedAt: string };

/** The keys saved on the account, for this computer (docs/26 §4). An older server answers 404: none. */
export async function fetchAccountKeys(base: string, token: string, signal?: AbortSignal): Promise<{ shared: boolean; keys: AccountKey[] }> {
  const res = await send(base, token, "GET", ROUTES.modelKeys, undefined, signal ?? AbortSignal.timeout(8_000));
  if (res.status === 404) return { shared: false, keys: [] };
  if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The account's model keys could not be read."));
  const body = res.body as { shared?: unknown; keys?: unknown } | null;
  const keys = (Array.isArray(body?.keys) ? body.keys : []).flatMap((row) => {
    const item = row as Partial<AccountKey>;
    return typeof item.provider === "string" && typeof item.secret === "string" && item.secret
      ? [{ provider: item.provider, secret: item.secret, hint: typeof item.hint === "string" ? item.hint : "", updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : "" }]
      : [];
  });
  return { shared: body?.shared !== false, keys };
}

export function hostedClient(base: string, token: string): HostedClient {
  channelBase(base);
  const call = (method: string, path: string, json?: unknown, signal?: AbortSignal) => send(base, token, method, path, json, signal);
  return {
    async unpairSelf() {
      const res = await call("DELETE", ROUTES.self);
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "Unpair was refused."));
    },
    async owner() {
      const res = await call("GET", ROUTES.self);
      const account = (res.body as { accountId?: unknown } | null)?.accountId;
      return res.status === 200 && typeof account === "string" ? account : null;
    },
    async heartbeat(body) {
      const res = await call("POST", ROUTES.heartbeat, body);
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The heartbeat was refused."));
      const cancel = (res.body as { cancel?: unknown } | null)?.cancel;
      return { cancel: Array.isArray(cancel) ? cancel.filter((id): id is string => typeof id === "string") : [] };
    },
    claim() {
      return call("POST", ROUTES.claim, {});
    },
    async progress(jobId, leaseToken, body) {
      const res = await call("POST", ROUTES.progress(jobId), { ...body, leaseToken });
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "Progress was refused."));
    },
    async ask(jobId, leaseToken, body) {
      const res = await call("POST", ROUTES.ask(jobId), { ...body, leaseToken });
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The question was refused."));
      const decisionId = (res.body as { decisionId?: unknown } | null)?.decisionId;
      if (typeof decisionId !== "string" || !decisionId) throw new RemoteError(502, "Ensemble on the web did not return a decision id.");
      return { decisionId };
    },
    async decision(decisionId, timeoutSeconds, signal) {
      const res = await call("GET", `${ROUTES.decision(decisionId)}?timeout=${timeoutSeconds}`, undefined, signal);
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The answer could not be read."));
      return res.body;
    },
    async closeDecision(decisionId, body) {
      const res = await call("POST", ROUTES.closeDecision(decisionId), body);
      if (res.status >= 400 && res.status !== 404 && res.status !== 409) throw new RemoteError(res.status, messageOf(res.body, "The answer could not be shared."));
    },
    async complete(jobId, leaseToken, body) {
      const res = await call("POST", ROUTES.complete(jobId), { ...body, leaseToken });
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The result was refused."));
    },
    async cloudRuns() {
      const res = await call("GET", ROUTES.cloudRuns);
      if (res.status === 404) return null;
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The cloud runs could not be read."));
      const runs = (res.body as { runs?: unknown } | null)?.runs;
      return Array.isArray(runs) ? runs : [];
    },
    async cloudGithub() {
      const res = await call("GET", ROUTES.cloudGithub);
      if (res.status === 404) return null;
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "Ensemble could not check your GitHub connection."));
      const body = (res.body ?? {}) as { ready?: unknown; account?: unknown; problem?: unknown; limits?: unknown };
      const limits = (Array.isArray(body.limits) ? body.limits : []).flatMap((row: unknown) => {
        const parsed = UsageWindow.safeParse(row);
        return parsed.success ? [parsed.data] : [];
      }).slice(0, 4);
      return { ready: body.ready === true, account: typeof body.account === "string" ? body.account : null, problem: typeof body.problem === "string" ? body.problem : null, ...(limits.length ? { limits } : {}) };
    },
    async copilotTask(jobId, leaseToken, body) {
      const res = await call("POST", ROUTES.copilotTask(jobId), { leaseToken, ...body });
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "Ensemble could not reach Copilot's cloud agent with your GitHub connection."));
      return res.body as { task: AgentTask; pullRequest?: string | null; model?: string | null; modelSkipped?: string | null };
    },
    async reattach(jobId, body) {
      const res = await call("POST", ROUTES.reattach(jobId), body);
      const lease = (res.body as { leaseToken?: unknown } | null)?.leaseToken;
      if (res.status < 300 && typeof lease === "string" && lease) return { leaseToken: lease };
      if (res.status >= 500 || res.status === 0) throw new RemoteError(res.status, messageOf(res.body, "Reconnecting the run failed."));
      return { refused: messageOf(res.body, "Ensemble on the web did not take the run back.") };
    },
    async resume(jobId, body) {
      const res = await call("POST", ROUTES.resume(jobId), body);
      const id = (res.body as { jobId?: unknown } | null)?.jobId;
      if (res.status < 300 && typeof id === "string" && id) return { jobId: id };
      if (res.status >= 500 || res.status === 0) throw new RemoteError(res.status, messageOf(res.body, "Carrying the run on failed."));
      return { refused: messageOf(res.body, "Ensemble on the web did not carry the run on.") };
    },
    async jobContext(jobId, leaseToken, body) {
      const response = await fetch(`${base}${ROUTES.context(jobId)}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "x-ensemble-job-lease": leaseToken, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
        redirect: "error",
      }).catch(() => null);
      if (!response) return "Ensemble on the web could not be reached. Work from the brief.";
      if (response.status === 404) return "Ensemble on the web does not answer context questions for runs yet. Work from the brief.";
      const answer = (await response.json().catch(() => null)) as { text?: unknown; error?: unknown } | null;
      if (!response.ok) return typeof answer?.error === "string" ? answer.error : `Ensemble on the web refused the question (${response.status}).`;
      return typeof answer?.text === "string" ? answer.text : "No answer.";
    },
    async sessionChoice(jobId, leaseToken, body) {
      const response = await fetch(`${base}${ROUTES.sessionChoice(jobId)}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "x-ensemble-job-lease": leaseToken, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
        redirect: "error",
      });
      if (response.status === 404 && !response.headers.get("content-type")?.includes("json")) return false;
      const answer = (await response.json().catch(() => null)) as { continues?: unknown; error?: unknown } | null;
      if (!response.ok) throw new RemoteError(response.status, typeof answer?.error === "string" ? answer.error : "The web did not take the session choice.");
      return { continues: typeof answer?.continues === "string" ? answer.continues : null };
    },
    async jobAct(jobId, leaseToken, body) {
      const response = await fetch(`${base}${ROUTES.act(jobId)}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "x-ensemble-job-lease": leaseToken, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(180_000),
        redirect: "error",
      }).catch(() => null);
      if (!response) return "Ensemble on the web could not be reached, so nothing was changed.";
      if (response.status === 404 && !response.headers.get("content-type")?.includes("json")) return "Ensemble on the web does not take actions from runs yet.";
      const answer = (await response.json().catch(() => null)) as { text?: unknown; error?: unknown } | null;
      if (!response.ok) return typeof answer?.error === "string" ? answer.error : `Ensemble on the web refused the action (${response.status}).`;
      return typeof answer?.text === "string" ? answer.text : "No answer.";
    },
    async jobTeam(jobId, leaseToken, body) {
      const response = await fetch(`${base}${ROUTES.team(jobId)}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "x-ensemble-job-lease": leaseToken, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
        redirect: "error",
      }).catch(() => null);
      if (!response) return JSON.stringify({ error: "Ensemble on the web could not be reached, so no role was started." });
      if (response.status === 404 && !response.headers.get("content-type")?.includes("json")) return JSON.stringify({ error: "Ensemble on the web does not run teams yet." });
      const answer = (await response.json().catch(() => null)) as { text?: unknown; error?: unknown } | null;
      if (!response.ok) return JSON.stringify({ error: typeof answer?.error === "string" ? answer.error : `Ensemble on the web refused the team tool (${response.status}).` });
      return typeof answer?.text === "string" ? answer.text : JSON.stringify({ error: "No answer." });
    },
    async downloadAttachment(jobId, leaseToken, fileId, maxBytes) {
      const response = await fetch(`${base}${ROUTES.attachment(jobId, fileId)}`, { headers: { authorization: `Bearer ${token}`, "x-ensemble-job-lease": leaseToken }, signal: AbortSignal.timeout(60_000), redirect: "error" });
      if (!response.ok) throw new RemoteError(response.status, "The attached file could not be downloaded.");
      const reader = response.body?.getReader();
      if (!reader) throw new RemoteError(502, "The attached file has no content.");
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > maxBytes) throw new RemoteError(413, "The attached file exceeds its download limit.");
          chunks.push(value);
        }
      } finally { await reader.cancel().catch(() => undefined); }
      return new Uint8Array(Buffer.concat(chunks));
    },
    async downloadNodeFile(downloadId, maxBytes) {
      channelBase(base);
      let response: Response;
      try {
        response = await fetch(`${base}${ROUTES.nodeFile(downloadId)}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10 * 60_000), redirect: "error" });
      } catch {
        throw new RemoteError(0, "Ensemble on the web is not reachable.");
      }
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new RemoteError(response.status, messageOf(text ? safeJson(text) : null, "The file could not be fetched."));
      }
      const reader = response.body?.getReader();
      if (!reader) throw new RemoteError(502, "The file came without its content.");
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > maxBytes) throw new RemoteError(413, "The file is larger than the web said.");
          chunks.push(value);
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
      return new Uint8Array(Buffer.concat(chunks));
    },
    async uploadFiles(jobId, leaseToken, files) {
      const res = await call("POST", ROUTES.files(jobId), { leaseToken, files });
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The changed files were refused."));
    },
    async reportFileChanges(body) {
      const res = await call("POST", ROUTES.nodeFileChanges, body);
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The original file references could not be reported."));
    },
    async answerFiles(requestId, answer) {
      const res = await call("POST", ROUTES.fileAnswer(requestId), answer);
      // The web stopped waiting (410) or never asked this computer (404): nothing to do.
      if (res.status >= 400 && res.status !== 404 && res.status !== 410) throw new RemoteError(res.status, messageOf(res.body, "The answer was refused."));
    },
    async answerCode(requestId, answer) {
      const res = await call("POST", ROUTES.codeAnswer(requestId), answer);
      // 409: another runtime of this computer took the request and answers it.
      if (res.status >= 400 && res.status !== 404 && res.status !== 409 && res.status !== 410) throw new RemoteError(res.status, messageOf(res.body, "The answer was refused."));
    },
    async claimRequest(requestId) {
      const res = await call("POST", ROUTES.claimRequest(requestId), {});
      if (res.status < 300 || res.status === 404) return "claimed";
      if (res.status === 409) return "taken";
      if (res.status === 410) return "gone";
      throw new RemoteError(res.status, messageOf(res.body, "The request could not be taken."));
    },
    async terminalOutput(runId, chunk) {
      const res = await call("POST", ROUTES.terminalOutput(runId), chunk);
      if (res.status === 404 || res.status === 410) return false;
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The output was refused."));
      return true;
    },
    async toolOutput(runId, chunk) {
      const res = await call("POST", ROUTES.toolOutput(runId), chunk);
      if (res.status === 404 || res.status === 410) return false;
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The output was refused."));
      return true;
    },
    async uploadEvidence(jobId, leaseToken, meta, bytes) {
      channelBase(base);
      let response: Response;
      try {
        // Raw bytes, never through the JSON path: a file holding a saved secret value was refused before this.
        response = await fetch(`${base}${ROUTES.evidence(jobId)}`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/octet-stream",
            [EVIDENCE_HEADERS.lease]: leaseToken,
            [EVIDENCE_HEADERS.meta]: Buffer.from(JSON.stringify(hideSecretsDeep(meta))).toString("base64url"),
          },
          body: bytes.byteLength ? Buffer.from(bytes) : undefined,
          signal: AbortSignal.timeout(10 * 60_000),
          redirect: "error",
        });
      } catch {
        throw new RemoteError(0, "Ensemble on the web is not reachable.");
      }
      const text = await response.text();
      const body = text ? safeJson(text) : null;
      if (response.status === 401 || response.status === 403) throw authError(response.status, body);
      if (response.status === 404 && !(body as { error?: unknown } | null)?.error?.toString().startsWith("Job")) return { result: "unsupported" };
      if (response.status === 409 && messageOf(body, "") === "Lease rejected.") throw new RemoteError(409, "Lease rejected.");
      if (response.status >= 500) throw new RemoteError(response.status, messageOf(body, "The file could not be stored."));
      if (response.status >= 400) return { result: "refused", error: messageOf(body, `Refused (${response.status}).`) };
      return { result: "stored" };
    },
    async uploadEvidenceFile(uploadId, meta, bytes) {
      channelBase(base);
      let response: Response;
      try {
        response = await fetch(`${base}${ROUTES.evidenceUpload(uploadId)}`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/octet-stream",
            [EVIDENCE_HEADERS.meta]: Buffer.from(JSON.stringify(hideSecretsDeep(meta))).toString("base64url"),
          },
          body: bytes.byteLength ? Buffer.from(bytes) : undefined,
          signal: AbortSignal.timeout(10 * 60_000),
          redirect: "error",
        });
      } catch {
        throw new RemoteError(0, "Ensemble on the web is not reachable.");
      }
      const text = await response.text();
      const body = text ? safeJson(text) : null;
      if (response.status === 401 || response.status === 403) throw authError(response.status, body);
      if (response.status === 404 || response.status === 410) return { result: "gone", error: messageOf(body, "Nobody waits for this file any more.") };
      if (response.status >= 500) throw new RemoteError(response.status, messageOf(body, "The file could not be stored."));
      if (response.status >= 400) return { result: "refused", error: messageOf(body, `Refused (${response.status}).`) };
      return { result: "stored", evidence: (body as { evidence?: unknown } | null)?.evidence };
    },
    async liveFrame(jobId, frame) {
      const res = await call("POST", ROUTES.liveFrame(jobId), frame);
      if (res.status === 404 || res.status === 409 || res.status === 410) return false;
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The live view was refused."));
      return true;
    },
    async takeoverFrame(takeoverId, message) {
      const res = await call("POST", ROUTES.takeoverFrame(takeoverId), message);
      if (res.status === 404 || res.status === 409 || res.status === 410) return false;
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The frame was refused."));
      return true;
    },
    async takeoverState(takeoverId, body) {
      await call("POST", ROUTES.takeoverState(takeoverId), body);
    },
    async liveEnded(liveId, body) {
      await call("POST", ROUTES.liveEnded(liveId), body);
    },
    async loginState(loginId, body) {
      const res = await call("POST", ROUTES.loginState(loginId), body);
      if (res.status === 404 || res.status === 405 || res.status === 410) return false;
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The sign-in's state was refused."));
      return true;
    },
    async nodeDeviceCode(body) {
      const res = await call("POST", ROUTES.nodeDeviceCodes, body);
      if (res.status === 404 || res.status === 405) return false;
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The sign-in code was refused."));
      return true;
    },
    async nodeCliLogin(body) {
      const res = await call("POST", ROUTES.nodeCliLogins, body);
      if (res.status === 404 || res.status === 405) return { decisionId: null };
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The sign-in was not raised on the web."));
      const id = (res.body as { decisionId?: unknown } | null)?.decisionId;
      return { decisionId: typeof id === "string" && id ? id : null };
    },
    async runLogin(jobId, body) {
      const res = await call("POST", ROUTES.runLogin(jobId), body);
      if (res.status === 404 || res.status === 405) return { decisionId: null };
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The sign-in was not raised on the web."));
      const id = (res.body as { decisionId?: unknown } | null)?.decisionId;
      return { decisionId: typeof id === "string" && id ? id : null };
    },
    events(onFrame, signal) {
      return readEvents(base, token, onFrame, signal);
    },
    async assistantTurn(turnId) {
      const res = await call("GET", ROUTES.assistantTurn(turnId));
      if (res.status === 404 || res.status === 410) return null;
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The turn could not be read."));
      return res.body;
    },
    async assistantFile(turnId, fileId, options) {
      let response: Response;
      try {
        response = await fetch(`${base}${ROUTES.assistantFile(turnId, fileId)}`, {
          headers: { authorization: `Bearer ${token}`, [INSTANCE_HEADER]: RUNTIME_INSTANCE },
          signal: AbortSignal.any([options.signal, AbortSignal.timeout(120_000)]),
          redirect: "error",
        });
      } catch (error) {
        if (options.signal.aborted) throw error;
        throw new RemoteError(0, "Ensemble on the web is not reachable.");
      }
      if (response.status === 401 || response.status === 403) {
        const text = await response.text();
        throw authError(response.status, text ? safeJson(text) : null);
      }
      if (response.status === 404 || response.status === 410) {
        await response.body?.cancel().catch(() => undefined);
        return null;
      }
      if (!response.ok) throw new RemoteError(response.status, "The attached file could not be downloaded.");
      const reader = response.body?.getReader();
      if (!reader) return new Uint8Array();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > options.maxBytes) throw new RemoteError(413, "The attached file is larger than the turn said.");
          chunks.push(value);
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
      return new Uint8Array(Buffer.concat(chunks));
    },
    async assistantTool(turnId, body) {
      const res = await call("POST", ROUTES.assistantTool(turnId), body);
      if (res.status === 404 || res.status === 410) return { text: "This turn has ended.", isError: true };
      // A gateway with no answer from Ensemble: the call may have run there (remote/assistant.ts sends it again with its id).
      if (noAnswer(res.status)) throw new RemoteError(res.status, "Ensemble on the web did not answer.");
      if (res.status >= 400) return { text: messageOf(res.body, `Ensemble refused the tool call (${res.status}).`), isError: true };
      return res.body;
    },
    async assistantAsk(turnId, body) {
      const res = await call("POST", ROUTES.assistantAsk(turnId), body);
      if (res.status === 404 || res.status === 410) return { decision: "deny", message: "This turn has ended." };
      if (noAnswer(res.status)) throw new RemoteError(res.status, "Ensemble on the web did not answer.");
      if (res.status >= 400) return { decision: "deny", message: messageOf(res.body, `Ensemble on the web could not ask your owner (${res.status}), so this call was not run.`) };
      return res.body;
    },
    async assistantStream(turnId, body) {
      const res = await call("POST", ROUTES.assistantStream(turnId), body);
      // 409: another runtime of this computer took the turn.
      if (res.status === 404 || res.status === 409 || res.status === 410) return { stop: true };
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The reply was refused."));
      return { stop: (res.body as { stop?: unknown } | null)?.stop === true };
    },
    async assistantDone(turnId, body) {
      const res = await call("POST", ROUTES.assistantDone(turnId), body);
      if (res.status >= 400 && res.status !== 404 && res.status !== 409 && res.status !== 410) throw new RemoteError(res.status, messageOf(res.body, "The answer was refused."));
    },
    async activity(body) {
      const res = await call("POST", ROUTES.activity, body, AbortSignal.timeout(20_000));
      if (res.status === 404) return false;
      if (res.status >= 400) throw new RemoteError(res.status, messageOf(res.body, "The activity was refused."));
      return true;
    },
  };
}

/** Pairing. The code is the credential (§4.3); there is no device token yet. */
export async function registerDevice(base: string, body: { code: string; name: string; platform: string; appVersion: string; capabilities: unknown }): Promise<unknown> {
  channelBase(base);
  let response: Response;
  try {
    response = await fetch(`${base}${ROUTES.register}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      ...(process.env.ENSEMBLE_CLI_CHANNEL === "testing" ? { redirect: "error" } : {}),
    });
  } catch {
    throw new RemoteError(0, "Ensemble on the web is not reachable.");
  }
  const text = await response.text();
  const parsed = text ? safeJson(text) : null;
  if (response.status === 401 || response.status === 403 || response.status === 404 || response.status === 410) {
    throw new RemoteError(response.status, "That pairing code was not accepted. Ask Ensemble on the web for a new one.");
  }
  if (response.status >= 400) throw new RemoteError(response.status, messageOf(parsed, "Pairing failed."));
  return parsed;
}

async function readEvents(base: string, token: string, onFrame: (event: string, data: unknown) => void, signal: AbortSignal): Promise<void> {
  channelBase(base);
  let response: Response;
  try {
    response = await fetch(`${base}${ROUTES.events}`, { headers: { authorization: `Bearer ${token}`, accept: "text/event-stream", [INSTANCE_HEADER]: RUNTIME_INSTANCE }, signal, ...(process.env.ENSEMBLE_CLI_CHANNEL === "testing" ? { redirect: "error" as const } : {}) });
  } catch (error) {
    if (signal.aborted) return;
    throw new RemoteError(0, "Ensemble on the web is not reachable.");
  }
  if (response.status === 401 || response.status === 403) {
    const text = await response.text();
    throw authError(response.status, text ? safeJson(text) : null);
  }
  if (!response.ok || !response.body) throw new RemoteError(response.status, "The event stream closed.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  // Abort has to win even when the server closes this socket in the same turn.
  // Waiting only on reader.read() can stall, and the revoke is then never noticed.
  const aborted = new Promise<never>((_, reject) => {
    const stop = () => reject(new DOMException("The operation was aborted.", "AbortError"));
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
  aborted.catch(() => undefined);
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), aborted]);
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let split = buffer.indexOf("\n\n");
      while (split >= 0) {
        emitFrame(buffer.slice(0, split), onFrame);
        buffer = buffer.slice(split + 2);
        split = buffer.indexOf("\n\n");
      }
    }
  } catch (error) {
    if (signal.aborted) return;
    throw error;
  } finally {
    reader.cancel().catch(() => undefined);
  }
}

function emitFrame(raw: string, onFrame: (event: string, data: unknown) => void): void {
  let event = "message";
  const data: string[] = [];
  for (const line of raw.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data.push(line.slice(5).trim());
  }
  if (!data.length || event === "ping") return;
  onFrame(event, safeJson(data.join("\n")));
}
