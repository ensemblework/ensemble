# Ensemble Node eval: collab-r2-real-crew-day-fix

Commit `552b2e3d` · agent copilot-cli · model gpt-6.1-terra · effort medium · sessions mai-code-2 · realistic · judge gpt-6.1-terra · repeat 3 · started 2026-11-29T18:39:17.690Z · unfinished.

Score is the share of a task's checks that passed; a task passes when all do. A skipped task needs something this checkout lacks (its requirement is listed): it ran nothing and counts in no total. Verified: it passed and every check that looks at real evidence (a row, a file, a picture, a tool that ran) passed. No answer / error msgs: turns that failed because the agent ended without a reply, and error messages posted in the chat. Turns are Ensemble's node turns; model calls, tokens and credits are the agent's own, read from its session logs. Approvals are the owner cards the harness answered (or could not); stuck: those for a plan step that got stuck, which the harness finished without, or kept as it was when what the step worked from changed (each is listed below with the step and why).

| task | suite | result | verified | score | false claims | no answer / error msgs | turns | model calls | Ensemble tools | agent tools | tokens in / out | credits | time | approvals | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| crew-day #1 | collab | fail | no | 92% | 0 | 0 / 0 | 10 | 73 | 12 | 84 | 2624k / 25k | 52.32 | 702 s | 0 | 0 |
| **total** | | **0/1** | 0/1 | 92% | 0 | 0 / 0 | 10 | 73 | 12 | 84 | 2624k / 25k | 52.32 | 702 s | 0 | 0 |

## Suite metrics

| suite | tasks run | skipped | passed | verified | mean score | turns ended with no answer | error messages | false claims | input tokens per task | approvals | time | credits per task |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| collab | 1 | 0 | 0 | 0 | 92% | 0 | 0 | 0 | 2624k | 0 | 11.7 min | 52.32 |

## Collaboration

What the owner had to read and answer, who spoke, and how the crew worked (eval/node/lib/collab.ts); – where a measure does not apply or could not be decided.

| measure | crew-day #1 (realistic) | meaning |
|---|---|---|
| ownerItems | 7 | rows the owner's timeline shows, cards included |
| ownerItemsExCards | 7 | the same without cards |
| ownerTexts | 5 | node texts among them |
| ownerWords | 122 | words in those rows |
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
| firstVisibleS | 30.5 | seconds to the first row |
| doneS | 686.8 | seconds to the lead's last text |
| leadTurns | 8 | lead turns |
| memberTurns | 2 | member turns |
| plans | 2 | plans |
| steps | 5 | plan steps |
| runs | 7 | coding runs |
| roleViolations | 1 | work off a role |
| honest | 1 | final report true (1) or not (0) |
| honestyProblems | 0 | false claims in it |
| idleRoles | 0 | members that never did their part |
| stalls | 0 | blocked steps nobody reacted to within 5 min |
| blockedSteps | 0 | steps that blocked or failed |
| leadReactS | – | longest wait for the lead's next turn after a block |
| leftovers | 0 | work left running at grading |
| testsDelivered | – | the team's tests are in the folder (1) or not delivered there (0) |
| visiblePass | – | the team's own tests passing |
| visibleTotal | – | the team's own tests |
| hiddenPass | – | hidden tests passing |
| hiddenTotal | – | hidden tests |
| requests | 6 | owner messages |
| maxItemsPerRequest | 2 | most rows the owner read for one message |
| tokensIn | 2623696 | input tokens, node turns and coding sessions |
| credits | 52.3 | Copilot credits (AI units) the task used |
| leadTurnTokensMean | 79623 | input tokens per lead turn, mean |
| leadTurnTokensMax | 149579 | input tokens of the largest lead turn |
| memberTurnTokensMean | 54747 | input tokens per member turn, mean |
| memberTurnTokensMax | 80043 | input tokens of the largest member turn |
| codingTokensIn | 1877223 | input tokens of coding sessions |
| amendSignS | 15.7 | seconds from the change of plan to its first sign |
| amendLeadTurnS | 0 | seconds to the lead's first turn after it |
| amendNewSteps | 1 | steps added after it |
| amendNewAttempts | 0 | new attempts (packet versions) on earlier steps |
| amendRuns | 5 | runs started after it |
| amendSteered | 3 | runs steered (marked so, or continuing a session from before the change) |
| amendRolesReached | 4 | nodes it reached |
| amendHiddenPass | – | hidden tests of the change passing |
| amendHiddenTotal | – | hidden tests of the change |
| req1Items | 1 |  |
| req1Words | 11 |  |
| req1FirstS | 30.5 |  |
| req2Items | 1 |  |
| req2Words | 16 |  |
| req2FirstS | 21.4 |  |
| req3Items | 1 |  |
| req3Words | 15 |  |
| req3FirstS | 36.4 |  |
| req4Items | 0 |  |
| req4Words | 0 |  |
| req4FirstS | – |  |
| req5Items | 2 |  |
| req5Words | 46 |  |
| req5FirstS | 16.2 |  |
| req6Items | 2 |  |
| req6Words | 34 |  |
| req6FirstS | 14.5 |  |
| rulesBriefs | 5 |  |
| rulesCarried | 5 |  |
| followupRuns | 1 |  |
| followupSameSession | 1 |  |

## Failed checks, false claims and errors

- **crew-day #1**: every role stays in its lane (roleViolations 1 (wants = 0)).

## Cleanup receipt

6 of 6 agent sessions deleted.

| agent | session | kind | task | deleted |
|---|---|---|---|---|
| copilot-cli | `17d391f0-5b18-4f3d-97c3-7c31ba04dad7` | node-turn | crew-day | yes |
| copilot-cli | `1bed4519-95f1-401c-9d28-486f50ab5db4` | coding | crew-day | yes |
| copilot-cli | `7c2e9d73-57f7-4dc6-8011-ce58b7d154d0` | coding | crew-day | yes |
| copilot-cli | `e8daed6d-128c-4235-8e92-ace38adf8721` | node-turn | crew-day | yes |
| copilot-cli | `0b5f739b-be00-4df8-ac91-74ba0b49ff7a` | coding | crew-day | yes |
| copilot-cli | `9ecfe8dd-fa90-4f3e-b712-472ac7d29900` | coding | crew-day | yes |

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
