import assert from "node:assert/strict";
import test from "node:test";
import type { SubscriptionAgent } from "@ensemble/shared-types";
import {
  bareTitle,
  childRoleOf,
  childState,
  childTitle,
  DelegateInput,
  teamClosedAt,
  findRole,
  inputProblem,
  isTeamLeadTurn,
  MessageRoleInput,
  parseFindings,
  roleTargetProblem,
  runOutcome,
  teamContextOf,
  TeamInput,
  teamPacket,
  teamSpecOf,
  teamSlotsFull,
  teamWaitingOf,
  WAITING_MAX,
  wakeDecision,
  wakeMessage,
  defaultHow,
  type ChildThread,
  type LeadTurn,
  type TeamRole,
} from "./orchestration.js";

const role = (over: Partial<TeamRole> = {}): TeamRole => ({ id: "r1", slug: "builder", name: "Builder", summary: "Writes the code.", instructions: "", mode: "prefer", canEdit: true, agent: null, model: null, effort: null, backup: null, skills: [], ...over });
const lead = (over: Record<string, unknown> = {}) => ({ chat: true, surface: "code", teamRoles: { lead: null, roles: [role()] }, ...over });
const turn = (id: string, status: string, reports: string[] | null = null): LeadTurn => ({ id, status, wake: reports ? { reports, round: 1 } : null });
const child = (taskId: string, ...runs: Array<[string, string]>): ChildThread => ({ taskId, runs: runs.map(([id, status]) => ({ id, status })) });

test("a lead turn is a Code tab turn with a resolved team and no role of its own; a child never leads", () => {
  assert.equal(isTeamLeadTurn(lead()), true);
  assert.equal(isTeamLeadTurn(lead({ surface: undefined })), false, "a chat turn outside the Code tab");
  assert.equal(isTeamLeadTurn(lead({ teamRoles: { lead: null, roles: [] } })), false, "a team with no role to hand work to");
  assert.equal(isTeamLeadTurn(lead({ role: { id: "r1", slug: "builder", name: "Builder", leadTaskId: "t1" } })), false, "children get no team tools (depth 1)");
  assert.equal(isTeamLeadTurn({ chat: true, surface: "code" }), false);
  assert.equal(childRoleOf({ role: { id: "r1", slug: "builder", name: "Builder", leadTaskId: "t1" } })?.isolation, "shared");
});

test("a role is found by its slug, its name in any case or its id", () => {
  const roles = [role(), role({ id: "r2", slug: "reviewer", name: "Code Reviewer" })];
  assert.equal(findRole(roles, "builder")?.id, "r1");
  assert.equal(findRole(roles, "code reviewer")?.id, "r2");
  assert.equal(findRole(roles, "`reviewer`")?.id, "r2");
  assert.equal(findRole(roles, "r2")?.id, "r2");
  assert.equal(findRole(roles, "publisher"), null);
});

test("tool inputs: delegate needs a role and a task; isolation defaults to shared; plan statuses are read leniently", () => {
  assert.deepEqual(DelegateInput.parse({ role: "builder", task: "Add retries." }), { role: "builder", task: "Add retries.", isolation: "shared" });
  const missing = DelegateInput.safeParse({ role: "builder" });
  assert.equal(missing.success, false);
  assert.match(inputProblem(missing.error!), /task/);
  assert.equal(DelegateInput.safeParse({ role: "builder", task: "x", isolation: "cloud" }).success, false);
  assert.equal(MessageRoleInput.safeParse({ id: "not-an-id", message: "Fix it." }).success, false);
  const plan = TeamInput.parse({ plan: [{ title: "Build", roles: ["Builder"], status: "in progress" }, { title: "Review", status: "Completed" }, { title: "Ship" }] }).plan!;
  assert.deepEqual(plan.map((step) => step.status), ["doing", "done", "todo"]);
  assert.equal(TeamInput.safeParse({ plan: [{ title: "Build", status: "someday" }] }).success, false);
});

