/**
 * Cursor's agent as the run's engine: the person's own `cursor-agent`, signed in with their own
 * Cursor account (`agent login`), driven through ACP, the Agent Client Protocol (`cursor-agent
 * acp`, JSON-RPC over stdio). Ensemble never handles that sign-in: it asks the agent to use the
 * login it already has (`authenticate` with `cursor_login`) and, without one, says how to sign in.
 *
 * Cursor keeps its own sandbox (`--sandbox enabled` with the run's sandbox on). Every tool call
 * Cursor asks permission for is judged by the run's rules (`judge.ts`) and answered allow-once or
 * reject-once, never "always" (that would change the person's own Cursor allowlist). Cursor's
 * questions (`cursor/ask_question`) and Ensemble's `ask_person` MCP tool reach Needs me. Cursor
 * takes no name for a session and names it from its first message, so a new task's session leads
 * with the task's title alone on its first line (app-sessions.ts). The history Cursor replays as it
 * reopens a session (`session/load`) is kept apart from the run's work and handed to the run
 * (`onReplay`): what the person said there since Ensemble's last run leads the prompt.
 */
import { ASK_SLICE_MS } from "./ask-slices.js";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { dirname } from "node:path";
import { cursorAgentProgram } from "../../subscriptions/agent-apps.js";
import { withoutHostSession } from "../../subscriptions/host-session.js";
import { judgedTool, RUN_SERVER } from "../../subscriptions/agent-mcp.js";
import { acpPrompts, acpTurns, MAX_REPLAYED, type OutsideTurn } from "../../subscriptions/outside.js";
import { appendLive, touchLive } from "../live-log.js";
import { withPrompts, type ReplayHook } from "../outside-runs.js";
import { askPerson, type JobContext } from "../tools.js";
import { autoPickNote } from "../ask-timers.js";
import { titledPrompt } from "./app-sessions.js";
import type { EngineResult } from "./claude-code.js";
import { ACP_CLIENT_CAPABILITIES, answerElicitation } from "./elicitation.js";
import { judgeEngineCall, type EngineAnswer } from "./judge.js";
import { engineStarted, hookScriptPath, mcpEnv, readOnlyEnv, registerEngineRun, SessionGoneError, unregisterEngineRun } from "./registry.js";
import { EngineTrace } from "./trace.js";
import { RpcConnection } from "./rpc.js";
import { engineLaunch } from "./read-mask.js";
import { SubAgentLog } from "./sub-agents.js";

/** Keys in Ensemble's own environment that must not stand in for the person's Cursor sign-in. */
const KEY_VARIABLES = ["CURSOR_API_KEY"];

/** Cursor's agent as the subscriptions find it: on the PATH, or where Cursor's installer put it (`agent-apps.ts`). */
export async function cursorAgentBinary(): Promise<string | null> {
  return cursorAgentProgram();
}

type ToolCall = { toolCallId?: string; title?: string; kind?: string; content?: Array<{ type?: string; path?: string; content?: { text?: string } }>; locations?: Array<{ path?: string }>; rawInput?: Record<string, unknown> | null };
type Option = { optionId: string; kind?: string; name?: string };

/** What a Cursor tool call is, in the judge's terms (Cursor titles a command `` `npm test` `` and an edit "Edit `path`"). */
export function cursorCall(toolCall: ToolCall): { tool: string; input: Record<string, unknown> } {
  const title = toolCall.title ?? "";
  const quoted = /`((?:[^`\\]|\\.)*)`/.exec(title)?.[1]?.replace(/\\`/g, "`");
  if (toolCall.kind === "execute") {
    const command = typeof toolCall.rawInput?.command === "string" ? toolCall.rawInput.command : quoted ?? title.replace(/^`|`$/g, "");
    return { tool: "Bash", input: { command } };
  }
  if (toolCall.kind === "edit" || toolCall.kind === "delete" || toolCall.kind === "move") {
    const path = toolCall.content?.find((part) => part.type === "diff" && part.path)?.path ?? toolCall.locations?.[0]?.path ?? quoted ?? title.replace(/^(Write|Edit|Delete)\s+/, "");
    return { tool: "Write", input: { file_path: path } };
  }
  if (toolCall.kind === "read") {
    const path = toolCall.locations?.[0]?.path ?? quoted;
    return { tool: "Read", input: path ? { file_path: path } : {} };
  }
  // The only search Cursor asks about is its web search (`web_search_<id>`, "Web search: <words>", from its ACP layer's
  // `requestWebPermission`): judged as one, so it is refused with the run's internet off. Cursor runs its grep and glob
  // without asking; a search it might send otherwise is a search of each folder it names.
  if (toolCall.kind === "search") {
    if (/^web_search_/.test(toolCall.toolCallId ?? "") || /^Web search: /.test(title)) return { tool: "WebSearch", input: { query: title.replace(/^Web search: /, "") } };
    const paths = (toolCall.locations ?? []).map((one) => one.path).filter((path): path is string => Boolean(path));
    return { tool: "Grep", input: paths.length ? { paths } : {} };
  }
  // Its web fetch is titled "Fetch <address>".
  if (toolCall.kind === "fetch") return { tool: "WebFetch", input: { url: typeof toolCall.rawInput?.url === "string" ? toolCall.rawInput.url : title.replace(/^Fetch /, "") } };
  // MCP tools are titled "<server>: <tool>".
  const mcp = /^([^:]+):\s*(.+)$/.exec(title);
  if (mcp) return { tool: `mcp__${mcp[1]!.trim()}__${mcp[2]!.trim()}`, input: {} };
  return { tool: title || "tool", input: {} };
}

