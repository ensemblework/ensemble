/**
 * A computer's own tools that are not MCP (docs/25 §12.1): declared here, checked when declared, reported to the
 * web without their address, headers, program or environment, and called only for a tool still declared here,
 * for a call the web marked as its owner's own. A web request with a saved secret goes through secret_http
 * (only to an allowed origin, the value hidden in the answer); a script runs without a shell with its input on stdin.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { localCustomToolsOf, customToolAppKey, CUSTOM_TOOL_ID } from "@ensemble/shared-types";

const dir = mkdtempSync(join(tmpdir(), "ensemble-custom-tools-"));
process.env.ENSEMBLE_REMOTE_STATE_DIR = dir;
process.env.ENSEMBLE_SECRET_KEY = randomBytes(32).toString("base64");

const { customToolRecord, putCustomTool, findCustomTool, loadCustomTools, removeCustomTool, reportedCustomTool, callCustomTool } = await import("./custom.js");
const { putLocalServer, loadLocalServers } = await import("./store.js");
const { localToolCapabilities } = await import("./capabilities.js");
const { localCustomAnswer, answerLocalCustomRequest } = await import("./answer.js");
const { encrypt } = await import("../lib/secrets.js");

after(() => rmSync(dir, { recursive: true, force: true }));

const SECRET = "sk_live_custom_tool_secret_123";
/** A fake runSecret table holding one saved secret allowed for one origin. */
const prisma = {
  runSecret: {
    findMany: async () => [{ name: "STRIPE_KEY", value: encrypt(SECRET), allow: ["https://api.example.com"] }],
  },
} as never;
const owner = { kind: "chat" as const };

type Sent = { url: string; method: string; headers: Record<string, string>; body?: string; redirect?: string };
function fakeFetch(answer: (sent: Sent) => Response) {
  const sent: Sent[] = [];
  const impl = (async (input: URL | string, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => (headers[key] = value));
    const one = { url: String(input), method: init?.method ?? "GET", headers, ...(typeof init?.body === "string" ? { body: init.body } : {}), ...(init?.redirect ? { redirect: init.redirect } : {}) };
    sent.push(one);
    return answer(one);
  }) as typeof fetch;
  return { impl, sent };
}

const httpTool = { name: "create_ticket", description: "Opens a ticket in our tracker.", inputSchema: { type: "object", properties: { title: { type: "string" } }, required: ["title"] }, target: { kind: "http", url: "https://api.example.com/tickets", headers: { Authorization: "Bearer {{stripe_key}}" } } };

test("a declaration is checked: the address, the one secret, the schema and the script's folder", async () => {
  const row = await customToolRecord(httpTool);
  assert.match(row.id, CUSTOM_TOOL_ID);
  assert.ok(row.id.startsWith("create-ticket-"));
  assert.equal(row.readOnly, false, "a tool writes unless it says it only reads");
  assert.deepEqual(row.target, { kind: "http", url: "https://api.example.com/tickets", method: "POST", headers: { Authorization: "Bearer {{stripe_key}}" }, secret: "STRIPE_KEY" });

  const refused = async (raw: unknown, pattern: RegExp) => assert.rejects(customToolRecord(raw), (error: Error) => pattern.test(error.message));
  await refused({ ...httpTool, target: { kind: "http", url: "http://api.example.com/x" } }, /https/);
  await refused({ ...httpTool, target: { kind: "http", url: "https://me:pw@api.example.com/x" } }, /header with a saved secret/);
  await refused({ ...httpTool, target: { kind: "http", url: "https://api.example.com/{{STRIPE_KEY}}" } }, /never in the address/);
  await refused({ ...httpTool, target: { kind: "http", url: "https://api.example.com/x", headers: { A: "{{ONE}}", B: "{{TWO}}" } } }, /one saved secret/);
  await refused({ ...httpTool, target: { kind: "http", url: "https://api.example.com/x", headers: { Host: "evil" } } }, /set by the request itself/);
  await refused({ ...httpTool, inputSchema: { type: "array" } }, /type: object/);
  await refused({ ...httpTool, name: "Create Ticket" }, /name/);
  await refused({ ...httpTool, extra: true }, /Unrecognized|extra/);
  await refused({ name: "run_it", description: "x", target: { kind: "script", command: "node", cwd: join(dir, "missing") } }, /not a folder/);

  const local = await customToolRecord({ ...httpTool, target: { kind: "http", url: "http://127.0.0.1:8080/hook", method: "GET" } });
  assert.deepEqual(local.target, { kind: "http", url: "http://127.0.0.1:8080/hook", method: "GET" }, "http only to this computer itself");
});

