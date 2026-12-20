# Matplotlib for a plot's Code view

Recipes for the scripts the plots skill describes: each runs as it is in a plot's Code view (with the dataset names changed to the person's), draws one honest, readable figure and ends with `save(fig)`. Adapted from K-Dense's matplotlib and scientific-visualization skills (K-Dense-AI/scientific-agent-skills, MIT).

## The frame every script shares

```python
from ensemble_plots import load, save, apply_style
import matplotlib.pyplot as plt

apply_style()
df = load("runs")  # a dataset by the name the person sees
fig, ax = plt.subplots(figsize=(3.25, 2.4), layout="constrained")
# draw on ax
ax.set(xlabel="Step", ylabel="Loss")
save(fig)
```

- Always the object-oriented API: `fig, ax = plt.subplots(...)`, then `ax.plot`, `ax.set(...)`. Never mix it with `plt.plot` on the same figure.
- `layout="constrained"` keeps labels, legends and colorbars inside the figure. Do not call `fig.tight_layout()` after it (it turns constrained layout off).
- `apply_style()` gives the figure Plots' publication look: a serif close to Times at 9 pt, thin lines, a light grid behind the data, no top or right spines, fonts embedded in PDF. Without it the figure has matplotlib's defaults. `apply_style("DejaVu Sans", "sans-serif", 9)` for a sans font.
- Sizes are inches: 3.25 × 2.4 is one paper column (the Plots default), 7 × 3.5 two columns.
- `load` takes a dataset name, never a path; an unknown name lists the ones that exist. There is no network and no file access, so data comes only through `load`.
- `load` reads the table as it is stored: a date column arrives as text. Turn it into dates before drawing it as dates: `df["Month"] = pd.to_datetime(df["Month"])`.

## Colour

Okabe-Ito, safe for the common forms of colour blindness, in Ensemble's order:

```python
OKABE_ITO = ["#E69F00", "#56B4E9", "#009E73", "#F0E442", "#0072B2", "#D55E00", "#CC79A7", "#000000"]
```

- Categories: Okabe-Ito (or `plt.cm.tab10` when asked). Ordered values: `viridis` or `cividis`. Values around a meaningful centre: `RdBu_r` with a centred norm. Never `jet` or another rainbow: its bright bands invent edges in the data.
- Pair colour with a second cue: a line style or marker per series, hatching on bars that must be told apart in print, or a direct label at the end of each line.
- Yellow (`#F0E442`) is faint on white: keep it for fills, not thin lines or text.

## Recipes

### Lines over time, one per group

```python
from ensemble_plots import load, save, apply_style
import matplotlib.dates as mdates
import matplotlib.pyplot as plt
import pandas as pd

apply_style()
df = load("signups")
df["Month"] = pd.to_datetime(df["Month"])  # stored as text
fig, ax = plt.subplots(figsize=(3.25, 2.4), layout="constrained")
colors = ["#0072B2", "#D55E00", "#009E73"]
styles = ["-", "--", ":"]
for (plan, rows), color, style in zip(df.groupby("Plan"), colors, styles):
    rows = rows.sort_values("Month")
    ax.plot(rows["Month"], rows["Signups"], color=color, linestyle=style, marker="o", markersize=3, label=plan)
locator = mdates.AutoDateLocator(maxticks=6)
ax.xaxis.set_major_locator(locator)
ax.xaxis.set_major_formatter(mdates.ConciseDateFormatter(locator))  # dates need no axis title
ax.set(ylabel="Signups")
ax.legend(frameon=False, ncols=3, loc="upper center", bbox_to_anchor=(0.5, -0.15))
save(fig)
```

Each line differs in colour and in dash. When the lines end far apart, a label at each line's end (`ax.annotate(plan, (last_x, last_y), xytext=(4, 0), textcoords="offset points")`) reads faster than a legend; when they end close together, keep the legend.

### Mean with its spread as a band

