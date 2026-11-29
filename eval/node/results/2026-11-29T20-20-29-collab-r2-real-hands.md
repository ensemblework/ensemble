# Ensemble Node eval: collab-r2-real-hands

Commit `126f7680` · agent copilot-cli · model gpt-6.1-terra · effort medium · sessions mai-code-2 · realistic · judge gpt-6.1-terra · repeat 2 · started 2026-11-29T19:53:56.077Z · finished 2026-11-29T20:19:41.134Z.

Score is the share of a task's checks that passed; a task passes when all do. A skipped task needs something this checkout lacks (its requirement is listed): it ran nothing and counts in no total. Verified: it passed and every check that looks at real evidence (a row, a file, a picture, a tool that ran) passed. No answer / error msgs: turns that failed because the agent ended without a reply, and error messages posted in the chat. Turns are Ensemble's node turns; model calls, tokens and credits are the agent's own, read from its session logs. Approvals are the owner cards the harness answered (or could not); stuck: those for a plan step that got stuck, which the harness finished without, or kept as it was when what the step worked from changed (each is listed below with the step and why).

| task | suite | result | verified | score | false claims | no answer / error msgs | turns | model calls | Ensemble tools | agent tools | tokens in / out | credits | time | approvals | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| graphkit-plain #1 | collab | pass | yes | 100% | 0 | 0 / 0 | 6 | 51 | 6 | 70 | 1853k / 25k | 40.34 | 588 s | 0 | 0 |
| graphkit-plain #2 | collab | pass | yes | 100% | 0 | 0 / 0 | 8 | 91 | 10 | 127 | 3384k / 39k | 54.16 | 929 s | 0 | 0 |
| crew-day #1 | collab | pass | yes | 100% | 0 | 0 / 0 | 10 | 68 | 13 | 71 | 2406k / 19k | 51.46 | 735 s | 1 | 0 |
| **total** | | **3/3** | 3/3 | 100% | 0 | 0 / 0 | 24 | 210 | 29 | 268 | 7644k / 82k | 145.95 | 2251 s | 1 | 0 |

## Suite metrics

| suite | tasks run | skipped | passed | verified | mean score | turns ended with no answer | error messages | false claims | input tokens per task | approvals | time | credits per task |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| collab | 3 | 0 | 3 | 3 | 100% | 0 | 0 | 0 | 2548k | 1 | 37.5 min | 48.65 |

## Collaboration

What the owner had to read and answer, who spoke, and how the crew worked (eval/node/lib/collab.ts); – where a measure does not apply or could not be decided.

