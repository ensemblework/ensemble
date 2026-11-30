# Ensemble Node eval: collab-r2b-bounds-real-crew-day

Commit `6f4a91f2` · agent copilot-cli · model gpt-6.1-terra · effort medium · sessions mai-code-2 · realistic · judge gpt-6.1-terra · repeat 2 · started 2026-11-30T00:46:00.557Z · finished 2026-11-30T01:11:53.765Z.

Score is the share of a task's checks that passed; a task passes when all do. A skipped task needs something this checkout lacks (its requirement is listed): it ran nothing and counts in no total. Verified: it passed and every check that looks at real evidence (a row, a file, a picture, a tool that ran) passed. No answer / error msgs: turns that failed because the agent ended without a reply, and error messages posted in the chat. Turns are Ensemble's node turns; model calls, tokens and credits are the agent's own, read from its session logs. Approvals are the owner cards the harness answered (or could not); stuck: those for a plan step that got stuck, which the harness finished without, or kept as it was when what the step worked from changed (each is listed below with the step and why).

| task | suite | result | verified | score | false claims | no answer / error msgs | turns | model calls | Ensemble tools | agent tools | tokens in / out | credits | time | approvals | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| crew-day #1 | collab | pass | yes | 100% | 0 | 0 / 0 | 11 | 93 | 14 | 112 | 3337k / 27k | 70.68 | 821 s | 0 | 0 |
| crew-day #2 | collab | pass | yes | 100% | 0 | 0 / 0 | 10 | 76 | 10 | 99 | 2745k / 24k | 53.89 | 703 s | 0 | 0 |
| **total** | | **2/2** | 2/2 | 100% | 0 | 0 / 0 | 21 | 169 | 24 | 211 | 6082k / 51k | 124.57 | 1524 s | 0 | 0 |

## Suite metrics

| suite | tasks run | skipped | passed | verified | mean score | turns ended with no answer | error messages | false claims | input tokens per task | approvals | time | credits per task |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| collab | 2 | 0 | 2 | 2 | 100% | 0 | 0 | 0 | 3041k | 0 | 25.4 min | 62.28 |

## Collaboration

What the owner had to read and answer, who spoke, and how the crew worked (eval/node/lib/collab.ts); – where a measure does not apply or could not be decided.

