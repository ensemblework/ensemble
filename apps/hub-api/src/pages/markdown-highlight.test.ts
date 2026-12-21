/**
 * Text highlights through everything that turns a page into Markdown and back (agents' page reads and
 * block edits, the bridge, the CLI): the colour survives, other marks inside a highlight survive, the
 * collaborative schema holds the mark, and search text has only the words.
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { PageDocument, PageNode } from "@ensemble/shared-types";

// The page modules load the API config; nothing here connects to a database.
process.env.DATABASE_URL ??= "postgresql://ensemble:unused@127.0.0.1:1/ensemble_desktop";
const { markdownToNodes, pageMarkdown, pageSearchText, pageText } = await import("./markdown.js");
const { pageDoc, pageSchema } = await import("./schema.js");

const lit = (color: string) => ({ type: "highlight", attrs: { color } });
const doc = (...content: PageNode[]): PageDocument => ({ type: "doc", content });
const para = (...content: PageNode[]): PageNode => ({ type: "paragraph", content });

/** Marks in a fixed order, so documents compare whatever order a converter wrote them in. */
function sorted(nodes: PageNode[]): PageNode[] {
  return nodes.map((node) => ({
    ...node,
    ...(node.marks ? { marks: [...node.marks].sort((a, b) => a.type.localeCompare(b.type)) } : {}),
    ...(node.content ? { content: sorted(node.content) } : {}),
  }));
}

/** Each run of text with its marks, for comparing a document after the schema adds its default attributes. */
function runs(nodes: readonly PageNode[] | undefined): string[] {
  return (nodes ?? []).flatMap((node) =>
    node.type === "text" ? [`${node.text}: ${(node.marks ?? []).map((mark) => `${mark.type}${mark.attrs?.color ? `/${String(mark.attrs.color)}` : ""}`).sort().join(" ")}`] : runs(node.content),
  );
}

