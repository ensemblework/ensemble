import assert from "node:assert/strict";
import test from "node:test";
import { explainDiagram } from "./explain.js";
import { ganttGeometry, resolveGantt } from "./gantt.js";
import { FOCAL_PAINT } from "./look.js";
import { looksLikeMermaid, toMermaid } from "./mermaid.js";
import { diagramModelSchema, type GanttChart, type RadarChart, type SankeyChart, type VennChart } from "./model.js";
import { parseDiagram } from "./parse.js";
import { patchDiagram } from "./patch.js";
import { printDiagram } from "./print.js";
import { radarGeometry } from "./radar.js";
import { applyDiagramEdits } from "./refine.js";
import { sankeyGeometry } from "./sankey.js";
import { renderDiagramSvg } from "./svg.js";
import { DIAGRAM_TEMPLATES } from "./templates.js";
import { vennGeometry } from "./venn.js";

const GANTT = `type gantt
title Launch plan

today 2026-03-24

phase "Build" {
  task api "API" start 2026-03-02 weeks 2 done
  task ui "Web app" after api weeks 3 focal
}

phase "Launch" {
  task beta "Beta" after ui days 10
  task docs "Docs" start 2026-03-23 end 2026-04-10
  milestone ship "Ship" after beta, docs focal
}

footer "Ship by late April"
`;

const RADAR = `type radar
title Vendor comparison

scale 0 10

axis cost "Cost"
axis speed "Speed"
axis support "Support"
axis security "Security"
axis fit "Fit"

series ours "Our plan" 8 6 7 9 5 focal
series them "Competitor" 6 8 5 6 7
`;

const VENN = `type venn
title Where we fit

set eng "Engineering"
set design "Design"
set product "Product"

overlap eng design "Prototypes"
overlap design product "Research"
overlap eng design product "Us" focal
`;

const SANKEY = `type sankey
title Where the budget goes

unit "k$"

node budget "Budget"
node eng "Engineering"
node sales "Sales"

flow budget > eng 120
flow budget > sales 60
flow eng > salaries 90 focal
flow eng > tools 30
flow sales > salaries 40
`;

const ALL = { gantt: GANTT, radar: RADAR, venn: VENN, sankey: SANKEY };

test("each chart kind parses clean, prints back the same text and keeps to the model schema", () => {
  for (const [kind, text] of Object.entries(ALL)) {
    const parsed = parseDiagram(text);
    assert.deepEqual(parsed.diagnostics, [], kind);
    assert.equal(parsed.model.meta.type, kind);
    assert.equal(parsed.model.chart?.kind, kind);
    assert.deepEqual(Object.keys(parsed.model.nodes), []);
    assert.equal(printDiagram(parsed.model), text, kind);
    assert.deepEqual(diagramModelSchema.parse(JSON.parse(JSON.stringify(parsed.model))), parsed.model, kind);
  }
});

test("Gantt dates: a date, a wait, the task above, weeks, days and a last day counted in", () => {
  const chart = parseDiagram(GANTT).model.chart as GanttChart;
  const times = resolveGantt(chart);
  const day = (id: string) => times.spans.get(id)!;
  assert.equal(day("ui").start, day("api").end, "after api starts when api ends");
  assert.equal(day("api").end - day("api").start, 14);
  assert.equal(day("beta").end - day("beta").start, 10);
  assert.equal(day("docs").end - day("docs").start, 19, "Mar 23 to Apr 10, both counted");
  assert.equal(day("ship").start, Math.max(day("beta").end, day("docs").end));
  const loose = resolveGantt(parseDiagram('type gantt\ntask a "A" weeks 1\ntask b "B" days 3\n').model.chart as GanttChart);
  assert.equal(loose.relative, true);
  assert.equal(loose.spans.get("b")!.start, loose.spans.get("a")!.end, "a task with no start follows the one above");
  const geometry = ganttGeometry(chart);
  assert.deepEqual(geometry.rows.map((row) => row.id), ["api", "ui", "beta", "docs", "ship"]);
  assert.ok(geometry.rows.every((row, at, all) => !at || row.y > all[at - 1]!.y));
  assert.equal(geometry.links.length, 4);
  assert.ok(geometry.today);
});

test("Gantt mistakes and budgets are named", () => {
  const tasks = Array.from({ length: 13 }, (_, at) => `task t${at} "T${at}" days 2${at < 3 ? " focal" : ""}`).join("\n");
  const messages = parseDiagram(`type gantt\ntask a "A" after ghost days 2\ntask b "B" start 2026-02-30 days 1\ntask c "C"\ntask x "X" after y days 1\ntask y "Y" after x days 1\n${tasks}\n`).diagnostics.map((item) => item.message);
  assert.ok(messages.some((message) => /no task “ghost”/.test(message)));
  assert.ok(messages.some((message) => /YYYY-MM-DD/.test(message)));
  assert.ok(messages.some((message) => /I drew it as one week/.test(message)));
  assert.ok(messages.some((message) => /waits for a task that waits for it/.test(message)));
  assert.ok(messages.some((message) => /up to 12 tasks/.test(message)));
  assert.ok(messages.some((message) => /3 tasks are focal/.test(message)));
});

