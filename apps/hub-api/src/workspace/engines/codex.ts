/**
 * Codex as the run's engine: the person's own Codex, signed in with their own ChatGPT account
 * or key, driven through `codex app-server` (JSON lines over stdio). It is the standalone
 * `codex` when one is on PATH, else the copy the ChatGPT app ships, which shares the same
 * `~/.codex` sign-in, so a computer with only the app works too. Ensemble never reads, copies or
 * starts a sign-in; a Codex that is not signed in is refused with how to sign in.
 *
 * Codex keeps its own OS sandbox (Seatbelt, bubblewrap or its Windows sandbox) with the run's
 * writable folders and internet setting; Ensemble does not wrap it in a second one (nesting
 * fails on macOS). Every approval Codex asks for (a command, a file change, more access) is
 * judged by the run's rules (`judge.ts`), and questions go through Ensemble's `ask_person` MCP
 * tool to Needs me. In Ask mode in a folder that is not trusted, Codex asks before each command
 * it does not consider safe ("untrusted"); otherwise only when it wants to leave its sandbox.
 */
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { ensembleDataDenies } from "../data-denies.js";
import { askpassPath, ENSEMBLE_SOURCE, SECRET_PATHS, workspaceRoot } from "../guard.js";
import { bundledCodex } from "../handoff.js";
import { appendLive, touchLive } from "../live-log.js";
import { hostExecutable, npmCodexProgram } from "../policy.js";
import { askPerson, type JobContext } from "../tools.js";
import { heldElsewhere, noteChanges, writtenOutside } from "../folder-claims.js";
import { claudeFilesystem, engineSandboxPaths, openRoots, type EngineResult } from "./claude-code.js";
import { answerForm } from "./elicitation.js";
import { judgeEngineCall, type EngineAnswer } from "./judge.js";
import { RpcConnection } from "./rpc.js";
import { engineLaunch } from "./read-mask.js";
import { engineStarted, engineTrust, hookScriptPath, mcpEnv, readOnlyEnv, registerEngineRun, SessionBusyError, SessionGoneError, unregisterEngineRun } from "./registry.js";
import { BUSY_CARD, BUSY_WAIT, CodexThreadBusy, resumeCodexThread } from "./session-restart.js";
import { otherCodexThread, SUB_AGENT, SubAgentLog } from "./sub-agents.js";
import { EngineTrace } from "./trace.js";
import { codexProject, codexProjectThreads, fileCodexAppProject, nameCodexThread, sessionTitle } from "./app-sessions.js";
import { agentProjectOf } from "../agent-projects.js";
import { codexProviderKey, codexProviderKeyEnv } from "../../subscriptions/detect.js";
import { withoutHostSession } from "../../subscriptions/host-session.js";
import { RUN_SERVER } from "../../subscriptions/agent-mcp.js";

/** Keys in Ensemble's own environment that must not stand in for the person's Codex sign-in. */
const KEY_VARIABLES = ["OPENAI_API_KEY", "CODEX_API_KEY", "CODEX_ACCESS_TOKEN"];

/** The person's Codex: the standalone CLI first (stable path on the trusted PATH), else the ChatGPT app's. */
export async function codexBinary(): Promise<string | null> {
  return (await hostExecutable("codex").catch(() => null)) ?? (await npmCodexProgram()) ?? bundledCodex();
}

export async function detectCodex(): Promise<{ path: string; version: string; fromApp: boolean } | null> {
  const path = await codexBinary();
  if (!path) return null;
  const result = spawnSync(path, ["--version"], { encoding: "utf8", timeout: 10_000 });
  if (result.status !== 0) return null;
  return { path, version: result.stdout.trim().split(/\s+/).pop() ?? "", fromApp: path === bundledCodex() };
}

const words = (value: unknown): string => (typeof value === "string" ? value : Array.isArray(value) ? value.join(" ") : "");

