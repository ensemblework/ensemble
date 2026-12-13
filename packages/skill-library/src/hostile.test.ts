import assert from "node:assert/strict";
import test from "node:test";
import { referencedPaths } from "./discover.js";
import { skillFlags } from "./flags.js";
import { parseSkillInput } from "./input.js";
import { parseSkillMd } from "./skill-md.js";
import { FLOW_DEPTH_MAX, parseYamlMap, YAML_WARNINGS_MAX } from "./yaml.js";

/**
 * Skill text comes from any link a person pastes, and the server reads what the browser sends: every
 * reader here must take time linear in its input. Each case is a pattern that once took seconds, and
 * reads in a few milliseconds now. The budget is far above that so a loaded runner does not fail it,
 * and each case keeps its fastest of three runs, so one pause for garbage collection or another process
 * does not count.
 */
const BUDGET_MS = 250;
const quick = (label: string, run: () => unknown) => {
  let fastest = Infinity;
  for (let round = 0; round < 3 && fastest >= BUDGET_MS / 5; round += 1) {
    const started = performance.now();
    try {
      run();
    } catch {
      // A refusal is an answer; only the time matters here.
    }
    fastest = Math.min(fastest, performance.now() - started);
  }
  assert.ok(fastest < BUDGET_MS, `${label}: ${Math.round(fastest)} ms`);
};

const skill = (frontMatter: string) => `---\nname: x\ndescription: d\n${frontMatter}\n---\n\nBody\n`;
const lines = (count: number, line: string) => Array.from({ length: count }, () => line).join("\n");
/** `line` repeated to just under `max` characters. */
const fill = (line: string, max: number) => lines(Math.floor(max / (line.length + 1)), line);
/** Front matter that fits the 16,384 character cap with `name` and `description` before it. */
const AT_CAP = 16_300;

test("hostile front matter in a 100,000 character SKILL.md is refused or read in linear time", () => {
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
  quick("a quoted value over lines whose first has a run of spaces inside", () => assert.equal(parseYamlMap(`d: "a${" ".repeat(99_000)}b\n  c"`).map.d, `a${" ".repeat(99_000)}b c`));
});

test("flags, referenced paths and pasted links take linear time on hostile text", () => {
  quick("a 100,000 letter line", () => skillFlags(`---\nname: x\ndescription: d\n---\n${"a".repeat(100_000)}`));
  quick("Bash( many times", () => skillFlags("Bash(".repeat(20_000)));
  quick("secret-like words", () => skillFlags("A_".repeat(50_000)));
  quick("load-time command openings many times", () => skillFlags(" !`a".repeat(25_000)));
  quick("an unclosed load-time command", () => skillFlags(lines(25, ` !\`${"a".repeat(3_990)}`)));
  quick("link openings many times", () => referencedPaths("](".repeat(50_000)));
  quick("a long run of path characters", () => referencedPaths(`${"a".repeat(100_000)} ${"a/".repeat(50_000)}`));
  quick("punctuation runs", () => referencedPaths(`x/${".".repeat(100_000)}y`));
  quick("a long pasted text", () => parseSkillInput(`${"a/".repeat(50_000)}`));
});

test("lines that each warn, filled to the cap, read in linear time with at most 50 warnings and a count of the rest", () => {
  const inputs: Array<[string, string]> = [
    ["a: @", fill("a: @", AT_CAP)],
    ["- @", `list:\n${fill("- @", AT_CAP)}`],
    ["a: b: c", fill("a: b: c", AT_CAP)],
    ["a key set again on every line", fill("a: b", AT_CAP)],
  ];
  for (const [label, frontMatter] of inputs) {
    const text = skill(frontMatter);
    assert.ok(text.length < 16_384 + 40, label);
    quick(`${label} to the 16,384 character cap`, () => parseSkillMd(text, "x"));
    const read = parseSkillMd(text, "x");
    assert.ok(read.ok, label);
    assert.ok(read.warnings.length <= YAML_WARNINGS_MAX + 1, `${label}: ${read.warnings.length} warnings`);
  }
  const read = parseSkillMd(skill(fill("a: @", AT_CAP)), "x");
  assert.match(read.warnings.at(-1)!, /^And [\d,]+ more front matter warnings\.$/);
  assert.equal(new Set(read.warnings).size, read.warnings.length, "each warning once");
  for (const [label, text] of [
    ["a: @", fill("a: @", 100_000)],
    ["- @", `list:\n${fill("- @", 100_000)}`],
    ["a: b: c", fill("a: b: c", 100_000)],
  ]) {
    quick(`${label} over 100,000 characters`, () => parseYamlMap(text!));
    assert.ok(parseYamlMap(text!).warnings.length <= YAML_WARNINGS_MAX + 1);
  }
});

test("a quoted value folded over 50,000 lines (100,000 characters) reads in linear time", () => {
  const folded = Array.from({ length: 50_000 }, () => "a").join("\n");
  quick("double-quoted", () => assert.equal((parseYamlMap(`d: "${folded}"`).map.d as string).length, 99_999));
  quick("single-quoted", () => assert.equal((parseYamlMap(`d: '${folded}'`).map.d as string).length, 99_999));
  const atCap = skill(`about: "${Array.from({ length: 8_000 }, () => "a").join("\n")}"`);
  quick("double-quoted to the cap", () => assert.ok(parseSkillMd(atCap, "x").ok));
  assert.deepEqual(parseYamlMap('d: "a\n  b\n\n  c\n"').map, { d: "a b\nc\n" }, "folding keeps its rules");
});

test("flow lists nested 8,100 deep are refused with a clear reason, not a stack overflow", () => {
  const open = lines(3, "[".repeat(2_700)).replace(/\n/g, "\n  ");
  const close = lines(3, "]".repeat(2_700)).replace(/\n/g, "\n  ");
  const text = skill(`tools: ${open}\n  ${close}`);
  assert.ok(text.length < 16_384 + 40);
  quick("8,100 nested [", () => parseSkillMd(text, "x"));
  const refused = parseSkillMd(text, "x");
  assert.equal(refused.ok, false);
  assert.match(refused.ok ? "" : refused.reason, new RegExp(`not valid YAML: Lists and maps in \\[ \\] or \\{ \\} are nested over ${FLOW_DEPTH_MAX} deep`));
  assert.throws(() => parseYamlMap(`t: ${"[".repeat(100_000)}${"]".repeat(100_000)}`), /nested over 64 deep/);
  assert.throws(() => parseYamlMap(`t: ${"{a: ".repeat(65)}b${"}".repeat(65)}`), /nested over 64 deep/);
  assert.equal(JSON.stringify(parseYamlMap(`t: ${"[".repeat(FLOW_DEPTH_MAX)}${"]".repeat(FLOW_DEPTH_MAX)}`).map.t).length, FLOW_DEPTH_MAX * 2, "64 deep is read");
  quick("a value after 25,000 lines that are a tag alone", () => assert.equal(parseYamlMap(`a:\n${lines(25_000, " !x")}\n y`).map.a, "y"));
});
