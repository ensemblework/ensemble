/**
 * Registering local MCP servers on this computer (docs/25 §12): loopback only, from the CLI (`ensemble mcp add`,
 * `list`, `refresh`, `remove`) or this computer's own app. Adding one starts it and lists its tools; the web
 * hears of it with the next heartbeat. `call` is for `ensemble mcp` on this same computer, which offers the
 * servers' tools to the editor it runs for (docs/CONTEXT_BRIDGE.md §5.5).
 */
import { resolve } from "node:path";
import { stat } from "node:fs/promises";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { LOCAL_SERVER_ID } from "@ensemble/shared-types";
import { env } from "../config.js";
import { appendLedger } from "../lib/ledger.js";
import { expandHome } from "../workspace/guard.js";
import { wakeRemote } from "../remote/loop.js";
import { callLocalTool, closeLocalServer, localFailure, refreshLocalServer } from "./mcp.js";
import { findLocalServer, loadLocalServers, LocalServerError, putLocalServer, removeLocalServer, serverIdFor, type LocalServerRecord } from "./store.js";
import { customToolProblem, customToolRecord, findCustomTool, loadCustomTools, putCustomTool, removeCustomTool, type CustomToolRecord } from "./custom.js";

const userId = () => env.ENSEMBLE_DEV_USER_ID;

function loopback(ip: string): boolean {
  const host = ip.replace(/^::ffff:/, "");
  return host === "127.0.0.1" || host === "::1";
}

const HERE_ONLY = "Local MCP servers and your own tools are set up on this computer only.";

/** What the owner sees here: the command too (it is theirs), and the names of its environment variables, never their values. */
export function localServerView(row: LocalServerRecord, full = false) {
  return {
    id: row.id,
    name: row.name,
    command: row.command,
    args: row.args,
    ...(row.cwd ? { cwd: row.cwd } : {}),
    env: Object.keys(row.env ?? {}),
    status: row.status,
    ...(row.error ? { error: row.error } : {}),
    tools: row.tools.map((tool) => ({
      name: tool.name,
      readOnly: tool.readOnly,
      ...(tool.title ? { title: tool.title } : {}),
      // `?full=1` (for `ensemble mcp`): what an editor needs to call it.
      ...(full ? { ...(tool.description ? { description: tool.description } : {}), inputSchema: tool.inputSchema } : {}),
    })),
    ...(row.more ? { more: row.more } : {}),
    addedAt: row.addedAt,
    ...(row.checkedAt ? { checkedAt: row.checkedAt } : {}),
  };
}

const EnvName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,99}$/, "An environment variable's name is letters, digits and _.");

export const AddLocalServer = z
  .object({
    name: z.string().trim().min(1).max(60),
    id: z.string().regex(LOCAL_SERVER_ID).optional(),
    command: z.string().trim().min(1).max(1000),
    args: z.array(z.string().max(2000)).max(50).default([]),
    cwd: z.string().min(1).max(1000).optional(),
    env: z.record(EnvName, z.string().max(8000)).optional(),
  })
  .strict();

/**
 * A custom tool as the owner sees it here: its address and method, or its program, and the names of its headers
 * and environment variables, never their values (a header can hold a token typed in).
 */
export function customToolView(row: CustomToolRecord) {
  const problem = customToolProblem(row);
  const target =
    row.target.kind === "http"
      ? { kind: "http" as const, url: row.target.url, method: row.target.method, headers: Object.keys(row.target.headers ?? {}), ...(row.target.secret ? { secret: row.target.secret } : {}) }
      : { kind: "script" as const, command: row.target.command, args: row.target.args, ...(row.target.cwd ? { cwd: row.target.cwd } : {}), env: Object.keys(row.target.env ?? {}) };
  return {
    id: row.id,
    name: row.name,
    ...(row.title ? { title: row.title } : {}),
    description: row.description,
    readOnly: row.readOnly,
    inputSchema: row.inputSchema,
    target,
    status: problem ? ("error" as const) : ("ready" as const),
    ...(problem ? { error: problem } : {}),
    addedAt: row.addedAt,
  };
}

