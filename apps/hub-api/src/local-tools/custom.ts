/**
 * Tools of the owner's own that are not MCP (docs/25 §12.1), declared on this computer and kept in
 * `local-tools.json` beside its local servers (store.ts). Two kinds:
 *
 * - `http`: the tool's input goes to one web address, as JSON in the body (POST, PUT, PATCH) or as the query
 *   (GET, DELETE). A header may hold `{{NAME}}` for one of the owner's saved secrets, which is put in by
 *   reference with `secret_http` (credentials/secret-http.ts): only to the origins the owner allowed for it,
 *   never seen by the model, hidden in the answer. Without a secret it goes over https (or http to this
 *   computer itself), never following a redirect.
 * - `script`: one program run here, without a shell, with the input as JSON on its stdin and its stdout as
 *   the answer; a non-zero exit is an error.
 *
 * The web learns only the name, description, input schema and whether it only reads (`reportedCustomTool`),
 * never the address, headers, program or environment. A call is checked against this list again.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { CUSTOM_TOOL_ID, CUSTOM_TOOL_NAME, CUSTOM_TOOLS_MAX, LOCAL_SCHEMA_CHARS, type LocalCustomTool, type LocalToolCaller } from "@ensemble/shared-types";
import { findOnPath } from "../capture/system.js";
import { providerSafeSchema } from "../connectors/mcp/schema.js";
import { readCapped, secretHttp, SecretUseError } from "../credentials/secret-http.js";
import { secretHttpText } from "../credentials/run-tools.js";
import { secretNameProblem } from "../lib/run-secrets.js";
import { redactText } from "../lib/redact.js";
import { expandHome } from "../workspace/guard.js";
import { readLocalToolsFile, writeLocalToolsFile, LocalServerError } from "./store.js";

export const CUSTOM_HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
/** A script gets this long; then it is stopped. */
export const CUSTOM_SCRIPT_MS = 60_000;
/** What a call answers with, at most. */
export const CUSTOM_ANSWER_CHARS = 60_000;
const HTTP_TIMEOUT_MS = 30_000;
const PLACEHOLDER = /\{\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g;

export type CustomHttpTarget = { kind: "http"; url: string; method: (typeof CUSTOM_HTTP_METHODS)[number]; headers?: Record<string, string>; secret?: string };
export type CustomScriptTarget = { kind: "script"; command: string; args: string[]; cwd?: string; env?: Record<string, string> };

export interface CustomToolRecord {
  id: string;
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
  target: CustomHttpTarget | CustomScriptTarget;
  addedAt: string;
}

const HeaderName = z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/, "Not a header name.");
const EnvName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,99}$/, "An environment variable's name is letters, digits and _.");

export const AddCustomTool = z
  .object({
    name: z.string().regex(CUSTOM_TOOL_NAME, "A tool's name is lower case letters, digits and _, starting with a letter (at most 40)."),
    title: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().min(1).max(1_000),
    inputSchema: z.record(z.string(), z.unknown()).optional(),
    readOnly: z.boolean().default(false),
    target: z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("http"),
        url: z.string().min(1).max(2_000),
        method: z.enum(CUSTOM_HTTP_METHODS).default("POST"),
        headers: z.record(HeaderName, z.string().max(8_000)).optional(),
      }),
      z.object({
        kind: z.literal("script"),
        command: z.string().trim().min(1).max(1_000),
        args: z.array(z.string().max(2_000)).max(50).default([]),
        cwd: z.string().min(1).max(1_000).optional(),
        env: z.record(EnvName, z.string().max(8_000)).optional(),
      }),
    ]),
  })
  .strict();
