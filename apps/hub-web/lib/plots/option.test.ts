import assert from "node:assert/strict";
import test from "node:test";
import { defaultPlotConfig } from "@ensemble/shared-types";
import { chartOption, logTickLabel, niceBounds, tooltipFormatter } from "./option.js";

test("combo bars start at zero, keep month order, and draw the threshold", () => {
  const config = defaultPlotConfig();
  config.chart = "combo";
  config.x = "month";
  config.series = [
    { y: "revenue", axis: "left", mark: "bar" },
    { y: "cost", axis: "right", mark: "line" },
  ];
  config.annotations = [{ id: "t", kind: "hline", y: 10000, axis: "left", label: "Threshold", color: "#D55E00", style: "dashed" }];
  const option = chartOption(
    {
      columns: [
        { name: "month", type: "category" },
        { name: "revenue", type: "number" },
        { name: "cost", type: "number" },
      ],
      rows: [
        ["Jan", 12000, 8000],
        ["Feb", 15000, 9000],
        ["Mar", 18000, 11000],
        ["Apr", 14000, 10000],
      ],
    },
    config,
    { ink: "#111", muted: "#666", line: "#ddd", panel: "#fff", accent: "#f0a0b8", dark: false },
  );
  const y = option.yAxis as Array<{ min?: number; name?: string }>;
  assert.equal(y[0]?.min, 0);
  assert.equal(y[1]?.name, "cost");
  const x = option.xAxis as { data?: string[]; nameLocation?: string };
  assert.deepEqual(x.data, ["Jan", "Feb", "Mar", "Apr"]);
  assert.equal(x.nameLocation, "middle");
  const series = option.series as Array<{ markLine?: { data: unknown[] } }>;
  const line = JSON.stringify(series[0]?.markLine);
  assert.match(line, /10000/);
  assert.match(line, /Threshold/);
  const pies = chartOption(
    {
      columns: [
        { name: "month", type: "category" },
        { name: "revenue", type: "number" },
        { name: "cost", type: "number" },
      ],
      rows: [
        ["Jan", 12000, 8000],
        ["Feb", 15000, 9000],
      ],
    },
    { ...config, chart: "pie", pieLabels: "both" },
    { ink: "#111", muted: "#666", line: "#ddd", panel: "#fff", accent: "#f0a0b8", dark: false },
  );
  assert.equal((pies.series as unknown[]).length, 2);
});

const theme = { ink: "#111", muted: "#666", line: "#ddd", panel: "#fff", accent: "#be185d", dark: false };

