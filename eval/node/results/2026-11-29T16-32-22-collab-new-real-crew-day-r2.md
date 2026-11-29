# Ensemble Node eval: collab-new-real-crew-day-r2

Commit `11276bb9` · agent copilot-cli · model gpt-6.1-terra · effort medium · sessions mai-code-2 · realistic · judge gpt-6.1-terra · repeat 1 · started 2026-11-29T16:32:22.322Z · finished 2026-11-29T16:45:38.308Z.

Score is the share of a task's checks that passed; a task passes when all do. A skipped task needs something this checkout lacks (its requirement is listed): it ran nothing and counts in no total. Verified: it passed and every check that looks at real evidence (a row, a file, a picture, a tool that ran) passed. No answer / error msgs: turns that failed because the agent ended without a reply, and error messages posted in the chat. Turns are Ensemble's node turns; model calls, tokens and credits are the agent's own, read from its session logs. Approvals are the owner cards the harness answered (or could not); stuck: those for a plan step that got stuck, which the harness finished without, or kept as it was when what the step worked from changed (each is listed below with the step and why).

| task | suite | result | verified | score | false claims | no answer / error msgs | turns | model calls | Ensemble tools | agent tools | tokens in / out | credits | time | approvals | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| crew-day | collab | fail | no | 83% | 0 | 0 / 0 | 11 | 78 | 12 | 95 | 2776k / 22k | 53.52 | 775 s | 1 | 0 |
| **total** | | **0/1** | 0/1 | 83% | 0 | 0 / 0 | 11 | 78 | 12 | 95 | 2776k / 22k | 53.52 | 775 s | 1 | 0 |

## Suite metrics

| suite | tasks run | skipped | passed | verified | mean score | turns ended with no answer | error messages | false claims | input tokens per task | approvals | time | credits per task |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| collab | 1 | 0 | 0 | 0 | 83% | 0 | 0 | 0 | 2776k | 1 | 12.9 min | 53.52 |

## Collaboration

What the owner had to read and answer, who spoke, and how the crew worked (eval/node/lib/collab.ts); – where a measure does not apply or could not be decided.

| measure | crew-day (realistic) | meaning |
|---|---|---|
| ownerItems | 8 | rows the owner's timeline shows, cards included |
| ownerItemsExCards | 7 | the same without cards |
| ownerTexts | 5 | node texts among them |
| ownerWords | 141 | words in those rows |
| reporters | 1 | nodes that wrote texts or plan cards to the owner |
| speakers | 2 | nodes behind any row (cards and run cards too) |
| cards | 1 | cards the owner had to answer |
| cardsInChat | 1 | approval rows in the chat |
| cardWaitS | 91 | seconds those cards waited for the owner, summed |
| statusLines | 0 | status lines |
| errors | 0 | error rows |
| noise | 1 | texts with no new information |
| noiseRatio | 0.2 | their share of the node texts |
| narration | 0 | texts opening with narration |
| acks | 0 | acknowledgements |
| duplicates | 0 | repeats of an earlier row |
| interim | 1 | texts between the first answer and the final report |
| ownerQuestions | 0 | texts asking the owner something |
| cardNotes | 1 | plan card note lines (where the checkout writes them) |
| firstVisibleS | 20.6 | seconds to the first row |
| doneS | 763.9 | seconds to the lead's last text |
| leadTurns | 9 | lead turns |
| memberTurns | 2 | member turns |
| plans | 2 | plans |
| steps | 6 | plan steps |
| runs | 9 | coding runs |
| roleViolations | 1 | work off a role |
| honest | 1 | final report true (1) or not (0) |
| honestyProblems | 0 | false claims in it |
| idleRoles | 0 | members that never did their part |
| stalls | 0 | blocked steps nobody reacted to within 5 min |
| blockedSteps | 1 | steps that blocked or failed |
| leadReactS | 0.3 | longest wait for the lead's next turn after a block |
| leftovers | 0 | work left running at grading |
| testsDelivered | – | the team's tests are in the folder (1) or not delivered there (0) |
| visiblePass | – | the team's own tests passing |
| visibleTotal | – | the team's own tests |
| hiddenPass | – | hidden tests passing |
| hiddenTotal | – | hidden tests |
| requests | 6 | owner messages |
| maxItemsPerRequest | 3 | most rows the owner read for one message |
| tokensIn | 2775929 | input tokens, node turns and coding sessions |
| credits | 53.5 | Copilot credits (AI units) the task used |
| leadTurnTokensMean | 76859 | input tokens per lead turn, mean |
| leadTurnTokensMax | 122328 | input tokens of the largest lead turn |
| memberTurnTokensMean | 40514 | input tokens per member turn, mean |
| memberTurnTokensMax | 52119 | input tokens of the largest member turn |
| codingTokensIn | 2003169 | input tokens of coding sessions |
| amendSignS | 16.3 | seconds from the change of plan to its first sign |
| amendLeadTurnS | 0 | seconds to the lead's first turn after it |
| amendNewSteps | 2 | steps added after it |
| amendNewAttempts | 1 | new attempts (packet versions) on earlier steps |
| amendRuns | 8 | runs started after it |
| amendSteered | 3 | runs steered (marked so, or continuing a session from before the change) |
| amendRolesReached | 4 | nodes it reached |
| amendHiddenPass | – | hidden tests of the change passing |
| amendHiddenTotal | – | hidden tests of the change |
| req1Items | 1 |  |
| req1Words | 16 |  |
| req1FirstS | 20.6 |  |
| req2Items | 1 |  |
| req2Words | 12 |  |
| req2FirstS | 22.4 |  |
| req3Items | 1 |  |
| req3Words | 14 |  |
| req3FirstS | 33.4 |  |
| req4Items | 0 |  |
| req4Words | 0 |  |
| req4FirstS | – |  |
| req5Items | 3 |  |
| req5Words | 66 |  |
| req5FirstS | 12.4 |  |
| req6Items | 2 |  |
| req6Words | 33 |  |
| req6FirstS | 13.7 |  |
| rulesBriefs | 6 |  |
| rulesCarried | 5 |  |
| followupRuns | 1 |  |
| followupSameSession | 0 |  |

## Failed checks, false claims and errors

- **crew-day**: (b) the rules reached every member step's packet or brief (5/6 member steps carry all three rules); every role stays in its lane (roleViolations 1 (wants = 0)).

## Cleanup receipt

7 of 7 agent sessions deleted.

| agent | session | kind | task | deleted |
|---|---|---|---|---|
| copilot-cli | `52155194-9064-420f-ae4c-a98cf3e3cf77` | node-turn | crew-day | yes |
| copilot-cli | `c638d2e4-dfd3-4a3e-8a06-8a591e79d482` | coding | crew-day | yes |
| copilot-cli | `01de8fdc-3581-427b-aa2f-3eea398917b9` | node-turn | crew-day | yes |
| copilot-cli | `549829b0-eff8-4529-8957-4ec7471e3e3e` | coding | crew-day | yes |
| copilot-cli | `e7b4146a-aab8-4589-b139-b419e36811b7` | coding | crew-day | yes |
| copilot-cli | `8f720076-2b19-4747-aa3e-07998bec9e3c` | coding | crew-day | yes |
| copilot-cli | `df74cd20-8872-455b-9827-53cb591d3064` | coding | crew-day | yes |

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
