import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { BROWSER_TOOLS } from "../browser/tool-specs.js";
import { StartInput } from "../node/sessions.js";
import { closestOption, parseLeniently, readWhen } from "./forgiving-input.js";
import { plainToolName, resolveToolCall, unknownToolHint } from "./tool-aliases.js";
import { repoAddress, repoBranch } from "../devices/assign.js";
import { contextTools } from "./tools/context.js";
import { meetingTools } from "./tools/meetings.js";
import { calendarTools } from "./tools/calendar.js";

const NOW = new Date("2026-11-29T12:00:00Z");
const schemaOf = (tools: ReadonlyArray<{ name: string; input: z.ZodTypeAny }>, name: string) => tools.find((tool) => tool.name === name)!.input;

// Each input below failed in production; the plain schema still refuses it, and the forgiving read takes it.

test("browser_wait takes seconds as timeoutMs", () => {
  const wait = (schemaOf(BROWSER_TOOLS, "browser_wait") as z.AnyZodObject).extend({ computer: z.string().optional() });
  const sent = { tab: "t48", seconds: 10 };
  assert.equal(wait.safeParse(sent).success, false);
  const read = parseLeniently(wait, sent);
  assert.ok(read.ok);
  assert.deepEqual(read.data, { tab: "t48", timeoutMs: 10_000 });
  assert.match(read.notes.join(" "), /seconds: 10 read as timeoutMs: 10000/);
  // Milliseconds stay milliseconds; a "timeout" under ten minutes is seconds.
  assert.deepEqual(parseLeniently(wait, { tab: "t1", timeout_ms: 2500 }).ok && parseLeniently(wait, { tab: "t1", timeout_ms: 2500 }), { ok: true, data: { tab: "t1", timeoutMs: 2500 }, notes: ["timeout_ms read as timeoutMs"] });
  const timeout = parseLeniently(wait, { tab: "t1", timeout: 5 });
  assert.ok(timeout.ok && timeout.data.timeoutMs === 5000);
});

test("hub_import_meeting_notes takes a date with an offset, without a zone, alone or in words", () => {
  const input = schemaOf(meetingTools, "hub_import_meeting_notes");
  const cases: Array<[string, string]> = [
    ["2026-11-15T00:00:00+05:30", "2026-11-14T18:30:00.000Z"],
    ["2026-11-15T00:00:00", "2026-11-14T18:30:00.000Z"],
    ["2020-01-01T00:00:00", "2019-12-31T18:30:00.000Z"],
    ["2026-11-15", "2026-11-14T18:30:00.000Z"],
    ["7 days ago", "2026-11-21T18:30:00.000Z"],
    ["last week", "2026-11-21T18:30:00.000Z"],
    ["yesterday", "2026-11-27T18:30:00.000Z"],
    ["Nov 15, 2026", "2026-11-14T18:30:00.000Z"],
  ];
  for (const [since, iso] of cases) {
    const sent = { since, source: "granola", proposeTasks: false };
    assert.equal(input.safeParse(sent).success, since === iso, since);
    const read = parseLeniently(input, sent, { timeZone: "Asia/Kolkata", now: NOW });
    assert.ok(read.ok, since);
    assert.equal((read.data as { since: string }).since, iso, since);
  }
  const wrong = parseLeniently(input, { since: "whenever", source: "granola" }, { timeZone: "Asia/Kolkata", now: NOW });
  assert.ok(!wrong.ok);
  assert.match(wrong.message, /since: “whenever” is not a date this tool can read\. Give it as 2026-11-15/);
});

test("hub_search_context clamps a limit past its most", () => {
  const input = schemaOf(contextTools, "hub_search_context");
  assert.equal(input.safeParse({ limit: 50 }).success, false);
  const read = parseLeniently(input, { limit: 50 });
  assert.ok(read.ok);
  assert.equal((read.data as { limit: number }).limit, 30);
  assert.match(read.notes[0]!, /limit: 50 is above the most this tool takes, so 30/);
});

