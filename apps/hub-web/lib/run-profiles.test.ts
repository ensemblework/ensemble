import assert from "node:assert/strict";
import test from "node:test";
import { agentFields, canAddProfile, defaultProfile, differs, profileAgent, profileChoices, profileFields, profileSummary, quickProfile, removeProfile, upsertProfile } from "./run-profiles";

const quick = quickProfile({ defaultExecution: "sandbox", sandboxNetwork: false });

test("Quick is the default until a profile is saved: Review only, no git limits, no approval per commit", () => {
  assert.equal(quick.network, false);
  assert.deepEqual([quick.mode, quick.delivery, quick.askBeforePublish], ["review", "push", false]);
  assert.deepEqual(profileChoices([], quick), [quick]);
  assert.equal(defaultProfile(undefined, null, quick).id, "quick");
});

test("Quick follows Sandbox by default, which is in beta and off unless turned on", () => {
  assert.equal(quick.sandbox, true, "turned on in Settings");
  assert.equal(quickProfile(undefined).sandbox, false);
  assert.equal(quickProfile({}).sandbox, false);
  assert.equal(quickProfile({ defaultExecution: "native" }).sandbox, false);
});

test("the marked default wins, else the first saved profile", () => {
  const careful = { ...quick, id: "a", name: "Careful", mode: "ask" as const };
  const away = { ...quick, id: "b", name: "Away", mode: "unattended" as const };
  assert.equal(defaultProfile([careful, away], "b", quick).name, "Away");
  assert.equal(defaultProfile([careful, away], "gone", quick).name, "Careful");
});

test("at most three profiles; updating one keeps its place", () => {
  let list = upsertProfile([], { ...quick, id: "a", name: "One" });
  list = upsertProfile(list, { ...quick, id: "b", name: "Two" });
  list = upsertProfile(list, { ...quick, id: "c", name: "Three" });
  assert.equal(canAddProfile(list), false);
  assert.throws(() => upsertProfile(list, { ...quick, id: "d", name: "Four" }), /at most 3/);
  list = upsertProfile(list, { ...quick, id: "b", name: "Renamed" });
  assert.deepEqual(list.map((row) => row.name), ["One", "Renamed", "Three"]);
  assert.deepEqual(removeProfile(list, "a").map((row) => row.id), ["b", "c"]);
});

test("a changed field marks the form as modified", () => {
  const fields = profileFields(quick);
  assert.equal(differs(quick, fields), false);
  assert.equal(differs(quick, { ...fields, mode: "ask" }), true);
  assert.equal(differs(quick, { ...fields, maxMinutes: 30 }), true);
});

test("a cloud profile without a computer is unchanged by the computer Assign picks to start it; one with a computer is not", () => {
  const cloud = { ...quick, engine: "codex" as const, target: "cloud" as const, deviceId: null };
  assert.equal(differs(cloud, { ...profileFields(cloud), deviceId: "studio" }), false);
  assert.equal(differs({ ...cloud, deviceId: "studio" }, { ...profileFields(cloud), deviceId: "laptop" }), true);
  assert.equal(differs(quick, { ...profileFields(quick), deviceId: "studio" }), true);
});

test("a folder place is saved, compared by value and carried by Quick assign; checkout and an older profile are equivalent", () => {
  const place = { kind: "folder" as const, label: "live-test", path: "/work/live-test" };
  const profile = { ...quick, deviceId: "studio", place };
  assert.deepEqual(upsertProfile([], profile)[0]?.place, place);
  assert.equal(differs(profile, { ...profileFields(profile), place: { ...place } }), false);
  assert.equal(differs(profile, { ...profileFields(profile), place: { kind: "checkout" } }), true);
  assert.equal(differs(quick, { ...profileFields(quick), place: { kind: "checkout" } }), false);
  assert.deepEqual(quickAssignInput("task", profile).place, place);
  assert.match(profileSummary(profile, "Studio"), /live-test on Studio$/);
});

test("the summary names who does the work, the mode and git permission", () => {
  assert.equal(profileSummary(quick), "Matches the task · Review only · no git limits");
  assert.equal(profileSummary({ ...quick, mode: "ask", askBeforePublish: true }), "Matches the task · Ask · no git limits (asks before each commit)");
  assert.equal(profileSummary({ ...quick, mode: "unattended", delivery: "commit" }), "Matches the task · Run unattended · may commit, no push");
  assert.equal(profileSummary({ ...quick, model: "openai::gpt-6-luna" }), "gpt-6-luna · Review only · no git limits");
});

