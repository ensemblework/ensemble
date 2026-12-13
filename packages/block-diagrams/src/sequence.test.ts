import assert from "node:assert/strict";
import test from "node:test";
import { applyDiagramEdits } from "./refine.js";
import { explainDiagram } from "./explain.js";
import { layoutDiagram } from "./layout.js";
import { FOCAL_PAINT } from "./look.js";
import { looksLikeMermaid, toMermaid } from "./mermaid.js";
import { diagramModelSchema, type SequenceChart } from "./model.js";
import { parseDiagram } from "./parse.js";
import { patchDiagram } from "./patch.js";
import { printDiagram } from "./print.js";
import { sequenceGeometry } from "./sequence.js";
import { renderDiagramSvg } from "./svg.js";

const REFRESH = `type sequence
title Token refresh

actor user "Customer"
participant app "App"
participant api "API" focal
participant idp "Identity provider" external

edge user > app : "open items"
edge app > api : "GET /items"
edge api --> app : "401"
alt "token expired" {
  edge app > idp : "refresh"
  edge idp --> app : "new token"
} else "other error" {
  edge app --> user : "sign in again"
}
loop "every page" {
  edge app > api : "GET /items?page"
}
edge app > app : "cache"
edge app ~~> api : "usage event"
activate user
deactivate user

footer "One refresh, then retry"
`;

test("a sequence text parses into lifelines and ordered steps, and prints back the same", () => {
  const parsed = parseDiagram(REFRESH);
  assert.deepEqual(parsed.diagnostics, []);
  const { model } = parsed;
  assert.equal(model.meta.type, "sequence");
  assert.deepEqual(Object.keys(model.nodes), []);
  const chart = model.chart as SequenceChart;
  assert.deepEqual(chart.participants.map((person) => person.id), ["user", "app", "api", "idp"]);
  assert.equal(chart.participants[0]!.actor, true);
  assert.equal(chart.participants[2]!.role, "focal");
  assert.equal(chart.participants[3]!.role, "external");
  const messages = chart.steps.filter((step) => step.kind === "message");
  assert.deepEqual(messages.map((step) => step.style), ["call", "call", "reply", "call", "reply", "reply", "call", "call", "async"]);
  assert.deepEqual(chart.steps.filter((step) => step.kind !== "message").map((step) => step.kind), ["frame", "else", "end", "frame", "end", "activate", "deactivate"]);
  assert.equal(printDiagram(model), REFRESH);
  assert.deepEqual(diagramModelSchema.parse(JSON.parse(JSON.stringify(model))), model);
});

test("message words, other arrows and short forms read the same", () => {
  const text = 'type sequence\nparticipant a "A"\nparticipant b "B"\na->>b: plain words\nb-->>a : "done"\na -) b : "fire"\nedge a > b : "ok" reply\nedge a > b : "later" async\nb->a\n';
  const parsed = parseDiagram(text);
  assert.deepEqual(parsed.diagnostics, []);
  const steps = (parsed.model.chart as SequenceChart).steps;
  assert.deepEqual(
    steps.map((step) => (step.kind === "message" ? [step.from, step.to, step.label, step.style] : step.kind)),
    [["a", "b", "plain words", "call"], ["b", "a", "done", "reply"], ["a", "b", "fire", "async"], ["a", "b", "ok", "reply"], ["a", "b", "later", "async"], ["b", "a", "", "call"]],
  );
});

test("mistakes are named and the rest still draws", () => {
  const parsed = parseDiagram('type sequence\nparticipant a "A"\na > ghost : "hi"\nelse\n}\nopt "x" {\n  a > a : "think"\nwhat is this\n');
  const messages = parsed.diagnostics.map((item) => `${item.line} ${item.severity}`);
  assert.deepEqual(messages, ["3 warning", "4 error", "5 error", "8 error", "6 warning"]);
  assert.deepEqual((parsed.model.chart as SequenceChart).participants.map((person) => person.id), ["a", "ghost"]);
  assert.equal((parsed.model.chart as SequenceChart).steps.at(-1)!.kind, "end");
});

test("budgets warn past five lifelines, twelve messages, two focal lifelines and two alt branches", () => {
  const people = Array.from({ length: 6 }, (_, at) => `participant p${at} "P${at}"${at < 3 ? " focal" : ""}`).join("\n");
  const messages = Array.from({ length: 13 }, (_, at) => `p0 > p${(at % 5) + 1} : "m${at}"`).join("\n");
  const warnings = parseDiagram(`type sequence\n${people}\n${messages}\nalt "a" {\np0 > p1\n} else "b" {\np0 > p1\n} else "c" {\np0 > p1\n}\n`).diagnostics.map((item) => item.message);
  assert.ok(warnings.some((message) => /up to 12 messages/.test(message)));
  assert.ok(warnings.some((message) => /up to 5 lifelines; this one has 6/.test(message)));
  assert.ok(warnings.some((message) => /3 lifelines are focal/.test(message)));
  assert.ok(warnings.some((message) => /two branches/.test(message)));
});