test("node_session_start acts, so copilot is refused with the value it means, and a key alias still reads", () => {
  const sent = { title: "Fix it", prompt: "Fix the bug", agent: "copilot" };
  assert.equal(StartInput.safeParse(sent).success, false);
  const acts = parseLeniently(StartInput, sent, { write: true });
  assert.ok(!acts.ok);
  assert.match(acts.message, /agent: .*Did you mean “copilot-cli”\?/);
  const renamed = parseLeniently(StartInput, { title: "Fix it", prompt: "Fix the bug", agent: "copilot-cli", repository: "ensemblework/ensemble" }, { write: true });
  assert.ok(renamed.ok && renamed.data.repoUrl === "ensemblework/ensemble", "repository read as repoUrl: a key alias, nothing guessed");
  // A tool that only reads keeps every repair.
  const read = parseLeniently(StartInput, { ...sent, newSession: "true" });
  assert.ok(read.ok);
  assert.equal(read.data.agent, "copilot-cli");
  assert.equal(read.data.newSession, true);
  assert.equal(closestOption(["claude-code", "codex", "cursor-agent", "copilot-cli"], "Claude"), "claude-code");
  assert.equal(closestOption(["claude-code", "codex", "cursor-agent", "copilot-cli"], "c"), null, "more than one fits: nothing is guessed");
});

test("browser_snapshot takes a tab by its number and a misspelt key", () => {
  const snapshot = schemaOf(BROWSER_TOOLS, "browser_snapshot");
  const read = parseLeniently(snapshot, { tab: "37", max_chars: "30000" });
  assert.ok(read.ok);
  assert.deepEqual(read.data, { tab: "t37", maxChars: 30_000 });
});

test("keys a tool does not take are left out and named", () => {
  const strict = z.object({ url: z.string() }).strict();
  const read = parseLeniently(strict, { url: "https://example.com", waitUntil: "networkidle" });
  assert.ok(read.ok);
  assert.deepEqual(read.data, { url: "https://example.com" });
  assert.match(read.notes[0]!, /Left out waitUntil: not an input of this tool \(it takes url\)/);
  const loose = parseLeniently(z.object({ query: z.string() }), { q: "llm", extra: 1 });
  assert.ok(loose.ok);
  assert.deepEqual(read.ok && loose.data, { query: "llm" });
  assert.ok(loose.notes.some((note) => /q read as query/.test(note)) && loose.notes.some((note) => /Left out extra/.test(note)));
});

test("a long string is cut for a tool that only reads, and refused with its length for one that writes", () => {
  const schema = z.object({ query: z.string().max(10), tags: z.array(z.string()).max(2) });
  const reads = parseLeniently(schema, { query: "speculative decoding", tags: "a, b, c" }, { cutLong: true });
  assert.ok(reads.ok);
  assert.deepEqual(reads.data, { query: "speculativ", tags: ["a", "b"] });
  const body = z.object({ title: z.string().max(10), body: z.string().max(10) });
  const writes = parseLeniently(body, { title: "Rent", body: "speculative decoding" }, { write: true });
  assert.ok(!writes.ok);
  assert.equal(writes.message, "body: 20 characters, and at most 10 fit. Shorten it, or split it over several calls.");
  // A title is refused for a write too, with its length.
  const titled = parseLeniently(body, { title: "Speculative decoding", body: "short" }, { write: true });
  assert.ok(!titled.ok && /title: 20 characters, and at most 10 fit/.test(titled.message));
});

test("values in other forms: one item for a list, null for an optional field, JSON for an object, a uuid in a link", () => {
  const schema = z.object({ ids: z.array(z.string().uuid()), note: z.string().optional(), where: z.object({ x: z.number() }), id: z.string().uuid() });
  const id = "6877f1e2-1e19-4746-94dc-d09fa3a164f0";
  const read = parseLeniently(schema, { ids: id, note: null, where: '{"x": 1}', id: `https://app.ensemblework.com/diagrams/${id}` });
  assert.ok(read.ok);
  assert.deepEqual(read.data, { ids: [id], where: { x: 1 }, id });
});

