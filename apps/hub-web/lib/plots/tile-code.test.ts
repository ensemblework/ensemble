/**
 * The Code panels on the plots canvas (docs/20 Plots): a tile's generated script draws that tile, an
 * edit takes over from the tile's settings, and the canvas figure draws an edited tile from its code.
 * The scripts run under the agent runtime's Python with the browser's own driver; without it those
 * tests skip.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { columnRef, defaultPlotConfig, joinRef, matplotlibPanels, matplotlibSource, parseTableText, sampleTables, sampleTiles, tileSchema, type PoolDataset } from "@ensemble/shared-types";
import { DRIVER_PY } from "./browser-python";
import { PLOT_HELPER } from "./python-sources";
import { canvasPanels, canvasSource, loadNames, storedTileCode, tileScript, tileSource } from "./tile-code";

const ids = {
  runs: "11111111-1111-4111-8111-111111111111",
  ablation: "22222222-2222-4222-8222-222222222222",
  scaling: "33333333-3333-4333-8333-333333333333",
  confusion: "44444444-4444-4444-8444-444444444444",
  scores: "55555555-5555-4555-8555-555555555555",
};
const datasets: PoolDataset[] = sampleTables().map((table) => {
  const parsed = parseTableText(table.csv, "csv");
  return { id: ids[table.key], name: table.name, columns: parsed.columns, rows: parsed.rows };
});
const tiles = sampleTiles(ids);
const canvas = { datasets, links: {}, accent: "#c2410c", dark: false };

test("a repeated dataset name loads as the render numbers it", () => {
  const names = loadNames([{ id: "a", name: "runs" }, { id: "b", name: "eval" }, { id: "c", name: "runs" }]);
  assert.deepEqual([...names.values()], ["runs", "eval", "runs 2"]);
});

test("a tile's generated code draws the tile, not an empty figure", () => {
  const ablation = tileSource(tiles[1]!, canvas);
  assert.match(ablation, /load\("Sample · Ablation"\)/);
  assert.match(ablation, /ax\.bar\(_x, _y, color="#[0-9a-fA-F]{6}"/);
  assert.match(ablation, /ax\.errorbar\(/);
  assert.match(ablation, /ax\.set_title\("Ablation bars"/);
  assert.match(ablation, /ax\.set_xlabel\("method"\)/);
  assert.match(ablation, /ax\.set_ylabel\("score"\)/);
  const between = ablation.slice(ablation.indexOf("plt.subplots("), ablation.indexOf("save(fig)"));
  assert.ok(between.split("\n").length > 10, "the figure is drawn between subplots() and save()");

  const confusion = tileSource(tiles[3]!, canvas);
  assert.match(confusion, /ax\.imshow\(/, "a confusion matrix is a heatmap, not two lines");
  assert.equal(/ax\.plot\(/.test(confusion), false);
  const violin = tileSource(tileSchema.parse({ ...tiles[4]!, chart: "violin" }), canvas);
  assert.match(violin, /ax\.violinplot\(/);
});

test("a tile joined across files writes its rows into the script", () => {
  const train = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "train.csv", columns: [{ name: "time", type: "number" as const }, { name: "loss", type: "number" as const }], rows: [[1, 0.9], [2, 0.4]] };
  const evals = { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "eval.csv", columns: [{ name: "time", type: "number" as const }, { name: "accuracy", type: "number" as const }], rows: [[1, 0.6], [2, 0.8]] };
  const tile = tileSchema.parse({ id: "j", chart: "line", title: "Joined", xRef: joinRef("time"), yRefs: [columnRef(train.id, "loss"), columnRef(evals.id, "accuracy")], series: [{ y: "loss", axis: "left" }, { y: "accuracy", axis: "left" }] });
  const source = tileSource(tile, { datasets: [train, evals], links: { time: "join" } });
  assert.match(source, /df = pd\.DataFrame\(\{/);
  assert.equal(source.includes("load("), false);
});

test("an edit takes over from the settings until it matches the generated code again", () => {
  const tile = tiles[2]!;
  const generated = tileSource(tile, canvas);
  assert.deepEqual(tileScript(tile, generated), { code: generated, edited: false });
  const mine = `${generated}\nprint("mine")\n`;
  assert.equal(storedTileCode(mine, generated), mine);
  assert.equal(storedTileCode(generated, generated), null, "typing back to the generated code stores nothing");
  const edited = tileSchema.parse({ ...tile, code: mine });
  assert.deepEqual(tileScript(edited, generated), { code: mine, edited: true });
  assert.equal(tileScript(tileSchema.parse({ ...tile, code: generated }), generated).edited, false);
});

test("the canvas figure draws an edited tile from its code, and the Code view loads files by name", () => {
  const edited = tileSchema.parse({ ...tiles[1]!, code: "from ensemble_plots import load, save\nimport matplotlib.pyplot as plt\nimport numpy as np\nfig, ax = plt.subplots()\nax.plot([1, 2], [3, 4])\nsave(fig)\n" });
  const panels = canvasPanels([tiles[0]!, edited, tiles[2]!], { ...canvas, inline: true });
  assert.deepEqual(panels.map((panel) => panel.edited), [false, true, false]);
  assert.equal(panels[1]!.code, edited.code);
  const figure = matplotlibPanels(panels, {});
  assert.match(figure, /_tile_image\(/);
  assert.match(figure, /^import numpy$/m, "an edited tile's imports are at the top, where the browser finds them");

  const source = canvasSource([tiles[1]!, tiles[2]!], canvas);
  assert.match(source, /_df = load\("Sample · Ablation"\)/);
  assert.match(source, /_ax\.bar\(/);
  assert.equal(source.includes("pd.DataFrame({"), false, "tables straight from a file are loaded, not pasted in");
  assert.match(canvasSource([], canvas), /ax\.plot\(/, "an empty canvas still starts from a drawing script");
});

const python = join(process.cwd(), "..", "agent-runtime", ".venv", "bin", "python");
const pythonReady = existsSync(python) && spawnSync(python, ["-c", "import matplotlib, pandas"]).status === 0;

/** Runs a script the way the browser does (DRIVER_PY with the plot helper) under CPython. */
function render(code: string, pool: PoolDataset[] = datasets): { data: string | null; error?: string; stderr: string } {
  const dir = mkdtempSync(join(tmpdir(), "tile-code-"));
  writeFileSync(join(dir, "ensemble_driver.py"), DRIVER_PY);
  writeFileSync(join(dir, "helper.txt"), PLOT_HELPER);
  const names = loadNames(pool);
  const job = { code, format: "png", dpi: 60, datasets: pool.map((dataset) => ({ name: names.get(dataset.id), columns: dataset.columns.map((column) => column.name), rows: dataset.rows })) };
  writeFileSync(join(dir, "job.json"), JSON.stringify(job));
  const script = `import sys\nsys.path.insert(0, ${JSON.stringify(dir)})\nimport ensemble_driver as d\nprint(d.run_plot(open(${JSON.stringify(join(dir, "job.json"))}).read(), open(${JSON.stringify(join(dir, "helper.txt"))}).read()))`;
  const out = execFileSync(python, ["-c", script], { encoding: "utf8", env: { ...process.env, MPLBACKEND: "Agg", MPLCONFIGDIR: dir } });
  return JSON.parse(out.trim().split("\n").pop()!) as { data: string | null; error?: string; stderr: string };
}

