import assert from "node:assert/strict";
import test from "node:test";
import { looksLikeMarkdown, markdownPlainText, markdownToNodes } from "./page-markdown.js";
import { escapeHighlightText, highlightColor, highlightMarkdown, joinHighlighted, unescapeHighlightText } from "./page-highlight.js";

const text = (value: string, ...marks: string[]) => (marks.length ? { type: "text", text: value, marks: marks.map((type) => ({ type })) } : { type: "text", text: value });

test("Markdown becomes headings, lists, checklists, quotes, code, tables and rules", () => {
  const nodes = markdownToNodes([
    "## Plan",
    "",
    "Ship **Friday** with *care* and `code`, ~~not~~ [docs](https://example.com).",
    "",
    "- one",
    "- two",
    "",
    "1. first",
    "2. second",
    "",
    "- [x] done",
    "- [ ] open",
    "",
    "> quoted",
    "",
    "```ts",
    "let x = 1;",
    "```",
    "",
    "| A | B |",
    "| --- | --- |",
    "| 1 | 2 |",
    "",
    "---",
  ].join("\n"));
  assert.deepEqual(nodes.map((node) => node.type), ["heading", "paragraph", "bulletList", "orderedList", "taskList", "blockquote", "codeBlock", "table", "horizontalRule"]);
  assert.equal(nodes[0]!.attrs?.level, 2);
  assert.deepEqual(nodes[1]!.content, [
    text("Ship "),
    text("Friday", "bold"),
    text(" with "),
    text("care", "italic"),
    text(" and "),
    text("code", "code"),
    text(", "),
    text("not", "strike"),
    text(" "),
    { type: "text", text: "docs", marks: [{ type: "link", attrs: { href: "https://example.com" } }] },
    text("."),
  ]);
  assert.deepEqual(nodes[4]!.content!.map((item) => item.attrs?.checked), [true, false]);
  assert.equal(nodes[6]!.attrs?.language, "ts");
  assert.equal(nodes[7]!.content![0]!.content![0]!.type, "tableHeader");
});

test("underscores inside words stay text", () => {
  assert.deepEqual(markdownToNodes("call my_var_name and __init__ or _this_")[0]!.content, [
    text("call my_var_name and "),
    text("init", "bold"),
    text(" or "),
    text("this", "italic"),
  ]);
});

test("plain prose and a lone link do not read as Markdown; Markdown structure does", () => {
  for (const plain of ["Hello there", "Meet at 3 * 4 pm", "https://example.com/a_b_c", "snake_case_name", "Line one\nLine two"]) {
    assert.equal(looksLikeMarkdown(plain), false, plain);
  }
  for (const markdown of ["# Title", "- item", "1. step", "- [ ] todo", "> quote", "```\ncode\n```", "| a | b |\n| - | - |", "---", "a **bold** word", "use `npm`", "see [docs](https://example.com)", "an *aside* here"]) {
    assert.equal(looksLikeMarkdown(markdown), true, markdown);
  }
});

test("tables without pipes at the ends are tables too, even right after a paragraph", () => {
  const nodes = markdownToNodes(["Papers to read:", "Name | Status", "--- | :-:", "Survey **one** | Promising", "a \\| b |", "", "after"].join("\n"));
  assert.deepEqual(nodes.map((node) => node.type), ["paragraph", "table", "paragraph"]);
  const rows = nodes[1]!.content!;
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0]!.content!.map((cell) => cell.type), ["tableHeader", "tableHeader"]);
  assert.deepEqual(rows[1]!.content![0]!.content![0]!.content, [text("Survey "), text("one", "bold")]);
  assert.deepEqual(rows[2]!.content!.map((cell) => cell.content![0]!.content?.[0]?.text), ["a | b", undefined]);
});

test("a <br> in a table cell is a line break", () => {
  const cell = markdownToNodes("| A |\n| --- |\n| one<br>two |")[0]!.content![1]!.content![0]!;
  assert.deepEqual(cell.content![0]!.content, [text("one"), { type: "hardBreak" }, text("two")]);
});

test("a pipe in prose is not a table without the rule under it", () => {
  assert.deepEqual(markdownToNodes("this | that\nnext line").map((node) => node.type), ["paragraph"]);
  assert.equal(looksLikeMarkdown("this | that"), false);
  assert.equal(looksLikeMarkdown("Name | Status\n--- | ---\nA | done"), true);
});