test("readWhen reads natural and written dates in the person's zone", () => {
  const at = (text: string, timeZone = "America/New_York") => readWhen(text, { timeZone, now: NOW });
  assert.equal(at("2026-11-15 10:00")?.at.toISOString(), "2026-11-15T15:00:00.000Z");
  assert.equal(at("today")?.day, "2026-11-29");
  assert.equal(at("tomorrow")?.day, "2026-11-30");
  assert.equal(at("in 3 days")?.day, "2026-12-02");
  assert.equal(at("this month")?.day, "2026-11-01");
  assert.equal(at("this week")?.day, "2026-11-23");
  assert.equal(at("2 hours ago")?.at.toISOString(), "2026-11-29T10:00:00.000Z");
  assert.equal(at("15 November 2026")?.day, "2026-11-15");
  assert.equal(at("2026-11-15T10:00:00Z")?.at.toISOString(), "2026-11-15T10:00:00.000Z");
  assert.equal(at("2026-11-15 10:00 +0530")?.at.toISOString(), "2026-11-15T04:30:00.000Z");
  assert.equal(at("someday"), null);
  // A YYYY-MM-DD field takes the date in the zone.
  const due = z.object({ due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
  const read = parseLeniently(due, { due: "tomorrow" }, { timeZone: "Asia/Kolkata", now: NOW });
  assert.ok(read.ok && read.data.due === "2026-11-30");
});

test("the Context Bridge's tool names reach the turn's own tools", () => {
  const offered = new Map([["hub_item_context", {}], ["hub_search_work", {}], ["hub_list_tasks", {}], ["hub_create_tasks", {}]]);
  const read = resolveToolCall({ id: "1", name: "ensemble_read", arguments: JSON.stringify({ ref: "ensemble://project/1f71037c-c40f-4780-bf9d-1352541e3fc8" }) }, offered);
  assert.equal(read.requested.name, "hub_item_context");
  assert.deepEqual(JSON.parse(read.requested.arguments), { item: "ensemble://project/1f71037c-c40f-4780-bf9d-1352541e3fc8" });
  assert.match(read.note!, /ensemble_read is the Context Bridge's name; here it is hub_item_context/);
  const brief = resolveToolCall({ id: "2", name: "ensemble_brief", arguments: JSON.stringify({ task: "ensemble://task/4fd05c87-0000-4000-8000-000000000000" }) }, offered);
  assert.equal(brief.requested.name, "hub_item_context");
  // ensemble_brief without a task has nothing to run: the hint names what does it here.
  const bare = resolveToolCall({ id: "3", name: "ensemble_brief", arguments: "{}" }, offered);
  assert.equal(bare.requested.name, "ensemble_brief");
  assert.match(unknownToolHint("ensemble_brief", offered.keys())!, /hub_item_context/);
  const act = resolveToolCall({ id: "4", name: "ensemble_act", arguments: JSON.stringify({ action: "hub_list_tasks", input: { status: "todo" } }) }, offered);
  assert.deepEqual([act.requested.name, JSON.parse(act.requested.arguments)], ["hub_list_tasks", { status: "todo" }]);
  // Never a tool the turn does not offer.
  const notOffered = resolveToolCall({ id: "5", name: "ensemble_act", arguments: JSON.stringify({ action: "hub_delete_task", input: {} }) }, offered);
  assert.equal(notOffered.requested.name, "ensemble_act");
  const create = resolveToolCall({ id: "6", name: "mcp__ensemble__ensemble_create_task", arguments: JSON.stringify({ title: "Write the brief" }) }, offered);
  assert.deepEqual([create.requested.name, JSON.parse(create.requested.arguments)], ["hub_create_tasks", { tasks: [{ title: "Write the brief" }] }]);
  assert.equal(resolveToolCall({ id: "7", name: "functions.hub_list_tasks", arguments: "{}" }, offered).requested.name, "hub_list_tasks");
  // A search of the public documentation is no guide of hub_how_to's: it reaches nothing here.
  const docs = resolveToolCall({ id: "8", name: "ensemble_docs", arguments: JSON.stringify({ query: "share a space" }) }, new Map([...offered, ["hub_how_to", {}]]));
  assert.equal(docs.requested.name, "ensemble_docs");
  assert.equal(plainToolName("Hub-List-Tasks"), "hub_list_tasks");
  assert.equal(plainToolName("mcp__ensemble_run__hub_list_tasks"), "hub_list_tasks", "Ensemble's server by the other name a turn can give it");
  assert.equal(plainToolName("mcp__ensemble__hub_list_tasks"), "hub_list_tasks");
  assert.match(unknownToolHint("hub_list_task_items", offered.keys())!, /hub_list_tasks/);
});

test("a repository given as people write it is its clone address", () => {
  const cases: Array<[string, string]> = [
    ["github.com/ensemblework/ensemble", "https://github.com/ensemblework/ensemble"],
    ["https://github.com/ensemblework/ensemble/tree/main/apps", "https://github.com/ensemblework/ensemble"],
    ["https://www.github.com/ensemblework/ensemble/pull/402/", "https://github.com/ensemblework/ensemble"],
    ["http://github.com/ensemblework/ensemble.git", "https://github.com/ensemblework/ensemble.git"],
    ["https://github.com/MCG-NJU/SportsMOT.git", "https://github.com/MCG-NJU/SportsMOT.git"],
    ["ensemblework/ensemble.git", "ensemblework/ensemble"],
    ["git@github.com:ensemblework/ensemble.git", "git@github.com:ensemblework/ensemble.git"],
    ["https://gitlab.com/group/project/-/tree/main", "https://gitlab.com/group/project"],
  ];
  for (const [given, address] of cases) assert.equal(repoAddress(given), address, given);
  // The branch a link names is kept, to check out.
  assert.equal(repoBranch("https://github.com/ensemblework/ensemble/tree/testing"), "testing");
  assert.equal(repoBranch("github.com/ensemblework/ensemble/tree/release-0.9/"), "release-0.9");
  assert.equal(repoBranch("https://github.com/ensemblework/ensemble/tree/node-cap/tool-reliability"), "node-cap/tool-reliability", "a branch with a slash is kept whole");
  assert.equal(repoBranch("https://github.com/ensemblework/ensemble/tree/feature%2Fx/"), "feature/x");
  assert.equal(repoBranch("https://gitlab.com/group/project/-/tree/main"), "main");
  assert.equal(repoBranch("https://github.com/ensemblework/ensemble/pull/402"), null);
  assert.equal(repoBranch("ensemblework/ensemble"), null);
});

test("a tool that writes or acts gets only key aliases and dates: no clamped number, no guessed value, no dropped key, no cut text", () => {
  const pay = z.object({ amount: z.number().max(50), mode: z.enum(["all", "done"]), delivery: z.enum(["push", "push_pr", "local"]), title: z.string().max(10), due: z.string().datetime().optional() });
  const base = { amount: 20, mode: "all", delivery: "push", title: "Pay rent" };
  const cases: Array<[Record<string, unknown>, RegExp]> = [
    [{ ...base, amount: 500 }, /amount: .*50/],
    [{ ...base, mode: "all_done" }, /mode: Invalid enum value\. Expected 'all' \| 'done', received 'all_done'/],
    [{ ...base, delivery: "push_and_pr" }, /delivery: Invalid enum value/],
    [{ ...base, title: "Pay the rent today" }, /title: 18 characters, and at most 10 fit/],
    [{ ...base, amount: "20" }, /amount: Expected number, received string/],
    [{ ...base, confirm: false }, /confirm: not an input of this tool \(it takes amount, mode, delivery, title, due\)\. Call again without it\./],
  ];
  for (const [sent, why] of cases) {
    const acts = parseLeniently(pay, sent, { write: true });
    assert.ok(!acts.ok, JSON.stringify(sent));
    assert.match(acts.message, why);
  }
  // The same unknown key is refused by a strict schema too, and never dropped.
  const strict = parseLeniently(pay.strict(), { ...base, confirm: false }, { write: true });
  assert.ok(!strict.ok && /confirm: not an input of this tool/.test(strict.message));
  // A key alias and a date still read.
  const fine = parseLeniently(pay, { amount: 20, mode: "all", delivery: "push", Title: "Rent", due: "2026-12-01" }, { write: true, timeZone: "Asia/Kolkata" });
  assert.ok(fine.ok, fine.ok ? "" : fine.message);
  assert.equal(fine.data.title, "Rent");
  assert.equal(fine.data.due, "2026-11-30T18:30:00.000Z");
  // A unit conversion is a guess at what was meant: refused for an action.
  const wait = parseLeniently(z.object({ timeoutMs: z.number().optional() }), { seconds: 5 }, { write: true });
  assert.ok(!wait.ok && /seconds: not an input of this tool \(it takes timeoutMs\)/.test(wait.message));
});

test("a day that does not exist is refused, not rolled into the next month; tonight is this evening", () => {
  const at = (text: string) => readWhen(text, { timeZone: "Asia/Kolkata", now: NOW });
  for (const text of ["2026-02-31T10:00", "2026-02-29", "2026-04-31", "2026-13-01", "2026-11-15T25:00", "Feb 31, 2026", "31 April 2026"]) assert.equal(at(text), null, text);
  assert.equal(at("2028-02-29")?.day, "2028-02-29", "a leap day is real");
  assert.equal(at("tonight")?.at.toISOString(), "2026-11-29T14:30:00.000Z", "20:00 in the person's zone");
  const since = schemaOf(meetingTools, "hub_import_meeting_notes");
  const wrong = parseLeniently(since, { since: "2026-02-31T10:00", source: "granola" }, { timeZone: "Asia/Kolkata", now: NOW, write: true });
  assert.ok(!wrong.ok);
  assert.match(wrong.message, /since: “2026-02-31T10:00” names a day that does not exist/);
});

test("a plain YYYY-MM-DD field refuses a day that does not exist, on reads and actions alike", () => {
  const schema = z.object({ title: z.string(), due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), steps: z.array(z.object({ on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() })).optional() });
  assert.equal(schema.safeParse({ title: "Pay rent", due: "2026-02-30" }).success, true, "the pattern alone lets it through");
  for (const write of [false, true]) {
    const wrong = parseLeniently(schema, { title: "Pay rent", due: "2026-02-30" }, { write });
    assert.equal(wrong.ok, false);
    if (!wrong.ok) assert.match(wrong.message, /due: “2026-02-30” names a day that does not exist/);
    const nested = parseLeniently(schema, { title: "x", due: "2026-03-01", steps: [{ on: "2026-04-31" }] }, { write });
    assert.equal(nested.ok, false);
    if (!nested.ok) assert.match(nested.message, /steps\.0\.on: “2026-04-31” names a day that does not exist/);
  }
  assert.equal(parseLeniently(schema, { title: "Leap day", due: "2028-02-29" }, { write: true }).ok, true);
  // A real tool's date field: the weekly recap's day.
  assert.equal(parseLeniently(schemaOf(calendarTools, "hub_weekly_recap"), { date: "2026-11-31" }).ok, false);
});

test("an unknown key inside one of a union's objects is refused on an action, not dropped", () => {
  const schema = z.object({
    target: z.union([z.object({ kind: z.literal("task"), taskId: z.string() }), z.object({ kind: z.literal("page"), pageId: z.string() })]),
    note: z.string(),
  });
  const sent = { target: { kind: "task", taskId: "t1", priority: "high" }, note: "done" };
  assert.equal(schema.safeParse(sent).success, true, "zod drops the key without a word");
  const refused = parseLeniently(schema, structuredClone(sent), { write: true });
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.match(refused.message, /target\.priority: not an input of this tool \(it takes kind, taskId\)/);
  // A discriminated union too, and a read leaves it out with a note.
  const tagged = z.object({ target: z.discriminatedUnion("kind", [z.object({ kind: z.literal("task"), taskId: z.string() }), z.object({ kind: z.literal("page"), pageId: z.string() })]) });
  const taggedWrite = parseLeniently(tagged, { target: { kind: "page", pageId: "p1", colour: "red" } }, { write: true });
  assert.equal(taggedWrite.ok, false);
  if (!taggedWrite.ok) assert.match(taggedWrite.message, /target\.colour: not an input of this tool \(it takes kind, pageId\)/);
  const read = parseLeniently(tagged, { target: { kind: "page", pageId: "p1", colour: "red" } });
  assert.equal(read.ok, true);
  assert.ok(read.notes.some((note) => /Left out target\.colour/.test(note)), read.notes.join(" | "));
});
