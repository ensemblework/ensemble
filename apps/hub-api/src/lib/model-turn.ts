import { ASSISTANT_UNAVAILABLE } from "@ensemble/shared-types";
/**
 * One question to agent-runtime (docs/11).
 *
 * hub-api owns the tools; the runtime owns the model credential. This module
 * is the hop between them: encode the history in both provider shapes, POST
 * /api/chat/tools, and parse a RuntimeTurn.
 */
import { z } from "zod";
import { env } from "../config.js";
import { unreachableFromFrame, MODEL_UNREACHABLE, ModelUnreachableError } from "./model-reach.js";
import { isQuotaFailure, ModelQuotaError, quotaResetInstant } from "./model-quota.js";
import { friendlyModelError, parseRuntimeBody, type ModelFailure } from "./model-error.js";
import { RuntimeError } from "./runtime.js";
import { truncateText } from "./text.js";
import { DecryptError, ModelAuthError, ProviderError, statusForProvider } from "../runtime/errors.js";
import { completeWithTools, streamWithTools } from "../runtime/models.js";
import { useInProcessRuntime } from "../runtime/mode.js";
import type { Json } from "../runtime/payload.js";
import { effortToSend } from "./model-meta.js";
import { keysFor } from "../sharing/context.js";
import { includedErrorFrom, IncludedLimitError } from "../included/errors.js";
import { callLimitMs, isTimeoutError, ModelTimeoutError } from "./model-timeout.js";
import { longFetch } from "./long-fetch.js";
import { logAi, newMessages } from "./ai-activity.js";
import { isAbortError, isTransportDrop } from "./stream-drop.js";

export const RuntimeTurn = z.object({
  text: z.string(),
  toolCalls: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      arguments: z.string(),
    }),
  ),
  model: z.string(),
  credits: z.number().nonnegative().nullable(),
  tokensIn: z.number().int().nonnegative().nullable().default(null),
  tokensOut: z.number().int().nonnegative().nullable().default(null),
  reasoning: z.string().default(""),
  raw: z.record(z.string(), z.unknown()).default({}),
  /** Raw provider finish reason. Null when the stream closed without one. */
  finishReason: z.string().nullable().optional().default(null),
  /** True when the finish reason is outside that provider's allowlist, or missing on a stream. */
  cutOff: z.boolean().optional().default(false),
});
export type RuntimeTurn = z.infer<typeof RuntimeTurn>;

export type ModelMessage = Record<string, unknown>;

export function assistantEcho(turn: RuntimeTurn): ModelMessage {
  const output = turn.raw.output;
  const chat = z
    .object({
      choices: z.array(z.object({ message: z.record(z.string(), z.unknown()) })),
    })
    .safeParse(turn.raw);
  const nativeMessage = chat.success ? chat.data.choices[0]?.message : undefined;
  const nativeCalls = nativeMessage?.tool_calls;
  return {
    role: "assistant",
    content: turn.text,
    tool_calls: Array.isArray(nativeCalls)
      ? nativeCalls
      : turn.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: call.arguments },
        })),
    ...(typeof nativeMessage?.reasoning_content === "string"
      ? { reasoning_content: nativeMessage.reasoning_content }
      : {}),
    _responses: Array.isArray(output)
      ? output
      : turn.toolCalls.map((call) => ({
          type: "function_call",
          call_id: call.id,
          name: call.name,
          arguments: call.arguments,
        })),
  };
}

export function toolResult(id: string, name: string, payload: unknown): ModelMessage {
  const content = JSON.stringify(payload);
  return {
    role: "tool",
    tool_call_id: id,
    name,
    content,
    _responses: [{ type: "function_call_output", call_id: id, output: content }],
  };
}

function thoughtSignature(call: Record<string, unknown>): string | undefined {
  const extra = call.extra_content;
  if (!extra || typeof extra !== "object") return undefined;
  const google = (extra as { google?: { thought_signature?: unknown } }).google;
  return typeof google?.thought_signature === "string" && google.thought_signature ? google.thought_signature : undefined;
}

