import assert from "node:assert/strict";
import test from "node:test";
import { referencedPaths } from "./discover.js";
import { skillFlags } from "./flags.js";
import { parseSkillInput } from "./input.js";
import { parseSkillMd } from "./skill-md.js";
import { parseYamlMap } from "./yaml.js";

/**
 * Skill text comes from any link a person pastes, and the server reads what the browser sends: every
 * reader here must take time linear in its input. Each case is a pattern that once took seconds.
 */
const quick = (label: string, run: () => unknown, ms = 100) => {
  const started = performance.now();
  try {
    run();
  } catch {
    // A refusal is an answer; only the time matters here.
  }
  const took = performance.now() - started;
  assert.ok(took < ms, `${label}: ${Math.round(took)} ms`);
};

const skill = (frontMatter: string) => `---\nname: x\ndescription: d\n${frontMatter}\n---\n\nBody\n`;
const lines = (count: number, line: string) => Array.from({ length: count }, () => line).join("\n");

test("hostile front matter in a 100,000 character SKILL.md is refused or read in well under 100 ms", () => {
  const spaces = skill(`a${" ".repeat(99_900)}x`);
  quick("a key line of spaces", () => parseSkillMd(spaces, "x"));
  const refused = parseSkillMd(spaces, "x");
  assert.equal(refused.ok, false);
  assert.match(refused.ok ? "" : refused.reason, /Its front matter is over 16,384 characters/);
  quick("an unclosed flow list over many lines", () => parseSkillMd(skill(`tools: [\n${lines(15_000, "  a,")}`), "x"));
  quick("an unclosed quote over many lines", () => parseSkillMd(skill(`description: "${lines(15_000, "  word")}`), "x"));
  quick("a first line of spaces", () => parseSkillMd(`---${" ".repeat(99_990)}x\nname: x\n---\n`, "x"));
  const longLine = parseSkillMd(skill(`key: ${"y".repeat(5_000)}`), "x");
  assert.match(longLine.ok ? "" : longLine.reason, /has a line over 4,000 characters \(line 4\)/);
});

test("the YAML reader itself is linear, whatever the caps in front of it", () => {
  quick("a 100,000 character key line", () => parseYamlMap(`a${" ".repeat(99_900)}x`));
  quick("an unclosed flow list of 60,000 characters", () => parseYamlMap(`tools: [\n${lines(15_000, "  a,")}`));
  quick("an unclosed quote of 60,000 characters", () => parseYamlMap(`description: "${lines(10_000, "  word")}`));
  quick("a closed flow list of 60,000 characters", () => assert.equal((parseYamlMap(`tools: [\n${lines(15_000, "  a,")}\n  b]`).map.tools as unknown[]).length, 15_001));
  quick("a closed quote over 10,000 lines", () => assert.equal((parseYamlMap(`description: "${lines(10_000, "  word")}"`).map.description as string).length, 10_000 * 5 - 1));
  quick("a flow list of 20,000 quoted items", () => assert.equal((parseYamlMap(`tools: [${Array.from({ length: 20_000 }, () => '"a"').join(", ")}]`).map.tools as unknown[]).length, 20_000));
  quick("a block scalar header of spaces", () => parseYamlMap(`a: |${" ".repeat(99_000)}x`));
});

test("flags, referenced paths and pasted links take linear time on hostile text", () => {
  quick("a 100,000 letter line", () => skillFlags(`---\nname: x\ndescription: d\n---\n${"a".repeat(100_000)}`));
  quick("Bash( many times", () => skillFlags("Bash(".repeat(20_000)));
  quick("secret-like words", () => skillFlags("A_".repeat(50_000)));
  quick("link openings many times", () => referencedPaths("](".repeat(50_000)));
  quick("a long run of path characters", () => referencedPaths(`${"a".repeat(100_000)} ${"a/".repeat(50_000)}`));
  quick("punctuation runs", () => referencedPaths(`x/${".".repeat(100_000)}y`));
  quick("a long pasted text", () => parseSkillInput(`${"a/".repeat(50_000)}`));
});
