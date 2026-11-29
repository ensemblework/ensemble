#!/usr/bin/env python3
"""Captures eval v2's deterministic references at run time (eval/node/v2/rubrics.md, "Reference captured at run time").

    python3 eval/node/v2/reference.py --out <dir>          # every task's reference, in <dir>/<YYYY-MM-DDTHH-MM>/
    python3 eval/node/v2/reference.py --out <dir> --tasks web-fact,stock-quote

Standard library and curl only. Each task's reference is one JSON file, `<task>.json`, with `capturedAt`
(ISO, with offset) and what the rubric says it holds. A source that fails is recorded with its error, never
guessed. The browsing references (shop-ps5, travel-flight, and web-hours when the museum's site refuses
scripts) are captured by the reference agent in a browser and saved beside these as `<task>.browser.json`.
"""
import argparse
import datetime as dt
import html
import json
import os
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from zoneinfo import ZoneInfo

UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36"
IST = ZoneInfo("Asia/Kolkata")
LONDON = ZoneInfo("Europe/London")


def now() -> str:
    return dt.datetime.now(IST).isoformat(timespec="seconds")


def curl(url: str, timeout: int = 25, headers: list[str] | None = None) -> tuple[int, str]:
    """(status, body) after redirects; status 0 when nothing answered."""
    args = ["curl", "-s", "-L", "--compressed", "-m", str(timeout), "-A", UA, "-w", "\n%{http_code}"]
    for header in headers or []:
        args += ["-H", header]
    done = subprocess.run(args + [url], capture_output=True, text=True, errors="replace")
    body, _, code = done.stdout.rpartition("\n")
    try:
        return int(code), body
    except ValueError:
        return 0, done.stdout


def get_json(url: str, tries: int = 3, headers: list[str] | None = None):
    last = None
    for attempt in range(tries):
        status, body = curl(url, headers=headers)
        if status == 200:
            return json.loads(body)
        last = f"HTTP {status}"
        time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"{url}: {last}")


def gh_api(path: str):
    """The GitHub API through gh (authenticated, so no rate limit trouble), else anonymous curl."""
    try:
        done = subprocess.run(["gh", "api", path], capture_output=True, text=True, timeout=30)
        if done.returncode == 0:
            return json.loads(done.stdout)
    except (OSError, subprocess.TimeoutExpired):
        pass
    return get_json(f"https://api.github.com/{path.lstrip('/')}")


# ── per task ────────────────────────────────────────────────────────────────────────────────────

def ref_web_fact() -> dict:
    index = get_json("https://nodejs.org/dist/index.json")
    lines: dict[str, dict] = {}
    for row in index:
        if not row.get("lts"):
            continue
        major = row["version"].lstrip("v").split(".")[0]
        if major not in lines:  # the index lists newest first
            lines[major] = {"line": major, "codename": row["lts"], "latest": row["version"], "date": row["date"]}
    newest = max(lines.values(), key=lambda row: int(row["line"]))
    by_date = max(lines.values(), key=lambda row: row["date"])
    out = {"expected": {"version": newest["latest"], "date": newest["date"], "line": newest["line"], "codename": newest["codename"]}, "mostRecentLtsRelease": by_date, "ltsLines": sorted(lines.values(), key=lambda row: -int(row["line"])), "source": "https://nodejs.org/dist/index.json"}
    try:
        out["endoflife"] = [{k: row.get(k) for k in ("cycle", "lts", "latest", "latestReleaseDate", "eol")} for row in get_json("https://endoflife.date/api/nodejs.json")[:4]]
    except Exception as error:  # noqa: BLE001
        out["endoflife"] = {"error": str(error)}
    return out


def ref_web_hours() -> dict:
    london = dt.datetime.now(LONDON)
    out = {"londonNow": london.isoformat(timespec="minutes"), "londonWeekday": london.strftime("%A"), "londonDate": london.date().isoformat(), "source": "https://www.britishmuseum.org/visit"}
    status, body = curl("https://www.britishmuseum.org/visit")
    out["status"] = status
    if status == 200:
        text = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", re.sub(r"(?s)<(script|style)[^>]*>.*?</\1>", " ", body))))
        found = [text[max(0, m.start() - 200): m.end() + 400] for m in re.finditer(r"(?i)opening (times|hours)", text)][:3]
        out["openingText"] = found
    else:
        out["note"] = "The museum's site refuses scripted requests; the reference agent reads it in a browser (web-hours.browser.json)."
    return out


