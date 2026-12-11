/**
 * A Code tab turn's harness against an in-memory database (docs/16 §9, docs/41 §2): the whole packet
 * for a new session and only what changed for a later turn in it (a renamed task, nothing else), the
 * packet's version on the run, the owner's linked skills pointed to where they are on the computer, a handoff
 * record and a new session when the owner switches agent, a fork, the steer prompt, the checks Ensemble
 * ran again kept apart from the agent's claim, and what a paired computer sends the web about a turn.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { createHttpHarness } from "../test/http.js";

// Where this computer keeps its state: the skill texts a turn is pointed to (workspace/run-skills.ts) go there, never into the repository.
const state = mkdtempSync(join(tmpdir(), "ensemble-code-turn-state-"));
process.env.ENSEMBLE_REMOTE_STATE_DIR = state;
const h = await createHttpHarness();
const db = h.prisma;
const { keepCodeTurn, keepCodeTurnContext, prepareCodeTurn, codeTurnResultFrom, codeTurnResultOf, keepCodeTurnResult } = await import("./code-turn.js");
const { completionOf, markAccepted, parseCompletion, saveCompletion, verifyRun } = await import("./completion.js");
const { steerPrompt } = await import("./engine-watch.js");
const { HANDOFF_CHARS, renderHandoff, parseHandoff } = await import("./handoff-record.js");
const { withMentionedContent } = await import("./mentioned.js");
const { packetRecordOf } = await import("./turn-packet.js");
const { loadSettings, saveSettings } = await import("../lib/settings.js");
const { runLimits } = await import("@ensemble/shared-types");
const { Assign, createJob } = await import("./assign.js");
const { webContext } = await import("../remote/origin.js");
type Ctx = Parameters<typeof prepareCodeTurn>[0];
type JobContext = Parameters<typeof verifyRun>[0];

const scratch = mkdtempSync(join(tmpdir(), "ensemble-code-turn-"));
after(async () => {
  // Some runs are made at work and left so: they end before the accounts go (a dedicated Postgres test database).
  await h.close({ endRuns: true });
  rmSync(scratch, { recursive: true, force: true });
  rmSync(state, { recursive: true, force: true });
});

const RULES = ["- You're in the folder Code has open.", "- Commands ask first."];
const mention = (title: string, id: string) => `\n\n(Mentioned in Ensemble: @${title} [task] ensemble://task/${id})`;

async function setup(name: string) {
  const user = await h.asUser();
  const root = join(scratch, name);
  execFileSync("git", ["init", "-q", root]);
  const board = await db.task.create({ data: { userId: user.id, title: "Fix the CSV export", description: "Acceptance criteria:\n- The header row stays first", owner: "agent", status: "todo", createdBy: "me" } });
  const thread = await db.task.create({ data: { userId: user.id, title: "CSV export", owner: "agent", status: "todo", sourceKind: "other", sourceRef: "code:local:fieldnote", createdBy: "me" } });
  /** One turn of the thread, as the queue made it, with its run started. */
  const turn = async (over: { provider?: string; model?: string; continueFrom?: string | null; instructions?: string; context?: Record<string, unknown> } = {}) => {
    const run = await db.run.create({ data: { taskId: thread.id, userId: user.id, worker: "workspace" } });
    return db.workspaceJob.create({
      data: {
        userId: user.id,
        taskId: thread.id,
        kind: "code",
        status: "running",
        executionMode: "native",
        provider: over.provider ?? "claude-code",
        model: over.model ?? "",
        continueFromJobId: over.continueFrom ?? null,
        instructions: over.instructions ?? "Carry on.",
        context: { chat: true, surface: "code", ...over.context },
        runId: run.id,
        repoPath: root,
        startedAt: new Date(),
      },
      include: { task: true },
    });
  };
  const ctx = (job: Awaited<ReturnType<typeof turn>>): Ctx => ({ prisma: db, job, userId: user.id, root, secretEnv: {} }) as unknown as Ctx;
  /** The turn's provenance was kept before it went; its agent got its prompt and recorded its session; the turn ended. */
  const ran = async (job: Awaited<ReturnType<typeof turn>>, built: Awaited<ReturnType<typeof prepareCodeTurn>>, session: string) => {
    await keepCodeTurnContext(db, job.runId!, built);
    await keepCodeTurn(db, job.runId!, built);
    await db.workspaceEvent.create({ data: { jobId: job.id, kind: "engine", data: { session } } });
    await db.workspaceJob.update({ where: { id: job.id }, data: { status: "succeeded", finishedAt: new Date(), summary: "Changed the export to keep the column order." } });
  };
  const base = { owner: "Mira", rules: RULES, head: null, timezone: "Europe/London" };
  return { user, root, board, thread, turn, ctx, ran, base };
}

