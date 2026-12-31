import assert from "node:assert/strict";
import test from "node:test";
import { canDelete, canPin, dayLabel, firstUnread, highlightParts, inTimeline, keepOlder, planHolders, matchesAuthor, mentionsMe, messagePreview, optimisticMessage, plainPreview, reactionRows, replyExpectedFrom, resendInput, retryAfterFailure, sendBody, wideReply, snippet, takeEmails, toggleReaction, previewIsFiles } from "./chat";

test("view filters match what the server sends for people and nodes", () => {
  assert.equal(matchesAuthor({ authorKind: "system" }, "people"), true);
  assert.equal(matchesAuthor({ authorKind: "node" }, "people"), false);
  assert.equal(matchesAuthor({ authorKind: "node" }, "nodes"), true);
  assert.equal(matchesAuthor({ authorKind: "human" }, "nodes"), false);
  assert.equal(mentionsMe({ mentions: [{ kind: "node", id: "me" }, { kind: "human", id: "me" }] }, "me"), true);
  assert.equal(mentionsMe({ mentions: [{ kind: "node", id: "me" }] }, "me"), false);
});

test("reactions toggle mine and list who reacted in the room's order", () => {
  const once = toggleReaction({ "👍": ["ben"] }, "👍", "me");
  assert.deepEqual(once, { "👍": ["ben", "me"] });
  assert.deepEqual(toggleReaction(toggleReaction({}, "🔥", "me"), "🔥", "me"), {});
  const rows = reactionRows({ "🔥": ["ben"], "👍": ["ben", "me"] }, ["👍", "❤️", "🔥"], "me", (id) => (id === "ben" ? "Ben" : "?"));
  assert.deepEqual(rows, [
    { emoji: "👍", count: 2, mine: true, names: "You, Ben" },
    { emoji: "🔥", count: 1, mine: false, names: "Ben" },
  ]);
});

test("days read as Today, Yesterday or a date", () => {
  const now = Date.parse("2026-10-23T12:00:00");
  assert.equal(dayLabel("2026-10-23T08:00:00", now), "Today");
  assert.equal(dayLabel("2026-10-22T23:00:00", now), "Yesterday");
  assert.match(dayLabel("2026-10-19T10:00:00", now), /19 October/);
  assert.match(dayLabel("2025-12-01T10:00:00", now), /2025/);
});

test("the New divider starts at the first unread message someone else wrote", () => {
  const list = [
    { id: "a", seq: 4, authorKind: "human" as const, authorAccountId: "me", kind: "text" as const },
    { id: "b", seq: 5, authorKind: "human" as const, authorAccountId: "me", kind: "text" as const },
    { id: "c", seq: 6, authorKind: "system" as const, authorAccountId: "me", kind: "status" as const },
    { id: "d", seq: 7, authorKind: "node" as const, authorAccountId: "me", kind: "text" as const },
  ];
  assert.equal(firstUnread(list, 4, "me"), "d");
  assert.equal(firstUnread(list, 7, "me"), null);
});

test("only public text and run cards pin; only my own text deletes", () => {
  const base = { id: "m1", kind: "text" as const, private: false, data: {}, authorKind: "human" as const, authorAccountId: "me" };
  assert.equal(canPin(base), true);
  assert.equal(canPin({ ...base, private: true }), false);
  assert.equal(canPin({ ...base, data: { deleted: true } }), false);
  assert.equal(canPin({ ...base, kind: "approval" }), false);
  assert.equal(canPin({ ...base, id: "local-1" }), false);
  assert.equal(canDelete(base, "me"), true);
  assert.equal(canDelete(base, "ben"), false);
  assert.equal(canDelete({ ...base, authorKind: "node" }, "me"), false);
});

test("search results highlight every word and cut around the first hit", () => {
  assert.deepEqual(highlightParts("Ship the login page", "login ship"), [
    { text: "Ship", hit: true },
    { text: " the ", hit: false },
    { text: "login", hit: true },
    { text: " page", hit: false },
  ]);
  assert.deepEqual(highlightParts("a+b", "a+"), [{ text: "a+", hit: true }, { text: "b", hit: false }]);
  const long = `${"x ".repeat(100)}needle ${"y ".repeat(100)}`;
  const cut = snippet(long, "needle", 10);
  assert.ok(cut.startsWith("…") && cut.endsWith("…") && cut.includes("needle"));
});