test("a role whose agent or model is not on that computer is refused with the reason, never swapped", () => {
  const agents: SubscriptionAgent[] = [
    { id: "copilot-cli", via: "cli", version: "1", signedIn: true, models: [{ id: "gpt-6.1-terra", label: "GPT-6.1 Terra" }, { id: "mai-code-2", label: "MAI Code 2" }], checkedAt: "now" },
    { id: "codex", via: "cli", version: "1", signedIn: false, models: [], checkedAt: "now" },
  ];
  const computer = "Studio Mac";
  assert.equal(roleTargetProblem({ role: role(), agents, computer }), null, "same as the lead");
  assert.equal(roleTargetProblem({ role: role({ agent: "copilot-cli", model: "mai-code-2" }), agents, computer }), null);
  assert.equal(roleTargetProblem({ role: role({ agent: "copilot-cli", model: "copilot::gpt-6.1-terra" }), agents, computer }), null);
  assert.match(roleTargetProblem({ role: role({ agent: "copilot-cli", model: "gpt-9" }), agents, computer })!, /does not offer/);
  assert.match(roleTargetProblem({ role: role({ agent: "codex" }), agents, computer })!, /not signed in on Studio Mac/);
  assert.match(roleTargetProblem({ role: role({ agent: "claude-code" }), agents, computer })!, /not set up on Studio Mac/);
  assert.match(roleTargetProblem({ role: role({ agent: "claude-code" }), agents, engines: ["codex"], computer })!, /cannot run/);
});

test("at most four children of one lead take a slot; more wait, other leads' children do not count", () => {
  const of = (lead: string, id: string) => ({ id, context: { role: { id: "r1", slug: "builder", name: "Builder", leadTaskId: lead } } });
  const running = ["a", "b", "c", "d"].map((id) => of("L1", id));
  assert.equal(teamSlotsFull(of("L1", "e"), running.slice(0, 3)), false);
  assert.equal(teamSlotsFull(of("L1", "e"), running), true);
  assert.equal(teamSlotsFull(of("L2", "e"), running), false);
  assert.equal(teamSlotsFull({ id: "x", context: {} }, running), false, "a run outside a team");
});

test("wake: nothing while the lead or any child works; one wake with every child's newest report once all settle", () => {
  const turns = [turn("p1", "succeeded")];
  assert.deepEqual(wakeDecision({ turns: [turn("p1", "running")], children: [child("c1", ["j1", "succeeded"])] }), { kind: "wait", reason: "lead" });
  assert.deepEqual(wakeDecision({ turns, children: [child("c1", ["j1", "succeeded"]), child("c2", ["j2", "running"])] }), { kind: "wait", reason: "children" });
  assert.deepEqual(wakeDecision({ turns, children: [child("c1", ["j1", "succeeded"]), child("c2", ["j2", "failed"])] }), {
    kind: "wake",
    round: 1,
    reports: [
      { taskId: "c1", jobId: "j1", covers: ["j1"] },
      { taskId: "c2", jobId: "j2", covers: ["j2"] },
    ],
  });
});

test("wake: reports already delivered are not sent again; a child's earlier runs are covered by its newest", () => {
  const children = [child("c1", ["j1", "succeeded"], ["j3", "succeeded"]), child("c2", ["j2", "succeeded"])];
  const turns = [turn("p1", "succeeded"), turn("w1", "succeeded", ["j1", "j2"])];
  assert.deepEqual(wakeDecision({ turns, children }), { kind: "wake", round: 2, reports: [{ taskId: "c1", jobId: "j3", covers: ["j3"] }] });
  assert.deepEqual(wakeDecision({ turns: [...turns, turn("w2", "succeeded", ["j3"])], children }), { kind: "none" });
  const interrupted = [child("c1", ["j1", "interrupted"], ["j2", "succeeded"])];
  assert.deepEqual(wakeDecision({ turns: [turn("p1", "succeeded")], children: interrupted }), { kind: "wake", round: 1, reports: [{ taskId: "c1", jobId: "j2", covers: ["j1", "j2"] }] });
});