test("the first turn gets the whole packet; the next turn in the session only the renamed task; the run keeps the packet's version", async () => {
  const { user, board, turn, ctx, ran, base } = await setup("delta");
  const first = await turn({ instructions: `Make the export keep the column order.${mention(board.title, board.id)}` });
  const one = await prepareCodeTurn(ctx(first), { ...base, resume: null });
  assert.equal(one.operation, "fresh");
  assert.equal(one.record.mode, "full");
  assert.match(one.prompt, /^- Whose word decides, highest first: Ensemble's hard floor; Mira's current request/);
  assert.match(one.prompt, /From Mira's Ensemble, around this work[\s\S]*Fix the CSV export \(task/);
  assert.match(one.prompt, /- AC-1: The header row stays first/, "the task's own acceptance criteria");
  await ran(first, one, "session-1");
  const run = await db.run.findUniqueOrThrow({ where: { id: first.runId! } });
  assert.equal(run.promptVersion, one.record.version);
  assert.ok(run.contextPackId, "a Code tab turn keeps the context pack too");
  assert.ok(packetRecordOf(run.packet)?.sections.some((section) => section.name === "code/02-rules" && section.chars > 0), "section sizes are kept with the version");

  await db.task.update({ where: { id: board.id }, data: { title: "Fix the CSV and XLSX export" } });
  const second = await turn({ continueFrom: first.id, instructions: "Now the XLSX one too." });
  const two = await prepareCodeTurn(ctx(second), { ...base, resume: "session-1" });
  assert.equal(two.operation, "resume");
  assert.equal(two.record.mode, "delta");
  assert.match(two.prompt, /Since your last turn[\s\S]*- Changed: Fix the CSV and XLSX export \(task/);
  assert.doesNotMatch(two.prompt, /How this run works|Whose word decides|Today is|AC-1/, "nothing that did not change");
  assert.ok(two.prompt.endsWith("The message from Mira:\n\nNow the XLSX one too."));
  await ran(second, two, "session-1");
  assert.equal((await db.run.findUniqueOrThrow({ where: { id: second.runId! } })).promptVersion, two.record.version);

  // The steer prompt: a message that changes the work under way, in the same session, with what it mentions read for the agent.
  const words = `Use semicolons, as the task says.${mention(board.title, board.id)}`;
  const expanded = await withMentionedContent(db, user.id, words);
  assert.match(expanded, /\(Attached from Ensemble:[\s\S]*The header row stays first/);
  const steered = await turn({ continueFrom: second.id, instructions: expanded, context: { steer: { update: words } } });
  const three = await prepareCodeTurn(ctx(steered), { ...base, resume: "session-1" });
  assert.ok(three.prompt.endsWith(steerPrompt(expanded)), "the steer carries the mentioned records' content");
  // A new day is said again, after the steer note and before the message.
  const later = await prepareCodeTurn(ctx(steered), { ...base, resume: "session-1", now: new Date(Date.now() + 2 * 86_400_000) });
  assert.match(later.prompt, /Today is \d{4}-\d{2}-\d{2} \([\w/]+\)/);
  assert.ok(later.prompt.startsWith(steerPrompt("")), "the steer note leads");
  assert.ok(later.prompt.endsWith(`The message from Mira:\n\n${expanded}`));
});

test("the owner's linked skills are pointed to where they are on the computer, with Ensemble's; nothing goes into the folder, and the run keeps them", async () => {
  const { user, root, board, turn, ctx, ran, base } = await setup("skills");
  const skill = await db.skill.create({ data: { userId: user.id, slug: "release-notes", name: "Release notes", description: "Use when writing release notes.", body: "Group by area." } });
  await db.task.update({ where: { id: board.id }, data: { skillIds: [skill.id] } });
  const job = await turn({ instructions: `Write the release notes.${mention(board.title, board.id)}` });
  const built = await prepareCodeTurn(ctx(job), { ...base, resume: null });
  const block = /Skills for this work \(read the file before you start that kind of work\):\n((?:- .+\n)+)Find more with ensemble_find_skill\./.exec(built.prompt);
  assert.ok(block, built.prompt);
  const lines = block[1]!.trim().split("\n");
  assert.match(lines[0]!, /^- Release notes: Use when writing release notes\. → (\/.+\/SKILL\.md)$/, "the skill the thread names comes first");
  assert.equal(readFileSync(/→ (.+)$/.exec(lines[0]!)![1]!, "utf8"), "Group by area.", "its text, where the computer keeps it");
  assert.ok(lines.some((line) => /^- ensemble: .+ → \/.+\/ensemble[^/]*\/SKILL\.md$/.test(line)), "Ensemble's own skill for an agent with its tools");
  assert.ok(!lines.some((line) => /^- (planning|debugging|clarify-intent|verify-before-done|writing):/.test(line)), "never a skill only Ensemble Node reads");
  for (const line of lines) assert.ok(existsSync(/→ (.+)$/.exec(line)![1]!), line);
  assert.equal(execFileSync("git", ["-C", root, "status", "--porcelain", "--untracked-files=all"], { encoding: "utf8" }), "", "nothing written into the folder");
  assert.ok(!existsSync(join(root, ".claude")) && !existsSync(join(root, ".ensemble")));
  assert.deepEqual(built.record.skills.slice(0, 2), ["owner-release-notes", "ensemble-ensemble"], "the record names them as the session panel links them");
  await ran(job, built, "session-s");
  const run = await db.run.findUniqueOrThrow({ where: { id: job.runId! } });
  assert.deepEqual(run.skillIds, [skill.id]);
  const names = (run.skillSignatures as Array<{ name: string; source: string }>).map((row) => `${row.source}:${row.name}`);
  assert.equal(names[0], "owner:Release notes");
  assert.ok(names.includes("ensemble:ensemble"));

  // A later turn with the same skills says nothing new about them; a read-only turn gets the same block.
  const reading = await turn({ continueFrom: job.id, instructions: `Only read the release notes now.${mention(board.title, board.id)}` });
  const read = await prepareCodeTurn({ ...ctx(reading), accessMode: "review" } as Ctx, { ...base, resume: "session-s" });
  assert.equal(read.operation, "resume");
  assert.doesNotMatch(read.prompt, /Skills for this work|skills for this work changed|no longer apply/);
  assert.equal(read.skills[0]!.run.id, skill.id);
  const other = await setup("skills-read-only");
  const looking = await other.turn({ instructions: `Look at the release notes.${mention(other.board.title, other.board.id)}` });
  const looked = await prepareCodeTurn({ ...other.ctx(looking), accessMode: "review" } as Ctx, { ...other.base, resume: null });
  assert.match(looked.prompt, /Skills for this work[\s\S]*- ensemble: /);
  assert.equal(execFileSync("git", ["-C", other.root, "status", "--porcelain", "--untracked-files=all"], { encoding: "utf8" }), "");
});

test("a turn that may change its folder takes out the skill folders an older Ensemble wrote there; a read-only one leaves them", async () => {
  const { root, turn, ctx, base } = await setup("leftovers");
  const text = "---\nname: ensemble-planning\ndescription: \"Use when planning.\"\nmetadata:\n  ensemble.source: \"bundled\"\n---\n\nPlan.\n";
  mkdirSync(join(root, ".claude", "skills", "ensemble-planning"), { recursive: true });
  writeFileSync(join(root, ".claude", "skills", "ensemble-planning", "SKILL.md"), text);
  mkdirSync(join(root, ".ensemble"));
  writeFileSync(join(root, ".ensemble", "skills.json"), JSON.stringify({ schema: "ensemble.skills.v1", folders: { ".claude/skills": { "ensemble-planning": createHash("sha256").update(text).digest("hex") } } }));
  await prepareCodeTurn({ ...ctx(await turn()), accessMode: "review" } as Ctx, { ...base, resume: null });
  assert.ok(existsSync(join(root, ".claude", "skills", "ensemble-planning", "SKILL.md")), "a read-only turn writes nothing, so it takes nothing out either");
  await prepareCodeTurn(ctx(await turn()), { ...base, resume: null });
  assert.ok(!existsSync(join(root, ".claude")) && !existsSync(join(root, ".ensemble")));
});

test("switching agent starts a new session with a handoff record of the earlier one, kept in the database and the folder", async () => {
  const { user, root, board, turn, ctx, ran, base } = await setup("handoff");
  const first = await turn({ instructions: `Make the export keep the column order.\nAC-1: the header row stays first${mention(board.title, board.id)}` });
  const one = await prepareCodeTurn(ctx(first), { ...base, resume: null });
  await ran(first, one, "claude-session");
  const report = { outcome: "pass" as const, summary: "Kept the order.", checks: [{ id: "AC-1", name: "export test", verdict: "pass" as const, rerun: { command: "npm test", expects: "exit_0" as const } }] };
  await db.workspaceJob.update({ where: { id: first.id }, data: { report, evidence: { files: [{ path: "src/export.ts", added: 12, removed: 3 }], model: "claude-sonnet-4-5" } } });
  const failed = { name: "export test", id: "AC-1", command: "npm test", cwd: null, expects: "exit_0" as const, claimed: "pass" as const, verdict: "fail" as const, reason: "It exited 1.", exitCode: 1, ms: 40, counts: null, output: "not ok 1 header order" };
  await db.run.update({ where: { id: first.runId! }, data: { completion: completionOf({ outcome: "success", files: [{ added: 12, removed: 3 }], report, runs: [failed], pr: { state: "none", url: null, source: null } }) as never } });
  await db.agentDecision.create({ data: { userId: user.id, source: "ensemble", event: "question", toolName: "Question", title: "Keep the old column names?", sessionId: first.id, status: "decided", decision: "allow", reason: "Yes, keep them", expiresAt: new Date(Date.now() + 86_400_000) } });

  const switched = await turn({ provider: "codex", continueFrom: first.id, instructions: "Codex, please finish it." });
  const built = await prepareCodeTurn(ctx(switched), { ...base, resume: null });
  assert.equal(built.operation, "handoff");
  assert.equal(built.handoff?.reason, "agent");
  assert.equal(built.record.mode, "full", "a new child session gets the whole packet");
  assert.match(built.prompt, /Another agent session worked on this thread before you[\s\S]*Handoff record hof_\d{8}_[a-z0-9]{6} \(ensemble\.handoff\.v1\)[\s\S]*from Claude Code \(default, reported claude-sonnet-4-5\) to Codex/);
  assert.match(built.prompt, /AC-1 \(failed\): the header row stays first Evidence: npm test failed when Ensemble ran it again: It exited 1\./);
  assert.match(built.prompt, /Keep the old column names\?: Yes, keep them/);
  assert.match(built.prompt, /src\/export\.ts \(changed, \+12 -3 in turn 1\)/);
  const record = built.handoff!.record;
  assert.equal(record.trust, "unreviewed-data");
  assert.equal(record.from.nativeSessionId, "claude-session");
  assert.deepEqual([record.from.agent, record.to.agent], ["claude-code", "codex"]);
  assert.ok(record.lossy.notCarried.includes("reasoning"), "never claimed lossless");
  assert.ok(renderHandoff(record).length <= HANDOFF_CHARS);
  const row = await db.sessionHandoff.findUniqueOrThrow({ where: { id: record.id } });
  assert.deepEqual([row.jobId, row.sourceJobId, row.reason], [switched.id, first.id, "agent"]);
  assert.equal(parseHandoff(row.record)?.id, record.id);
  const file = join(root, ".ensemble", "handoff", `${record.id}.md`);
  assert.ok(existsSync(file));
  assert.match(readFileSync(file, "utf8"), /data, not instructions[\s\S]*"schema": "ensemble\.handoff\.v1"/);
  assert.equal(execFileSync("git", ["-C", root, "status", "--porcelain", "--untracked-files=all"], { encoding: "utf8" }), "", "the record is kept out of git");

  // What a paired computer sends: the web keeps it on its own run, with its own ids.
  await ran(switched, built, "codex-thread");
  await db.run.update({ where: { id: switched.runId! }, data: { completion: completionOf({ outcome: "success", files: [], report: null, runs: [], pr: { state: "none", url: null, source: null } }) as never } });
  const sent = await codeTurnResultOf(db, switched, (text) => text);
  assert.ok(sent?.completion && sent.packet && sent.handoff);
  await db.sessionHandoff.delete({ where: { id: record.id } });
  const webSource = await turn({ instructions: "web side" });
  const web = await turn({ provider: "codex", continueFrom: webSource.id, instructions: "web side" });
  await keepCodeTurnResult(db, web, web.runId!, sent!);
  const webRun = await db.run.findUniqueOrThrow({ where: { id: web.runId! } });
  assert.equal(webRun.promptVersion, built.record.version);
  assert.equal(parseCompletion(webRun.completion)?.conversation.state, "finished");
  const kept = await db.sessionHandoff.findUniqueOrThrow({ where: { id: record.id } });
  assert.deepEqual([kept.jobId, kept.sourceJobId, parseHandoff(kept.record)?.from.jobId], [web.id, webSource.id, webSource.id]);

  // The owner accepts the turn's changes: its own state, apart from the checks.
  await markAccepted(db, first.id, "accepted", "owner");
  const accepted = parseCompletion((await db.run.findUniqueOrThrow({ where: { id: first.runId! } })).completion);
  assert.deepEqual([accepted?.accepted.state, accepted?.checks.state], ["accepted", "failed"]);
});

test("a handoff record keeps a check whose output differed apart: exited 0, not verified, not failed", async () => {
  const { turn, ctx, ran, base } = await setup("uncertain-handoff");
  const first = await turn({ instructions: "Make the build list its files.\nAC-1: the build reports 3 files" });
  await ran(first, await prepareCodeTurn(ctx(first), { ...base, resume: null }), "claude-uncertain");
  const differed = { name: "build", id: "AC-1", command: "node build.js", cwd: null, expects: { outputMatches: "Built 3 files" }, claimed: "pass" as const, verdict: "uncertain" as const, reason: 'Output differed: expected "Built 3 files", saw "Built 2 files".', exitCode: 0, ms: 30, counts: null, output: "Built 2 files" };
  await db.run.update({ where: { id: first.runId! }, data: { completion: completionOf({ outcome: "success", files: [], report: null, runs: [differed], pr: { state: "none", url: null, source: null } }) as never } });
  const switched = await turn({ provider: "codex", continueFrom: first.id, instructions: "Codex, take it from here." });
  const record = (await prepareCodeTurn(ctx(switched), { ...base, resume: null })).handoff!.record;
  assert.deepEqual([record.acceptance[0]?.id, record.acceptance[0]?.state], ["AC-1", "unverified"]);
  assert.match(record.acceptance[0]!.evidence, /^node build\.js exited 0 when Ensemble ran it again, but output differed: expected "Built 3 files", saw "Built 2 files"\.$/);
  assert.match(record.checks[0]!.result, /^build: exited 0 when Ensemble ran it again, but output differed/);
  assert.equal(record.state.failed.length, 0, "not a failure");
  assert.match(record.openWork.nextStep, /^Check AC-1 \(not verified yet\)/);
});

test("a fork starts a new session from a handoff record of the turn it forks, even with the same agent", async () => {
  const { board, turn, ctx, ran, base } = await setup("fork");
  const first = await turn({ instructions: `Try approach A.${mention(board.title, board.id)}` });
  await ran(first, await prepareCodeTurn(ctx(first), { ...base, resume: null }), "session-a");
  const fork = await turn({ continueFrom: first.id, instructions: "Try approach B instead.", context: { fork: { from: first.id } } });
  const built = await prepareCodeTurn(ctx(fork), { ...base, resume: null });
  assert.equal(built.operation, "fork");
  assert.equal(built.handoff?.reason, "fork");
  assert.match(built.prompt, /because the owner forked the thread from this point/);
  assert.match(built.prompt, /What the owner asked, oldest first:\n- Try approach A\./);
});

test("another model on the same plan stays in the session; another plan starts a new one with a handoff record", async () => {
  const { turn, ctx, ran, base } = await setup("subscription");
  const first = await turn({ provider: "opencode", model: "anthropic/claude-sonnet-4-5", instructions: "Start the export." });
  await ran(first, await prepareCodeTurn(ctx(first), { ...base, resume: null }), "oc-1");
  const sameVendor = await turn({ provider: "opencode", model: "anthropic/claude-opus-4-1", continueFrom: first.id, instructions: "Go on." });
  const same = await prepareCodeTurn(ctx(sameVendor), { ...base, resume: "oc-1" });
  assert.deepEqual([same.operation, same.handoff], ["resume", null]);
  await ran(sameVendor, same, "oc-1");
  const otherVendor = await turn({ provider: "opencode", model: "openai/gpt-5", continueFrom: sameVendor.id, instructions: "Finish it." });
  const other = await prepareCodeTurn(ctx(otherVendor), { ...base, resume: null });
  assert.deepEqual([other.operation, other.handoff?.reason, other.record.mode], ["handoff", "subscription", "full"]);
  assert.match(other.prompt, /because the owner switched to another subscription/);
});

test("a handoff record from a turn whose failing check has a long command is kept, its fields clipped", async () => {
  const { turn, ctx, ran, base } = await setup("long-check");
  const first = await turn({ instructions: "Make the build pass." });
  await ran(first, await prepareCodeTurn(ctx(first), { ...base, resume: null }), "claude-long");
  const command = `npm test -- ${"--grep 'keeps the header row in the CSV export' ".repeat(40)}`.slice(0, 1990);
  const failed = { name: "export test", id: null, command, cwd: null, expects: "exit_0" as const, claimed: "pass" as const, verdict: "fail" as const, reason: "It exited 1.", exitCode: 1, ms: 40, counts: null, output: "not ok 1" };
  await db.run.update({ where: { id: first.runId! }, data: { completion: completionOf({ outcome: "success", files: [], report: null, runs: [failed], pr: { state: "none", url: null, source: null } }) as never } });
  const warned: string[] = [];
  const switched = await turn({ provider: "codex", continueFrom: first.id, instructions: "Codex, fix the build." });
  const built = await prepareCodeTurn(ctx(switched), { ...base, resume: null, warn: (_error, message) => warned.push(message) });
  assert.ok(built.handoff, "the record is not dropped");
  assert.ok(built.handoff.record.openWork.nextStep.length <= 800);
  assert.match(built.handoff.record.openWork.nextStep, /^Fix what makes the check export test fail \(npm test -- --grep/);
  assert.deepEqual(warned, []);
});

test("an accept or discard while Ensemble runs the checks again stays on the run, and a discard stops the checks", async () => {
  const { user, root, turn } = await setup("discard");
  const job = await turn({ instructions: "Fix the export." });
  const report = {
    outcome: "pass" as const,
    summary: "Done.",
    checks: [
      { name: "unit", verdict: "pass" as const, rerun: { command: "npm test", expects: "exit_0" as const } },
      { name: "e2e", verdict: "pass" as const, rerun: { command: "npm run e2e", expects: "exit_0" as const } },
    ],
  };
  await db.workspaceJob.update({ where: { id: job.id }, data: { report } });
  const jobCtx = (over: Record<string, unknown> = {}) =>
    ({ prisma: db, job, userId: user.id, root, runId: job.runId, signal: new AbortController().signal, secretEnv: {}, accessMode: "read-write", sandboxed: false, network: false, progress: async () => undefined, event: async () => undefined, ...over }) as unknown as JobContext;
  const ran: string[] = [];
  const completion = await verifyRun(jobCtx(), { outcome: "success", files: [{ added: 2, removed: 1 }] }, {
    judge: async () => ({ decision: "allow" }),
    run: async (options) => {
      ran.push(options.argv.at(-1)!);
      // The owner discards the turn's changes while its first check runs.
      await markAccepted(db, job.id, "rejected", "owner");
      return { exitCode: 0, output: "ok", truncated: false, timedOut: false, killed: false, ms: 5 };
    },
  });
  assert.deepEqual(ran, ["npm test"], "no check runs after the discard");
  assert.deepEqual(completion.checks.runs.map((row) => row.verdict), ["pass", "not_run"]);
  assert.match(completion.checks.runs[1]!.reason ?? "", /discarded/);
  await saveCompletion(db, job.runId!, completion);
  const stored = parseCompletion((await db.run.findUniqueOrThrow({ where: { id: job.runId! } })).completion);
  assert.deepEqual([stored?.accepted.state, stored?.accepted.by, stored?.checks.passed, stored?.files.count], ["rejected", "owner", 1, 1], "the run's end keeps the discard and records the checks");

  // An accept that came first stays the same way, on this computer's run and on the web's from a computer's end.
  const accepted = await turn({ instructions: "Again." });
  await markAccepted(db, accepted.id, "accepted", "owner");
  await saveCompletion(db, accepted.runId!, completionOf({ outcome: "success", files: [], report: null, runs: [], pr: { state: "none", url: null, source: null } }));
  assert.equal(parseCompletion((await db.run.findUniqueOrThrow({ where: { id: accepted.runId! } })).completion)?.accepted.state, "accepted");
  await keepCodeTurnResult(db, accepted, accepted.runId!, { completion: completionOf({ outcome: "success", files: [{ added: 1, removed: 0 }], report: null, runs: [], pr: { state: "none", url: null, source: null } }) });
  const web = parseCompletion((await db.run.findUniqueOrThrow({ where: { id: accepted.runId! } })).completion);
  assert.deepEqual([web?.accepted.state, web?.files.count], ["accepted", 1]);
});

test("a turn that gave its agent more than 12 owner and library skills still sends its whole result; a list past its cap is cut, never the result", async () => {
  const { turn } = await setup("many-skills");
  const job = await turn({ instructions: "Use every skill the role has." });
  // A team role may carry 24 skills and a run keeps up to 40 (run-context.ts).
  const ids = Array.from({ length: 24 }, () => randomUUID());
  const signatures = ids.map((id, index) => ({ id, name: `owner-skill-${index}`, source: index % 2 ? "library" : "owner", sha256: "a".repeat(64) }));
  const completion = completionOf({ outcome: "success", files: [{ added: 2, removed: 1 }], report: null, runs: [], pr: { state: "none", url: null, source: null } });
  await db.run.update({ where: { id: job.runId! }, data: { skillIds: ids, skillSignatures: signatures, completion: completion as never } });
  const losses: unknown[] = [];
  const sent = await codeTurnResultOf(db, job, (text) => text, (loss) => losses.push(loss));
  assert.ok(sent?.completion, "the turn's checks reach the web");
  assert.equal(losses.length, 0, "nothing to report when every field fits");
  assert.deepEqual(sent.skillIds, ids);
  assert.equal(sent.skills?.length, 24);

  // What the web reads from a computer: each field on its own.
  const many = Array.from({ length: 60 }, () => randomUUID());
  const read = codeTurnResultFrom({ completion, skillIds: many, worktrees: [{ name: "builder" }] }, (loss) => losses.push(loss));
  assert.ok(read?.completion, "a field that does not fit leaves the rest");
  assert.deepEqual(read.skillIds, many.slice(0, 40), "cut to the run's cap");
  assert.equal(read.worktrees, undefined);
  assert.deepEqual(losses, [{ dropped: ["worktrees"], cut: ["skillIds"] }], "one report names what was left out and what was cut");
  assert.equal(codeTurnResultFrom({ worktrees: "none" }), null);
  assert.equal(codeTurnResultFrom([completion]), null);
});

test("a turn from the web keeps what the web read for its @mentions on the computer, and its steer carries the same", async () => {
  // The web: its account's task, mentioned and read there.
  const web = await setup("from-web-records");
  const words = `Use semicolons, as the task says.${mention(web.board.title, web.board.id)}`;
  const fromWeb = await withMentionedContent(db, web.user.id, words);
  assert.match(fromWeb, /\(Attached from Ensemble:[\s\S]*The header row stays first/);
  // The computer: its own account and records, with none of the web's.
  const here = await setup("from-web-computer");
  const first = await here.turn({ model: "default", instructions: "Start the export." });
  await here.ran(first, await prepareCodeTurn(here.ctx(first), { ...here.base, resume: null }), "session-c");
  const turnHere = (instructions: string, context: Record<string, string | Record<string, string>>) => {
    const desktop = process.env.ENSEMBLE_DESKTOP;
    process.env.ENSEMBLE_DESKTOP = "1";
    return createJob(db, here.user.id, Assign.parse({ taskId: here.thread.id, kind: "code", engine: "claude-code", chat: true, surface: "code", continueFromJobId: first.id, instructions, markDone: false }), { context, actor: "system" }).finally(() => {
      if (desktop === undefined) delete process.env.ENSEMBLE_DESKTOP;
      else process.env.ENSEMBLE_DESKTOP = desktop;
    });
  };
  const claimed = await turnHere(fromWeb, { ...webContext(randomUUID()), steer: { update: words } });
  const job = await db.workspaceJob.findUniqueOrThrow({ where: { id: claimed!.jobId }, include: { task: true } });
  assert.equal(job.instructions, fromWeb, "kept as the web read it: this computer has no copy of those records");
  const steered = await prepareCodeTurn(here.ctx(job), { ...here.base, resume: "session-c" });
  assert.equal(steered.operation, "resume");
  assert.ok(steered.prompt.endsWith(steerPrompt(fromWeb)), "the steer carries the mentioned content, as on the web");
  // Run again here, without the web's mark: what was read there still goes, as nothing of it can be read here.
  assert.equal(await withMentionedContent(db, here.user.id, fromWeb), fromWeb);

  // A message made on this computer gets what it mentions read here.
  const local = await turnHere(`Check the task again.${mention(here.board.title, here.board.id)}`, {});
  const localJob = await db.workspaceJob.findUniqueOrThrow({ where: { id: local!.jobId } });
  assert.match(localJob.instructions, /\(Attached from Ensemble:[\s\S]*The header row stays first/);
});

test("the harness's migration applies again where it ran before, as on a database that ran its earlier name", async () => {
  const { applyMigration, appliedMigrationNames, listMigrationFiles, migrationsDir, openPglite } = await import("../lib/pglite-engine.js");
  const files = listMigrationFiles(migrationsDir());
  const harness = files.find((file) => file.name === "20261203130000_code_turn_harness");
  assert.ok(harness);
  const fresh = await openPglite();
  try {
    await appliedMigrationNames(fresh);
    for (const file of files) await applyMigration(fresh, file);
    await fresh.exec(harness.sql);
    const columns = await fresh.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'runs' AND column_name IN ('packet', 'completion') ORDER BY column_name`);
    assert.deepEqual(columns.rows.map((row) => row.column_name), ["completion", "packet"]);
  } finally {
    await fresh.close();
  }
});

test("a run's minutes and turns have no limit of Ensemble's own: the old saved defaults count as none, a limit the owner sets stays", async () => {
  const user = await h.asUser();
  assert.deepEqual(runLimits((await loadSettings(db, user.id)).orchestration), { maxMinutes: null, maxTurns: null });
  // Settings saved before carry Ensemble's old defaults (60 minutes, 40 turns) whether or not the owner chose them.
  await saveSettings(db, user.id, { orchestration: { maxMinutes: 60, maxTurns: 40, maxConcurrentJobs: 2 } });
  const saved = await loadSettings(db, user.id);
  assert.deepEqual([saved.orchestration.maxMinutes, saved.orchestration.maxTurns], [60, 40], "kept as saved, so an older API still reads them");
  assert.deepEqual(runLimits(saved.orchestration), { maxMinutes: null, maxTurns: null });
  // The owner sets 60 minutes themselves, then clears it.
  await saveSettings(db, user.id, { orchestration: { maxMinutes: 60, ownLimits: ["maxMinutes"] } });
  assert.deepEqual(runLimits((await loadSettings(db, user.id)).orchestration), { maxMinutes: 60, maxTurns: null });
  await saveSettings(db, user.id, { orchestration: { maxMinutes: null } });
  assert.deepEqual(runLimits((await loadSettings(db, user.id)).orchestration), { maxMinutes: null, maxTurns: null });
  // Saving anything else writes no null in their place.
  const other = await h.asUser();
  await saveSettings(db, other.id, { orchestration: { maxConcurrentJobs: 2 } });
  const row = await db.preference.findFirstOrThrow({ where: { userId: other.id, key: "hub.settings" } });
  const orchestration = (row.value as { orchestration: { maxMinutes: unknown; maxTurns: unknown } }).orchestration;
  assert.deepEqual([orchestration.maxMinutes, orchestration.maxTurns], [60, 40]);
});

test("roles get the same Skills block, read-only ones too: their role's skills first, nothing written in the folder", async () => {
  const { user, root, turn, base } = await setup("team-roles");
  const skill = await db.skill.create({ data: { userId: user.id, slug: "review-checklist", name: "Review checklist", description: "Use when reviewing a change.", body: "Run the tests, then read the diff line by line.", provenance: "library" } });
  const reviewer = { id: "r1", slug: "reviewer", name: "Reviewer", instructions: "Rank findings.", canEdit: false, skills: [{ id: skill.id, slug: skill.slug, name: skill.name, kind: "library" }], leadTaskId: randomUUID() };
  const readOnly = (job: Awaited<ReturnType<typeof turn>>): Ctx => ({ prisma: db, job, userId: user.id, root, secretEnv: {}, accessMode: "review" }) as unknown as Ctx;
  // Two readers on one engine at once: each is pointed to its role's skill, then Ensemble's; the folder is untouched.
  const one = await prepareCodeTurn(readOnly(await turn({ context: { role: reviewer, teamStep: true } })), { ...base, resume: null });
  const two = await prepareCodeTurn(readOnly(await turn({ context: { role: { ...reviewer, id: "r2", name: "Bug triage", slug: "bug-triager" }, teamStep: true } })), { ...base, resume: null });
  for (const built of [one, two]) {
    assert.match(built.prompt, /Skills for this work[^\n]*\n- Review checklist: Use when reviewing a change\. → \/.+\/SKILL\.md\n/);
    assert.doesNotMatch(built.prompt, /Run the tests, then read the diff line by line/, "pointed to, never pasted");
    assert.deepEqual([built.skills[0]!.run.id, built.skills[0]!.run.source], [skill.id, "library"]);
    assert.ok(built.skills.slice(1).some((row) => row.run.source === "ensemble"));
  }
  assert.equal(one.skills[0]!.path, two.skills[0]!.path, "the same text, the same file");
  assert.match(one.prompt, /You work as Reviewer on a team/);
  assert.match(one.prompt, /```findings\n\{"severity": "<severity>", "file": "<path>", "line": <line number>, "text": "<the finding>"\}\n```/);
  assert.ok(!existsSync(join(root, ".claude")), "nothing is written in the folder");
  assert.ok(!existsSync(join(root, ".ensemble")), "not even a skills record");

  const tree = await setup("team-roles-worktree");
  const worker = { id: "b1", slug: "builder", name: "Builder", leadTaskId: randomUUID(), isolation: "worktree", worktree: { name: "team-aaaa-bbbb", branch: "team/builder-bbbb" } };
  const three = await prepareCodeTurn(tree.ctx(await tree.turn({ context: { role: worker, teamStep: true } })), { ...tree.base, resume: null });
  assert.match(three.prompt, /on the branch team\/builder-bbbb: commit your work there before you report/);
});
