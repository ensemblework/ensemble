/**
 * Cursor's agent's and OpenCode's own web calls in a node's turn while Ensemble's web beta is off (own-web.ts): an
 * allowlist per agent, of each one's calls exactly as it sends them. A web search and a public page pass; this computer,
 * its network, a site the owner never wants captured, a key in the address, a read with no address, anything that is not
 * that agent's web call and every call of another agent do not.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { addressesIn, announce, answerOwnWeb, ownWebCall, OWN_WEB_CALL_AGENTS, publicPage, type Announced } from "./own-web.js";

// This computer's settings (the never-captured sites) from a folder of the test's own.
process.env.ENSEMBLE_REMOTE_STATE_DIR = mkdtempSync(join(tmpdir(), "ensemble-own-web-"));

const never = () => ["bank.example.com"];
// Cursor's own web calls, as its ACP layer makes them (`requestWebPermission`).
const cursorSearch = (words: string, id = "web_search_q1") => ({ toolCallId: id, title: `Web search: ${words}`, kind: "search" });
const cursorFetch = (url: string, id = "web_fetch_q2") => ({ toolCallId: id, title: `Fetch ${url}`, kind: "fetch" });
// OpenCode's (its Rust ACP layer): the tool's name, the address or the words as the title, the tool's input.
const opencodeFetch = (url: unknown, rawInput: unknown = { url, format: "markdown" }) => ({ toolCallId: "call_1", name: "webfetch", title: typeof url === "string" ? url : "webfetch", kind: "fetch", rawInput });
const opencodeSearch = (query: string) => ({ toolCallId: "call_2", name: "websearch", title: query, kind: "other", rawInput: { query } });

test("a page the agent reads itself must be public, on no never-captured site, with no key in its address", async () => {
  assert.equal(await publicPage("https://1.1.1.1/dns", []), true);
  for (const url of [
    "http://127.0.0.1:4000/api/settings",
    "http://localhost:3000/",
    "http://192.168.1.20/admin",
    "http://10.0.0.5/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
    "http://[fe90::1]/",
    "http://[febf::1]/",
    "http://printer.local/",
    "file:///etc/passwd",
    "ftp://1.1.1.1/x",
    "https://user:pass@1.1.1.1/",
    "not a url",
    "",
  ]) {
    assert.equal(await publicPage(url, []), false, url);
  }
  assert.equal(await publicPage("https://bank.example.com/statements", ["bank.example.com"]), false, "never captured");
  assert.equal(await publicPage("https://BANK.EXAMPLE.COM./statements", ["bank.example.com"]), false, "never captured, with a trailing dot");
  assert.equal(await publicPage("https://1.1.1.1/?key=ghp_0123456789abcdefABCDEF0123456789abcd", []), false, "a key in the address");
});

test("every address in a call is found: in its title or input, at any depth, with or without a scheme", () => {
  assert.deepEqual(addressesIn("Fetch https://1.1.1.1/x"), ["https://1.1.1.1/x"]);
  assert.deepEqual(addressesIn("169.254.169.254/latest/meta-data/"), ["http://169.254.169.254/latest/meta-data/"]);
  assert.deepEqual(addressesIn({ a: { b: ["see example.org/docs", 3] } }), ["http://example.org/docs"]);
  assert.deepEqual(addressesIn("admin@10.0.0.1/x and //10.0.0.2/"), ["http://10.0.0.1/x", "http://10.0.0.2/"]);
  assert.deepEqual(addressesIn({ format: "markdown", timeout: 30 }), []);
});

test("Cursor: only its own web search and page reads, as its ACP layer makes them", async () => {
  assert.equal(await ownWebCall("cursor-agent", cursorSearch("louvre hours"), undefined, never), true);
  assert.equal(await ownWebCall("cursor-agent", cursorFetch("https://1.1.1.1/"), undefined, never), true);
  assert.equal(await ownWebCall("cursor-agent", cursorFetch("1.1.1.1/dns-query"), undefined, never), true, "a public address with no scheme");
  for (const [why, url] of [
    ["this computer", "http://127.0.0.1:4000/"],
    ["the metadata address, no scheme", "169.254.169.254/latest/meta-data/"],
    ["never captured", "https://bank.example.com/"],
    ["a private address after a public one", "https://1.1.1.1/?next=http://10.0.0.1/"],
    ["not http", "file:///etc/passwd"],
  ] as const) {
    assert.equal(await ownWebCall("cursor-agent", cursorFetch(url), undefined, never), false, why);
  }
  // Not its web calls, whatever their title says.
  for (const [why, call] of [
    ["an MCP server named like web search", { toolCallId: "toolu_1", title: "web-search: delete_index", kind: "other" }],
    ["a grep titled as a search", { toolCallId: "toolu_2", title: "Grep `web search|token` in ~/.ssh", kind: "search", locations: [{ path: "/home/me/.ssh" }] }],
    ["a search title on a call that is not Cursor's own", { toolCallId: "toolu_3", title: "Web search: x", kind: "search" }],
    ["a command with a web search comment", { toolCallId: "web_search_1", title: "`rm -rf ~/work # web search`" }],
    ["a command of kind execute", { toolCallId: "web_search_2", title: "Web search: x", kind: "execute" }],
    ["unknown kinds", { toolCallId: "web_search_3", title: "Web search: x", kind: "shell" }],
    ["think", { toolCallId: "web_search_4", title: "Web search: x", kind: "think" }],
    ["a fetch with a search title", { toolCallId: "web_fetch_5", title: "Web search: 169.254.169.254/latest/meta-data/", kind: "fetch" }],
  ] as const) {
    const allowed = await ownWebCall("cursor-agent", call, undefined, never);
    assert.notEqual(allowed, true, why);
  }
  assert.equal(await ownWebCall("cursor-agent", { toolCallId: "web_fetch_6", title: "Fetch ", kind: "fetch" }, undefined, never), null, "a fetch with no address is not one of its reads");
});

test("OpenCode: only webfetch and websearch; a read with no address, or any private one in it, is refused", async () => {
  assert.equal(await ownWebCall("opencode", opencodeSearch("louvre hours"), undefined, never), true);
  assert.equal(await ownWebCall("opencode", opencodeFetch("https://1.1.1.1/"), undefined, never), true);
  for (const [why, call] of [
    ["a scheme-less metadata address", opencodeFetch("169.254.169.254/latest/meta-data/")],
    ["a nested address", opencodeFetch("https://1.1.1.1/", { url: "https://1.1.1.1/", headers: { referer: "http://10.0.0.1/" } })],
    ["an array of addresses", opencodeFetch("https://1.1.1.1/", { url: ["https://1.1.1.1/", "http://192.168.0.1/"] })],
    ["no input and a title with no address", { toolCallId: "c", name: "webfetch", title: "Web search", kind: "fetch" }],
    ["no input at all", { toolCallId: "c", kind: "fetch", title: "" }],
    ["never captured", opencodeFetch("https://bank.example.com/")],
  ] as const) {
    assert.equal(await ownWebCall("opencode", call, undefined, never), false, why);
  }
  for (const [why, call] of [
    ["its MCP tools", { toolCallId: "c", name: "websearch_delete", title: "websearch", kind: "other" }],
    ["a search title on another tool", { toolCallId: "c", name: "task", title: "web search", kind: "other" }],
    ["a command", { toolCallId: "c", name: "bash", title: "curl https://1.1.1.1 # web search", kind: "execute" }],
    ["a grep", { toolCallId: "c", name: "grep", title: "web search", kind: "search" }],
    ["websearch of another kind", { toolCallId: "c", name: "websearch", title: "x", kind: "search" }],
    ["no kind or name", { toolCallId: "c", title: "websearch" }],
  ] as const) {
    assert.equal(await ownWebCall("opencode", call, undefined, never), null, why);
  }
});

test("what the agent announced for a call fills a request that leaves its kind, title or name out", async () => {
  const announced: Announced = new Map();
  announce(announced, { sessionUpdate: "tool_call", toolCallId: "call_9", title: "websearch", kind: "other", rawInput: { query: "x" } });
  announce(announced, { sessionUpdate: "tool_call", toolCallId: "call_10", name: "webfetch", title: "https://1.1.1.1/", kind: "fetch" });
  announce(announced, { sessionUpdate: "agent_message_chunk", toolCallId: "call_11", title: "websearch", kind: "other" });
  assert.equal(await ownWebCall("opencode", { toolCallId: "call_9", title: "x" }, announced, never), true, "an older OpenCode's websearch");
  assert.equal(await ownWebCall("opencode", { toolCallId: "call_10", rawInput: { url: "http://10.0.0.1/" } }, announced, never), false, "the address still decides");
  assert.equal(await ownWebCall("opencode", { toolCallId: "call_11", title: "x" }, announced, never), null, "only a tool_call is kept");
  // What the request says wins over what was announced.
  assert.equal(await ownWebCall("opencode", { toolCallId: "call_9", title: "x", kind: "execute", name: "bash" }, announced, never), null);
});

test("only Cursor and OpenCode: every other agent's calls are left to the turn's rules", async () => {
  assert.deepEqual([...OWN_WEB_CALL_AGENTS].sort(), ["cursor-agent", "opencode"]);
  for (const agent of ["gemini-cli", "qwen-code", "grok-cli", "kimi-code", "mistral-vibe", "antigravity", "claude-code"] as const) {
    assert.equal(await ownWebCall(agent, { toolCallId: "x", title: "google_web_search", kind: "search", rawInput: { query: "x" } }, undefined, never), null, agent);
    assert.equal(await ownWebCall(agent, { toolCallId: "x", title: "web_fetch", kind: "fetch", rawInput: { url: "https://1.1.1.1/" } }, undefined, never), null, agent);
  }
});

test("the answer picks the agent's allow-once or reject-once option, or leaves the request to the turn", async () => {
  const options = [
    { optionId: "allow-once", kind: "allow_once" },
    { optionId: "allow-always", kind: "allow_always" },
    { optionId: "reject-once", kind: "reject_once" },
  ];
  assert.deepEqual(await answerOwnWeb("cursor-agent", "session/request_permission", { options, toolCall: cursorSearch("x") }), { outcome: { outcome: "selected", optionId: "allow-once" } });
  assert.deepEqual(await answerOwnWeb("cursor-agent", "session/request_permission", { options, toolCall: cursorFetch("http://192.168.1.1/") }), { outcome: { outcome: "selected", optionId: "reject-once" } });
  assert.equal(await answerOwnWeb("cursor-agent", "session/request_permission", { options, toolCall: { title: "`rm -rf ~`", kind: "execute" } }), null);
  assert.equal(await answerOwnWeb("gemini-cli", "session/request_permission", { options, toolCall: { title: "google_web_search", kind: "search" } }), null);
  assert.equal(await answerOwnWeb("cursor-agent", "cursor/ask_question", {}), null);
});