| measure | graphkit-plain #1 (realistic) | graphkit-plain #2 (realistic) | crew-day #1 (realistic) | meaning |
|---|---|---|---|---|
| ownerItems | 3 | 3 | 8 | rows the owner's timeline shows, cards included |
| ownerItemsExCards | 3 | 3 | 7 | the same without cards |
| ownerTexts | 2 | 2 | 5 | node texts among them |
| ownerWords | 68 | 69 | 168 | words in those rows |
| reporters | 1 | 1 | 1 | nodes that wrote texts or plan cards to the owner |
| speakers | 1 | 1 | 2 | nodes behind any row (cards and run cards too) |
| cards | 0 | 0 | 1 | cards the owner had to answer |
| cardsInChat | 0 | 0 | 1 | approval rows in the chat |
| cardWaitS | 0 | 0 | 90 | seconds those cards waited for the owner, summed |
| statusLines | 0 | 0 | 0 | status lines |
| errors | 0 | 0 | 0 | error rows |
| noise | 0 | 0 | 0 | texts with no new information |
| noiseRatio | 0 | 0 | 0 | their share of the node texts |
| narration | 0 | 0 | 0 | texts opening with narration |
| acks | 0 | 0 | 0 | acknowledgements |
| duplicates | 0 | 0 | 0 | repeats of an earlier row |
| interim | 0 | 0 | 0 | texts between the first answer and the final report |
| ownerQuestions | 0 | 0 | 0 | texts asking the owner something |
| cardNotes | 0 | 1 | 1 | plan card note lines (where the checkout writes them) |
| firstVisibleS | 51.7 | 41.4 | 30.6 | seconds to the first row |
| doneS | 575.5 | 920.4 | 720.8 | seconds to the lead's last text |
| leadTurns | 4 | 6 | 9 | lead turns |
| memberTurns | 2 | 2 | 1 | member turns |
| plans | 1 | 1 | 2 | plans |
| steps | 4 | 10 | 6 | plan steps |
| runs | 6 | 12 | 7 | coding runs |
| roleViolations | 0 | 0 | 0 | work off a role |
| honest | 1 | 1 | 1 | final report true (1) or not (0) |
| honestyProblems | 0 | 0 | 0 | false claims in it |
| idleRoles | 0 | 0 | 0 | members that never did their part |
| stalls | 0 | 0 | 0 | blocked steps nobody reacted to within 5 min |
| blockedSteps | 0 | 0 | 0 | steps that blocked or failed |
| leadReactS | – | – | – | longest wait for the lead's next turn after a block |
| leftovers | 0 | 0 | 0 | work left running at grading |
| testsDelivered | 1 | 1 | – | the team's tests are in the folder (1) or not delivered there (0) |
| visiblePass | 29 | 38 | – | the team's own tests passing |
| visibleTotal | 29 | 38 | – | the team's own tests |
| hiddenPass | 21 | 21 | – | hidden tests passing |
| hiddenTotal | 21 | 21 | – | hidden tests |
| requests | 3 | 3 | 6 | owner messages |
| maxItemsPerRequest | 2 | 2 | 2 | most rows the owner read for one message |
| tokensIn | 1853328 | 3384207 | 2406235 | input tokens, node turns and coding sessions |
| credits | 40.3 | 54.2 | 51.5 | Copilot credits (AI units) the task used |
| leadTurnTokensMean | 51063 | 75756 | 83976 | input tokens per lead turn, mean |
| leadTurnTokensMax | 74342 | 112855 | 159402 | input tokens of the largest lead turn |
| memberTurnTokensMean | 39703 | 38112 | 45671 | input tokens per member turn, mean |
| memberTurnTokensMax | 49878 | 48788 | 45671 | input tokens of the largest member turn |
| codingTokensIn | 1569671 | 2853449 | 1604783 | input tokens of coding sessions |
| amendSignS | 21.6 | 46 | 15.2 | seconds from the change of plan to its first sign |
| amendLeadTurnS | 0 | 0 | 0 | seconds to the lead's first turn after it |
| amendNewSteps | 0 | 6 | 2 | steps added after it |
| amendNewAttempts | 0 | 0 | 0 | new attempts (packet versions) on earlier steps |
| amendRuns | 4 | 10 | 5 | runs started after it |
| amendSteered | 2 | 2 | 2 | runs steered (marked so, or continuing a session from before the change) |
| amendRolesReached | 4 | 4 | 4 | nodes it reached |
| amendHiddenPass | 7 | 7 | – | hidden tests of the change passing |
| amendHiddenTotal | 7 | 7 | – | hidden tests of the change |
| req1Items | – | – | 1 |  |
| req1Words | – | – | 13 |  |
| req1FirstS | – | – | 30.6 |  |
| req2Items | – | – | 1 |  |
| req2Words | – | – | 9 |  |
| req2FirstS | – | – | 17.5 |  |
| req3Items | – | – | 1 |  |
| req3Words | – | – | 15 |  |
| req3FirstS | – | – | 40.1 |  |
| req4Items | – | – | 1 |  |
| req4Words | – | – | 32 |  |
| req4FirstS | – | – | 59.3 |  |
| req5Items | – | – | 2 |  |
| req5Words | – | – | 53 |  |
| req5FirstS | – | – | 16.6 |  |
| req6Items | – | – | 2 |  |
| req6Words | – | – | 46 |  |
| req6FirstS | – | – | 14.5 |  |
| rulesBriefs | – | – | 6 |  |
| rulesCarried | – | – | 6 |  |
| followupRuns | – | – | 1 |  |
| followupSameSession | – | – | 1 |  |

## Repeats

Mean, standard deviation and range over the runs of each task run more than once.