test("the agent picker's choice and a profile's fields map both ways", () => {
  assert.equal(profileAgent(quick), null, "no model named: the task's tier picks");
  const copilot = { provider: "copilot-cli", model: "gpt-5.6-luna", effort: "high", context: "long_context" as const };
  assert.deepEqual(agentFields(copilot), { engine: "copilot-cli", model: "gpt-5.6-luna", effort: "high", context: "long_context", fast: undefined });
  assert.deepEqual(profileAgent({ ...quick, ...agentFields(copilot) }), copilot);
  const included = { provider: "ensemble", model: "gemini-3.5-flash", effort: "low" };
  assert.deepEqual(agentFields(included), { engine: "ensemble", model: "ensemble::gemini-3.5-flash", effort: "low", context: undefined, fast: undefined });
  assert.deepEqual(profileAgent({ ...quick, ...agentFields(included) }), included);
  assert.deepEqual(agentFields(null), { engine: "ensemble", model: "", effort: "default", context: undefined, fast: undefined });
});

import { quickAssignInput, quickAssignTask } from "./quick-assign.js";

test("Quick assign blocks unavailable saved places before sending a run, and otherwise sends that place", async () => {
  const profile = { ...quick, deviceId: "studio", place: { kind: "folder" as const, label: "live-test" } };
  let computers = [{ id: "studio", name: "Studio", online: true, folders: ["live-test"] }];
  const assigned: Array<Record<string, unknown>> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const body = path.endsWith("/api/settings") ? { settings: { runProfiles: [profile], defaultRunProfileId: profile.id } } : path.endsWith("/api/devices") ? { devices: computers, serverRunner: true } : { jobId: "job" };
    if (path.endsWith("/api/agent/assign")) assigned.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  try {
    await quickAssignTask("task");
    assert.deepEqual(assigned[0]?.place, profile.place);
    computers = [{ ...computers[0]!, online: false }];
    await assert.rejects(() => quickAssignTask("task"), /Studio is offline/);
    computers = [{ ...computers[0]!, online: true, folders: [] }];
    await assert.rejects(() => quickAssignTask("task"), /no longer shares/);
    computers = [];
    await assert.rejects(() => quickAssignTask("task"), /no longer paired/);
    assert.equal(assigned.length, 1, "no fallback run on the server");
  } finally { globalThis.fetch = realFetch; }
});

test("quick assignment preserves the default profile's permissions and exact provider", () => {
  const input = quickAssignInput("task-12345678", { ...quick, id: "careful", name: "Careful", branchMode: "new", deviceId: "studio", model: "anthropic::claude-sonnet-5-5", effort: "high", mode: "review", delivery: "local", askBeforePublish: true, useCredentials: false, network: false, sandbox: true, maxMinutes: 12 });
  assert.equal(input.provider, "anthropic");
  assert.equal(input.model, "claude-sonnet-5-5");
  assert.equal(input.deviceId, "studio");
  assert.equal(input.mode, "review");
  assert.equal(input.delivery, "local");
  assert.equal(input.network, false);
  assert.equal(input.sandbox, true);
  assert.equal(input.reasoningEffort, "high");
  assert.equal(input.maxMinutes, 12);
  assert.match(input.branch ?? "", /^ensemble\/task-/);
});

test("subscription engines keep their model string and their own thinking level, never an API provider", () => {
  const input = quickAssignInput("task", { ...quick, engine: "claude-code", model: "sonnet", effort: "high" });
  assert.equal(input.engine, "claude-code");
  assert.equal(input.model, "sonnet");
  assert.equal(input.provider, undefined);
  assert.equal(input.reasoningEffort, "high", "Claude Code checks it against the model's own levels when it runs");
});

import type { SubscriptionAgent } from "@ensemble/shared-types";
import { claudeFallback, computerRuns, engineAssign, engineModel, fitEngineChoice } from "./engine-models.js";

const copilot: SubscriptionAgent = {
  id: "copilot-cli",
  via: "cli",
  version: "1.0.40",
  signedIn: true,
  account: "mira-chen",
  checkedAt: "2026-10-20T09:00:00.000Z",
  models: [
    { id: "auto", label: "Auto" },
    { id: "gpt-5.6-luna", label: "GPT-5.6 Luna", isDefault: true, efforts: ["none", "low", "medium", "high", "xhigh", "max"], defaultEffort: "medium", contexts: [{ id: "default", label: "200K (standard)", tokens: 200000 }, { id: "long_context", label: "922K (long context)", tokens: 922000 }], vision: true, cost: "low cost", description: "OpenAI" },
    { id: "claude-haiku-4.5", label: "Claude Haiku 4.5", contexts: [{ id: "default", label: "136K", tokens: 136000 }], cost: "0.33× premium requests", description: "Anthropic" },
  ],
};