export type AddCustomTool = z.input<typeof AddCustomTool>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readRecord(value: unknown): CustomToolRecord | null {
  if (!isRecord(value) || !isRecord(value.target)) return null;
  const { id, name, title, description, inputSchema, readOnly, target, addedAt } = value;
  if (typeof id !== "string" || !CUSTOM_TOOL_ID.test(id) || typeof name !== "string" || !CUSTOM_TOOL_NAME.test(name) || typeof description !== "string") return null;
  let read: CustomHttpTarget | CustomScriptTarget;
  if (target.kind === "http" && typeof target.url === "string" && CUSTOM_HTTP_METHODS.includes(target.method as never)) {
    read = {
      kind: "http",
      url: target.url,
      method: target.method as CustomHttpTarget["method"],
      ...(isRecord(target.headers) ? { headers: Object.fromEntries(Object.entries(target.headers).filter((entry): entry is [string, string] => typeof entry[1] === "string")) } : {}),
      ...(typeof target.secret === "string" ? { secret: target.secret } : {}),
    };
  } else if (target.kind === "script" && typeof target.command === "string" && target.command) {
    read = {
      kind: "script",
      command: target.command,
      args: Array.isArray(target.args) ? target.args.filter((item): item is string => typeof item === "string") : [],
      ...(typeof target.cwd === "string" && target.cwd ? { cwd: target.cwd } : {}),
      ...(isRecord(target.env) ? { env: Object.fromEntries(Object.entries(target.env).filter((entry): entry is [string, string] => typeof entry[1] === "string")) } : {}),
    };
  } else return null;
  return {
    id,
    name,
    ...(typeof title === "string" && title ? { title: title.slice(0, 80) } : {}),
    description: description.slice(0, 1_000),
    inputSchema: isRecord(inputSchema) ? inputSchema : { type: "object" },
    readOnly: readOnly === true,
    target: read,
    addedAt: typeof addedAt === "string" ? addedAt : new Date(0).toISOString(),
  };
}

export function loadCustomTools(): CustomToolRecord[] {
  return readLocalToolsFile().custom.map(readRecord).filter((row): row is CustomToolRecord => row !== null);
}

export function findCustomTool(idOrName: string): CustomToolRecord | null {
  return loadCustomTools().find((row) => row.id === idOrName || row.name === idOrName) ?? null;
}

export function removeCustomTool(idOrName: string): CustomToolRecord | null {
  const tools = loadCustomTools();
  const found = tools.find((row) => row.id === idOrName || row.name === idOrName);
  if (!found) return null;
  writeLocalToolsFile({ custom: tools.filter((row) => row !== found) });
  return found;
}

/** `my_tool` → `my-tool-3fa9c1`: unique across computers, so `custom:<id>` finds one tool. */
export function customToolIdFor(name: string): string {
  return `${name.replace(/_/g, "-").slice(0, 32).replace(/-+$/, "")}-${randomBytes(3).toString("hex")}`;
}