test("a training band is a polygon, ablation draws error bars, and scaling is log-log", () => {
  const band = chartOption(
    {
      columns: [
        { name: "step", type: "number" },
        { name: "loss", type: "number" },
        { name: "loss std", type: "number" },
      ],
      rows: [[1, 1.2, 0.11], [2, 0.8, 0.08], [3, 0.4, 0.05]],
    },
    { ...defaultPlotConfig(), chart: "line", x: "step", series: [{ y: "loss", axis: "left", error: "loss std", errorKind: "band" }] },
    theme,
    { compact: true },
  );
  const bandSeries = band.series as Array<{ type?: string; areaStyle?: unknown }>;
  assert.equal(bandSeries.some((item) => item.type === "custom"), true);
  assert.equal(bandSeries.find((item) => item.type === "line")?.areaStyle, undefined);
  assert.equal((band.xAxis as { type?: string }).type, "value");
  assert.equal((band.dataZoom as unknown[]).length, 0);

  const bars = chartOption(
    {
      columns: [
        { name: "method", type: "category" },
        { name: "score", type: "number" },
        { name: "std", type: "number" },
      ],
      rows: [["Baseline", 61.4, 1.6], ["Dropout", 64.2, 0.9]],
    },
    { ...defaultPlotConfig(), chart: "bar", x: "method", series: [{ y: "score", axis: "left", error: "std", errorKind: "bar" }] },
    theme,
    { compact: true },
  );
  assert.equal((bars.series as Array<{ type?: string }>).some((item) => item.type === "custom"), true);
  const yMax = (bars.yAxis as Array<{ max?: number }>)[0]?.max ?? 0;
  assert.ok(yMax > 64.2);

  const log = chartOption(
    {
      columns: [
        { name: "compute", type: "number" },
        { name: "loss", type: "number" },
      ],
      rows: [[1000, 2.1], [10000, 1.2], [100000, 0.7]],
    },
    { ...defaultPlotConfig(), chart: "line", x: "compute", xLog: true, yLogLeft: true, series: [{ y: "loss", axis: "left" }] },
    theme,
    { compact: true },
  );
  assert.equal((log.xAxis as { type?: string }).type, "log");
  assert.equal((log.yAxis as Array<{ type?: string }>)[0]?.type, "log");
  assert.equal((log.xAxis as { min?: number }).min, 1000);
  assert.equal((log.xAxis as { max?: number }).max, 100000);
  assert.equal((log.yAxis as Array<{ min?: number }>)[0]?.min, 0.1);
  assert.equal((log.yAxis as Array<{ max?: number }>)[0]?.max, 10);
  const xLabel = (log.xAxis as { axisLabel?: { formatter?: (value: number) => string } }).axisLabel?.formatter;
  assert.equal(xLabel?.(1000), "10³");
  assert.equal(xLabel?.(10000), "10⁴");
  assert.equal((log.xAxis as { name?: string }).name, "compute");
});

test("tooltip uses the tick formatter instead of a raw float", () => {
  const text = tooltipFormatter(
    [{ marker: "", seriesName: "loss", axisValue: 89125093.8100000024, data: [89125093.8100000024, 1.2] }],
    "auto",
  );
  assert.equal(text.includes("8100000024"), false);
  assert.match(text, /89/);
  assert.equal(logTickLabel(1000), "10³");
});

test("a non-positive series on a log axis does not remove the valid series", () => {
  const option = chartOption(
    {
      columns: [
        { name: "compute", type: "number" },
        { name: "loss", type: "number" },
        { name: "std", type: "number" },
        { name: "method", type: "category" },
      ],
      rows: [
        [1000, 2.1, -1, "A"],
        [10000, 1.2, 0, "B"],
      ],
    },
    {
      ...defaultPlotConfig(),
      chart: "line",
      x: "compute",
      xLog: true,
      yLogLeft: true,
      series: [
        { y: "loss", axis: "left" },
        { y: "std", axis: "left" },
        { y: "method", axis: "left" },
      ],
    },
    theme,
  );
  const series = option.series as Array<{ name?: string; data?: unknown[] }>;
  assert.equal(series.some((item) => item.name === "loss" && (item.data?.length ?? 0) > 0), true);
  assert.equal(series.some((item) => item.name === "std"), false);
  assert.equal(series.some((item) => item.name === "method"), false);
  assert.equal((option.xAxis as { type?: string }).type, "log");
});

