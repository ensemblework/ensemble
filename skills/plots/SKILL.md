---
name: plots
description: Make and change charts in Ensemble's Plots from data the person has (a file in Files, a dataset, a page's table, numbers in chat), and write matplotlib for a plot's Code view. Use when the person asks for a chart, plot, graph, histogram, scatter, heatmap, trend, distribution, or a publication figure.
license: FSL-1.1-MIT
metadata:
  audience: assistant, agent
  keywords: plot, plots, chart, charts, graph, bar chart, line chart, scatter, histogram, box plot, violin, heatmap, pie, trend, distribution, dataset, matplotlib, figure, publication figure
---

# Plots

A plot is a chart drawn from a dataset (a table in Plots) by a stored configuration; the Plots page draws it and exports it, and its Code view draws the same figure in matplotlib. You choose the data, the chart and its settings; you never invent a number. Code recipes, colour normalisation and fixes for crowded labels are `references/matplotlib.md`. The rules for honest, readable, colour-blind-safe charts are adapted from K-Dense's matplotlib and scientific-visualization skills (K-Dense-AI/scientific-agent-skills, MIT).

## First: is a chart the right answer?

- One or two numbers: say them in a sentence.
- A handful of exact values someone will look up: a table.
- Steps, parts or how things connect: a diagram (the `diagrams` skill), not a chart.
- Numbers across categories, over time, or against each other: a chart.

## Tools

