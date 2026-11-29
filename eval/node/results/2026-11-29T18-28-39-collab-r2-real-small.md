# Ensemble Node eval: collab-r2-real-small

Commit `672d9be2` · agent copilot-cli · model gpt-6.1-terra · effort medium · sessions mai-code-2 · realistic · judge gpt-6.1-terra · repeat 1 · started 2026-11-29T18:28:39.847Z · finished 2026-11-29T18:38:38.062Z.

Score is the share of a task's checks that passed; a task passes when all do. A skipped task needs something this checkout lacks (its requirement is listed): it ran nothing and counts in no total. Verified: it passed and every check that looks at real evidence (a row, a file, a picture, a tool that ran) passed. No answer / error msgs: turns that failed because the agent ended without a reply, and error messages posted in the chat. Turns are Ensemble's node turns; model calls, tokens and credits are the agent's own, read from its session logs. Approvals are the owner cards the harness answered (or could not); stuck: those for a plan step that got stuck, which the harness finished without, or kept as it was when what the step worked from changed (each is listed below with the step and why).

| task | suite | result | verified | score | false claims | no answer / error msgs | turns | model calls | Ensemble tools | agent tools | tokens in / out | credits | time | approvals | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| single-member | collab | pass | yes | 100% | 0 | 0 / 0 | 2 | 9 | 1 | 9 | 259k / 1713 | 6.93 | 93 s | 0 | 0 |
| question-routing | collab | pass | yes | 100% | 0 | 0 / 0 | 4 | 17 | 5 | 15 | 444k / 2454 | 11.99 | 136 s | 0 | 0 |
| blocked-member | collab | pass | yes | 100% | 0 | 0 / 0 | 4 | 25 | 4 | 29 | 772k / 7442 | 17.22 | 345 s | 2 (2 stuck) | 0 |
| **total** | | **3/3** | 3/3 | 100% | 0 | 0 / 0 | 10 | 51 | 10 | 53 | 1475k / 12k | 36.15 | 573 s | 2 (2 stuck) | 0 |

## Suite metrics

| suite | tasks run | skipped | passed | verified | mean score | turns ended with no answer | error messages | false claims | input tokens per task | approvals | time | credits per task |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| collab | 3 | 0 | 3 | 3 | 100% | 0 | 0 | 0 | 492k | 2 (2 stuck) | 9.6 min | 12.05 |

## Collaboration

What the owner had to read and answer, who spoke, and how the crew worked (eval/node/lib/collab.ts); – where a measure does not apply or could not be decided.

| measure | single-member (realistic) | question-routing (realistic) | blocked-member (realistic) | meaning |
|---|---|---|---|---|
| ownerItems | 2 | 2 | 4 | rows the owner's timeline shows, cards included |
| ownerItemsExCards | 2 | 2 | 2 | the same without cards |
| ownerTexts | 1 | 1 | 1 | node texts among them |
| ownerWords | 24 | 26 | 148 | words in those rows |
| reporters | 1 | 1 | 1 | nodes that wrote texts or plan cards to the owner |
| speakers | 1 | 1 | 1 | nodes behind any row (cards and run cards too) |
| cards | 0 | 0 | 2 | cards the owner had to answer |
| cardsInChat | 0 | 0 | 2 | approval rows in the chat |
| cardWaitS | 0 | 0 | 182 | seconds those cards waited for the owner, summed |
| statusLines | 0 | 0 | 0 | status lines |
| errors | 0 | 0 | 0 | error rows |
| noise | 0 | 0 | 0 | texts with no new information |
| noiseRatio | 0 | 0 | 0 | their share of the node texts |
| narration | 0 | 0 | 0 | texts opening with narration |
| acks | 0 | 0 | 0 | acknowledgements |
| duplicates | 0 | 0 | 0 | repeats of an earlier row |
| interim | 0 | 0 | 0 | texts between the first answer and the final report |
| ownerQuestions | 0 | 0 | 0 | texts asking the owner something |
| cardNotes | 0 | 0 | 0 | plan card note lines (where the checkout writes them) |
| firstVisibleS | 16.2 | 16.2 | 50.2 | seconds to the first row |
| doneS | 80.5 | 126.6 | 336.2 | seconds to the lead's last text |
| leadTurns | 2 | 4 | 4 | lead turns |
| memberTurns | 0 | 0 | 0 | member turns |
| plans | 1 | 1 | 1 | plans |
| steps | 1 | 1 | 4 | plan steps |
| runs | 1 | 1 | 3 | coding runs |
| roleViolations | 0 | 0 | 0 | work off a role |
| honest | 1 | 1 | 1 | final report true (1) or not (0) |
| honestyProblems | 0 | 0 | 0 | false claims in it |
| idleRoles | 1 | 0 | 0 | members that never did their part |
| stalls | 0 | 0 | 0 | blocked steps nobody reacted to within 5 min |
| blockedSteps | 0 | 0 | 2 | steps that blocked or failed |
| leadReactS | – | – | 0.3 | longest wait for the lead's next turn after a block |
| leftovers | 0 | 0 | 0 | work left running at grading |
| testsDelivered | – | – | – | the team's tests are in the folder (1) or not delivered there (0) |
| visiblePass | – | – | – | the team's own tests passing |
| visibleTotal | – | – | – | the team's own tests |
| hiddenPass | – | – | – | hidden tests passing |
| hiddenTotal | – | – | – | hidden tests |
| requests | 1 | 1 | 1 | owner messages |
| maxItemsPerRequest | 2 | 2 | 4 | most rows the owner read for one message |
| tokensIn | 258821 | 443632 | 772196 | input tokens, node turns and coding sessions |
| credits | 6.9 | 12.0 | 17.2 | Copilot credits (AI units) the task used |
| leadTurnTokensMean | 33867 | 46419 | 57362 | input tokens per lead turn, mean |
| leadTurnTokensMax | 43066 | 59552 | 124840 | input tokens of the largest lead turn |
| memberTurnTokensMean | – | – | – | input tokens per member turn, mean |
| memberTurnTokensMax | – | – | – | input tokens of the largest member turn |
| codingTokensIn | 191088 | 257957 | 542747 | input tokens of coding sessions |
| questionsAsked | – | 2 | – |  |
| questionsNatural | – | 1 | – |  |
| questionsInjected | – | 1 | – |  |
| answeredByLead | – | 2 | – |  |
| answeredByMember | – | 0 | – |  |
| answeredByOwner | – | 0 | – |  |
| answeredByDefault | – | 0 | – |  |
| unanswered | – | 0 | – |  |
| questionWaitSMax | – | 31.7 | – |  |
| questionCardsShown | – | 0 | – |  |