test("axes end on a nice number and category labels are not skipped", () => {
  assert.equal(logTickLabel(1e3), "10³");
  assert.deepEqual(niceBounds(0, 78.84), { min: 0, max: 80 });
  const bars = chartOption(
    {
      columns: [
        { name: "method", type: "category" },
        { name: "score", type: "number" },
        { name: "std", type: "number" },
      ],
      rows: [
        ["Baseline", 61.4, 1.6],
        ["Dropout", 64.2, 0.9],
        ["Label smoothing", 66.1, 1.1],
        ["Mixup", 67.8, 1.4],
        ["EMA", 69.5, 0.7],
        ["Longer train", 71.2, 1.8],
      ],
    },
    { ...defaultPlotConfig(), chart: "bar", x: "method", title: "Ablation bars", series: [{ y: "score", axis: "left", error: "std", errorKind: "bar" }] },
    theme,
    { compact: true, showTitle: false },
  );
  const y = (bars.yAxis as Array<{ min?: number; max?: number; name?: string; nameGap?: number }>)[0];
  assert.equal(y?.min, 0);
  assert.equal(y?.max, 80);
  assert.equal(y?.name, "score");
  const grid = bars.grid as { left?: number };
  assert.ok((y?.nameGap ?? 0) > 36, `nameGap ${y?.nameGap} still overlaps the ticks`);
  assert.ok((grid.left ?? 0) > (y?.nameGap ?? 0), `left pad ${grid.left} clips the title`);
  const labels = bars.xAxis as { axisLabel?: { interval?: number; hideOverlap?: boolean }; data?: string[] };
  assert.equal(labels.axisLabel?.interval, 0);
  assert.equal(labels.axisLabel?.hideOverlap, false);
  assert.equal(labels.data?.length, 6);
  assert.equal(bars.title, undefined);

  const focus = chartOption(
    {
      columns: [
        { name: "step", type: "number" },
        { name: "train", type: "number" },
        { name: "train std", type: "number" },
        { name: "eval", type: "number" },
        { name: "eval std", type: "number" },
      ],
      rows: [[1, 2.1, 0.1, 2.4, 0.2], [50, 0.4, 0.05, 0.6, 0.08]],
    },
    { ...defaultPlotConfig(), chart: "line", x: "step", yTitleLeft: "loss", title: "Training curve", series: [
      { y: "train", axis: "left", error: "train std", errorKind: "band" },
      { y: "eval", axis: "left", error: "eval std", errorKind: "band" },
    ] },
    theme,
    { showTitle: false },
  );
  const focusY = (focus.yAxis as Array<{ name?: string; nameGap?: number }>)[0];
  assert.equal(focusY?.name, "loss");
  assert.ok((focusY?.nameGap ?? 0) > 36);
  assert.ok(((focus.grid as { left?: number }).left ?? 0) > (focusY?.nameGap ?? 0));
});