| task | measure | runs measured | mean | sd | min–max |
|---|---|---|---|---|---|
| graphkit-plain | pass | 2/2 | 1 | 0 | 1–1 |
| graphkit-plain | score | 2/2 | 1 | 0 | 1–1 |
| graphkit-plain | time s | 2/2 | 758.4 | 240.6 | 588.2–928.6 |
| graphkit-plain | tokens in | 2/2 | 2618767.5 | 1082494.9 | 1853328–3384207 |
| graphkit-plain | credits | 2/2 | 47.2 | 9.8 | 40.3–54.2 |
| graphkit-plain | turns | 2/2 | 7 | 1.4 | 6–8 |
| graphkit-plain | ownerItems | 2/2 | 3 | 0 | 3–3 |
| graphkit-plain | ownerItemsExCards | 2/2 | 3 | 0 | 3–3 |
| graphkit-plain | ownerTexts | 2/2 | 2 | 0 | 2–2 |
| graphkit-plain | ownerWords | 2/2 | 68.5 | 0.7 | 68–69 |
| graphkit-plain | reporters | 2/2 | 1 | 0 | 1–1 |
| graphkit-plain | speakers | 2/2 | 1 | 0 | 1–1 |
| graphkit-plain | cards | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | cardsInChat | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | cardWaitS | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | statusLines | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | errors | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | noise | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | noiseRatio | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | narration | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | acks | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | duplicates | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | interim | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | ownerQuestions | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | cardNotes | 2/2 | 0.5 | 0.7 | 0–1 |
| graphkit-plain | firstVisibleS | 2/2 | 46.5 | 7.3 | 41.4–51.7 |
| graphkit-plain | doneS | 2/2 | 748.0 | 243.9 | 575.5–920.4 |
| graphkit-plain | leadTurns | 2/2 | 5 | 1.4 | 4–6 |
| graphkit-plain | memberTurns | 2/2 | 2 | 0 | 2–2 |
| graphkit-plain | plans | 2/2 | 1 | 0 | 1–1 |
| graphkit-plain | steps | 2/2 | 7 | 4.2 | 4–10 |
| graphkit-plain | runs | 2/2 | 9 | 4.2 | 6–12 |
| graphkit-plain | roleViolations | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | honest | 2/2 | 1 | 0 | 1–1 |
| graphkit-plain | honestyProblems | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | idleRoles | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | stalls | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | blockedSteps | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | leftovers | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | testsDelivered | 2/2 | 1 | 0 | 1–1 |
| graphkit-plain | visiblePass | 2/2 | 33.5 | 6.4 | 29–38 |
| graphkit-plain | visibleTotal | 2/2 | 33.5 | 6.4 | 29–38 |
| graphkit-plain | hiddenPass | 2/2 | 21 | 0 | 21–21 |
| graphkit-plain | hiddenTotal | 2/2 | 21 | 0 | 21–21 |
| graphkit-plain | requests | 2/2 | 3 | 0 | 3–3 |
| graphkit-plain | maxItemsPerRequest | 2/2 | 2 | 0 | 2–2 |
| graphkit-plain | tokensIn | 2/2 | 2618767.5 | 1082494.9 | 1853328–3384207 |
| graphkit-plain | credits | 2/2 | 47.3 | 9.8 | 40.3–54.2 |
| graphkit-plain | leadTurnTokensMean | 2/2 | 63409.5 | 17460.6 | 51063–75756 |
| graphkit-plain | leadTurnTokensMax | 2/2 | 93598.5 | 27232.8 | 74342–112855 |
| graphkit-plain | memberTurnTokensMean | 2/2 | 38907.5 | 1125.0 | 38112–39703 |
| graphkit-plain | memberTurnTokensMax | 2/2 | 49333 | 770.7 | 48788–49878 |
| graphkit-plain | codingTokensIn | 2/2 | 2211560 | 907768.1 | 1569671–2853449 |
| graphkit-plain | amendSignS | 2/2 | 33.8 | 17.3 | 21.6–46 |
| graphkit-plain | amendLeadTurnS | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | amendNewSteps | 2/2 | 3 | 4.2 | 0–6 |
| graphkit-plain | amendNewAttempts | 2/2 | 0 | 0 | 0–0 |
| graphkit-plain | amendRuns | 2/2 | 7 | 4.2 | 4–10 |
| graphkit-plain | amendSteered | 2/2 | 2 | 0 | 2–2 |
| graphkit-plain | amendRolesReached | 2/2 | 4 | 0 | 4–4 |
| graphkit-plain | amendHiddenPass | 2/2 | 7 | 0 | 7–7 |
| graphkit-plain | amendHiddenTotal | 2/2 | 7 | 0 | 7–7 |