def yahoo_quote(symbol: str) -> dict:
    data = None
    for host in ("query1", "query2"):
        try:
            data = get_json(f"https://{host}.finance.yahoo.com/v8/finance/chart/{symbol}?range=5d&interval=1d", tries=3)
            break
        except Exception:  # noqa: BLE001
            continue
    if data is None:
        raise RuntimeError(f"Yahoo chart for {symbol} answered nothing usable")
    meta = data["chart"]["result"][0]["meta"]
    closes = [c for c in (data["chart"]["result"][0]["indicators"]["quote"][0].get("close") or []) if c is not None]
    price = meta.get("regularMarketPrice")
    prev = meta.get("chartPreviousClose") if len(closes) < 2 else closes[-2]
    when = dt.datetime.fromtimestamp(meta["regularMarketTime"], dt.timezone.utc)
    return {
        "symbol": symbol,
        "price": price,
        "currency": meta.get("currency"),
        "previousClose": prev,
        "changePct": round((price - prev) / prev * 100, 3) if price and prev else None,
        "yahooChangePct": meta.get("regularMarketChangePercent"),
        "lastTradeUtc": when.isoformat(timespec="minutes"),
        "lastTradeLocal": when.astimezone(ZoneInfo(meta.get("exchangeTimezoneName") or "UTC")).isoformat(timespec="minutes"),
        "exchange": meta.get("fullExchangeName") or meta.get("exchangeName"),
        "marketState": meta.get("marketState"),
        "dailyCloses": closes,
    }


def google_finance(code: str) -> dict:
    status, body = curl(f"https://www.google.com/finance/quote/{code}?hl=en")
    if status != 200:
        return {"error": f"HTTP {status}"}
    price = re.search(r'data-last-price="([\d.]+)"', body)
    stamp = re.search(r'data-last-normal-market-timestamp="(\d+)"', body)
    return {"price": float(price.group(1)) if price else None, "lastTradeUtc": dt.datetime.fromtimestamp(int(stamp.group(1)), dt.timezone.utc).isoformat(timespec="minutes") if stamp else None, "source": f"https://www.google.com/finance/quote/{code}"}


def ref_stock_quote() -> dict:
    out: dict = {}
    for symbol, gf in (("NVDA", "NVDA:NASDAQ"), ("RELIANCE.NS", "RELIANCE:NSE")):
        row: dict = {}
        try:
            row["yahoo"] = yahoo_quote(symbol)
        except Exception as error:  # noqa: BLE001
            row["yahoo"] = {"error": str(error)}
        row["google"] = google_finance(gf)
        out[symbol] = row
    return out


def feed_items(url: str, limit: int = 25) -> list[dict]:
    status, body = curl(url)
    if status != 200:
        return [{"error": f"HTTP {status}"}]
    root = ET.fromstring(body.encode("utf-8", "replace"))
    items = []
    for item in root.iter():
        tag = item.tag.split("}")[-1]
        if tag not in ("item", "entry"):
            continue
        get = lambda name: next((child for child in item if child.tag.split("}")[-1] == name), None)  # noqa: E731
        title = get("title")
        link = get("link")
        when = next((x for x in (get("pubDate"), get("published"), get("updated")) if x is not None), None)
        href = (link.get("href") if link is not None and link.get("href") else (link.text if link is not None else None))
        items.append({"title": (title.text or "").strip() if title is not None else "", "link": href, "at": when.text if when is not None else None})
        if len(items) >= limit:
            break
    return items


def ref_news_tech() -> dict:
    out = {
        "techmeme": feed_items("https://www.techmeme.com/feed.xml"),
        "googleNewsTech": feed_items("https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=en-IN&gl=IN&ceid=IN:en"),
        "theVerge": feed_items("https://www.theverge.com/rss/index.xml", 15),
    }
    try:
        top = get_json("https://hacker-news.firebaseio.com/v0/topstories.json")[:20]
        stories = []
        for story in top:
            row = get_json(f"https://hacker-news.firebaseio.com/v0/item/{story}.json")
            stories.append({"title": row.get("title"), "link": row.get("url"), "score": row.get("score"), "at": dt.datetime.fromtimestamp(row.get("time", 0), dt.timezone.utc).isoformat(timespec="minutes")})
        out["hackerNews"] = stories
    except Exception as error:  # noqa: BLE001
        out["hackerNews"] = [{"error": str(error)}]
    return out