test("GitHub Copilot offers each model's own thinking levels and context windows, and sends only those", () => {
  const luna = engineModel(copilot, "");
  assert.equal(luna.model?.id, "gpt-5.6-luna", "Copilot default is the model the agent marks default");
  assert.deepEqual(luna.efforts, ["none", "low", "medium", "high", "xhigh", "max"]);
  assert.equal(luna.defaultEffort, "medium");
  assert.deepEqual(luna.contexts.map((row) => row.id), ["default", "long_context"]);
  const haiku = engineModel(copilot, "claude-haiku-4.5");
  assert.deepEqual([haiku.efforts, haiku.contexts], [[], []], "one fixed size and no thinking setting: nothing to choose");
  assert.deepEqual(fitEngineChoice(haiku, "high", "long_context"), { effort: "default", context: undefined }, "switching to Haiku drops what it lacks");
  assert.deepEqual(fitEngineChoice(luna, "xhigh", "long_context"), { effort: "xhigh", context: "long_context" });

  assert.deepEqual(engineAssign("copilot-cli", { model: "gpt-5.6-luna", effort: "xhigh", context: "long_context" }, engineModel(copilot, "gpt-5.6-luna")), { engine: "copilot-cli", model: "gpt-5.6-luna", reasoningEffort: "xhigh", contextTier: "long_context" });
  assert.deepEqual(engineAssign("copilot-cli", { model: "gpt-5.6-luna", effort: "default" }, luna), { engine: "copilot-cli", model: "gpt-5.6-luna", contextTier: "default" });
  assert.deepEqual(engineAssign("copilot-cli", { model: "claude-haiku-4.5", effort: "high", context: "long_context" }, haiku), { engine: "copilot-cli", model: "claude-haiku-4.5" });
  assert.deepEqual(engineAssign("codex", { model: "gpt-6-luna", effort: "high", context: "long_context" }), { engine: "codex", model: "gpt-6-luna", reasoningEffort: "high" }, "Codex takes its own thinking level and has one window");

  assert.equal(computerRuns("copilot-cli", { engines: ["claude-code", "codex", "cursor-agent", "copilot-cli"] }), true);
  assert.equal(computerRuns("copilot-cli", {}), false, "a runtime without the engines list predates Copilot");
  assert.equal(computerRuns("codex", {}), true);
});

test("Claude Code offers each model's own thinking levels and its 1M window, and finds a model by its alias", () => {
  const claude = claudeFallback();
  const opus = engineModel(claude, "opus");
  assert.equal(opus.model?.id, "claude-opus-5-5", "`opus` is the newest Opus");
  assert.deepEqual(opus.efforts, ["low", "medium", "high", "xhigh", "max"]);
  assert.equal(opus.defaultEffort, "medium");
  assert.deepEqual(opus.contexts, [], "a fixed 1M window: nothing to choose");
  const sonnet = engineModel(claude, "claude-sonnet-4-6");
  assert.deepEqual(sonnet.contexts.map((row) => row.label), ["200K", "1M"]);
  assert.deepEqual(fitEngineChoice(sonnet, "xhigh", "long_context"), { effort: "default", context: "long_context" }, "Sonnet 4.6 has no Extra high");
  assert.deepEqual(engineAssign("claude-code", { model: "claude-sonnet-4-6", effort: "max", context: "long_context" }, sonnet), { engine: "claude-code", model: "claude-sonnet-4-6", reasoningEffort: "max", contextTier: "long_context" });
});

test("a Copilot profile keeps its model, thinking level and context window", () => {
  const profile = { ...quick, id: "copilot", name: "Copilot", engine: "copilot-cli" as const, model: "gpt-5.6-luna", effort: "high" as const, context: "long_context" as const };
  const input = quickAssignInput("task", profile);
  assert.deepEqual([input.engine, input.model, input.reasoningEffort, input.contextTier, input.provider], ["copilot-cli", "gpt-5.6-luna", "high", "long_context", undefined]);
  assert.equal(profileSummary(profile), "GitHub Copilot · Review only · no git limits");
  const fields = profileFields(profile);
  assert.equal(differs(profile, { ...fields, context: undefined }), true);
  assert.equal(differs({ ...profile, context: "default" }, { ...fields, context: undefined }), false, "unset and Standard are the same window");
});

import { pullRequestNotices, pullRequestProblem, runPullRequest, runPullRequestLabel } from "./pull-request.js";

