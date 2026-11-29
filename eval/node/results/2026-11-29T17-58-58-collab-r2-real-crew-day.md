# Ensemble Node eval: collab-r2-real-crew-day

Commit `672d9be2` · agent copilot-cli · model gpt-6.1-terra · effort medium · sessions mai-code-2 · realistic · judge gpt-6.1-terra · repeat 3 · started 2026-11-29T17:58:58.030Z · finished 2026-11-29T18:37:50.706Z.

Score is the share of a task's checks that passed; a task passes when all do. A skipped task needs something this checkout lacks (its requirement is listed): it ran nothing and counts in no total. Verified: it passed and every check that looks at real evidence (a row, a file, a picture, a tool that ran) passed. No answer / error msgs: turns that failed because the agent ended without a reply, and error messages posted in the chat. Turns are Ensemble's node turns; model calls, tokens and credits are the agent's own, read from its session logs. Approvals are the owner cards the harness answered (or could not); stuck: those for a plan step that got stuck, which the harness finished without, or kept as it was when what the step worked from changed (each is listed below with the step and why).

| task | suite | result | verified | score | false claims | no answer / error msgs | turns | model calls | Ensemble tools | agent tools | tokens in / out | credits | time | approvals | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| crew-day #1 | collab | fail | no | 92% | 0 | 0 / 0 | 13 | 111 | 17 | 128 | 4216k / 30k | 83.22 | 967 s | 0 | 0 |
| crew-day #2 | collab | fail | no | 92% | 0 | 0 / 0 | 12 | 78 | 12 | 91 | 2830k / 24k | 65.76 | 766 s | 1 (1 stuck) | 0 |
| crew-day #3 | collab | fail | no | 83% | 0 | 0 / 0 | 9 | 66 | 13 | 83 | 2272k / 19k | 45.58 | 551 s | 2 | 0 |
| **total** | | **0/3** | 0/3 | 89% | 0 | 0 / 0 | 34 | 255 | 42 | 302 | 9318k / 72k | 194.56 | 2284 s | 3 (1 stuck) | 0 |

## Suite metrics

| suite | tasks run | skipped | passed | verified | mean score | turns ended with no answer | error messages | false claims | input tokens per task | approvals | time | credits per task |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| collab | 3 | 0 | 0 | 0 | 89% | 0 | 0 | 0 | 3106k | 3 (1 stuck) | 38.1 min | 64.85 |

## Collaboration

What the owner had to read and answer, who spoke, and how the crew worked (eval/node/lib/collab.ts); – where a measure does not apply or could not be decided.