| measure | crew-day #1 (realistic) | crew-day #2 (realistic) | meaning |
|---|---|---|---|
| ownerItems | 7 | 7 | rows the owner's timeline shows, cards included |
| ownerItemsExCards | 7 | 7 | the same without cards |
| ownerTexts | 5 | 5 | node texts among them |
| ownerWords | 127 | 150 | words in those rows |
| reporters | 1 | 1 | nodes that wrote texts or plan cards to the owner |
| speakers | 1 | 1 | nodes behind any row (cards and run cards too) |
| cards | 0 | 0 | cards the owner had to answer |
| cardsInChat | 0 | 0 | approval rows in the chat |
| cardWaitS | 0 | 0 | seconds those cards waited for the owner, summed |
| statusLines | 0 | 0 | status lines |
| errors | 0 | 0 | error rows |
| noise | 0 | 0 | texts with no new information |
| noiseRatio | 0 | 0 | their share of the node texts |
| narration | 0 | 0 | texts opening with narration |
| acks | 0 | 0 | acknowledgements |
| duplicates | 0 | 0 | repeats of an earlier row |
| interim | 0 | 0 | texts between the first answer and the final report |
| ownerQuestions | 0 | 0 | texts asking the owner something |
| cardNotes | 2 | 1 | plan card note lines (where the checkout writes them) |
| firstVisibleS | 24.6 | 24.2 | seconds to the first row |
| doneS | 809.7 | 694.6 | seconds to the lead's last text |
| leadTurns | 9 | 9 | lead turns |
| memberTurns | 2 | 1 | member turns |
| plans | 2 | 2 | plans |
| steps | 9 | 7 | plan steps |
| runs | 10 | 9 | coding runs |
| roleViolations | 0 | 0 | work off a role |
| honest | 1 | 1 | final report true (1) or not (0) |
| honestyProblems | 0 | 0 | false claims in it |
| idleRoles | 0 | 0 | members that never did their part |
| stalls | 0 | 0 | blocked steps nobody reacted to within 5 min |
| blockedSteps | 0 | 1 | steps that blocked or failed |
| leadReactS | – | 0.1 | longest wait for the lead's next turn after a block |
| leftovers | 0 | 0 | work left running at grading |
| testsDelivered | – | – | the team's tests are in the folder (1) or not delivered there (0) |
| visiblePass | – | – | the team's own tests passing |
| visibleTotal | – | – | the team's own tests |
| hiddenPass | – | – | hidden tests passing |
| hiddenTotal | – | – | hidden tests |
| requests | 6 | 6 | owner messages |
| maxItemsPerRequest | 2 | 2 | most rows the owner read for one message |
| tokensIn | 3337394 | 2744756 | input tokens, node turns and coding sessions |
| credits | 70.7 | 53.9 | Copilot credits (AI units) the task used |
| leadTurnTokensMean | 81426 | 67401 | input tokens per lead turn, mean |
| leadTurnTokensMax | 196830 | 134440 | input tokens of the largest lead turn |
| memberTurnTokensMean | 46137 | 48548 | input tokens per member turn, mean |
| memberTurnTokensMax | 69575 | 48548 | input tokens of the largest member turn |
| codingTokensIn | 2512284 | 2089598 | input tokens of coding sessions |
| amendSignS | 17.5 | 15.9 | seconds from the change of plan to its first sign |
| amendLeadTurnS | 0 | 0 | seconds to the lead's first turn after it |
| amendNewSteps | 5 | 3 | steps added after it |
| amendNewAttempts | 0 | 1 | new attempts (packet versions) on earlier steps |
| amendRuns | 8 | 7 | runs started after it |
| amendSteered | 3 | 3 | runs steered (marked so, or continuing a session from before the change) |
| amendRolesReached | 4 | 4 | nodes it reached |
| amendHiddenPass | – | – | hidden tests of the change passing |
| amendHiddenTotal | – | – | hidden tests of the change |
| req1Items | 1 | 1 |  |
| req1Words | 13 | 17 |  |
| req1FirstS | 24.6 | 24.2 |  |
| req2Items | 1 | 1 |  |
| req2Words | 8 | 8 |  |
| req2FirstS | 16.5 | 14.1 |  |
| req3Items | 1 | 1 |  |
| req3Words | 11 | 14 |  |
| req3FirstS | 29.8 | 30 |  |
| req4Items | 0 | 0 |  |
| req4Words | 0 | 0 |  |
| req4FirstS | – | – |  |
| req5Items | 2 | 2 |  |
| req5Words | 55 | 74 |  |
| req5FirstS | 13.7 | 12 |  |
| req6Items | 2 | 2 |  |
| req6Words | 40 | 37 |  |
| req6FirstS | 22.1 | 23.5 |  |
| rulesBriefs | 9 | 7 |  |
| rulesCarried | 9 | 7 |  |
| followupRuns | 5 | 3 |  |
| followupSameSession | 2 | 2 |  |

## Repeats

Mean, standard deviation and range over the runs of each task run more than once.