test("emails come out of what was typed or pasted", () => {
  assert.deepEqual(takeEmails("Ben@x.dev, asha@y.dev; kofi"), { emails: ["ben@x.dev", "asha@y.dev"], rest: "kofi" });
  assert.deepEqual(takeEmails("ben@x.dev ben@x.dev", true), { emails: ["ben@x.dev"], rest: "" });
  assert.deepEqual(takeEmails("ben@x.dev"), { emails: [], rest: "ben@x.dev" });
});

test("a refetch keeps earlier pages and messages still on their way", () => {
  type Row = { id: string; seq: number; clientId: string | null; sending?: boolean };
  const current: Row[] = [
    { id: "old", seq: 1, clientId: null },
    { id: "mid", seq: 3, clientId: null },
    { id: "local-c9", seq: Number.MAX_SAFE_INTEGER, clientId: "c9", sending: true },
  ];
  const fresh: Row[] = [{ id: "mid", seq: 3, clientId: null }, { id: "new", seq: 4, clientId: null }];
  assert.deepEqual(keepOlder(current, fresh, 2).map((row) => row.id), ["old", "mid", "new", "local-c9"]);
  // A short page is the whole room: nothing older to keep.
  assert.deepEqual(keepOlder(current, fresh, 50).map((row) => row.id), ["mid", "new", "local-c9"]);
  // The sent message arrived: its local copy goes.
  assert.deepEqual(keepOlder(current, [...fresh, { id: "sent", seq: 5, clientId: "c9" }], 50).map((row) => row.id), ["mid", "new", "sent"]);
});

test("previews drop Markdown marks and line breaks", () => {
  assert.equal(plainPreview("You have **3 tasks**:\n1. Review `api.ts`\n- ship\n```\npnpm test\n```\n> done"), "You have 3 tasks: Review api.ts ship done");
});

test("a message sends its files by id, and shows them while it is on its way", () => {
  const files = [{ id: "f1", name: "plan.pdf", kind: "pdf", size: 2048 }, { id: "f2", name: "shot.png", kind: "image", size: 900 }];
  const replyTo = { id: "m0", seq: 3, authorKind: "node" as const, handle: "manager", excerpt: "Plan?" };
  assert.deepEqual(sendBody({ body: "", private: true, clientId: "c1", replyTo, files }), { body: "", private: true, clientId: "c1", replyToId: "m0", files: ["f1", "f2"] });
  assert.deepEqual(sendBody({ body: "hi", private: false, clientId: "c2", files: [] }), { body: "hi", private: false, clientId: "c2" }, "no files: no files field");
  const shown = optimisticMessage("r1", "me", { body: "", private: false, clientId: "c1", files });
  assert.equal(shown.id, "local-c1");
  assert.equal(shown.sending, true);
  assert.deepEqual(shown.data.files, files);
});

test("retrying a failed message sends the same words, files and clientId", () => {
  const files = [{ id: "f1", name: "plan.pdf", kind: "pdf", size: 2048 }];
  const replyTo = { id: "m0", seq: 3, authorKind: "human" as const, handle: "ben", excerpt: "Look" };
  const failed = { ...optimisticMessage("r1", "me", { body: "See this", private: true, clientId: "c1", replyTo, files }), sending: false, failed: "Ensemble cannot be reached." };
  const again = resendInput(failed);
  assert.deepEqual(again, { body: "See this", private: true, clientId: "c1", replyTo, files });
  assert.deepEqual(sendBody(again).files, ["f1"], "the files go by id again, nothing is uploaded");
});