test("wake: a round the person stopped wakes no one, nor does a lead the person stopped", () => {
  assert.deepEqual(wakeDecision({ turns: [turn("p1", "succeeded")], children: [child("c1", ["j1", "cancelled"])] }), { kind: "none" });
  assert.deepEqual(wakeDecision({ turns: [turn("p1", "cancelled")], children: [child("c1", ["j1", "succeeded"])] }), { kind: "none" });
  // A stopped role's report still goes with the next round that has one.
  const decision = wakeDecision({ turns: [turn("p1", "succeeded")], children: [child("c1", ["j1", "cancelled"]), child("c2", ["j2", "succeeded"])] });
  assert.equal(decision.kind, "wake");
});

test("wake: after the cap of wakes since the person's last message the team stops; a new message starts the count again", () => {
  const wakes = Array.from({ length: 3 }, (_, index) => turn(`w${index}`, "succeeded", [`old${index}`]));
  const children = [child("c1", ["j9", "succeeded"])];
  assert.deepEqual(wakeDecision({ turns: [turn("p1", "succeeded"), ...wakes], children, cap: 3 }), { kind: "cap", wakes: 3 });
  assert.equal(wakeDecision({ turns: [turn("p1", "succeeded"), ...wakes, turn("p2", "succeeded")], children, cap: 3 }).kind, "wake");
});

test("findings come from severity headings or labels, ranked, with their file and line", () => {
  const report = [
    "I reviewed the retry wrapper.",
    "",
    "## Critical",
    "- Retries never stop on a 4xx (lib/api.ts:42)",
    "",
    "**Important (2):**",
    "1. `lib/retry.ts:10` the backoff ignores Retry-After",
    "2. No test for the jitter",
    "",
    "Minor: none",
    "- [minor] src/util/time.ts:7: rename `ms` to `delayMs`",
    "Overall the change is close.",
    "- This list item is not a finding.",
  ].join("\n");
  assert.deepEqual(parseFindings(report), [
    { severity: "critical", text: "Retries never stop on a 4xx", file: "lib/api.ts", line: 42 },
    { severity: "important", text: "the backoff ignores Retry-After", file: "lib/retry.ts", line: 10 },
    { severity: "important", text: "No test for the jitter" },
    { severity: "minor", text: "rename `ms` to `delayMs`", file: "src/util/time.ts", line: 7 },
  ]);
  assert.deepEqual(parseFindings("- **Important:** missing await in app/page.tsx:3\n- Critical: SQL built from input (db.py:88)"), [
    { severity: "critical", text: "SQL built from input", file: "db.py", line: 88 },
    { severity: "important", text: "missing await in", file: "app/page.tsx", line: 3 },
  ]);
  // Links as agents write them in their replies.
  assert.deepEqual(parseFindings("Important: [src/text.js:17](src/text.js#L17) discards a complete word.\n- Minor: [lib/a.ts](lib/a.ts#L4) name it `limit`"), [
    { severity: "important", text: "discards a complete word.", file: "src/text.js", line: 17 },
    { severity: "minor", text: "name it `limit`", file: "lib/a.ts", line: 4 },
  ]);
  assert.deepEqual(parseFindings("All good. Minor changes to the layout were made."), [], "a sentence is not a finding");
  assert.deepEqual(parseFindings("Done: added retries and tests."), []);
});

