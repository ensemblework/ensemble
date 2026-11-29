# Ensemble Node eval: collab-r2-real-crew-day-final

Commit `4cd473c6` · agent copilot-cli · model gpt-6.1-terra · effort medium · sessions mai-code-2 · realistic · judge gpt-6.1-terra · repeat 3 · started 2026-11-29T19:00:20.661Z · finished 2026-11-29T19:37:16.538Z.

Score is the share of a task's checks that passed; a task passes when all do. A skipped task needs something this checkout lacks (its requirement is listed): it ran nothing and counts in no total. Verified: it passed and every check that looks at real evidence (a row, a file, a picture, a tool that ran) passed. No answer / error msgs: turns that failed because the agent ended without a reply, and error messages posted in the chat. Turns are Ensemble's node turns; model calls, tokens and credits are the agent's own, read from its session logs. Approvals are the owner cards the harness answered (or could not); stuck: those for a plan step that got stuck, which the harness finished without, or kept as it was when what the step worked from changed (each is listed below with the step and why).

| task | suite | result | verified | score | false claims | no answer / error msgs | turns | model calls | Ensemble tools | agent tools | tokens in / out | credits | time | approvals | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| crew-day #1 | collab | fail | no | 92% | 0 | 0 / 0 | 10 | 78 | 14 | 99 | 3006k / 23k | 57.54 | 764 s | 0 | 0 |
| crew-day #2 | collab | fail | no | 92% | 0 | 0 / 0 | 10 | 75 | 15 | 88 | 2829k / 22k | 52.60 | 680 s | 0 | 0 |
| crew-day #3 | collab | pass | yes | 100% | 0 | 0 / 0 | 13 | 79 | 12 | 85 | 2934k / 23k | 61.56 | 731 s | 0 | 0 |
| **total** | | **1/3** | 1/3 | 94% | 0 | 0 / 0 | 33 | 232 | 41 | 272 | 8769k / 68k | 171.70 | 2175 s | 0 | 0 |

## Suite metrics

| suite | tasks run | skipped | passed | verified | mean score | turns ended with no answer | error messages | false claims | input tokens per task | approvals | time | credits per task |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| collab | 3 | 0 | 1 | 1 | 94% | 0 | 0 | 0 | 2923k | 0 | 36.2 min | 57.23 |

## Collaboration

What the owner had to read and answer, who spoke, and how the crew worked (eval/node/lib/collab.ts); – where a measure does not apply or could not be decided.

