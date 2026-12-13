import assert from "node:assert/strict";
import test from "node:test";
import { explainDiagram } from "./explain.js";
import { layoutDiagram } from "./layout.js";
import { FOCAL_PAINT } from "./look.js";
import { diagramModelSchema } from "./model.js";
import { parseDiagram } from "./parse.js";
import { patchDiagram } from "./patch.js";
import { printDiagram } from "./print.js";
import { renderDiagramSvg } from "./svg.js";
import { DIAGRAM_TEMPLATES } from "./templates.js";

const CURRENT = `type current-state
title Orders today

group sales "Sales" {
  node crm "CRM" shape server
}
group ops "Operations" {
  node sheet "Order sheet" shape document flag "Retyped by hand"
}
group finance "Finance" {
  node ledger "Ledger" shape cylinder
  node bank "Bank" shape cloud external
}

edge ledger > crm : "CSV nightly"
edge crm > sheet
edge sheet > ledger
edge bank > ledger
footer "Two days from order to ledger"
`;

test("a type line sets the kind, and a diagram without one is a plain block diagram", () => {
  const typed = parseDiagram("type architecture\nnode a \"A\"\n");
  assert.deepEqual(typed.diagnostics, []);
  assert.equal(typed.model.meta.type, "architecture");
  assert.match(printDiagram(typed.model), /^type architecture\n/);
  const plain = parseDiagram("node a \"A\"\n");
  assert.equal(plain.model.meta.type, undefined);
  assert.doesNotMatch(printDiagram(plain.model), /type/);
  assert.equal(parseDiagram("type state-machine\n").model.meta.type, "state");
  assert.equal(parseDiagram("type IT current state\n").model.meta.type, "current-state");
  assert.equal(parseDiagram("type block\n").model.meta.type, undefined);
});

test("an unknown type warns and leaves a plain block diagram", () => {
  const unknown = parseDiagram("type swimlanes\nnode a \"A\"\n");
  assert.equal(unknown.model.meta.type, undefined);
  assert.equal(unknown.diagnostics[0]!.severity, "warning");
  assert.match(unknown.diagnostics[0]!.message, /diagram type “swimlanes”/);
  assert.deepEqual(Object.keys(unknown.model.nodes), ["a"]);
});

test("focal, external and flag follow a quoted label and round-trip", () => {
  const parsed = parseDiagram(CURRENT);
  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(parsed.model.nodes.sheet!.flag, "Retyped by hand");
  assert.equal(parsed.model.nodes.bank!.role, "external");
  assert.equal(parsed.model.meta.footer, "Two days from order to ledger");
  const again = parseDiagram(printDiagram(parsed.model));
  assert.deepEqual(again.diagnostics, []);
  assert.deepEqual(again.model, parsed.model);
  // An unquoted label keeps every word.
  const loose = parseDiagram("node ext External focal system\n");
  assert.equal(loose.model.nodes.ext!.label, "External focal system");
  assert.equal(loose.model.nodes.ext!.role, undefined);
  // The stored model keeps them.
  assert.deepEqual(diagramModelSchema.parse(JSON.parse(JSON.stringify(parsed.model))), parsed.model);
});

test("a canvas edit keeps the type, flags and footer, and a footer change rewrites only its line", () => {
  const parsed = parseDiagram(CURRENT);
  const renamed = structuredClone(parsed.model);
  renamed.nodes.sheet!.label = "Orders sheet";
  const text = patchDiagram(CURRENT, renamed);
  assert.match(text, /node sheet "Orders sheet" shape document flag "Retyped by hand"/);
  assert.match(text, /^type current-state\n/);
  const footer = structuredClone(parsed.model);
  footer.meta.footer = "One day";
  const changed = patchDiagram(CURRENT, footer);
  assert.equal(changed, CURRENT.replace('footer "Two days from order to ledger"', 'footer "One day"'));
  const role = structuredClone(parsed.model);
  role.nodes.crm!.role = "focal";
  assert.match(patchDiagram(CURRENT, role), /node crm "CRM" shape server focal/);
});

test("a current-state diagram reads left to right with its zones in the order written", async () => {
  const parsed = parseDiagram(CURRENT);
  assert.equal(parsed.model.meta.direction, "right");
  // The line back from finance to sales does not reorder the zones.
  const laid = await layoutDiagram(parsed.model);
  const x = (id: string) => laid.layout[id]!.x;
  assert.ok(x("crm") < x("sheet") && x("sheet") < x("ledger"), JSON.stringify(laid.layout));
  assert.equal(parseDiagram("type current-state\ndirection down\n").model.meta.direction, "down");
});

test("typed graph diagrams warn past their budget and with too many focal blocks; plain ones never do", () => {
  const blocks = Array.from({ length: 10 }, (_, index) => `node b${index} "Block ${index}"`).join("\n");
  assert.match(parseDiagram(`type architecture\n${blocks}\n`).diagnostics[0]!.message, /up to 9 blocks; this one has 10/);
  assert.deepEqual(parseDiagram(`${blocks}\n`).diagnostics, []);
  const focal = parseDiagram('type architecture\nnode a "A" focal\nnode b "B" focal\nnode c "C" focal\n');
  assert.equal(focal.diagnostics.length, 1);
  assert.equal(focal.diagnostics[0]!.severity, "warning");
  assert.equal(focal.diagnostics[0]!.line, 4);
});

test("SVG draws focal, external, flags and the footer in light and dark", async () => {
  const laid = await layoutDiagram(parseDiagram(CURRENT.replace('node crm "CRM" shape server', 'node crm "CRM" shape server focal')).model);
  for (const theme of ["light", "dark"] as const) {
    const svg = renderDiagramSvg(laid, { theme });
    assert.match(svg, />Retyped by hand</);
    assert.match(svg, />Two days from order to ledger</);
    assert.match(svg, /stroke-dasharray="5 4"/);
    assert.ok(svg.includes(`stroke="${FOCAL_PAINT[theme].stroke}" stroke-width="1.75"`));
  }
});

test("explain names the kind, the focus, what is outside and the pain points", () => {
  const text = explainDiagram(parseDiagram(CURRENT.replace('node crm "CRM" shape server', 'node crm "CRM" shape server focal')).model);
  assert.match(text, /how things work today/);
  assert.match(text, /The focus is CRM\./);
  assert.match(text, /Bank is outside the system\./);
  assert.match(text, /Pain point at Order sheet: Retyped by hand\./);
});

test("every template parses clean", () => {
  for (const template of DIAGRAM_TEMPLATES) assert.deepEqual(parseDiagram(template.source).diagnostics, [], template.id);
  assert.ok(DIAGRAM_TEMPLATES.some((template) => template.id === "current-state"));
});
