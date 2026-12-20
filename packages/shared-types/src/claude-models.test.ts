import assert from "node:assert/strict";
import test from "node:test";
import { claudeCodeModels, claudeCodeModelsFrom, claudeLaunch, claudeModel, claudeUpdateNote } from "./claude-models.js";

test("Claude Code lists each model it can run with its own thinking levels and context windows", () => {
  const models = claudeCodeModels("2.1.284");
  assert.equal(models[0]!.id, "default");
  const ids = models.map((row) => row.id);
  assert.ok(ids.includes("claude-opus-5-5") && ids.includes("claude-sonnet-5-5"));
  assert.ok(!ids.includes("claude-haiku-5-5"), "Haiku 5.5 needs 2.1.293");
  const sonnet46 = models.find((row) => row.id === "claude-sonnet-4-6")!;
  assert.deepEqual(sonnet46.efforts, ["low", "medium", "high", "max"]);
  assert.equal(sonnet46.defaultEffort, "high");
  assert.deepEqual(sonnet46.contexts?.map((row) => [row.id, row.tokens]), [["default", 200_000], ["long_context", 1_000_000]]);
  const opus = models.find((row) => row.id === "claude-opus-5-5")!;
  assert.deepEqual(opus.contexts?.map((row) => row.tokens), [1_000_000], "one fixed window");
  assert.equal(opus.defaultEffort, "medium");
  assert.ok(opus.aliases?.includes("opus"));
  assert.equal(claudeModel("opus")?.id, "claude-opus-5-5");
  assert.equal(claudeModel("claude-opus-4-6[1m]")?.id, "claude-opus-4-6");
  assert.equal(claudeUpdateNote("2.1.284"), "Claude Code 2.1.284 cannot run Claude Haiku 5.5. Update it to 2.1.293 or newer (`claude update`).");
  assert.equal(claudeUpdateNote("2.1.304"), null);
});

test("a run passes the model's 1M window as [1m] and each thinking level under Claude Code's own name", () => {
  assert.deepEqual(claudeLaunch({ model: "claude-opus-4-6", effort: "max", context: "long_context" }), { model: "claude-opus-4-6[1m]", effort: "max", notes: [] });
  assert.deepEqual(claudeLaunch({ model: "claude-opus-4-7", effort: "xhigh" }), { model: "claude-opus-4-7", effort: "max", notes: [] }, "4.7 takes Extra high as max");
  const fixed = claudeLaunch({ model: "opus", effort: "xhigh", context: "long_context" });
  assert.equal(fixed.model, "opus");
  assert.equal(fixed.effort, "xhigh");
  assert.match(fixed.notes[0]!, /one context window \(1M\)/);
  const skipped = claudeLaunch({ model: "claude-sonnet-4-6", effort: "xhigh" });
  assert.equal(skipped.effort, null);
  assert.match(skipped.notes[0]!, /does not take thinking/);
  assert.deepEqual(claudeLaunch({ model: "default", effort: "high" }), { model: null, effort: "high", notes: [] });
  assert.deepEqual(claudeLaunch({ model: "claude-haiku-4-5", effort: "default" }), { model: "claude-haiku-4-5", effort: null, notes: [] });
  assert.equal(claudeLaunch({ model: "opus", fast: true }).fast, true, "Opus has fast mode");
  const slow = claudeLaunch({ model: "claude-sonnet-5-5", fast: true });
  assert.equal(slow.fast, undefined);
  assert.match(slow.notes[0]!, /has no fast mode/);
});

test("the models Claude Code lists for the plan come first, with the table's context windows; earlier models follow", () => {
  const models = claudeCodeModelsFrom(
    [
      { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default (recommended)", supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"], supportsEffort: true, supportsFastMode: true },
      { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet", description: "Sonnet 5.5 · Efficient", supportedEffortLevels: ["low", "high"], supportsEffort: true },
    ],
    "2.1.304",
  );
  assert.deepEqual(models.slice(0, 2).map((model) => [model.id, model.label, model.isDefault ?? false, model.fast ?? null, model.efforts, model.contexts?.map((row) => row.tokens)]), [
    ["default", "Default (recommended)", true, "on", ["low", "medium", "high", "xhigh", "max"], [1_000_000]],
    ["sonnet", "Sonnet", false, null, ["low", "high"], [1_000_000]],
  ]);
  assert.deepEqual(models[1]!.aliases, ["claude-sonnet-5-5"]);
  assert.ok(models.some((model) => model.id === "claude-opus-4-6"), "earlier models stay choosable");
  assert.ok(!models.some((model) => model.id === "claude-sonnet-5-5"), "a listed model is not repeated by its full name");
  assert.equal(claudeCodeModelsFrom(null, "2.1.304")[0]!.id, "default", "without a list, the table");
});

// What Claude Code's `initialize` lists through a gateway that maps its aliases with ANTHROPIC_DEFAULT_*_MODEL.
const THROUGH_PROXY = [
  { value: "default", resolvedModel: "claude-opus-5-5[1m]", displayName: "Default (recommended)" },
  { value: "opus", resolvedModel: "claude-opus-5-5[1m]", displayName: "Opus 5.5 (1M context)" },
  { value: "sonnet", resolvedModel: "claude-sonnet-5-5[1m]", displayName: "Sonnet 5.5" },
  { value: "haiku", resolvedModel: "claude-haiku-5-5", displayName: "Haiku 5.5" },
  { value: "fable", resolvedModel: "claude-fable-5-1", displayName: "Fable 5.1" },
];