/** Gemini rejects an empty assistant part and a function response with no matching call. */
export function prepareProviderMessages(messages: ModelMessage[]): ModelMessage[] {
  const prepared: ModelMessage[] = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message || message.role === "tool") continue;
    const calls = Array.isArray(message.tool_calls) ? (message.tool_calls as Array<Record<string, unknown>>) : [];
    if (message.role !== "assistant" || calls.length === 0) {
      prepared.push(message);
      continue;
    }
    const text = typeof message.content === "string" ? message.content.trim() : "";
    const signed = calls.map((call) => ({ ...call }));
    const donor = signed.find((call) => thoughtSignature(call));
    const signature = donor ? thoughtSignature(donor) : undefined;
    if (signature) {
      for (let callIndex = 0; callIndex < signed.length; callIndex += 1) {
        const call = signed[callIndex];
        if (!call || thoughtSignature(call)) continue;
        const extra = { ...((call.extra_content as Record<string, unknown> | undefined) ?? {}) };
        const google = { ...((extra.google as Record<string, unknown> | undefined) ?? {}), thought_signature: signature };
        signed[callIndex] = { ...call, extra_content: { ...extra, google } };
      }
    }
    prepared.push({ ...message, content: text ? message.content : null, tool_calls: signed });
    const results = new Map<string, ModelMessage>();
    let cursor = index + 1;
    while (cursor < messages.length && messages[cursor]?.role === "tool") {
      const row = messages[cursor];
      if (row) results.set(String(row.tool_call_id ?? ""), row);
      cursor += 1;
    }
    index = cursor - 1;
    for (const call of signed) {
      const id = String(call.id ?? "");
      const fn = call.function as { name?: string } | undefined;
      const name = String(fn?.name ?? "");
      const found = results.get(id);
      const content =
        found && typeof found.content === "string" && found.content.trim()
          ? found.content
          : JSON.stringify({ error: "The tool did not return a result." });
      prepared.push({
        role: "tool",
        tool_call_id: id,
        name: String(found?.name || name),
        content,
        _responses: [{ type: "function_call_output", call_id: id, output: content }],
      });
    }
  }
  return prepared;
}

export function encodeMessages(messages: ModelMessage[]): {
  chat: ModelMessage[];
  responses: ModelMessage[];
} {
  const ready = prepareProviderMessages(messages);
  return {
    chat: ready.map(({ _responses, ...rest }) => rest),
    responses: ready.flatMap((message) => {
      const { _responses: expanded, tool_calls: _calls, ...rest } = message;
      if (!Array.isArray(expanded)) return [rest];
      const entries = expanded.filter(
        (item): item is ModelMessage => typeof item === "object" && item !== null && !Array.isArray(item),
      );
      const hasText = entries.some((item) => item.type === "message");
      return [...(rest.role === "assistant" && rest.content && hasText ? [rest] : []), ...entries];
    }),
  };
}

function chatBody(args: {
  messages: ModelMessage[];
  model: string;
  provider?: string;
  ollamaUrl?: string;
  reasoningEffort?: string;
  userId: string;
  activityId: string;
  chatTools: ModelMessage[];
  responsesTools: ModelMessage[];
  fallbackModel?: string;
  stream?: boolean;
  purpose?: string;
  timeoutMs: number;
}): Json {
  const { chat, responses } = encodeMessages(args.messages);
  return {
    messages: chat,
    responsesMessages: responses,
    model: args.model,
    provider: args.provider,
    ollamaUrl: args.ollamaUrl,
    reasoningEffort: args.reasoningEffort,
    userId: keysFor(args.userId),
    activityId: args.activityId,
    role: "coder",
    chatTools: args.chatTools,
    responsesTools: args.responsesTools,
    fallbackModel: args.fallbackModel,
    stream: args.stream,
    purpose: args.purpose,
    // What hub-api allows this call: the runtime waits a little longer, so the cut is made here.
    timeoutMs: args.timeoutMs,
  };
}