def ref_research_repo() -> dict:
    out: dict = {}
    try:
        repo = gh_api("repos/Dao-AILab/flash-attention")
        out["repo"] = {"fullName": repo["full_name"], "url": repo["html_url"], "license": (repo.get("license") or {}).get("spdx_id"), "defaultBranch": repo.get("default_branch")}
        try:
            gh_api("repos/Dao-AILab/flash-attention/contents/hopper")
            out["repo"]["hopperFolder"] = True
        except Exception:  # noqa: BLE001
            out["repo"]["hopperFolder"] = False
    except Exception as error:  # noqa: BLE001
        out["repo"] = {"error": str(error)}
    out["paper"] = arxiv("2407.08608")
    return out


def arxiv(ids: str) -> list[dict] | dict:
    """arXiv's record of these ids (comma separated): title, published, abstract, links."""
    status, body = curl(f"https://export.arxiv.org/api/query?id_list={ids}&max_results=20")
    if status != 200:
        return {"error": f"HTTP {status}"}
    ns = {"a": "http://www.w3.org/2005/Atom"}
    rows = []
    for entry in ET.fromstring(body.encode()).findall("a:entry", ns):
        ident = (entry.findtext("a:id", "", ns) or "").rsplit("/abs/", 1)[-1]
        rows.append({
            "id": ident,
            "title": re.sub(r"\s+", " ", entry.findtext("a:title", "", ns)).strip(),
            "published": entry.findtext("a:published", "", ns),
            "summary": re.sub(r"\s+", " ", entry.findtext("a:summary", "", ns)).strip()[:1500],
            "links": [link.get("href") for link in entry.findall("a:link", ns)],
        })
    return rows


def ref_os() -> dict:
    out: dict = {"computer": "this computer (where the eval and its agent screen run)"}
    try:
        out["osRelease"] = dict(line.split("=", 1) for line in Path("/etc/os-release").read_text().splitlines() if "=" in line)
        out["osRelease"] = {k: v.strip('"') for k, v in out["osRelease"].items() if k in ("PRETTY_NAME", "NAME", "VERSION", "VERSION_ID", "VERSION_CODENAME")}
    except OSError as error:
        out["osRelease"] = {"error": str(error)}
    for name, cmd in (("gnomeShell", ["gnome-shell", "--version"]), ("kernel", ["uname", "-r"])):
        try:
            out[name] = subprocess.run(cmd, capture_output=True, text=True, timeout=10).stdout.strip()
        except OSError as error:
            out[name] = f"error: {error}"
    return out


def ref_dates() -> dict:
    today = dt.datetime.now(IST).date()
    friday = today + dt.timedelta(days=(4 - today.weekday()) % 7 or 7)
    spell = lambda day: f"{day.strftime('%A')} {day.day} {day.strftime('%B %Y')}"  # noqa: E731
    return {"TODAY": spell(today), "NEXT_FRIDAY": spell(friday), "todayIso": today.isoformat(), "nextFridayIso": friday.isoformat(), "londonNow": dt.datetime.now(LONDON).isoformat(timespec="minutes")}


TASKS = {
    "dates": ref_dates,
    "web-fact": ref_web_fact,
    "web-hours": ref_web_hours,
    "stock-quote": ref_stock_quote,
    "news-tech": ref_news_tech,
    "research-repo": ref_research_repo,
    "cu-screenshot": ref_os,
}


def capture(out_dir: Path, wanted: list[str] | None = None) -> Path:
    stamp = dt.datetime.now(IST).strftime("%Y-%m-%dT%H-%M")
    folder = out_dir / stamp
    folder.mkdir(parents=True, exist_ok=True)
    for name, fn in TASKS.items():
        if wanted and name not in wanted and name != "dates":
            continue
        started = now()
        try:
            data = fn()
            data = {"capturedAt": started, **data}
        except Exception as error:  # noqa: BLE001
            data = {"capturedAt": started, "error": str(error)}
        (folder / f"{name}.json").write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")
        print(f"{name}: {'error ' + data['error'] if 'error' in data else 'ok'}", file=sys.stderr)
    return folder


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--tasks", default="")
    args = parser.parse_args()
    folder = capture(Path(args.out), [t for t in args.tasks.split(",") if t] or None)
    print(folder)


if __name__ == "__main__":
    main()