test("the web learns the name, description, schema and kind, never the address, headers, secret, program or environment", async () => {
  putCustomTool(await customToolRecord(httpTool));
  putCustomTool(await customToolRecord({ name: "word_count", description: "Counts words.", readOnly: true, target: { kind: "script", command: process.execPath, args: ["-e", "1"], env: { API_TOKEN: "hidden-value" } } }));
  putCustomTool(await customToolRecord({ name: "missing_program", description: "Cannot run.", target: { kind: "script", command: "no-such-program-for-ensemble-tests" } }));
  putLocalServer({ id: "echo", name: "Echo", command: process.execPath, args: [], addedAt: new Date().toISOString(), status: "error", error: "Not started yet.", tools: [] });
  assert.equal(loadLocalServers().length, 1, "custom tools and local servers share the file without losing each other");
  assert.equal(loadCustomTools().length, 3);

  const capabilities = localToolCapabilities(loadLocalServers(), loadCustomTools());
  const text = JSON.stringify(capabilities);
  for (const hidden of ["api.example.com", "Bearer", "STRIPE_KEY", "hidden-value", "API_TOKEN", process.execPath]) assert.ok(!text.includes(hidden), `${hidden} is never reported`);
  const reported = localCustomToolsOf(capabilities as never);
  assert.deepEqual(reported.map((tool) => [tool.name, tool.kind, tool.readOnly, tool.status]), [["create_ticket", "http", false, "ready"], ["word_count", "script", true, "ready"], ["missing_program", "script", false, "error"]]);
  assert.match(reported[2]!.error ?? "", /not found/);
  assert.equal(customToolAppKey(reported[0]!.id), `custom:${reported[0]!.id}`);

  const changed = await customToolRecord({ ...httpTool, description: "Opens a ticket (changed)." }, findCustomTool("create_ticket"));
  putCustomTool(changed);
  assert.equal(loadCustomTools().length, 3, "declaring a name again replaces it, keeping its id");
  assert.equal(findCustomTool("create_ticket")?.description, "Opens a ticket (changed).");
});

test("a web request with a secret goes only through secret_http, and the value is hidden in the answer", async () => {
  const row = findCustomTool("create_ticket")!;
  const { impl, sent } = fakeFetch((one) => new Response(JSON.stringify({ ok: true, echoed: one.headers.authorization }), { status: 201, headers: { "content-type": "application/json" } }));
  const output = await callCustomTool(row, { title: "Printer jam" }, { prisma, userId: "u1", caller: owner, fetchImpl: impl });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.url, "https://api.example.com/tickets");
  assert.equal(sent[0]!.method, "POST");
  assert.equal(sent[0]!.headers.authorization, `Bearer ${SECRET}`, "the secret is put in by reference");
  assert.equal(sent[0]!.body, JSON.stringify({ title: "Printer jam" }));
  assert.equal(sent[0]!.redirect, "manual");
  assert.equal(output.isError, false);
  assert.match(output.text, /HTTP 201/);
  assert.ok(!output.text.includes(SECRET), "the value never comes back");

  const elsewhere = await customToolRecord({ ...httpTool, name: "elsewhere", target: { ...httpTool.target, url: "https://other.example.com/x" } });
  const refused = await callCustomTool(elsewhere, { title: "x" }, { prisma, userId: "u1", caller: owner, fetchImpl: impl });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /may only be sent to https:\/\/api\.example\.com/);
  assert.equal(sent.length, 1, "nothing is sent to an origin the owner did not allow");
});