```python
from ensemble_plots import load, save, apply_style
import matplotlib.pyplot as plt

apply_style()
df = load("training")
stats = df.groupby("Step")["Loss"].agg(["mean", "std", "count"]).reset_index()
fig, ax = plt.subplots(figsize=(3.25, 2.4), layout="constrained")
ax.plot(stats["Step"], stats["mean"], color="#0072B2", label="Mean")
ax.fill_between(stats["Step"], stats["mean"] - stats["std"], stats["mean"] + stats["std"], color="#0072B2", alpha=0.22, linewidth=0, label="± 1 SD")
ax.set(xlabel="Step", ylabel="Loss", title=f"Loss over {int(stats['count'].max())} seeds")
ax.legend(frameon=False)
save(fig)
```

Name the band (SD, SE, 95% CI) in the legend or title. `errorbar` takes the error sizes, not the end points: `ax.errorbar(x, mean, yerr=sd)`.

### Bars, sorted, from zero

```python
from ensemble_plots import load, save, apply_style
import matplotlib.pyplot as plt

apply_style()
df = load("sales")
totals = df.groupby("Region")["Revenue"].sum().sort_values()
fig, ax = plt.subplots(figsize=(3.25, 2.4), layout="constrained")
ax.barh(totals.index, totals.values, color="#0072B2")
ax.set(xlabel="Revenue (USD)", ylabel="")
ax.xaxis.set_major_formatter(lambda value, _: f"{value / 1000:.0f}k")
save(fig)
```

Horizontal bars keep long names readable. A bar's axis starts at zero; never set a lower limit on it.

### Grouped bars with error bars

```python
from ensemble_plots import load, save, apply_style
import matplotlib.pyplot as plt
import numpy as np

apply_style()
df = load("ablation")  # columns: Variant, Metric, Mean, SD
variants = list(df["Variant"].unique())
metrics = list(df["Metric"].unique())
width = 0.8 / len(metrics)
x = np.arange(len(variants))
colors = ["#0072B2", "#E69F00", "#009E73", "#CC79A7"]
hatches = ["", "//", "..", "xx"]
fig, ax = plt.subplots(figsize=(3.25, 2.4), layout="constrained")
for i, metric in enumerate(metrics):
    rows = df[df["Metric"] == metric].set_index("Variant").reindex(variants)
    ax.bar(x + (i - (len(metrics) - 1) / 2) * width, rows["Mean"], width, yerr=rows["SD"], capsize=2,
           color=colors[i % len(colors)], hatch=hatches[i % len(hatches)], edgecolor="white", label=metric)
ax.set_xticks(x, variants)
ax.set(ylabel="Score (mean ± SD)")
ax.legend(frameon=False, ncols=len(metrics), loc="upper center", bbox_to_anchor=(0.5, -0.15))
save(fig)
```

### A distribution per group

```python
from ensemble_plots import load, save, apply_style
import matplotlib.pyplot as plt

apply_style()
df = load("latency")
groups = sorted(df["Service"].unique())
data = [df.loc[df["Service"] == name, "Response ms"].dropna() for name in groups]
fig, ax = plt.subplots(figsize=(3.25, 2.4), layout="constrained")
ax.boxplot(data, showfliers=True)
ax.set_xticks(range(1, len(groups) + 1), groups)  # works on every matplotlib, server and browser
ax.set(ylabel="Response time (ms)")
ax.set_title(f"n = {', '.join(str(len(values)) for values in data)}", fontsize=8)
save(fig)
```

Say how many observations each box has; `dropna()` leaves empty cells out instead of counting them as zero. `ax.violinplot(data)` for shapes, `ax.hist(values, bins=20)` for one group.

### A heatmap with a labelled colorbar

