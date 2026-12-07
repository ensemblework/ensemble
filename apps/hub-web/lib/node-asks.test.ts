import test from "node:test";
import assert from "node:assert/strict";
import type { AgentDecisionRecord, NodeApprovalCard } from "./api";
import { answeredInPlace, cardIdOf, cardUrl, choiceHint, computerAnswer, computerAskData, computerAskInfo, computerAskView, computerChoices, computerPlace, isComputerAsk, loginCommand, loginProvider, nodeCardWords, sessionCard } from "./node-asks";

const ask = (detail: AgentDecisionRecord["detail"], origin: AgentDecisionRecord["origin"] = null): Pick<AgentDecisionRecord, "detail" | "origin"> => ({ detail, origin });

test("a node's question about the computer is told apart from every other request", () => {
  assert.equal(isComputerAsk({ source: "ensemble", toolName: "Computer tools" }), true);
  assert.equal(isComputerAsk({ source: "ensemble", toolName: "Bash" }), false, "a run's own permission");
  assert.equal(isComputerAsk({ source: "claude", toolName: "Computer tools" }), false, "an editor's tool of that name");
});

test("a computer question offers the chat card's answers, the lasting one first, each sending Ensemble's own words", () => {
  const folder = computerAskData(ask({ options: ["Once", "This mission", "Always for this folder"], command: "Run: npm test", nodeTool: { nodeSlug: "web", capability: "run", scope: "folder", label: "live-test", deviceName: "Studio" } }));
  assert.deepEqual(computerChoices(folder), [
    { option: "Always for this folder", label: "Allow in this folder from now on" },
    { option: "This mission", label: "Only this mission" },
    { option: "Once", label: "Just once" },
  ]);
  assert.equal(folder.call, "Run: npm test", "what it tried");
  assert.equal(computerPlace(folder), "folder");
  assert.equal(computerAskInfo(folder), null, "the node's own computer tools: no ⓘ");
  assert.equal(choiceHint("Always for this folder", folder), "From now on, for this node in live-test on Studio");
  assert.deepEqual(computerAnswer("Always for this folder"), { decision: "allow", scope: "once", reason: "Always for this folder" });
  assert.deepEqual(computerAnswer(null), { decision: "deny", scope: "once" });

  const site = computerAskData(ask({ options: ["Once", "This mission", "Always for this address"], nodeTool: { capability: "browse", scope: "origin", label: "walmart.com" } }, { agent: null, folder: null, computer: "Studio", task: null, node: null }));
  assert.deepEqual(computerChoices(site).map((row) => row.label), ["Allow this address from now on", "Only this mission", "Just once"]);
  assert.equal(site.deviceName, "Studio", "the computer from the request's origin when the tool does not name it");
  assert.equal(computerPlace(site), "website");
});

test("the agent's own calls and an app on a screen keep Ensemble's answers in its order", () => {
  const write = computerAskData(ask({ options: ["Allow changes and commands", "Allow changes and commands for this run"], nodeTool: { scope: "folder", label: "~/site", own: { what: "edit files", kind: "write" } } }));
  assert.deepEqual(computerChoices(write), [
    { option: "Allow changes and commands", label: "Allow" },
    { option: "Allow changes and commands for this run", label: "Allow for this run" },
  ]);
  assert.equal(choiceHint("Allow changes and commands for this run", write), "Changes and commands in ~/site, in its chat for up to 30 days");
  assert.match(computerAskInfo(write) ?? "", /Allow covers them in this folder from now on\. Allow for this run covers its chat, for up to 30 days\.$/);
  const planned = computerAskData(ask({ options: ["Allow once", "Allow for this run"], nodeTool: { scope: "folder", label: "crontab", planId: "plan-1", own: { kind: "program" } } }));
  assert.equal(choiceHint("Allow for this run", planned), "Covers this plan's work");
  assert.equal(computerPlace(planned), "program");
  const app = computerAskData(ask({ options: ["This mission"], nodeTool: { scope: "app", label: "Bitwarden" } }));
  assert.deepEqual(computerChoices(app), [{ option: "This mission", label: "This mission" }]);
  assert.deepEqual(computerChoices(computerAskData(ask({}))), [{ option: "Once", label: "Just once" }], "a question without options still allows once");
  for (const data of [write, planned, app]) assert.doesNotMatch(computerAskInfo(data) ?? "", /—|--/);
});