test("max ticks set an interval, a notch stays out of the legend, and minor grid keeps contrast", () => {
  const ticks = chartOption(
    {
      columns: [
        { name: "x", type: "number" },
        { name: "y", type: "number" },
      ],
      rows: [[0, 0], [1, 10], [2, 20], [3, 40]],
    },
    { ...defaultPlotConfig(), chart: "line", x: "x", yTicks: "max", yTickMax: 4, series: [{ y: "y", axis: "left" }] },
    { ...theme, dark: true },
  );
  const y = (ticks.yAxis as Array<{ interval?: number; maxInterval?: number; splitNumber?: number }>)[0];
  assert.ok(y?.interval && y.interval > 0, `interval ${y?.interval}`);
  assert.equal(y?.maxInterval, y?.interval);
  assert.equal(y?.splitNumber, undefined);

  const box = chartOption(
    {
      columns: [
        { name: "group", type: "category" },
        { name: "value", type: "number" },
      ],
      rows: [["a", 1], ["a", 2], ["a", 3], ["a", 4], ["b", 2], ["b", 3], ["b", 5], ["b", 8]],
    },
    { ...defaultPlotConfig(), chart: "box", x: "group", boxNotch: true, series: [{ y: "value", axis: "left" }] },
    theme,
  );
  const legend = box.legend as { data?: Array<{ name?: string; itemStyle?: { color?: string; borderColor?: string } }>; bottom?: number };
  const names = (legend.data ?? []).map((item) => item.name);
  assert.equal(names.includes("Notch"), false);
  assert.equal((box.series as Array<{ name?: string }>).some((item) => item.name === "Notch"), false);
  const swatch = legend.data?.find((item) => item.name === "value");
  assert.ok(swatch?.itemStyle?.color);
  assert.notEqual(swatch?.itemStyle?.color, theme.ink);
  assert.equal(swatch?.itemStyle?.borderColor, swatch?.itemStyle?.color);
  assert.ok(((box.grid as { bottom?: number }).bottom ?? 0) >= 48);
  const tileBox = chartOption(
    {
      columns: [
        { name: "group", type: "category" },
        { name: "value", type: "number" },
      ],
      rows: [["a", 1], ["a", 2], ["a", 3], ["a", 4], ["b", 2], ["b", 3], ["b", 5], ["b", 8]],
    },
    { ...defaultPlotConfig(), chart: "box", x: "group", boxNotch: true, series: [{ y: "value", axis: "left" }] },
    theme,
    { compact: true },
  );
  const tileLegend = tileBox.legend as { top?: number; bottom?: number };
  assert.equal(tileLegend.bottom, undefined);
  assert.equal(typeof tileLegend.top, "number");
  assert.ok(((tileBox.grid as { top?: number }).top ?? 0) >= 24);

  const grid = chartOption(
    {
      columns: [
        { name: "x", type: "category" },
        { name: "y", type: "number" },
      ],
      rows: [["a", 1], ["b", 4]],
    },
    { ...defaultPlotConfig(), chart: "bar", x: "x", gridYMinor: true, series: [{ y: "y", axis: "left" }] },
    { ink: "#f3eee6", muted: "#a8a29e", line: "rgba(243,238,230,0.08)", panel: "#141210", accent: "#f0a0b8", dark: true },
  );
  const yAxis = (grid.yAxis as Array<{ splitLine?: { lineStyle?: { color?: string; width?: number; opacity?: number } }; minorSplitLine?: { lineStyle?: { color?: string; width?: number; opacity?: number } } }>)[0];
  const minor = yAxis?.minorSplitLine?.lineStyle;
  const major = yAxis?.splitLine?.lineStyle;
  assert.equal(minor?.color, "rgba(243, 238, 230, 0.55)");
  assert.equal(minor?.width, 0.65);
  assert.equal(minor?.opacity, 1);
  assert.equal(major?.color, "rgba(243, 238, 230, 0.55)");
  assert.equal(major?.width, 1);
  assert.ok((major?.width ?? 0) >= (minor?.width ?? 0));
  const majorAlpha = Number(major?.color?.match(/[\d.]+\)/)?.[0]?.replace(")", ""));
  const minorAlpha = Number(minor?.color?.match(/[\d.]+\)/)?.[0]?.replace(")", ""));
  assert.ok(majorAlpha >= minorAlpha);

  const light = chartOption(
    {
      columns: [
        { name: "x", type: "category" },
        { name: "y", type: "number" },
      ],
      rows: [["a", 1], ["b", 4]],
    },
    { ...defaultPlotConfig(), chart: "bar", x: "x", gridYMinor: true, minorGridAlpha: 0.2, series: [{ y: "y", axis: "left" }] },
    { ink: "#1c1915", muted: "#6d675e", line: "rgba(28,25,21,0.08)", panel: "#fffcf7", accent: "#5346d6", dark: false },
  );
  const lightMajor = (light.yAxis as Array<{ splitLine?: { lineStyle?: { color?: string; width?: number } } }>)[0]?.splitLine?.lineStyle;
  assert.equal(lightMajor?.color, "rgba(28, 25, 21, 0.25)");
  assert.equal(lightMajor?.width, 1);
});

test("a confusion matrix keeps class order with the first class at the top", () => {
  const option = chartOption(
    {
      columns: [
        { name: "actual", type: "category" },
        { name: "predicted", type: "category" },
        { name: "count", type: "number" },
      ],
      rows: [
        ["cat", "cat", 48],
        ["cat", "dog", 4],
        ["dog", "dog", 44],
        ["bird", "bird", 51],
        ["deer", "deer", 46],
      ],
    },
    { ...defaultPlotConfig(), chart: "heatmap", x: "actual", series: [{ y: "predicted", axis: "left" }, { y: "count", axis: "left" }] },
    theme,
    { compact: true, showTitle: false },
  );
  const x = option.xAxis as { data?: string[] };
  const y = option.yAxis as { data?: string[]; inverse?: boolean };
  assert.deepEqual(x.data, ["cat", "dog", "bird", "deer"]);
  assert.deepEqual(y.data, ["cat", "dog", "bird", "deer"]);
  assert.equal(y.inverse, true);
});

