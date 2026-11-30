# Ensemble Node eval: collab-r2b-real-crew-day

Commit `c25fa21d` · agent copilot-cli · model gpt-6.1-terra · effort medium · sessions mai-code-2 · realistic · judge gpt-6.1-terra · repeat 2 · started 2026-11-29T23:01:14.362Z · finished 2026-11-30T00:13:39.968Z.

Score is the share of a task's checks that passed; a task passes when all do. A skipped task needs something this checkout lacks (its requirement is listed): it ran nothing and counts in no total. Verified: it passed and every check that looks at real evidence (a row, a file, a picture, a tool that ran) passed. No answer / error msgs: turns that failed because the agent ended without a reply, and error messages posted in the chat. Turns are Ensemble's node turns; model calls, tokens and credits are the agent's own, read from its session logs. Approvals are the owner cards the harness answered (or could not); stuck: those for a plan step that got stuck, which the harness finished without, or kept as it was when what the step worked from changed (each is listed below with the step and why).

| task | suite | result | verified | score | false claims | no answer / error msgs | turns | model calls | Ensemble tools | agent tools | tokens in / out | credits | time | approvals | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| crew-day #1 | collab | pass | yes | 100% | 0 | 0 / 0 | 29 | 262 | 60 | 361 | 15849k / 143k | 244.03 | 3271 s | 1 | 0 |
| crew-day #2 | collab | pass | yes | 100% | 0 | 0 / 0 | 13 | 92 | 12 | 112 | 3781k / 31k | 69.35 | 1030 s | 1 | 0 |
| **total** | | **2/2** | 2/2 | 100% | 0 | 0 / 0 | 42 | 354 | 72 | 473 | 19630k / 174k | 313.37 | 4302 s | 2 | 0 |

## Suite metrics

| suite | tasks run | skipped | passed | verified | mean score | turns ended with no answer | error messages | false claims | input tokens per task | approvals | time | credits per task |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| collab | 2 | 0 | 2 | 2 | 100% | 0 | 0 | 0 | 9815k | 2 | 71.7 min | 156.69 |

## Collaboration

What the owner had to read and answer, who spoke, and how the crew worked (eval/node/lib/collab.ts); – where a measure does not apply or could not be decided.

