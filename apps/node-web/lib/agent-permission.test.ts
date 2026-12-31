import assert from "node:assert/strict";
import test from "node:test";
import { conversationInView, WATCH_EVERY_MS, WATCH_SETTLE_MS, watchBody, watchPath } from "./room-presence";
import {
  agentPrompt,
  askOfCard,
  commandGate,
  narrowAllow,
  nodePermissionMode,
  permissionModePatch,
  quietAnswer,
  runModeOf,
  storedMode,
  type ModeMemory,
  type PermissionMode,
} from "./agent-permission";

/** A memory the tests own, so nothing touches the browser. */
function memory(): ModeMemory & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return { values, get: (id) => values.get(id) ?? null, set: (id, mode) => void values.set(id, mode) };
}

const shell = { type: "run_decision", event: "permission", title: "Run python3 search.py?", command: "python3 search.py" };
const tool = { type: "computer", call: "npm test", label: "fieldnote", options: ["Allow in this folder from now on", "Only this mission", "Just once"] };
const question = { type: "run_decision", event: "question", title: "Which branch?", options: ["main", "dev"], recommended: "main" };

test("Review only allows a shell, a tool call and running code, and still asks a decision", () => {
  for (const card of [shell, tool, { type: "run_decision", event: "permission", command: "node build.js" }]) {
    const ask = askOfCard(card);
    assert.ok(ask);
    const gate = agentPrompt("review", ask);
    assert.equal(gate.prompt, false, JSON.stringify(card));
    assert.equal(quietAnswer("review", card)?.body.decision, "allow");
  }
  const decision = askOfCard(question);
  assert.ok(decision);
  assert.equal(agentPrompt("review", decision).prompt, true);
  assert.equal(quietAnswer("review", question), null);
});

test("Ask permissions prompts for the same shell and tool call", () => {
  for (const card of [shell, tool]) {
    const ask = askOfCard(card);
    assert.ok(ask);
    assert.equal(agentPrompt("ask", ask).prompt, true);
    assert.equal(quietAnswer("ask", card), null);
  }
  assert.equal(agentPrompt("ask", askOfCard(question)!).prompt, true);
});

test("Run unattended asks for neither a tool call nor a decision, and still asks when blocked", () => {
  assert.equal(agentPrompt("unattended", askOfCard(shell)!).prompt, false);
  assert.equal(quietAnswer("unattended", tool)?.body.decision, "allow");
  const chosen = agentPrompt("unattended", askOfCard(question)!);
  assert.deepEqual(chosen, { prompt: false, resolution: "choose", choice: "main" });
  assert.equal(quietAnswer("unattended", question)?.body.reason, "main");

  const sudo = { type: "sudo", title: "Run sudo apt update?" };
  assert.equal(agentPrompt("unattended", askOfCard(sudo)!).prompt, true);
  assert.equal(quietAnswer("unattended", sudo), null);
  assert.equal(agentPrompt("review", askOfCard(sudo)!).prompt, true);

  const consent = { type: "run_decision", event: "question", title: "Save this password?", options: ["Yes", "No"], recommended: "Yes" };
  assert.equal(agentPrompt("unattended", askOfCard(consent)!).prompt, true);
  assert.equal(quietAnswer("unattended", consent), null);

  const stuck = { type: "run_decision", event: "question", title: "Which path?", options: [] };
  assert.equal(agentPrompt("unattended", askOfCard(stuck)!).prompt, true);
});

test("a quiet computer allow is the once option, not the lasting one", () => {
  assert.equal(narrowAllow(["Allow in this folder from now on", "Only this mission", "Just once"]), "Just once");
  assert.equal(quietAnswer("review", tool)?.option, "Just once");
  assert.equal(quietAnswer("review", tool)?.body.reason, "Just once");
  assert.equal(quietAnswer("review", shell)?.body.scope, "once");
});

test("posts, crew adds and logins stay on their own cards", () => {
  for (const type of ["post", "crew_add", "disclosure", "login", "node_proposal"]) {
    assert.equal(askOfCard({ type, title: "Please approve" }), null);
    assert.equal(quietAnswer("unattended", { type }), null);
  }
});