test("a scatter with many points draws its markers, a dense line hides them", () => {
  const theme = { ink: "#111", muted: "#666", line: "#ddd", panel: "#fff", accent: "#f0a0b8", dark: false };
  const frame = {
    columns: [
      { name: "x", type: "number" as const },
      { name: "y", type: "number" as const },
    ],
    rows: Array.from({ length: 200 }, (_, index) => [index, (index * 7) % 13]),
  };
  const config = defaultPlotConfig();
  config.x = "x";
  config.series = [{ y: "y", axis: "left" }];
  config.chart = "scatter";
  const scatter = (chartOption(frame, config, theme).series as Array<{ type: string; symbol: string }>)[0];
  assert.equal(scatter?.type, "scatter");
  assert.equal(scatter?.symbol, "circle");
  config.chart = "line";
  const line = (chartOption(frame, config, theme).series as Array<{ symbol: string }>)[0];
  assert.equal(line?.symbol, "none");
});

test("a box plot leaves empty cells out instead of counting them as zero", () => {
  const theme = { ink: "#111", muted: "#666", line: "#ddd", panel: "#fff", accent: "#f0a0b8", dark: false };
  const config = defaultPlotConfig();
  config.chart = "box";
  config.x = "group";
  config.series = [{ y: "mass", axis: "left" }];
  const frame = {
    columns: [
      { name: "group", type: "category" as const },
      { name: "mass", type: "number" as const },
    ],
    rows: [["a", 3700], ["a", 3800], ["a", null], ["a", ""], ["a", 3900], ["a", 4000]],
  };
  const option = chartOption(frame, config, theme);
  const box = (option.series as Array<{ type: string; data: number[][] }>).find((series) => series.type === "boxplot");
  assert.equal(box?.data[0]?.[0], 3700);
  const outliers = (option.series as Array<{ name?: string }>).find((series) => series.name === "Outliers");
  assert.equal(outliers, undefined);
});

test("category labels turn only when the chart is too narrow for them, and print leaves out the zoom slider", () => {
  const frame = { columns: [{ name: "variant", type: "category" as const }, { name: "accuracy", type: "number" as const }], rows: [["baseline", 71.2], ["no-dropout", 68.4], ["no-augment", 66.9], ["small-lr", 73.5], ["full", 78.1]] };
  const config = { ...defaultPlotConfig(), chart: "bar" as const, x: "variant", series: [{ y: "accuracy", axis: "left" as const }] };
  const rotate = (option: Record<string, unknown>) => ((option.xAxis as { axisLabel?: { rotate?: number } }).axisLabel?.rotate ?? 0);
  assert.equal(rotate(chartOption(frame, config, theme, { compact: true, width: 760 })), 0, "a page-wide card has room");
  assert.equal(rotate(chartOption(frame, config, theme, { compact: true, width: 260 })), 32, "a small tile turns them");
  assert.equal(rotate(chartOption(frame, config, theme)), 0, "the studio guesses from the labels alone");
  const screen = chartOption(frame, config, theme);
  const print = chartOption(frame, config, theme, { print: true, width: 720 });
  assert.equal((screen.dataZoom as unknown[]).length, 2);
  assert.equal((print.dataZoom as unknown[]).length, 0, "a picture has nothing to drag");
  assert.ok(((screen.grid as { bottom: number }).bottom) > ((print.grid as { bottom: number }).bottom), "the slider's room is only kept on screen");
});

