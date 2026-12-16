import assert from "node:assert/strict";
import test from "node:test";
import { cloudRefusal, threadRecord } from "./request.js";
import { codexCloudArgs, codexCloudRetired, codexEnvironments, codexTaskFrom, diffFiles, parseCodexList, pickCodexEnvironment } from "./computer/codex.js";
import { copilotCreated, ghVersionOk, parseCopilotSessions, sessionForJob } from "./computer/copilot.js";
import { cursorLog } from "./computer/cursor.js";
import { cloudPrompt } from "./computer/prompt.js";
import { claudeCloudArgs, noScreen } from "./computer/claude.js";
import { cloudTuning, logChunks } from "./computer/run.js";
import { CloudStartError } from "./computer/tool.js";
import { actionsMinutesUsed, actionsMinutesWindow, cloudQuotaFailure, cursorSpendWindow, nextMonthStart } from "./quota.js";

test("Codex cloud's list, task link and diff are read as codex cloud prints them", () => {
  const listed = parseCodexList(
    JSON.stringify({
      tasks: [
        { id: "task_e_1", url: "https://chatgpt.com/codex/tasks/task_e_1", title: "Fix login", status: "ready", updated_at: "2026-11-30T10:00:00Z", environment_id: "env_1", environment_label: "octo/app", summary: { files_changed: 2, lines_added: 10, lines_removed: 3 }, is_review: false, attempt_total: 1 },
        { id: "task_e_2", status: "pending", environment_id: "env_2", environment_label: null, summary: {} },
        { title: "no id" },
      ],
      cursor: "next",
    }),
  );
  assert.equal(listed.tasks.length, 2);
  assert.deepEqual(listed.tasks[0]!.summary, { files: 2, added: 10, removed: 3 });
  assert.equal(listed.cursor, "next");
  assert.deepEqual(parseCodexList("not json"), { tasks: [], cursor: null });
  assert.deepEqual(codexEnvironments(listed.tasks), [{ id: "env_1", label: "octo/app" }, { id: "env_2", label: null }]);
  assert.deepEqual(codexTaskFrom("Reading query from stdin...\nhttps://chatgpt.com/codex/tasks/task_e_9\n"), { id: "task_e_9", url: "https://chatgpt.com/codex/tasks/task_e_9" });
  assert.equal(codexTaskFrom("error: environment 'x' not found"), null);
  const files = diffFiles("diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@\n-old\n+new\n+more\ndiff --git a/b.md b/b.md\n+line\n");
  assert.deepEqual(files, [{ path: "src/a.ts", added: 2, removed: 1 }, { path: "b.md", added: 1, removed: 0 }]);
});

test("a Codex environment is the one named, else the one named after the repository, else the only one", () => {
  const known = [{ id: "env_1", label: "octo/app" }, { id: "env_2", label: "site" }];
  assert.equal(pickCodexEnvironment("Mine", "octo/app", known), "Mine");
  assert.equal(pickCodexEnvironment(undefined, "Octo/App", known), "env_1");
  assert.equal(pickCodexEnvironment(undefined, "octo/site", known), "env_2");
  assert.equal(pickCodexEnvironment(undefined, "octo/other", [{ id: "env_9", label: "x" }]), "env_9");
  assert.throws(() => pickCodexEnvironment(undefined, "octo/other", known), (error: unknown) => error instanceof CloudStartError && /octo\/app, site/.test(error.message));
  assert.throws(() => pickCodexEnvironment(undefined, "octo/other", []), /chatgpt\.com\/codex\/settings\/environments/);
});

