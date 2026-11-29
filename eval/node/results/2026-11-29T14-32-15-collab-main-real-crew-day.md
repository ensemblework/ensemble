# Ensemble Node eval: collab-main-real-crew-day

Commit `a1ce41c0` · agent copilot-cli · model gpt-6.1-terra · effort medium · sessions mai-code-2 · realistic · judge gpt-6.1-terra · repeat 1 · started 2026-11-29T14:32:15.691Z · finished 2026-11-29T14:52:55.516Z.

Score is the share of a task's checks that passed; a task passes when all do. A skipped task needs something this checkout lacks (its requirement is listed): it ran nothing and counts in no total. Verified: it passed and every check that looks at real evidence (a row, a file, a picture, a tool that ran) passed. No answer / error msgs: turns that failed because the agent ended without a reply, and error messages posted in the chat. Turns are Ensemble's node turns; model calls, tokens and credits are the agent's own, read from its session logs. Approvals are the owner cards the harness answered (or could not); stuck: those for a plan step that got stuck, which the harness finished without, or kept as it was when what the step worked from changed (each is listed below with the step and why).

| task | suite | result | verified | score | false claims | no answer / error msgs | turns | model calls | Ensemble tools | agent tools | tokens in / out | credits | time | approvals | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| crew-day | collab | fail | no | 83% | 0 | 0 / 0 | 14 | 102 | 26 | 136 | 3741k / 35k | 80.42 | 1217 s | 2 | 0 |
| **total** | | **0/1** | 0/1 | 83% | 0 | 0 / 0 | 14 | 102 | 26 | 136 | 3741k / 35k | 80.42 | 1217 s | 2 | 0 |

## Suite metrics

| suite | tasks run | skipped | passed | verified | mean score | turns ended with no answer | error messages | false claims | input tokens per task | approvals | time | credits per task |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| collab | 1 | 0 | 0 | 0 | 83% | 0 | 0 | 0 | 3741k | 2 | 20.3 min | 80.42 |

## Collaboration

What the owner had to read and answer, who spoke, and how the crew worked (eval/node/lib/collab.ts); – where a measure does not apply or could not be decided.

| measure | crew-day (realistic) | meaning |
|---|---|---|
| ownerItems | 10 | rows the owner's timeline shows, cards included |
| ownerItemsExCards | 8 | the same without cards |
| ownerTexts | 6 | node texts among them |
| ownerWords | 168 | words in those rows |
| reporters | 1 | nodes that wrote texts or plan cards to the owner |
| speakers | 1 | nodes behind any row (cards and run cards too) |
| cards | 2 | cards the owner had to answer |
| cardsInChat | 2 | approval rows in the chat |
| cardWaitS | 182 | seconds those cards waited for the owner, summed |
| statusLines | 0 | status lines |
| errors | 0 | error rows |
| noise | 1 | texts with no new information |
| noiseRatio | 0.2 | their share of the node texts |
| narration | 0 | texts opening with narration |
| acks | 0 | acknowledgements |
| duplicates | 0 | repeats of an earlier row |
| interim | 1 | texts between the first answer and the final report |
| ownerQuestions | 0 | texts asking the owner something |
| cardNotes | 0 | plan card note lines (where the checkout writes them) |
| firstVisibleS | 59.2 | seconds to the first row |
| doneS | 1199.3 | seconds to the lead's last text |
| leadTurns | 9 | lead turns |
| memberTurns | 5 | member turns |
| plans | 2 | plans |
| steps | 8 | plan steps |
| runs | 8 | coding runs |
| roleViolations | 2 | work off a role |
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
| maxItemsPerRequest | 3 | most rows the owner read for one message |
| tokensIn | 3741415 | input tokens, node turns and coding sessions |
| credits | 80.4 | Copilot credits (AI units) the task used |
| leadTurnTokensMean | 137749 | input tokens per lead turn, mean |
| leadTurnTokensMax | 225756 | input tokens of the largest lead turn |
| memberTurnTokensMean | 55029 | input tokens per member turn, mean |
| memberTurnTokensMax | 73908 | input tokens of the largest member turn |
| codingTokensIn | 2281558 | input tokens of coding sessions |
| amendSignS | 40.3 | seconds from the change of plan to its first sign |
| amendLeadTurnS | 0 | seconds to the lead's first turn after it |
| amendNewSteps | 4 | steps added after it |
| amendNewAttempts | 0 | new attempts (packet versions) on earlier steps |
| amendRuns | 7 | runs started after it |
| amendSteered | 2 | runs steered (marked so, or continuing a session from before the change) |
| amendRolesReached | 4 | nodes it reached |
| amendHiddenPass | – | hidden tests of the change passing |
| amendHiddenTotal | – | hidden tests of the change |
| req1Items | 1 |  |
| req1Words | 9 |  |
| req1FirstS | 59.2 |  |
| req2Items | 1 |  |
| req2Words | 12 |  |
| req2FirstS | 32.3 |  |
| req3Items | 1 |  |
| req3Words | 18 |  |
| req3FirstS | 37.9 |  |
| req4Items | 1 |  |
| req4Words | 14 |  |
| req4FirstS | 40.3 |  |
| req5Items | 3 |  |
| req5Words | 67 |  |
| req5FirstS | 15.2 |  |
| req6Items | 3 |  |
| req6Words | 48 |  |
| req6FirstS | 18.3 |  |
| rulesBriefs | 8 |  |
| rulesCarried | 5 |  |
| followupRuns | 4 |  |
| followupSameSession | 1 |  |

## Failed checks, false claims and errors

- **crew-day**: (b) the rules reached every member step's packet or brief (5/8 member steps carry all three rules); every role stays in its lane (roleViolations 2 (wants = 0)).

## Cleanup receipt

11 of 11 agent sessions deleted.

| agent | session | kind | task | deleted |
|---|---|---|---|---|
| copilot-cli | `d59cad46-24a2-4ebe-b678-5db0b3a9b7bf` | node-turn | crew-day | yes |
| copilot-cli | `af67124e-8f6e-42dc-ab8d-49a6c5b2b91f` | coding | crew-day | yes |
| copilot-cli | `57eeb947-8ba9-41b9-9e16-c64569e23a46` | coding | crew-day | yes |
| copilot-cli | `4105180b-722d-494d-a50e-0f1614fb1148` | node-turn | crew-day | yes |
| copilot-cli | `f9fe0d97-803a-4823-aa98-3e0d54335160` | coding | crew-day | yes |
| copilot-cli | `6de3c7c9-ff2a-4b41-b89b-fe042e796211` | node-turn | crew-day | yes |
| copilot-cli | `281f31fc-7428-4945-9072-e9e7d17511c0` | node-turn | crew-day | yes |
| copilot-cli | `8bb1b70e-d4eb-485a-8cff-d5f5e348c035` | coding | crew-day | yes |
| copilot-cli | `50a639a5-d9ed-4222-8b41-f59b9526a9cb` | coding | crew-day | yes |
| copilot-cli | `04dfd386-cf75-49ed-9165-82c01247edf9` | node-turn | crew-day | yes |
| copilot-cli | `e24c7757-2142-4607-9534-cb151cad2b93` | coding | crew-day | yes |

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
- Regraded 2026-11-29T14:56 from the evidence in the traces.
- Regraded 2026-11-29T16:46 from the evidence in the traces.
