#!/usr/bin/env bash
# Eval v2 fast tier, the feedback loop: run Ensemble Node's suite:v2 on a checkout, grade it, and prepare the
# blind judge packets (eval/node/v2/, docs/42 "The v2 fast tier").
#
#   NODE_EVAL_LAB=<eval-v2 folder> eval/node/v2/run-tier.sh [--checkout <dir>] [--tasks <ids>] [--lab <dir>] [--card-delay <s>] [--ensemble-web] [--free-web | --own-web]
#
# Ensemble's own web search and reading (node/web-beta.ts) is a beta, off as in production: nodes search and read with
# their agent's own web tools. --ensemble-web turns it on for the run's owners (run id ending in -ew); --free-web and
# --own-web measure it, so they turn it on too.
# --free-web: the web only through the paired computer's own search and reading (ENSEMBLE_WEB_LOCAL_ONLY=1, deep research too; news still from the Hub's keyless feeds): no
# keyed search service, none of the Hub's own search, and the agent's own web tools off (eval-v2/web-stack.md §2.4).
# --own-web: no keyed search service either, but the rest of the free path on: the computer's own search and reading
# first, then the Hub's keyless search and the agent's own web tools (what an owner without keys has).
#
# NODE_EVAL_LAB (or --lab) is the shared eval-v2 folder outside the repository: battery, rubrics, references,
# every system's bundles and the scoreboard. ENSEMBLE_HEAVY, when set, is a gate command that runs a heavy
# command as `$ENSEMBLE_HEAVY eval <command...>` (a memory-capped slot shared by every session on the machine);
# unset, each eval process runs in a systemd scope capped at 8 GB.
#
# Runs the tasks in two processes (through the gate where there is one), as the owner's Copilot (nodes gpt-6.1-terra, coding sessions mai-code-2, both medium),
# realistic, cards answered after 30 s. Bundles go to <lab>/runs/node/<YYYY-MM-DDTHH-MM>-<commit>; the
# deterministic references are captured first; then grade.py runs and judge.py prepares one packet per task
# in /tmp/v2-judge/p. Judging itself (Claude Opus 5.5 at extra-high effort, one fresh context per packet)
# is the next step: give each packet's PROMPT.md to a fresh judge, then `judge.py collect` and `scoreboard.py`.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
checkout="$(cd "$here/../../.." && pwd)"
lab="${NODE_EVAL_LAB:-}"
tasks_a="code-team-mini,cu-screenshot,cu-record,web-fact,web-hours,news-tech,stock-quote"
tasks_b="code-slugify,code-ui-fix-shot,shop-ps5,travel-flight,research-papers,research-repo,group-brief"
delay=30
gate="${ENSEMBLE_HEAVY:-}"
free=""
web=""
while [ $# -gt 0 ]; do
  case "$1" in
    --checkout) checkout="$(cd "$2" && pwd)"; shift 2;;
    --lab) lab="$2"; shift 2;;
    --tasks) tasks_a="$2"; tasks_b=""; shift 2;;
    --card-delay) delay="$2"; shift 2;;
    --ensemble-web) web="--ensemble-web"; shift;;
    --free-web) free="-free"; web="--ensemble-web"; shift;;
    --own-web) free="-own"; web="--ensemble-web"; shift;;
    *) echo "unknown argument $1" >&2; exit 64;;
  esac
done
[ -n "$lab" ] || { echo "Set NODE_EVAL_LAB (or pass --lab) to the shared eval-v2 folder, outside this repository." >&2; exit 64; }
heavy() { if [ -n "$gate" ]; then "$gate" eval "$@"; else systemd-run --user --scope -q -p MemoryMax=8G -p MemorySwapMax=0 -- "$@"; fi; }
commit="$(git -C "$checkout" rev-parse --short HEAD)$free"
[ -n "$web" ] && [ -z "$free" ] && commit="$commit-ew"
run="$lab/runs/node/$(date +%Y-%m-%dT%H-%M)-$commit"
if [ -n "$free" ]; then
  unset BRAVE_SEARCH_API_KEY TAVILY_API_KEY SEARXNG_URL
  if [ "$free" = "-free" ]; then export ENSEMBLE_WEB_LOCAL_ONLY=1; else unset ENSEMBLE_WEB_LOCAL_ONLY; fi
fi
mkdir -p "$run"
avail=$(awk '/MemAvailable/ {print int($2/1048576)}' /proc/meminfo)
[ "$avail" -lt 6 ] && { echo "Only ${avail} GB available: wait for memory before running the tier." >&2; exit 75; }
python3 "$here/reference.py" --out "$lab/reference" >/dev/null
common=(${web:+$web} --agent copilot-cli --model gpt-6.1-terra --effort medium --session-model mai-code-2 --judge-model gpt-6.1-terra --realistic --card-delay "$delay" --bundles "$run")
cd "$checkout/apps/hub-api"
heavy pnpm exec tsx ../../eval/node/run.ts --tasks "$tasks_a" --label "v2-$commit-a" --work-dir /tmp/nv2a "${common[@]}" > "/tmp/nv2-$commit-a.log" 2>&1 &
pid_a=$!
pid_b=""
if [ -n "$tasks_b" ]; then
  sleep 20
  heavy pnpm exec tsx ../../eval/node/run.ts --tasks "$tasks_b" --label "v2-$commit-b" --work-dir /tmp/nv2b "${common[@]}" > "/tmp/nv2-$commit-b.log" 2>&1 &
  pid_b=$!
fi
wait $pid_a ${pid_b:+$pid_b} || true
python3 "$here/reference.py" --out "$lab/reference" >/dev/null
python3 "$here/grade.py" --run "$run" --reference-dir "$lab/reference"
python3 "$here/judge.py" prepare --run "$run" --out /tmp/v2-judge/p
echo "Run: $run (logs /tmp/nv2-$commit-a.log, /tmp/nv2-$commit-b.log). Next: judge each packet above, then"
echo "  python3 $here/judge.py collect --run $run --packets /tmp/v2-judge/p"
grok="$(ls -d "$lab"/runs/grok/*/ 2>/dev/null | tail -1)"
echo "  python3 $here/scoreboard.py --run node=$run ${grok:+--run grok=${grok%/}} --out $lab/scoreboard.md --append --title \"Fast tier at $commit\""