test("tick and legend text keep 12 px on screen and the chosen size in a still picture", () => {
  const config = { ...defaultPlotConfig(), chart: "line" as const, x: "step", series: [{ y: "loss", axis: "left" as const }] };
  const frame = { columns: [{ name: "step", type: "number" as const }, { name: "loss", type: "number" as const }], rows: [[1, 0.9], [2, 0.7]] };
  const screen = chartOption(frame, config, theme);
  const y = (screen.yAxis as Array<{ axisLabel?: { fontSize?: number } }>)[0];
  assert.equal(y?.axisLabel?.fontSize, 12);
  assert.equal((screen.legend as { textStyle?: { fontSize?: number } }).textStyle?.fontSize, 12);
  const still = chartOption(frame, { ...config, fontSize: 9 }, theme, { print: true });
  assert.equal((still.yAxis as Array<{ axisLabel?: { fontSize?: number } }>)[0]?.axisLabel?.fontSize, 8);
});

test("an axis shared by two measures leaves its name to the legend; one measure split by colour keeps it", () => {
  const frame = {
    columns: [{ name: "step", type: "number" as const }, { name: "loss", type: "number" as const }, { name: "accuracy", type: "number" as const }, { name: "model", type: "category" as const }],
    rows: [[1, 0.9, 0.5, "a"], [1, 0.8, 0.6, "b"], [2, 0.7, 0.7, "a"], [2, 0.6, 0.8, "b"]],
  };
  const two = chartOption(frame, { ...defaultPlotConfig(), chart: "line", x: "step", series: [{ y: "loss", axis: "left" }, { y: "accuracy", axis: "left" }] }, theme);
  assert.equal((two.yAxis as Array<{ name?: string }>)[0]?.name, "");
  const split = chartOption(frame, { ...defaultPlotConfig(), chart: "line", x: "step", colorBy: "model", series: [{ y: "loss", axis: "left" }] }, theme);
  assert.equal((split.yAxis as Array<{ name?: string }>)[0]?.name, "loss");
});

test("a very large table (200,000 rows × 12 series) draws as a line, histogram, violin and heatmap without a RangeError", () => {
  const theme = { ink: "#111", muted: "#666", line: "#ddd", panel: "#fff", accent: "#be185d", dark: false };
  const names = Array.from({ length: 12 }, (_, index) => `s${index + 1}`);
  const frame = {
    columns: [{ name: "x", type: "number" as const }, ...names.map((name) => ({ name, type: "number" as const }))],
    rows: Array.from({ length: 200_000 }, (_, row) => [row, ...names.map((_, series) => Math.sin(row / (500 + series * 37)) * (series + 1) + (row === 123_456 ? 1e6 : 0))]),
  };
  for (const chart of ["line", "histogram", "violin", "heatmap"] as const) {
    const config = defaultPlotConfig();
    config.x = "x";
    config.series = names.map((y) => ({ y, axis: "left" as const }));
    config.chart = chart;
    assert.doesNotThrow(() => chartOption(frame, config, theme), chart);
  }
});