/** A Codex approval request, answered by the run's rules (and the person, when they must decide). */
export async function answerCodex(
  ctx: JobContext,
  method: string,
  params: Record<string, unknown>,
  files: Map<string, string[]>,
  judge: typeof judgeEngineCall = judgeEngineCall,
  ask: typeof askPerson = askPerson,
  server = "ensemble",
): Promise<unknown> {
  const verdictFor = async (calls: Array<{ tool: string; input: Record<string, unknown> }>): Promise<EngineAnswer> => {
    for (const call of calls) {
      const verdict = await judge(ctx, call);
      if (verdict.decision !== "allow") return verdict;
    }
    return { decision: "allow" };
  };
  const note = async (verdict: EngineAnswer) => {
    if (verdict.decision !== "allow") await ctx.event("tool", { name: "codex", ok: false, summary: verdict.message ?? "Refused", engine: "codex" });
  };
  switch (method) {
    case "item/commandExecution/requestApproval": {
      if (params.kind === "writeStdin") return { decision: "accept" };
      const network = params.networkApprovalContext as { host?: string } | null | undefined;
      // The folder Codex runs it in (its `workdir`), so relative paths are judged where they really are.
      const cwd = typeof params.cwd === "string" && params.cwd ? { cwd: params.cwd } : {};
      // With its sandbox on and `on-request`, Codex asks only to run a command outside the sandbox: judged as that
      // (`dangerouslyDisableSandbox`, as for Claude Code's retry), so it is the one boundary case asked on Needs me.
      const escape = ctx.sandboxed && codexApprovalPolicy(ctx) === "on-request" ? { dangerouslyDisableSandbox: true } : {};
      const verdict = network?.host
        ? await verdictFor([{ tool: "WebFetch", input: { url: `https://${network.host}` } }])
        : await verdictFor([{ tool: "Bash", input: { command: words(params.command), ...cwd, ...escape } }]);
      await note(verdict);
      return { decision: verdict.decision === "allow" ? "accept" : "decline" };
    }
    case "item/fileChange/requestApproval": {
      const paths = files.get(String(params.itemId)) ?? [];
      const grant = typeof params.grantRoot === "string" ? [params.grantRoot] : [];
      const verdict = paths.length || grant.length ? await verdictFor([...paths, ...grant].map((path) => ({ tool: "Write", input: { file_path: path } }))) : { decision: "deny" as const, message: "Ensemble could not see which files this change touches." };
      await note(verdict);
      return { decision: verdict.decision === "allow" ? "accept" : "decline" };
    }
    case "item/permissions/requestApproval": {
      // More access for this turn: internet, or reading and writing more folders.
      const wanted = (params.permissions ?? {}) as { network?: { enabled?: boolean | null } | null; fileSystem?: { read?: string[] | null; write?: string[] | null } | null };
      const granted: Record<string, unknown> = {};
      if (wanted.network?.enabled && ctx.network && (await verdictFor([{ tool: "WebFetch", input: {} }])).decision === "allow") granted.network = { enabled: true };
      const read = (wanted.fileSystem?.read ?? []).filter(Boolean);
      const write = (wanted.fileSystem?.write ?? []).filter(Boolean);
      const readOk: string[] = [];
      const writeOk: string[] = [];
      for (const path of read) if ((await judge(ctx, { tool: "Read", input: { file_path: path } })).decision === "allow") readOk.push(path);
      for (const path of write) if ((await judge(ctx, { tool: "Write", input: { file_path: path } })).decision === "allow") writeOk.push(path);
      if (readOk.length || writeOk.length) granted.fileSystem = { read: readOk, write: writeOk };
      return { permissions: granted, scope: "turn" };
    }
    case "item/tool/requestUserInput": {
      const questions = (Array.isArray(params.questions) ? params.questions : []) as Array<{ id: string; question: string; options?: Array<{ label: string }> | null; isOther?: boolean }>;
      const answers: Record<string, { answers: string[] }> = {};
      for (const item of questions) {
        const options = (item.options ?? []).map((option) => option.label).filter(Boolean);
        const marked = options.find((label) => /\(recommended\)/i.test(label)) ?? null;
        const recommended = marked ?? options[0] ?? null;
        if (ctx.job.unattended) {
          if (recommended) {
            answers[item.id] = { answers: [recommended] };
            ctx.decisions?.push({ question: item.question, options, recommended });
            await ctx.event("decision", { question: item.question, options, recommended, by: "unattended" });
          }
          continue;
        }
        const answer = await ask(ctx, { event: "question", toolName: "question", title: item.question, options, allowCustom: item.isOther !== false, recommended, recommendedByAgent: Boolean(marked) });
        if (answer.decision === "allow" && answer.answer) answers[item.id] = { answers: [answer.answer] };
      }
      return { answers };
    }
    case "mcpServer/elicitation/request": {
      // Ensemble's own ask_person server (`server`, its name in the run) never elicits. A form with fields is a question from
      // another server, asked like any other; one without fields (Codex's approval to run an MCP tool) needs the person like a command.
      // Ensemble's server's name never has `__` in it: a server called `ensemble__x` is the person's.
      if (params.serverName === server && !server.includes("__")) return { action: "accept", content: null, _meta: null };
      const schema = (params.requestedSchema ?? {}) as { properties?: Record<string, unknown> };
      if (typeof params.mode === "string" && /form/i.test(params.mode) && Object.keys(schema.properties ?? {}).length) {
        const form = await answerForm(ctx, { message: typeof params.message === "string" ? params.message : "", requestedSchema: schema }, ask);
        return { action: form.action, content: form.content ?? null, _meta: null };
      }
      // Codex's approval names the server, not the tool: judged under a name no tool has (`mcp__<server>__*`), so a server
      // called `ensemble__ask_person` or `ensemble__browser_x` is never taken for one of Ensemble's own tools or groups.
      const verdict = await verdictFor([{ tool: `mcp__${String(params.serverName)}__*`, input: {} }]);
      return { action: verdict.decision === "allow" ? "accept" : "decline", content: null, _meta: null };
    }
    case "execCommandApproval": {
      const verdict = await verdictFor([{ tool: "Bash", input: { command: words(params.command), ...(typeof params.cwd === "string" && params.cwd ? { cwd: params.cwd } : {}) } }]);
      return { decision: verdict.decision === "allow" ? "approved" : { denied: { rejection: verdict.message ?? "Not allowed in this run." } } };
    }
    case "applyPatchApproval": {
      const changed = Object.keys((params.fileChanges ?? {}) as Record<string, unknown>);
      const verdict = await verdictFor(changed.map((path) => ({ tool: "Write", input: { file_path: path } })));
      return { decision: verdict.decision === "allow" ? "approved" : { denied: { rejection: verdict.message ?? "Not allowed in this run." } } };
    }
    default:
      // Sign-in tokens, attestation, tools Ensemble did not register: never handled for Codex.
      throw new Error(`${method} is not handled by Ensemble.`);
  }
}