/** The address a tool may call: https anywhere, or http to this computer itself. */
function checkedUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new LocalServerError("That is not a web address.");
  }
  if (url.username || url.password) throw new LocalServerError("Put a password in a header with a saved secret ({{NAME}}), not in the address.");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new LocalServerError("A tool's address must use https (or http to this computer itself).");
  if (/\{\{\s*[A-Za-z]/.test(raw)) throw new LocalServerError("A saved secret goes in a header, never in the address.");
  return url;
}

/** The one saved secret a tool's headers name with `{{NAME}}`, or none. */
function secretOf(headers: Record<string, string> | undefined): string | undefined {
  const names = new Set<string>();
  for (const value of Object.values(headers ?? {})) for (const match of value.matchAll(PLACEHOLDER)) names.add(match[1]!.toUpperCase());
  if (names.size > 1) throw new LocalServerError(`A tool can use one saved secret; its headers name ${[...names].join(", ")}.`);
  const [name] = names;
  if (name) {
    const problem = secretNameProblem(name);
    if (problem) throw new LocalServerError(problem);
  }
  return name;
}

/** Checks a declaration and makes its record (not saved). Throws LocalServerError with what to fix. */
export async function customToolRecord(raw: unknown, existing?: CustomToolRecord | null): Promise<CustomToolRecord> {
  const parsed = AddCustomTool.safeParse(raw);
  if (!parsed.success) throw new LocalServerError(parsed.error.issues.slice(0, 3).map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; "));
  const body = parsed.data;
  const rawSchema = body.inputSchema ?? { type: "object", properties: {} };
  if (rawSchema.type !== undefined && rawSchema.type !== "object") throw new LocalServerError("A tool's input schema must be a JSON Schema for an object (type: object).");
  if (JSON.stringify(rawSchema).length > LOCAL_SCHEMA_CHARS) throw new LocalServerError(`A tool's input schema can be at most ${LOCAL_SCHEMA_CHARS} characters as JSON.`);
  const { schema, trimmed } = providerSafeSchema(rawSchema);
  if (trimmed) throw new LocalServerError("That input schema is too large or deep for the models; keep it to a few plain properties.");
  let target: CustomToolRecord["target"];
  if (body.target.kind === "http") {
    checkedUrl(body.target.url);
    const secret = secretOf(body.target.headers);
    for (const key of Object.keys(body.target.headers ?? {})) if (["host", "content-length", "connection", "transfer-encoding"].includes(key.toLowerCase())) throw new LocalServerError(`The ${key} header is set by the request itself.`);
    target = { kind: "http", url: body.target.url, method: body.target.method, ...(body.target.headers && Object.keys(body.target.headers).length ? { headers: body.target.headers } : {}), ...(secret ? { secret } : {}) };
  } else {
    let cwd: string | undefined;
    if (body.target.cwd) {
      cwd = resolve(expandHome(body.target.cwd));
      const info = await stat(cwd).catch(() => null);
      if (!info?.isDirectory()) throw new LocalServerError(`${cwd} is not a folder.`);
    }
    target = { kind: "script", command: body.target.command, args: body.target.args, ...(cwd ? { cwd } : {}), ...(body.target.env && Object.keys(body.target.env).length ? { env: body.target.env } : {}) };
  }
  return {
    id: existing?.id ?? customToolIdFor(body.name),
    name: body.name,
    ...(body.title ? { title: body.title } : {}),
    description: body.description,
    inputSchema: schema,
    readOnly: body.readOnly,
    target,
    addedAt: existing?.addedAt ?? new Date().toISOString(),
  };
}

/** Saves a record, replacing the tool with its name; at most CUSTOM_TOOLS_MAX. */
export function putCustomTool(record: CustomToolRecord): void {
  const rest = loadCustomTools().filter((row) => row.id !== record.id && row.name !== record.name);
  if (rest.length >= CUSTOM_TOOLS_MAX) throw new LocalServerError(`This computer has ${CUSTOM_TOOLS_MAX} tools of your own, the most it keeps. Remove one first.`, 409);
  writeLocalToolsFile({ custom: [...rest, record] });
}

/** Why a declared tool cannot run as it stands (its program is not found), or null. */
export function customToolProblem(row: CustomToolRecord): string | null {
  if (row.target.kind !== "script") return null;
  const env = { ...getDefaultEnvironment(), ...(row.target.env ?? {}) };
  const command = row.target.cwd && /[\\/]/.test(row.target.command) ? resolve(row.target.cwd, row.target.command) : row.target.command;
  return findOnPath(command, env) ? null : `Its program ${row.target.command} was not found on this computer.`;
}

/** What the web is told: never the address, headers, secret's name, program or environment. */
export function reportedCustomTool(row: CustomToolRecord): LocalCustomTool {
  const problem = customToolProblem(row);
  return {
    id: row.id,
    name: row.name,
    ...(row.title ? { title: row.title } : {}),
    description: row.description,
    inputSchema: row.inputSchema,
    readOnly: row.readOnly,
    kind: row.target.kind,
    status: problem ? "error" : "ready",
    ...(problem ? { error: problem } : {}),
  };
}

export type CustomOutput = { text: string; isError: boolean; truncated?: boolean };

const cut = (text: string): { text: string; truncated?: boolean } => (text.length > CUSTOM_ANSWER_CHARS ? { text: `${text.slice(0, CUSTOM_ANSWER_CHARS)}\n[cut]`, truncated: true } : { text });

/** The query for a GET or DELETE: each input field, objects as JSON. */
function withQuery(url: URL, input: Record<string, unknown>): URL {
  const next = new URL(url);
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null) continue;
    next.searchParams.set(key, typeof value === "string" ? value : JSON.stringify(value));
  }
  return next;
}

export type CustomCallContext = { prisma: Pick<PrismaClient, "runSecret">; userId: string; caller: LocalToolCaller; fetchImpl?: typeof fetch };