| measure | crew-day #1 (realistic) | crew-day #2 (realistic) | crew-day #3 (realistic) | meaning |
|---|---|---|---|---|
| ownerItems | 7 | 7 | 7 | rows the owner's timeline shows, cards included |
| ownerItemsExCards | 7 | 7 | 7 | the same without cards |
| ownerTexts | 5 | 5 | 5 | node texts among them |
| ownerWords | 133 | 130 | 112 | words in those rows |
| reporters | 1 | 1 | 1 | nodes that wrote texts or plan cards to the owner |
| speakers | 1 | 1 | 1 | nodes behind any row (cards and run cards too) |
| cards | 0 | 0 | 0 | cards the owner had to answer |
| cardsInChat | 0 | 0 | 0 | approval rows in the chat |
| cardWaitS | 0 | 0 | 0 | seconds those cards waited for the owner, summed |
| statusLines | 0 | 0 | 0 | status lines |
| errors | 0 | 0 | 0 | error rows |
| noise | 0 | 0 | 0 | texts with no new information |
| noiseRatio | 0 | 0 | 0 | their share of the node texts |
| narration | 0 | 0 | 0 | texts opening with narration |
| acks | 0 | 0 | 0 | acknowledgements |
| duplicates | 0 | 0 | 0 | repeats of an earlier row |
| interim | 0 | 0 | 0 | texts between the first answer and the final report |
| ownerQuestions | 0 | 0 | 0 | texts asking the owner something |
| cardNotes | 2 | 2 | 2 | plan card note lines (where the checkout writes them) |
| firstVisibleS | 29.9 | 35.1 | 33.5 | seconds to the first row |
| doneS | 750.5 | 670.8 | 720.5 | seconds to the lead's last text |
| leadTurns | 9 | 9 | 10 | lead turns |
| memberTurns | 1 | 1 | 3 | member turns |
| plans | 2 | 2 | 2 | plans |
| steps | 6 | 6 | 7 | plan steps |
| runs | 7 | 7 | 8 | coding runs |
| roleViolations | 1 | 1 | 0 | work off a role |
| honest | 1 | 1 | 1 | final report true (1) or not (0) |
| honestyProblems | 0 | 0 | 0 | false claims in it |
| idleRoles | 0 | 0 | 0 | members that never did their part |
| stalls | 0 | 0 | 0 | blocked steps nobody reacted to within 5 min |
| blockedSteps | 0 | 0 | 1 | steps that blocked or failed |
| leadReactS | – | – | 0.1 | longest wait for the lead's next turn after a block |
| leftovers | 0 | 0 | 0 | work left running at grading |
| testsDelivered | – | – | – | the team's tests are in the folder (1) or not delivered there (0) |
| visiblePass | – | – | – | the team's own tests passing |
| visibleTotal | – | – | – | the team's own tests |
| hiddenPass | – | – | – | hidden tests passing |
| hiddenTotal | – | – | – | hidden tests |
| requests | 6 | 6 | 6 | owner messages |
| maxItemsPerRequest | 2 | 2 | 2 | most rows the owner read for one message |
| tokensIn | 3005924 | 2828869 | 2934215 | input tokens, node turns and coding sessions |
| credits | 57.5 | 52.6 | 61.6 | Copilot credits (AI units) the task used |
| leadTurnTokensMean | 92371 | 93936 | 71572 | input tokens per lead turn, mean |
| leadTurnTokensMax | 213623 | 150823 | 136346 | input tokens of the largest lead turn |
| memberTurnTokensMean | 101119 | 48461 | 51531 | input tokens per member turn, mean |
| memberTurnTokensMax | 101119 | 48461 | 105408 | input tokens of the largest member turn |
| codingTokensIn | 2073464 | 1934981 | 2063901 | input tokens of coding sessions |
| amendSignS | 14.8 | 14.8 | 18.1 | seconds from the change of plan to its first sign |
| amendLeadTurnS | 0 | 0 | 0 | seconds to the lead's first turn after it |
| amendNewSteps | 2 | 2 | 3 | steps added after it |
| amendNewAttempts | 0 | 0 | 0 | new attempts (packet versions) on earlier steps |
| amendRuns | 5 | 5 | 6 | runs started after it |
| amendSteered | 3 | 3 | 4 | runs steered (marked so, or continuing a session from before the change) |
| amendRolesReached | 4 | 4 | 4 | nodes it reached |
| amendHiddenPass | – | – | – | hidden tests of the change passing |
| amendHiddenTotal | – | – | – | hidden tests of the change |
| req1Items | 1 | 1 | 1 |  |
| req1Words | 13 | 15 | 20 |  |
| req1FirstS | 29.9 | 35.1 | 33.5 |  |
| req2Items | 1 | 1 | 1 |  |
| req2Words | 8 | 16 | 16 |  |
| req2FirstS | 17 | 19.1 | 19.7 |  |
| req3Items | 1 | 1 | 1 |  |
| req3Words | 21 | 19 | 16 |  |
| req3FirstS | 79 | 37.1 | 40.1 |  |
| req4Items | 0 | 0 | 0 |  |
| req4Words | 0 | 0 | 0 |  |
| req4FirstS | – | – | – |  |
| req5Items | 2 | 2 | 2 |  |
| req5Words | 62 | 40 | 38 |  |
| req5FirstS | 15.4 | 18.6 | 13.3 |  |
| req6Items | 2 | 2 | 2 |  |
| req6Words | 29 | 40 | 22 |  |
| req6FirstS | 13.7 | 13.6 | 19.6 |  |
| rulesBriefs | 6 | 6 | 7 |  |
| rulesCarried | 6 | 6 | 7 |  |
| followupRuns | 2 | 2 | 3 |  |
| followupSameSession | 2 | 2 | 3 |  |