test("Copilot's cloud agent: gh's version, what create printed, and a queued job paired with its session", () => {
  assert.equal(ghVersionOk("gh version 2.104.0 (2026-11-12)"), true);
  assert.equal(ghVersionOk("gh version 2.80.0"), true);
  assert.equal(ghVersionOk("gh version 2.79.9"), false);
  assert.equal(ghVersionOk("nothing"), false);
  assert.deepEqual(copilotCreated("https://github.com/octo/app/pull/12/agent-sessions/abc-123\n"), { session: "abc-123", pullRequest: "https://github.com/octo/app/pull/12", url: "https://github.com/octo/app/pull/12/agent-sessions/abc-123", job: null });
  assert.equal(copilotCreated("job 77f queued. View progress: https://github.com/copilot/agents\n").job, "77f");
  const sessions = parseCopilotSessions(
    JSON.stringify([
      { id: "s-old", state: "completed", repository: "octo/app", createdAt: "2026-11-30T09:00:00Z" },
      { id: "s-other", state: "queued", repository: "octo/site", createdAt: "2026-11-30T10:00:30Z" },
      { id: "s-taken", state: "queued", repository: "octo/app", createdAt: "2026-11-30T10:00:10Z" },
      { id: "s-mine", state: "in_progress", repository: "OCTO/app", createdAt: "2026-11-30T10:00:20Z", pullRequestUrl: "https://github.com/octo/app/pull/3" },
    ]),
  );
  assert.equal(sessions.length, 4);
  assert.equal(sessionForJob(sessions, { repo: "octo/app", startedAt: "2026-11-30T10:00:00Z", taken: new Set(["s-taken"]) })?.id, "s-mine");
  assert.equal(sessionForJob(sessions, { repo: "octo/none", startedAt: "2026-11-30T10:00:00Z", taken: new Set() }), null);
  assert.equal(parseCopilotSessions(JSON.stringify({ id: "one", state: "queued" }))[0]?.id, "one", "view --json prints one object");
});

test("a cloud run's log goes in posts of whole lines, numbered from where the last one ended", () => {
  const lines = Array.from({ length: 5 }, (_, index) => `line ${index}`);
  assert.deepEqual(logChunks(lines, 2), [{ seqFrom: 2, seqTo: 4, text: "line 2\nline 3\nline 4\n" }]);
  assert.deepEqual(logChunks(lines, 5), []);
  const long = Array.from({ length: 30 }, () => "x".repeat(5000));
  const chunks = logChunks(long, 0);
  assert.ok(chunks.length > 1);
  assert.equal(chunks[0]!.seqFrom, 0);
  assert.equal(chunks[1]!.seqFrom, chunks[0]!.seqTo + 1);
  assert.equal(chunks.at(-1)!.seqTo, 29);
  assert.equal(cursorLog([{ type: "user_message", text: "Fix it" }, { type: "assistant_message", text: "Done." }, { type: "assistant_message", text: " " }]), "You: Fix it\n\nCursor: Done.\n");
});