test("every sample tile's generated code renders", { skip: !pythonReady && "the agent runtime's Python is not installed here" }, () => {
  for (const tile of [...tiles, tileSchema.parse({ ...tiles[4]!, chart: "violin" })]) {
    const result = render(tileSource(tile, canvas));
    assert.equal(result.error, undefined, `${tile.title} (${tile.chart}): ${result.stderr}`);
    assert.equal(Buffer.from(String(result.data), "base64").subarray(1, 4).toString(), "PNG");
  }
});

test("the canvas figure renders with an edited tile, and a failing edit names its panel and line", { skip: !pythonReady && "the agent runtime's Python is not installed here" }, () => {
  const edited = tileSchema.parse({ ...tiles[1]!, code: "from ensemble_plots import load, save, apply_style\nimport matplotlib.pyplot as plt\napply_style('DejaVu Sans', 'sans-serif', 14)\ndf = load('Sample · Ablation')\nfig, ax = plt.subplots()\nax.barh(df['method'], df['score'])\nsave(fig)\n" });
  const good = render(matplotlibPanels(canvasPanels([tiles[0]!, edited, tiles[3]!], { ...canvas, inline: true }), {}));
  assert.equal(good.error, undefined, good.stderr);
  assert.equal(Buffer.from(String(good.data), "base64").subarray(1, 4).toString(), "PNG");

  const broken = tileSchema.parse({ ...tiles[1]!, code: "from ensemble_plots import save\nimport matplotlib.pyplot as plt\nfig, ax = plt.subplots()\nax.plot(missing)\nsave(fig)\n" });
  const bad = render(matplotlibPanels(canvasPanels([tiles[0]!, broken], { ...canvas, inline: true }), {}));
  assert.equal(bad.data, null);
  assert.match(String(bad.error), /\(b\) Ablation bars failed at line 4: NameError/);
});