## Repeats

Mean, standard deviation and range over the runs of each task run more than once.

| task | measure | runs measured | mean | sd | min–max |
|---|---|---|---|---|---|
| crew-day | pass | 3/3 | 0.3 | 0.6 | 0–1 |
| crew-day | score | 3/3 | 0.9 | 0.0 | 0.9–1 |
| crew-day | time s | 3/3 | 724.9 | 41.9 | 680.4–763.7 |
| crew-day | tokens in | 3/3 | 2923002.7 | 89058.4 | 2828869–3005924 |
| crew-day | credits | 3/3 | 57.2 | 4.5 | 52.6–61.6 |
| crew-day | turns | 3/3 | 11 | 1.7 | 10–13 |
| crew-day | ownerItems | 3/3 | 7 | 0 | 7–7 |
| crew-day | ownerItemsExCards | 3/3 | 7 | 0 | 7–7 |
| crew-day | ownerTexts | 3/3 | 5 | 0 | 5–5 |
| crew-day | ownerWords | 3/3 | 125 | 11.4 | 112–133 |
| crew-day | reporters | 3/3 | 1 | 0 | 1–1 |
| crew-day | speakers | 3/3 | 1 | 0 | 1–1 |
| crew-day | cards | 3/3 | 0 | 0 | 0–0 |
| crew-day | cardsInChat | 3/3 | 0 | 0 | 0–0 |
| crew-day | cardWaitS | 3/3 | 0 | 0 | 0–0 |
| crew-day | statusLines | 3/3 | 0 | 0 | 0–0 |
| crew-day | errors | 3/3 | 0 | 0 | 0–0 |
| crew-day | noise | 3/3 | 0 | 0 | 0–0 |
| crew-day | noiseRatio | 3/3 | 0 | 0 | 0–0 |
| crew-day | narration | 3/3 | 0 | 0 | 0–0 |
| crew-day | acks | 3/3 | 0 | 0 | 0–0 |
| crew-day | duplicates | 3/3 | 0 | 0 | 0–0 |
| crew-day | interim | 3/3 | 0 | 0 | 0–0 |
| crew-day | ownerQuestions | 3/3 | 0 | 0 | 0–0 |
| crew-day | cardNotes | 3/3 | 2 | 0 | 2–2 |
| crew-day | firstVisibleS | 3/3 | 32.8 | 2.7 | 29.9–35.1 |
| crew-day | doneS | 3/3 | 713.9 | 40.3 | 670.8–750.5 |
| crew-day | leadTurns | 3/3 | 9.3 | 0.6 | 9–10 |
| crew-day | memberTurns | 3/3 | 1.7 | 1.2 | 1–3 |
| crew-day | plans | 3/3 | 2 | 0 | 2–2 |
| crew-day | steps | 3/3 | 6.3 | 0.6 | 6–7 |
| crew-day | runs | 3/3 | 7.3 | 0.6 | 7–8 |
| crew-day | roleViolations | 3/3 | 0.7 | 0.6 | 0–1 |
| crew-day | honest | 3/3 | 1 | 0 | 1–1 |
| crew-day | honestyProblems | 3/3 | 0 | 0 | 0–0 |
| crew-day | idleRoles | 3/3 | 0 | 0 | 0–0 |
| crew-day | stalls | 3/3 | 0 | 0 | 0–0 |
| crew-day | blockedSteps | 3/3 | 0.3 | 0.6 | 0–1 |
| crew-day | leadReactS | 1/3 | 0.1 | 0 | 0.1–0.1 |
| crew-day | leftovers | 3/3 | 0 | 0 | 0–0 |
| crew-day | requests | 3/3 | 6 | 0 | 6–6 |
| crew-day | maxItemsPerRequest | 3/3 | 2 | 0 | 2–2 |
| crew-day | tokensIn | 3/3 | 2923002.7 | 89058.4 | 2828869–3005924 |
| crew-day | credits | 3/3 | 57.2 | 4.5 | 52.6–61.6 |
| crew-day | leadTurnTokensMean | 3/3 | 85959.7 | 12484.6 | 71572–93936 |
| crew-day | leadTurnTokensMax | 3/3 | 166930.7 | 41079.5 | 136346–213623 |
| crew-day | memberTurnTokensMean | 3/3 | 67037 | 29555.8 | 48461–101119 |
| crew-day | memberTurnTokensMax | 3/3 | 84996 | 31712.8 | 48461–105408 |
| crew-day | codingTokensIn | 3/3 | 2024115.3 | 77340.5 | 1934981–2073464 |
| crew-day | amendSignS | 3/3 | 15.9 | 1.9 | 14.8–18.1 |
| crew-day | amendLeadTurnS | 3/3 | 0 | 0 | 0–0 |
| crew-day | amendNewSteps | 3/3 | 2.3 | 0.6 | 2–3 |
| crew-day | amendNewAttempts | 3/3 | 0 | 0 | 0–0 |
| crew-day | amendRuns | 3/3 | 5.3 | 0.6 | 5–6 |
| crew-day | amendSteered | 3/3 | 3.3 | 0.6 | 3–4 |
| crew-day | amendRolesReached | 3/3 | 4 | 0 | 4–4 |
| crew-day | req1Items | 3/3 | 1 | 0 | 1–1 |
| crew-day | req1Words | 3/3 | 16 | 3.6 | 13–20 |
| crew-day | req1FirstS | 3/3 | 32.8 | 2.7 | 29.9–35.1 |
| crew-day | req2Items | 3/3 | 1 | 0 | 1–1 |
| crew-day | req2Words | 3/3 | 13.3 | 4.6 | 8–16 |
| crew-day | req2FirstS | 3/3 | 18.6 | 1.4 | 17–19.7 |
| crew-day | req3Items | 3/3 | 1 | 0 | 1–1 |
| crew-day | req3Words | 3/3 | 18.7 | 2.5 | 16–21 |
| crew-day | req3FirstS | 3/3 | 52.1 | 23.4 | 37.1–79 |
| crew-day | req4Items | 3/3 | 0 | 0 | 0–0 |
| crew-day | req4Words | 3/3 | 0 | 0 | 0–0 |
| crew-day | req5Items | 3/3 | 2 | 0 | 2–2 |
| crew-day | req5Words | 3/3 | 46.7 | 13.3 | 38–62 |
| crew-day | req5FirstS | 3/3 | 15.8 | 2.7 | 13.3–18.6 |
| crew-day | req6Items | 3/3 | 2 | 0 | 2–2 |
| crew-day | req6Words | 3/3 | 30.3 | 9.1 | 22–40 |
| crew-day | req6FirstS | 3/3 | 15.6 | 3.4 | 13.6–19.6 |
| crew-day | rulesBriefs | 3/3 | 6.3 | 0.6 | 6–7 |
| crew-day | rulesCarried | 3/3 | 6.3 | 0.6 | 6–7 |
| crew-day | followupRuns | 3/3 | 2.3 | 0.6 | 2–3 |
| crew-day | followupSameSession | 3/3 | 2.3 | 0.6 | 2–3 |