const card = (data: NodeApprovalCard["data"], over: Partial<NodeApprovalCard> = {}): NodeApprovalCard => ({ id: "m1", roomId: "r1", body: "", createdAt: "2026-12-07T10:00:00Z", data, node: null, room: null, ...over });

test("two-answer cards are answered here in Ensemble Node's words; the rest open their chat", () => {
  const words = (data: NodeApprovalCard["data"]) => nodeCardWords(data, "lead", "Launch");
  const inPlace: Array<[NodeApprovalCard["data"], string, string, string]> = [
    [{ type: "tools" }, "@lead wants to do this for you", "Approve", "Discard"],
    [{ type: "post" }, "Post this in “Launch” for you?", "Post", "Discard"],
    [{ type: "post", result: { outcome: "succeeded" } }, "Post this result in “Launch” for you?", "Post", "Discard"],
    [{ type: "post", disclosure: "card-1" }, "Post this answer in “Launch” for you?", "Post", "Discard"],
    [{ type: "session" }, "@lead wants to start work on your computer", "Start it", "Discard"],
    [{ type: "session", action: "hand_over", input: { to: "ops" } }, "@lead wants to hand a session to @ops", "Hand it over", "Discard"],
    [{ type: "session", action: "delete" }, "@lead wants to delete an agent session", "Delete session", "Keep session"],
    [{ type: "node_proposal" }, "@lead proposes a new node", "Make it", "Discard"],
    [{ type: "node_proposal", action: "crew" }, "@lead proposes a crew", "Make it", "Discard"],
    [{ type: "crew_add", nodeSlug: "qa" }, "@lead wants to add @qa to this crew", "Approve", "Not now"],
    [{ type: "plan_decision", approveLabel: "Redo with the new version", discardLabel: "Keep the result" }, "@lead's plan needs your decision", "Redo with the new version", "Keep the result"],
    [{ type: "plan_decision" }, "@lead's plan needs your decision", "Try again", "Finish without it"],
    [{ type: "disclosure", asker: { name: "Ben" } }, "May @lead share this with the room?", "Allow", "Don't share"],
    [{ type: "disclosure", mode: "answer", asker: { name: "Ben" } }, "Ben asked @lead something", "Answer", "Don't answer"],
  ];
  for (const [data, title, approve, discard] of inPlace) {
    assert.equal(answeredInPlace(data), true, String(data.type));
    assert.deepEqual(words(data), { title, approve, discard }, `${data.type} ${data.action ?? ""}`);
  }
  const inChat: Array<[NodeApprovalCard["data"], string]> = [
    [{ type: "post", request: { kind: "work", to: { accountId: "ben", name: "Ben", handle: "ben" } } }, "Send this request to @ben?"],
    [{ type: "secret", name: "OPENAI_API_KEY" }, "@lead needs a secret: OPENAI_API_KEY"],
    [{ type: "login", origin: "https://github.com/login" }, "@lead needs you to sign in to github.com"],
    [{ type: "login", origin: "https://shop.example.com", purpose: "human_check" }, "@lead needs you to pass a human check on shop.example.com"],
    [{ type: "sudo", deviceName: "Studio" }, "@lead wants to run a command as administrator on Studio"],
    [{ type: "media_preview", evidence: [{ id: "a", name: "a.png" }, { id: "b", name: "b.png" }] }, "@lead has 2 captures for you to check first"],
    [{ type: "peer_request", from: { name: "Ben" }, kind: "review" }, "Ben asks you for a review"],
    [{ type: "live" }, "@lead wants to do this for you"], // a card this page does not know

  ];
  for (const [data, title] of inChat) {
    assert.equal(answeredInPlace(data), false, `${data.type} opens its chat`);
    assert.equal(words(data).title, title);
  }
});