test("a message with only files previews as its files", () => {
  const file = { id: "f1", name: "plan.pdf", kind: "pdf", size: 2048 };
  assert.equal(messagePreview({ authorKind: "human", body: "", data: { files: [file] } }), "plan.pdf");
  assert.equal(previewIsFiles({ authorKind: "human", body: "", data: { files: [file] } }), true, "a files-only message shows a paperclip in the list");
  assert.equal(previewIsFiles({ authorKind: "human", body: "Here it is", data: { files: [file] } }), false, "words come first");
  assert.equal(messagePreview({ authorKind: "human", body: "", data: { files: [file, { ...file, id: "f2" }] } }), "2 files");
  assert.equal(messagePreview({ authorKind: "human", body: "**Look**", data: { files: [file] } }), "Look");
  assert.equal(messagePreview({ authorKind: "human", body: "", data: { files: [file], deleted: true } }), "Message deleted");
  const media = [{ evidenceId: "e1", kind: "video", name: "demo.mp4", mime: "video/mp4" }, { evidenceId: "e2", kind: "screenshot", name: "a.png", mime: "image/png" }];
  assert.equal(messagePreview({ authorKind: "node", body: "", data: { media } }), "1 picture, 1 video", "a node's media without words");
  assert.equal(messagePreview({ authorKind: "node", body: "", data: { media: [{ evidenceId: "z", kind: "file", name: "site.zip", mime: "application/zip" }] } }), "site.zip", "one file by its name");
  assert.equal(messagePreview({ authorKind: "human", body: "", data: { media } }), "", "only a node's message carries media");
});

test("a plan step's run card shows in its plan; a question to its owner shows there only when that plan's card holds it", () => {
  assert.equal(inTimeline({ planId: null, kind: "text" }), true);
  assert.equal(inTimeline({ planId: "plan-1", kind: "run" }), false);
  assert.equal(inTimeline({ planId: "plan-1", kind: "approval" }), true, "no plan card shown: the question stays in the chat");
  assert.equal(inTimeline({ planId: "plan-1", kind: "approval" }, new Set(["plan-1"])), false, "inside its plan's card, not a member's row in the chat");
  assert.equal(inTimeline({ planId: "plan-2", kind: "approval" }, new Set(["plan-1"])), true, "its plan's card is not loaded: never missed");
  assert.equal(inTimeline({ planId: null, kind: "approval" }, new Set(["plan-1"])), true, "an older Ensemble's card without a plan stays as it was");
  assert.equal(inTimeline({ kind: "plan" }), true);
});

test("a crew's plan card holds its cards; a node's own work card does not", () => {
  const steps = (count: number) => Array.from({ length: count }, (_, at) => ({ id: `s${at}` }));
  const list = [
    { id: "crew-plan", kind: "plan" as const, data: { type: "plan", kind: "plan", steps: steps(3) } },
    { id: "old-plan", kind: "plan" as const, data: { type: "plan", steps: steps(1) } },
    { id: "work", kind: "plan" as const, data: { type: "plan", kind: "self", steps: steps(1) } },
    { id: "text", kind: "text" as const, data: {} },
  ];
  assert.deepEqual([...planHolders(list)].sort(), ["crew-plan", "old-plan"]);
});

test("the New divider skips what the unread count skips: status lines and cards inside a plan card", () => {
  const list = [
    { id: "a", seq: 5, authorKind: "system" as const, authorAccountId: "x", kind: "status" as const },
    { id: "b", seq: 6, authorKind: "node" as const, authorAccountId: "me", kind: "approval" as const, planId: "plan-1" },
    { id: "c", seq: 7, authorKind: "node" as const, authorAccountId: "me", kind: "plan" as const },
  ];
  assert.equal(firstUnread(list, 4, "me"), "c");
  assert.equal(firstUnread(list.slice(0, 2), 4, "me"), null);
});

