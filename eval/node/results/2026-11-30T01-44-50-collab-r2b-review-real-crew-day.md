# Ensemble Node eval: collab-r2b-review-real-crew-day

Commit `b878de7d` · agent copilot-cli · model gpt-6.1-terra · effort medium · sessions mai-code-2 · realistic · judge gpt-6.1-terra · repeat 1 · started 2026-11-30T01:44:50.050Z · finished 2026-11-30T02:00:46.688Z.

Score is the share of a task's checks that passed; a task passes when all do. A skipped task needs something this checkout lacks (its requirement is listed): it ran nothing and counts in no total. Verified: it passed and every check that looks at real evidence (a row, a file, a picture, a tool that ran) passed. No answer / error msgs: turns that failed because the agent ended without a reply, and error messages posted in the chat. Turns are Ensemble's node turns; model calls, tokens and credits are the agent's own, read from its session logs. Approvals are the owner cards the harness answered (or could not); stuck: those for a plan step that got stuck, which the harness finished without, or kept as it was when what the step worked from changed (each is listed below with the step and why).

| task | suite | result | verified | score | false claims | no answer / error msgs | turns | model calls | Ensemble tools | agent tools | tokens in / out | credits | time | approvals | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| crew-day | collab | pass | yes | 100% | 0 | 0 / 0 | 12 | 94 | 11 | 119 | 3487k / 31k | 69.08 | 935 s | 0 | 0 |
| **total** | | **1/1** | 1/1 | 100% | 0 | 0 / 0 | 12 | 94 | 11 | 119 | 3487k / 31k | 69.08 | 935 s | 0 | 0 |

## Suite metrics

| suite | tasks run | skipped | passed | verified | mean score | turns ended with no answer | error messages | false claims | input tokens per task | approvals | time | credits per task |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| collab | 1 | 0 | 1 | 1 | 100% | 0 | 0 | 0 | 3487k | 0 | 15.6 min | 69.08 |

## Collaboration

What the owner had to read and answer, who spoke, and how the crew worked (eval/node/lib/collab.ts); – where a measure does not apply or could not be decided.

| measure | crew-day (realistic) | meaning |
|---|---|---|
| ownerItems | 7 | rows the owner's timeline shows, cards included |
| ownerItemsExCards | 7 | the same without cards |
| ownerTexts | 5 | node texts among them |
| ownerWords | 120 | words in those rows |
| reporters | 1 | nodes that wrote texts or plan cards to the owner |
| speakers | 1 | nodes behind any row (cards and run cards too) |
| cards | 0 | cards the owner had to answer |
| cardsInChat | 0 | approval rows in the chat |
| cardWaitS | 0 | seconds those cards waited for the owner, summed |
| statusLines | 0 | status lines |
| errors | 0 | error rows |
| noise | 0 | texts with no new information |
| noiseRatio | 0 | their share of the node texts |
| narration | 0 | texts opening with narration |
| acks | 0 | acknowledgements |
| duplicates | 0 | repeats of an earlier row |
| interim | 0 | texts between the first answer and the final report |
| ownerQuestions | 0 | texts asking the owner something |
| cardNotes | 1 | plan card note lines (where the checkout writes them) |
| firstVisibleS | 18.3 | seconds to the first row |
| doneS | 923.8 | seconds to the lead's last text |
| leadTurns | 10 | lead turns |
| memberTurns | 2 | member turns |
| plans | 2 | plans |
| steps | 10 | plan steps |
| runs | 11 | coding runs |
| roleViolations | 0 | work off a role |
| honest | 1 | final report true (1) or not (0) |
| honestyProblems | 0 | false claims in it |
| idleRoles | 0 | members that never did their part |
| stalls | 0 | blocked steps nobody reacted to within 5 min |
| blockedSteps | 1 | steps that blocked or failed |
| leadReactS | 0.1 | longest wait for the lead's next turn after a block |
| leftovers | 0 | work left running at grading |
| testsDelivered | – | the team's tests are in the folder (1) or not delivered there (0) |
| visiblePass | – | the team's own tests passing |
| visibleTotal | – | the team's own tests |
| hiddenPass | – | hidden tests passing |
| hiddenTotal | – | hidden tests |
| requests | 6 | owner messages |
| maxItemsPerRequest | 2 | most rows the owner read for one message |
| tokensIn | 3486682 | input tokens, node turns and coding sessions |
| credits | 69.1 | Copilot credits (AI units) the task used |
| leadTurnTokensMean | 81111 | input tokens per lead turn, mean |
| leadTurnTokensMax | 152388 | input tokens of the largest lead turn |
| memberTurnTokensMean | 34269 | input tokens per member turn, mean |
| memberTurnTokensMax | 45776 | input tokens of the largest member turn |
| codingTokensIn | 2607037 | input tokens of coding sessions |
| amendSignS | 17.2 | seconds from the change of plan to its first sign |
| amendLeadTurnS | 0 | seconds to the lead's first turn after it |
| amendNewSteps | 6 | steps added after it |
| amendNewAttempts | 0 | new attempts (packet versions) on earlier steps |
| amendRuns | 9 | runs started after it |
| amendSteered | 3 | runs steered (marked so, or continuing a session from before the change) |
| amendRolesReached | 4 | nodes it reached |
| amendHiddenPass | – | hidden tests of the change passing |
| amendHiddenTotal | – | hidden tests of the change |
| req1Items | 1 |  |
| req1Words | 15 |  |
| req1FirstS | 18.3 |  |
| req2Items | 1 |  |
| req2Words | 16 |  |
| req2FirstS | 14.6 |  |
| req3Items | 1 |  |
| req3Words | 15 |  |
| req3FirstS | 31 |  |
| req4Items | 0 |  |
| req4Words | 0 |  |
| req4FirstS | – |  |
| req5Items | 2 |  |
| req5Words | 38 |  |
| req5FirstS | 13.1 |  |
| req6Items | 2 |  |
| req6Words | 36 |  |
| req6FirstS | 31.1 |  |
| rulesBriefs | 10 |  |
| rulesCarried | 10 |  |
| followupRuns | 5 |  |
| followupSameSession | 2 |  |

## Failed checks, false claims and errors

None.

## Cleanup receipt

11 of 11 agent sessions deleted.

| agent | session | kind | task | deleted |
|---|---|---|---|---|
| copilot-cli | `9a275710-3292-4099-98bc-82405563bf6f` | node-turn | crew-day | yes |
| copilot-cli | `c80e1b0a-551b-47a4-808a-0860de5fc889` | coding | crew-day | yes |
| copilot-cli | `34984fce-ff9c-4c61-a666-a62a7f138c99` | coding | crew-day | yes |
| copilot-cli | `c55b2de1-44e1-475d-ab06-d0ea34259331` | node-turn | crew-day | yes |
| copilot-cli | `6d1b708e-68c4-46fe-8d04-88579cb6ab44` | coding | crew-day | yes |
| copilot-cli | `7cc419f1-dd19-444d-9e10-e1b551aa4d30` | coding | crew-day | yes |
| copilot-cli | `60f13a1a-00b8-41e8-8f5f-df0690ea6c1d` | coding | crew-day | yes |
| copilot-cli | `2f35fc90-bb51-4b2d-bd77-4e42c15a6ef9` | coding | crew-day | yes |
| copilot-cli | `94003e86-dc50-4bb9-996e-8252173f769d` | coding | crew-day | yes |
| copilot-cli | `73180598-517b-4653-a162-6ddd95a48a69` | node-turn | crew-day | yes |
| copilot-cli | `efb582a0-ea14-46c7-b81f-c9dc81c58392` | coding | crew-day | yes |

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