test("availableModels keeps only the allowed models, without the table's other models", () => {
  const models = claudeCodeModelsFrom(THROUGH_PROXY, "2.1.304", { allowlist: ["claude-sonnet-5-5[1m]", "claude-opus-5-5[1m]"], custom: true });
  assert.deepEqual(models.map((model) => model.id), ["default", "opus", "sonnet"]);
  const firstParty = claudeCodeModelsFrom(THROUGH_PROXY.slice(0, 3), "2.1.304", { allowlist: ["sonnet", "claude-opus-4-8"] });
  assert.deepEqual(firstParty.map((model) => model.id), ["default", "sonnet", "claude-opus-4-8"], "an allowed model Claude Code did not list is added by its name");
  assert.equal(firstParty[2]!.label, "Claude Opus 4.8");
});

test("through a custom endpoint, the endpoint's own list and the named models decide, never the table", () => {
  const offered = claudeCodeModelsFrom(THROUGH_PROXY, "2.1.304", { custom: true, offered: ["claude-opus-5.5", "claude-sonnet-5.5", "gpt-6", "claude-opus-4-8"], configured: [] });
  assert.deepEqual(offered.map((model) => model.id), ["default", "opus", "sonnet", "claude-opus-4-8"], "Haiku and Fable are not offered; other vendors' models are left out");
  const named = claudeCodeModelsFrom(THROUGH_PROXY, "2.1.304", { custom: true, offered: ["claude-opus-5-5"], configured: ["claude-haiku-5-5"] });
  assert.deepEqual(named.map((model) => model.id), ["default", "opus", "haiku"], "a model the person named stays");
  const unanswered = claudeCodeModelsFrom(THROUGH_PROXY.slice(0, 3), "2.1.304", { custom: true });
  assert.deepEqual(unanswered.map((model) => model.id), ["default", "opus", "sonnet"], "without the endpoint's list, Claude Code's own list as it is");
  const nothing = claudeCodeModelsFrom(null, "2.1.304", { custom: true, configured: ["eu.anthropic.claude-opus-5-5-v1:0", "claude-sonnet-5-5[1m]"] });
  assert.deepEqual(nothing.map((model) => [model.id, model.label]), [
    ["default", "Your setup's default"],
    ["eu.anthropic.claude-opus-5-5-v1:0", "eu.anthropic.claude-opus-5-5-v1:0"],
    ["claude-sonnet-5-5[1m]", "Claude Sonnet 5.5 (1M context)"],
  ], "no answer from Claude Code: the named models");
  assert.deepEqual(claudeCodeModelsFrom(null, "2.1.304", { custom: true }).map((model) => model.id), ["default"]);
  assert.ok(claudeCodeModelsFrom(THROUGH_PROXY.slice(0, 1), "2.1.304").some((model) => model.id === "claude-haiku-4-5"), "signed in with Anthropic, the table still follows");
});

test("availableModels matches as Claude Code does: families, version prefixes, full ids, and [] for the default only", () => {
  const signedIn = THROUGH_PROXY.slice(0, 3).map((row) => ({ ...row, resolvedModel: row.resolvedModel.replace("[1m]", "") }));
  const ids = (allowlist: string[], custom = false) => claudeCodeModelsFrom(signedIn, "2.1.304", { allowlist, custom }).map((model) => model.id);
  assert.deepEqual(ids(["claude-sonnet-5"]), ["default", "sonnet"], "a version prefix keeps Sonnet 5.5 and adds no Sonnet 5 of its own (an Anthropic sign-in with a managed list)");
  assert.deepEqual(ids(["claude-sonnet-5"], true), ["default", "sonnet"], "the same through a gateway");
  assert.deepEqual(ids(["sonnet", "opus"]), ["default", "opus", "sonnet"], "families");
  assert.deepEqual(ids(["sonnet", "claude-sonnet-4-6"]), ["default", "claude-sonnet-4-6"], "a specific entry turns its family's wildcard off");
  assert.deepEqual(ids(["claude-opus-5-5-20261101"]), ["default"].concat("claude-opus-5-5-20261101"), "a full id Claude Code did not list is offered by its name");
  assert.deepEqual(ids(["opus[1m]", "anthropic.claude-sonnet-5-5-v1:0"]), ["default", "opus", "sonnet"], "[1m] and a vendor prefix spell the same model");
  assert.deepEqual(ids([]), ["default"], "[] blocks every named model");
  assert.deepEqual(ids(["claude-fable-5"]), ["default", "claude-fable-5"], "Fable is not listed here, so the entry is offered");
});

test("a gateway's own spellings match Claude Code's models, and names that match nothing leave Claude Code's list as it is", () => {
  const listed = THROUGH_PROXY.slice(0, 3);
  const openRouter = claudeCodeModelsFrom(listed, "2.1.304", { custom: true, offered: ["anthropic/claude-opus-5.5", "anthropic/claude-sonnet-5.5", "openai/gpt-6"] });
  assert.deepEqual(openRouter.map((model) => model.id), ["default", "opus", "sonnet"], "anthropic/ prefixes are the same models; nothing raw is added");
  const bedrockStyle = claudeCodeModelsFrom(listed, "2.1.304", { custom: true, offered: ["us.anthropic.claude-sonnet-5-5-v1:0"] });
  assert.deepEqual(bedrockStyle.map((model) => model.id), ["default", "sonnet"]);
  const liteLlm = claudeCodeModelsFrom(listed, "2.1.304", { custom: true, offered: ["team-claude-big", "team-claude-small"] });
  assert.deepEqual(liteLlm.map((model) => model.id), ["default", "opus", "sonnet"], "a gateway's own aliases: Claude Code's list, not raw names");
});