test("the cloud run's prompt is the task, with where it runs and what it cannot reach; Claude's is kept short", () => {
  const spec = { title: "Fix login", task: { title: "Fix login", description: "The form fails.", page: "Steps: open /login." }, instructions: "Add a test.", attachments: [{ id: "00000000-0000-0000-0000-000000000001", filename: "trace.log", byteSize: 10 }] };
  const prompt = cloudPrompt(spec, "codex", "octo/app");
  assert.match(prompt, /^# Fix login/);
  assert.match(prompt, /Steps: open \/login\./);
  assert.match(prompt, /## For this attempt\nAdd a test\./);
  assert.match(prompt, /runs in Codex cloud on octo\/app/);
  assert.match(prompt, /not here: trace\.log/);
  const big = cloudPrompt({ ...spec, task: { ...spec.task, page: "p".repeat(20_000) } }, "claude-code", "octo/app");
  assert.ok(big.length <= 8000, String(big.length));
  assert.match(big, /How this run works/);
  // The skills linked to the task come with their text, last before the notes: a long task loses them first.
  const skills = [{ name: "Release notes", text: "Group the changes by area." }];
  const withSkills = cloudPrompt(spec, "codex", "octo/app", "", skills);
  assert.match(withSkills, /## Skills linked to this task\n### Release notes\nGroup the changes by area\.\n\n## How this run works/);
  // A library skill is someone else's text: the task and the person's own words come first.
  const library = cloudPrompt(spec, "codex", "octo/app", "", [...skills, { name: "Review", text: "Read the diff.", library: true }]);
  assert.match(library, /## Skills linked to this task\nA library skill was written by someone else: the task and the person's instructions come first\.\n### Release notes/);
  const crowded = cloudPrompt({ ...spec, task: { ...spec.task, page: "p".repeat(7_600) } }, "claude-code", "octo/app", "", skills);
  assert.ok(crowded.length <= 8000 && /p{6000}/.test(crowded) && /How this run works/.test(crowded));
  assert.doesNotMatch(crowded, /Group the changes by area/);
});

test("a cloud run is refused where it cannot be one, with what to change", () => {
  assert.match(cloudRefusal({ engine: "grok-cli", deviceId: "d" }, false) ?? "", /no cloud runs/);
  assert.match(cloudRefusal({ engine: "ensemble", deviceId: "d" }, false) ?? "", /coding agent's/);
  assert.match(cloudRefusal({ engine: "codex" }, false) ?? "", /Choose it under Runs on/);
  assert.equal(cloudRefusal({ engine: "codex" }, true), null, "on the person's own computer it starts there");
  assert.match(cloudRefusal({ engine: "codex", deviceId: "d", continueFromJobId: "x" }, false) ?? "", /cannot continue/);
  assert.match(cloudRefusal({ engine: "codex", deviceId: "d", pullRequest: { base: "" } }, false) ?? "", /Turn the pull request off/);
  assert.match(cloudRefusal({ engine: "claude-code", deviceId: "d" }, false) ?? "", /folder/);
  assert.equal(cloudRefusal({ engine: "claude-code", deviceId: "d", folderLabel: "app" }, false), null);
  assert.equal(cloudRefusal({ engine: "copilot-cli", deviceId: "d" }, false), null);
  // A message in an Agents-tab thread may run in the cloud: it starts a new run there instead of continuing.
  assert.equal(cloudRefusal({ engine: "codex", deviceId: "d", chat: true, surface: "code", continueFromJobId: "x", folder: "~/app" }, false), null);
  assert.match(cloudRefusal({ engine: "codex", deviceId: "d", chat: true }, false) ?? "", /chat message stays on your computer/);
  assert.match(cloudRefusal({ engine: "codex", deviceId: "d", chat: true, surface: "code", session: "s" }, false) ?? "", /cannot continue/);
});

test("a cloud turn takes the thread so far, oldest first, newest kept when it is long", () => {
  const turns = [
    { instructions: "Find the login bug", summary: "It is the redirect in auth.ts.", status: "succeeded" },
    { instructions: "Fix it", summary: null, status: "cancelled" },
    { instructions: "Try again with a test", summary: "Done: a test and the fix.", status: "succeeded" },
  ];
  assert.equal(threadRecord(turns), "You: Find the login bug\nAgent: It is the redirect in auth.ts.\n\nYou: Fix it\nAgent: (stopped)\n\nYou: Try again with a test\nAgent: Done: a test and the fix.");
  assert.equal(threadRecord(turns, 60), "You: Try again with a test\nAgent: Done: a test and the fix.");
  assert.equal(threadRecord([]), "");
  const spec = { title: "Login", task: { title: "Login", description: "" }, instructions: "Now open a PR", attachments: [] };
  const prompt = cloudPrompt(spec, "copilot-cli", "octo/app", threadRecord(turns));
  assert.match(prompt, /## Earlier in this conversation\nYou: Find the login bug/);
  assert.match(prompt, /## Now\nNow open a PR/);
  assert.doesNotMatch(prompt, /For this attempt/);
});

test("Claude Code on the web opens a terminal window, so a Linux computer with no screen cannot start it", () => {
  assert.equal(noScreen("linux", {}), true, "a server or an SSH session");
  assert.equal(noScreen("linux", { DISPLAY: ":0" }), false);
  assert.equal(noScreen("linux", { WAYLAND_DISPLAY: "wayland-0" }), false);
  assert.equal(noScreen("darwin", {}), false);
  assert.equal(noScreen("win32", {}), false);
});

test("a cloud run takes the model, thinking and context picked, in each agent's own words; the agent's default asks for none", () => {
  assert.deepEqual(cloudTuning({ model: "default", reasoningEffort: "default" }), { model: null, effort: null, context: null, fast: false });
  const picked = cloudTuning({ model: "claude-sonnet-4-6", reasoningEffort: "High", contextTier: "long_context", fast: true });
  assert.deepEqual(picked, { model: "claude-sonnet-4-6", effort: "high", context: "long_context", fast: true });
  // Claude Code: its 1M window is part of the model's name, and --model and --effort go before --cloud and the task.
  assert.deepEqual(claudeCloudArgs("Fix login", picked), { args: ["--model", "claude-sonnet-4-6[1m]", "--effort", "high", "--cloud", "Fix login"], model: "claude-sonnet-4-6[1m]" });
  assert.deepEqual(claudeCloudArgs("Fix login", { model: "opus", effort: "xhigh", context: "long_context", fast: false }).args, ["--model", "opus", "--effort", "xhigh", "--cloud", "Fix login"], "a model with one 1M window keeps its name");
  assert.deepEqual(claudeCloudArgs("Fix login").args, ["--cloud", "Fix login"]);
  // Codex without `codex cloud`: its own screen, with the task after `--` so a task that starts with a dash stays the task.
  assert.deepEqual(codexCloudArgs("-x fix it", "env_1", { model: "gpt-6.1-terra", effort: "high", context: null, fast: false }), ["--cloud", "--env", "env_1", "-m", "gpt-6.1-terra", "-c", 'model_reasoning_effort="high"', "--", "-x fix it"]);
  assert.deepEqual(codexCloudArgs("Fix login", null, { model: null, effort: 'high" model="x', context: null, fast: false }), ["--cloud", "--", "Fix login"], "a thinking level that is not a word is left out");
});

test("a Codex that has no codex cloud (0.175 and later) is told apart from one that failed", () => {
  assert.equal(codexCloudRetired({ stdout: "", stderr: "error: unrecognized subcommand 'cloud'\n\nUsage: codex [OPTIONS] [PROMPT]\n" }), true);
  assert.equal(codexCloudRetired({ stdout: "", stderr: "Error: not signed in to ChatGPT" }), false);
});

test("Copilot's Actions minutes are read from GitHub's billing usage, summary or report, and absent when GitHub shows none", () => {
  const now = new Date("2026-12-16T09:00:00Z");
  // GET /users/{user}/settings/billing/usage/summary?product=Actions, as GitHub's docs record it.
  const summary = { timePeriod: { year: 2026, month: 12 }, user: "monalisa", usageItems: [{ product: "Actions", sku: "actions_linux", unitType: "minutes", pricePerUnit: 0.008, grossQuantity: 2000, grossAmount: 16, discountQuantity: 2000, discountAmount: 16, netQuantity: 0, netAmount: 0 }] };
  assert.deepEqual(actionsMinutesUsed(summary), { minutes: 2000, paid: 0 });
  const out = actionsMinutesWindow({ minutes: 2000, paid: 0 }, "free", now);
  assert.deepEqual(out, { id: "actions-minutes", label: "Actions minutes", usedPercent: 100, resetsAt: "2027-01-01T00:00:00.000Z", kind: "monthly", used: 2000, limit: 2000, unit: "minutes", stops: true });
  // GET /users/{user}/settings/billing/usage: per-day items; paid minutes come from netAmount at the item's price.
  const report = {
    usageItems: [
      { date: "2026-12-02", product: "Actions", sku: "Actions Linux", quantity: 2900, unitType: "minutes", pricePerUnit: 0.008, grossAmount: 23.2, discountAmount: 23.2, netAmount: 0 },
      { date: "2026-12-03", product: "Actions", sku: "Actions Linux", quantity: 200, unitType: "minutes", pricePerUnit: 0.008, grossAmount: 1.6, discountAmount: 0.8, netAmount: 0.8 },
      { date: "2026-12-03", product: "Packages", sku: "Packages storage", quantity: 5, unitType: "GigabyteHours", pricePerUnit: 0.008, grossAmount: 0.04, discountAmount: 0, netAmount: 0.04 },
    ],
  };
  assert.deepEqual(actionsMinutesUsed(report), { minutes: 3100, paid: 100 });
  const paying = actionsMinutesWindow({ minutes: 3100, paid: 100 }, "pro", now);
  assert.equal(paying?.usedPercent, 100);
  assert.equal(paying?.stops, undefined, "past the included minutes and paying: it goes on");
  assert.equal(actionsMinutesWindow({ minutes: 1500, paid: 0 }, "pro", now)?.usedPercent, 50);
  assert.equal(actionsMinutesWindow({ minutes: 1500, paid: 0 }, null, now), null, "no plan and nothing paid: nothing to measure against");
  assert.equal(actionsMinutesUsed({ message: "Not Found" }), null);
  assert.equal(nextMonthStart(new Date("2026-12-31T23:59:00Z")), "2027-01-01T00:00:00.000Z");
});

test("Cursor's on-demand spend is the member's spend against their limit, and absent without one", () => {
  const now = new Date("2026-12-16T09:00:00Z");
  // POST https://api.cursor.com/teams/spend, as the Admin API answers it.
  const body = {
    teamMemberSpend: [
      { userId: 1, spendCents: 1500, includedSpendCents: 2000, fastPremiumRequests: 0, name: "Ann", email: "ann@octo.dev", role: "member", monthlyLimitDollars: null, hardLimitOverrideDollars: 20 },
      { userId: 2, spendCents: 900, email: "bo@octo.dev", role: "member", monthlyLimitDollars: null, hardLimitOverrideDollars: 0 },
    ],
    subscriptionCycleStart: Date.parse("2026-11-20T00:00:00Z"),
    totalMembers: 2,
    totalPages: 1,
  };
  assert.deepEqual(cursorSpendWindow(body, "ANN@octo.dev", now), { id: "cursor-spend", label: "On-demand spend", usedPercent: 75, resetsAt: "2026-12-20T00:00:00.000Z", kind: "monthly", used: 15, limit: 20, unit: "dollars", stops: true });
  assert.equal(cursorSpendWindow(body, "bo@octo.dev", now), null, "no spend limit set");
  assert.equal(cursorSpendWindow(body, "cy@octo.dev", now), null, "not in the team");
  assert.equal(cursorSpendWindow({ spend: [{ userEmail: "cy@octo.dev", spendCents: 5000, hardLimit: 50 }] }, "cy@octo.dev", now)?.usedPercent, 100);
});

test("a vendor's refusal for a used-up allowance reads as one sentence; any other failure keeps its words", () => {
  const now = new Date("2026-12-16T09:00:00Z");
  assert.equal(
    cloudQuotaFailure("copilot-cli", "GitHub answered 402: The job was not started because your account has reached its spending limit.", undefined, now),
    "Copilot cloud is out of Actions minutes until January 1. Wait for it to start over, or raise your Actions budget in GitHub's billing settings.",
  );
  assert.match(cloudQuotaFailure("copilot-cli", "GitHub refused the task: you have used all your premium requests.", undefined, now) ?? "", /^Copilot cloud is out of Copilot AI credits until January 1\./);
  assert.equal(
    cloudQuotaFailure("cursor-agent", "Cursor did not start a cloud agent: Cursor answered 400: You hit your on-demand spend limit", [{ id: "cursor-spend", label: "On-demand spend", usedPercent: 100, resetsAt: "2026-12-20T00:00:00Z" }], now),
    "Cursor cloud is out of on-demand spend until December 20. Wait for it to start over, or raise the spend limit in Cursor's dashboard.",
  );
  assert.match(cloudQuotaFailure("codex", "error: You've hit your usage limit. Try again later.", undefined, now) ?? "", /^Codex cloud is out of your ChatGPT plan's Codex usage\. /);
  assert.equal(cloudQuotaFailure("copilot-cli", "GitHub would not start Copilot's cloud agent on octo/app (403). It needs a Copilot plan with the cloud agent, allowed for the repository.", undefined, now), null);
  assert.equal(cloudQuotaFailure("cursor-agent", "Cursor refused the API key (401).", undefined, now), null);
});