test("the node of mine that will answer what I send, as the API's router picks it", () => {
  const node = (id: string, handle: string, accountId = "me", extra: Partial<{ lead: boolean; representative: boolean; status: "active" | "paused"; role: string }> = {}) => ({
    id: `m-${id}`, kind: "node" as const, handle, accountId, representative: extra.representative ?? false, lead: extra.lead ?? false,
    node: { id, ownerId: accountId, slug: handle, name: handle, role: extra.role ?? "Role", avatar: { shape: "orb", color: "#000", eyes: "dot" } as never, status: extra.status ?? "active" },
  });
  const me = { id: "p-me", kind: "person" as const, handle: "mira", accountId: "me", role: "owner", name: "Mira", responsibility: null, me: true };
  const ben = { id: "p-ben", kind: "person" as const, handle: "ben", accountId: "ben", role: "member", name: "Ben", responsibility: null, me: false };
  const ask = (kind: string, members: Parameters<typeof replyExpectedFrom>[0]["members"], body: string, isPrivate = false, fileTarget = false) => replyExpectedFrom({ kind, meId: "me", members, body, private: isPrivate, fileTarget });
  const who = (nodeId: string, isPrivate = false) => ({ nodeId, private: isPrivate });

  const dm = [me, node("scout", "scout")];
  assert.deepEqual(ask("dm", dm, "Hello"), who("scout"));
  assert.deepEqual(ask("dm", dm, "@scout look"), who("scout"));
  assert.deepEqual(ask("dm", [me, node("scout", "scout", "me", { status: "paused" })], "Wake up"), who("scout"), "my message wakes a paused node in its chat");
  assert.equal(ask("dm", dm, "@mira note to self"), null, "naming a person wakes nobody");
  assert.equal(ask("dm", dm, "stop"), null, "a stop is not answered");
  assert.equal(ask("dm", dm, "Stop all!"), null);
  assert.deepEqual(ask("dm", dm, "Stop the build when it fails"), who("scout"));
  assert.equal(ask("dm", dm, "Open this", false, true), null, "a file question goes elsewhere");

  const crew = [me, node("lead", "lead", "me", { lead: true }), node("writer", "writer"), node("dozy", "dozy", "me", { status: "paused" })];
  assert.deepEqual(ask("crew", crew, "Plan the launch"), who("lead"));
  assert.deepEqual(ask("crew", crew, "@writer draft the post"), who("writer"));
  assert.deepEqual(ask("crew", crew, "@writer and @lead, together"), who("lead"), "two named: the lead answers");
  assert.deepEqual(replyExpectedFrom({ kind: "crew", meId: "me", members: crew, body: "@writer and @lead, each of you", private: false, mode: "independent" }), who("writer"), "independent views: the first named answers first");
  assert.deepEqual(ask("crew", crew, "`@writer` sounds too formal"), who("lead"), "a handle in backticks is not a mention");
  assert.deepEqual(ask("crew", crew, "@nodes check in"), who("lead"), "every node named: the lead");
  assert.deepEqual(ask("crew", crew, "email me@writer.example"), who("lead"), "an address is not a mention");
  assert.deepEqual(ask("crew", crew, "@dozy are you there?"), who("dozy"), "naming a paused node wakes it");
  assert.equal(ask("crew", [...crew, ben], "@ben can you check?"), null, "only people named: nobody");
  assert.deepEqual(ask("crew", [me, node("lead", "lead", "me", { lead: true, status: "paused" }), node("boss", "boss", "me", { role: "Manager" })], "Plan it"), who("boss"), "a paused lead: the manager");
  assert.deepEqual(ask("crew", [me, node("lead", "lead", "me", { lead: true, status: "paused" }), node("boss", "boss", "me")], "@lead and @boss, plan it"), who("lead"), "a paused lead named among others wakes and answers");

  const room = [me, ben, node("lead", "lead", "me", { representative: true }), node("helper", "helper"), node("atlas", "atlas", "ben", { representative: true })];
  assert.equal(ask("room", room, "Morning all"), null, "the shared thread: nobody of mine is sure to answer");
  assert.deepEqual(ask("room", room, "What's left?", true), who("lead", true), "asking my nodes privately: my lead answers in My crew");
  assert.deepEqual(ask("room", room, "@helper what's left?", true), who("helper", true));
  assert.equal(ask("room", [me, ben, node("helper", "helper")], "What's left?", true), null, "no lead of mine: nobody");
  assert.deepEqual(ask("room", room, "@lead summarise"), who("lead"), "my lead answers in the Room");
  assert.deepEqual(ask("room", room, "@helper summarise"), who("helper", true), "another node of mine answers me in My crew");
  assert.equal(ask("room", room, "@atlas can you check?"), null, "someone else's node");
  assert.equal(ask("room", room, "@leads status"), null, "status cards, built by code");
  assert.equal(ask("task", room, "Hi"), null);
});