test("an image line reads as an image: a web address or a file in Files, with its width and alignment", () => {
  assert.deepEqual(markdownToNodes("![Site \\[north\\] photo](ensemble://file/6f1c2d3e-0000-4000-8000-000000000001){width=60% align=left natural=1200x800}"), [
    { type: "image", attrs: { alt: "Site [north] photo", src: null, fileId: "6f1c2d3e-0000-4000-8000-000000000001", width: 60, align: "left", naturalWidth: 1200, naturalHeight: 800 } },
  ]);
  assert.deepEqual(markdownToNodes("![Chart](https://example.com/chart.png){width=250 align=middle}"), [{ type: "image", attrs: { alt: "Chart", src: "https://example.com/chart.png", width: 100 } }]);
  assert.deepEqual(markdownToNodes("![Escaped \\] bracket](https://example.com/a.png)")[0]!.attrs, { alt: "Escaped ] bracket", src: "https://example.com/a.png" });
  assert.equal(markdownToNodes("![x](javascript:alert(1))")[0]!.type, "paragraph", "only web and file addresses are images");
  assert.equal(looksLikeMarkdown("![Photo](ensemble://file/abc)"), true);
});

test("highlights: ==words== and <mark> read as the highlight mark, previews keep only the words", () => {
  assert.deepEqual(markdownToNodes("A ==key== point")[0]!.content, [text("A "), { type: "text", text: "key", marks: [{ type: "highlight", attrs: { color: "yellow" } }] }, text(" point")]);
  assert.deepEqual(markdownToNodes('<mark data-color="pink">**loud**</mark>')[0]!.content, [{ type: "text", text: "loud", marks: [{ type: "bold" }, { type: "highlight", attrs: { color: "pink" } }] }]);
  assert.deepEqual(markdownToNodes("x==y and a == b")[0]!.content, [text("x==y and a == b")], "comparisons are not highlights");
  assert.equal(looksLikeMarkdown("Remember ==this== tomorrow"), true);
  assert.equal(markdownPlainText('Read ==this== and <mark data-color="green">that</mark>.'), "Read this and that.");
  assert.equal(markdownPlainText("**a = b** and x==y==z"), "a = b and x==y==z", "previews follow the reader: bold with = in it, comparisons stay");
  assert.equal(markdownPlainText('high<mark data-color="yellow">light</mark>'), "highlight");
  assert.equal(highlightMarkdown("word", "yellow"), "==word==");
  assert.equal(highlightMarkdown("a = b", "yellow"), '<mark data-color="yellow">a = b</mark>');
  assert.equal(highlightMarkdown("word", "blue"), '<mark data-color="blue">word</mark>');
  assert.equal(highlightColor("#ffff00"), "yellow", "a stored hex or unknown name falls back to yellow");
});

test("highlightMarkdown and joinHighlighted pick == only where it reads back", () => {
  assert.equal(highlightMarkdown("word", "yellow", { before: "t", after: " " }), '<mark data-color="yellow">word</mark>');
  assert.equal(highlightMarkdown("word", "yellow", { before: "(", after: ")" }), "==word==");
  assert.equal(joinHighlighted([{ text: "importan", highlight: "yellow" }, { text: "t" }]), '<mark data-color="yellow">importan</mark>t');
  assert.equal(joinHighlighted([{ text: "ab", highlight: "yellow" }, { text: "*cd*", highlight: "yellow" }]), '<mark data-color="yellow">ab</mark><mark data-color="yellow">*cd*</mark>');
  assert.equal(joinHighlighted([{ text: "a", highlight: "yellow", trail: " " }, { text: "b", highlight: "yellow" }]), "==a== ==b==");
  for (const markdown of ['<mark data-color="yellow">importan</mark>t', "high<mark data-color=\"yellow\">light</mark>"]) {
    assert.ok(markdownToNodes(markdown)[0]!.content!.some((node) => node.marks?.[0]?.type === "highlight"), markdown);
  }
});

test("escapeHighlightText keeps ==words== typed as text from reading as a highlight", () => {
  for (const text of ["==word==", "(==this==)", "\\==that==", "a == b", "x==y==z", "\\\\==two=="]) {
    const escaped = escapeHighlightText(text);
    assert.equal(unescapeHighlightText(escaped), text, text);
    assert.deepEqual(markdownToNodes(escaped)[0]!.content, [{ type: "text", text }], `${text} reads back as plain text`);
  }
  assert.equal(highlightMarkdown("x", "yellow", { before: "/", after: " " }), '<mark data-color="yellow">x</mark>', "never right after a web address's slash");
});
