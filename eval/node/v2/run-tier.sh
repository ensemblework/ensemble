#!/usr/bin/env bash
# Eval v2 fast tier, the feedback loop: run Ensemble Node's suite:v2 on a checkout, grade it, and prepare the
# blind judge packets (eval/node/v2/, docs/42 "The v2 fast tier").
#
#   eval/node/v2/run-tier.sh [--checkout <dir>] [--tasks <ids>] [--lab <eval-v2 folder>] [--card-delay <s>]
#
# Runs the tasks in two processes through the shared memory gate (ensemble-heavy.sh eval: 8 GB, two slots
# machine-wide), as the owner's Copilot (nodes gpt-6.1-terra, coding sessions mai-code-2, both medium),
# realistic, cards answered after 30 s. Bundles go to <lab>/runs/node/<YYYY-MM-DDTHH-MM>-<commit>; the
# deterministic references are captured first; then grade.py runs and judge.py prepares one packet per task
# in /tmp/v2-judge/p. Judging itself (Claude Opus 5.5 at extra-high effort, one fresh context per packet)
# is the next step: give each packet's PROMPT.md to a fresh judge, then `judge.py collect` and `scoreboard.py`.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
checkout="$(cd "$here/../../.." && pwd)"
lab="/home/akash/codes/node-brain-lab/eval-v2"
tasks_a="code-team-mini,cu-screenshot,cu-record,web-fact,web-hours,news-tech,stock-quote"
tasks_b="code-slugify,code-ui-fix-shot,shop-ps5,travel-flight,research-papers,research-repo,group-brief"
delay=30
gate="${ENSEMBLE_HEAVY:-/home/akash/codes/ensemble-heavy.sh}"
while [ $# -gt 0 ]; do
  case "$1" in
    --checkout) checkout="$(cd "$2" && pwd)"; shift 2;;
    --lab) lab="$2"; shift 2;;
    --tasks) tasks_a="$2"; tasks_b=""; shift 2;;
    --card-delay) delay="$2"; shift 2;;
    *) echo "unknown argument $1" >&2; exit 64;;
  esac
done
commit="$(git -C "$checkout" rev-parse --short HEAD)"
run="$lab/runs/node/$(date +%Y-%m-%dT%H-%M)-$commit"
mkdir -p "$run"
avail=$(awk '/MemAvailable/ {print int($2/1048576)}' /proc/meminfo)
[ "$avail" -lt 6 ] && { echo "Only ${avail} GB available: wait for memory before running the tier." >&2; exit 75; }
python3 "$here/reference.py" --out "$lab/reference" >/dev/null
common=(--agent copilot-cli --model gpt-6.1-terra --effort medium --session-model mai-code-2 --judge-model gpt-6.1-terra --realistic --card-delay "$delay" --bundles "$run")
cd "$checkout/apps/hub-api"
"$gate" eval pnpm exec tsx ../../eval/node/run.ts --tasks "$tasks_a" --label "v2-$commit-a" --work-dir /tmp/nv2a "${common[@]}" > "/tmp/nv2-$commit-a.log" 2>&1 &
pid_a=$!
pid_b=""
if [ -n "$tasks_b" ]; then
  sleep 20
  "$gate" eval pnpm exec tsx ../../eval/node/run.ts --tasks "$tasks_b" --label "v2-$commit-b" --work-dir /tmp/nv2b "${common[@]}" > "/tmp/nv2-$commit-b.log" 2>&1 &
  pid_b=$!
fi
wait $pid_a ${pid_b:+$pid_b} || true
python3 "$here/reference.py" --out "$lab/reference" >/dev/null
python3 "$here/grade.py" --run "$run" --reference-dir "$lab/reference"
python3 "$here/judge.py" prepare --run "$run" --out /tmp/v2-judge/p
echo "Run: $run (logs /tmp/nv2-$commit-a.log, /tmp/nv2-$commit-b.log). Next: judge each packet above, then"
echo "  python3 $here/judge.py collect --run $run --packets /tmp/v2-judge/p"
echo "  python3 $here/scoreboard.py --run node=$run --run grok=$lab/runs/grok/2026-11-29T23-26-official --out $lab/scoreboard.md --append --title \"Fast tier at $commit\""