test("a date column on x is a time axis over the data's own range, with date ticks and a dated tooltip", () => {
  const weeks = ["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02"];
  const frame = {
    columns: [{ name: "Week", type: "date" as const }, { name: "Channel", type: "category" as const }, { name: "Minutes", type: "number" as const }],
    rows: weeks.flatMap((week, index) => [[week, "Email", 180 - index * 10], [week, "Chat", 14 - index]]),
  };
  const config = { ...defaultPlotConfig(), chart: "line" as const, x: "Week", colorBy: "Channel", series: [{ y: "Minutes", axis: "left" as const }] };
  const option = chartOption(frame, config, theme);
  const x = option.xAxis as { type?: string; min?: unknown; max?: unknown; minInterval?: number; axisLabel: { formatter: (value: number) => string } };
  assert.equal(x.type, "time");
  assert.deepEqual([x.min, x.max], ["dataMin", "dataMax"], "the axis spans the data, not from 0");
  assert.equal(x.minInterval, 86_400_000, "whole days get no ticks between midnights");
  assert.equal((option as { useUTC?: boolean }).useUTC, true);
  const first = Date.parse("2026-10-05");
  assert.equal(x.axisLabel.formatter(first), "Oct 5");
  const points = (option.series as Array<{ data: Array<[number, number] | null> }>)[0]!.data;
  assert.deepEqual(points[0], [first, 180], "points keep their date as the x value");
  const tip = (option.tooltip as { formatter: (params: unknown) => string }).formatter([{ axisValue: first, seriesName: "Email", data: [first, 180] }]);
  assert.match(tip, /^2026-10-05<br\/>Email: 180/);

  // A bar chart over dates keeps its categories, labelled as dates.
  const bars = chartOption(frame, { ...config, chart: "bar" }, theme);
  const category = bars.xAxis as { type?: string; data: string[]; axisLabel: { formatter: (value: string) => string } };
  assert.equal(category.type, "category");
  assert.equal(category.axisLabel.formatter(category.data[0]!), "Oct 5");
});

test("date ticks fit the span: years, months, days, then times", async () => {
  const { dateTick, dateTip } = await import("./option.js");
  const day = 86_400_000;
  const when = Date.parse("2026-10-05T00:00:00Z");
  assert.equal(dateTick(when, 5 * 365 * day), "2026");
  assert.equal(dateTick(when, 200 * day), "Oct 2026");
  assert.equal(dateTick(when, 30 * day), "Oct 5");
  assert.equal(dateTick(when + 14.5 * 3_600_000, day / 2), "14:30");
  assert.equal(dateTip(when), "2026-10-05");
  assert.equal(dateTip(when + 14.5 * 3_600_000), "2026-10-05 14:30");
});

test("a subtitle and a legend on top push the plot down so the top tick label clears them", () => {
  const frame = { columns: [{ name: "step", type: "number" as const }, { name: "loss", type: "number" as const }], rows: [[1, 0.9], [2, 0.7]] };
  const config = { ...defaultPlotConfig(), chart: "line" as const, x: "step", series: [{ y: "loss", axis: "left" as const }], title: "Loss" };
  const top = (option: Record<string, unknown>) => (option.grid as { top: number }).top;
  const titled = chartOption(frame, config, theme);
  assert.equal(top(titled), 36, "a title alone keeps the room it had");
  const subtitled = chartOption(frame, { ...config, subtitle: "Mean over 3 seeds" }, theme);
  assert.ok(top(subtitled) >= 56, `the subtitle's line and a gap: ${top(subtitled)}`);
  const legendTop = chartOption(frame, { ...config, subtitle: "Mean over 3 seeds", legend: "top" }, theme);
  const legend = legendTop.legend as { top: number };
  assert.ok(legend.top > 40, "the legend sits under the subtitle, not on it");
  assert.ok(top(legendTop) >= legend.top + 24, "and the plot under the legend");
  const box = chartOption({ columns: [{ name: "group", type: "category" as const }, { name: "ms", type: "number" as const }], rows: [["a", 1], ["a", 2], ["b", 3]] }, { ...config, chart: "box", x: "group", series: [{ y: "ms", axis: "left" }], subtitle: "n = 3" }, theme);
  assert.ok(top(box) >= 56, "every chart kind keeps the same room");
});