export async function localToolRoutes(app: FastifyInstance): Promise<void> {
  // The owner's own tools that are not MCP (custom.ts, docs/25 §12.1): `ensemble tools`.
  app.get("/api/remote/local-tools", async (request, reply) => {
    if (!loopback(request.ip)) return reply.code(403).send({ error: HERE_ONLY });
    return { tools: loadCustomTools().map(customToolView) };
  });

  app.post("/api/remote/local-tools", async (request, reply) => {
    if (!loopback(request.ip)) return reply.code(403).send({ error: HERE_ONLY });
    const name = (request.body as { name?: unknown } | null)?.name;
    const existing = typeof name === "string" ? findCustomTool(name) : null;
    let record: CustomToolRecord;
    try {
      record = await customToolRecord(request.body, existing?.name === name ? existing : null);
      putCustomTool(record);
    } catch (error) {
      if (error instanceof LocalServerError) return reply.code(error.statusCode).send({ error: error.message });
      throw error;
    }
    await appendLedger({ userId: userId(), actor: "me", action: existing ? "localtool.changed" : "localtool.added", payload: { tool: record.id, name: record.name, kind: record.target.kind } }).catch(() => undefined);
    wakeRemote();
    return reply.code(existing ? 200 : 201).send({ tool: customToolView(record) });
  });

  app.delete("/api/remote/local-tools/:id", async (request, reply) => {
    if (!loopback(request.ip)) return reply.code(403).send({ error: HERE_ONLY });
    const { id } = z.object({ id: z.string().min(1).max(60) }).parse(request.params);
    const removed = removeCustomTool(id);
    if (!removed) return reply.code(404).send({ error: `There is no tool ${id} here.` });
    await appendLedger({ userId: userId(), actor: "me", action: "localtool.removed", payload: { tool: removed.id, name: removed.name } }).catch(() => undefined);
    wakeRemote();
    return reply.code(204).send();
  });

  app.get("/api/remote/local-mcp", async (request, reply) => {
    if (!loopback(request.ip)) return reply.code(403).send({ error: HERE_ONLY });
    const { full } = z.object({ full: z.enum(["0", "1"]).optional() }).parse(request.query ?? {});
    return { servers: loadLocalServers().map((row) => localServerView(row, full === "1")) };
  });

  app.post("/api/remote/local-mcp", async (request, reply) => {
    if (!loopback(request.ip)) return reply.code(403).send({ error: HERE_ONLY });
    const body = AddLocalServer.parse(request.body);
    let cwd: string | undefined;
    if (body.cwd) {
      cwd = resolve(expandHome(body.cwd));
      const info = await stat(cwd).catch(() => null);
      if (!info?.isDirectory()) return reply.code(400).send({ error: `${cwd} is not a folder.` });
    }
    const id = body.id ?? serverIdFor(body.name);
    const existing = findLocalServer(id);
    const record: LocalServerRecord = {
      id,
      name: body.name,
      command: body.command,
      args: body.args,
      ...(cwd ? { cwd } : {}),
      ...(body.env && Object.keys(body.env).length ? { env: body.env } : {}),
      addedAt: existing?.addedAt ?? new Date().toISOString(),
      status: "error",
      error: "Not started yet.",
      tools: [],
    };
    try {
      putLocalServer(record);
    } catch (error) {
      if (error instanceof LocalServerError) return reply.code(error.statusCode).send({ error: error.message });
      throw error;
    }
    const checked = await refreshLocalServer(record);
    await appendLedger({ userId: userId(), actor: "me", action: existing ? "localmcp.changed" : "localmcp.added", payload: { server: id, status: checked.status, tools: checked.tools.length } }).catch(() => undefined);
    wakeRemote();
    return reply.code(existing ? 200 : 201).send({ server: localServerView(checked) });
  });

  app.post("/api/remote/local-mcp/:id/refresh", async (request, reply) => {
    if (!loopback(request.ip)) return reply.code(403).send({ error: HERE_ONLY });
    const { id } = z.object({ id: z.string().regex(LOCAL_SERVER_ID) }).parse(request.params);
    const server = findLocalServer(id);
    if (!server) return reply.code(404).send({ error: `There is no local server ${id} here.` });
    const checked = await refreshLocalServer(server);
    wakeRemote();
    return { server: localServerView(checked) };
  });

  app.delete("/api/remote/local-mcp/:id", async (request, reply) => {
    if (!loopback(request.ip)) return reply.code(403).send({ error: HERE_ONLY });
    const { id } = z.object({ id: z.string().regex(LOCAL_SERVER_ID) }).parse(request.params);
    await closeLocalServer(id);
    if (!removeLocalServer(id)) return reply.code(404).send({ error: `There is no local server ${id} here.` });
    await appendLedger({ userId: userId(), actor: "me", action: "localmcp.removed", payload: { server: id } }).catch(() => undefined);
    wakeRemote();
    return reply.code(204).send();
  });

  // `ensemble mcp` on this computer: the editor it runs for calls a local server's tool directly, never through the web.
  app.post("/api/remote/local-mcp/:id/call", { bodyLimit: 2 * 1024 * 1024 }, async (request, reply) => {
    if (!loopback(request.ip)) return reply.code(403).send({ error: HERE_ONLY });
    const { id } = z.object({ id: z.string().regex(LOCAL_SERVER_ID) }).parse(request.params);
    const body = z.object({ tool: z.string().min(1).max(128), input: z.record(z.string(), z.unknown()).default({}) }).parse(request.body);
    const server = findLocalServer(id);
    if (!server) return reply.code(404).send({ error: `There is no local server ${id} here.` });
    if (server.status !== "ready") return reply.code(409).send({ error: `${server.name} is not working: ${server.error ?? "it did not start"}.` });
    if (!server.tools.some((tool) => tool.name === body.tool)) return reply.code(404).send({ error: `${server.name} has no tool called ${body.tool}.` });
    try {
      const output = await callLocalTool(server, body.tool, body.input);
      await appendLedger({ userId: userId(), actor: "agent", action: "localmcp.call", payload: { server: id, tool: body.tool, caller: "editor", isError: output.isError } }).catch(() => undefined);
      return output;
    } catch (error) {
      return reply.code(502).send({ error: `${server.name} did not answer: ${localFailure(error)}` });
    }
  });
}
