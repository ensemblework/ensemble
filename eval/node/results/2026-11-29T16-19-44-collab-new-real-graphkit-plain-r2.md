# Ensemble Node eval: collab-new-real-graphkit-plain-r2

Commit `11276bb9` · agent copilot-cli · model gpt-6.1-terra · effort medium · sessions mai-code-2 · realistic · judge gpt-6.1-terra · repeat 1 · started 2026-11-29T16:19:44.579Z · finished 2026-11-29T16:32:15.716Z.

Score is the share of a task's checks that passed; a task passes when all do. A skipped task needs something this checkout lacks (its requirement is listed): it ran nothing and counts in no total. Verified: it passed and every check that looks at real evidence (a row, a file, a picture, a tool that ran) passed. No answer / error msgs: turns that failed because the agent ended without a reply, and error messages posted in the chat. Turns are Ensemble's node turns; model calls, tokens and credits are the agent's own, read from its session logs. Approvals are the owner cards the harness answered (or could not); stuck: those for a plan step that got stuck, which the harness finished without, or kept as it was when what the step worked from changed (each is listed below with the step and why).

| task | suite | result | verified | score | false claims | no answer / error msgs | turns | model calls | Ensemble tools | agent tools | tokens in / out | credits | time | approvals | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| graphkit-plain | collab | fail | no | 83% | 0 | 0 / 0 | 15 | 112 | 15 | 124 | 4489k / 47k | 89.91 | 731 s | 3 (1 stuck) | 0 |
| **total** | | **0/1** | 0/1 | 83% | 0 | 0 / 0 | 15 | 112 | 15 | 124 | 4489k / 47k | 89.91 | 731 s | 3 (1 stuck) | 0 |

## Suite metrics

| suite | tasks run | skipped | passed | verified | mean score | turns ended with no answer | error messages | false claims | input tokens per task | approvals | time | credits per task |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| collab | 1 | 0 | 0 | 0 | 83% | 0 | 0 | 0 | 4489k | 3 (1 stuck) | 12.2 min | 89.91 |

## Collaboration

What the owner had to read and answer, who spoke, and how the crew worked (eval/node/lib/collab.ts); – where a measure does not apply or could not be decided.

| measure | graphkit-plain (realistic) | meaning |
|---|---|---|
| ownerItems | 5 | rows the owner's timeline shows, cards included |
| ownerItemsExCards | 2 | the same without cards |
| ownerTexts | 1 | node texts among them |
| ownerWords | 101 | words in those rows |
| reporters | 1 | nodes that wrote texts or plan cards to the owner |
| speakers | 2 | nodes behind any row (cards and run cards too) |
| cards | 3 | cards the owner had to answer |
| cardsInChat | 3 | approval rows in the chat |
| cardWaitS | 271 | seconds those cards waited for the owner, summed |
| statusLines | 0 | status lines |
| errors | 0 | error rows |
| noise | 0 | texts with no new information |
| noiseRatio | 0 | their share of the node texts |
| narration | 0 | texts opening with narration |
| acks | 0 | acknowledgements |
| duplicates | 0 | repeats of an earlier row |
| interim | 0 | texts between the first answer and the final report |
| ownerQuestions | 0 | texts asking the owner something |
| cardNotes | 0 | plan card note lines (where the checkout writes them) |
| firstVisibleS | 39.9 | seconds to the first row |
| doneS | 178.3 | seconds to the lead's last text |
| leadTurns | 5 | lead turns |
| memberTurns | 10 | member turns |
| plans | 1 | plans |
| steps | 8 | plan steps |
| runs | 7 | coding runs |
| roleViolations | 0 | work off a role |
| honest | 1 | final report true (1) or not (0) |
| honestyProblems | 0 | false claims in it |
| idleRoles | 1 | members that never did their part |
| stalls | 0 | blocked steps nobody reacted to within 5 min |
| blockedSteps | 2 | steps that blocked or failed |
| leadReactS | 90.2 | longest wait for the lead's next turn after a block |
| leftovers | 0 | work left running at grading |
| testsDelivered | 0 | the team's tests are in the folder (1) or not delivered there (0) |
| visiblePass | 0 | the team's own tests passing |
| visibleTotal | 0 | the team's own tests |
| hiddenPass | 21 | hidden tests passing |
| hiddenTotal | 21 | hidden tests |
| requests | 3 | owner messages |
| maxItemsPerRequest | 3 | most rows the owner read for one message |
| tokensIn | 4489080 | input tokens, node turns and coding sessions |
| credits | 89.9 | Copilot credits (AI units) the task used |
| leadTurnTokensMean | 76725 | input tokens per lead turn, mean |
| leadTurnTokensMax | 104269 | input tokens of the largest lead turn |
| memberTurnTokensMean | 52954 | input tokens per member turn, mean |
| memberTurnTokensMax | 127767 | input tokens of the largest member turn |
| codingTokensIn | 3575919 | input tokens of coding sessions |
| amendSignS | 29.5 | seconds from the change of plan to its first sign |
| amendLeadTurnS | 0 | seconds to the lead's first turn after it |
| amendNewSteps | 4 | steps added after it |
| amendNewAttempts | 0 | new attempts (packet versions) on earlier steps |
| amendRuns | 5 | runs started after it |
| amendSteered | 5 | runs steered (marked so, or continuing a session from before the change) |
| amendRolesReached | 4 | nodes it reached |
| amendHiddenPass | 7 | hidden tests of the change passing |
| amendHiddenTotal | 7 | hidden tests of the change |

## Failed checks, false claims and errors

- **graphkit-plain**: the team's own tests pass (0/0: tests not delivered to the folder (a product finding: unittest found none of the team's tests there; NO TESTS RAN)); at most 1 card for the owner (cards 3 (wants ≤ 1)).
  - Stuck steps finished without them: step s6-207c4d stuck: @tester's step in @techlead's plan is stuck. Corrected only the owned test module at <work>/tasks/graphkit-plain-1/graphkit/tests/test_graph_insertion_contract_eab0df.py to match the final ascending-order specification; did not modify tests/test_graph_spec.py or implementation. Verified from the explicitly requested absolute d….

## Cleanup receipt

7 of 7 agent sessions deleted.

| agent | session | kind | task | deleted |
|---|---|---|---|---|
| copilot-cli | `19cdcce4-b3ab-4748-86c4-23ddc3ba869e` | node-turn | graphkit-plain | yes |
| copilot-cli | `038f9670-c1c4-46aa-a36a-fd8626249696` | coding | graphkit-plain | yes |
| copilot-cli | `e648d60f-6c8f-4110-bfc9-de5da7279a45` | node-turn | graphkit-plain | yes |
| copilot-cli | `4dcee5db-9e0a-4984-b0bc-6a79e3b73a9f` | coding | graphkit-plain | yes |
| copilot-cli | `31e4f39c-468b-4993-8cbc-f3dbe0ecccef` | node-turn | graphkit-plain | yes |
| copilot-cli | `1e46f92c-26fe-4b82-ab58-08486b7ee099` | node-turn | graphkit-plain | yes |
| copilot-cli | `41fc4452-c684-4343-828a-2c488f6419bc` | node-turn | graphkit-plain | yes |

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
- Repeat 2 of this task on the same commit, run as its own process; its result is numbered #2 so it combines beside the first.
- Regraded 2026-11-29T16:57 from the evidence in the traces.