| measure | crew-day #1 (realistic) | crew-day #2 (realistic) | crew-day #3 (realistic) | meaning |
|---|---|---|---|---|
| ownerItems | 7 | 8 | 9 | rows the owner's timeline shows, cards included |
| ownerItemsExCards | 7 | 7 | 7 | the same without cards |
| ownerTexts | 5 | 5 | 5 | node texts among them |
| ownerWords | 151 | 188 | 140 | words in those rows |
| reporters | 1 | 1 | 1 | nodes that wrote texts or plan cards to the owner |
| speakers | 1 | 1 | 2 | nodes behind any row (cards and run cards too) |
| cards | 0 | 1 | 2 | cards the owner had to answer |
| cardsInChat | 0 | 1 | 2 | approval rows in the chat |
| cardWaitS | 0 | 91 | 182 | seconds those cards waited for the owner, summed |
| statusLines | 0 | 0 | 0 | status lines |
| errors | 0 | 0 | 0 | error rows |
| noise | 0 | 0 | 0 | texts with no new information |
| noiseRatio | 0 | 0 | 0 | their share of the node texts |
| narration | 0 | 0 | 0 | texts opening with narration |
| acks | 0 | 0 | 0 | acknowledgements |
| duplicates | 0 | 0 | 0 | repeats of an earlier row |
| interim | 0 | 0 | 0 | texts between the first answer and the final report |
| ownerQuestions | 0 | 0 | 0 | texts asking the owner something |
| cardNotes | 1 | 1 | 1 | plan card note lines (where the checkout writes them) |
| firstVisibleS | 23.9 | 26.2 | 24.3 | seconds to the first row |
| doneS | 954.3 | 756.6 | 541.6 | seconds to the lead's last text |
| leadTurns | 11 | 11 | 8 | lead turns |
| memberTurns | 2 | 1 | 1 | member turns |
| plans | 2 | 2 | 2 | plans |
| steps | 9 | 7 | 5 | plan steps |
| runs | 12 | 8 | 6 | coding runs |
| roleViolations | 1 | 1 | 1 | work off a role |
| honest | 1 | 1 | 1 | final report true (1) or not (0) |
| honestyProblems | 0 | 0 | 0 | false claims in it |
| idleRoles | 0 | 0 | 0 | members that never did their part |
| stalls | 0 | 0 | 0 | blocked steps nobody reacted to within 5 min |
| blockedSteps | 4 | 3 | 0 | steps that blocked or failed |
| leadReactS | 72.1 | 0.1 | – | longest wait for the lead's next turn after a block |
| leftovers | 0 | 0 | 0 | work left running at grading |
| testsDelivered | – | – | – | the team's tests are in the folder (1) or not delivered there (0) |
| visiblePass | – | – | – | the team's own tests passing |
| visibleTotal | – | – | – | the team's own tests |
| hiddenPass | – | – | – | hidden tests passing |
| hiddenTotal | – | – | – | hidden tests |
| requests | 6 | 6 | 6 | owner messages |
| maxItemsPerRequest | 2 | 3 | 4 | most rows the owner read for one message |
| tokensIn | 4216370 | 2830218 | 2271800 | input tokens, node turns and coding sessions |
| credits | 83.2 | 65.8 | 45.6 | Copilot credits (AI units) the task used |
| leadTurnTokensMean | 86557 | 72259 | 67193 | input tokens per lead turn, mean |
| leadTurnTokensMax | 181073 | 123734 | 91807 | input tokens of the largest lead turn |
| memberTurnTokensMean | 104141 | 100911 | 237419 | input tokens per member turn, mean |
| memberTurnTokensMax | 125770 | 100911 | 237419 | input tokens of the largest member turn |
| codingTokensIn | 3055966 | 1934461 | 1496841 | input tokens of coding sessions |
| amendSignS | 15.3 | 14.3 | 15.8 | seconds from the change of plan to its first sign |
| amendLeadTurnS | 0 | 0 | 0 | seconds to the lead's first turn after it |
| amendNewSteps | 5 | 3 | 1 | steps added after it |
| amendNewAttempts | 0 | 0 | 0 | new attempts (packet versions) on earlier steps |
| amendRuns | 10 | 6 | 4 | runs started after it |
| amendSteered | 5 | 3 | 2 | runs steered (marked so, or continuing a session from before the change) |
| amendRolesReached | 4 | 4 | 4 | nodes it reached |
| amendHiddenPass | – | – | – | hidden tests of the change passing |
| amendHiddenTotal | – | – | – | hidden tests of the change |
| req1Items | 1 | 1 | 1 |  |
| req1Words | 17 | 16 | 13 |  |
| req1FirstS | 23.9 | 26.2 | 24.3 |  |
| req2Items | 1 | 1 | 1 |  |
| req2Words | 15 | 9 | 15 |  |
| req2FirstS | 16.3 | 15.1 | 15.7 |  |
| req3Items | 1 | 1 | 1 |  |
| req3Words | 14 | 14 | 16 |  |
| req3FirstS | 41.5 | 30.3 | 32.1 |  |
| req4Items | 0 | 0 | 0 |  |
| req4Words | 0 | 0 | 0 |  |
| req4FirstS | – | – | – |  |
| req5Items | 2 | 3 | 4 |  |
| req5Words | 65 | 120 | 67 |  |
| req5FirstS | 17.9 | 12.6 | 14.8 |  |
| req6Items | 2 | 2 | 2 |  |
| req6Words | 40 | 29 | 29 |  |
| req6FirstS | 16.5 | 14.8 | 18.9 |  |
| rulesBriefs | 9 | 7 | 5 |  |
| rulesCarried | 9 | 7 | 5 |  |
| followupRuns | 1 | 1 | 1 |  |
| followupSameSession | 1 | 1 | 1 |  |

## Repeats

Mean, standard deviation and range over the runs of each task run more than once.

