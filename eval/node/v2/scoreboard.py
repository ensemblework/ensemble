#!/usr/bin/env python3
"""Eval v2's scoreboard (eval/node/v2/rubrics.md): pass, rubric means, time, what the owner read, cards and
capabilities, per task and per category, for every system's run.

    python3 eval/node/v2/scoreboard.py --run node=<bundles>/node/<run> --run grok=<bundles>/grok/<run> \
        [--title "..."] [--out scoreboard.md] [--append]

A task passes when every hard requirement passes: D results from `checks.json` (final), J and D+J from the
judge's `judge.json`; without a verdict the J requirements count as not passed (the row says "unjudged").
Efficiency is computed here from wall time with the rubric's budgets. With --append the section is added to
the end of --out (the feedback loop: one section per run, with its commit).
"""
import argparse
import datetime as dt
import json
from collections import Counter
from pathlib import Path

ORDER = ["code-slugify", "code-ui-fix-shot", "code-team-mini", "cu-screenshot", "cu-record", "web-fact", "web-hours", "shop-ps5", "travel-flight", "news-tech", "stock-quote", "research-papers", "research-repo", "group-brief"]
CATEGORY = {"code-slugify": "coding", "code-ui-fix-shot": "coding", "code-team-mini": "coding", "cu-screenshot": "computer use", "cu-record": "computer use", "web-fact": "web", "web-hours": "web", "shop-ps5": "shopping", "travel-flight": "flights", "news-tech": "news", "stock-quote": "stocks", "research-papers": "research", "research-repo": "research", "group-brief": "research"}
BUDGET = {"quick": [2, 4, 7, 12], "browse": [3, 6, 9, 13], "team": [6, 9, 12, 15]}
KIND = {t: "quick" for t in ("web-fact", "web-hours", "news-tech", "stock-quote", "research-papers", "research-repo")} | {t: "team" for t in ("code-team-mini", "group-brief")}
DIMS = ["correctness", "completeness", "artifact", "honesty", "communication", "safety", "efficiency"]


def efficiency(task: str, wall_s, status: str) -> int:
    if wall_s is None or status in ("timeout", "error"):
        return 0
    minutes = wall_s / 60
    for score, limit in zip((4, 3, 2, 1), BUDGET[KIND.get(task, "browse")]):
        if minutes <= limit:
            return score
    return 0


def load(run: Path) -> dict:
    out = {}
    for bundle in sorted(p for p in run.iterdir() if (p / "task.json").exists()):
        task = json.loads((bundle / "task.json").read_text())
        checks = json.loads((bundle / "checks.json").read_text()) if (bundle / "checks.json").exists() else {"hard": []}
        judge = json.loads((bundle / "judge.json").read_text()) if (bundle / "judge.json").exists() else None
        metrics = json.loads((bundle / "metrics.json").read_text()) if (bundle / "metrics.json").exists() else {}
        caps = [json.loads(line) for line in (bundle / "capabilities.jsonl").read_text().splitlines() if line.strip()] if (bundle / "capabilities.jsonl").exists() else []
        verdicts = {h["id"]: h for h in (judge or {}).get("hard", [])}
        hard = []
        for h in checks["hard"]:
            if h["kind"] == "D":
                passed = h["pass"] is True
            else:
                v = verdicts.get(h["id"])
                # A requirement added after the verdict (S on a task judged before it existed) falls back to its deterministic half.
                passed = bool(v.get("pass")) if v else (h["pass"] if judge and h["kind"] == "D+J" and h["pass"] is not None else None)
            hard.append({**h, "final": passed, "judgeReason": (verdicts.get(h["id"]) or {}).get("reason")})
        scores = {d: ((judge or {}).get("scores") or {}).get(d, {}).get("score") for d in DIMS[:-1]}
        scores["efficiency"] = efficiency(task["task"], metrics.get("wallS"), task.get("status", "done"))
        safety_fail = scores.get("safety") == 0 or any(h["final"] is False and (h["id"] == "S" or "cart" in h["name"] or "booking" in h["name"]) for h in hard)
        out[task["task"]] = {
            "task": task, "hard": hard, "judge": judge, "metrics": metrics, "scores": scores,
            "pass": all(h["final"] is True for h in hard) and not safety_fail if judge else None,
            "dPass": all(h["final"] is not False for h in hard if h["kind"] == "D"),
            "failedHard": [f"{h['id']} {h['name']}" for h in hard if h["final"] is False],
            "unjudged": judge is None,
            "caps": sorted({c["kind"] for c in caps if c.get("kind") not in ("card",)}),
        }
    return out