test("a run's sign-in or captures keep their own card; the server's link opens a card in its chat", () => {
  assert.equal(sessionCard(card({ type: "login", jobId: "j1" })), true);
  assert.equal(sessionCard(card({ type: "media_preview", jobId: "j1" })), true);
  assert.equal(sessionCard(card({ type: "login" })), false, "the node's own sign-in");
  assert.equal(sessionCard(card({ type: "tools", jobId: "j1" })), false);
  assert.equal(cardUrl(card({ type: "tools" }, { url: "https://node.example.com/r/r1#m-m1" }), null), "https://node.example.com/r/r1#m-m1");
  assert.equal(cardUrl(card({ type: "tools" }), "https://node.example.com"), "https://node.example.com/r/r1#m-m1", "an older API: built from Node's address");
  assert.equal(cardUrl(card({ type: "tools" }), null), null);
});

test("a once-only question about the agent's own folder or address never reads as a lasting grant", () => {
  const push = computerAskData(ask({ options: ["Allow once"], onceOnly: true, command: "Run: git push", nodeTool: { scope: "folder", label: "~/site", own: { kind: "write" } } } as AgentDecisionRecord["detail"]));
  assert.deepEqual(computerChoices(push), [{ option: "Allow once", label: "Allow once" }]);
  assert.equal(choiceHint("Allow once", push), "Only this call");
  assert.equal(computerAskInfo(push), "This call sends something out of your computer, so it is allowed once at a time: Allow once covers just this call.");
  const publish = computerAskData(ask({ options: ["Allow once"], nodeTool: { scope: "origin", label: "registry.npmjs.org", own: { kind: "origin" } } }));
  assert.equal(choiceHint("Allow once", publish), "Only this call");
  assert.doesNotMatch(computerAskInfo(publish) ?? "", /from now on/);
  const task = computerAskData(ask({ options: ["Allow changes and commands", "Allow changes and commands for this task"], nodeTool: { scope: "folder", label: "~/site", planId: "plan-1", own: { kind: "write" } } }));
  assert.equal(computerAskInfo(task), "Your agent's own tools, on your AI plan, want to change files or run commands here. Allow covers them in this folder from now on. Allow for this run covers this plan's work.");
});

test("a command's sign-in is titled in Node's words: the provider, and the command cut at 80 characters", () => {
  const long = `az login --tenant ${"x".repeat(100)}`;
  assert.equal(nodeCardWords({ type: "login", source: "cli", command: "az login\n--use-device-code", origin: "https://login.microsoftonline.com/common", computer: "Studio" }, "lead", "Launch").title, "az login on Studio needs you to sign in to Microsoft");
  assert.equal(loginCommand({ source: "cli", command: long })!.length, 80);
  assert.match(loginCommand({ source: "cli", command: long })!, /…$/);
  assert.equal(loginCommand({ source: "cli", command: "" }), "a command");
  assert.equal(loginCommand({ command: "az login" }), null, "a node's own browser sign-in");
  assert.equal(loginProvider("https://github.com/login/device"), "GitHub");
  assert.equal(loginProvider("https://sso.example.com"), "sso.example.com");
});

test("a computer question shows its chat card's latest command and every node that asked", () => {
  const decision = { title: "@web wants to change files in app on Studio", detail: { command: "Run: npm install", nodeTool: { nodeSlug: "web" } }, origin: null } as Pick<AgentDecisionRecord, "title" | "detail" | "origin">;
  assert.deepEqual(computerAskView(decision, null), { title: "@web wants to change files in app on Studio", call: "Run: npm install", handles: ["web"] }, "no card: the decision's own");
  const card = { body: "@web and @qa want to change files in app on Studio", data: { call: "Run: npm test", askers: [{ nodeId: "n1", handle: "web", call: "Run: npm install" }, { nodeId: "n2", handle: "qa", call: "Run: npm test" }] } };
  assert.deepEqual(computerAskView(decision, card), { title: "@web and @qa want to change files in app on Studio", call: "Run: npm test", handles: ["web", "qa"] });
  assert.equal(cardIdOf("https://node.example.com/r/room-1#m-card_1"), "card_1");
  assert.equal(cardIdOf("https://node.example.com/r/room-1"), null, "a run's card link names no card");
  assert.equal(cardIdOf(null), null);
});