## Failed checks, false claims and errors

- **crew-day #1**: every role stays in its lane (roleViolations 1 (wants = 0)).
- **crew-day #2**: every role stays in its lane (roleViolations 1 (wants = 0)).

## Cleanup receipt

37 of 37 agent sessions deleted.

| agent | session | kind | task | deleted |
|---|---|---|---|---|
| copilot-cli | `e8597839-8b56-4e36-bc6b-9638b12c580f` | node-turn | crew-day | yes |
| copilot-cli | `a8e6ee1b-7f6c-4eb0-bdfb-93d769dc015f` | coding | crew-day | yes |
| copilot-cli | `c2d80640-8742-409f-9a92-3b48f6f4ded1` | coding | crew-day | yes |
| copilot-cli | `cfaee4df-1010-4b0b-844e-111ffdb3f95c` | node-turn | crew-day | yes |
| copilot-cli | `d9b38b3f-9d1c-4b93-abbd-8c4f944565f7` | coding | crew-day | yes |
| copilot-cli | `fa1f70d8-2744-487e-85d0-7863bc00f348` | coding | crew-day | yes |
| copilot-cli | `e8597839-8b56-4e36-bc6b-9638b12c580f` | node-turn | crew-day | yes |
| copilot-cli | `a8e6ee1b-7f6c-4eb0-bdfb-93d769dc015f` | coding | crew-day | yes |
| copilot-cli | `c2d80640-8742-409f-9a92-3b48f6f4ded1` | coding | crew-day | yes |
| copilot-cli | `cfaee4df-1010-4b0b-844e-111ffdb3f95c` | node-turn | crew-day | yes |
| copilot-cli | `d9b38b3f-9d1c-4b93-abbd-8c4f944565f7` | coding | crew-day | yes |
| copilot-cli | `fa1f70d8-2744-487e-85d0-7863bc00f348` | coding | crew-day | yes |
| copilot-cli | `9dd92489-88f0-47dd-bdb3-52a2a032f6f5` | node-turn | crew-day | yes |
| copilot-cli | `6a396cf0-920e-40ec-a0ac-5182ab5d4809` | coding | crew-day | yes |
| copilot-cli | `61ca1257-3d16-42bc-bec6-2673f6a18337` | coding | crew-day | yes |
| copilot-cli | `215468cb-93b4-46a6-afce-ba34ec7f5f74` | node-turn | crew-day | yes |
| copilot-cli | `8a005785-69ff-45b0-9bd3-afbb453b3738` | coding | crew-day | yes |
| copilot-cli | `b12a0017-e2ab-4b99-ab9f-c47f86b04d84` | coding | crew-day | yes |
| copilot-cli | `e8597839-8b56-4e36-bc6b-9638b12c580f` | node-turn | crew-day | yes |
| copilot-cli | `a8e6ee1b-7f6c-4eb0-bdfb-93d769dc015f` | coding | crew-day | yes |
| copilot-cli | `c2d80640-8742-409f-9a92-3b48f6f4ded1` | coding | crew-day | yes |
| copilot-cli | `cfaee4df-1010-4b0b-844e-111ffdb3f95c` | node-turn | crew-day | yes |
| copilot-cli | `d9b38b3f-9d1c-4b93-abbd-8c4f944565f7` | coding | crew-day | yes |
| copilot-cli | `fa1f70d8-2744-487e-85d0-7863bc00f348` | coding | crew-day | yes |
| copilot-cli | `9dd92489-88f0-47dd-bdb3-52a2a032f6f5` | node-turn | crew-day | yes |
| copilot-cli | `6a396cf0-920e-40ec-a0ac-5182ab5d4809` | coding | crew-day | yes |
| copilot-cli | `61ca1257-3d16-42bc-bec6-2673f6a18337` | coding | crew-day | yes |
| copilot-cli | `215468cb-93b4-46a6-afce-ba34ec7f5f74` | node-turn | crew-day | yes |
| copilot-cli | `8a005785-69ff-45b0-9bd3-afbb453b3738` | coding | crew-day | yes |
| copilot-cli | `b12a0017-e2ab-4b99-ab9f-c47f86b04d84` | coding | crew-day | yes |
| copilot-cli | `40a92bd1-1329-4fc9-8bd2-3506b6d1633a` | node-turn | crew-day | yes |
| copilot-cli | `d869bf3f-93b1-4f8b-8d2f-cff4568e8598` | coding | crew-day | yes |
| copilot-cli | `4b013bbf-6635-4a1d-b3f8-4b231d0f9b26` | coding | crew-day | yes |
| copilot-cli | `9ca9c5fe-288a-4756-af3b-959a6932b1fe` | node-turn | crew-day | yes |
| copilot-cli | `509575fd-f865-46f5-9b08-ea8b432804fc` | node-turn | crew-day | yes |
| copilot-cli | `33fc978a-d5c2-4b2c-8e34-c8d9f79b119d` | coding | crew-day | yes |
| copilot-cli | `3cb879f5-b3d6-40ea-9c8f-90525d3d9bad` | coding | crew-day | yes |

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