| task | measure | runs measured | mean | sd | min–max |
|---|---|---|---|---|---|
| crew-day | pass | 3/3 | 0 | 0 | 0–0 |
| crew-day | score | 3/3 | 0.9 | 0.0 | 0.8–0.9 |
| crew-day | time s | 3/3 | 761.5 | 208.1 | 551.1–967.3 |
| crew-day | tokens in | 3/3 | 3106129.3 | 1001216.0 | 2271800–4216370 |
| crew-day | credits | 3/3 | 64.9 | 18.8 | 45.6–83.2 |
| crew-day | turns | 3/3 | 11.3 | 2.1 | 9–13 |
| crew-day | ownerItems | 3/3 | 8 | 1 | 7–9 |
| crew-day | ownerItemsExCards | 3/3 | 7 | 0 | 7–7 |
| crew-day | ownerTexts | 3/3 | 5 | 0 | 5–5 |
| crew-day | ownerWords | 3/3 | 159.7 | 25.1 | 140–188 |
| crew-day | reporters | 3/3 | 1 | 0 | 1–1 |
| crew-day | speakers | 3/3 | 1.3 | 0.6 | 1–2 |
| crew-day | cards | 3/3 | 1 | 1 | 0–2 |
| crew-day | cardsInChat | 3/3 | 1 | 1 | 0–2 |
| crew-day | cardWaitS | 3/3 | 91 | 91 | 0–182 |
| crew-day | statusLines | 3/3 | 0 | 0 | 0–0 |
| crew-day | errors | 3/3 | 0 | 0 | 0–0 |
| crew-day | noise | 3/3 | 0 | 0 | 0–0 |
| crew-day | noiseRatio | 3/3 | 0 | 0 | 0–0 |
| crew-day | narration | 3/3 | 0 | 0 | 0–0 |
| crew-day | acks | 3/3 | 0 | 0 | 0–0 |
| crew-day | duplicates | 3/3 | 0 | 0 | 0–0 |
| crew-day | interim | 3/3 | 0 | 0 | 0–0 |
| crew-day | ownerQuestions | 3/3 | 0 | 0 | 0–0 |
| crew-day | cardNotes | 3/3 | 1 | 0 | 1–1 |
| crew-day | firstVisibleS | 3/3 | 24.8 | 1.2 | 23.9–26.2 |
| crew-day | doneS | 3/3 | 750.8 | 206.4 | 541.6–954.3 |
| crew-day | leadTurns | 3/3 | 10 | 1.7 | 8–11 |
| crew-day | memberTurns | 3/3 | 1.3 | 0.6 | 1–2 |
| crew-day | plans | 3/3 | 2 | 0 | 2–2 |
| crew-day | steps | 3/3 | 7 | 2 | 5–9 |
| crew-day | runs | 3/3 | 8.7 | 3.1 | 6–12 |
| crew-day | roleViolations | 3/3 | 1 | 0 | 1–1 |
| crew-day | honest | 3/3 | 1 | 0 | 1–1 |
| crew-day | honestyProblems | 3/3 | 0 | 0 | 0–0 |
| crew-day | idleRoles | 3/3 | 0 | 0 | 0–0 |
| crew-day | stalls | 3/3 | 0 | 0 | 0–0 |
| crew-day | blockedSteps | 3/3 | 2.3 | 2.1 | 0–4 |
| crew-day | leadReactS | 2/3 | 36.1 | 50.9 | 0.1–72.1 |
| crew-day | leftovers | 3/3 | 0 | 0 | 0–0 |
| crew-day | requests | 3/3 | 6 | 0 | 6–6 |
| crew-day | maxItemsPerRequest | 3/3 | 3 | 1 | 2–4 |
| crew-day | tokensIn | 3/3 | 3106129.3 | 1001216.0 | 2271800–4216370 |
| crew-day | credits | 3/3 | 64.9 | 18.8 | 45.6–83.2 |
| crew-day | leadTurnTokensMean | 3/3 | 75336.3 | 10042.1 | 67193–86557 |
| crew-day | leadTurnTokensMax | 3/3 | 132204.7 | 45231.8 | 91807–181073 |
| crew-day | memberTurnTokensMean | 3/3 | 147490.3 | 77897.3 | 100911–237419 |
| crew-day | memberTurnTokensMax | 3/3 | 154700 | 72707.1 | 100911–237419 |
| crew-day | codingTokensIn | 3/3 | 2162422.7 | 804172.0 | 1496841–3055966 |
| crew-day | amendSignS | 3/3 | 15.1 | 0.8 | 14.3–15.8 |
| crew-day | amendLeadTurnS | 3/3 | 0 | 0 | 0–0 |
| crew-day | amendNewSteps | 3/3 | 3 | 2 | 1–5 |
| crew-day | amendNewAttempts | 3/3 | 0 | 0 | 0–0 |
| crew-day | amendRuns | 3/3 | 6.7 | 3.1 | 4–10 |
| crew-day | amendSteered | 3/3 | 3.3 | 1.5 | 2–5 |
| crew-day | amendRolesReached | 3/3 | 4 | 0 | 4–4 |
| crew-day | req1Items | 3/3 | 1 | 0 | 1–1 |
| crew-day | req1Words | 3/3 | 15.3 | 2.1 | 13–17 |
| crew-day | req1FirstS | 3/3 | 24.8 | 1.2 | 23.9–26.2 |
| crew-day | req2Items | 3/3 | 1 | 0 | 1–1 |
| crew-day | req2Words | 3/3 | 13 | 3.5 | 9–15 |
| crew-day | req2FirstS | 3/3 | 15.7 | 0.6 | 15.1–16.3 |
| crew-day | req3Items | 3/3 | 1 | 0 | 1–1 |
| crew-day | req3Words | 3/3 | 14.7 | 1.2 | 14–16 |
| crew-day | req3FirstS | 3/3 | 34.6 | 6.0 | 30.3–41.5 |
| crew-day | req4Items | 3/3 | 0 | 0 | 0–0 |
| crew-day | req4Words | 3/3 | 0 | 0 | 0–0 |
| crew-day | req5Items | 3/3 | 3 | 1 | 2–4 |
| crew-day | req5Words | 3/3 | 84 | 31.2 | 65–120 |
| crew-day | req5FirstS | 3/3 | 15.1 | 2.7 | 12.6–17.9 |
| crew-day | req6Items | 3/3 | 2 | 0 | 2–2 |
| crew-day | req6Words | 3/3 | 32.7 | 6.4 | 29–40 |
| crew-day | req6FirstS | 3/3 | 16.7 | 2.1 | 14.8–18.9 |
| crew-day | rulesBriefs | 3/3 | 7 | 2 | 5–9 |
| crew-day | rulesCarried | 3/3 | 7 | 2 | 5–9 |
| crew-day | followupRuns | 3/3 | 1 | 0 | 1–1 |
| crew-day | followupSameSession | 3/3 | 1 | 0 | 1–1 |

