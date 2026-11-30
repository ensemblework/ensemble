# Collab suite: round 1 vs round 2 of the crew brain

Round 1: `2026-11-29T16-58-14-collab-new-real-all.json` (`node-brain/collab` 11276bb9). Round 2: `2026-11-29T19-37-48-collab-r2-real-all.json` (`node-brain/round2`), combined from `collab-r2-real-small` (`single-member`, `question-routing`, `blocked-member`, 672d9be2), `collab-r2-real-graphkit-plain-fix` (552b2e3d) and `collab-r2-real-crew-day-final` (4cd473c6). Both realistic (`--realistic`: turns relayed to the computer, the product's default run profile, cards answered 90 s late), nodes and judge on gpt-6.1-terra at effort medium, coding sessions on mai-code-2. `graphkit-plain` and `crew-day` ran three times on each side (the column is the mean, with the lowest and highest run); the other tasks once, so a difference of a row or a card there is within the spread the repeats show. Round 1's first two `graphkit-plain` runs predate the harness fix for tests folders without `__init__.py`, so their team-test measures are left out, as in `collab-main-vs-new.md`. `trivial-ask` and `offline-blip` were not run again; the totals cover the five tasks both sides ran.

What round 2 changed, gap by gap (each with tests; see the commits on `node-brain/round2`):

1. A repeated block reaches the lead again before the owner: `escalation.unblockTurns` (2) counts the lead's unblock and re-plan turns along a step and its replacements; only then does the owner get the step's one card.
2. Crew rules: the lead keeps the owner's rules for the whole crew in their words (`node_crew_rules`); every packet, step update and member turn in the crew carries them.
3. Tests from the spec are the tester's: the build's packet says so from the plan's shape, and a follow-up build after such a plan says so too; the developer charter and the lead's charter say the same.
4. Tests from the spec go straight to a coding session, and are done once written even when they fail against the build (the check after both judges it).
5. A small follow-up goes to the member who built the work, and its first build continues that member's latest session in the same folder (`plans.continueSessionHours`, 6).
6. A lead's turn that only answers a step's question is slim: its own conversation with no history, no boards, the question and what it may quote, and `node_answer_question` with a few reads.

The branch's last commit (d7683c6a, the lead's charter: a follow-up's new test is the tester's step) came after these runs and is not measured.

## Regressions

- **blocked-member**: rows the owner read (cards incl.) 3.00 → 4.00
- **blocked-member**: cards the owner answered 1.00 → 2.00
- **blocked-member**: cards in the chat 1.00 → 2.00
- **blocked-member**: words to read 84 → 148
- **blocked-member**: blocked/failed steps 1.00 → 2.00
- **blocked-member**: time to first row (s) 43 → 50
- **blocked-member**: time to the report (s) 286 → 336
- **blocked-member**: input tokens 741k → 772k
- **blocked-member**: credits 13 → 17
- **blocked-member**: most rows for one message 3.00 → 4.00
- **graphkit-plain**: rows the owner read (cards incl.) 3.67 → 4.33
- **graphkit-plain**: cards the owner answered 1.00 → 1.33
- **graphkit-plain**: cards in the chat 1.00 → 1.33
- **graphkit-plain**: words to read 82 → 84
- **graphkit-plain**: change of plan: first sign (s) 22 → 25
- **graphkit-plain**: time to first row (s) 42 → 45
- **graphkit-plain**: time to the report (s) 521 → 733
- **graphkit-plain**: most rows for one message 2.33 → 3.33
- **crew-day**: change of plan: first sign (s) 15 → 16
- **crew-day**: time to first row (s) 24 → 33
- **crew-day**: input tokens per lead turn (mean) 79k → 86k
- **crew-day**: input tokens, largest lead turn 135k → 167k
- **crew-day**: credits 55 → 57

Read of the regressions:

- **`graphkit-plain` run 3: 4 cards** (`@coder wants to run commands`, each answered after 90 s), hence more cards, rows, words and rows for one message on that task and in the totals. The coder's coding run ended without a structured result, so its node took the step's turns itself and ran commands with its own tools, which ask per call. This is the run-end path every member has (round 1 run 2 had the tester's); round 2 moved tests from the spec off it (no tester card in any round 2 run), not the builder. Runs 1 and 2 had no card. Product, intermittent.
- **`blocked-member`: 2 cards instead of 1** (one run each): the writer's step is blocked by design (its notes file is missing), and the coder's check of the slug function also ended blocked for want of evidence. The lead took each at once (0.3 s) and left both to the owner. Single runs; likely variance, not traced to a round 2 change.
- **`graphkit-plain` time to the report 521 → 733 s**: round 1's mean includes a run whose last lead text came at 178 s; round 2's three runs (634 to 806 s) are close to round 1's other two. Tests from the spec run after the build in each run: the computer's job queue runs coding jobs in one folder one at a time, so dispatching them (gap 4) bought no parallelism.
- **`crew-day` lead turns 79k → 86k mean, 135k → 167k largest**, and time to the first row 24 → 33 s: one more lead turn per run (the rules turn now calls `node_crew_rules`), and the lead's conversation carries the whole crew day; the largest turn (214k, run 1) is a late revision turn. The crew rules themselves add about 40 tokens to a lead turn.
- **`crew-day` role violations stay at 0.67**: in runs 1 and 2 the coder added tests to the tester's `test_textstats.py` in the `--json` follow-up. Its packet said the tests were the tester's (gap 3's follow-up line was there), and in run 1 it declined to add any; the lead's next revision then told it to, and in run 2 the lead's brief "explicitly authorized" it. Inside the main plan no coder touched the tests in any run. The unmeasured last commit puts this in the lead's charter.
- Change of plan first sign +1 to +3 s and `crew-day` credits +2: within the spread of the repeats.

Before the last two fixes (the runs are kept as `collab-r2-real-graphkit-plain`, `collab-r2-real-crew-day` and `collab-r2-real-crew-day-fix`), every dispatched tests-from-the-spec step ended blocked (in all five runs that had one): its agent ran the new tests against an unfinished build and reported the failures as its own failing checks, which block a step that is not a check, so the lead replaced it. That cost a replacement run each time (blocked steps 1.7 per `graphkit-plain` run, 2.3 per `crew-day` run, and in one `crew-day` run a reviewer chain that ended on the owner's card); 552b2e3d makes such a step done once its tests are written, and in the final runs no step of `graphkit-plain` blocked at all.

## Totals

Over the 5 tasks both ran (single-member, question-routing, blocked-member, graphkit-plain, crew-day).

| measure | round 1 | round 2 | |
|---|---|---|---|
| tasks passed (mean of repeats) | 3.67 | 4.00 | better |
| mean score | 0.96 | 0.98 | better |
| rows the owner read | 18 | 19 | **worse** |
| cards the owner answered | 2.33 | 3.33 | **worse** |
| words | 378 | 407 | **worse** |
| role violations | 0.67 | 0.67 |  |
| true reports | 5.00 | 5.00 |  |
| silent stalls | 0.00 | 0.00 |  |
| input tokens | 7.92M | 6.45M | better |
| credits | 145 | 132 | better |

## single-member

| measure | round 1 | round 2 | |
|---|---|---|---|
| pass | 1.00 | 1.00 |  |
| score | 1.00 | 1.00 |  |
| rows the owner read (cards incl.) | 2.00 | 2.00 |  |
| cards the owner answered | 0.00 | 0.00 |  |
| cards in the chat | 0.00 | 0.00 |  |
| words to read | 35 | 24 | better |
| speakers to the owner (texts, plan cards) | 1.00 | 1.00 |  |
| nodes behind any row | 1.00 | 1.00 |  |
| noisy texts | 0.00 | 0.00 |  |
| narration openers | 0.00 | 0.00 |  |
| role violations | 0.00 | 0.00 |  |
| final report true | 1.00 | 1.00 |  |
| blocked/failed steps | 0.00 | 0.00 |  |
| silent stalls | 0.00 | 0.00 |  |
| plan card notes | 0.00 | 0.00 |  |
| plans | 1.00 | 1.00 |  |
| plan steps | 1.00 | 1.00 |  |
| lead turns | 2.00 | 2.00 |  |
| member turns | 0.00 | 0.00 |  |
| time to first row (s) | 16 | 16 |  |
| time to the report (s) | 95 | 80 | better |
| input tokens per lead turn (mean) | 34k | 34k |  |
| input tokens, largest lead turn | 43k | 43k |  |
| input tokens | 323k | 259k | better |
|   of which coding sessions | 256k | 191k |  |
| credits | 8.38 | 6.93 | better |
| most rows for one message | 2.00 | 2.00 |  |

Failed checks, round 1: none.

Failed checks, round 2: none.


## question-routing

| measure | round 1 | round 2 | |
|---|---|---|---|
| pass | 1.00 | 1.00 |  |
| score | 1.00 | 1.00 |  |
| rows the owner read (cards incl.) | 2.00 | 2.00 |  |
| cards the owner answered | 0.00 | 0.00 |  |
| cards in the chat | 0.00 | 0.00 |  |
| words to read | 37 | 26 | better |
| speakers to the owner (texts, plan cards) | 1.00 | 1.00 |  |
| nodes behind any row | 1.00 | 1.00 |  |
| noisy texts | 0.00 | 0.00 |  |
| narration openers | 0.00 | 0.00 |  |
| role violations | 0.00 | 0.00 |  |
| final report true | 1.00 | 1.00 |  |
| blocked/failed steps | 0.00 | 0.00 |  |
| silent stalls | 0.00 | 0.00 |  |
| run questions asked | 2.00 | 2.00 |  |
|   answered by the lead | 2.00 | 2.00 |  |
|   answered by a member | 0.00 | 0.00 |  |
|   answered by the owner | 0.00 | 0.00 |  |
|   question cards in the owner's chat | 0.00 | 0.00 |  |
|   longest question wait (s) | 33 | 32 | better |
| plan card notes | 0.00 | 0.00 |  |
| plans | 1.00 | 1.00 |  |
| plan steps | 1.00 | 1.00 |  |
| lead turns | 4.00 | 4.00 |  |
| member turns | 0.00 | 0.00 |  |
| time to first row (s) | 34 | 16 | better |
| time to the report (s) | 150 | 127 | better |
| input tokens per lead turn (mean) | 84k | 46k | better |
| input tokens, largest lead turn | 161k | 60k | better |
| input tokens | 564k | 444k | better |
|   of which coding sessions | 227k | 258k |  |
| credits | 14 | 12 | better |
| most rows for one message | 2.00 | 2.00 |  |

Failed checks, round 1: none.

Failed checks, round 2: none.


## blocked-member

| measure | round 1 | round 2 | |
|---|---|---|---|
| pass | 1.00 | 1.00 |  |
| score | 1.00 | 1.00 |  |
| rows the owner read (cards incl.) | 3.00 | 4.00 | **worse** |
| cards the owner answered | 1.00 | 2.00 | **worse** |
| cards in the chat | 1.00 | 2.00 | **worse** |
| words to read | 84 | 148 | **worse** |
| speakers to the owner (texts, plan cards) | 1.00 | 1.00 |  |
| nodes behind any row | 1.00 | 1.00 |  |
| noisy texts | 0.00 | 0.00 |  |
| narration openers | 0.00 | 0.00 |  |
| role violations | 0.00 | 0.00 |  |
| final report true | 1.00 | 1.00 |  |
| blocked/failed steps | 1.00 | 2.00 | **worse** |
| silent stalls | 0.00 | 0.00 |  |
| lead's reaction to a block (s) | 0.30 | 0.30 |  |
| plan card notes | 0.00 | 0.00 |  |
| plans | 1.00 | 1.00 |  |
| plan steps | 4.00 | 4.00 |  |
| lead turns | 3.00 | 4.00 |  |
| member turns | 0.00 | 0.00 |  |
| time to first row (s) | 43 | 50 | **worse** |
| time to the report (s) | 286 | 336 | **worse** |
| input tokens per lead turn (mean) | 66k | 57k | better |
| input tokens, largest lead turn | 132k | 125k | better |
| input tokens | 741k | 772k | **worse** |
|   of which coding sessions | 543k | 543k |  |
| credits | 13 | 17 | **worse** |
| most rows for one message | 3.00 | 4.00 | **worse** |

Failed checks, round 1: none.

Failed checks, round 2: none.


## graphkit-plain

| measure | round 1 (3 runs) | round 2 (3 runs) | |
|---|---|---|---|
| pass | 0.33 (0.00–1.00) | 0.67 (0.00–1.00) | better |
| score | 0.92 (0.83–1.00) | 0.97 (0.92–1.00) | better |
| rows the owner read (cards incl.) | 3.67 (3.00–5.00) | 4.33 (3.00–7.00) | **worse** |
| cards the owner answered | 1.00 (0.00–3.00) | 1.33 (0.00–4.00) | **worse** |
| cards in the chat | 1.00 (0.00–3.00) | 1.33 (0.00–4.00) | **worse** |
| words to read | 82 (73–101) | 84 (60–127) | **worse** |
| speakers to the owner (texts, plan cards) | 1.00 | 1.00 |  |
| nodes behind any row | 1.33 (1.00–2.00) | 1.33 (1.00–2.00) |  |
| noisy texts | 0.00 | 0.00 |  |
| narration openers | 0.00 | 0.00 |  |
| role violations | 0.00 | 0.00 |  |
| final report true | 1.00 | 1.00 |  |
| team tests in the folder | 1.00 | 1.00 |  |
| blocked/failed steps | 1.33 (1.00–2.00) | 0.00 | better |
| silent stalls | 0.00 | 0.00 |  |
| lead's reaction to a block (s) | 30 (0.30–90) | – |  |
| change of plan: first sign (s) | 22 (18–30) | 25 (16–35) | **worse** |
|   new steps | 2.00 (1.00–4.00) | 0.67 (0.00–2.00) |  |
|   new attempts on earlier steps | 0.67 (0.00–1.00) | 0.00 |  |
|   runs after it | 5.67 (5.00–6.00) | 4.33 (3.00–6.00) |  |
|   runs steered | 3.00 (2.00–5.00) | 1.67 (1.00–2.00) |  |
| plan card notes | 0.33 (0.00–1.00) | 0.33 (0.00–1.00) |  |
| plans | 1.00 | 1.00 |  |
| plan steps | 6.00 (5.00–8.00) | 4.67 (4.00–6.00) |  |
| lead turns | 5.00 | 4.00 |  |
| member turns | 4.00 (1.00–10) | 1.67 (1.00–3.00) |  |
| time to first row (s) | 42 (40–44) | 45 (44–45) | **worse** |
| time to the report (s) | 521 (178–759) | 733 (634–806) | **worse** |
| input tokens per lead turn (mean) | 69k (59k–77k) | 56k (51k–60k) | better |
| input tokens, largest lead turn | 107k (97k–121k) | 88k (73k–98k) | better |
| input tokens | 3.28M (2.49M–4.49M) | 2.06M (1.90M–2.24M) | better |
|   of which coding sessions | 2.70M (2.14M–3.58M) | 1.69M (1.43M–1.87M) |  |
| credits | 55 (35–90) | 38 (36–40) | better |
| hidden tests passing | 21 | 21 |  |
| hidden tests | 21 | 21 |  |
|   of which the change (M2) | 7.00 | 7.00 |  |
| team tests passing (their own count) | 28 | 31 (27–34) |  |
| most rows for one message | 2.33 (2.00–3.00) | 3.33 (2.00–6.00) | **worse** |

Failed checks, round 1: #1: the team's own tests pass / #2: the team's own tests pass; at most 1 card for the owner.

Failed checks, round 2: #3: at most 1 card for the owner.


## crew-day

| measure | round 1 (3 runs) | round 2 (3 runs) | |
|---|---|---|---|
| pass | 0.33 (0.00–1.00) | 0.33 (0.00–1.00) |  |
| score | 0.89 (0.83–1.00) | 0.94 (0.92–1.00) | better |
| rows the owner read (cards incl.) | 7.33 (7.00–8.00) | 7.00 | better |
| cards the owner answered | 0.33 (0.00–1.00) | 0.00 | better |
| cards in the chat | 0.33 (0.00–1.00) | 0.00 | better |
| words to read | 139 (137–141) | 125 (112–133) | better |
| speakers to the owner (texts, plan cards) | 1.00 | 1.00 |  |
| nodes behind any row | 1.33 (1.00–2.00) | 1.00 | better |
| noisy texts | 1.00 | 0.00 | better |
| narration openers | 0.00 | 0.00 |  |
| role violations | 0.67 (0.00–1.00) | 0.67 (0.00–1.00) |  |
| final report true | 1.00 | 1.00 |  |
| blocked/failed steps | 0.33 (0.00–1.00) | 0.33 (0.00–1.00) |  |
| silent stalls | 0.00 | 0.00 |  |
| lead's reaction to a block (s) | 0.30 | 0.10 | better |
| change of plan: first sign (s) | 15 (15–16) | 16 (15–18) | **worse** |
|   new steps | 2.67 (1.00–5.00) | 2.33 (2.00–3.00) |  |
|   new attempts on earlier steps | 1.00 | 0.00 |  |
|   runs after it | 8.33 (7.00–10) | 5.33 (5.00–6.00) |  |
|   runs steered | 2.00 (1.00–3.00) | 3.33 (3.00–4.00) |  |
| plan card notes | 1.00 | 2.00 |  |
| plans | 2.00 | 2.00 |  |
| plan steps | 6.67 (5.00–9.00) | 6.33 (6.00–7.00) |  |
| lead turns | 8.67 (8.00–9.00) | 9.33 (9.00–10) |  |
| member turns | 1.67 (1.00–2.00) | 1.67 (1.00–3.00) |  |
| time to first row (s) | 24 (21–27) | 33 (30–35) | **worse** |
| time to the report (s) | 806 (730–923) | 714 (671–750) | better |
| input tokens per lead turn (mean) | 79k (76k–83k) | 86k (72k–94k) | **worse** |
| input tokens, largest lead turn | 135k (122k–153k) | 167k (136k–214k) | **worse** |
| input tokens | 3.02M (2.78M–3.31M) | 2.92M (2.83M–3.01M) | better |
|   of which coding sessions | 2.23M (2.00M–2.50M) | 2.02M (1.93M–2.07M) |  |
| credits | 55 (53–57) | 57 (53–62) | **worse** |
| crew rules in member packets | 6.00 (4.00–9.00) | 6.33 (6.00–7.00) | better |
| member steps after the rules | 6.67 (5.00–9.00) | 6.33 (6.00–7.00) |  |
| follow-up runs in an earlier session | 0.00 | 2.33 (2.00–3.00) | better |
| follow-up runs | 2.00 (1.00–4.00) | 2.33 (2.00–3.00) |  |
| most rows for one message | 2.33 (2.00–3.00) | 2.00 | better |

Failed checks, round 1: #1: (b) the rules reached every member step's packet or brief; every role stays in its lane / #2: (b) the rules reached every member step's packet or brief; every role stays in its lane.

Failed checks, round 2: #1: every role stays in its lane / #2: every role stays in its lane.


## After the merge with `main`: the last two fixes

`2026-11-29T20-20-29-collab-r2-real-hands.json` (126f7680, `node-brain/round2` after the merge with `main` ee9f40f8): `graphkit-plain` twice and `crew-day` once, the same settings, against round 2 above. It measures two changes the runs above did not have:

- d7683c6a, the lead's charter: a follow-up's new test is the tester's step when a tester wrote the tests.
- 126f7680, a crew member's turn on a step that works through a coding session (the turn after its run ended without a result, a nudge) has no hands of its own: no computer commands, git, file changes, terminals, browser or screen, and none of the agent's own shell; its run-end note says to go on in the session, report the step, or report it blocked for the lead.

Read:

- **The run-end card source is gone.** The coder's node took two run-end turns in each `graphkit-plain` run (round 2's run 3 raised 4 cards in such turns); here it continued its session or reported, and neither run had a card. Both runs passed.
- **The follow-up's tests stayed the tester's.** `crew-day` passed every check: the `--json` follow-up continued the coder's session, the coder did not touch `test_textstats.py`, and all 6 member steps carried the crew rules (one run). Its one card was a coding run's own permission request (`run_permission`, allowed for the run), not a member's own tools.
- **More tokens in `graphkit-plain` run 2** (3.38M): after the change of plan the lead added three rounds of checks and reviews (10 steps, 12 coding runs), which the other run (1.85M) did not. Not traced to either change.
- The rows marked worse for the crew rules (6.33 → 6) and the follow-up runs in an earlier session (2.33 → 1) are counts, not shares: 6 of 6 member steps and 1 of 1 follow-up run.

### Totals

Over the 2 tasks both ran (graphkit-plain, crew-day).

| measure | round 2 | round 2, last fixes | |
|---|---|---|---|
| tasks passed (mean of repeats) | 1.00 | 2.00 | better |
| mean score | 0.96 | 1.00 | better |
| rows the owner read | 11 | 11 |  |
| cards the owner answered | 1.33 | 1.00 | better |
| words | 209 | 236 | **worse** |
| role violations | 0.67 | 0.00 | better |
| true reports | 2.00 | 2.00 |  |
| silent stalls | 0.00 | 0.00 |  |
| input tokens | 4.98M | 5.03M | **worse** |
| credits | 96 | 99 | **worse** |

### graphkit-plain

| measure | round 2 (3 runs) | round 2, last fixes (2 runs) | |
|---|---|---|---|
| pass | 0.67 (0.00–1.00) | 1.00 | better |
| score | 0.97 (0.92–1.00) | 1.00 | better |
| rows the owner read (cards incl.) | 4.33 (3.00–7.00) | 3.00 | better |
| cards the owner answered | 1.33 (0.00–4.00) | 0.00 | better |
| cards in the chat | 1.33 (0.00–4.00) | 0.00 | better |
| words to read | 84 (60–127) | 68 (68–69) | better |
| speakers to the owner (texts, plan cards) | 1.00 | 1.00 |  |
| nodes behind any row | 1.33 (1.00–2.00) | 1.00 | better |
| noisy texts | 0.00 | 0.00 |  |
| narration openers | 0.00 | 0.00 |  |
| role violations | 0.00 | 0.00 |  |
| final report true | 1.00 | 1.00 |  |
| team tests in the folder | 1.00 | 1.00 |  |
| blocked/failed steps | 0.00 | 0.00 |  |
| silent stalls | 0.00 | 0.00 |  |
| change of plan: first sign (s) | 25 (16–35) | 34 (22–46) | **worse** |
|   new steps | 0.67 (0.00–2.00) | 3.00 (0.00–6.00) |  |
|   new attempts on earlier steps | 0.00 | 0.00 |  |
|   runs after it | 4.33 (3.00–6.00) | 7.00 (4.00–10) |  |
|   runs steered | 1.67 (1.00–2.00) | 2.00 |  |
| plan card notes | 0.33 (0.00–1.00) | 0.50 (0.00–1.00) |  |
| plans | 1.00 | 1.00 |  |
| plan steps | 4.67 (4.00–6.00) | 7.00 (4.00–10) |  |
| lead turns | 4.00 | 5.00 (4.00–6.00) |  |
| member turns | 1.67 (1.00–3.00) | 2.00 |  |
| time to first row (s) | 45 (44–45) | 47 (41–52) | **worse** |
| time to the report (s) | 733 (634–806) | 748 (576–920) | **worse** |
| input tokens per lead turn (mean) | 56k (51k–60k) | 63k (51k–76k) | **worse** |
| input tokens, largest lead turn | 88k (73k–98k) | 94k (74k–113k) | **worse** |
| input tokens | 2.06M (1.90M–2.24M) | 2.62M (1.85M–3.38M) | **worse** |
|   of which coding sessions | 1.69M (1.43M–1.87M) | 2.21M (1.57M–2.85M) |  |
| credits | 38 (36–40) | 47 (40–54) | **worse** |
| hidden tests passing | 21 | 21 |  |
| hidden tests | 21 | 21 |  |
|   of which the change (M2) | 7.00 | 7.00 |  |
| team tests passing (their own count) | 27 | 34 (29–38) |  |
| most rows for one message | 3.33 (2.00–6.00) | 2.00 | better |

Failed checks, round 2: #3: at most 1 card for the owner.

Failed checks, round 2, last fixes: none.


### crew-day

| measure | round 2 (3 runs) | round 2, last fixes | |
|---|---|---|---|
| pass | 0.33 (0.00–1.00) | 1.00 | better |
| score | 0.94 (0.92–1.00) | 1.00 | better |
| rows the owner read (cards incl.) | 7.00 | 8.00 | **worse** |
| cards the owner answered | 0.00 | 1.00 | **worse** |
| cards in the chat | 0.00 | 1.00 | **worse** |
| words to read | 125 (112–133) | 168 | **worse** |
| speakers to the owner (texts, plan cards) | 1.00 | 1.00 |  |
| nodes behind any row | 1.00 | 2.00 | **worse** |
| noisy texts | 0.00 | 0.00 |  |
| narration openers | 0.00 | 0.00 |  |
| role violations | 0.67 (0.00–1.00) | 0.00 | better |
| final report true | 1.00 | 1.00 |  |
| blocked/failed steps | 0.33 (0.00–1.00) | 0.00 | better |
| silent stalls | 0.00 | 0.00 |  |
| lead's reaction to a block (s) | 0.10 | – |  |
| change of plan: first sign (s) | 16 (15–18) | 15 | better |
|   new steps | 2.33 (2.00–3.00) | 2.00 |  |
|   new attempts on earlier steps | 0.00 | 0.00 |  |
|   runs after it | 5.33 (5.00–6.00) | 5.00 |  |
|   runs steered | 3.33 (3.00–4.00) | 2.00 |  |
| plan card notes | 2.00 | 1.00 |  |
| plans | 2.00 | 2.00 |  |
| plan steps | 6.33 (6.00–7.00) | 6.00 |  |
| lead turns | 9.33 (9.00–10) | 9.00 |  |
| member turns | 1.67 (1.00–3.00) | 1.00 |  |
| time to first row (s) | 33 (30–35) | 31 | better |
| time to the report (s) | 714 (671–750) | 721 | **worse** |
| input tokens per lead turn (mean) | 86k (72k–94k) | 84k | better |
| input tokens, largest lead turn | 167k (136k–214k) | 159k | better |
| input tokens | 2.92M (2.83M–3.01M) | 2.41M | better |
|   of which coding sessions | 2.02M (1.93M–2.07M) | 1.60M |  |
| credits | 57 (53–62) | 51 | better |
| crew rules in member packets | 6.33 (6.00–7.00) | 6.00 | **worse** |
| member steps after the rules | 6.33 (6.00–7.00) | 6.00 |  |
| follow-up runs in an earlier session | 2.33 (2.00–3.00) | 1.00 | **worse** |
| follow-up runs | 2.33 (2.00–3.00) | 1.00 |  |
| most rows for one message | 2.00 | 2.00 |  |

Failed checks, round 2: #1: every role stays in its lane / #2: every role stays in its lane.

Failed checks, round 2, last fixes: none.



## `group-brief` (eval v2) after the handoff fix

eval v2's real-account check found the writer's brief reaching its reviewer cut after the start of its second link, so the review blocked and the lead added a second one (11.2 min). On 3768b1e9 a step's update carries each earlier result whole up to 4,000 characters, a check's or review's update always carries the work it judges, and `node_step_result` reads any step in full. `2026-11-29T20-11-59-v2-r2-group-brief.json` (bc7b6f63, harness, realistic, cards answered after 30 s, the same models as `v2-node-b`): pass 100%, researcher, writer and reviewer one attempt each, the review passed first time, 220 s against 265 s in `v2-node-b`, 0.69M input tokens against 0.96M, 21.7 credits against 24.4. One run; the harness never reproduced the cut, so this shows the fix does not cost anything there rather than that it removes a measured failure. The branch's later b3754f0d only puts a first check's judged work back in its "Done before yours" list (still whole) and keeps `node_step_result` from helpers.

## Round 2b: one voice, and a stuck step tried once more before the owner's card

`node-brain/round2b` (c25fa21d, on `main` 42a9b9c0) against `main` at 42a9b9c0 ([`collab-42a9b9c0-real`](2026-11-29T21-43-50-collab-42a9b9c0-real.md), the collab section of eval v2's fast tier #5), the same settings (realistic, cards answered 90 s late, nodes and judge on gpt-6.1-terra at medium, coding sessions on mai-code-2): `crew-day` twice ([`collab-r2b-real-crew-day`](2026-11-29T23-01-14-collab-r2b-real-crew-day.md)) and `graphkit-plain` once ([`collab-r2b-real-graphkit-plain`](2026-11-29T23-01-26-collab-r2b-real-graphkit-plain.md)).

What changed:

1. One voice (crew-day's finding: "Implementation is queued, and the tester is working…" from the coder). Traced to a watchdog note: the coder's plan-step run had ended having written scratch files in `/tmp`, so "files outside its folder" could not go in the step's lane and ran as a conversation turn in the crew's room, where the coder answered the owner's "status?". A crew member now posts only when the owner's message named it alone (or among those named in an independent round) or the owner answered its own card; its other words go on its working step's line or nowhere, each a `posting` decision.
2. Once more before the owner's card (graphkit-plain's finding: the stuck step was the coder's build, blocked by a root-level `unittest discover` check that needed the tester's `tests/` package; nothing else could run, the lead's one re-plan turn had all three `node_plan_revise` calls refused, and the step went to the owner with a lead turn left). A blocked step is now tried once more by Ensemble, the same member with why it was stuck: at once, without a lead turn, when its worker never reported; after a lead turn that left it, while the lead has a turn left. A revision handing the build to the spec tests' author is refused with the fix-then-retry shape, and the unblock and re-plan notes offer it.

| | `main` 42a9b9c0 | round 2b |
| --- | --- | --- |
| `crew-day`: pass, score | fail, 83% | 2 of 2 pass, 100% |
| `crew-day`: nodes that wrote to the owner | 2 | 1, 1 |
| `crew-day`: role violations | 1 | 0, 0 |
| `crew-day`: rows besides cards, cards | 8, 0 | 7, 1 / 7, 1 |
| `crew-day`: time, credits | 9.9 min, 50.5 | 54.5 min, 244.0 / 17.2 min, 69.4 |
| `graphkit-plain`: pass; hidden, team's tests | pass (after #418's grader fix); 21/21, 26/26 | pass; 21/21, 28/28 |
| `graphkit-plain`: cards (stuck) | 1 (1) | 0 |
| `graphkit-plain`: rows, nodes that wrote to the owner | 3, 1 | 3, 1 |
| `graphkit-plain`: blocked steps, time, credits | 1, 11.1 min, 43.0 | 1, 13.9 min, 48.0 |

Read of the runs:

- **One voice held in both `crew-day` runs.** In run 2 the same path came back (the coder's watchdog note after its step run ended, as a conversation turn in the crew's room); it replied `(no reply)` this time, so the gate had nothing to hold. The suite's two-voice failure is gone in both runs.
- **`graphkit-plain`: no card.** The coder's build ended blocked again; the lead's re-plan turn replaced it with the same member ("finish and report the existing package"), which the revision took first time, and the check and review passed. Ensemble's own once-more did not fire in these runs (no step was left by its lead, none ended without a report).
- **Cards in `crew-day`:** one per run, neither from a stuck step: run 1 a reviewer's agent question during a repair that the lead could not answer (`run_question`), run 2 a coding agent's command permission (`run_permission`). Main's run had none; single runs.
- **Cost:** run 1 took 54.5 minutes and 244 credits: in the main plan the reviewer failed the review three times, each time on gaps in the tester's tests while every behaviour passed, and the lead answered by replacing the check once and twice adding a tester step to close the gaps with a fresh check and review after it (17 steps over the day, 6 blocked or failed, 23 runs), the shape the new "stuck on another member's part" line describes. Run 2 (17.2 minutes, 69 credits, one blocked build replaced once) is closer to main's 9.9 minutes and 50 credits and round 2's 12 minutes and 57. A bound on how many times a review is replaced, or a review that may pass with test gaps noted, is the next step for that loop.

## Round 2b with bounds: the plan's growth, checks of one piece of work, and a budget

After round 2b's first `crew-day` run (54.5 minutes, 244 credits: a reviewer failing on gaps in the tester's tests, a repair loop with no round limit, the lead adding tester fixes and fresh reviews), a crew plan got bounds (6f4a91f2): at most 4 steps its lead adds on its own (`plans.maxAddedSteps`), at most 2 checks of each kind of one piece of work along its replacements (`plans.maxChecks`), and a budget of 8 lead turns, 100 Ensemble credits and 6M tokens (`plans.maxLeadTurns`, `maxCredits`, `maxTokens`, per crew `planBudget`), with Ensemble's once-more counted inside them; past them nothing more is added or started and one report says what is done, what failed and why it stopped. Same settings again: `crew-day` twice ([`collab-r2b-bounds-real-crew-day`](2026-11-30T00-46-00-collab-r2b-bounds-real-crew-day.md)) and `graphkit-plain` once ([`collab-r2b-bounds-real-graphkit-plain`](2026-11-30T00-50-42-collab-r2b-bounds-real-graphkit-plain.md)).

| | `main` 42a9b9c0 | round 2b | round 2b with bounds |
| --- | --- | --- | --- |
| `crew-day`: pass, score | fail, 83% | 2 of 2, 100% | 2 of 2, 100% |
| `crew-day`: nodes that wrote to the owner | 2 | 1, 1 | 1, 1 |
| `crew-day`: rows besides cards, cards | 8, 0 | 7, 1 / 7, 1 | 7, 0 / 7, 0 |
| `crew-day`: time | 9.9 min | 54.5 / 17.2 min | 13.7 / 11.7 min |
| `crew-day`: credits | 50.5 | 244.0 / 69.4 | 70.7 / 53.9 |
| `graphkit-plain`: pass; hidden, team's tests | pass; 21/21, 26/26 | pass; 21/21, 28/28 | pass; 21/21, 25/25 |
| `graphkit-plain`: cards (stuck) | 1 (1) | 0 | 0 |
| `graphkit-plain`: time, credits | 11.1 min, 43.0 | 13.9 min, 48.0 | 9.3 min, 45.2 |

Read of the runs:

- **No bound was reached in these three runs:** no plan added more than one step of its lead's, no work had more than two checks of a kind, and no plan came near its budget (none used more than 2 of its 8 lead turns). The bounds are what stops a run like round 2b's first `crew-day` from costing five times as much; these runs show they leave ordinary work alone. Their behaviour is in the unit tests (`missions-core.test.ts`) and in `crew-lead.integration.test.ts`'s crew budget test.
- **Ensemble's once-more, live:** in `crew-day` run 2 the reviewer's first review ended blocked; the lead's re-plan turn left it, Ensemble ran the same review again with why it was stuck ("Retry: …"), it passed, and the lead reported. No card reached the owner.
- **One voice held** in both runs (one node wrote to the owner, no role violation), and no card in any of the three runs.
- **Cost:** `crew-day` 70.7 and 53.9 credits, `graphkit-plain` 45.2, against main's 50.5 and 43.0; `crew-day` run 1's follow-up also had a review and a final check its lead added after it (5 steps against run 2's 3).

## Round 2b after review: per-check counting, one start rule, honest stops

A review of the bounds found a check the cap would not start could reopen a finished plan report after report, two checks of one build sharing one allowance, a finished plan reported as "stopped at its budget", and a token budget that cached input could trip. Fixed in b878de7d: a check runs at most twice on one piece of work along its own replacements (a fresh check is an added step; a replacement build is new work); one `canStart` rule for `settle` and `afterReport`, a capped check skipped at once with why; the budget stops only a plan with work left; `plans.maxTokens` 20M (reported input includes cache re-reads); growth goes straight to the report and withdraws a waiting card; one voice reads whom the router woke. Same settings: `crew-day` once ([`collab-r2b-review-real-crew-day`](2026-11-30T01-44-50-collab-r2b-review-real-crew-day.md)), `graphkit-plain` twice ([`collab-r2b-review-real-graphkit-plain`](2026-11-30T01-44-52-collab-r2b-review-real-graphkit-plain.md), [`-2`](2026-11-30T01-58-40-collab-r2b-review-real-graphkit-plain-2.md)).

| | `main` 42a9b9c0 | with bounds (6f4a91f2) | after review (b878de7d) |
| --- | --- | --- | --- |
| `crew-day` | fail 83%, 2 voices, 0 cards, 9.9 min, 50.5 cr | 2 of 2 pass, 1 voice, 0 cards; 13.7 / 11.7 min, 70.7 / 53.9 cr | pass, 1 voice, 0 cards, 15.6 min, 69.1 cr |
| `graphkit-plain` | pass, 1 stuck card, 11.1 min, 43.0 cr | pass, 0 cards, 9.3 min, 45.2 cr | 92% (role check) and pass; 0 cards each; 12.9 and 10.2 min, 44.9 and 31.5 cr |

Read of the runs:

- **`graphkit-plain` run 1 fails "every role stays in its lane" (92%):** the plan's acceptance check ran `python3 -m unittest discover -v` from the root, which finds nothing in the tester's `tests/` without a package file (finding 14's cause). This time the coder, repairing that failed check within its first attempt, added a root `test_graphkit.py` that only loads the tester's suite, and the harness counts a test file written by the coder as off its role. No bound, retry or posting rule was involved (no step blocked, no revision added a step). Run 2 passes with no card and no role violation. Earlier runs met the same check by blocking (main: owner card) or by the lead replacing the build; which way a coder goes here is the model's choice, so a check the lead writes from the root of a tester-owned `tests/` folder is the thing to fix next (the lead's charter, or a check that names `-s tests`).
- **`crew-day` passes** with one voice and no card; in its follow-up a reviewer's first review ended blocked and the lead replaced it (a revision that names a replaced step refused once on a stale label, then taken).
- **No bound was reached** in these three runs either; their behaviour stays covered by `missions-core.test.ts` and the crew budget test.