/** A call as the run's judge knows it when Ensemble's server is called `server` in the run (subscriptions/agent-mcp.ts judgedTool). */
export function judgedCall(call: { tool: string; input: Record<string, unknown> }, server: string): { tool: string; input: Record<string, unknown> } {
  return { ...call, tool: judgedTool(call.tool, server) };
}

/** The option Cursor offered for once: allow-once on yes, reject-once on no. */
function pick(options: Option[], allow: boolean): string | null {
  const wanted = allow ? "allow_once" : "reject_once";
  return options.find((option) => option.kind === wanted)?.optionId ?? options.find((option) => option.optionId === (allow ? "allow-once" : "reject-once"))?.optionId ?? null;
}

/** A request from Cursor, answered by the run's rules (and the person, when they must decide). */
export async function answerCursor(
  ctx: JobContext,
  method: string,
  params: Record<string, unknown>,
  judge: typeof judgeEngineCall = judgeEngineCall,
  ask: typeof askPerson = askPerson,
  server: string = RUN_SERVER,
): Promise<unknown> {
  if (method === "session/request_permission") {
    const options = (Array.isArray(params.options) ? params.options : []) as Option[];
    const call = judgedCall(cursorCall((params.toolCall ?? {}) as ToolCall), server);
    let verdict: EngineAnswer;
    // A single-choice question Cursor asks as a permission (when ask_question is not supported): the person picks.
    const question = options.some((option) => option.optionId === "__ask_question_skip__");
    if (question) {
      const labels = options.filter((option) => option.optionId !== "__ask_question_skip__").map((option) => option.name ?? option.optionId);
      const title = (params.toolCall as ToolCall | undefined)?.title ?? "Cursor has a question";
      const recommended = labels[0] ?? null;
      if (ctx.job.unattended) return { outcome: { outcome: "selected", optionId: options[0]!.optionId } };
      const answer = await ask(ctx, { event: "question", toolName: "question", title, options: labels, allowCustom: false, recommended, recommendedByAgent: false });
      const chosen = options.find((option) => (option.name ?? option.optionId) === answer.answer);
      return chosen ? { outcome: { outcome: "selected", optionId: chosen.optionId } } : { outcome: { outcome: "selected", optionId: "__ask_question_skip__" } };
    }
    verdict = await judge(ctx, call);
    if (verdict.decision !== "allow") await ctx.event("tool", { name: call.tool, ok: false, summary: verdict.message ?? "Refused", engine: "cursor" });
    const optionId = pick(options, verdict.decision === "allow");
    return optionId ? { outcome: { outcome: "selected", optionId } } : { outcome: { outcome: "cancelled" } };
  }
  if (method === "cursor/ask_question") {
    const questions = (Array.isArray(params.questions) ? params.questions : []) as Array<{ id: string; prompt: string; options?: Array<{ id: string; label: string }>; allowMultiple?: boolean }>;
    const answers: Array<{ questionId: string; selectedOptionIds: string[] }> = [];
    for (const item of questions) {
      const options = item.options ?? [];
      const labels = options.map((option) => option.label);
      const marked = labels.find((label) => /\(recommended\)/i.test(label)) ?? null;
      const recommended = marked ?? labels[0] ?? null;
      if (ctx.job.unattended) {
        if (!recommended) return { outcome: { outcome: "skipped", reason: "Nobody is watching this run. Decide yourself and list the decision in your summary." } };
        answers.push({ questionId: item.id, selectedOptionIds: [options[labels.indexOf(recommended)]!.id] });
        ctx.decisions?.push({ question: item.prompt, options: labels, recommended });
        await ctx.event("decision", { question: item.prompt, options: labels, recommended, by: "unattended" });
        continue;
      }
      const answer = await ask(ctx, { event: "question", toolName: "question", title: item.prompt, options: labels, allowCustom: true, recommended, recommendedByAgent: Boolean(marked) });
      if (answer.decision !== "allow" || !answer.answer) return { outcome: { outcome: "skipped", reason: "The person did not answer. Make a sensible choice, say which in your summary, and continue." } };
      // Ensemble's pick when nobody answered: an answered outcome carries no words, so the reason says it is the agent's own choice.
      if (answer.auto) return { outcome: { outcome: "skipped", reason: autoPickNote(answer.answer) } };
      const chosen = options.find((option) => option.label === answer.answer);
      // A typed answer is not one of Cursor's options: it goes back as the reason, in the person's words.
      if (!chosen) return { outcome: { outcome: "skipped", reason: `The person answered: ${answer.answer}` } };
      answers.push({ questionId: item.id, selectedOptionIds: [chosen.id] });
    }
    return { outcome: { outcome: "answered", answers } };
  }
  // A question as a form (ACP's `elicitation/create`), asked like `ask_person`.
  if (method === "elicitation/create") return answerElicitation(ctx, params, ask);
  throw Object.assign(new Error(`${method} is not handled by Ensemble.`), { code: -32601 });
}