test("Review only still asks before a remote command or a new folder, matching Ensemble's gate", () => {
  const remote = askOfCard({ type: "run_decision", event: "permission", command: "ssh host" });
  assert.equal(agentPrompt("review", remote!).prompt, true);
  assert.equal(agentPrompt("unattended", remote!).prompt, false);
  const folder = askOfCard({ type: "computer", scope: "folder", label: "/Users/person/src/other" });
  assert.equal(agentPrompt("review", folder!).prompt, true);
  assert.equal(agentPrompt("unattended", folder!).prompt, false);
});

test("a new node and a node with no stored mode are Review only, and the choice is per node", () => {
  const blank = memory();
  assert.equal(nodePermissionMode(null, blank), "review");
  assert.equal(nodePermissionMode({ id: "new" }, blank), "review");
  const untouched: { permissionMode?: unknown } = {};
  assert.equal(nodePermissionMode({ id: "old", autonomy: untouched }, blank), "review");

  const patch = permissionModePatch("alpha", "ask", blank);
  assert.deepEqual(patch, { autonomy: { permissionMode: "ask" } });
  assert.equal(nodePermissionMode({ id: "alpha" }, blank), "ask");
  assert.equal(nodePermissionMode({ id: "beta" }, blank), "review");

  assert.equal(nodePermissionMode({ id: "alpha", autonomy: { permissionMode: "unattended" } }, blank), "unattended");
  assert.equal(nodePermissionMode({ id: "alpha", permissionMode: "review", autonomy: { permissionMode: "ask" } }, blank), "review");
});

test("run modes map to Ensemble's stored pair and back", () => {
  for (const mode of ["ask", "review", "unattended"] as const satisfies readonly PermissionMode[]) {
    assert.equal(runModeOf(storedMode(mode)), mode);
  }
  assert.equal(runModeOf({ accessMode: "review", unattended: false }), "ask");
});

test("Ask prompts unless the folder is trusted; Review only allows the folder; unattended never prompts", () => {
  const ask = { trusted: false, silentWorkspace: false, explicitTrust: false, unattended: false, accessMode: "read-write" as const, inside: true };
  assert.equal(commandGate({ ...ask, action: "command" }), "prompt");
  assert.equal(commandGate({ ...ask, trusted: true, silentWorkspace: true, action: "command" }), "allow");

  const review = { trusted: false, silentWorkspace: false, explicitTrust: false, unattended: false, accessMode: "auto" as const, inside: true };
  for (const action of ["command", "write", "network", "credential", "push"] as const) {
    assert.equal(commandGate({ ...review, action }), "allow", action);
  }
  assert.equal(commandGate({ ...review, action: "remote" }), "prompt");
  assert.equal(commandGate({ ...review, action: "escape" }), "prompt");
  assert.equal(commandGate({ ...review, inside: false, action: "outside", zone: "workspace", outsideWrite: true }), "prompt");
  assert.equal(commandGate({ ...review, inside: false, action: "outside", zone: "temp", outsideWrite: true }), "allow");

  const unattended = { trusted: false, silentWorkspace: false, explicitTrust: false, unattended: true, accessMode: "read-write" as const, inside: true };
  for (const action of ["command", "write", "network", "credential", "push", "remote", "escape"] as const) {
    assert.equal(commandGate({ ...unattended, action }), "allow", action);
  }
  assert.equal(commandGate({ ...unattended, inside: false, action: "outside", outsideAccess: "none", outsideWrite: true, sandboxed: true }), "block");
});

test("needs-me routing is unchanged: a chat still watches every 15s and only while the conversation is in view", () => {
  assert.equal(WATCH_EVERY_MS, 15_000);
  assert.equal(WATCH_SETTLE_MS, 10_000);
  assert.equal(watchPath("room-1"), "/api/node/rooms/room-1/watch");
  assert.deepEqual(watchBody(true, "window-1"), { open: true, client: "window-1" });
  assert.deepEqual(watchBody(false, "window-1"), { open: false, client: "window-1" });
  assert.equal(conversationInView({ board: false, editorHidesChat: false }), true);
  assert.equal(conversationInView({ board: true, editorHidesChat: false }), false);
  assert.equal(conversationInView({ board: false, editorHidesChat: true }), false);
});