function inProcessChatError(error: unknown, model: string, provider?: string): RuntimeError {
  if (error instanceof IncludedLimitError) return error;
  if (error instanceof ModelUnreachableError) return error;
  if (error instanceof ModelQuotaError) return error;
  if (error instanceof ProviderError) {
    const status = statusForProvider(error.status);
    const raw = JSON.stringify({
      detail: { message: error.message, kind: error.kind, retryAfterSeconds: error.retryAfterSeconds, quotaId: error.quotaId },
    });
    return runtimeFailureFromBody(status, raw, model, provider);
  }
  if (error instanceof DecryptError) return new RuntimeError(error.message, 409);
  // A key problem (none, refused, a classic GitHub token) is said as it is, never as "under high demand".
  if (error instanceof ModelAuthError) return runtimeFailureFromBody(503, JSON.stringify({ detail: { message: error.message, kind: "auth" } }), model, provider);
  const text = error instanceof Error ? error.message : String(error);
  return new RuntimeError(text.includes("://") ? "The model provider could not be reached." : truncateText(text, 500), 502);
}

function includedFromRaw(raw: string): IncludedLimitError | null {
  try {
    return includedErrorFrom(JSON.parse(raw));
  } catch {
    return null;
  }
}

function unreachableFromRaw(raw: string, model: string): ModelUnreachableError | null {
  try {
    const body = JSON.parse(raw) as { detail?: unknown; code?: unknown };
    const detail = body && typeof body.detail === "object" && body.detail ? body.detail : body;
    if (!detail || typeof detail !== "object" || Array.isArray(detail)) return null;
    if ((detail as { code?: unknown }).code !== MODEL_UNREACHABLE) return null;
    return unreachableFromFrame(detail as { message?: string; provider?: string; model?: string; host?: string; reason?: string }, model);
  } catch {
    return null;
  }
}

export function runtimeFailureFromBody(status: number, raw: string, model = "that model", provider?: string | null): RuntimeError {
  const included = includedFromRaw(raw);
  if (included) return included;
  const unreachable = unreachableFromRaw(raw, model);
  if (unreachable) return unreachable;
  const failure = parseRuntimeBody(status, truncateText(raw, 2000));
  return withDetail(failureToError(failure, model, provider), failure);
}

/** What the provider said, for the logs and for `loopRetries`: people read the error's own sentence. */
function withDetail<T extends Error>(error: T, failure: ModelFailure): T {
  const retryAfterSeconds = failure.retryAfterSeconds != null ? { retryAfterSeconds: failure.retryAfterSeconds } : {};
  return Object.assign(error, { cause: { status: failure.status, kind: failure.kind, message: truncateText(failure.message, 500), ...retryAfterSeconds } });
}

function failureToError(failure: ModelFailure, model: string, provider?: string | null): RuntimeError {
  if (isQuotaFailure(failure)) {
    const retry = failure.retryAfterSeconds != null && failure.retryAfterSeconds > 0 ? failure.retryAfterSeconds : null;
    return new ModelQuotaError(model, quotaResetInstant(new Date(), retry), retry);
  }
  const httpStatus = failure.status === 503 || failure.status === 400 || failure.status === 429 || failure.status === 404 ? failure.status : 502;
  return new RuntimeError(friendlyModelError(failure, model, provider), httpStatus, false, failure.kind);
}

/** Map one runtime SSE error frame. Quota stays 429; other failures keep their status. */
export function errorFromStreamFrame(
  data: {
    message?: string;
    kind?: string;
    status?: number;
    retryAfterSeconds?: number;
    quotaId?: string;
    code?: string;
    provider?: string;
    model?: string;
    host?: string;
    reason?: string;
  },
  model: string,
  now = new Date(),
  provider?: string | null,
): RuntimeError {
  if (data.code === MODEL_UNREACHABLE) return unreachableFromFrame(data, model);
  const included = includedErrorFrom(data);
  if (included) return included;
  const failure = parseRuntimeBody(typeof data.status === "number" ? data.status : 502, JSON.stringify({ detail: data }));
  if (isQuotaFailure(failure)) {
    const retry = failure.retryAfterSeconds != null && failure.retryAfterSeconds > 0 ? failure.retryAfterSeconds : null;
    return new ModelQuotaError(model, quotaResetInstant(now, retry), retry);
  }
  const httpStatus = failure.status === 503 || failure.status === 400 || failure.status === 429 || failure.status === 404 ? failure.status : 502;
  return withDetail(new RuntimeError(friendlyModelError(failure, data.model ?? model, data.provider ?? provider), httpStatus, false, failure.kind), failure);
}