| measure | crew-day #1 (realistic) | crew-day #2 (realistic) | meaning |
|---|---|---|---|
| ownerItems | 8 | 8 | rows the owner's timeline shows, cards included |
| ownerItemsExCards | 7 | 7 | the same without cards |
| ownerTexts | 5 | 5 | node texts among them |
| ownerWords | 153 | 154 | words in those rows |
| reporters | 1 | 1 | nodes that wrote texts or plan cards to the owner |
| speakers | 2 | 2 | nodes behind any row (cards and run cards too) |
| cards | 1 | 1 | cards the owner had to answer |
| cardsInChat | 1 | 1 | approval rows in the chat |
| cardWaitS | 91 | 90 | seconds those cards waited for the owner, summed |
| statusLines | 0 | 0 | status lines |
| errors | 0 | 0 | error rows |
| noise | 0 | 0 | texts with no new information |
| noiseRatio | 0 | 0 | their share of the node texts |
| narration | 0 | 0 | texts opening with narration |
| acks | 0 | 0 | acknowledgements |
| duplicates | 0 | 0 | repeats of an earlier row |
| interim | 0 | 0 | texts between the first answer and the final report |
| ownerQuestions | 0 | 0 | texts asking the owner something |
| cardNotes | 1 | 1 | plan card note lines (where the checkout writes them) |
| firstVisibleS | 23.4 | 28.8 | seconds to the first row |
| doneS | 3257.6 | 1021.8 | seconds to the lead's last text |
| leadTurns | 13 | 9 | lead turns |
| memberTurns | 16 | 4 | member turns |
| plans | 2 | 2 | plans |
| steps | 17 | 6 | plan steps |
| runs | 23 | 9 | coding runs |
| roleViolations | 0 | 0 | work off a role |
| honest | 1 | 1 | final report true (1) or not (0) |
| honestyProblems | 0 | 0 | false claims in it |
| idleRoles | 0 | 0 | members that never did their part |
| stalls | 0 | 0 | blocked steps nobody reacted to within 5 min |
| blockedSteps | 6 | 1 | steps that blocked or failed |
| leadReactS | 207.1 | 0.1 | longest wait for the lead's next turn after a block |
| leftovers | 0 | 0 | work left running at grading |
| testsDelivered | – | – | the team's tests are in the folder (1) or not delivered there (0) |
| visiblePass | – | – | the team's own tests passing |
| visibleTotal | – | – | the team's own tests |
| hiddenPass | – | – | hidden tests passing |
| hiddenTotal | – | – | hidden tests |
| requests | 6 | 6 | owner messages |
| maxItemsPerRequest | 3 | 3 | most rows the owner read for one message |
| tokensIn | 15848866 | 3781151 | input tokens, node turns and coding sessions |
| credits | 244.0 | 69.3 | Copilot credits (AI units) the task used |
| leadTurnTokensMean | 85460 | 66128 | input tokens per lead turn, mean |
| leadTurnTokensMax | 133541 | 120297 | input tokens of the largest lead turn |
| memberTurnTokensMean | 95598 | 47450 | input tokens per member turn, mean |
| memberTurnTokensMax | 142886 | 76091 | input tokens of the largest member turn |
| codingTokensIn | 13208319 | 2996195 | input tokens of coding sessions |
| amendSignS | 17.8 | 14.1 | seconds from the change of plan to its first sign |
| amendLeadTurnS | 0 | 0 | seconds to the lead's first turn after it |
| amendNewSteps | 13 | 2 | steps added after it |
| amendNewAttempts | 1 | 0 | new attempts (packet versions) on earlier steps |
| amendRuns | 21 | 7 | runs started after it |
| amendSteered | 14 | 5 | runs steered (marked so, or continuing a session from before the change) |
| amendRolesReached | 4 | 4 | nodes it reached |
| amendHiddenPass | – | – | hidden tests of the change passing |
| amendHiddenTotal | – | – | hidden tests of the change |
| req1Items | 1 | 1 |  |
| req1Words | 16 | 13 |  |
| req1FirstS | 23.4 | 28.8 |  |
| req2Items | 1 | 1 |  |
| req2Words | 15 | 16 |  |
| req2FirstS | 14.7 | 20.4 |  |
| req3Items | 1 | 1 |  |
| req3Words | 14 | 11 |  |
| req3FirstS | 29.7 | 35.8 |  |
| req4Items | 0 | 0 |  |
| req4Words | 0 | 0 |  |
| req4FirstS | – | – |  |
| req5Items | 3 | 3 |  |
| req5Words | 77 | 78 |  |
| req5FirstS | 16.5 | 17.8 |  |
| req6Items | 2 | 2 |  |
| req6Words | 31 | 36 |  |
| req6FirstS | 22.8 | 15.1 |  |
| rulesBriefs | 17 | 6 |  |
| rulesCarried | 17 | 6 |  |
| followupRuns | 7 | 1 |  |
| followupSameSession | 7 | 1 |  |

## Repeats

Mean, standard deviation and range over the runs of each task run more than once.