```python
from ensemble_plots import load, save, apply_style
import matplotlib as mpl
import matplotlib.pyplot as plt

apply_style()
df = load("changes")
table = df.pivot_table(index="Team", columns="Quarter", values="Change %", aggfunc="mean")
fig, ax = plt.subplots(figsize=(3.25, 2.6), layout="constrained")
norm = mpl.colors.CenteredNorm(vcenter=0)
image = ax.imshow(table.values, cmap="RdBu_r", norm=norm, aspect="auto", interpolation="nearest")
ax.set_xticks(range(len(table.columns)), table.columns)
ax.set_yticks(range(len(table.index)), table.index)
fig.colorbar(image, ax=ax, label="Change (%)")
save(fig)
```

A diverging map (`RdBu_r`) only around a meaningful centre; otherwise `viridis` with the default norm. Panels compared side by side share one norm and one colorbar.

### Two numbers on log axes

```python
from ensemble_plots import load, save, apply_style
import matplotlib.pyplot as plt

apply_style()
df = load("scaling")
kept = df[(df["Compute"] > 0) & (df["Loss"] > 0)]
fig, ax = plt.subplots(figsize=(3.25, 2.4), layout="constrained")
ax.scatter(kept["Compute"], kept["Loss"], s=12, color="#0072B2")
ax.set(xscale="log", yscale="log", xlabel="Compute (FLOPs, log scale)", ylabel="Loss (log scale)")
if len(kept) < len(df):
    ax.set_title(f"{len(df) - len(kept)} rows at or below zero not shown", fontsize=8)
save(fig)
```

### Small multiples instead of a crowded chart

```python
from ensemble_plots import load, save, apply_style
import matplotlib.dates as mdates
import matplotlib.pyplot as plt
import pandas as pd

apply_style()
df = load("regions")
df["Month"] = pd.to_datetime(df["Month"])
names = sorted(df["Region"].unique())
fig, axes = plt.subplots(1, len(names), figsize=(7, 2.2), sharey=True, layout="constrained")
for ax, name in zip(axes, names):
    rows = df[df["Region"] == name].sort_values("Month")
    ax.plot(rows["Month"], rows["Revenue"], color="#0072B2")
    ax.set_title(name)
    ax.xaxis.set_major_locator(mdates.AutoDateLocator(maxticks=4))
    ax.xaxis.set_major_formatter(mdates.ConciseDateFormatter(ax.xaxis.get_major_locator()))
axes[0].set_ylabel("Revenue (USD)")
save(fig)
```

`sharey=True` keeps panels comparable; panels with different scales must say so. `ConciseDateFormatter` keeps the month labels short.

## When labels collide

| Problem | Fix |
|---|---|
| Long category names overlap on x | horizontal bars (`ax.barh`), or `ax.tick_params(axis="x", labelrotation=45)` with `ha="right"` via `plt.setp(ax.get_xticklabels(), ha="right")` |
| Dates overlap | `mpl.dates.ConciseDateFormatter` with an `AutoDateLocator(maxticks=6)`, as in the line recipe; or `fig.autofmt_xdate()` (then move a legend below further down) |
| Too many ticks | `ax.xaxis.set_major_locator(mpl.ticker.MaxNLocator(6))` |
| Large numbers crowd the axis | a formatter: `ax.yaxis.set_major_formatter(lambda v, _: f"{v / 1e6:.1f}M")` |
| The legend covers data | `ax.legend(frameon=False, loc="upper center", bbox_to_anchor=(0.5, -0.18), ncols=3)`, or label lines directly and drop the legend |
| A colorbar squeezes the plot | `layout="constrained"` with `fig.colorbar(image, ax=ax)`; for several panels, one colorbar with `ax=axes` |
| Title or labels cut off | `layout="constrained"` at creation; do not combine it with `tight_layout()` |
| Too many series | small multiples, or only the series asked about |

## Before you hand it over

- Every axis has a label, with its unit; the title says what is shown.
- Bars start at zero; a log axis says so and says what was left out.
- Uncertainty is named (SD, SE, CI) with the number of observations.
- Colour carries one meaning, and something besides colour tells the series apart.
- Nothing overlaps at the figure's real size; nothing is drawn that the data does not hold.