test("a profile that ends in a pull request says where it goes and what happens after, keeps it in Quick assign, and counts as a change", () => {
  const pr = { ...quick, id: "pr", name: "PR", mode: "ask" as const, askBeforePublish: true, delivery: "local" as const, network: false, pullRequest: { base: "testing", merge: "ask" as const } };
  assert.equal(profileSummary(pr), "Matches the task · Ask · may commit (asks before each commit) · PR → testing (ask to merge)");
  assert.match(profileSummary({ ...pr, pullRequest: { base: "testing", merge: "auto" } }), /PR → testing \(merge when checks pass\)$/);
  assert.match(profileSummary({ ...pr, pullRequest: { base: "staging", merge: "never" } }), /PR → staging \(left open\)$/);
  assert.match(profileSummary({ ...pr, pullRequest: { base: "", merge: "ask" } }), /PR → default branch \(ask to merge\)$/);
  const input = quickAssignInput("task", pr);
  assert.deepEqual([input.pullRequest, input.delivery, input.network], [{ base: "testing", merge: "ask" }, "commit", true]);
  assert.equal(quickAssignInput("task", quick).pullRequest, undefined);
  const fields = profileFields(pr);
  assert.equal(differs(pr, { ...fields, pullRequest: { base: "testing", merge: "ask" } }), false, "the same plan in a new object is no change");
  assert.equal(differs(pr, { ...fields, pullRequest: { base: "testing", merge: "auto" } }), true);
  assert.equal(differs(pr, { ...fields, pullRequest: null }), true);
});

test("pull request notices: any base git accepts (empty: the default branch), a too-old computer, a repository to clone, a branch into itself", () => {
  const capabilities = { pullRequests: 2, folders: [{ label: "notes", kind: "folder" }] };
  const check = { computer: "Studio Mac", capabilities, place: "folder" as const, repo: "", base: "main", branch: "" };
  assert.deepEqual(pullRequestNotices(check), { tooOld: null, place: null, base: null, branch: null }, "main, from a folder worked in place");
  assert.equal(pullRequestNotices({ ...check, base: "" }).base, null);
  assert.equal(pullRequestNotices({ ...check, base: "bad..name" }).base, "“bad..name” is not a branch name git accepts.");
  assert.equal(pullRequestNotices({ ...check, capabilities: {} }).tooOld, "Ensemble on Studio Mac is too old to open pull requests. Update it there (`ensemble update`), then assign.");
  assert.ok(pullRequestNotices({ ...check, capabilities: { pullRequests: 1 } }).tooOld, "0.4.10 and 0.4.11 open pull requests only into their own list");
  assert.equal(pullRequestNotices({ ...check, computer: null, place: "fresh" }).place, "A pull request needs a repository. Give its GitHub address.");
  assert.equal(pullRequestNotices({ ...check, branch: "main" }).branch, "A pull request cannot come from main into itself. Name another branch for the run.");
  assert.equal(pullRequestNotices({ ...check, base: "", branch: "main" }).branch, null);
  assert.deepEqual(pullRequestProblem(pullRequestNotices({ ...check, place: "fresh", branch: "main" })), { text: "A pull request needs a repository. Give its GitHub address, or pick a folder Studio Mac shares.", field: "place" });
  assert.deepEqual(pullRequestProblem(pullRequestNotices({ ...check, branch: "main" }))?.field, "branch");
});

test("a run's pull request comes from its latest event, else its summary, and only from github.com", () => {
  const summary = "Fixed the flaky test.\nOpened and merged pull request #12 from live-test/a into testing: https://github.com/fieldnote/app/pull/12";
  const fromSummary = runPullRequest({ summary });
  assert.deepEqual(fromSummary, { url: "https://github.com/fieldnote/app/pull/12", number: 12, head: "live-test/a", base: "testing", state: "merged" });
  assert.equal(runPullRequestLabel(fromSummary!), "Pull request #12 (merged into testing)");
  const open = runPullRequest({ summary: "Opened pull request #7 from a into testing: https://github.com/fieldnote/app/pull/7\nLeft open: you did not approve the merge." });
  assert.equal(runPullRequestLabel(open!), "Pull request #7 (open, into testing)");
  assert.equal(runPullRequest({ summary: "Opened pull request #7 from a into testing: https://evil.example/pull/7" }), null);
  const events = [
    { kind: "pull_request", data: { url: "https://github.com/fieldnote/app/pull/12", number: 12, base: "testing", head: "a", state: "open" } },
    { kind: "pull_request", data: { url: "https://github.com/fieldnote/app/pull/12", number: 12, base: "testing", head: "a", state: "merged" } },
  ];
  assert.equal(runPullRequest({ summary: "", events })?.state, "merged");
  assert.equal(runPullRequest({ summary: null, events: [] }), null);
});