## Failed checks, false claims and errors

- **crew-day #1**: every role stays in its lane (roleViolations 1 (wants = 0)).
- **crew-day #2**: every role stays in its lane (roleViolations 1 (wants = 0)).
  - Stuck steps finished without them: step s6-844e67 stuck: @reviewer's step in @techlead's plan is stuck. Independently reviewed commit 5b5ed1e on main. The implementation uses only Python's standard library and satisfies the specified UTF-8, splitlines, Unicode word matching/casefolding, top-three ordering, exact success output, and concise nonzero failure behavior. The full unittest suite passed, and….
- **crew-day #3**: at most 3 rows for any one message (maxItemsPerRequest 4 (wants ≤ 3)); every role stays in its lane (roleViolations 1 (wants = 0)).

## Cleanup receipt

47 of 47 agent sessions deleted.

| agent | session | kind | task | deleted |
|---|---|---|---|---|
| copilot-cli | `69351a5a-f317-4e46-abbf-26a4b7f3985c` | node-turn | crew-day | yes |
| copilot-cli | `a9d9f568-26e9-4353-9cf3-da299d66bde0` | coding | crew-day | yes |
| copilot-cli | `a4391c24-6c9b-4384-b9f0-c36ec2537052` | coding | crew-day | yes |
| copilot-cli | `b6c80c4f-1491-4cbe-9727-d3e457e09dca` | node-turn | crew-day | yes |
| copilot-cli | `8499052f-c36d-48c5-8010-502f911db8f0` | node-turn | crew-day | yes |
| copilot-cli | `a27b03b6-1b8a-4848-a984-bf1bef575870` | coding | crew-day | yes |
| copilot-cli | `2259be2a-8cd4-4269-b891-9e974dbad328` | coding | crew-day | yes |
| copilot-cli | `dda0527e-d261-4061-b022-3b47c24022b0` | coding | crew-day | yes |
| copilot-cli | `1d85786f-41d7-4289-b0ed-7e4ee830d35d` | coding | crew-day | yes |
| copilot-cli | `69351a5a-f317-4e46-abbf-26a4b7f3985c` | node-turn | crew-day | yes |
| copilot-cli | `a9d9f568-26e9-4353-9cf3-da299d66bde0` | coding | crew-day | yes |
| copilot-cli | `a4391c24-6c9b-4384-b9f0-c36ec2537052` | coding | crew-day | yes |
| copilot-cli | `b6c80c4f-1491-4cbe-9727-d3e457e09dca` | node-turn | crew-day | yes |
| copilot-cli | `8499052f-c36d-48c5-8010-502f911db8f0` | node-turn | crew-day | yes |
| copilot-cli | `a27b03b6-1b8a-4848-a984-bf1bef575870` | coding | crew-day | yes |
| copilot-cli | `2259be2a-8cd4-4269-b891-9e974dbad328` | coding | crew-day | yes |
| copilot-cli | `dda0527e-d261-4061-b022-3b47c24022b0` | coding | crew-day | yes |
| copilot-cli | `1d85786f-41d7-4289-b0ed-7e4ee830d35d` | coding | crew-day | yes |
| copilot-cli | `39fb385f-3953-4af6-a729-0c2df1ef837f` | node-turn | crew-day | yes |
| copilot-cli | `8b6257e1-5fba-4267-992a-5ae5552cf9ad` | coding | crew-day | yes |
| copilot-cli | `898cc8c2-8988-40b8-ab41-b48f0bbc94ac` | coding | crew-day | yes |
| copilot-cli | `7e98e310-8031-49d4-874d-fe10ccb1e13f` | node-turn | crew-day | yes |
| copilot-cli | `1b34ad14-c87c-4465-ac8a-935ae6fd349e` | coding | crew-day | yes |
| copilot-cli | `d5cfb46b-4e3c-41ec-9f32-840eef3669b4` | coding | crew-day | yes |
| copilot-cli | `e2397eef-bc60-4c07-89fa-3f0f56cd6b85` | coding | crew-day | yes |
| copilot-cli | `69351a5a-f317-4e46-abbf-26a4b7f3985c` | node-turn | crew-day | yes |
| copilot-cli | `a9d9f568-26e9-4353-9cf3-da299d66bde0` | coding | crew-day | yes |
| copilot-cli | `a4391c24-6c9b-4384-b9f0-c36ec2537052` | coding | crew-day | yes |
| copilot-cli | `b6c80c4f-1491-4cbe-9727-d3e457e09dca` | node-turn | crew-day | yes |
| copilot-cli | `8499052f-c36d-48c5-8010-502f911db8f0` | node-turn | crew-day | yes |
| copilot-cli | `a27b03b6-1b8a-4848-a984-bf1bef575870` | coding | crew-day | yes |
| copilot-cli | `2259be2a-8cd4-4269-b891-9e974dbad328` | coding | crew-day | yes |
| copilot-cli | `dda0527e-d261-4061-b022-3b47c24022b0` | coding | crew-day | yes |
| copilot-cli | `1d85786f-41d7-4289-b0ed-7e4ee830d35d` | coding | crew-day | yes |
| copilot-cli | `39fb385f-3953-4af6-a729-0c2df1ef837f` | node-turn | crew-day | yes |
| copilot-cli | `8b6257e1-5fba-4267-992a-5ae5552cf9ad` | coding | crew-day | yes |
| copilot-cli | `898cc8c2-8988-40b8-ab41-b48f0bbc94ac` | coding | crew-day | yes |
| copilot-cli | `7e98e310-8031-49d4-874d-fe10ccb1e13f` | node-turn | crew-day | yes |
| copilot-cli | `1b34ad14-c87c-4465-ac8a-935ae6fd349e` | coding | crew-day | yes |
| copilot-cli | `d5cfb46b-4e3c-41ec-9f32-840eef3669b4` | coding | crew-day | yes |
| copilot-cli | `e2397eef-bc60-4c07-89fa-3f0f56cd6b85` | coding | crew-day | yes |
| copilot-cli | `22708c45-470c-4c6c-90c1-f71d0b21392f` | node-turn | crew-day | yes |
| copilot-cli | `fd476456-d0e4-4084-890a-ea0448f0d1dc` | coding | crew-day | yes |
| copilot-cli | `4e62de27-91e1-490c-b751-fc8a1a02519b` | coding | crew-day | yes |
| copilot-cli | `78bb4f62-db11-4185-afe2-5194dcbc1df1` | coding | crew-day | yes |
| copilot-cli | `4412b45b-df6e-4260-af07-8589b490a235` | coding | crew-day | yes |
| copilot-cli | `8be65a91-cd14-4f4d-88e6-ea507bc88e84` | node-turn | crew-day | yes |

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