test("layout keeps the written order, opens a bar on each call and closes it on the reply", () => {
  const geometry = sequenceGeometry(parseDiagram(REFRESH).model.chart as SequenceChart);
  const x = geometry.heads.map((item) => item.center);
  assert.deepEqual([...x].sort((a, b) => a - b), x, "lifelines left to right as written");
  const ys = geometry.messages.map((message) => message.points[0]!.y);
  assert.deepEqual([...ys].sort((a, b) => a - b), ys, "messages top to bottom as written");
  // The label of a message between neighbours fits between them.
  assert.ok(x[2]! - x[1]! >= 60);
  const apiBars = geometry.bars.filter((bar) => bar.id === "api");
  assert.ok(apiBars.length >= 2, "API is active for each call");
  assert.equal(apiBars[0]!.bottom, geometry.messages[2]!.points[0]!.y, "the 401 reply ends API's first bar");
  const alt = geometry.frames.find((frame) => frame.frame === "alt")!;
  assert.equal(alt.splits.length, 1);
  const loop = geometry.frames.find((frame) => frame.frame === "loop")!;
  assert.ok(loop.box.y > alt.box.y + alt.box.h);
  const self = geometry.messages.find((message) => message.self)!;
  assert.equal(self.points.length, 4);
});

test("layout and canvas patches leave a chart as it is", async () => {
  const { model } = parseDiagram(REFRESH);
  assert.equal(await layoutDiagram(model), model);
  assert.equal(patchDiagram(`# kept\n${REFRESH}`, model), `# kept\n${REFRESH}`);
  const retitled = { ...model, meta: { ...model.meta, title: "Refresh" } };
  assert.match(patchDiagram(REFRESH, retitled), /^type sequence\ntitle Refresh\n/);
});

test("hub_edit_diagram takes only patch on a sequence", () => {
  assert.throws(() => applyDiagramEdits(REFRESH, [{ op: "add_node", label: "Cache" } as never]), /takes|patch/);
  const edited = applyDiagramEdits(REFRESH, [{ op: "patch", find: '"401"', replace: '"401 expired"' }]);
  assert.match(edited.source, /edge api --> app : "401 expired"/);
});

test("SVG draws lifelines, frames, dashed replies, open async heads and the focal head in light and dark", () => {
  const { model } = parseDiagram(REFRESH);
  for (const theme of ["light", "dark"] as const) {
    const svg = renderDiagramSvg(model, { theme });
    assert.match(svg, /^<\?xml[^>]*>\n<svg [^>]*viewBox="[-\d. ]+"/);
    assert.match(svg, /<\/defs><rect[^>]*\/><rect[^>]*\/>/, "paper and dots come first, as cards expect");
    assert.match(svg, />alt</);
    assert.match(svg, />\[token expired\]</);
    assert.match(svg, />\[other error\]</);
    assert.match(svg, />loop</);
    assert.match(svg, /stroke-dasharray="6 4"/);
    assert.match(svg, /fill="none" stroke="[^"]+" stroke-width="1.5" stroke-linecap="round"/, "an open head for async");
    assert.ok(svg.includes(`fill="${FOCAL_PAINT[theme].fill}" stroke="${FOCAL_PAINT[theme].stroke}" stroke-width="1.75"`));
    assert.match(svg, />One refresh, then retry</);
    assert.match(svg, />Token refresh</);
  }
});

test("explain reads the messages in order, with the frames", () => {
  const text = explainDiagram(parseDiagram(REFRESH).model);
  assert.match(text, /^Token refresh\. It is a sequence diagram\./);
  assert.match(text, /1\. Customer sends “open items” to App\./);
  assert.match(text, /3\. API answers App with “401”\./);
  assert.match(text, /If token expired: 4\./);
  assert.match(text, /Otherwise, if other error:/);
  assert.match(text, /App does “cache” itself/);
  assert.match(text, /App sends “usage event” to API without waiting/);
  assert.match(text, /The focus is API\./);
  assert.match(text, /Identity provider is outside the system\./);
});

test("Mermaid sequenceDiagram converts both ways", () => {
  const { model } = parseDiagram(REFRESH);
  const mermaid = toMermaid(model);
  assert.match(mermaid, /^sequenceDiagram\n/);
  assert.match(mermaid, /api-->>app: 401/);
  assert.match(mermaid, /app-\)api: usage event/);
  assert.match(mermaid, /alt token expired\n[\s\S]*else other error\n[\s\S]*end/);
  assert.ok(looksLikeMermaid(mermaid));
  const back = parseDiagram(mermaid);
  assert.equal(back.diagnostics.length, 1, "only the note that it was read as Mermaid");
  assert.deepEqual((back.model.chart as SequenceChart).steps, (model.chart as SequenceChart).steps);
  const imported = parseDiagram("sequenceDiagram\n  participant A as Alice\n  A->>+B: Hi\n  B-->>-A: Hello\n  Note over A,B: talk\n");
  assert.deepEqual((imported.model.chart as SequenceChart).participants.map((person) => person.label), ["Alice", "B"]);
  assert.match(imported.diagnostics[0]!.message, /Left out: notes\./);
});
