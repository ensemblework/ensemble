import assert from "node:assert/strict";
import test from "node:test";
import { parseArgs } from "node:util";
import { withPrompt } from "./claude-code.js";

// Claude Code reads `-p` as a flag with no value and the prompt as its operand, as this parser does.
const claude = (args: string[]) =>
  parseArgs({
    args,
    strict: true,
    allowPositionals: true,
    options: { print: { type: "boolean", short: "p" }, "output-format": { type: "string" }, model: { type: "string" }, "mcp-config": { type: "string" } },
  });

test("a prompt that starts with a dash reaches Claude Code as the prompt, not as an option", () => {
  for (const prompt of ["- fix the login bug", "--help me read this", "-p", "plain words"]) {
    const args = withPrompt(["-p", "--output-format", "stream-json", "--mcp-config", "{}", "--model", "opus"], prompt);
    const parsed = claude(args);
    assert.deepEqual(parsed.positionals, [prompt]);
    assert.equal(parsed.values.print, true);
    assert.equal(parsed.values["output-format"], "stream-json");
    assert.equal(parsed.values.model, "opus");
    assert.equal(args.at(-1), prompt, "the prompt is the last argument, after --");
    assert.equal(args.at(-2), "--");
  }
  // Where the prompt sat right after -p, a leading dash made it an unknown option (Claude Code exited with 1).
  assert.throws(() => claude(["-p", "--help me read this", "--output-format", "stream-json"]));
});