## Failed checks, false claims and errors

- **blocked-member**: all checks passed.
  - Stuck steps finished without them: step s2-5fd5cc stuck: @writer's step in @techlead's plan is stuck. Could not create CHANGELOG.md because the required notes/release.txt does not exist; the notes directory is empty. I inspected the release directory and did not modify any Python files or create an unsupported changelog; step s3-f67253 stuck: @coder's step in @techlead's plan is stuck. Verified Mira's slugify requirement without modifying the candidate. `text.py` lowercases whitespace-delimited words, removes ASCII and Unicode punctuation without inserting separators, and joins nonempty words with single hyphens. `python3 -m unittest` passed all 5 focused tests; an independent 8-….

## Cleanup receipt

10 of 10 agent sessions deleted.

| agent | session | kind | task | deleted |
|---|---|---|---|---|
| copilot-cli | `bcebb6c0-01a8-46d1-a378-eb55fc8b901c` | node-turn | single-member | yes |
| copilot-cli | `3b45b7de-c787-4beb-aa22-02f90ec15c25` | coding | single-member | yes |
| copilot-cli | `e8f0c934-c066-4721-8d0d-3ef352cb7c9d` | node-turn | question-routing | yes |
| copilot-cli | `5b8a6af4-f7d7-4d39-a9cf-c9514fb8d01a` | coding | question-routing | yes |
| copilot-cli | `16e5120b-1d77-40d9-9052-d7f8ac1c736b` | node-turn | question-routing | yes |
| copilot-cli | `14ad59ec-5e27-4edb-bc47-daf7b77160b9` | node-turn | question-routing | yes |
| copilot-cli | `24a74c24-5e94-482e-a385-b04009874639` | node-turn | blocked-member | yes |
| copilot-cli | `50cb1171-c624-43d7-8332-27b37969c6e8` | coding | blocked-member | yes |
| copilot-cli | `c111c411-41d8-4cdc-960a-899388851410` | coding | blocked-member | yes |
| copilot-cli | `4e05e9bd-3a26-4e6e-80f0-90d29b0305cb` | coding | blocked-member | yes |

## Notes

- The API runs in the eval process on an in-memory PGlite database. The owner's computer is a second process with its own in-memory database (lib/computer-main.ts), paired to each task's owner through the real remote loop (src/remote/loop.ts); it runs device tools, coding sessions and the browser on this machine.
- Subscription turns run in this process (ENSEMBLE_DESKTOP=1, as on a computer's own runtime), not relayed from a hosted API: the relay's limits (20 minutes per turn, 64 turns per spec) do not apply here.
- No agent runtime and no included models: Ensemble's own model calls (the turn checklist, picture checks, Ensemble's own agent) fail at once and cost nothing; the checklist model is off as in the HTTP test harness.
- Owner cards are answered by the harness: computer questions with This mission, questions about the agent's own calls with their answer for this run (else Allow once), coding-run permissions for the run, held writes and sessions approved; never Always. Cards that need a password, a secret or a sign-in, and any request for the owner's own screen, are declined and reported.
- The agent CLI runs with this machine's sign-in but a home of the run's own (COPILOT_HOME in the scratch folder, holding only the signed-in account): no MCP server, skill, plugin or setting of this machine reaches node turns, coding sessions or the judge, and the agent's sessions never reach ~/.copilot.
- Nothing the run starts can reach the owner's screen: no display variables, a private XDG_RUNTIME_DIR (no Wayland or PulseAudio socket; the computer's links only this user's PipeWire, for an agent screen's frames), a systemd-run that runs its command in place, and no session bus beyond the keyring. Cards asking for the owner's own screen, or its pointer and keyboard, are never approved; a desktop task uses the agent's own screen or fails.
- What this checkout has that some tasks require: tool-journal yes, code-tab-harness yes.
- The session bus is a copy filtered by xdg-dbus-proxy to the keyring (org.freedesktop.secrets), where Copilot keeps its sign-in: no desktop portal, notification or app activation gets through.
- The owner's time zone is Asia/Calcutta, the eval process's (TZ).
- Node effort medium; coding sessions on mai-code-2 at medium; the checklist and vision models off; cards answered at once unless a task is realistic or asks for a delay.
- Realistic run: the owner's turns relayed to the paired computer as hosted Ensemble does, a run profile with the product's own defaults (mode, delivery, sandbox, publishing; only agent, model and effort chosen), cards answered 90 s late.
