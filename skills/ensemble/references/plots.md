---
name: plots
title: Plots and charts
when: charts and plots from a file in Files, a dataset, a page's table or numbers in chat (bar, line, scatter, histogram, box, heatmap, pie, combo); changing a plot
tools: hub_list_datasets, hub_get_dataset, hub_import_dataset, hub_list_plots, hub_get_plot, hub_create_plot, hub_update_plot, hub_list_files, hub_view_file, hub_manage_record
module: plots
match: \b(plots?|charts?|graphs? of|bar (chart|graph|plot)|histograms?|scatter|line (chart|graph|plot)|pie|donut|heat ?map|box ?plot|violin|waterfall|visuali[sz]e|datasets?|trend)\b
paths: /plots
mentions: plot, dataset
---
A plot is drawn from a dataset (a table in Plots): get the data in, read its columns, then create the plot.

1. The data
- A dataset already: hub_list_datasets (query), or its id from a mention.
- A CSV, TSV or Excel file in Files: hub_list_files, then hub_import_dataset with fileId (and sheet for a workbook with several tabs), without reading the file into chat first.
- Numbers in the message or a table on a page: hub_import_dataset with name and text as CSV, header row first.
2. The columns: hub_get_dataset gives names, types (number, date, category, text) and preview rows. Use those exact names; a missing column: say which and ask. Never invent a number.
3. Create: hub_create_plot with title, datasetId and config. Change one: hub_get_plot, then hub_update_plot with only what changes. One plot per request unless they asked for more.

The chart (config.chart)
- Categories: bar (bar-horizontal for long names); parts per category: stacked-bar, stacked-bar-100.
- Over time: line, area, stacked-area, step. Two measures with different units: combo, each series with mark bar or line and axis left or right.
- Two numbers: scatter; a third as size: bubble.
- One number's spread: histogram (binCount), box or violin per category (x the category).
- Share of a total, few categories: pie or donut. Two categories and a value: heatmap. Running gains and losses: waterfall.

Config
- x: the x column. series: [{ y, axis left or right, agg sum, mean, count or median, mark bar or line }]. colorBy: a category column that splits the series.
- agg (whole plot), sort (x-asc, y-desc…), filter { column, op eq, contains, gt or lt, value }.
- title, subtitle, xTitle, yTitleLeft, yTitleRight, legend (top, bottom, left, right, none), yLogLeft, xTickRotate (-45 for long labels), palette (okabe-ito, tableau10, set2, viridis, rdbu, accent).
- annotations: hline (a target), vline (a date), band, linear (a trend line).

Examples
- "Bar chart of revenue by region from sales.xlsx": hub_list_files "sales", hub_import_dataset, hub_get_dataset, then hub_create_plot { chart: "bar", x: "Region", series: [{ y: "Revenue", agg: "sum" }], sort: "y-desc" }.
- "Monthly signups against churn rate": combo, series [{ y: "Signups", mark: "bar" }, { y: "Churn rate", mark: "line", axis: "right" }].
- "Response times by service": box, x "Service", series [{ y: "Response ms" }].