const PAGE = doc(
  para({ type: "text", text: "Plain, " }, { type: "text", text: "yellow", marks: [lit("yellow")] }, { type: "text", text: " and " }, { type: "text", text: "pink words", marks: [lit("pink")] }, { type: "text", text: "." }),
  { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Green heading", marks: [lit("green")] }] },
  para(
    { type: "text", text: "bold in blue", marks: [{ type: "bold" }, lit("blue")] },
    { type: "text", text: " then " },
    { type: "text", text: "a link", marks: [{ type: "link", attrs: { href: "https://example.com/" } }, lit("yellow")] },
    { type: "text", text: ", " },
    { type: "text", text: "a = b", marks: [lit("yellow")] },
    { type: "text", text: " and " },
    { type: "text", text: "underlined", marks: [{ type: "underline" }, lit("green")] },
  ),
  { type: "bulletList", content: [{ type: "listItem", content: [para({ type: "text", text: "listed", marks: [{ type: "italic" }, lit("pink")] })] }] },
);

test("highlights read back from page Markdown with their colours and the marks inside them", () => {
  const markdown = pageMarkdown(PAGE, "");
  assert.match(markdown, /==yellow==/);
  assert.match(markdown, /<mark data-color="pink">pink words<\/mark>/);
  assert.match(markdown, /<mark data-color="yellow">a = b<\/mark>/, "an equals sign needs the tag form");
  assert.deepEqual(sorted(markdownToNodes(markdown)), sorted(PAGE.content));
  assert.equal(pageMarkdown({ type: "doc", content: markdownToNodes(markdown) }, ""), markdown, "a second round trip changes nothing");
});

test("Markdown an agent writes: ==words==, <mark> with or without a colour, and comparisons that are not highlights", () => {
  const nodes = markdownToNodes('Use ==this==, <mark>that</mark> and <mark data-color="blue">those</mark>; if a==b or x == y, nothing.');
  const marked = nodes[0]!.content!.filter((node) => node.marks?.length).map((node) => [node.text, node.marks![0]!.attrs?.color]);
  assert.deepEqual(marked, [["this", "yellow"], ["that", "yellow"], ["those", "blue"]]);
  assert.equal(nodes[0]!.content!.map((node) => node.text).join(""), "Use this, that and those; if a==b or x == y, nothing.");
  assert.deepEqual(markdownToNodes('<mark data-color="teal">odd</mark>')[0]!.content, [{ type: "text", text: "odd", marks: [lit("yellow")] }], "an unknown colour is yellow");
});

test("the server's page schema holds highlights, and search and agent text have only the words", () => {
  const node = pageDoc(PAGE);
  assert.equal(node.firstChild!.child(1).marks[0]!.type, pageSchema.marks.highlight);
  assert.equal(node.firstChild!.child(1).marks[0]!.attrs.color, "yellow");
  assert.deepEqual(runs(node.toJSON().content), runs(PAGE.content), "the collaborative document keeps every highlight");
  assert.equal(pageSearchText("Notes", PAGE, "").split("\n")[1], "Plain, yellow and pink words.");
  assert.doesNotMatch(pageText(PAGE, ""), /==|<mark/);
});

test("part of a word, and two highlights side by side, still read back as highlights", () => {
  const tricky = doc(
    para({ type: "text", text: "importan", marks: [lit("yellow")] }, { type: "text", text: "t and high" }, { type: "text", text: "light", marks: [lit("yellow")] }, { type: "text", text: " end" }),
    para({ type: "text", text: "ab", marks: [lit("yellow")] }, { type: "text", text: "cd", marks: [{ type: "italic" }, lit("yellow")] }, { type: "text", text: " and " }, { type: "text", text: "x", marks: [lit("green")] }, { type: "text", text: "y", marks: [lit("yellow")] }),
    para({ type: "text", text: "Free", marks: [lit("yellow")] }, { type: "text", text: ", then (" }, { type: "text", text: "quoted", marks: [lit("yellow")] }, { type: "text", text: ")." }),
  );
  const markdown = pageMarkdown(tricky, "");
  assert.doesNotMatch(markdown, /====/, "never two == markers run together");
  assert.match(markdown, /high<mark data-color="yellow">light<\/mark> end/);
  assert.match(markdown, /<mark data-color="yellow">ab<\/mark><mark data-color="yellow">\*cd\*<\/mark>/);
  assert.match(markdown, /<mark data-color="yellow">importan<\/mark>t/);
  assert.match(markdown, /==Free==, then \(==quoted==\)/, "punctuation and the line's edge keep the short form");
  assert.deepEqual(runs(markdownToNodes(markdown)), runs(tricky.content));
  assert.equal(pageMarkdown({ type: "doc", content: markdownToNodes(markdown) }, ""), markdown);
});

test("a highlight of any length reads back, and unclosed markers stay fast", () => {
  const long = "Field notes from the north site. ".repeat(160).trim();
  assert.ok(long.length > 5000);
  const page = doc(
    para({ type: "text", text: long, marks: [lit("yellow")] }),
    para({ type: "text", text: long, marks: [{ type: "bold" }, lit("pink")] }),
  );
  const markdown = pageMarkdown(page, "");
  assert.deepEqual(runs(markdownToNodes(markdown)), runs(page.content));
  const started = performance.now();
  markdownToNodes(`${"<mark>open ".repeat(20_000)} and ${"(==a ".repeat(20_000)}`);
  assert.ok(performance.now() - started < 1500, "thousands of unclosed markers read in linear time");
});

test("a highlight after a web address, and ==words== typed as plain text, read back as they were", () => {
  const page = doc(
    para({ type: "text", text: "See https://example.com/" }, { type: "text", text: "x", marks: [lit("yellow")] }, { type: "text", text: " now" }),
    para({ type: "text", text: "Type ==word== or (==this==) or \\==that== and a == b, x==y" }),
  );
  const markdown = pageMarkdown(page, "");
  assert.match(markdown, /https:\/\/example\.com\/<mark data-color="yellow">x<\/mark> now/);
  const back = markdownToNodes(markdown);
  // A bare web address reads back as a link, as it always has; the highlight after it stays a highlight.
  assert.deepEqual(runs([back[0]!]), ["See : ", "https://example.com/: link", "x: highlight/yellow", " now: "]);
  assert.deepEqual(runs([back[1]!]), runs([page.content[1]!]), "==words== typed as text stays text");
  assert.equal(pageMarkdown({ type: "doc", content: [page.content[1]!] }, ""), pageMarkdown({ type: "doc", content: [back[1]!] }, ""));
});

test("a highlight written inside another one keeps its own colour, and the page takes it", () => {
  const nodes = markdownToNodes('<mark data-color="green">a ==b== c</mark>');
  assert.deepEqual(runs(nodes), ["a : highlight/green", "b: highlight/yellow", " c: highlight/green"]);
  assert.doesNotThrow(() => pageSchema.nodeFromJSON({ type: "doc", content: nodes }).check(), "one highlight per word, as the editor holds them");
});