test("a tile that combines, filters or colours rows draws that table in its script and its canvas panel", { skip: !pythonReady && "the agent runtime's Python is not installed here" }, () => {
  const runs = {
    id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    name: "runs",
    columns: [{ name: "step", type: "number" as const }, { name: "model", type: "category" as const }, { name: "loss", type: "number" as const }],
    rows: [[1, "a", 1.0], [1, "a", 0.8], [1, "b", 0.6], [2, "a", 0.5], [2, "a", 0.3], [2, "b", 0.2]],
  };
  const mixed = { datasets: [runs], links: {} };
  const tile = tileSchema.parse({ id: "m", chart: "line", title: "", xRef: columnRef(runs.id, "step"), yRefs: [columnRef(runs.id, "loss")], series: [{ y: "loss", axis: "left" }], colorBy: "model" });
  const source = tileSource(tile, mixed);
  assert.match(source, /df = pd\.DataFrame\(\{/, "the coloured, combined rows are written in");
  assert.match(source, /label="loss · a"/);
  assert.match(source, /ax\.set_ylabel\("loss"\)/);
  const result = render(source);
  assert.equal(result.error, undefined, result.stderr);
  const [panel] = canvasPanels([tile], { ...mixed, inline: false });
  assert.deepEqual(panel!.ys, ["loss · a", "loss · b"]);
  assert.deepEqual(panel!.rows, [[1, 0.9, 0.6], [2, 0.4, 0.2]]);
  const figure = render(matplotlibPanels([panel!], {}));
  assert.equal(figure.error, undefined, figure.stderr);
});

test("a date column on x draws as dates in a tile's script and in the canvas figure", { skip: !pythonReady && "the agent runtime's Python is not installed here" }, () => {
  const weekly = {
    id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    name: "weekly",
    columns: [{ name: "week", type: "date" as const }, { name: "channel", type: "category" as const }, { name: "minutes", type: "number" as const }],
    rows: ["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26"].flatMap((week, index) => [[week, "email", 180 - index * 10], [week, "chat", 14 - index]]),
  };
  const dated = { datasets: [...datasets, weekly], links: {} };
  const line = tileSchema.parse({ id: "d1", chart: "line", title: "Plain", xRef: columnRef(weekly.id, "week"), yRefs: [columnRef(weekly.id, "minutes")], series: [{ y: "minutes", axis: "left" }] });
  const coloured = tileSchema.parse({ ...line, id: "d2", title: "By channel", colorBy: "channel" });
  const bars = tileSchema.parse({ ...line, id: "d3", title: "Bars", chart: "bar" });

  const plain = tileSource(line, dated);
  assert.match(plain, /pd\.to_datetime\(df\["week"\]/, "text dates from the file become dates");
  assert.match(plain, /mdates\.ConciseDateFormatter/);
  assert.equal(/ax\.xaxis\.set_major_locator\(FixedLocator/.test(plain), false, "no number ticks on a date axis");
  const split = tileSource(coloured, dated);
  assert.match(split, /unit="ms"/, "the milliseconds a coloured tile writes in read as dates too");
  const barred = tileSource(bars, dated);
  assert.match(barred, /strftime\("%b "\)/, "bars keep a short date label per bar");
  assert.equal(barred.includes("mdates"), false);
  for (const source of [plain, split, barred]) {
    const result = render(source, dated.datasets);
    assert.equal(result.error, undefined, result.stderr);
  }

  const panels = canvasPanels([line, coloured, bars], { ...dated, inline: false });
  assert.deepEqual(panels.map((panel) => panel.xDate), [true, true, true]);
  const figure = matplotlibPanels(panels, {});
  assert.match(figure, /import matplotlib\.dates as mdates/);
  const drawn = render(figure, dated.datasets);
  assert.equal(drawn.error, undefined, drawn.stderr);
});

test("bars over 19 weeks export as 19 bars with labels that differ, in a tile and in the canvas figure", { skip: !pythonReady && "the agent runtime's Python is not installed here" }, () => {
  const day = 86_400_000;
  const start = Date.parse("2026-07-06");
  const orders = {
    id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    name: "orders",
    columns: [{ name: "week", type: "date" as const }, { name: "orders", type: "number" as const }],
    rows: Array.from({ length: 19 }, (_, index) => [new Date(start + index * 7 * day).toISOString().slice(0, 10), 100 + index]),
  };
  const pool = [...datasets, orders];
  const tile = tileSchema.parse({ id: "w", chart: "bar", title: "Weekly orders", xRef: columnRef(orders.id, "week"), yRefs: [columnRef(orders.id, "orders")], series: [{ y: "orders", axis: "left" }] });
  const count = "\nprint(len(ax.patches), len(set(label.get_text() for label in ax.get_xticklabels())), ax.get_xticklabels()[0].get_text())\n";
  const own = render(`${tileSource(tile, { datasets: pool, links: {} })}${count}`, pool) as { error?: string; stderr: string; stdout?: string };
  assert.equal(own.error, undefined, own.stderr);
  const [bars, labels] = String(own.stdout).trim().split(" ");
  assert.equal(Number(bars), 19, "every week keeps its own bar");
  assert.ok(Number(labels) >= 4 && Number(labels) <= 10, `a readable number of distinct labels: ${own.stdout}`);

  const panels = canvasPanels([tile], { datasets: pool, links: {}, inline: false });
  const figure = render(`${matplotlibPanels(panels, {})}\nprint(len(axes[0].patches))\n`, pool) as { error?: string; stderr: string; stdout?: string };
  assert.equal(figure.error, undefined, figure.stderr);
  assert.equal(String(figure.stdout).trim(), "19");
});

test("horizontal bars keep categories on y and value ticks on x, over dates too", { skip: !pythonReady && "the agent runtime's Python is not installed here" }, () => {
  const day = 86_400_000;
  const start = Date.parse("2026-07-06");
  const weeks = { id: "ffffffff-ffff-4fff-8fff-ffffffffffff", name: "weeks", columns: [{ name: "week", type: "date" as const }, { name: "share", type: "number" as const }], rows: Array.from({ length: 19 }, (_, index) => [new Date(start + index * 7 * day).toISOString().slice(0, 10), 0.2 + index * 0.03]) };
  const teams = { id: "abababab-abab-4bab-8bab-abababababab", name: "teams", columns: [{ name: "team", type: "category" as const }, { name: "share", type: "number" as const }], rows: [["Web", 0.4], ["API", 0.7], ["Data", 0.55]] };
  const pool = [...datasets, weeks, teams];
  const probe = "\nimport json\nprint(json.dumps({'y': [t.get_text() for t in ax.get_yticklabels()], 'x': [t.get_text() for t in ax.get_xticklabels()], 'bars': len(ax.patches), 'ylim': list(ax.get_ylim()), 'xlim': list(ax.get_xlim()), 'xlabel': ax.get_xlabel(), 'ylabel': ax.get_ylabel()}))\n";
  const draw = (table: typeof weeks | typeof teams) => {
    const config = { ...defaultPlotConfig(), chart: "bar-horizontal" as const, x: table.columns[0]!.name, series: [{ y: "share", axis: "left" as const }] };
    const result = render(`${matplotlibSource({ datasetName: table.name, columns: table.columns, config })}${probe}`, pool) as { error?: string; stderr: string; stdout?: string };
    assert.equal(result.error, undefined, result.stderr);
    return JSON.parse(String(result.stdout).trim().split("\n").pop()!) as { y: string[]; x: string[]; bars: number; ylim: number[]; xlim: number[]; xlabel: string; ylabel: string };
  };

  const dated = draw(weeks);
  assert.equal(dated.bars, 19, "every week keeps its bar");
  const dateLabels = dated.y.filter(Boolean);
  assert.ok(dateLabels.length >= 4 && dateLabels.length <= 10 && dateLabels.every((label) => /^[A-Z][a-z]{2} \d{1,2}$/.test(label)), `the category axis is thinned dates: ${dateLabels.join(", ")}`);
  assert.ok(dated.x.filter(Boolean).length >= 4, `the value axis keeps its own ticks, not whole numbers only: ${dated.x.join(", ")}`);
  assert.ok(dated.x.some((label) => /\./.test(label)), "values between 0.2 and 0.74 get fractional ticks");

  const plain = draw(teams);
  assert.deepEqual(plain.y.filter(Boolean), ["Web", "API", "Data"], "category names, not numbers");
  assert.ok(plain.ylim[0]! < -0.3, "the first bar is not cut off by a zero limit on the category axis");
  assert.equal(plain.xlim[0], 0, "the value axis starts at zero");
  assert.deepEqual([plain.ylabel, plain.xlabel], ["team", "share"], "the titles follow their axes");
});