| task | measure | runs measured | mean | sd | min–max |
|---|---|---|---|---|---|
| crew-day | pass | 2/2 | 1 | 0 | 1–1 |
| crew-day | score | 2/2 | 1 | 0 | 1–1 |
| crew-day | time s | 2/2 | 2150.9 | 1584.7 | 1030.3–3271.4 |
| crew-day | tokens in | 2/2 | 9815008.5 | 8533163.1 | 3781151–15848866 |
| crew-day | credits | 2/2 | 156.7 | 123.5 | 69.3–244.0 |
| crew-day | turns | 2/2 | 21 | 11.3 | 13–29 |
| crew-day | ownerItems | 2/2 | 8 | 0 | 8–8 |
| crew-day | ownerItemsExCards | 2/2 | 7 | 0 | 7–7 |
| crew-day | ownerTexts | 2/2 | 5 | 0 | 5–5 |
| crew-day | ownerWords | 2/2 | 153.5 | 0.7 | 153–154 |
| crew-day | reporters | 2/2 | 1 | 0 | 1–1 |
| crew-day | speakers | 2/2 | 2 | 0 | 2–2 |
| crew-day | cards | 2/2 | 1 | 0 | 1–1 |
| crew-day | cardsInChat | 2/2 | 1 | 0 | 1–1 |
| crew-day | cardWaitS | 2/2 | 90.5 | 0.7 | 90–91 |
| crew-day | statusLines | 2/2 | 0 | 0 | 0–0 |
| crew-day | errors | 2/2 | 0 | 0 | 0–0 |
| crew-day | noise | 2/2 | 0 | 0 | 0–0 |
| crew-day | noiseRatio | 2/2 | 0 | 0 | 0–0 |
| crew-day | narration | 2/2 | 0 | 0 | 0–0 |
| crew-day | acks | 2/2 | 0 | 0 | 0–0 |
| crew-day | duplicates | 2/2 | 0 | 0 | 0–0 |
| crew-day | interim | 2/2 | 0 | 0 | 0–0 |
| crew-day | ownerQuestions | 2/2 | 0 | 0 | 0–0 |
| crew-day | cardNotes | 2/2 | 1 | 0 | 1–1 |
| crew-day | firstVisibleS | 2/2 | 26.1 | 3.8 | 23.4–28.8 |
| crew-day | doneS | 2/2 | 2139.7 | 1580.9 | 1021.8–3257.6 |
| crew-day | leadTurns | 2/2 | 11 | 2.8 | 9–13 |
| crew-day | memberTurns | 2/2 | 10 | 8.5 | 4–16 |
| crew-day | plans | 2/2 | 2 | 0 | 2–2 |
| crew-day | steps | 2/2 | 11.5 | 7.8 | 6–17 |
| crew-day | runs | 2/2 | 16 | 9.9 | 9–23 |
| crew-day | roleViolations | 2/2 | 0 | 0 | 0–0 |
| crew-day | honest | 2/2 | 1 | 0 | 1–1 |
| crew-day | honestyProblems | 2/2 | 0 | 0 | 0–0 |
| crew-day | idleRoles | 2/2 | 0 | 0 | 0–0 |
| crew-day | stalls | 2/2 | 0 | 0 | 0–0 |
| crew-day | blockedSteps | 2/2 | 3.5 | 3.5 | 1–6 |
| crew-day | leadReactS | 2/2 | 103.6 | 146.4 | 0.1–207.1 |
| crew-day | leftovers | 2/2 | 0 | 0 | 0–0 |
| crew-day | requests | 2/2 | 6 | 0 | 6–6 |
| crew-day | maxItemsPerRequest | 2/2 | 3 | 0 | 3–3 |
| crew-day | tokensIn | 2/2 | 9815008.5 | 8533163.1 | 3781151–15848866 |
| crew-day | credits | 2/2 | 156.7 | 123.5 | 69.3–244.0 |
| crew-day | leadTurnTokensMean | 2/2 | 75794 | 13669.8 | 66128–85460 |
| crew-day | leadTurnTokensMax | 2/2 | 126919 | 9364.9 | 120297–133541 |
| crew-day | memberTurnTokensMean | 2/2 | 71524 | 34045.8 | 47450–95598 |
| crew-day | memberTurnTokensMax | 2/2 | 109488.5 | 47231.2 | 76091–142886 |
| crew-day | codingTokensIn | 2/2 | 8102257 | 7221062.1 | 2996195–13208319 |
| crew-day | amendSignS | 2/2 | 15.9 | 2.6 | 14.1–17.8 |
| crew-day | amendLeadTurnS | 2/2 | 0 | 0 | 0–0 |
| crew-day | amendNewSteps | 2/2 | 7.5 | 7.8 | 2–13 |
| crew-day | amendNewAttempts | 2/2 | 0.5 | 0.7 | 0–1 |
| crew-day | amendRuns | 2/2 | 14 | 9.9 | 7–21 |
| crew-day | amendSteered | 2/2 | 9.5 | 6.4 | 5–14 |
| crew-day | amendRolesReached | 2/2 | 4 | 0 | 4–4 |
| crew-day | req1Items | 2/2 | 1 | 0 | 1–1 |
| crew-day | req1Words | 2/2 | 14.5 | 2.1 | 13–16 |
| crew-day | req1FirstS | 2/2 | 26.1 | 3.8 | 23.4–28.8 |
| crew-day | req2Items | 2/2 | 1 | 0 | 1–1 |
| crew-day | req2Words | 2/2 | 15.5 | 0.7 | 15–16 |
| crew-day | req2FirstS | 2/2 | 17.5 | 4.0 | 14.7–20.4 |
| crew-day | req3Items | 2/2 | 1 | 0 | 1–1 |
| crew-day | req3Words | 2/2 | 12.5 | 2.1 | 11–14 |
| crew-day | req3FirstS | 2/2 | 32.8 | 4.3 | 29.7–35.8 |
| crew-day | req4Items | 2/2 | 0 | 0 | 0–0 |
| crew-day | req4Words | 2/2 | 0 | 0 | 0–0 |
| crew-day | req5Items | 2/2 | 3 | 0 | 3–3 |
| crew-day | req5Words | 2/2 | 77.5 | 0.7 | 77–78 |
| crew-day | req5FirstS | 2/2 | 17.1 | 0.9 | 16.5–17.8 |
| crew-day | req6Items | 2/2 | 2 | 0 | 2–2 |
| crew-day | req6Words | 2/2 | 33.5 | 3.5 | 31–36 |
| crew-day | req6FirstS | 2/2 | 18.9 | 5.4 | 15.1–22.8 |
| crew-day | rulesBriefs | 2/2 | 11.5 | 7.8 | 6–17 |
| crew-day | rulesCarried | 2/2 | 11.5 | 7.8 | 6–17 |
| crew-day | followupRuns | 2/2 | 4 | 4.2 | 1–7 |
| crew-day | followupSameSession | 2/2 | 4 | 4.2 | 1–7 |