test("radar: rings at fifths, a nice scale when none is given, and score counts checked", () => {
  const chart = parseDiagram(RADAR).model.chart as RadarChart;
  const geometry = radarGeometry(chart);
  assert.deepEqual(geometry.rings.map((ring) => ring.value), [2, 4, 6, 8, 10]);
  assert.equal(geometry.spokes[0]!.labelAt.anchor, "middle", "the first axis points up");
  assert.ok(geometry.spokes[0]!.y < 0);
  assert.equal(geometry.shapes.find((shape) => shape.focal)!.points.length, 5);
  const guessed = parseDiagram('type radar\naxis a\naxis b\naxis c\nseries s "S" 3 42 7\n').model.chart as RadarChart;
  assert.deepEqual([guessed.min, guessed.max], [0, 50]);
  const messages = parseDiagram('type radar\naxis a\naxis b\nseries s "S" 1 2 3\n').diagnostics.map((item) => item.message);
  assert.ok(messages.some((message) => /3 scores for 2 axes/.test(message)));
  assert.ok(messages.some((message) => /at least 3 axes/.test(message)));
  const wide = parseDiagram(`type radar\n${Array.from({ length: 6 }, (_, at) => `axis a${at}`).join("\n")}\n`).diagnostics.map((item) => item.message);
  assert.ok(wide.some((message) => /up to 5 axes/.test(message)));
});

test("Venn: two or three sets, honest radii and overlap labels inside the lens", () => {
  const chart = parseDiagram(VENN).model.chart as VennChart;
  const geometry = vennGeometry(chart);
  assert.equal(geometry.circles.length, 3);
  const us = geometry.labels.find((label) => label.sets.length === 3)!;
  const middle = { x: geometry.circles.reduce((sum, c) => sum + c.x, 0) / 3, y: geometry.circles.reduce((sum, c) => sum + c.y, 0) / 3 };
  assert.deepEqual([Math.round(us.x), Math.round(us.y)], [Math.round(middle.x), Math.round(middle.y)]);
  for (const label of geometry.labels) {
    for (const id of label.sets) {
      const circle = geometry.circles.find((item) => item.id === id)!;
      assert.ok(Math.hypot(label.x - circle.x, label.y - circle.y) < circle.r, `${label.lines.join(" ")} sits inside ${id}`);
    }
  }
  const sized = vennGeometry(parseDiagram('type venn\nset a "A" 400\nset b "B" 100\noverlap a b "Both"\n').model.chart as VennChart);
  assert.equal(Math.round((sized.circles[0]!.r / sized.circles[1]!.r) * 100) / 100, 2, "areas 4 to 1 give radii 2 to 1");
  const both = sized.labels[0]!;
  assert.ok(both.x > sized.circles[1]!.x - sized.circles[1]!.r && both.x < sized.circles[0]!.x + sized.circles[0]!.r);
  const messages = parseDiagram('type venn\nset a\nset b\nset c\nset d\noverlap a ghost "x"\n').diagnostics.map((item) => `${item.severity} ${item.message}`);
  assert.ok(messages.some((message) => /^error .*two or three sets/.test(message)));
  assert.ok(messages.some((message) => /^error There is no set “ghost”/.test(message)));
});

test("Sankey: stages from sources, nodes as tall as their amounts, no arrowheads, no circles", () => {
  const chart = parseDiagram(SANKEY).model.chart as SankeyChart;
  const geometry = sankeyGeometry(chart);
  const node = (id: string) => geometry.nodes.find((item) => item.id === id)!;
  assert.deepEqual([node("budget").stage, node("eng").stage, node("salaries").stage], [0, 1, 2]);
  assert.equal(node("salaries").value, 130);
  assert.ok(Math.abs(node("eng").h / node("sales").h - 2) < 0.01);
  assert.equal(geometry.ribbons.length, 5);
  for (const ribbon of geometry.ribbons) {
    const mids = [...ribbon.path.matchAll(/C ([-\d.]+) [-\d.]+ ([-\d.]+)/g)].map((match) => [match[1], match[2]]);
    assert.ok(mids.every(([a, b]) => a === b), "both control points at the midpoint");
  }
  const messages = parseDiagram("type sankey\na > b 5\nb > a 2\na > c 0\na > d 3\nd > e 1\ne > f 1\n").diagnostics.map((item) => item.message);
  assert.ok(messages.some((message) => /round in a circle/.test(message)));
  assert.ok(messages.some((message) => /amount above zero/.test(message)));
  assert.ok(messages.some((message) => /up to 3 stages; this one has 4/.test(message)));
});