async function callHttp(row: CustomToolRecord, target: CustomHttpTarget, input: Record<string, unknown>, ctx: CustomCallContext): Promise<CustomOutput> {
  const hasBody = target.method === "POST" || target.method === "PUT" || target.method === "PATCH";
  const url = hasBody ? checkedUrl(target.url) : withQuery(checkedUrl(target.url), input);
  const headers: Record<string, string> = { ...(target.headers ?? {}) };
  if (hasBody && !Object.keys(headers).some((key) => key.toLowerCase() === "content-type")) headers["content-type"] = "application/json";
  const body = hasBody ? JSON.stringify(input) : undefined;
  if (target.secret) {
    const normalized = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key, value.replace(PLACEHOLDER, (_all, name: string) => `{{${name.toUpperCase()}}}`)]));
    try {
      const result = await secretHttp(
        { ref: target.secret, url: url.href, method: target.method, headers: normalized, ...(body !== undefined ? { body } : {}) },
        { prisma: ctx.prisma, userId: ctx.userId, scope: "all", via: { kind: "tool", toolId: row.id, ...(ctx.caller.kind === "run" ? { jobId: ctx.caller.jobId } : {}) }, ...(ctx.fetchImpl ? { fetchImpl: ctx.fetchImpl } : {}) },
      );
      return { ...cut(secretHttpText(result)), isError: result.status >= 400 };
    } catch (error) {
      if (error instanceof SecretUseError) return { text: error.message, isError: true };
      throw error;
    }
  }
  let response: Response;
  try {
    response = await (ctx.fetchImpl ?? fetch)(url, { method: target.method, headers, body, redirect: "manual", signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
  } catch (error) {
    return { text: `${url.origin} could not be reached: ${redactText(error instanceof Error ? error.message : String(error)).slice(0, 200)}`, isError: true };
  }
  const { bytes, truncated } = await readCapped(response);
  const lines = [`HTTP ${response.status} from ${redactText(url.origin + url.pathname)}`];
  const type = response.headers.get("content-type");
  if (type) lines.push(`content-type: ${type}`);
  if (response.status >= 300 && response.status < 400) lines.push("(A redirect is not followed.)");
  const binary = bytes.includes(0) && !/^text\/|json|xml|javascript|html/.test(type ?? "");
  const text = `${lines.join("\n")}\n\n${binary ? `[${bytes.length} bytes of binary content]` : redactText(bytes.toString("utf8"))}${truncated ? "\n[cut at 64 KB]" : ""}`;
  return { ...cut(text), isError: response.status >= 400 };
}

function callScript(target: CustomScriptTarget, input: Record<string, unknown>): Promise<CustomOutput> {
  return new Promise((done) => {
    let out = "";
    let err = "";
    let finished = false;
    const finish = (value: CustomOutput) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      done(value);
    };
    // No shell: the program and its arguments as declared. The SDK's safe environment (PATH, HOME and the like), then the tool's own.
    const child = spawn(target.command, target.args, { cwd: target.cwd, env: { ...getDefaultEnvironment(), ...(target.env ?? {}) }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({ text: `It did not finish within ${CUSTOM_SCRIPT_MS / 1000} seconds and was stopped.${out ? `\n${cut(out).text}` : ""}`, isError: true });
    }, CUSTOM_SCRIPT_MS);
    timer.unref?.();
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (out.length <= CUSTOM_ANSWER_CHARS) out += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      err = `${err}${chunk}`.slice(-2_000);
    });
    child.on("error", (error: NodeJS.ErrnoException) => finish({ text: error.code === "ENOENT" ? `Its program ${target.command} was not found on this computer.` : `It could not start: ${error.message}`, isError: true }));
    child.on("close", (code, signal) => {
      if (code === 0) return finish({ ...cut(out), isError: false });
      const why = signal ? `stopped by ${signal}` : `exited with code ${code}`;
      finish({ text: `It ${why}.${err.trim() ? `\n${redactText(err.trim())}` : ""}${out ? `\n${cut(out).text}` : ""}`, isError: true });
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(JSON.stringify(input));
  });
}

/** Runs one call of a tool declared here. */
export async function callCustomTool(row: CustomToolRecord, input: Record<string, unknown>, ctx: CustomCallContext): Promise<CustomOutput> {
  return row.target.kind === "http" ? callHttp(row, row.target, input, ctx) : callScript(row.target, input);
}