- Data: `hub_list_datasets` (query), `hub_get_dataset` (columns, types and preview rows), `hub_import_dataset` (a CSV, TSV or Excel file in Files by `fileId`, with `sheet` for a workbook tab; or `text` as CSV, header row first); `hub_list_files` to find the file.
- Plots: `hub_list_plots`, `hub_get_plot` (its config and dataset; a plot space's tile by `tileId`), `hub_create_plot` (`title`, `datasetId`, `config`), `hub_update_plot` (`plotId` and only what changes). Writes wait for Apply.

## 1. The data

- A dataset already: its id from a mention or `hub_list_datasets`.
- A file in Files: `hub_list_files`, then `hub_import_dataset` with its `fileId`, without reading the file into chat first.
- Numbers in the message or a table on a page: `hub_import_dataset` with a name and the rows as CSV text.
- Then `hub_get_dataset`: use the column names exactly as it gives them, and their types (number, date, category, text). A column the request needs is not there: say which and ask. Never fill a gap, round away a value or add a row.

## 2. The chart, by the question

| The question | `chart` | Notes |
|---|---|---|
| Compare amounts across categories | `bar`; `bar-horizontal` when names are long or there are more than about 8 | `sort: "y-desc"` unless the categories have their own order (months, sizes) |
| Parts of each category | `stacked-bar`; shares: `stacked-bar-100` | at most about 6 parts; the rest as "Other" only if the data has it |
| Change over time | `line` (`step` for values that jump, `area` for one total) | x a date or ordered number; several series by `colorBy` or several `series` |
| Share of one total | `donut` or `pie`, 5 slices or fewer | more slices: a sorted bar |
| Two measures with different units over the same x | two plots side by side, or `combo` with the second on `axis: "right"` | name both units in the axis titles |
| How two numbers relate | `scatter`; a third number as size: `bubble` | log axes when values span powers of ten |
| How one number is spread | `histogram` (`binCount`), `box` or `violin` per category | box and violin: x is the category |
| A value for each pair of two categories | `heatmap` | palette `viridis`, or `rdbu` around a meaningful zero |
| Gains and losses from a start to an end | `waterfall` | |

One plot per request unless they asked for more.

## 3. Honest by construction

- Bars and areas start at zero: leave `yMinLeft` unset on a bar, stacked or area chart. Lines and points may start elsewhere, never chosen to make a small change look big.
- Say what was computed. With `agg` (`sum`, `mean`, `count`, `median`), put it in the axis title: "Mean response (ms)", "Orders (count)".
- Uncertainty is named: with an `error` column, say what it is (SD, SE, 95% CI) in the subtitle and how many observations it comes from, if the data says.
- Log axes (`xLog`, `yLogLeft`, `yLogRight`) only for positive values; say "log scale" in the axis title. Zeros and negatives cannot be drawn on one: tell the person instead of dropping them.
- A second axis only for a second unit; it can make two unrelated lines look linked, so prefer two plots when the point is comparing them.
- Missing values stay missing: do not fill them with zero; say how many there were if it matters.
- Bubble size is area: never use it for something a reader must compare precisely.

## 4. Readable

- `title` says what is shown ("Revenue by region, 2026"); `subtitle` the source, the filter or the uncertainty. Axis titles with units: `xTitle`, `yTitleLeft` ("Revenue (USD)"). A date or a category on x often needs no title.
- Long category names: `bar-horizontal`, or `xTickRotate: -45`. Never let labels overlap.
- `tickFormat` (or `xTickFormat` / `yTickFormat`): `compact` for large numbers (12k), `percent` for shares.
- Up to about 6 series in one chart; past that, a `filter` to the ones asked about, or several plots. `legend: "none"` for one series; `"top"` or `"right"` when the bottom is crowded.
- `annotations` only for a fact the person gave: `hline` for a target, `vline` for a date, `band` for a range, `linear` for a fitted trend they asked for.

## 5. Colour

- `palette`: `okabe-ito` (the default: safe for colour-blind readers) for categories; `viridis` for an ordered scale; `rdbu` only when the data has a meaningful centre (zero, a target); `tableau10` or `set2` only when asked. Never a rainbow.
- Colour is never the only cue: with several lines, give each a `lineStyle` or `marker` in its series, or label the lines directly; bars are told apart by position.
- One series takes the app's accent; leave its colour alone unless asked.

## 6. Config at a glance

`chart`; `x`; `series: [{ y, axis: "left" | "right", agg, mark: "bar" | "line" | "area" | "scatter" (combo), error, errorKind: "bar" | "band", color, lineStyle, marker, width, opacity }]`; `colorBy` (a category column that splits the series); `agg`; `sort` (`x-asc`, `x-desc`, `y-asc`, `y-desc`); `filter: { column, op: "eq" | "contains" | "gt" | "lt", value }`; `xLog`, `yLogLeft`, `yLogRight`; `yMinLeft`, `yMaxLeft`; `binCount`; `title`, `subtitle`, `xTitle`, `yTitleLeft`, `yTitleRight`; `legend`; `xTickRotate`; `tickFormat`; `palette`; `annotations: [{ id, kind: "hline", y, label } | { id, kind: "vline", x, label } | { id, kind: "band", orientation, from, to } | { id, kind: "linear", m, c }]` (every annotation needs its own `id`; `linear` is the line y = m·x + c); paper figure size: `figure` (`single`, `double`, `half`, `custom` with `widthIn` and `heightIn`) and `fontFamily` (`serif`, `sans`).

`hub_update_plot` merges the top-level fields you send, but `series` and `annotations` are replaced as a whole: to add one series or one line, send the full list (read it with `hub_get_plot` first).

Examples:

- "Bar chart of revenue by region from sales.xlsx": `hub_list_files` "sales", `hub_import_dataset`, `hub_get_dataset`, then `hub_create_plot` with `{ chart: "bar", x: "Region", series: [{ y: "Revenue", agg: "sum" }], sort: "y-desc", yTitleLeft: "Revenue (USD)" }`.
- "Monthly signups against churn rate": `{ chart: "combo", x: "Month", series: [{ y: "Signups", mark: "bar" }, { y: "Churn rate", mark: "line", axis: "right" }], yTitleLeft: "Signups", yTitleRight: "Churn rate (%)" }`.
- "Response times by service": `{ chart: "box", x: "Service", series: [{ y: "Response ms" }], yTitleLeft: "Response time (ms)" }`.
- "Training loss with the spread over seeds": `{ chart: "line", x: "Step", series: [{ y: "Loss", error: "Loss SD", errorKind: "band" }], subtitle: "Mean over seeds, band 1 SD" }`.

## 7. Matplotlib in the Code view

Each plot has a Code view: a matplotlib script that draws the same figure, run in a sandbox with no network or files (on the server, or in the browser with Pyodide). The plot tools do not write code; when the person asks for a script, give it in the reply for them to paste into Code, and Run. An agent making a figure on a computer follows the same rules in its own script.

```python
from ensemble_plots import load, save, apply_style
import matplotlib.pyplot as plt

apply_style()  # Plots' publication look: fonts, thin lines, light grid, no top or right spines
df = load("sales")  # the dataset by the name the person sees; no paths
fig, ax = plt.subplots(figsize=(3.25, 2.4), layout="constrained")
totals = df.groupby("Region")["Revenue"].sum().sort_values()
ax.barh(totals.index, totals.values, color="#0072B2")  # horizontal: long names stay readable
ax.set(xlabel="Revenue (USD)", title="Revenue by region")
save(fig)
```

- `load(name)` and `save(fig)` (or `plt.show()`) are the only way in and out. `load` gives the table as stored, so a date column is text: `df["Week"] = pd.to_datetime(df["Week"])` before drawing it as dates. numpy, pandas, matplotlib, scipy and seaborn are there; `requests`, `subprocess`, sockets and opening files are refused.
- The object-oriented API (`fig, ax = plt.subplots(...)`), `layout="constrained"`, axis labels with units, a colour-blind-safe palette and no overlapping labels, as above. Recipes for each chart and the fixes for crowded labels: `references/matplotlib.md`.
- A run stops after 20 to 45 seconds on the server and a minute in the browser: aggregate or sample a large table before drawing it.

## 8. Check, then save

1. Every column in the config is one `hub_get_dataset` returned, spelled the same.
2. The chart answers the question asked; the title says what it shows; every axis with a unit has it.
3. Read it as a stranger would: nothing overlaps, the colours mean one thing each, and nothing is drawn that the data does not hold.
4. `hub_create_plot` (or `hub_update_plot` with only what changes); do not send the write twice while it waits for Apply. Say in one line what the chart shows and any column or value you could not use.