test("a web request without a secret sends GET input as the query and does not follow a redirect", async () => {
  const row = await customToolRecord({ name: "lookup", description: "Looks up.", readOnly: true, target: { kind: "http", url: "https://status.example.com/check", method: "GET" } });
  const { impl, sent } = fakeFetch(() => new Response("", { status: 302, headers: { location: "https://elsewhere.example.com/" } }));
  const output = await callCustomTool(row, { q: "printer", filter: { open: true } }, { prisma, userId: "u1", caller: owner, fetchImpl: impl });
  const url = new URL(sent[0]!.url);
  assert.equal(url.searchParams.get("q"), "printer");
  assert.equal(url.searchParams.get("filter"), JSON.stringify({ open: true }));
  assert.equal(sent[0]!.body, undefined);
  assert.match(output.text, /HTTP 302/);
  assert.match(output.text, /not followed/);

  const failing = fakeFetch(() => new Response("nope", { status: 500 }));
  assert.equal((await callCustomTool(row, {}, { prisma, userId: "u1", caller: owner, fetchImpl: failing.impl })).isError, true);
});

test("a script runs without a shell, reads its input on stdin, and a failure is an error", async () => {
  const echo = await customToolRecord({ name: "shout", description: "Shouts.", target: { kind: "script", command: process.execPath, args: ["-e", "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const i=JSON.parse(s);process.stdout.write(i.text.toUpperCase()+' '+process.env.SUFFIX)})"], env: { SUFFIX: "!" } } });
  const output = await callCustomTool(echo, { text: "hello; rm -rf /" }, { prisma, userId: "u1", caller: owner });
  assert.deepEqual(output, { text: "HELLO; RM -RF / !", isError: false });

  const fails = await customToolRecord({ name: "fails", description: "Fails.", target: { kind: "script", command: process.execPath, args: ["-e", "console.error('bad input');process.exit(3)"] } });
  const failed = await callCustomTool(fails, {}, { prisma, userId: "u1", caller: owner });
  assert.equal(failed.isError, true);
  assert.match(failed.text, /exited with code 3/);
  assert.match(failed.text, /bad input/);

  const gone = await customToolRecord({ name: "gone", description: "Gone.", target: { kind: "script", command: "no-such-program-for-ensemble-tests" } });
  const missing = await callCustomTool(gone, {}, { prisma, userId: "u1", caller: owner });
  assert.equal(missing.isError, true);
  assert.match(missing.text, /not found/);
});

test("a call is checked here again: the tool must still be declared with that id, able to run, and the owner's own", async () => {
  const counter = await customToolRecord({ name: "counter", description: "Counts.", readOnly: true, target: { kind: "script", command: process.execPath, args: ["-e", "process.stdout.write('3 words')"] } });
  putCustomTool(counter);
  const ok = await localCustomAnswer({ id: "r1", tool: counter.id, input: {}, caller: owner, owner: true }, { prisma });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { text: "3 words", isError: false });

  assert.equal((await localCustomAnswer({ id: "r2", tool: "counter-000000", input: {}, caller: owner, owner: true }, { prisma })).status, 404, "an id this computer did not make");
  assert.equal((await localCustomAnswer({ id: "r3", tool: findCustomTool("missing_program")!.id, input: {}, caller: owner, owner: true }, { prisma })).status, 409);

  const answers: Array<{ id: string; status: number }> = [];
  const client = { answerCode: async (id: string, answer: { status: number }) => answers.push({ id, status: answer.status }) };
  await answerLocalCustomRequest(client, { id: "r4", tool: counter.id, input: {}, caller: owner }, { prisma });
  await answerLocalCustomRequest(client, { id: "r5", tool: counter.id, input: {}, caller: owner, owner: true }, { prisma });
  await answerLocalCustomRequest(client, { id: "r6", tool: "Not An Id", input: {}, caller: owner, owner: true }, { prisma });
  assert.deepEqual(answers, [{ id: "r4", status: 403 }, { id: "r5", status: 200 }, { id: "r6", status: 400 }]);

  assert.equal(removeCustomTool("counter")?.id, counter.id);
  assert.equal((await localCustomAnswer({ id: "r7", tool: counter.id, input: {}, caller: owner, owner: true }, { prisma })).status, 404, "a removed tool is refused");
});