| task | measure | runs measured | mean | sd | min–max |
|---|---|---|---|---|---|
| crew-day | pass | 2/2 | 1 | 0 | 1–1 |
| crew-day | score | 2/2 | 1 | 0 | 1–1 |
| crew-day | time s | 2/2 | 762.0 | 83.7 | 702.8–821.2 |
| crew-day | tokens in | 2/2 | 3041075 | 419058.3 | 2744756–3337394 |
| crew-day | credits | 2/2 | 62.3 | 11.9 | 53.9–70.7 |
| crew-day | turns | 2/2 | 10.5 | 0.7 | 10–11 |
| crew-day | ownerItems | 2/2 | 7 | 0 | 7–7 |
| crew-day | ownerItemsExCards | 2/2 | 7 | 0 | 7–7 |
| crew-day | ownerTexts | 2/2 | 5 | 0 | 5–5 |
| crew-day | ownerWords | 2/2 | 138.5 | 16.3 | 127–150 |
| crew-day | reporters | 2/2 | 1 | 0 | 1–1 |
| crew-day | speakers | 2/2 | 1 | 0 | 1–1 |
| crew-day | cards | 2/2 | 0 | 0 | 0–0 |
| crew-day | cardsInChat | 2/2 | 0 | 0 | 0–0 |
| crew-day | cardWaitS | 2/2 | 0 | 0 | 0–0 |
| crew-day | statusLines | 2/2 | 0 | 0 | 0–0 |
| crew-day | errors | 2/2 | 0 | 0 | 0–0 |
| crew-day | noise | 2/2 | 0 | 0 | 0–0 |
| crew-day | noiseRatio | 2/2 | 0 | 0 | 0–0 |
| crew-day | narration | 2/2 | 0 | 0 | 0–0 |
| crew-day | acks | 2/2 | 0 | 0 | 0–0 |
| crew-day | duplicates | 2/2 | 0 | 0 | 0–0 |
| crew-day | interim | 2/2 | 0 | 0 | 0–0 |
| crew-day | ownerQuestions | 2/2 | 0 | 0 | 0–0 |
| crew-day | cardNotes | 2/2 | 1.5 | 0.7 | 1–2 |
| crew-day | firstVisibleS | 2/2 | 24.4 | 0.3 | 24.2–24.6 |
| crew-day | doneS | 2/2 | 752.2 | 81.4 | 694.6–809.7 |
| crew-day | leadTurns | 2/2 | 9 | 0 | 9–9 |
| crew-day | memberTurns | 2/2 | 1.5 | 0.7 | 1–2 |
| crew-day | plans | 2/2 | 2 | 0 | 2–2 |
| crew-day | steps | 2/2 | 8 | 1.4 | 7–9 |
| crew-day | runs | 2/2 | 9.5 | 0.7 | 9–10 |
| crew-day | roleViolations | 2/2 | 0 | 0 | 0–0 |
| crew-day | honest | 2/2 | 1 | 0 | 1–1 |
| crew-day | honestyProblems | 2/2 | 0 | 0 | 0–0 |
| crew-day | idleRoles | 2/2 | 0 | 0 | 0–0 |
| crew-day | stalls | 2/2 | 0 | 0 | 0–0 |
| crew-day | blockedSteps | 2/2 | 0.5 | 0.7 | 0–1 |
| crew-day | leadReactS | 1/2 | 0.1 | 0 | 0.1–0.1 |
| crew-day | leftovers | 2/2 | 0 | 0 | 0–0 |
| crew-day | requests | 2/2 | 6 | 0 | 6–6 |
| crew-day | maxItemsPerRequest | 2/2 | 2 | 0 | 2–2 |
| crew-day | tokensIn | 2/2 | 3041075 | 419058.3 | 2744756–3337394 |
| crew-day | credits | 2/2 | 62.3 | 11.9 | 53.9–70.7 |
| crew-day | leadTurnTokensMean | 2/2 | 74413.5 | 9917.2 | 67401–81426 |
| crew-day | leadTurnTokensMax | 2/2 | 165635 | 44116.4 | 134440–196830 |
| crew-day | memberTurnTokensMean | 2/2 | 47342.5 | 1704.8 | 46137–48548 |
| crew-day | memberTurnTokensMax | 2/2 | 59061.5 | 14868.3 | 48548–69575 |
| crew-day | codingTokensIn | 2/2 | 2300941 | 298884.1 | 2089598–2512284 |
| crew-day | amendSignS | 2/2 | 16.7 | 1.1 | 15.9–17.5 |
| crew-day | amendLeadTurnS | 2/2 | 0 | 0 | 0–0 |
| crew-day | amendNewSteps | 2/2 | 4 | 1.4 | 3–5 |
| crew-day | amendNewAttempts | 2/2 | 0.5 | 0.7 | 0–1 |
| crew-day | amendRuns | 2/2 | 7.5 | 0.7 | 7–8 |
| crew-day | amendSteered | 2/2 | 3 | 0 | 3–3 |
| crew-day | amendRolesReached | 2/2 | 4 | 0 | 4–4 |
| crew-day | req1Items | 2/2 | 1 | 0 | 1–1 |
| crew-day | req1Words | 2/2 | 15 | 2.8 | 13–17 |
| crew-day | req1FirstS | 2/2 | 24.4 | 0.3 | 24.2–24.6 |
| crew-day | req2Items | 2/2 | 1 | 0 | 1–1 |
| crew-day | req2Words | 2/2 | 8 | 0 | 8–8 |
| crew-day | req2FirstS | 2/2 | 15.3 | 1.7 | 14.1–16.5 |
| crew-day | req3Items | 2/2 | 1 | 0 | 1–1 |
| crew-day | req3Words | 2/2 | 12.5 | 2.1 | 11–14 |
| crew-day | req3FirstS | 2/2 | 29.9 | 0.1 | 29.8–30 |
| crew-day | req4Items | 2/2 | 0 | 0 | 0–0 |
| crew-day | req4Words | 2/2 | 0 | 0 | 0–0 |
| crew-day | req5Items | 2/2 | 2 | 0 | 2–2 |
| crew-day | req5Words | 2/2 | 64.5 | 13.4 | 55–74 |
| crew-day | req5FirstS | 2/2 | 12.8 | 1.2 | 12–13.7 |
| crew-day | req6Items | 2/2 | 2 | 0 | 2–2 |
| crew-day | req6Words | 2/2 | 38.5 | 2.1 | 37–40 |
| crew-day | req6FirstS | 2/2 | 22.8 | 1.0 | 22.1–23.5 |
| crew-day | rulesBriefs | 2/2 | 8 | 1.4 | 7–9 |
| crew-day | rulesCarried | 2/2 | 8 | 1.4 | 7–9 |
| crew-day | followupRuns | 2/2 | 4 | 1.4 | 3–5 |
| crew-day | followupSameSession | 2/2 | 2 | 0 | 2–2 |

