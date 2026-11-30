/**
 * Cursor's agent's and the ACP agents' own web calls in a node's turn while Ensemble's web beta is off (own-web.ts):
 * a web search and a public page are allowed; this computer, its network, a site the owner never wants captured, a
 * key in the address and anything that is not a web call are not.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { answerOwnWeb, ownWebCall, publicPage } from "./own-web.js";

// This computer's settings (the never-captured sites) from a folder of the test's own.
process.env.ENSEMBLE_REMOTE_STATE_DIR = mkdtempSync(join(tmpdir(), "ensemble-own-web-"));

const never = () => ["bank.example.com"];

test("a page the agent reads itself must be public, on no never-captured site, with no key in its address", async () => {
  assert.equal(await publicPage("https://1.1.1.1/dns", []), true);
  for (const url of [
    "http://127.0.0.1:4000/api/settings",
    "http://localhost:3000/",
    "http://192.168.1.20/admin",
    "http://10.0.0.5/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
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
  assert.equal(await publicPage("https://1.1.1.1/?key=ghp_0123456789abcdefABCDEF0123456789abcd", []), false, "a key in the address");
});

test("only a web search or a checked page read is answered; everything else goes to the turn's own rules", async () => {
  // OpenCode's websearch, Gemini's google_web_search, Kimi's SearchWeb, Cursor's web search.
  for (const title of ["websearch", "google_web_search", "SearchWeb", "Web search: louvre hours", "Searching the web for: louvre"]) {
    assert.equal(await ownWebCall({ title, kind: "other", rawInput: { query: "louvre hours" } }, never), true, title);
  }
  assert.equal(await ownWebCall({ title: "websearch", kind: "search", rawInput: { query: "louvre hours" } }, never), true);
  assert.equal(await ownWebCall({ title: "Web search", kind: "fetch", rawInput: { searchTerm: "louvre hours" } }, never), true, "a search sent as a fetch");
  assert.equal(await ownWebCall({ title: "Web search", kind: "fetch", rawInput: { url: "http://10.0.0.1/" } }, never), false, "a search title does not cover an address");
  assert.equal(await ownWebCall({ title: "Web search", kind: "fetch", rawInput: { link: "http://10.0.0.1/" } }, never), false, "under any name");
  assert.equal(await ownWebCall({ title: "webfetch", kind: "fetch", rawInput: { url: "https://1.1.1.1/" } }, never), true);
  assert.equal(await ownWebCall({ title: "FetchURL", kind: "other", rawInput: { url: "https://1.1.1.1/" } }, never), true);
  assert.equal(await ownWebCall({ title: "webfetch", kind: "fetch", rawInput: { url: "http://127.0.0.1:4000/" } }, never), false);
  assert.equal(await ownWebCall({ title: "webfetch", kind: "fetch", rawInput: { url: "https://bank.example.com/" } }, never), false);
  assert.equal(await ownWebCall({ title: "webfetch", kind: "fetch", rawInput: {} }, never), false, "a read with no address");
  // A command, a change or a file read is never a web call, whatever its title says.
  assert.equal(await ownWebCall({ title: "web search: `curl http://1.1.1.1`", kind: "execute", rawInput: { command: "curl http://1.1.1.1" } }, never), null);
  assert.equal(await ownWebCall({ title: "websearch", kind: "edit", rawInput: { path: "/tmp/x" } }, never), null);
  assert.equal(await ownWebCall({ title: "web_search notes", kind: "read", rawInput: { path: "~/.ssh/id_rsa" } }, never), null);
  assert.equal(await ownWebCall({ title: "grep TODO", kind: "search", rawInput: { pattern: "TODO" } }, never), null);
  assert.equal(await ownWebCall({ title: "ensemble: hub_list_tasks", rawInput: {} }, never), null);
});

test("the answer picks the agent's allow-once or reject-once option, or leaves the request to the turn", async () => {
  const options = [
    { optionId: "a", kind: "allow_once" },
    { optionId: "r", kind: "reject_once" },
  ];
  assert.deepEqual(await answerOwnWeb("session/request_permission", { options, toolCall: { title: "websearch", kind: "other" } }), { outcome: { outcome: "selected", optionId: "a" } });
  assert.deepEqual(await answerOwnWeb("session/request_permission", { options, toolCall: { title: "webfetch", kind: "fetch", rawInput: { url: "http://192.168.1.1/" } } }), { outcome: { outcome: "selected", optionId: "r" } });
  assert.equal(await answerOwnWeb("session/request_permission", { options, toolCall: { title: "`rm -rf ~`", kind: "execute" } }), null);
  assert.equal(await answerOwnWeb("cursor/ask_question", {}), null);
});