test("every chart kind draws in light and dark with its focal accent, title and footer", () => {
  for (const [kind, text] of Object.entries(ALL)) {
    const { model } = parseDiagram(text);
    const light = renderDiagramSvg(model, { theme: "light" });
    const dark = renderDiagramSvg(model, { theme: "dark" });
    assert.notEqual(light, dark, kind);
    for (const [theme, svg] of [["light", light], ["dark", dark]] as const) {
      assert.match(svg, /^<\?xml[^>]*>\n<svg [^>]*viewBox="[-\d. ]+"/, kind);
      assert.ok(svg.includes(FOCAL_PAINT[theme].stroke), `${kind} ${theme} shows the focal accent`);
      assert.ok(svg.includes(`>${model.meta.title}<`), kind);
      assert.ok(!/NaN|undefined/.test(svg), `${kind} ${theme} has no NaN`);
    }
  }
  assert.match(renderDiagramSvg(parseDiagram(GANTT).model), />Ship by late April</);
  assert.match(renderDiagramSvg(parseDiagram(GANTT).model), />today</);
  assert.ok(!/marker|arrow/.test(renderDiagramSvg(parseDiagram(SANKEY).model)));
});

test("explain reads each chart in plain words", () => {
  const gantt = explainDiagram(parseDiagram(GANTT).model);
  assert.match(gantt, /^Launch plan\. It is a Gantt chart\. It plans 4 tasks and 1 milestone in 2 phases, from Mar 2, 2026 to Apr 16, 2026\./);
  assert.match(gantt, /Web app runs 3 weeks after API, Mar 16 to Apr 5\./);
  assert.match(gantt, /Ship is a milestone on Apr 16, after Beta and Docs\./);
  const radar = explainDiagram(parseDiagram(RADAR).model);
  assert.match(radar, /It compares 2 series on 5 axes, Cost, Speed, Support, Security and Fit, each scored from 0 to 10\./);
  assert.match(radar, /Our plan: .*strongest on Security and weakest on Fit\./);
  const venn = explainDiagram(parseDiagram(VENN).model);
  assert.match(venn, /Engineering and Design share Prototypes\. .*All three share Us\. The focus is Us\./);
  const sankey = explainDiagram(parseDiagram(SANKEY).model);
  assert.match(sankey, /It shows 180 k\$ flowing through 3 stages, from Budget to salaries and tools\./);
  assert.match(sankey, /Budget sends 120 k\$ to Engineering\./);
});

test("Mermaid gantt, radar-beta and sankey-beta convert both ways; Venn copies as a flowchart", () => {
  for (const [kind, text, first] of [["gantt", GANTT, "gantt"], ["radar", RADAR, "radar-beta"], ["sankey", SANKEY, "sankey-beta"]] as const) {
    const { model } = parseDiagram(text);
    const mermaid = toMermaid(model);
    assert.ok(mermaid.startsWith(`${first}\n`), kind);
    assert.ok(looksLikeMermaid(mermaid), kind);
    const back = parseDiagram(mermaid);
    assert.equal(back.model.chart?.kind, kind);
    assert.equal(back.diagnostics.filter((item) => item.severity === "error").length, 0, kind);
    assert.match(back.diagnostics[0]!.message, /^Read as a Mermaid/);
  }
  const gantt = parseDiagram(toMermaid(parseDiagram(GANTT).model)).model.chart as GanttChart;
  const before = resolveGantt(parseDiagram(GANTT).model.chart as GanttChart);
  const after = resolveGantt(gantt);
  for (const [id, span] of before.spans) assert.deepEqual(after.spans.get(id), span, id);
  const radar = parseDiagram(toMermaid(parseDiagram(RADAR).model)).model.chart as RadarChart;
  assert.deepEqual(radar.series.map((series) => series.values), [[8, 6, 7, 9, 5], [6, 8, 5, 6, 7]]);
  const sankey = parseDiagram(toMermaid(parseDiagram(SANKEY).model)).model.chart as SankeyChart;
  assert.deepEqual(sankey.flows.map((flow) => flow.value), [120, 60, 90, 30, 40]);
  assert.match(toMermaid(parseDiagram(VENN).model), /^flowchart LR\n {2}%% Mermaid has no Venn diagram/);
  const imported = parseDiagram('sankey-beta\n\n"Solar, roof",Grid,10\nGrid,Homes,8\n');
  assert.deepEqual((imported.model.chart as SankeyChart).nodes.map((node) => node.label), ["Solar, roof", "Grid", "Homes"]);
});

test("canvas patches leave a chart as it is, and hub_edit_diagram takes only patch", () => {
  for (const text of Object.values(ALL)) {
    const { model } = parseDiagram(text);
    assert.equal(patchDiagram(`# kept\n${text}`, model), `# kept\n${text}`);
    assert.throws(() => applyDiagramEdits(text, [{ op: "add_node", label: "Cache" } as never]), /patch/);
  }
  const edited = applyDiagramEdits(SANKEY, [{ op: "patch", find: "flow eng > tools 30", replace: "flow eng > tools 45" }]);
  assert.match(edited.source, /flow eng > tools 45/);
});

test("each chart kind has a template that parses clean", () => {
  for (const kind of ["gantt", "radar", "venn", "sankey"]) {
    const template = DIAGRAM_TEMPLATES.find((item) => item.id === kind);
    assert.ok(template, kind);
    const parsed = parseDiagram(template.source);
    assert.deepEqual(parsed.diagnostics, [], kind);
    assert.equal(parsed.model.chart?.kind, kind);
  }
});