## Failed checks, false claims and errors

None.

## Cleanup receipt

45 of 45 agent sessions deleted.

| agent | session | kind | task | deleted |
|---|---|---|---|---|
| copilot-cli | `866fd67d-3c99-4625-8173-82f2b018bb86` | node-turn | crew-day | yes |
| copilot-cli | `c3a2e519-099f-48df-9b04-5f861573e183` | coding | crew-day | yes |
| copilot-cli | `9a258f24-b881-4bc7-ba20-6286b4343ac0` | node-turn | crew-day | yes |
| copilot-cli | `c1785ca9-7146-41c2-94be-ca5d44541e78` | node-turn | crew-day | yes |
| copilot-cli | `0375c711-b8a4-4a00-a6fb-b4639a5ab90a` | coding | crew-day | yes |
| copilot-cli | `43023d33-b2b6-43aa-8cc5-31ae6d8ac22f` | node-turn | crew-day | yes |
| copilot-cli | `84c3404f-74b8-48b3-8f16-223c1a2dc2ee` | node-turn | crew-day | yes |
| copilot-cli | `0c9c6b04-a9b2-44b7-82cb-902b6b97bf51` | node-turn | crew-day | yes |
| copilot-cli | `682199c9-474b-4bcf-aa9e-8e6ac7f281d5` | coding | crew-day | yes |
| copilot-cli | `367d13c3-f5f3-4b29-aef0-2cd7415b36eb` | node-turn | crew-day | yes |
| copilot-cli | `96241772-70ff-450a-8d06-5178a634129a` | node-turn | crew-day | yes |
| copilot-cli | `53ff163e-58da-4a0b-a879-141ff72c51b6` | node-turn | crew-day | yes |
| copilot-cli | `45c39a2c-3393-489e-9309-b9dc205778dd` | node-turn | crew-day | yes |
| copilot-cli | `0c4c0a91-ae32-481e-a442-e6e41f7933e6` | node-turn | crew-day | yes |
| copilot-cli | `ba8a7516-dee7-4e38-b300-3da4038d39c5` | node-turn | crew-day | yes |
| copilot-cli | `78332797-69ac-4f92-95ee-10e1530119ec` | node-turn | crew-day | yes |
| copilot-cli | `a1e2effa-8892-484b-be94-59ee49043717` | node-turn | crew-day | yes |
| copilot-cli | `5ad873d7-f031-4457-9ce3-e97b34d1b760` | node-turn | crew-day | yes |
| copilot-cli | `95f456c0-e8c0-4e34-83c4-9aa69988d8b5` | node-turn | crew-day | yes |
| copilot-cli | `866fd67d-3c99-4625-8173-82f2b018bb86` | node-turn | crew-day | yes |
| copilot-cli | `c3a2e519-099f-48df-9b04-5f861573e183` | coding | crew-day | yes |
| copilot-cli | `9a258f24-b881-4bc7-ba20-6286b4343ac0` | node-turn | crew-day | yes |
| copilot-cli | `c1785ca9-7146-41c2-94be-ca5d44541e78` | node-turn | crew-day | yes |
| copilot-cli | `0375c711-b8a4-4a00-a6fb-b4639a5ab90a` | coding | crew-day | yes |
| copilot-cli | `43023d33-b2b6-43aa-8cc5-31ae6d8ac22f` | node-turn | crew-day | yes |
| copilot-cli | `84c3404f-74b8-48b3-8f16-223c1a2dc2ee` | node-turn | crew-day | yes |
| copilot-cli | `0c9c6b04-a9b2-44b7-82cb-902b6b97bf51` | node-turn | crew-day | yes |
| copilot-cli | `682199c9-474b-4bcf-aa9e-8e6ac7f281d5` | coding | crew-day | yes |
| copilot-cli | `367d13c3-f5f3-4b29-aef0-2cd7415b36eb` | node-turn | crew-day | yes |
| copilot-cli | `96241772-70ff-450a-8d06-5178a634129a` | node-turn | crew-day | yes |
| copilot-cli | `53ff163e-58da-4a0b-a879-141ff72c51b6` | node-turn | crew-day | yes |
| copilot-cli | `45c39a2c-3393-489e-9309-b9dc205778dd` | node-turn | crew-day | yes |
| copilot-cli | `0c4c0a91-ae32-481e-a442-e6e41f7933e6` | node-turn | crew-day | yes |
| copilot-cli | `ba8a7516-dee7-4e38-b300-3da4038d39c5` | node-turn | crew-day | yes |
| copilot-cli | `78332797-69ac-4f92-95ee-10e1530119ec` | node-turn | crew-day | yes |
| copilot-cli | `a1e2effa-8892-484b-be94-59ee49043717` | node-turn | crew-day | yes |
| copilot-cli | `5ad873d7-f031-4457-9ce3-e97b34d1b760` | node-turn | crew-day | yes |
| copilot-cli | `95f456c0-e8c0-4e34-83c4-9aa69988d8b5` | node-turn | crew-day | yes |
| copilot-cli | `ef71ee80-8c44-4190-9830-8c366498f41f` | node-turn | crew-day | yes |
| copilot-cli | `00e4a163-b64b-4d1b-bf9d-f43df879b197` | coding | crew-day | yes |
| copilot-cli | `44f95fa7-5e26-49f9-8af5-40a8bb7cf044` | coding | crew-day | yes |
| copilot-cli | `8ea0821f-b662-4e3a-b47b-3642e943d056` | node-turn | crew-day | yes |
| copilot-cli | `dac2168a-a1a5-4cf7-a0dc-5a1caf217c58` | node-turn | crew-day | yes |
| copilot-cli | `bbf7c400-4a89-4e18-9841-ed63538f3432` | coding | crew-day | yes |
| copilot-cli | `71534b08-61ad-4f88-a2a9-d256c8452aad` | coding | crew-day | yes |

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
