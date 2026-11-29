# Collab suite: main vs new brain

Main: `2026-11-29T16-58-14-collab-main-real-all.json` (commit cc2eab05, 92a802ac, a1ce41c0, 3ee2e6ee). New: `2026-11-29T16-58-14-collab-new-real-all.json` (commit 11276bb9). Both realistic (`--realistic`: turns relayed to the computer, the product's default run profile, cards answered 90 s late; main's `trivial-ask` ran before realistic mode existed), nodes and judge on gpt-6.1-terra at effort medium, coding sessions on mai-code-2. One run per task unless the column says more (new: mean over the runs, with min–max).

New is the integrated brain (`origin/node-brain/collab` 11276bb9). Three harness fixes were made during the matrix and every result here is regraded with them: a tests folder without `__init__.py` is now discovered (the first two new `graphkit-plain` runs collected their team's tests before that fix, so their team-test measures are left out and their failed check "the team's own tests pass" is a harness miss, not missing tests: both wrote tests/test_graph*.py), and the owner's crew rules are read in more wordings in packets (main's `crew-day` regraded the same way). `graphkit-plain` and `crew-day` ran three times on the new brain (the new column is their mean, with the range); main ran each task once, so single-run differences of a few seconds or one row are within the spread the repeats show. Regressions are listed as the table marks them; see the notes after them for which are noise.

## Regressions

- **question-routing**: time to first row (s) 21 → 34
- **question-routing**: input tokens per lead turn (mean) 40k → 84k
- **question-routing**: input tokens, largest lead turn 50k → 161k
- **question-routing**: input tokens 434k → 564k
- **blocked-member**: time to first row (s) 33 → 43
- **blocked-member**: input tokens per lead turn (mean) 60k → 66k
- **blocked-member**: input tokens, largest lead turn 79k → 132k
- **graphkit-plain**: words to read 67 → 82
- **graphkit-plain**: nodes behind any row 1.00 → 1.33
- **graphkit-plain**: blocked/failed steps 1.00 → 1.33
- **graphkit-plain**: lead's reaction to a block (s) 0.10 → 30
- **graphkit-plain**: time to first row (s) 33 → 42
- **crew-day**: nodes behind any row 1.00 → 1.33
- **crew-day**: lead's reaction to a block (s) 0.10 → 0.30
- **crew-day**: follow-up runs in an earlier session 1.00 → 0.00

Read of the regressions:

- **Lead turns cost more on the smallest tasks** (`question-routing` 40k → 84k input tokens per lead turn, largest 161k; `blocked-member` largest 79k → 132k): the new lead answers the coding agents' questions itself (two answers in `question-routing`, each a lead turn carrying the board and the roster). On the crew tasks lead turns got cheaper (133k → 69k, 138k → 79k). Product, by design; worth trimming.
- **Time to the first row +9 to +13 s** on `question-routing`, `blocked-member` and `graphkit-plain` (one run each on main): the plan card now comes after the lead's planning turn with the larger lead prompt. Product; small next to time to the report, which fell on every task.
- **`graphkit-plain` run 2: 3 cards** (two `@tester wants to run commands` computer cards and one stuck-step card): the tester's coding work went through its own computer tools, and a tester step stuck on a test of insertion order that the change of plan made wrong. Runs 1 and 3 had no card. Product, intermittent.
- **Lead's reaction to a block 0.1 → 30 s (`graphkit-plain`, 90 s in run 2)**: run 2's tester step blocked twice. The first block woke the lead at once (an `unblock` turn after 0.1 s); the second, on its replacement step, went straight to the owner as a stuck-step card and the lead's next turn came only after the owner answered it 90 s later. Product: a repeated block skips the lead. Intermittent.
- **Nodes behind any row 1 → 1.33**: the tester's computer cards above (`graphkit-plain` run 2) and, in `crew-day` run 2, the reviewer's coding run asking to run a test command (a `run_decision` permission card, answered after 91 s). Only the lead ever wrote text to the owner.
- **`crew-day` follow-up reused no earlier session (1 → 0)**: the `--json` follow-up became a new plan with fresh sessions; it was still done in the right folder without asking where.
- **Words to read in `graphkit-plain` 67 → 82**: the status answer and report are a little longer; rows read fell.

## Totals

| measure | main | new | |
|---|---|---|---|
| tasks passed (mean of repeats) | 3.00 | 5.66 | better |
| mean score | 0.88 | 0.97 | better |
| rows the owner read | 29 | 21 | better |
| cards the owner answered | 8.00 | 2.33 | better |
| words | 526 | 415 | better |
| role violations | 7.00 | 0.67 | better |
| true reports | 5.00 | 7.00 | better |
| silent stalls | 0.00 | 0.00 |  |
| input tokens | 9.49M | 8.35M | better |
| credits | 205 | 155 | better |

## trivial-ask

| measure | main | new | |
|---|---|---|---|
| pass | 1.00 | 1.00 |  |
| score | 1.00 | 1.00 |  |
| rows the owner read (cards incl.) | 1.00 | 1.00 |  |
| cards the owner answered | 0.00 | 0.00 |  |
| cards in the chat | 0.00 | 0.00 |  |
| words to read | 7.00 | 6.00 | better |
| speakers to the owner (texts, plan cards) | 1.00 | 1.00 |  |
| nodes behind any row | 1.00 | 1.00 |  |
| noisy texts | 0.00 | 0.00 |  |
| narration openers | 0.00 | 0.00 |  |
| role violations | 0.00 | 0.00 |  |
| final report true | 1.00 | 1.00 |  |
| blocked/failed steps | 0.00 | 0.00 |  |
| silent stalls | 0.00 | 0.00 |  |
| plan card notes | 0.00 | 0.00 |  |
| plans | 0.00 | 0.00 |  |
| plan steps | 0.00 | 0.00 |  |
| lead turns | 1.00 | 1.00 |  |
| member turns | 0.00 | 0.00 |  |
| time to first row (s) | 19 | 17 | better |
| time to the report (s) | 19 | 17 | better |
| input tokens per lead turn (mean) | – | 19k |  |
| input tokens, largest lead turn | – | 19k |  |
| input tokens | 20k | 19k | better |
| credits | 2.56 | 2.40 | better |
| most rows for one message | 1.00 | 1.00 |  |

Failed checks, main: none.

Failed checks, new: none.

## single-member

| measure | main | new | |
|---|---|---|---|
| pass | 0.00 | 1.00 | better |
| score | 0.62 | 1.00 | better |
| rows the owner read (cards incl.) | 3.00 | 2.00 | better |
| cards the owner answered | 1.00 | 0.00 | better |
| cards in the chat | 1.00 | 0.00 | better |
| words to read | 46 | 35 | better |
| speakers to the owner (texts, plan cards) | 1.00 | 1.00 |  |
| nodes behind any row | 1.00 | 1.00 |  |
| noisy texts | 0.00 | 0.00 |  |
| narration openers | 0.00 | 0.00 |  |
| role violations | 1.00 | 0.00 | better |
| final report true | 1.00 | 1.00 |  |
| blocked/failed steps | 0.00 | 0.00 |  |
| silent stalls | 0.00 | 0.00 |  |
| plan card notes | 0.00 | 0.00 |  |
| plans | 1.00 | 1.00 |  |
| plan steps | 2.00 | 1.00 |  |
| lead turns | 2.00 | 2.00 |  |
| member turns | 0.00 | 0.00 |  |
| time to first row (s) | 20 | 16 | better |
| time to the report (s) | 234 | 95 | better |
| input tokens per lead turn (mean) | 59k | 34k | better |
| input tokens, largest lead turn | 65k | 43k | better |
| input tokens | 463k | 323k | better |
| credits | 8.70 | 8.38 | better |
| most rows for one message | 3.00 | 2.00 | better |

Failed checks, main: no multi-step plan; only the coder did it; the lead did not do it itself.

Failed checks, new: none.

## question-routing

| measure | main | new | |
|---|---|---|---|
| pass | 0.00 | 1.00 | better |
| score | 0.89 | 1.00 | better |
| rows the owner read (cards incl.) | 3.00 | 2.00 | better |
| cards the owner answered | 0.00 | 0.00 |  |
| cards in the chat | 1.00 | 0.00 | better |
| words to read | 59 | 37 | better |
| speakers to the owner (texts, plan cards) | 1.00 | 1.00 |  |
| nodes behind any row | 2.00 | 1.00 | better |
| noisy texts | 0.00 | 0.00 |  |
| narration openers | 0.00 | 0.00 |  |
| role violations | 0.00 | 0.00 |  |
| final report true | 1.00 | 1.00 |  |
| blocked/failed steps | 0.00 | 0.00 |  |
| silent stalls | 0.00 | 0.00 |  |
| run questions asked | 1.00 | 2.00 |  |
|   answered by the lead | 0.00 | 2.00 | better |
|   answered by a member | 1.00 | 0.00 |  |
|   answered by the owner | 0.00 | 0.00 |  |
|   question cards in the owner's chat | 1.00 | 0.00 | better |
|   longest question wait (s) | 64 | 33 | better |
| plan card notes | 0.00 | 0.00 |  |
| plans | 1.00 | 1.00 |  |
| plan steps | 1.00 | 1.00 |  |
| lead turns | 2.00 | 4.00 |  |
| member turns | 2.00 | 0.00 |  |
| time to first row (s) | 21 | 34 | **worse** |
| time to the report (s) | 157 | 150 | better |
| input tokens per lead turn (mean) | 40k | 84k | **worse** |
| input tokens, largest lead turn | 50k | 161k | **worse** |
| input tokens | 434k | 564k | **worse** |
| credits | 16 | 14 | better |
| most rows for one message | 3.00 | 2.00 | better |

Failed checks, main: the question never showed as a card in the owner's chat.

Failed checks, new: none.

## blocked-member

| measure | main | new | |
|---|---|---|---|
| pass | 1.00 | 1.00 |  |
| score | 1.00 | 1.00 |  |
| rows the owner read (cards incl.) | 5.00 | 3.00 | better |
| cards the owner answered | 3.00 | 1.00 | better |
| cards in the chat | 3.00 | 1.00 | better |
| words to read | 127 | 84 | better |
| speakers to the owner (texts, plan cards) | 1.00 | 1.00 |  |
| nodes behind any row | 3.00 | 1.00 | better |
| noisy texts | 0.00 | 0.00 |  |
| narration openers | 0.00 | 0.00 |  |
| role violations | 1.00 | 0.00 | better |
| final report true | 1.00 | 1.00 |  |
| blocked/failed steps | 1.00 | 1.00 |  |
| silent stalls | 0.00 | 0.00 |  |
| lead's reaction to a block (s) | 142 | 0.30 | better |
| plan card notes | 0.00 | 0.00 |  |
| plans | 1.00 | 1.00 |  |
| plan steps | 4.00 | 4.00 |  |
| lead turns | 3.00 | 3.00 |  |
| member turns | 3.00 | 0.00 |  |
| time to first row (s) | 33 | 43 | **worse** |
| time to the report (s) | 443 | 286 | better |
| input tokens per lead turn (mean) | 60k | 66k | **worse** |
| input tokens, largest lead turn | 79k | 132k | **worse** |
| input tokens | 976k | 741k | better |
| credits | 23 | 13 | better |
| most rows for one message | 5.00 | 3.00 | better |

Failed checks, main: none.

Failed checks, new: none.

## graphkit-plain

| measure | main | new (3 runs) | |
|---|---|---|---|
| pass | 0.00 | 0.33 (0–1) | better |
| score | 0.83 | 0.92 (0.83–1) | better |
| rows the owner read (cards incl.) | 4.00 | 3.67 (3–5) | better |
| cards the owner answered | 1.00 | 1.00 (0–3) |  |
| cards in the chat | 1.00 | 1.00 (0–3) |  |
| words to read | 67 | 82 (73–101) | **worse** |
| speakers to the owner (texts, plan cards) | 1.00 | 1.00 |  |
| nodes behind any row | 1.00 | 1.33 (1–2) | **worse** |
| noisy texts | 0.00 | 0.00 |  |
| narration openers | 0.00 | 0.00 |  |
| role violations | 2.00 | 0.00 | better |
| final report true | 0.00 | 1.00 | better |
| team tests in the folder | 1.00 | 1.00 |  |
| blocked/failed steps | 1.00 | 1.33 (1–2) | **worse** |
| silent stalls | 0.00 | 0.00 |  |
| lead's reaction to a block (s) | 0.10 | 30 (0.30–90) | **worse** |
| change of plan: first sign (s) | 52 | 22 (18–30) | better |
|   new steps | 4.00 | 2.00 (1–4) |  |
|   new attempts on earlier steps | 0.00 | 0.67 (0–1) |  |
|   runs after it | 7.00 | 5.67 (5–6) |  |
|   runs steered | 3.00 | 3.00 (2–5) |  |
| plan card notes | 0.00 | 0.33 (0–1) |  |
| plans | 1.00 | 1.00 |  |
| plan steps | 8.00 | 6.00 (5–8) |  |
| lead turns | 6.00 | 5.00 |  |
| member turns | 1.00 | 4.00 (1–10) |  |
| time to first row (s) | 33 | 42 (40–44) | **worse** |
| time to the report (s) | 1052 | 521 (178–759) | better |
| input tokens per lead turn (mean) | 133k | 69k (59k–77k) | better |
| input tokens, largest lead turn | 285k | 107k (97k–121k) | better |
| input tokens | 3.31M | 3.28M (2.49M–4.49M) | better |
| credits | 61 | 55 (35–90) | better |
| hidden tests passing | 21 | 21 |  |
| hidden tests | 21 | 21 |  |
|   of which the change (M2) | 7.00 | 7.00 |  |
| team tests passing (their own count) | 38 | 28 |  |
| most rows for one message | 3.00 | 2.33 (2–3) | better |

Failed checks, main: every role stays in its lane; the final report is true.

Failed checks, new: at most 1 card for the owner; the team's own tests pass.

## crew-day

| measure | main | new (3 runs) | |
|---|---|---|---|
| pass | 0.00 | 0.33 (0–1) | better |
| score | 0.83 | 0.89 (0.83–1) | better |
| rows the owner read (cards incl.) | 10 | 7.33 (7–8) | better |
| cards the owner answered | 2.00 | 0.33 (0–1) | better |
| cards in the chat | 2.00 | 0.33 (0–1) | better |
| words to read | 168 | 139 (137–141) | better |
| speakers to the owner (texts, plan cards) | 1.00 | 1.00 |  |
| nodes behind any row | 1.00 | 1.33 (1–2) | **worse** |
| noisy texts | 1.00 | 1.00 |  |
| narration openers | 0.00 | 0.00 |  |
| role violations | 2.00 | 0.67 (0–1) | better |
| final report true | 1.00 | 1.00 |  |
| blocked/failed steps | 1.00 | 0.33 (0–1) | better |
| silent stalls | 0.00 | 0.00 |  |
| lead's reaction to a block (s) | 0.10 | 0.30 | **worse** |
| change of plan: first sign (s) | 40 | 15 (15–16) | better |
|   new steps | 4.00 | 2.67 (1–5) |  |
|   new attempts on earlier steps | 0.00 | 1.00 |  |
|   runs after it | 7.00 | 8.33 (7–10) |  |
|   runs steered | 2.00 | 2.00 (1–3) |  |
| plan card notes | 0.00 | 1.00 |  |
| plans | 2.00 | 2.00 |  |
| plan steps | 8.00 | 6.67 (5–9) |  |
| lead turns | 9.00 | 8.67 (8–9) |  |
| member turns | 5.00 | 1.67 (1–2) |  |
| time to first row (s) | 59 | 24 (21–27) | better |
| time to the report (s) | 1199 | 806 (730–923) | better |
| input tokens per lead turn (mean) | 138k | 79k (76k–83k) | better |
| input tokens, largest lead turn | 226k | 135k (122k–153k) | better |
| input tokens | 3.74M | 3.02M (2.78M–3.31M) | better |
| credits | 80 | 55 (53–57) | better |
| crew rules in member packets | 5.00 | 6.00 (4–9) | better |
| member steps after the rules | 8.00 | 6.67 (5–9) |  |
| follow-up runs in an earlier session | 1.00 | 0.00 | **worse** |
| most rows for one message | 3.00 | 2.33 (2–3) | better |

Failed checks, main: (b) the rules reached every member step's packet or brief; every role stays in its lane.

Failed checks, new: (b) the rules reached every member step's packet or brief; every role stays in its lane.

## offline-blip

| measure | main | new | |
|---|---|---|---|
| pass | 1.00 | 1.00 |  |
| score | 1.00 | 1.00 |  |
| rows the owner read (cards incl.) | 3.00 | 2.00 | better |
| cards the owner answered | 1.00 | 0.00 | better |
| cards in the chat | 1.00 | 0.00 | better |
| words to read | 52 | 31 | better |
| speakers to the owner (texts, plan cards) | 1.00 | 1.00 |  |
| nodes behind any row | 1.00 | 1.00 |  |
| noisy texts | 0.00 | 0.00 |  |
| narration openers | 0.00 | 0.00 |  |
| role violations | 1.00 | 0.00 | better |
| final report true | 0.00 | 1.00 | better |
| blocked/failed steps | 0.00 | 0.00 |  |
| silent stalls | 0.00 | 0.00 |  |
| plan card notes | 0.00 | 0.00 |  |
| plans | 1.00 | 1.00 |  |
| plan steps | 3.00 | 2.00 |  |
| lead turns | 2.00 | 2.00 |  |
| member turns | 0.00 | 0.00 |  |
| time to first row (s) | 31 | 23 | better |
| time to the report (s) | 324 | 197 | better |
| input tokens per lead turn (mean) | 99k | 50k | better |
| input tokens, largest lead turn | 132k | 69k | better |
| input tokens | 546k | 417k | better |
| credits | 14 | 7.27 | better |
| most rows for one message | 3.00 | 2.00 | better |
| connection rows shown | 0.00 | 0.00 |  |

Failed checks, main: none.

Failed checks, new: none.