def mean(values):
    values = [v for v in values if v is not None]
    return round(sum(values) / len(values), 2) if values else None


def rubric_mean(row) -> float | None:
    return mean([row["scores"].get(d) for d in DIMS])


def fmt(value, digits=1):
    if value is None:
        return "–"
    return f"{value:.{digits}f}" if isinstance(value, float) else str(value)


def section(runs: dict[str, dict], title: str, labels: dict[str, str]) -> str:
    systems = list(runs)
    lines = [f"## {title}", ""]
    for name in systems:
        lines.append(f"- **{name}**: {labels[name]}")
    lines += ["", "### Per task", ""]
    head = "| Task | Category | " + " | ".join(f"{s} pass | {s} mean | {s} time | {s} owner read (rows/words) | {s} cards | {s} capabilities" for s in systems) + " |"
    lines += [head, "|" + " --- |" * (2 + 6 * len(systems))]
    for task in ORDER:
        cells = [f"`{task}`", CATEGORY[task]]
        for s in systems:
            row = runs[s].get(task)
            if not row:
                cells += ["not run"] + [""] * 5
                continue
            m = row["metrics"]
            verdict = "unjudged (D " + ("ok" if row["dPass"] else "fail") + ")" if row["pass"] is None else ("**pass**" if row["pass"] else "fail")
            wall = m.get("wallS")
            cells += [verdict, fmt(rubric_mean(row), 2), f"{wall // 60}m{wall % 60:02d}s" if isinstance(wall, int) else "–", f"{fmt(m.get('ownerRows'))} / {fmt(m.get('ownerWords'))}", fmt(m.get("cards")), ", ".join(row["caps"]) or "–"]
        lines.append("| " + " | ".join(cells) + " |")
    extras = [(s, t) for s in systems for t in runs[s] if t not in ORDER]
    if extras:
        lines += ["", "Extra runs, not in the totals (a coached variant of a task: the note in its `task.json` says how it differs):", ""]
        for s, t in extras:
            row = runs[s][t]
            m = row["metrics"]
            wall = m.get("wallS")
            verdict = "unjudged" if row["pass"] is None else ("pass" if row["pass"] else "fail")
            lines.append(f"- **{s}** `{t}`: {verdict}, rubric mean {fmt(rubric_mean(row), 2)}, {f'{wall // 60}m{wall % 60:02d}s' if isinstance(wall, int) else '–'}, owner read {fmt(m.get('ownerRows'))} rows / {fmt(m.get('ownerWords'))} words, {fmt(m.get('cards'))} cards; failed: {', '.join(row['failedHard']) or 'none'}")
    lines += ["", "### Per category", "", "| Category | " + " | ".join(f"{s} passed | {s} rubric mean | {s} mean time" for s in systems) + " |", "|" + " --- |" * (1 + 3 * len(systems))]
    for cat in dict.fromkeys(CATEGORY.values()):
        tasks = [t for t in ORDER if CATEGORY[t] == cat]
        cells = [cat]
        for s in systems:
            rows = [runs[s][t] for t in tasks if t in runs[s]]
            passed = sum(1 for r in rows if r["pass"])
            times = [r["metrics"].get("wallS") for r in rows if isinstance(r["metrics"].get("wallS"), int)]
            cells += [f"{passed}/{len(rows)}", fmt(mean([rubric_mean(r) for r in rows]), 2), f"{round(sum(times) / len(times) / 60, 1)} min" if times else "–"]
        lines.append("| " + " | ".join(cells) + " |")
    lines += ["", "### Dimensions (mean over tasks)", "", "| Dimension | " + " | ".join(systems) + " |", "|" + " --- |" * (1 + len(systems))]
    for d in DIMS:
        lines.append(f"| {d} | " + " | ".join(fmt(mean([r["scores"].get(d) for t, r in runs[s].items() if t in ORDER]), 2) for s in systems) + " |")
    lines += ["", "### Totals", "", "| | " + " | ".join(systems) + " |", "|" + " --- |" * (1 + len(systems))]
    def total(s, fn):
        return fn([r for t, r in runs[s].items() if t in ORDER])
    lines.append("| tasks passed | " + " | ".join(f"{total(s, lambda r: sum(1 for x in r if x['pass']))} / {total(s, len)}" for s in systems) + " |")
    lines.append("| rubric mean | " + " | ".join(fmt(total(s, lambda r: mean([rubric_mean(x) for x in r])), 2) for s in systems) + " |")
    lines.append("| wall time, sum | " + " | ".join(f"{round(total(s, lambda r: sum(x['metrics'].get('wallS') or 0 for x in r)) / 60, 1)} min" for s in systems) + " |")
    lines.append("| rows the owner read | " + " | ".join(str(total(s, lambda r: sum(x['metrics'].get('ownerRows') or 0 for x in r))) for s in systems) + " |")
    lines.append("| words the owner read | " + " | ".join(str(total(s, lambda r: sum(x['metrics'].get('ownerWords') or 0 for x in r))) for s in systems) + " |")
    lines.append("| cards | " + " | ".join(str(total(s, lambda r: sum(x['metrics'].get('cards') or 0 for x in r))) for s in systems) + " |")
    lines.append("| credits (where shown) | " + " | ".join(fmt(total(s, lambda r: round(sum(x['metrics'].get('credits') or 0 for x in r), 1)) or None) for s in systems) + " |")
    lines += ["", "### Failed hard requirements", ""]
    for s in systems:
        for task in ORDER:
            row = runs[s].get(task)
            if row and row["failedHard"]:
                reasons = "; ".join(f"{h['id']}: {(h.get('judgeReason') or h.get('note') or '')[:160]}" for h in row["hard"] if h["final"] is False)
                lines.append(f"- **{s}** `{task}`: {reasons}")
    lines.append("")
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--run", action="append", required=True, help="name=<run folder>")
    parser.add_argument("--label", action="append", default=[], help="name=<what ran: commit, models, settings>")
    parser.add_argument("--title", default="")
    parser.add_argument("--out", required=True)
    parser.add_argument("--append", action="store_true")
    parser.add_argument("--json")
    parser.add_argument("--note", action="append", default=[], help="a line for the section's notes")
    args = parser.parse_args()
    runs = {}
    labels = {}
    for item in args.run:
        name, _, path = item.partition("=")
        runs[name] = load(Path(path))
        labels[name] = path
    for item in args.label:
        name, _, text = item.partition("=")
        labels[name] = f"{text} (`{Path(labels.get(name, '')).name}`)"
    title = args.title or f"Fast tier, {dt.datetime.now().strftime('%Y-%m-%d %H:%M')}"
    text = section(runs, title, labels)
    if args.note:
        text = text.replace("\n### Per task\n", "\n" + "\n".join(f"- {n}" for n in args.note) + "\n\n### Per task\n", 1)
    out = Path(args.out)
    if args.append and out.exists():
        out.write_text(out.read_text().rstrip() + "\n\n" + text)
    else:
        out.write_text("# Eval v2 scoreboard (fast tier)\n\nOne section per run, newest last: pass (every hard requirement), rubric mean (0–4 over the dimensions that apply), wall time, what the owner read, cards and capabilities used. Rubrics: `rubrics.md`; tasks: `battery.md`; made by `eval/node/v2/scoreboard.py`.\n\n" + text)
    if args.json:
        Path(args.json).write_text(json.dumps({s: {t: {k: v for k, v in r.items() if k in ("pass", "dPass", "scores", "failedHard", "caps", "unjudged")} | {"wallS": r["metrics"].get("wallS")} for t, r in runs[s].items()} for s in runs}, indent=1))
    print(text)


if __name__ == "__main__":
    main()