test("a wake's message names each role, its outcome and findings, and stays within a turn's size", () => {
  const text = wakeMessage({
    owner: "Mira",
    round: 2,
    entries: [
      { taskId: "c1", role: "Builder", runsOn: "GitHub Copilot · mai-code-2", outcome: "done", text: "Added retries.", findings: [] },
      { taskId: "c2", role: "Reviewer", runsOn: "GitHub Copilot · gpt-6.1-terra", outcome: "done", text: "x".repeat(20_000), findings: [{ severity: "critical", text: "loops" }] },
    ],
  });
  assert.match(text, /^Ensemble: your team finished round 2\./);
  assert.match(text, /Builder \(thread c1, GitHub Copilot · mai-code-2\): done\.\nAdded retries\./);
  assert.match(text, /Findings: 1 critical, 0 important, 0 minor\./);
  assert.match(text, /ensemble_message_role/);
  assert.ok(text.length <= 7800, String(text.length));
  assert.doesNotMatch(text, /—|--/);
});

test("a wake names a worktree role's branch and tells the lead to integrate it itself, one branch at a time; a shared folder's does not", () => {
  const entries = [
    { taskId: "c1", role: "Builder", runsOn: "Codex", outcome: "done", text: "Added retries.", findings: [], branch: "team/builder-c1" },
    { taskId: "c2", role: "Reviewer", runsOn: "Codex", outcome: "done", text: "Looks right.", findings: [] },
  ];
  const text = wakeMessage({ owner: "Mira", round: 1, entries });
  assert.match(text, /Builder \(thread c1, Codex\): done\.\nIts work is on the branch team\/builder-c1, in its own worktree\.\nAdded retries\./);
  assert.doesNotMatch(text, /Reviewer \(thread c2, Codex\): done\.\nIts work/);
  assert.match(text, /merge its branch with a merge commit, one branch at a time, and run the checks after each/);
  assert.match(text, /If a merge conflicts, abort it, send the step back to that role with ensemble_message_role/);
  assert.doesNotMatch(text, /—|--/);
  const shared = wakeMessage({ owner: "Mira", round: 1, entries: [entries[1]!] });
  assert.doesNotMatch(shared, /Integrate the roles/);
  assert.match(defaultHow("Mira")[0]!, /Integrate the roles' worktree branches yourself/);
});

test("a child's state, outcome and title", () => {
  assert.equal(childState(null, false), "queued");
  assert.equal(childState({ status: "claimed", startedAt: null }, false), "queued");
  assert.equal(childState({ status: "running", startedAt: new Date() }, false), "running");
  assert.equal(childState({ status: "running", startedAt: new Date() }, true), "needs_you");
  assert.equal(childState({ status: "succeeded", startedAt: new Date() }, false), "done");
  assert.equal(childState({ status: "cancelled", startedAt: null }, false), "stopped");
  assert.equal(childState({ status: "interrupted", startedAt: null }, false), "failed");
  assert.equal(runOutcome({ status: "succeeded", report: { outcome: "fail" } }), "fail");
  assert.equal(runOutcome({ status: "cancelled" }), "stopped");
  assert.equal(childTitle("Builder", "Retry wrapper"), "Builder · Retry wrapper");
  assert.equal(bareTitle("Builder", "Builder · Retry wrapper"), "Retry wrapper");
  assert.equal(bareTitle("Builder", "Other"), "Other");
});

test("a claim carries a turn's team, and the computer keeps it on its own copy of the job", () => {
  const leadContext = lead({ teamWake: { reports: ["j1"], round: 2 } });
  const spec = teamSpecOf(leadContext)!;
  assert.deepEqual(Object.keys(spec).sort(), ["roles", "wake"]);
  assert.deepEqual(teamContextOf(spec), { teamRoles: leadContext.teamRoles, teamWake: { reports: ["j1"], round: 2 } });
  const child = { chat: true, surface: "code", role: { id: "r1", slug: "builder", name: "Builder", leadTaskId: "t1", worktree: { name: "team-a-b", branch: "team/builder-b" } }, teamStep: true };
  const childSpec = teamSpecOf(child)!;
  assert.equal(childSpec.roles, undefined, "a child carries its role, never a team");
  const kept = teamContextOf(childSpec);
  assert.equal(isTeamLeadTurn({ chat: true, surface: "code", ...kept }), false);
  assert.equal(childRoleOf(kept)?.worktree?.branch, "team/builder-b");
  assert.equal(kept.teamStep, true);
  assert.equal(teamSpecOf({ chat: true }), null);
  assert.deepEqual(teamContextOf({ role: { name: "no id" } }), {}, "a team this computer cannot read is left out");
});

test("a claim's waiting roles are read row by row: a row this computer cannot read drops alone, and the team stays", () => {
  const leadContext = lead();
  const roles = teamSpecOf(leadContext)!.roles;
  const row = (over: Record<string, unknown> = {}) => ({ role: "Builder", thread: "t-1", kind: "permission", text: "Install the packages (npm install)", ...over });
  const newer = { roles, waiting: [row(), row({ kind: "form" }), row({ thread: "t-2", text: "x".repeat(900) }), row({ role: "Reviewer", thread: "t-3", kind: "question", text: "Which table?" })] };
  const kept = teamContextOf(newer);
  assert.deepEqual(kept.teamRoles, leadContext.teamRoles, "the roles stay");
  assert.deepEqual(teamWaitingOf(kept).map((one) => one.thread), ["t-1", "t-3"]);
  assert.deepEqual(teamContextOf({ roles, waiting: "not a list" }), { teamRoles: leadContext.teamRoles });
  const many = teamContextOf({ roles, waiting: Array.from({ length: 20 }, (_, index) => row({ thread: `t-${index}` })) });
  assert.equal(teamWaitingOf(many).length, WAITING_MAX);
  assert.equal(teamWaitingOf({ teamWaiting: [row(), { role: "Builder" }] }).length, 1, "the job's own copy reads the same way");
  const child = { role: { id: "r1", slug: "builder", name: "Builder", leadTaskId: "t1" }, waiting: [row()] };
  assert.equal(teamContextOf(child).teamWaiting, undefined, "a role's own turn never keeps them");
});

test("the lead's catalog lists each role it hands work to; its own role's instructions say how to run the team", () => {
  const snapshot = { lead: role({ id: "o", slug: "orchestrator", name: "Orchestrator", instructions: "Build, then review in parallel.\nShip last." }), roles: [role({ agent: "copilot-cli", model: "mai-code-2" }), role({ id: "r2", slug: "reviewer", name: "Reviewer", canEdit: false, mode: "always" })] };
  const packet = teamPacket(snapshot, "Mira");
  assert.equal(packet.roles.length, 2);
  assert.match(packet.roles[0]!, /^- Builder \(`builder`\): Writes the code\. Runs on: Copilot · mai-code-2\. Mode: prefer\./);
  assert.match(packet.roles[1]!, /Runs on: same as you\. Mode: always\. Read only\./);
  assert.deepEqual(packet.how, ["Your own role is Orchestrator. How Mira wants you to run the team:", "Build, then review in parallel.", "Ship last."]);
  const plain = teamPacket({ ...snapshot, lead: null }, "Mira");
  assert.match(plain.how[0]!, /^How to run the work: plan the steps[\s\S]*after five rounds[\s\S]*when Mira asks/);
});

test("findings: prose that only starts with a severity word, counts and empty severities are no findings", () => {
  const report = [
    "High-level summary: the wrapper is fine.",
    "Low-risk change overall.",
    "- Minor-version bump of lodash in package.json:12",
    "Critical: 0",
    "Important: 1",
    "- src/a.ts:3 retries a 400",
    "Minor: 0",
    "Critical: none found",
    "- Critical: none",
    "Major - lib/b.ts:9 drops the last chunk",
  ].join("\n");
  assert.deepEqual(parseFindings(report), [
    { severity: "important", text: "retries a 400", file: "src/a.ts", line: 3 },
    { severity: "important", text: "drops the last chunk", file: "lib/b.ts", line: 9 },
  ]);
  assert.deepEqual(parseFindings("[High] auth.ts:4 token in the log\n**Low**: rename x"), [
    { severity: "important", text: "token in the log", file: "auth.ts", line: 4 },
    { severity: "minor", text: "rename x" },
  ], "high and low count in brackets and bold");
});

test("findings: a fenced findings block of JSON lines is read first and alone", () => {
  const report = [
    "Reviewed. Critical: something said in prose.",
    "```findings",
    '{"severity": "important", "file": "src/api.ts", "line": 42, "text": "Retries an answer of 400."}',
    '{"severity": "minor", "text": "Name the constant."}',
    "not json",
    '{"severity": "urgent", "text": "unknown severity"}',
    "```",
  ].join("\n");
  assert.deepEqual(parseFindings(report), [
    { severity: "important", text: "Retries an answer of 400.", file: "src/api.ts", line: 42 },
    { severity: "minor", text: "Name the constant." },
  ]);
  assert.deepEqual(parseFindings("All good.\n```findings\n```"), [], "an empty block: none");
});

test("findings: the last block counts, so a quoted earlier round is not read; the prompt's example is a form, never a finding", () => {
  const rounds = [
    "Round 1 said:",
    "```findings",
    '{"severity": "critical", "file": "old.ts", "line": 1, "text": "Fixed since."}',
    "```",
    "This round:",
    "```findings",
    '{"severity": "minor", "text": "Name the constant."}',
    "```",
  ];
  assert.deepEqual(parseFindings(rounds.join("\n")), [{ severity: "minor", text: "Name the constant." }]);
  // A last block that never closes is the role's own, cut short: an earlier, quoted block never stands in for it.
  const cut = ["Round 1 said:", ...rounds.slice(1, 4), "This round:", "```findings", '{"severity": "minor", "text": "Name the constant."}'];
  assert.deepEqual(parseFindings(cut.join("\n")), [], "an unclosed own block is not an old round's");
  assert.deepEqual(parseFindings([...rounds, "```findings", '{"severity": "critical", "text": "a block that never closes"}'].join("\n")), []);
  // What follows its opening is still read by the text rules.
  assert.deepEqual(parseFindings([...cut.slice(0, 5), "```findings", "- Important: src/api.ts:42 retries an answer of 400"].join("\n")), [{ severity: "important", text: "retries an answer of 400", file: "src/api.ts", line: 42 }]);
  // The worker contract's example (code/15-role) copied as it is: no finding.
  assert.deepEqual(parseFindings('Done.\n```findings\n{"severity": "<severity>", "file": "<path>", "line": <line number>, "text": "<the finding>"}\n```'), []);
});

test("findings: reading a report takes time linear in its length, whatever it quotes", () => {
  // Each case takes a few milliseconds (about 20 for a megabyte); a pattern that backtracks takes seconds on these inputs.
  // The bound sits far from both, so a loaded machine or CI does not fail it.
  const timed = (label: string, text: string) => {
    const started = performance.now();
    parseFindings(text);
    const ms = performance.now() - started;
    assert.ok(ms < 500, `${label}: ${ms.toFixed(1)} ms`);
  };
  timed("a severity, 100k spaces and a stray character", `Critical${" ".repeat(100_000)}x`);
  timed("a heading, 70 tabs and a dash", `## Important${"\t".repeat(70)}-`);
  timed("a heading, 10k mixed whitespace and a word", `**Minor (2)**${" \t".repeat(5000)}:x`);
  timed("a 20 kB run of path characters", `- Critical: ${"a".repeat(20_000)}`);
  timed("a 20 kB path of dots", `- Critical: ${"a.".repeat(10_000)}b`);
  timed("50k open brackets", `- Important: ${"[".repeat(50_000)}`);
  timed("link openers that never close", `- Important: ${"[a](".repeat(12_000)}`);
  timed("dashes around a word", `- Minor: ${"- ".repeat(25_000)}x${" -".repeat(25_000)}`);
  timed("many fence openers", "```findings\n".repeat(30_000));
  timed("a megabyte of findings", "- Critical: lib/a.ts:1 x\n".repeat(50_000));
  // Still read as before.
  assert.deepEqual(parseFindings(`## Important${"\t".repeat(70)}\n- lib/a.ts:3 retries a 400`), [{ severity: "important", text: "retries a 400", file: "lib/a.ts", line: 3 }]);
  assert.deepEqual(parseFindings(`- Critical:${" ".repeat(5000)}( lib/b.ts:9 ) drops the last chunk`), [{ severity: "critical", text: "drops the last chunk", file: "lib/b.ts", line: 9 }]);
});

test("wake: the person's stop, or a message with the team off, closes every run made before it", () => {
  const t = (minutes: number) => new Date(Date.UTC(2026, 11, 3, 10, minutes));
  const turns: LeadTurn[] = [{ id: "p1", status: "succeeded", wake: null, team: true, createdAt: t(0) }];
  const children: ChildThread[] = [
    { taskId: "a", runs: [{ id: "a1", status: "succeeded", createdAt: t(1) }] },
    { taskId: "b", runs: [{ id: "b1", status: "cancelled", createdAt: t(1) }] },
  ];
  // Stop team after A finished, B stopped: the round wakes no one, not now and not after the person's next message.
  assert.deepEqual(wakeDecision({ turns, children, stops: [t(5)] }), { kind: "none" });
  const later = [...turns, { id: "p2", status: "succeeded", wake: null, team: true, createdAt: t(9) }];
  assert.deepEqual(wakeDecision({ turns: later, children, stops: [t(5)] }), { kind: "none" });
  // A run still at work from before the stop holds nothing up either.
  const running: ChildThread[] = [{ taskId: "c", runs: [{ id: "c1", status: "running", createdAt: t(1) }] }];
  assert.deepEqual(wakeDecision({ turns: later, children: running, stops: [t(5)] }), { kind: "none" });
  // Only a step the lead hands out again after it wakes the lead.
  const again: ChildThread[] = [...children, { taskId: "a", runs: [{ id: "a2", status: "succeeded", createdAt: t(10) }] }];
  assert.equal(wakeDecision({ turns: later, children: again, stops: [t(5)] }).kind, "wake");
  // A message with the team off closes the round too; a message with it on does not.
  const off = [...turns, { id: "p2", status: "succeeded", wake: null, team: false, createdAt: t(9) }];
  assert.deepEqual(wakeDecision({ turns: off, children }), { kind: "none" });
  assert.equal(teamClosedAt({ turns: off })?.toISOString(), t(9).toISOString());
  assert.equal(teamClosedAt({ turns: later }), null);
  // Runs older than the turns read are not this round's.
  assert.deepEqual(wakeDecision({ turns, children, since: t(2) }), { kind: "none" });
});

test("a role's thinking level must be one its model takes", () => {
  const agents: SubscriptionAgent[] = [{ id: "copilot-cli", via: "cli", version: "1", signedIn: true, models: [{ id: "mai-code-2", label: "MAI Code 2", efforts: ["low", "medium", "high"] }, { id: "gpt-6.1-terra", label: "Terra" }], efforts: ["low", "medium"], checkedAt: "now" }];
  assert.equal(roleTargetProblem({ role: role({ agent: "copilot-cli", model: "mai-code-2", effort: "high" }), agents, computer: "Studio" }), null);
  assert.match(roleTargetProblem({ role: role({ agent: "copilot-cli", model: "mai-code-2", effort: "xhigh" }), agents, computer: "Studio" })!, /at xhigh effort, which Copilot on Studio does not take for it \(it takes low, medium, high\)/);
  assert.match(roleTargetProblem({ role: role({ agent: "copilot-cli", model: "gpt-6.1-terra", effort: "high" }), agents, computer: "Studio" })!, /it takes low, medium/, "the agent's own levels when the model lists none");
  assert.equal(roleTargetProblem({ role: role({ agent: "copilot-cli", model: "gpt-6.1-terra", effort: "default" }), agents, computer: "Studio" }), null);
});
