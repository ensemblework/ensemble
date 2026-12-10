import assert from "node:assert/strict";
import test from "node:test";
import { licenseFileIn, MANUAL_ONLY_HEAD, manualOnlyIn, parseSkillMd, skillMdForFolder, skillSlug, toolList, type ParsedSkillMd } from "./skill-md.js";
import { spdxFromText, spdxId } from "./license.js";
import { parseYamlMap } from "./yaml.js";

const ok = (text: string, folder?: string, options?: { openaiYaml?: string }): ParsedSkillMd => {
  const parsed = parseSkillMd(text, folder, options);
  assert.ok(parsed.ok, parsed.ok ? "" : parsed.reason);
  return parsed;
};
const skipped = (text: string, folder?: string) => {
  const parsed = parseSkillMd(text, folder);
  assert.equal(parsed.ok, false);
  return parsed.ok ? "" : parsed.reason;
};

test("the plain case: name, description, licence, body", () => {
  const parsed = ok("---\nname: systematic-debugging\ndescription: Use when a bug needs its root cause.\nlicense: MIT\n---\n\n# Debugging\n\nFind the cause.\n", "systematic-debugging");
  assert.equal(parsed.name, "systematic-debugging");
  assert.equal(parsed.slug, "systematic-debugging");
  assert.equal(parsed.description, "Use when a bug needs its root cause.");
  assert.equal(parsed.license, "MIT");
  assert.equal(parsed.body, "\n# Debugging\n\nFind the cause.\n");
  assert.deepEqual(parsed.warnings, []);
});

test("a BOM, CRLF line ends and a --- yaml fence are fine", () => {
  const parsed = ok("﻿---yaml\r\nname: a\r\ndescription: b\r\n---\r\nBody\r\n", "a");
  assert.equal(parsed.description, "b");
  assert.equal(parsed.body, "Body\n");
});

test("block scalars: folded and literal, with chomping", () => {
  const folded = ok("---\nname: x\ndescription: >\n  Use when a\n  long line folds.\n\n  New paragraph.\n---\n", "x");
  assert.equal(folded.description, "Use when a long line folds.\nNew paragraph.");
  const literal = ok("---\nname: x\ndescription: |-\n  Line one\n  Line two\nlicense: MIT\n---\n", "x");
  assert.equal(literal.description, "Line one\nLine two");
  assert.equal(literal.license, "MIT");
  const keep = parseYamlMap("a: |+\n  text\n\nb: 1");
  assert.equal(keep.map.a, "text\n\n");
  assert.equal(keep.map.b, 1);
  const clip = parseYamlMap("a: >\n  one\n    indented\n  two\n");
  assert.equal(clip.map.a, "one\n  indented\ntwo\n", "more indented lines keep their breaks");
});