/**
 * How Codex asks. Without its sandbox, before every command it does not consider safe, so the
 * run's rules (the outside-folder rule above all) see each one; most are answered by those rules
 * without the person. With its sandbox, the same in Ask mode in a folder that is not trusted, and
 * otherwise only when it wants to leave the sandbox. A read-only run (`review`: a folder shared read
 * only, a team's role that may not change files) always asks, in Codex's read-only sandbox
 * (`codexSandboxMode`), so no edit or command inside the folder goes past the run's rules.
 */
export function codexApprovalPolicy(ctx: Pick<JobContext, "accessMode" | "trusted" | "sandboxed"> & { job: { unattended: boolean } }): "untrusted" | "on-request" {
  if (!ctx.sandboxed || ctx.accessMode === "review") return "untrusted";
  return ctx.accessMode === "read-write" && !ctx.job.unattended && !ctx.trusted ? "untrusted" : "on-request";
}

/** Codex's sandbox for a run: none without Ensemble's sandbox, read only for a read-only run, else the folder writable. */
export function codexSandboxMode(ctx: Pick<JobContext, "accessMode" | "sandboxed">): "read-only" | "workspace-write" | "danger-full-access" {
  if (!ctx.sandboxed) return "danger-full-access";
  return ctx.accessMode === "review" ? "read-only" : "workspace-write";
}

