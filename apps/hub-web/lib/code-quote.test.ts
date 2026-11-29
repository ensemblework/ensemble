import assert from "node:assert/strict";
import test from "node:test";
import { addQuote, composeMessage, quoteBlock, quoteLines } from "./code-quote";

test("quoted code reaches the agent as where it is, then the code, in a fence it cannot close, before what was typed", () => {
  const one = { path: "src/checkout/validators.ts", line: 27, endLine: 30, text: "  .refine((a) => ok(a))\n" };
  assert.equal(quoteLines(one), "lines 27-30");
  assert.equal(quoteLines({ line: 4, endLine: 4 }), "line 4");
  assert.equal(quoteBlock(one), "`src/checkout/validators.ts` lines 27-30:\n```ts\n  .refine((a) => ok(a))\n```");
  const fenced = quoteBlock({ path: "README.md", line: 1, endLine: 3, text: "```sh\nnpm test\n```" });
  assert.match(fenced, /^`README\.md` lines 1-3:\n````md\n```sh/, "a longer fence than any inside");
  assert.ok(fenced.endsWith("\n````"));
  assert.equal(composeMessage("  Why reject PO boxes here?  ", [one]), `${quoteBlock(one)}\n\nWhy reject PO boxes here?`);
  assert.equal(composeMessage("Just text", []), "Just text");
  assert.equal(composeMessage("   ", []), "");
});

test("the same lines go in once, the newest last, at most six", () => {
  const at = (line: number) => ({ path: "a.ts", line, endLine: line, text: `line ${line}` });
  let quotes = [at(1), at(2)];
  quotes = addQuote(quotes, at(1));
  assert.deepEqual(quotes.map((row) => row.line), [2, 1]);
  for (let line = 3; line <= 9; line += 1) quotes = addQuote(quotes, at(line));
  assert.deepEqual(quotes.map((row) => row.line), [4, 5, 6, 7, 8, 9]);
});