type AskArgs = {
  messages: ModelMessage[];
  model: string;
  provider?: string;
  ollamaUrl?: string;
  reasoningEffort?: string;
  userId: string;
  activityId: string;
  chatTools: ModelMessage[];
  responsesTools: ModelMessage[];
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Recorded with an included call's credits: "Hub chat", "Agent research"… */
  purpose?: string;
  /** False: the AI activity log keeps the answer's length only, not its text (handwriting readings, drawings/transcribe.ts). */
  logOutput?: boolean;
};

/** One model call, kept in the person's AI activity (lib/ai-activity.ts) with what it was sent and answered. */
export async function askRuntime(args: AskArgs): Promise<RuntimeTurn> {
  return loggedCall(args, () => askRuntimeOnce(args));
}

async function loggedCall(args: AskArgs, call: () => Promise<RuntimeTurn>): Promise<RuntimeTurn> {
  const started = Date.now();
  const input = newMessages(args.messages);
  const base = { kind: "model.call" as const, userId: args.userId, purpose: args.purpose, app: args.provider ?? null, input, meta: { activity: args.activityId, ...(args.reasoningEffort ? { effort: args.reasoningEffort } : {}) } };
  try {
    const turn = await call();
    logAi({
      ...base,
      model: turn.model || args.model,
      ok: true,
      durationMs: Date.now() - started,
      output: args.logOutput === false ? { text: `(answer not kept: ${turn.text.length} characters)` } : { text: turn.text, ...(turn.toolCalls.length ? { toolCalls: turn.toolCalls } : {}), ...(turn.reasoning ? { reasoning: turn.reasoning } : {}) },
      meta: { ...base.meta, tokensIn: turn.tokensIn, tokensOut: turn.tokensOut, credits: turn.credits, finishReason: turn.finishReason ?? null, ...(turn.cutOff ? { cutOff: true } : {}) },
    });
    return turn;
  } catch (error) {
    logAi({ ...base, model: args.model, ok: false, durationMs: Date.now() - started, error });
    throw error;
  }
}

async function askRuntimeOnce(args: AskArgs): Promise<RuntimeTurn> {
  const limit = callLimitMs(args.timeoutMs);
  const timeout = AbortSignal.timeout(limit);
  const signal = args.signal ? AbortSignal.any([args.signal, timeout]) : timeout;
  const timedOut = (error: unknown) => !args.signal?.aborted && (timeout.aborted || isTimeoutError(error));
  const body = chatBody({ ...args, timeoutMs: limit, reasoningEffort: await effortToSend(args.userId, args.provider, args.model, args.reasoningEffort) });
  if (useInProcessRuntime()) {
    try {
      return RuntimeTurn.parse(await completeWithTools(body, { signal }));
    } catch (error) {
      if (args.signal?.aborted) throw args.signal.reason ?? error;
      if (timedOut(error)) throw new ModelTimeoutError(args.model, limit);
      throw inProcessChatError(error, args.model, args.provider);
    }
  }
  let response: Response;
  try {
    response = await longFetch(`${env.AGENT_RUNTIME_URL}/api/chat/tools`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ensemble-internal": env.ENSEMBLE_INTERNAL_TOKEN },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (args.signal?.aborted) throw args.signal.reason;
    if (timedOut(error)) throw new ModelTimeoutError(args.model, limit);
    throw new RuntimeError(
      ASSISTANT_UNAVAILABLE,
      503,
      true,
    );
  }
  if (!response.ok) throw await runtimeFailure(response, args.model, args.provider);
  try {
    return RuntimeTurn.parse(await response.json());
  } catch (error) {
    if (timedOut(error)) throw new ModelTimeoutError(args.model, limit);
    throw error;
  }
}

export async function runtimeFailure(response: Response, model = "that model", provider?: string | null): Promise<RuntimeError> {
  const raw = await response.text();
  if (raw.includes("MODEL_STOPPED")) return new RuntimeError("Stopped.", 499);
  return runtimeFailureFromBody(response.status, raw, model, provider);
}

export interface StreamTurnHandlers {
  onDelta?: (text: string) => void;
  onStatus?: (text: string) => void;
}

/** Streams tokens from the runtime, then returns the assembled turn. */
async function inProcessStream(body: Json, signal: AbortSignal): Promise<Response> {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const frame of streamWithTools(body, { signal })) controller.enqueue(encoder.encode(frame));
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
}