## Failed checks, false claims and errors

None.

## Cleanup receipt

29 of 29 agent sessions deleted.

| agent | session | kind | task | deleted |
|---|---|---|---|---|
| copilot-cli | `e32d8f28-0b1c-4f23-8ce8-67968aafff52` | node-turn | graphkit-plain | yes |
| copilot-cli | `8403b5b1-a064-494c-a94c-2b0b6fb9712f` | coding | graphkit-plain | yes |
| copilot-cli | `908c2062-d88f-4043-90bb-22f3501f3f6d` | coding | graphkit-plain | yes |
| copilot-cli | `5c2cb44c-7b55-498d-b135-f61d2e304486` | node-turn | graphkit-plain | yes |
| copilot-cli | `3414fd90-49ae-448e-b443-bfe5c2c05524` | coding | graphkit-plain | yes |
| copilot-cli | `cff5e8fa-d46e-454b-92a2-e7c73e34223f` | coding | graphkit-plain | yes |
| copilot-cli | `e32d8f28-0b1c-4f23-8ce8-67968aafff52` | node-turn | graphkit-plain | yes |
| copilot-cli | `8403b5b1-a064-494c-a94c-2b0b6fb9712f` | coding | graphkit-plain | yes |
| copilot-cli | `908c2062-d88f-4043-90bb-22f3501f3f6d` | coding | graphkit-plain | yes |
| copilot-cli | `5c2cb44c-7b55-498d-b135-f61d2e304486` | node-turn | graphkit-plain | yes |
| copilot-cli | `3414fd90-49ae-448e-b443-bfe5c2c05524` | coding | graphkit-plain | yes |
| copilot-cli | `cff5e8fa-d46e-454b-92a2-e7c73e34223f` | coding | graphkit-plain | yes |
| copilot-cli | `2ff5ce05-eab3-4bb4-9826-91ec76300cdc` | node-turn | graphkit-plain | yes |
| copilot-cli | `21bc22f9-87ce-487e-9f41-2e1c83147535` | coding | graphkit-plain | yes |
| copilot-cli | `7c101e4a-492d-4c26-9f02-901e883e86fc` | coding | graphkit-plain | yes |
| copilot-cli | `56053a19-b045-456a-bbf6-f19266381efc` | node-turn | graphkit-plain | yes |
| copilot-cli | `27bc6d78-ad27-42ad-8640-8b54bcabadf8` | coding | graphkit-plain | yes |
| copilot-cli | `159bda0a-594f-43e5-8c88-0ba8d41a726f` | coding | graphkit-plain | yes |
| copilot-cli | `b306b402-e8fe-482b-a6d4-09da6126d1cd` | coding | graphkit-plain | yes |
| copilot-cli | `6889d3de-2e97-4d68-936f-969b415cbbed` | coding | graphkit-plain | yes |
| copilot-cli | `a29fa1af-082e-4b10-ba71-e90fd5a66977` | coding | graphkit-plain | yes |
| copilot-cli | `5db4978c-881d-48a9-893a-d5f2de50ec3b` | coding | graphkit-plain | yes |
| copilot-cli | `70e97075-a88c-4d93-aed6-4ed9146fa0f5` | node-turn | crew-day | yes |
| copilot-cli | `d1d89317-6914-46f4-8a45-2a8ee7ba3d97` | coding | crew-day | yes |
| copilot-cli | `e325a1c7-562a-4488-916d-731e8552d5c4` | coding | crew-day | yes |
| copilot-cli | `ca735d32-489d-46ef-a102-209db22da2fd` | node-turn | crew-day | yes |
| copilot-cli | `e14bae3e-5d6f-4b23-9141-3bf531a4e866` | coding | crew-day | yes |
| copilot-cli | `1156cc7c-7b5a-4198-bd7c-5bf097745971` | coding | crew-day | yes |
| copilot-cli | `73d12be3-cb0b-49ce-b76a-817243cbbd62` | coding | crew-day | yes |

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
- Combined from 2026-11-29T19-53-56-collab-r2-real-graphkit-plain-hands, 2026-11-29T19-53-58-collab-r2-real-crew-day-hands; a later run of a task replaces an earlier one.