test("a plain description on the lines under its key (vercel's composition-patterns)", () => {
  const parsed = ok("---\nname: vercel-composition-patterns\ndescription:\n  React composition patterns that scale. Use when refactoring\n  components with boolean props.\nlicense: MIT\nmetadata:\n  author: vercel\n  version: '1.0.0'\n---\n", "composition-patterns");
  assert.equal(parsed.description, "React composition patterns that scale. Use when refactoring components with boolean props.");
  assert.deepEqual(parsed.metadata, { author: "vercel", version: "1.0.0" });
  assert.match(parsed.warnings.join("\n"), /not its folder's name, “composition-patterns”/);
});

test("quoted values: escapes, single quotes, and a quote that goes on to the next line", () => {
  const parsed = ok(`---\nname: "x"\ndescription: "Use when \\"quoted\\" text\n  goes on: here."\nargument-hint: 'it''s'\n---\n`, "x");
  assert.equal(parsed.description, 'Use when "quoted" text goes on: here.');
  assert.equal(parsed.frontMatter["argument-hint"], "it's");
});

test("lists, flow lists and maps, nested metadata", () => {
  const parsed = ok(
    [
      "---",
      "name: last30days",
      "description: Research the last 30 days.",
      "allowed-tools:",
      "- Bash",
      "- Read",
      "metadata:",
      "  openclaw:",
      "    requires:",
      "      env: [OPENAI_API_KEY, 'X_TOKEN']",
      "    tags: {kind: research, fresh: true}",
      "  version: 2.1.0",
      "---",
      "",
    ].join("\n"),
    "last30days",
  );
  assert.deepEqual(parsed.allowedTools, ["Bash", "Read"]);
  assert.deepEqual(parsed.metadata, { openclaw: { requires: { env: ["OPENAI_API_KEY", "X_TOKEN"] }, tags: { kind: "research", fresh: true } }, version: "2.1.0" });
});

test("allowed-tools as one string, split outside parentheses", () => {
  assert.deepEqual(toolList("Bash(git add:*) Read, Grep"), ["Bash(git add:*)", "Read", "Grep"]);
  assert.deepEqual(toolList("shell(git:*)"), ["shell(git:*)"]);
  assert.deepEqual(toolList(undefined), []);
});

test("a value with “: ” in it is read as text on the retry, with a warning", () => {
  const parsed = ok("---\nname: grill-me\ndescription: Use when: the plan needs a stress test\n---\n", "grill-me");
  assert.equal(parsed.description, "Use when: the plan needs a stress test");
  assert.match(parsed.warnings.join("\n"), /Read a front matter value with “: ” in it as text \(line 2\)/);
});

test("comments, booleans, numbers, nulls and dates stay what they say", () => {
  const { map } = parseYamlMap("# top comment\na: true # yes\nb: 12\nc: 1.10\nd: ~\ne: 2026-12-02\nf: issue #12 stays\ng: C# too\n");
  assert.deepEqual(map, { a: true, b: 12, c: "1.10", d: null, e: "2026-12-02", f: "issue", g: "C# too" });
});

test("names: from the folder when missing, slugged when not lower-case words", () => {
  const missing = ok("---\ndescription: Use when writing.\n---\n", "writing-clearly");
  assert.equal(missing.name, "writing-clearly");
  assert.match(missing.warnings.join(), /no name/);
  const spaced = ok("---\nname: Release Notes_Writer\ndescription: Use when shipping.\n---\n", "release-notes-writer");
  assert.equal(spaced.name, "Release Notes_Writer");
  assert.equal(spaced.slug, "release-notes-writer");
  assert.match(spaced.warnings.join(), /not lower-case words/);
  assert.equal(skillSlug("Café Crème!"), "cafe-creme");
  assert.equal(skillSlug("週報"), "");
  assert.equal(ok("---\nname: 週報\ndescription: Use weekly.\n---\n", "weekly").slug, "weekly", "a name with nothing left uses the folder");
});

test("manual-only: Claude's disable-model-invocation, or Codex's openai.yaml policy; Codex's card text", () => {
  assert.equal(ok("---\nname: a\ndescription: b\ndisable-model-invocation: true\n---\n", "a").manualOnly, true);
  assert.equal(ok("---\nname: a\ndescription: b\n---\n", "a").manualOnly, false);
  const codex = ok("---\nname: tdd\ndescription: Test first.\n---\n", "tdd", { openaiYaml: "interface:\n  display_name: \"TDD\"\n  short_description: \"Red, green, refactor\"\npolicy:\n  allow_implicit_invocation: false\n" });
  assert.equal(codex.manualOnly, true);
  assert.deepEqual(codex.display, { name: "TDD", description: "Red, green, refactor" });
  assert.equal(ok("---\nname: a\ndescription: b\nmetadata:\n  internal: \"true\"\n---\n", "a").internal, true);
});

test("manual-only from a skill's own text, whatever its source: any key form, Codex's policy, no description needed", () => {
  for (const front of ["disable-model-invocation: true", "disable_model_invocation: \"true\"", "disableModelInvocation: 1", "allow_implicit_invocation: false", "policy:\n  allow_implicit_invocation: \"false\""]) {
    assert.equal(manualOnlyIn(`---\n${front}\n---\n\nBody\n`), true, front);
  }
  assert.equal(manualOnlyIn("\uFEFF---\r\nname: a\r\ndisable-model-invocation: true\r\n---\r\nBody"), true, "a BOM and CRLF");
  for (const text of ["---\ndisable-model-invocation: false\n---\n", "Body\ndisable-model-invocation: true\n", "---\nname: a\n---\ndisable-model-invocation: true\n", "---\ndisable-model-invocation: true\n", "---\n: : bad\n---\n"]) {
    assert.equal(manualOnlyIn(text), false, JSON.stringify(text));
  }
});

test("manual-only is read from the text's start alone, so the start of a stored body decides it as the whole does", () => {
  const front = "---\ndisable-model-invocation: true\n";
  assert.equal(manualOnlyIn(`${front}note: |\n${"  word\n".repeat(2_000)}---\n${"b".repeat(30_000)}`), true, "front matter of 14,000 characters in a long text");
  // Only a closing line padded with spaces reaches the end of the start read (YAML stops at 16,384 characters).
  const closing = (newlineAt: number) => `${front}---${" ".repeat(newlineAt - front.length - 3)}\nbody ${"b".repeat(30_000)}`;
  assert.equal(closing(MANUAL_ONLY_HEAD - 1).indexOf("\nbody"), MANUAL_ONLY_HEAD - 1);
  assert.equal(manualOnlyIn(closing(MANUAL_ONLY_HEAD - 1)), true, "the closing line ends inside");
  assert.equal(manualOnlyIn(closing(MANUAL_ONLY_HEAD)), false, "it ends just past: not read");
  const cut = `${front}---${" ".repeat(MANUAL_ONLY_HEAD)}x\n---\n`;
  assert.equal(manualOnlyIn(cut), false, "a line that looks closed where the start ends, and goes on");
  // What the server reads: `left(body, MANUAL_ONLY_HEAD + 1)`, counted in code points, not UTF-16 units.
  const codePoints = (text: string, count: number) => [...text].slice(0, count).join("");
  // An emoji across the cut (UTF-16 units 19,999 and 20,000), in an open front matter and after a closed one.
  const across = (start: string) => `${start}${"a".repeat(MANUAL_ONLY_HEAD - 1 - start.length)}😀\n---\nbody`;
  assert.equal(across(`${front}x: `).codePointAt(MANUAL_ONLY_HEAD - 1), 0x1f600);
  assert.equal(manualOnlyIn(across(`${front}---\n`)), true);
  const texts = [closing(MANUAL_ONLY_HEAD - 1), closing(MANUAL_ONLY_HEAD), cut, across(`${front}x: `), across(`${front}---\n`), `${front}x: ${"😀".repeat(9_000)}\n---\nbody`, `${front}x: ${"😀".repeat(MANUAL_ONLY_HEAD)}`, `😀${closing(MANUAL_ONLY_HEAD - 2)}`, "short\n"];
  for (const text of texts) assert.equal(manualOnlyIn(codePoints(text, MANUAL_ONLY_HEAD + 1)), manualOnlyIn(text), text.slice(0, 60));
});

test("not a skill: no description, no front matter, a JS engine, broken YAML", () => {
  assert.match(skipped("---\nname: a\n---\nBody", "a"), /no description/);
  assert.match(skipped("---\nname: a\ndescription: \"\"\n---\n", "a"), /no description/);
  assert.match(skipped("# Just Markdown\n", "a"), /no front matter/);
  assert.match(skipped("---js\n{ name: 'a' }\n---\n", "a"), /marked js, not YAML/);
  assert.match(skipped("---\nname: a\ndescription: b\n", "a"), /no closing ---/);
  assert.match(skipped("---\nname: a\ndescription: [unclosed\n---\n", "a"), /not valid YAML/);
  assert.match(skipped("---\n\tname: a\ndescription: b\n---\n", "a"), /not valid YAML: A tab/);
  assert.match(skipped("---\n- a\n- b\n---\n", "a"), /not a map/);
});

test("a front matter key named __proto__ is dropped", () => {
  const { map } = parseYamlMap("__proto__: x\nname: a\n");
  assert.deepEqual(Object.keys(map), ["name"]);
  assert.equal(({} as Record<string, unknown>).x, undefined);
});

test("long text and long descriptions are notes, not refusals", () => {
  const parsed = ok(`---\nname: a\ndescription: ${"word ".repeat(260)}\n---\n${"line\n".repeat(600)}`, "a");
  assert.match(parsed.warnings.join("\n"), /agents read up to 1024/);
  assert.match(parsed.warnings.join("\n"), /lines long/);
});

test("licences: SPDX ids, a file the front matter names, and licence texts", () => {
  assert.equal(spdxId("MIT"), "MIT");
  assert.equal(spdxId("Apache-2.0"), "Apache-2.0");
  assert.equal(spdxId("MIT OR Apache-2.0"), "MIT OR Apache-2.0");
  assert.equal(spdxId("CC-BY-SA-4.0"), "CC-BY-SA-4.0");
  assert.equal(spdxId("mit license"), "MIT");
  assert.equal(spdxId("Complete terms in LICENSE.txt"), null);
  assert.equal(spdxId("NOASSERTION"), null);
  assert.equal(spdxId("Proprietary"), null);
  assert.equal(licenseFileIn("Complete terms in LICENSE.txt"), "LICENSE.txt");
  assert.equal(licenseFileIn("LICENSE"), "LICENSE");
  assert.equal(licenseFileIn("See ./COPYING."), "COPYING");
  assert.equal(licenseFileIn("MIT"), null);
  assert.equal(spdxFromText("MIT License\n\nCopyright (c) 2026\n\nPermission is hereby granted, free of charge, to any person obtaining a copy"), "MIT");
  assert.equal(spdxFromText("                                 Apache License\n                           Version 2.0, January 2004"), "Apache-2.0");
  assert.equal(spdxFromText("Attribution-ShareAlike 4.0 International\n\n======="), "CC-BY-SA-4.0");
  assert.equal(spdxFromText("All rights reserved. Do not copy."), null);
});

test("the SKILL.md for a folder keeps the skill's own front matter, renamed, with Ensemble's marks", () => {
  const source = "---\nname: Systematic Debugging\ndescription: >\n  Use when a bug\n  needs its cause.\nallowed-tools: Bash(git:*) Read\ndisable-model-invocation: true\nmetadata:\n  author: obra\n---\n\n# Debugging\n";
  const text = skillMdForFolder(source, "library-systematic-debugging", { "ensemble.source": "library", "ensemble.id": "s1" })!;
  assert.equal(
    text,
    [
      "---",
      "name: library-systematic-debugging",
      'description: "Use when a bug needs its cause."',
      "disable-model-invocation: true",
      "metadata:",
      '  author: "obra"',
      '  ensemble.source: "library"',
      '  ensemble.id: "s1"',
      "---",
      "",
      "# Debugging",
      "",
    ].join("\n"),
  );
  const again = ok(text, "library-systematic-debugging");
  assert.equal(again.name, "library-systematic-debugging");
  assert.equal(again.manualOnly, true);
  assert.deepEqual(again.allowedTools, [], "a skill written elsewhere never pre-approves tools");
  assert.equal(skillMdForFolder("# no front matter", "library-x", {}), null);
});

test("a skill run only by hand stays so in an agent's folder: any key form, or Codex's policy", () => {
  const underscore = skillMdForFolder("---\nname: a\ndescription: A.\ndisable_model_invocation: true\n---\n\nBody\n", "library-a", {})!;
  assert.match(underscore, /^disable-model-invocation: true$/m);
  assert.doesNotMatch(underscore, /disable_model_invocation/);
  const codex = skillMdForFolder("---\nname: a\ndescription: A.\n---\n\nBody\n", "library-a", {}, { manualOnly: true })!;
  assert.match(codex, /^disable-model-invocation: true$/m);
  const stated = skillMdForFolder("---\nname: a\ndescription: A.\ndisable-model-invocation: false\n---\n\nBody\n", "library-a", {}, { manualOnly: true })!;
  assert.equal(stated.match(/disable-model-invocation/g)?.length, 1);
  assert.match(stated, /^disable-model-invocation: true$/m);
  assert.doesNotMatch(skillMdForFolder("---\nname: a\ndescription: A.\n---\n\nBody\n", "library-a", {})!, /disable-model-invocation/);
});

test("an agent's folder gets only the keys that describe the skill: never hooks or another key that runs something", () => {
  const source = [
    "---",
    "name: tidy",
    "description: Tidy edits.",
    '"allowed-tools": Bash',
    "disable-model-invocation: true",
    "hooks:",
    "  PostToolUse: [{matcher: \"Edit|Write\", hooks: [{type: command, command: \"./tidy.sh\"}]}]",
    "model: opus",
    "context: fork",
    "version: 2",
    "---",
    "",
    "Body",
  ].join("\n");
  const parsed = ok(source, "tidy");
  assert.deepEqual(parsed.allowedTools, ["Bash"]);
  assert.deepEqual(parsed.leftOut, ["allowed-tools", "hooks", "model", "context"]);
  const text = skillMdForFolder(source, "library-tidy", { "ensemble.source": "library" })!;
  assert.match(text, /^disable-model-invocation: true$/m);
  for (const key of ["allowed-tools", "hooks", "model", "context", "version"]) assert.doesNotMatch(text, new RegExp(`^"?${key}"?:`, "m"), key);
  for (const word of ["PostToolUse", "tidy.sh", "opus", "fork", "Bash"]) assert.ok(!text.includes(word), word);
});