test("a reply with a table, code or several headings gets a wider bubble", () => {
  assert.equal(wideReply("Just words."), false);
  assert.equal(wideReply("| a | b |\n| --- | --- |\n| 1 | 2 |"), true);
  assert.equal(wideReply("A pipe | in words | is not a table"), false);
  assert.equal(wideReply("Run:\n```bash\npnpm test\n```"), true);
  assert.equal(wideReply("## One\ntext\n## Two"), true);
  assert.equal(wideReply("## Only one heading"), false);
});

test("mentions read as the API reads them", async () => {
  const { parseMentions } = await import("./chat");
  assert.deepEqual(parseMentions("@Writer, ask @scout_ and @lead- please").map((row) => row.handle), ["writer", "scout", "lead"]);
  assert.deepEqual(parseMentions("`@writer` sounds formal; ```\n@scout\n``` and me@mail.example"), [], "code, fences and addresses are not mentions");
  assert.deepEqual(parseMentions("(@nodes) and @everyone").map((row) => row.special), ["nodes", "everyone"]);
});

test("Retry only on the newest failure that my own message started", () => {
  const row = (id: string, seq: number, extra: Partial<Parameters<typeof retryAfterFailure>[0][number]> = {}) => ({ id, roomId: "r", seq, authorKind: "human", authorAccountId: "me", authorNodeId: null, kind: "text", body: id, data: {}, private: false, mentions: [], rootMessageId: null, clientId: null, createdAt: "", ...extra }) as Parameters<typeof retryAfterFailure>[0][number];
  const failed = (id: string, seq: number, type?: string) => row(id, seq, { authorKind: "node", authorNodeId: "n", kind: "error", data: type ? { type } : {} });
  const retry = (messages: Parameters<typeof retryAfterFailure>[0], meId: string) => retryAfterFailure(messages, meId, () => "n");
  assert.equal(retry([row("m1", 1), failed("e1", 2)], "me")?.message.id, "m1");
  assert.equal(retry([row("m1", 1), failed("e1", 2), row("status", 3, { kind: "status", authorKind: "system" })], "me")?.errorId, "e1", "a status line after it does not count");
  assert.equal(retry([row("m1", 1), failed("e1", 2), row("m2", 3)], "me"), null, "already retried, or moved on");
  assert.equal(retry([row("m1", 1), failed("e1", 2), row("x", 3), failed("e2", 4)], "me")?.errorId, "e2", "only the newest");
  assert.equal(retry([row("m1", 1), failed("e1", 2, "computer_offline")], "me"), null, "an offline notice is not a failed turn");
  assert.equal(retry([row("m1", 1), failed("e1", 2, "file_tracking")], "me"), null);
  assert.equal(retry([row("m1", 1, { authorAccountId: "ben" }), failed("e1", 2)], "me"), null, "someone else's message");
  assert.equal(retry([row("m1", 1), row("run", 2, { authorKind: "node", authorNodeId: "n", kind: "run" }), failed("e1", 3)], "me"), null, "a run's or a routine's turn");
  assert.equal(retryAfterFailure([row("m1", 1), failed("e1", 2)], "me", () => "other"), null, "another node than the one my message woke");
  assert.equal(retryAfterFailure([row("m1", 1), failed("e1", 2)], "me", () => null), null, "a message to a person woke no node");
  assert.equal(retry([row("m1", 1), failed("e1", 2), row("local-x", Number.MAX_SAFE_INTEGER, { sending: true })], "me"), null, "a message of mine on its way");
  assert.equal(retry([row("m1", 1), failed("e1", 2), row("local-y", Number.MAX_SAFE_INTEGER, { failed: "Offline" })], "me"), null, "not beside a Not sent message's own Retry");
});