export async function runCodex(
  ctx: JobContext,
  options: {
    prompt: string;
    model?: string | null;
    effort?: string | null;
    /** The service tier that is the model's fast mode ("priority"), when fast mode was chosen. */
    serviceTier?: string | null;
    stopCheck: () => Promise<void>;
    resume?: string | null;
    chat?: boolean;
    trace?: EngineTrace;
  },
): Promise<EngineResult> {
  const codex = await codexBinary();
  if (!codex) throw new Error("Codex is not on this computer. Install the ChatGPT app or the Codex CLI, sign in, and Run again.");
  const credential = registerEngineRun(ctx);
  const ensembleMcp = mcpEnv(credential, options.chat === true, ctx.job.context);
  // The provider key from the login shell when this runtime (the desktop app, a login service) did not inherit it.
  const env: NodeJS.ProcessEnv = { ...withoutHostSession(process.env), ...codexProviderKeyEnv(), ...ctx.secretEnv, ...readOnlyEnv(ctx), ...ensembleMcp };
  // A key variable the person's own model provider reads (`env_key` in config.toml) stays: it is their provider, not an API account billed instead of the plan.
  for (const key of KEY_VARIABLES) if (key !== codexProviderKey()) delete env[key];
  delete env.ENSEMBLE_DESKTOP_TOKEN;
  delete env.ENSEMBLE_INTERNAL_TOKEN;
  // Ensemble's server as the run named it before its prompt (agent.ts runServerOf): another name only when the person's
  // own `ensemble` is a url entry, which Codex refuses to merge Ensemble's command into.
  const ours = ctx.runServer ?? RUN_SERVER;
  // With the run's sandbox on, Linux keeps keys and Ensemble's data closed to Codex and everything it starts (read-mask.ts).
  const launch = engineLaunch(ctx, "codex", codex, ["app-server"], env, [dirname(hookScriptPath("ensemble-ask-mcp.mjs"))]);
  const child: ChildProcessWithoutNullStreams = spawn(launch.program, launch.args, { cwd: ctx.root, env, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true });
  engineStarted(ctx, child);
  // Codex may exit first; a late write is dropped, never thrown.
  child.stdin.on("error", () => undefined);
  const server = new RpcConnection((line) => {
    if (child.stdin.writable) child.stdin.write(line);
  });
  // The caller may hold the trace, to close it if the run stops before the engine returns.
  const trace = options.trace ?? new EngineTrace(ctx, "codex");
  const result: EngineResult = { text: "", turns: 0, toolCalls: 0, tokensIn: 0, tokensOut: 0, model: null, costUsd: null, trace };
  const files = new Map<string, string[]>();
  const children = new SubAgentLog((kind, data) => ctx.event(kind, data), "codex");
  let stderr = "";
  let threadId: string | null = null;
  let turnId: string | null = null;
  let reportedWindow: number | null = null;
  let lastInput = 0;
  let finished: (status: { status: string; error?: string }) => void = () => {};
  const turnDone = new Promise<{ status: string; error?: string }>((resolve) => (finished = resolve));

  server.onRequest = (method, params) => answerCodex(ctx, method, params, files, judgeEngineCall, askPerson, ours);
  // Notifications are handled concurrently; the turn ends only after every earlier one is done, so
  // the reply and the last tool calls are in before the result is read.
  const handling = new Set<Promise<void>>();
  /** Folders other runs held when the thread started, closed to Codex's sandbox: it reaches them only through an approval. */
  const held: string[] = [];
  server.onNotification = (method, params) => {
    const earlier = [...handling];
    // A sub-agent's thread (Codex's `spawn_agent`) reports here too, and often finishes first. Its tool calls are
    // work in the folder, kept in the trace as a sub-agent's; its messages, tokens and turn end are not the run's.
    const child = otherCodexThread(params, threadId);
    const work = (async () => {
      if (method === "item/started" || method === "item/completed") {
        const item = (params.item ?? {}) as {
          type?: string;
          id?: string;
          command?: string;
          cwd?: string;
          text?: string;
          changes?: Array<{ path: string }>;
          phase?: string | null;
          aggregatedOutput?: string | null;
          exitCode?: number | null;
          status?: string;
          summary?: string[];
          tool?: string;
          arguments?: unknown;
          result?: unknown;
          error?: unknown;
        };
        if (item.type === "fileChange" && item.id) files.set(item.id, (item.changes ?? []).map((change) => change.path));
        // Codex's `spawn_agent` names the threads it started, with what they were asked and the model: only those are the
        // session's children (another thread on this connection is not proof, and deleting a thread deletes its descendants).
        if (item.type === "collabAgentToolCall" && item.tool === "spawnAgent") {
          const spawn = item as { receiverThreadIds?: unknown; senderThreadId?: unknown; prompt?: unknown; model?: unknown };
          for (const id of Array.isArray(spawn.receiverThreadIds) ? spawn.receiverThreadIds : []) {
            if (typeof id === "string") void children.note(threadId, { id, kind: "thread", parent: typeof spawn.senderThreadId === "string" ? spawn.senderThreadId : null, title: typeof spawn.prompt === "string" ? spawn.prompt : null, model: typeof spawn.model === "string" ? spawn.model : null });
          }
        }
        if (!child && method === "item/completed" && item.type === "agentMessage" && item.text?.trim() && (item.phase === "final_answer" || item.phase === null || item.phase === undefined)) result.text = item.text.trim();
        const isTool = item.type === "commandExecution" || item.type === "fileChange" || item.type === "mcpToolCall";
        // Trace calls come first, before any await: these handlers run concurrently, and a call's
        // completion can be handled while its start is still waiting on the event write.
        const traced: Array<Promise<void>> = [];
        if (method === "item/started" && isTool) {
          result.toolCalls += 1;
          const summary = `${child ? SUB_AGENT : ""}${item.type === "commandExecution" ? `Run ${String(item.command ?? "").slice(0, 160)}` : item.type === "fileChange" ? `Change ${(item.changes ?? []).map((change) => change.path).join(", ").slice(0, 160)}` : `Use ${item.tool ?? "a tool"}`}`;
          const input = item.type === "commandExecution" ? { command: item.command } : item.type === "fileChange" ? { files: (item.changes ?? []).map((change) => change.path) } : { tool: item.tool, arguments: item.arguments };
          traced.push(trace.toolStart(item.id ?? "", item.type ?? "tool", input, summary));
          appendLive(ctx.job.id, `· ${summary}\n`);
          await ctx.event("tool", { name: item.type, ok: true, summary, engine: "codex" });
        }
        // Codex changes the folders its sandbox opens without asking: each one it changed is held for this run from now on.
        // Read when the call is done (an approval it asked for may have declined it, or waited for the folder).
        if (method === "item/completed" && isTool && item.status !== "declined") {
          const changed = item.type === "fileChange" ? (item.changes ?? []).map((change) => change.path).concat(item.changes ? [] : files.get(item.id ?? "") ?? []) : item.type === "commandExecution" && item.command ? await writtenOutside(ctx.root, item.command, item.cwd || ctx.root) : [];
          if (changed.length) await noteChanges(ctx, changed, held).catch(() => undefined);
        }
        if (method === "item/completed" && isTool) {
          const failed = item.status === "failed" || item.status === "declined" || (typeof item.exitCode === "number" && item.exitCode !== 0);
          // An MCP tool's answer is its result (or error), a command's its output.
          traced.push(trace.toolEnd(item.id ?? "", item.aggregatedOutput ?? item.result ?? item.error ?? (typeof item.exitCode === "number" ? `exit ${item.exitCode}` : item.status ?? ""), !failed));
        }
        if (!child && method === "item/completed" && item.type === "reasoning") traced.push(trace.thinking([item.text ?? "", ...(item.summary ?? [])].filter(Boolean).join("\n")));
        if (!child && method === "item/completed" && item.type === "agentMessage" && item.phase && item.phase !== "final_answer" && item.text?.trim()) traced.push(trace.message(item.text));
        await Promise.all(traced);
        if (!child && method === "item/completed" && item.type === "agentMessage" && item.text?.trim()) {
          appendLive(ctx.job.id, `${item.text.trim()}\n`);
          await ctx.progress(item.text.trim().split("\n")[0]!.slice(0, 160));
        }
      } else if (method === "thread/tokenUsage/updated" && !child) {
        const usage = (params.tokenUsage ?? {}) as { total?: { inputTokens?: number; outputTokens?: number }; last?: { inputTokens?: number }; modelContextWindow?: number | null };
        const total = usage.total ?? {};
        // The last request's input (the conversation so far): how full the thread's context is (session-choice).
        if (typeof usage.last?.inputTokens === "number" && usage.last.inputTokens > 0) lastInput = usage.last.inputTokens;
        result.tokensIn = total.inputTokens ?? result.tokensIn;
        result.tokensOut = total.outputTokens ?? result.tokensOut;
        if (typeof total.inputTokens === "number" || typeof total.outputTokens === "number") result.usageReported = true;
        // The window Codex reports for the model (node/settings.ts observed), once: Codex models have one window.
        if (typeof usage.modelContextWindow === "number" && usage.modelContextWindow > 0 && usage.modelContextWindow !== reportedWindow) {
          reportedWindow = usage.modelContextWindow;
          await ctx.event("engine_context", { size: usage.modelContextWindow, context: "default" });
        }
      } else if (method === "turn/completed" && !child) {
        if (lastInput && reportedWindow) await ctx.event("engine_context", { size: reportedWindow, context: "default", used: lastInput });
        const turn = (params.turn ?? {}) as { status?: string; error?: { message?: string } | null };
        // Bounded: a handler stuck writing an event must not hold the turn open.
        await Promise.race([Promise.all(earlier), new Promise((resolve) => setTimeout(resolve, 10_000).unref())]);
        finished({ status: turn.status ?? "completed", error: turn.error?.message });
      }
    })().catch(() => undefined);
    handling.add(work);
    void work.finally(() => handling.delete(work));
  };

  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    touchLive(ctx.job.id);
    void server.receive(line);
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-4000);
  });
  const exited = new Promise<number>((resolve) => child.once("close", (code) => resolve(code ?? 1)));
  void exited.then(() => {
    server.close("Codex stopped.");
    finished({ status: "failed", error: stderr.trim().split("\n").slice(-3).join(" | ") || "Codex stopped." });
  });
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
  // Stopped from Ensemble: ask Codex to end the turn, then end the process.
  const stop = () => {
    if (threadId && turnId) void server.request("turn/interrupt", { threadId, turnId }).catch(() => undefined);
    setTimeout(kill, 3000).unref();
  };
  ctx.signal.addEventListener("abort", stop, { once: true });

  try {
    const init = await server.request("initialize", { clientInfo: { name: "ensemble", title: "Ensemble", version: "1" }, capabilities: { experimentalApi: true, requestAttestation: false } });
    server.notify("initialized");
    const account = (await server.request("account/read", {})) as { account?: unknown; requiresOpenaiAuth?: boolean };
    if (account.requiresOpenaiAuth && !account.account) {
      throw new Error("Codex is not signed in on this computer. Open the ChatGPT app (or run `codex login`) and sign in, then Run again.");
    }
    const home = homedir();
    // Folders other runs are changing stay out of reach too, so changing one comes through an approval and waits its turn (folder-claims.ts).
    held.push(...(await heldElsewhere(ctx)));
    const closed = [...SECRET_PATHS.map((name) => join(home, name)), ...ensembleDataDenies({ home }), ENSEMBLE_SOURCE, dirname(await askpassPath()), join(await workspaceRoot(), "files"), ...held];
    const paths = await engineSandboxPaths(ctx);
    // Codex's sandbox has no deny list: no writable root may hold a closed path (a home folder holding Ensemble's code, the workspace holding its git helper).
    const writable = await openRoots(claudeFilesystem({ access: paths.access, home, writable: paths.writable, closed, homeEntries: paths.access === "read-write" ? await readdir(home).catch(() => []) : [] }).allowWrite, closed);
    const settings = {
      cwd: ctx.root,
      approvalPolicy: codexApprovalPolicy(ctx),
      approvalsReviewer: "user",
      sandbox: codexSandboxMode(ctx),
      ...(options.model && options.model !== "default" ? { model: options.model } : {}),
      config: {
        // A folder the person trusted in Ensemble is trusted in Codex too, so its own .codex/ (hooks, rules,
        // MCP servers) runs as it would in their Codex; any other folder's does not (`engineTrust`).
        projects: { [ctx.root]: { trust_level: engineTrust(ctx) ? "trusted" : "untrusted" } },
        sandbox_workspace_write: { network_access: ctx.network },
        // Codex leaves *KEY*, *SECRET* and *TOKEN* variables out of commands unless set here; this goes over its stdin.
        ...(Object.keys(ctx.secretEnv ?? {}).length ? { shell_environment_policy: { set: ctx.secretEnv } } : {}),
        mcp_servers: {
          [ours]: {
            command: process.execPath,
            args: [hookScriptPath("ensemble-ask-mcp.mjs")],
            env: ensembleMcp,
            tool_timeout_sec: 86_400,
            // On, even merged into a switched-off entry of the person's with its name (subscriptions/agent-mcp.ts codexRunServerName).
            enabled: true,
          },
        },
      },
    };
    // A task of an Ensemble project works in that project in the Codex app (app-sessions.ts).
    const project = !options.resume && !options.chat ? agentProjectOf(ctx.job.context) : null;
    const projectId = project ? await codexProject(server, { id: project.id, name: project.name, folder: project.folder ?? ctx.root }) : null;
    let inProject = projectId !== null;
    // The next message in a chat continues the same Codex thread, with this run's settings. While the
    // ChatGPT app has the thread open it cannot be resumed here: the run waits for it, not using its minutes.
    const resume = options.resume;
    let told = false;
    const thread = (
      resume
        ? await (ctx.waitForRun ?? (<T>(work: () => Promise<T>) => work()))(() =>
            resumeCodexThread((method, params) => server.request(method, params), { threadId: resume, ...settings }, {
              signal: ctx.signal,
              ...BUSY_WAIT.task,
              waiting: async () => {
                if (told) return;
                told = true;
                await ctx.progress(BUSY_CARD);
              },
            }),
          ).catch((error: Error) => {
            if (ctx.signal.aborted) throw error;
            if (error instanceof CodexThreadBusy) throw new SessionBusyError(`The ChatGPT app kept the thread open for ${Math.round(error.waitedMs / 60_000)} minutes: ${error.message}`);
            throw new SessionGoneError(`Codex could not reopen the chat's thread: ${error.message}`);
          })
        : await server.request("thread/start", { ...settings, serviceName: "ensemble", ...(projectId ? { projectId } : {}) }).catch((error: Error) => {
            // A project removed in the Codex app since: the thread starts outside any project.
            if (projectId && /project/i.test(error.message)) {
              inProject = false;
              return server.request("thread/start", { ...settings, serviceName: "ensemble" });
            }
            throw error;
          })
    ) as { thread?: { id?: string }; model?: string; reasoningEffort?: string | null };
    threadId = thread.thread?.id ?? null;
    if (!threadId) throw new Error("Codex did not start a thread.");
    ctx.agentSession = threadId;
    // Named after the task in the Codex app, not after its prompt.
    if (!options.resume && !options.chat) await nameCodexThread(server, threadId, sessionTitle(ctx.taskTitle));
    // The project, with this thread, in the ChatGPT app's sidebar: now, or once the app is closed (app-sessions.ts).
    if (project && projectId && inProject) await fileCodexAppProject({ id: projectId, name: project.name, folder: project.folder ?? ctx.root, thread: threadId }, { earlier: () => codexProjectThreads(server, projectId) }).catch(() => undefined);
    result.model = thread.model ?? null;
    // What Codex says the thread runs: its model, and its thinking level unless the turn sets one (which Codex does not echo).
    const observedEffort = !options.effort && typeof thread.reasoningEffort === "string" && thread.reasoningEffort ? thread.reasoningEffort : null;
    const observed = { ...(result.model ? { model: result.model } : {}), ...(observedEffort ? { effort: observedEffort } : {}) };
    await ctx.event("engine", { engine: "codex", model: result.model, session: threadId, version: String((init as { userAgent?: string }).userAgent ?? ""), observed });
    await ctx.progress(`Codex started${result.model ? ` (${result.model})` : ""}`);
    const turn = (await server.request("turn/start", {
      threadId,
      input: [{ type: "text", text: options.prompt, text_elements: [] }],
      sandboxPolicy: ctx.sandboxed
        ? { type: "workspaceWrite", writableRoots: writable, networkAccess: ctx.network, excludeTmpdirEnvVar: false, excludeSlashTmp: false }
        : { type: "dangerFullAccess" },
      ...(options.effort ? { effort: options.effort } : {}),
      ...(options.serviceTier ? { serviceTier: options.serviceTier } : {}),
    })) as { turn?: { id?: string } };
    turnId = turn.turn?.id ?? null;
    result.turns = 1;
    const done = await turnDone;
    await options.stopCheck();
    if (ctx.signal.aborted) throw new DOMException("Stopped", "AbortError");
    if (done.status === "failed") throw new Error(`Codex stopped: ${done.error ?? "the turn failed"}`);
    if (done.status === "interrupted") throw new DOMException("Stopped", "AbortError");
    return result;
  } catch (error) {
    if (ctx.signal.aborted) throw new DOMException("Stopped", "AbortError");
    if (error instanceof Error && /sandbox/i.test(stderr) && ctx.sandboxed) {
      throw new Error(`Codex's sandbox could not start on this computer. Turn off the sandbox for this run to use Codex directly. ${stderr.trim().slice(-300)}`);
    }
    throw error;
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