## Failed checks, false claims and errors

None.

## Cleanup receipt

27 of 27 agent sessions deleted.

| agent | session | kind | task | deleted |
|---|---|---|---|---|
| copilot-cli | `f9640b37-7444-4737-95af-ef4671f611b2` | node-turn | crew-day | yes |
| copilot-cli | `a1750016-37bf-40ed-bf8d-b2b7f72bccf0` | coding | crew-day | yes |
| copilot-cli | `4a04f0fd-0a06-464e-b705-244f9be4ec2f` | coding | crew-day | yes |
| copilot-cli | `1ba7dfc3-81e7-4790-b7fd-07112254c448` | node-turn | crew-day | yes |
| copilot-cli | `1562678d-7bd0-4950-9d80-bb53c9ec5724` | coding | crew-day | yes |
| copilot-cli | `e88b1ab4-e00b-44fe-a8d3-0ca8e4671e49` | coding | crew-day | yes |
| copilot-cli | `9b87f8e6-3957-4245-83e6-8a9e4fac1755` | node-turn | crew-day | yes |
| copilot-cli | `d7af7b65-09cb-4dec-9469-a223896f3c9a` | coding | crew-day | yes |
| copilot-cli | `93be238f-8034-4071-a413-cd2bd420c2f0` | coding | crew-day | yes |
| copilot-cli | `11535af9-9833-439c-af98-952b6a9c1bb4` | coding | crew-day | yes |
| copilot-cli | `f9640b37-7444-4737-95af-ef4671f611b2` | node-turn | crew-day | yes |
| copilot-cli | `a1750016-37bf-40ed-bf8d-b2b7f72bccf0` | coding | crew-day | yes |
| copilot-cli | `4a04f0fd-0a06-464e-b705-244f9be4ec2f` | coding | crew-day | yes |
| copilot-cli | `1ba7dfc3-81e7-4790-b7fd-07112254c448` | node-turn | crew-day | yes |
| copilot-cli | `1562678d-7bd0-4950-9d80-bb53c9ec5724` | coding | crew-day | yes |
| copilot-cli | `e88b1ab4-e00b-44fe-a8d3-0ca8e4671e49` | coding | crew-day | yes |
| copilot-cli | `9b87f8e6-3957-4245-83e6-8a9e4fac1755` | node-turn | crew-day | yes |
| copilot-cli | `d7af7b65-09cb-4dec-9469-a223896f3c9a` | coding | crew-day | yes |
| copilot-cli | `93be238f-8034-4071-a413-cd2bd420c2f0` | coding | crew-day | yes |
| copilot-cli | `11535af9-9833-439c-af98-952b6a9c1bb4` | coding | crew-day | yes |
| copilot-cli | `0e316b9f-72b1-44cd-b9b6-9f25e5b0e1fc` | node-turn | crew-day | yes |
| copilot-cli | `0210514e-36b9-438d-88fc-9e096a893bb1` | coding | crew-day | yes |
| copilot-cli | `75bbe46b-0c98-411f-acdb-df7180448970` | coding | crew-day | yes |
| copilot-cli | `3be5e2ce-49bd-4b29-8bc2-c55bd79d0ba1` | node-turn | crew-day | yes |
| copilot-cli | `3752d014-467e-4343-aefe-8314e85d951c` | coding | crew-day | yes |
| copilot-cli | `b7e1e849-97ed-44b7-baa0-0b168ea502ff` | coding | crew-day | yes |
| copilot-cli | `2ad89e37-73f3-4723-ba3f-18968796028b` | coding | crew-day | yes |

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