export async function runCursor(
  ctx: JobContext,
  options: { prompt: string; model?: string | null; stopCheck: () => Promise<void>; resume?: string | null; chat?: boolean; trace?: EngineTrace; onReplay?: ReplayHook },
): Promise<EngineResult> {
  const agent = await cursorAgentBinary();
  if (!agent) throw new Error("Cursor's agent is not on this computer (the `cursor-agent` command). Install it (curl https://cursor.com/install -fsS | bash), run `agent login`, and Run again.");
  const credential = registerEngineRun(ctx);
  const ensembleMcp = mcpEnv(credential, options.chat === true, ctx.job.context, ASK_SLICE_MS.cursor);
  const env: NodeJS.ProcessEnv = { ...withoutHostSession(process.env), ...ctx.secretEnv, ...readOnlyEnv(ctx), ...ensembleMcp };
  for (const key of KEY_VARIABLES) delete env[key];
  delete env.ENSEMBLE_DESKTOP_TOKEN;
  delete env.ENSEMBLE_INTERNAL_TOKEN;
  // Ensemble's server as the run named it before its prompt (agent.ts runServerOf): Cursor would load a server of the
  // person's with the same name beside it.
  const server = ctx.runServer ?? RUN_SERVER;
  const args = ["--sandbox", ctx.sandboxed ? "enabled" : "disabled", "--workspace", ctx.root, ...(options.model && options.model !== "default" ? ["--model", options.model] : []), "acp"];
  // With the run's sandbox on, Linux keeps keys and Ensemble's data closed to Cursor's agent, its own grep included (read-mask.ts).
  const launch = engineLaunch(ctx, "cursor", agent, args, env, [dirname(hookScriptPath("ensemble-ask-mcp.mjs"))]);
  const child: ChildProcessWithoutNullStreams = spawn(launch.program, launch.args, { cwd: ctx.root, env, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true });
  engineStarted(ctx, child);
  child.stdin.on("error", () => undefined);
  const rpc = new RpcConnection(
    (line) => {
      if (child.stdin.writable) child.stdin.write(line);
    },
    { jsonrpc: true },
  );
  // The caller may hold the trace, to close it if the run stops before the engine returns.
  const trace = options.trace ?? new EngineTrace(ctx, "cursor");
  const result: EngineResult = { text: "", turns: 0, toolCalls: 0, tokensIn: 0, tokensOut: 0, model: null, costUsd: null, trace };
  // Cursor streams its thinking in chunks: kept until the next tool call or message, then one step.
  let thought = "";
  const flushThought = async () => {
    if (!thought.trim()) return;
    const text = thought;
    thought = "";
    await trace.thinking(text);
  };
  let reply = "";
  let stderr = "";
  let sessionId: string | null = null;
  // How full the session's context window is, when Cursor reports it (session choice weighs it).
  const fill: { window: { used: number; size: number } | null } = { window: null };
  // Reopening a session replays its history as updates: those are not this turn's reply, but they show
  // what the person said in the agent's own app since Ensemble's last run there (outside-runs.ts).
  let replaying = false;
  const replayed: Array<Record<string, unknown>> = [];
  let overflow = false;
  /** The replay as exchanges, once read: null for a new session, or when the history was not read. */
  let history: OutsideTurn[] | null = null;
  /** The prompts this run sent into the session, one Cursor has not answered yet included. */
  let sent = 0;
  // How many prompts the session holds: the replayed ones and this run's. Not counted when the history was not read.
  const held = () => (history || !options.resume ? acpPrompts(history ?? [], sent) : null);
  // Cursor tells its client of each sub-agent its task tool ran (`cursor/task`, its reply unread): a chat of its own (cursor-chats.ts).
  const children = new SubAgentLog((kind, data) => ctx.event(kind, data), "cursor-agent");
  const cursorTask = (params: Record<string, unknown>) => {
    if (typeof params.agentId === "string") void children.note(sessionId, { id: params.agentId, kind: "chat", title: typeof params.description === "string" ? params.description : null, model: typeof params.model === "string" ? params.model : null });
  };
  rpc.onRequest = (method, params) => {
    if (method === "cursor/task") cursorTask(params);
    return answerCursor(ctx, method, params, judgeEngineCall, askPerson, server);
  };
  rpc.onNotification = (method, params) => {
    if (method === "cursor/task") return cursorTask(params);
    if (method !== "session/update") return;
    if (replaying) {
      if (replayed.length < MAX_REPLAYED) replayed.push(params);
      else overflow = true;
      return;
    }
    const update = (params.update ?? {}) as {
      sessionUpdate?: string;
      content?: { type?: string; text?: string } | Array<{ content?: { type?: string; text?: string } }>;
      title?: string;
      kind?: string;
      toolCallId?: string;
      status?: string;
      rawInput?: unknown;
      rawOutput?: unknown;
      used?: unknown;
      size?: unknown;
    };
    if (update.sessionUpdate === "usage_update" && typeof update.used === "number" && typeof update.size === "number") fill.window = { used: update.used, size: update.size };
    const single = Array.isArray(update.content) ? undefined : update.content;
    void (async () => {
      if (update.sessionUpdate === "agent_message_chunk" && single?.type === "text" && single.text) {
        // Kept before any await: the turn's result may be read as soon as the last chunk arrives.
        reply += single.text;
        await flushThought();
        appendLive(ctx.job.id, single.text);
      } else if (update.sessionUpdate === "agent_thought_chunk" && single?.type === "text" && single.text) {
        thought += single.text;
      } else if (update.sessionUpdate === "tool_call") {
        // Trace first, before any await: updates are handled concurrently, and this call's
        // completion may be handled while the event below is still being written.
        const flushed = flushThought();
        result.toolCalls += 1;
        const summary = (update.title ?? update.kind ?? "tool").slice(0, 160);
        const started = trace.toolStart(update.toolCallId ?? "", update.kind ?? "tool", update.rawInput ?? {}, summary);
        appendLive(ctx.job.id, `\n· ${summary}\n`);
        await ctx.event("tool", { name: update.kind ?? "tool", ok: true, summary, engine: "cursor" });
        await ctx.progress(summary);
        await Promise.all([flushed, started]);
      } else if (update.sessionUpdate === "tool_call_update" && (update.status === "completed" || update.status === "failed")) {
        const text = Array.isArray(update.content) ? update.content.map((part) => part.content?.text ?? "").filter(Boolean).join("\n") : "";
        await trace.toolEnd(update.toolCallId ?? "", update.rawOutput ?? text, update.status === "completed");
      }
    })().catch(() => undefined);
  };
  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    touchLive(ctx.job.id);
    void rpc.receive(line);
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-4000);
  });
  const exited = new Promise<number>((resolve) => child.once("close", (code) => resolve(code ?? 1)));
  void exited.then(() => rpc.close(`Cursor's agent stopped. ${stderr.trim().split("\n").filter((line) => !/certificate/i.test(line)).slice(-3).join(" | ")}`.trim()));
  const kill = () => {
    if (child.exitCode !== null || !child.pid) return;
    if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        child.kill("SIGTERM");
      }
    }
  };
  const stop = () => {
    if (sessionId) rpc.notify("session/cancel", { sessionId });
    setTimeout(kill, 3000).unref();
  };
  ctx.signal.addEventListener("abort", stop, { once: true });
  try {
    await rpc.request("initialize", { protocolVersion: 1, clientCapabilities: ACP_CLIENT_CAPABILITIES });
    // The login the person already made with `agent login`; Ensemble never sees it.
    await rpc.request("authenticate", { methodId: "cursor_login" }).catch(() => undefined);
    const mcpServers = [
      {
        name: server,
        command: process.execPath,
        args: [hookScriptPath("ensemble-ask-mcp.mjs")],
        env: Object.entries(ensembleMcp).map(([name, value]) => ({ name, value })),
      },
    ];
    const signedOut = (error: Error) => {
      throw /authentication required/i.test(error.message) ? new Error("Cursor's agent is not signed in on this computer. Run `agent login` there, then Run again.") : error;
    };
    let session: Record<string, unknown>;
    if (options.resume) {
      // The next message in a chat: the same Cursor session, so it remembers the conversation.
      replaying = true;
      session = await rpc
        .request("session/load", { sessionId: options.resume, cwd: ctx.root, mcpServers })
        .then(() => ({ sessionId: options.resume }))
        .catch((error: Error) => {
          if (/authentication required/i.test(error.message)) signedOut(error);
          throw new SessionGoneError(`Cursor could not reopen the chat's session: ${error.message}`);
        })
        .finally(() => {
          replaying = false;
        });
    } else {
      session = await rpc.request("session/new", { cwd: ctx.root, mcpServers }).catch(signedOut);
    }
    sessionId = typeof session.sessionId === "string" ? session.sessionId : null;
    if (!sessionId) throw new Error("Cursor's agent did not start a session.");
    ctx.agentSession = sessionId;
    // What Cursor's session says it runs (node/settings.ts observed): its current model, when it reports one.
    const current = (session.models as { currentModelId?: unknown } | undefined)?.currentModelId;
    // The run's model is the one Cursor reports, never the one asked for (Runs shows both).
    result.model = typeof current === "string" && current ? current : null;
    await ctx.event("engine", { engine: "cursor", model: result.model, requested: options.model && options.model !== "default" ? options.model : null, session: sessionId, observed: result.model ? { model: result.model } : {} });
    await ctx.progress("Cursor started");
    // The reopened session's history as exchanges: the run brings in what the person said in the agent's own
    // app since its last run there, and its note leads the prompt.
    history = options.resume && !overflow ? acpTurns(replayed) : null;
    const note = history && options.onReplay ? await options.onReplay(sessionId, history).catch(() => null) : null;
    const brief = options.resume || options.chat ? options.prompt : titledPrompt(ctx.taskTitle, options.prompt);
    const text = note ? `${note}\n\n${brief}` : brief;
    sent += 1;
    const done = (await rpc.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] })) as { stopReason?: string; usage?: { inputTokens?: number; outputTokens?: number } };
    result.turns = 1;
    result.tokensIn += done.usage?.inputTokens ?? 0;
    result.tokensOut += done.usage?.outputTokens ?? 0;
    if (typeof done.usage?.inputTokens === "number" || typeof done.usage?.outputTokens === "number") result.usageReported = true;
    if (fill.window) await ctx.event("engine_context", { used: fill.window.used, size: fill.window.size });
    await options.stopCheck();
    if (ctx.signal.aborted || done.stopReason === "cancelled") throw new DOMException("Stopped", "AbortError");
    if (done.stopReason === "refusal") throw new Error("Cursor's agent refused the task.");
    await flushThought();
    result.text = reply.trim();
    // The session's prompts now, for the next run's replay.
    result.prompts = held();
    return result;
  } catch (error) {
    // A prompt sent before the run failed or was stopped is in the session all the same: the count goes with what
    // is thrown, for the run to note (outside-runs.ts).
    throw withPrompts(ctx.signal.aborted ? new DOMException("Stopped", "AbortError") : error, sessionId, held());
  } finally {
    ctx.signal.removeEventListener("abort", stop);
    unregisterEngineRun(ctx.job.id);
    lines.close();
    if (child.exitCode === null) {
      child.stdin.end();
      setTimeout(kill, 2000).unref();
    }
  }
}