let streamForTests: ((args: Parameters<typeof askRuntime>[0] & StreamTurnHandlers & { fallbackModel?: string }) => Promise<RuntimeTurn>) | null = null;

export function setAskRuntimeStreamForTests(
  fn: ((args: Parameters<typeof askRuntime>[0] & StreamTurnHandlers & { fallbackModel?: string }) => Promise<RuntimeTurn>) | null,
): void {
  streamForTests = fn;
}

export async function askRuntimeStream(args: Parameters<typeof askRuntime>[0] & StreamTurnHandlers & { fallbackModel?: string }): Promise<RuntimeTurn> {
  if (streamForTests) return streamForTests(args);
  return loggedCall(args, () => streamOnce(args));
}

async function streamOnce(args: Parameters<typeof askRuntime>[0] & StreamTurnHandlers & { fallbackModel?: string }): Promise<RuntimeTurn> {
  const limit = callLimitMs(args.timeoutMs);
  const started = Date.now();
  const timeout = AbortSignal.timeout(limit);
  const signal = args.signal ? AbortSignal.any([args.signal, timeout]) : timeout;
  const timedOut = (error?: unknown) => !args.signal?.aborted && (timeout.aborted || isTimeoutError(error));
  // Without a stream the same call is made whole, in the time that is left.
  const whole = () => askRuntimeOnce({ ...args, timeoutMs: Math.max(1_000, limit - (Date.now() - started)) });
  const body = chatBody({ ...args, timeoutMs: limit, reasoningEffort: await effortToSend(args.userId, args.provider, args.model, args.reasoningEffort), stream: true });
  let response: Response;
  try {
    if (useInProcessRuntime()) {
      response = await inProcessStream(body, signal);
    } else {
      response = await longFetch(`${env.AGENT_RUNTIME_URL}/api/chat/tools/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-ensemble-internal": env.ENSEMBLE_INTERNAL_TOKEN, Accept: "text/event-stream" },
        body: JSON.stringify(body),
        signal,
      });
    }
  } catch (error) {
    if (args.signal?.aborted) throw args.signal.reason ?? error;
    if (timedOut(error)) throw new ModelTimeoutError(args.model, limit);
    return whole();
  }
  if (!response.ok || !response.body) {
    if (!response.ok) throw await runtimeFailure(response, args.model, args.provider);
    return whole();
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let turn: RuntimeTurn | null = null;
  let streamError: RuntimeError | null = null;
  try {
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";
    for (const frame of frames) {
      const event = /event: ([^\n]+)/.exec(frame)?.[1]?.trim();
      const dataLine = frame.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
      if (!event || !dataLine) continue;
      const data = JSON.parse(dataLine) as { text?: string; message?: string; kind?: string; status?: number; retryAfterSeconds?: number; quotaId?: string };
      if (event === "delta" && data.text) args.onDelta?.(data.text);
      if (event === "status" && data.text) args.onStatus?.(data.text);
      if (event === "error") streamError = data.kind === "timeout" || timedOut() ? new ModelTimeoutError(args.model, limit) : errorFromStreamFrame(data, args.model, new Date(), args.provider);
      if (event === "turn") turn = RuntimeTurn.parse(data);
    }
  }
  } catch (error) {
    if (turn && (args.signal?.aborted || (error instanceof Error && error.name === "AbortError"))) return turn;
    if (timedOut(error)) throw new ModelTimeoutError(args.model, limit);
    throw error;
  }
  if (streamError && !turn) throw streamError;
  if (!turn) throw new RuntimeError("The model stream ended without a turn.", 502);
  return turn;
}

// The runtime that called the provider already retried 429 and 503 (waiting out Retry-After, up to a
// minute, three times) and 500, 502 and 504 twice, before any output (runtime/payload.ts `retryPlan`).
const LOOP_STATUSES = new Set([408, 500, 502, 504]);
const LASTING_KINDS = new Set(["rate_limit", "quota", "credits", "auth", "not_found", "invalid", "timeout"]);
const NETWORK_TIMEOUTS = new Set(["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);
const OUT_OF_QUOTA = /insufficient_quota|exceeded your current quota/i;

/** The provider's own status, kind and words behind a model error, where it has them. */
function failureOf(error: unknown): { status: number; kind?: string; message: string; retryAfterSeconds?: number } | null {
  if (error instanceof ProviderError) return { status: error.status, kind: error.kind, message: error.message, ...(error.retryAfterSeconds != null ? { retryAfterSeconds: error.retryAfterSeconds } : {}) };
  if (!(error instanceof RuntimeError)) return null;
  const cause = (error.cause && typeof error.cause === "object" ? error.cause : {}) as { status?: unknown; kind?: unknown; message?: unknown; retryAfterSeconds?: unknown };
  const kind = error.kind ?? (typeof cause.kind === "string" ? cause.kind : undefined);
  return {
    status: typeof cause.status === "number" ? cause.status : error.statusCode,
    ...(kind ? { kind } : {}),
    message: `${error.message} ${typeof cause.message === "string" ? cause.message : ""}`,
    ...(typeof cause.retryAfterSeconds === "number" ? { retryAfterSeconds: cause.retryAfterSeconds } : {}),
  };
}

/**
 * Whether Ensemble's own loop asks a failed model call again (docs/11, Turn limits): only what the
 * runtime does not retry itself. A dropped connection or a cut stream, a server error or gateway
 * timeout (500, 502, 504, 408) that still reached hub-api, and a network timeout. Never a 429 or
 * anything that came with Retry-After (the runtime waited those out, and a bare 429 such as
 * insufficient_quota is not passing), a 503, quota or credits, a key or a request the model refused, a
 * host never reached, a Stop, or the call's own time limit (asking again would wait that long once more).
 */
export function loopRetries(error: unknown): boolean {
  if (!(error instanceof Error) || isAbortError(error)) return false;
  if (error instanceof IncludedLimitError || error instanceof ModelQuotaError || error instanceof ModelUnreachableError || error instanceof ModelTimeoutError) return false;
  if (error instanceof RuntimeError && error.unreachable) return false;
  if (isTransportDrop(error)) return true;
  const failure = failureOf(error);
  if (failure) {
    if (failure.retryAfterSeconds != null || failure.status === 429 || OUT_OF_QUOTA.test(failure.message)) return false;
    if (failure.kind && LASTING_KINDS.has(failure.kind)) return false;
    return LOOP_STATUSES.has(failure.status);
  }
  const code = (error as { code?: unknown; cause?: { code?: unknown } }).code ?? (error as { cause?: { code?: unknown } }).cause?.code;
  return typeof code === "string" && NETWORK_TIMEOUTS.has(code);
}

/** One line for the status while the loop waits to ask again. */
export function retryNotice(error: unknown, waitMs: number): string {
  const seconds = Math.max(1, Math.round(waitMs / 1000));
  const again = `Trying again in ${seconds} second${seconds === 1 ? "" : "s"}.`;
  if (isTransportDrop(error)) return `The connection to the model dropped. ${again}`;
  const status = failureOf(error)?.status;
  return status ? `The model's service failed (${status}). ${again}` : `The model's service did not answer. ${again}`;
}

let retryWaitForTests: ((ms: number) => Promise<void>) | null = null;

/** Test seam: replaces the wait before a failed model call is asked again. */
export function setModelRetryWaitForTests(wait: ((ms: number) => Promise<void>) | null): void {
  retryWaitForTests = wait;
}

/** Waits before a failed model call is asked again; Stop ends the wait at once. */
export function waitBeforeRetry(ms: number, signal?: AbortSignal): Promise<void> {
  if (retryWaitForTests) return retryWaitForTests(ms);
  return new Promise((resolve) => {
    if (signal?.aborted || ms <= 0) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}