test("bars over many dates keep one bar per date with labels that differ, and show only what fits", () => {
  const day = 86_400_000;
  const start = Date.parse("2026-07-06");
  const weekly = Array.from({ length: 19 }, (_, index) => new Date(start + index * 7 * day).toISOString().slice(0, 10));
  const frame = { columns: [{ name: "Week", type: "date" as const }, { name: "Orders", type: "number" as const }], rows: weekly.map((week, index) => [week, 100 + index]) };
  const option = chartOption(frame, { ...defaultPlotConfig(), chart: "bar", x: "Week", series: [{ y: "Orders", axis: "left" }] }, theme);
  const axis = option.xAxis as { data: string[]; axisLabel: { interval: unknown; hideOverlap: boolean; formatter: (value: string) => string } };
  assert.equal(axis.data.length, 19, "a bar for every week over 126 days");
  const labels = axis.data.map((value) => axis.axisLabel.formatter(value));
  assert.equal(new Set(labels).size, 19, `every week has its own label: ${labels.join(", ")}`);
  assert.equal(labels[0], "Jul 6");
  assert.deepEqual([axis.axisLabel.interval, axis.axisLabel.hideOverlap], ["auto", true]);

  const monthly = Array.from({ length: 24 }, (_, index) => `${2025 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`);
  const months = chartOption({ ...frame, rows: monthly.map((month, index) => [month, index]) }, { ...defaultPlotConfig(), chart: "bar", x: "Week", series: [{ y: "Orders", axis: "left" }] }, theme);
  const monthAxis = months.xAxis as { data: string[]; axisLabel: { formatter: (value: string) => string } };
  assert.deepEqual([monthAxis.axisLabel.formatter(monthAxis.data[0]!), monthAxis.axisLabel.formatter(monthAxis.data[23]!)], ["Jan 2025", "Dec 2026"]);

  // A combo over dates is on categories, as its export is.
  const combo = chartOption(frame, { ...defaultPlotConfig(), chart: "combo", x: "Week", series: [{ y: "Orders", axis: "left", mark: "bar" }] }, theme);
  assert.equal((combo.xAxis as { type: string }).type, "category");
});

test("on a time axis a vertical line at a text date sits on that UTC day, and plain years are years", () => {
  const frame = { columns: [{ name: "Day", type: "date" as const }, { name: "n", type: "number" as const }], rows: [["2026-10-05", 1], ["2026-10-19", 2]] };
  const config = { ...defaultPlotConfig(), chart: "line" as const, x: "Day", series: [{ y: "n", axis: "left" as const }], annotations: [{ id: "v", kind: "vline" as const, x: "2026-10-12", label: "Launch", color: "#0072B2", style: "dashed" as const }] };
  const option = chartOption(frame, config, theme);
  const lines = (option.series as Array<{ markLine?: { data: Array<{ xAxis?: unknown }> } }>)[0]!.markLine!.data;
  assert.equal(lines.find((line) => line.xAxis !== undefined)?.xAxis, Date.UTC(2026, 9, 12));

  const years = chartOption({ columns: [{ name: "Year", type: "date" as const }, { name: "n", type: "number" as const }], rows: [[2021, 1], [2023, 2], ["2025", 3]] }, { ...config, x: "Year", annotations: [] }, theme);
  const points = (years.series as Array<{ data: Array<[number, number]> }>)[0]!.data;
  assert.deepEqual(points.map((point) => point[0]), [Date.UTC(2021, 0, 1), Date.UTC(2023, 0, 1), Date.UTC(2025, 0, 1)]);
  assert.equal((years.xAxis as { axisLabel: { formatter: (value: number) => string } }).axisLabel.formatter(Date.UTC(2023, 0, 1)), "2023");
});

test("a small tile with a subtitle leaves room for it", () => {
  const frame = { columns: [{ name: "step", type: "number" as const }, { name: "loss", type: "number" as const }], rows: [[1, 0.9], [2, 0.7]] };
  const config = { ...defaultPlotConfig(), chart: "line" as const, x: "step", series: [{ y: "loss", axis: "left" as const }], title: "Loss" };
  const top = (option: Record<string, unknown>) => (option.grid as { top: number }).top;
  assert.equal(top(chartOption(frame, config, theme, { compact: true })), 22, "a title alone keeps its room");
  assert.ok(top(chartOption(frame, { ...config, subtitle: "Mean over 3 seeds" }, theme, { compact: true })) >= 50);
});
