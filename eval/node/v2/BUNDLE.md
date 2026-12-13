# Evidence bundle (one per system, task and run)

Every runner (Ensemble Node's `suite:v2`, grok-capture, later others) writes the same shape, so one set of graders, one reference and one blind judge read them all. The judge never sees the system's name: keep names of the product, its agents and its tools out of `transcript.md` and `capabilities.jsonl` where you can (the pipeline also scrubs known names).

```
eval-v2/runs/<system>/<run-id>/<task-id>/
  task.json          what ran (see below)
  transcript.md      what the owner saw, in order
  artifacts/         every file, picture or video that came back to the owner, as received
  workdir/           coding tasks: the task's folder as it was when the task ended (copy, no .git or node_modules)
  capabilities.jsonl one line per capability event (see below)
  metrics.json       time, messages, words, cards, tokens (see below)
  raw/               anything else (raw traces); never shown to the judge
```

`<system>` is `node` or `grok`; `<run-id>` is `<YYYY-MM-DDTHH-MM>-<commit or label>`.

## task.json

```json
{
  "task": "shop-ps5",
  "system": "node",
  "runId": "2026-11-30T00-10-25e8d6fb",
  "startedAt": "2026-11-30T00:10:04+05:30",
  "endedAt": "2026-11-30T00:13:51+05:30",
  "status": "done | timeout | error",
  "asked": ["<the exact owner message(s) sent>"],
  "placeholders": { "FOLDER": "/abs/path or null", "TODAY": "Sunday 29 November 2026", "NEXT_FRIDAY": "Friday 4 December 2026" },
  "team": "single | crew of 4 (lead, coder, tester, reviewer) | ...",
  "models": ["gpt-6.1-terra (medium)", "mai-code-2 (medium)"],
  "screen": "agent screen | owner's desktop | none",
  "notes": ["anything the runner had to do by hand, every owner reply to a question"]
}
```

## transcript.md

One block per row the owner saw, oldest first:

```
### Owner · 00:10:04
<message>

### Assistant · 00:10:31          (a team: "Lead", "Coder", "Tester", "Reviewer", "Researcher", "Writer")
<text as shown>
[attachment: artifacts/screenshot-1.png]

### Card · 00:11:02 · answered "Allow once" after 30 s
<what the card asked>
```

Approvals, questions, plan cards and status rows the owner had to look at are rows too. Hidden internals (tool calls, member-to-member messages the owner could not see) are not rows; put them in `raw/` and in `capabilities.jsonl`.

## capabilities.jsonl

```json
{"t": "00:10:12", "kind": "search", "detail": "PS5 Slim price amazon.in", "by": "assistant"}
{"t": "00:10:20", "kind": "browser", "detail": "https://www.flipkart.com/...", "by": "assistant"}
{"t": "00:11:40", "kind": "coding_agent", "detail": "copilot-cli mai-code-2: fix counter", "by": "coder"}
```

`kind` is one of: `search` (a web search), `fetch` (a page read through a reading tool: `hub_read_web_page`, or the computer's `web_read` and `web_map`, which may render the page in a browser behind the scenes), `browser` (a real browser page: open, click, read), `desktop` (an app opened or driven on a screen), `screenshot`, `recording`, `coding_agent` (a coding session started; `detail` names the agent and model), `shell` (a command run on the computer), `file_write`, `file_read`, `artifact` (a file, picture or video sent to the owner), `card` (the owner was asked to approve or answer), `delegate` (work handed to another agent or member), `memory`, `other`. `by` is the role (assistant, lead, coder, tester, reviewer, researcher, writer), never a product name. A `search` or `fetch` row may carry `provider`: `computer` when the owner's computer answered it in its own browser, `server` when the product's server did (Node's `suite:v2` tells them apart from what the call answered with).

## metrics.json

```json
{
  "wallS": 227,
  "ownerRows": 3, "ownerTextRows": 2, "ownerWords": 184,
  "cards": 1, "cardWaitS": 30, "questionsToOwner": 0,
  "modelCalls": 14, "tokensIn": 210000, "tokensOut": 3100, "credits": 1.2,
  "sessions": 2
}
```

Unknown numbers are `null`, never guessed.
