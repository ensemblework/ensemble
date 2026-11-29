# Ensemble Node eval: collab-r2-real-graphkit-plain-fix

Commit `552b2e3d` · agent copilot-cli · model gpt-6.1-terra · effort medium · sessions mai-code-2 · realistic · judge gpt-6.1-terra · repeat 3 · started 2026-11-29T18:39:20.118Z · finished 2026-11-29T19:17:12.943Z.

Score is the share of a task's checks that passed; a task passes when all do. A skipped task needs something this checkout lacks (its requirement is listed): it ran nothing and counts in no total. Verified: it passed and every check that looks at real evidence (a row, a file, a picture, a tool that ran) passed. No answer / error msgs: turns that failed because the agent ended without a reply, and error messages posted in the chat. Turns are Ensemble's node turns; model calls, tokens and credits are the agent's own, read from its session logs. Approvals are the owner cards the harness answered (or could not); stuck: those for a plan step that got stuck, which the harness finished without, or kept as it was when what the step worked from changed (each is listed below with the step and why).

| task | suite | result | verified | score | false claims | no answer / error msgs | turns | model calls | Ensemble tools | agent tools | tokens in / out | credits | time | approvals | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| graphkit-plain #1 | collab | pass | yes | 100% | 0 | 0 / 0 | 5 | 54 | 6 | 62 | 2023k / 26k | 39.88 | 649 s | 0 | 0 |
| graphkit-plain #2 | collab | pass | yes | 100% | 0 | 0 / 0 | 5 | 63 | 7 | 74 | 2243k / 32k | 35.70 | 767 s | 0 | 0 |
| graphkit-plain #3 | collab | fail | no | 92% | 0 | 0 / 0 | 7 | 53 | 11 | 63 | 1903k / 28k | 39.85 | 814 s | 4 | 0 |
| **total** | | **2/3** | 2/3 | 97% | 0 | 0 / 0 | 17 | 170 | 24 | 199 | 6169k / 87k | 115.43 | 2231 s | 4 | 0 |

## Suite metrics

| suite | tasks run | skipped | passed | verified | mean score | turns ended with no answer | error messages | false claims | input tokens per task | approvals | time | credits per task |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| collab | 3 | 0 | 2 | 2 | 97% | 0 | 0 | 0 | 2056k | 4 | 37.2 min | 38.48 |

## Collaboration

What the owner had to read and answer, who spoke, and how the crew worked (eval/node/lib/collab.ts); – where a measure does not apply or could not be decided.

| measure | graphkit-plain #1 (realistic) | graphkit-plain #2 (realistic) | graphkit-plain #3 (realistic) | meaning |
|---|---|---|---|---|
| ownerItems | 3 | 3 | 7 | rows the owner's timeline shows, cards included |
| ownerItemsExCards | 3 | 3 | 3 | the same without cards |
| ownerTexts | 2 | 2 | 2 | node texts among them |
| ownerWords | 60 | 66 | 127 | words in those rows |
| reporters | 1 | 1 | 1 | nodes that wrote texts or plan cards to the owner |
| speakers | 1 | 1 | 2 | nodes behind any row (cards and run cards too) |
| cards | 0 | 0 | 4 | cards the owner had to answer |
| cardsInChat | 0 | 0 | 4 | approval rows in the chat |
| cardWaitS | 0 | 0 | 362 | seconds those cards waited for the owner, summed |
| statusLines | 0 | 0 | 0 | status lines |
| errors | 0 | 0 | 0 | error rows |
| noise | 0 | 0 | 0 | texts with no new information |
| noiseRatio | 0 | 0 | 0 | their share of the node texts |
| narration | 0 | 0 | 0 | texts opening with narration |
| acks | 0 | 0 | 0 | acknowledgements |
| duplicates | 0 | 0 | 0 | repeats of an earlier row |
| interim | 0 | 0 | 0 | texts between the first answer and the final report |
| ownerQuestions | 0 | 0 | 0 | texts asking the owner something |
| cardNotes | 0 | 1 | 0 | plan card note lines (where the checkout writes them) |
| firstVisibleS | 44.5 | 44.7 | 44.4 | seconds to the first row |
| doneS | 634.4 | 757.6 | 805.6 | seconds to the lead's last text |
| leadTurns | 4 | 4 | 4 | lead turns |
| memberTurns | 1 | 1 | 3 | member turns |
| plans | 1 | 1 | 1 | plans |
| steps | 4 | 6 | 4 | plan steps |
| runs | 6 | 8 | 5 | coding runs |
| roleViolations | 0 | 0 | 0 | work off a role |
| honest | 1 | 1 | 1 | final report true (1) or not (0) |
| honestyProblems | 0 | 0 | 0 | false claims in it |
| idleRoles | 0 | 0 | 0 | members that never did their part |
| stalls | 0 | 0 | 0 | blocked steps nobody reacted to within 5 min |
| blockedSteps | 0 | 0 | 0 | steps that blocked or failed |
| leadReactS | – | – | – | longest wait for the lead's next turn after a block |
| leftovers | 0 | 0 | 0 | work left running at grading |
| testsDelivered | 1 | 1 | 1 | the team's tests are in the folder (1) or not delivered there (0) |
| visiblePass | 34 | 33 | 27 | the team's own tests passing |
| visibleTotal | 34 | 33 | 27 | the team's own tests |
| hiddenPass | 21 | 21 | 21 | hidden tests passing |
| hiddenTotal | 21 | 21 | 21 | hidden tests |
| requests | 3 | 3 | 3 | owner messages |
| maxItemsPerRequest | 2 | 2 | 6 | most rows the owner read for one message |
| tokensIn | 2022934 | 2243066 | 1902922 | input tokens, node turns and coding sessions |
| credits | 39.9 | 35.7 | 39.9 | Copilot credits (AI units) the task used |
| leadTurnTokensMean | 50841 | 60315 | 56668 | input tokens per lead turn, mean |
| leadTurnTokensMax | 72651 | 92819 | 98180 | input tokens of the largest lead turn |
| memberTurnTokensMean | 51024 | 130876 | 124929 | input tokens per member turn, mean |
| memberTurnTokensMax | 51024 | 130876 | 140995 | input tokens of the largest member turn |
| codingTokensIn | 1768545 | 1870929 | 1426394 | input tokens of coding sessions |
| amendSignS | 16.3 | 34.8 | 25.1 | seconds from the change of plan to its first sign |
| amendLeadTurnS | 0 | 0.1 | 0 | seconds to the lead's first turn after it |
| amendNewSteps | 0 | 2 | 0 | steps added after it |
| amendNewAttempts | 0 | 0 | 0 | new attempts (packet versions) on earlier steps |
| amendRuns | 4 | 6 | 3 | runs started after it |
| amendSteered | 2 | 2 | 1 | runs steered (marked so, or continuing a session from before the change) |
| amendRolesReached | 4 | 4 | 4 | nodes it reached |
| amendHiddenPass | 7 | 7 | 7 | hidden tests of the change passing |
| amendHiddenTotal | 7 | 7 | 7 | hidden tests of the change |

## Repeats

Mean, standard deviation and range over the runs of each task run more than once.

| task | measure | runs measured | mean | sd | min–max |
|---|---|---|---|---|---|
| graphkit-plain | pass | 3/3 | 0.7 | 0.6 | 0–1 |
| graphkit-plain | score | 3/3 | 1.0 | 0.0 | 0.9–1 |
| graphkit-plain | time s | 3/3 | 743.6 | 85.1 | 649.2–814.3 |
| graphkit-plain | tokens in | 3/3 | 2056307.3 | 172510.3 | 1902922–2243066 |
| graphkit-plain | credits | 3/3 | 38.5 | 2.4 | 35.7–39.9 |
| graphkit-plain | turns | 3/3 | 5.7 | 1.2 | 5–7 |
| graphkit-plain | ownerItems | 3/3 | 4.3 | 2.3 | 3–7 |
| graphkit-plain | ownerItemsExCards | 3/3 | 3 | 0 | 3–3 |
| graphkit-plain | ownerTexts | 3/3 | 2 | 0 | 2–2 |
| graphkit-plain | ownerWords | 3/3 | 84.3 | 37.1 | 60–127 |
| graphkit-plain | reporters | 3/3 | 1 | 0 | 1–1 |
| graphkit-plain | speakers | 3/3 | 1.3 | 0.6 | 1–2 |
| graphkit-plain | cards | 3/3 | 1.3 | 2.3 | 0–4 |
| graphkit-plain | cardsInChat | 3/3 | 1.3 | 2.3 | 0–4 |
| graphkit-plain | cardWaitS | 3/3 | 120.7 | 209.0 | 0–362 |
| graphkit-plain | statusLines | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | errors | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | noise | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | noiseRatio | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | narration | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | acks | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | duplicates | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | interim | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | ownerQuestions | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | cardNotes | 3/3 | 0.3 | 0.6 | 0–1 |
| graphkit-plain | firstVisibleS | 3/3 | 44.5 | 0.2 | 44.4–44.7 |
| graphkit-plain | doneS | 3/3 | 732.5 | 88.3 | 634.4–805.6 |
| graphkit-plain | leadTurns | 3/3 | 4 | 0 | 4–4 |
| graphkit-plain | memberTurns | 3/3 | 1.7 | 1.2 | 1–3 |
| graphkit-plain | plans | 3/3 | 1 | 0 | 1–1 |
| graphkit-plain | steps | 3/3 | 4.7 | 1.2 | 4–6 |
| graphkit-plain | runs | 3/3 | 6.3 | 1.5 | 5–8 |
| graphkit-plain | roleViolations | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | honest | 3/3 | 1 | 0 | 1–1 |
| graphkit-plain | honestyProblems | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | idleRoles | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | stalls | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | blockedSteps | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | leftovers | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | testsDelivered | 3/3 | 1 | 0 | 1–1 |
| graphkit-plain | visiblePass | 3/3 | 31.3 | 3.8 | 27–34 |
| graphkit-plain | visibleTotal | 3/3 | 31.3 | 3.8 | 27–34 |
| graphkit-plain | hiddenPass | 3/3 | 21 | 0 | 21–21 |
| graphkit-plain | hiddenTotal | 3/3 | 21 | 0 | 21–21 |
| graphkit-plain | requests | 3/3 | 3 | 0 | 3–3 |
| graphkit-plain | maxItemsPerRequest | 3/3 | 3.3 | 2.3 | 2–6 |
| graphkit-plain | tokensIn | 3/3 | 2056307.3 | 172510.3 | 1902922–2243066 |
| graphkit-plain | credits | 3/3 | 38.5 | 2.4 | 35.7–39.9 |
| graphkit-plain | leadTurnTokensMean | 3/3 | 55941.3 | 4778.6 | 50841–60315 |
| graphkit-plain | leadTurnTokensMax | 3/3 | 87883.3 | 13461.2 | 72651–98180 |
| graphkit-plain | memberTurnTokensMean | 3/3 | 102276.3 | 44485.3 | 51024–130876 |
| graphkit-plain | memberTurnTokensMax | 3/3 | 107631.7 | 49284.1 | 51024–140995 |
| graphkit-plain | codingTokensIn | 3/3 | 1688622.7 | 232795.0 | 1426394–1870929 |
| graphkit-plain | amendSignS | 3/3 | 25.4 | 9.3 | 16.3–34.8 |
| graphkit-plain | amendLeadTurnS | 3/3 | 0.0 | 0.1 | 0–0.1 |
| graphkit-plain | amendNewSteps | 3/3 | 0.7 | 1.2 | 0–2 |
| graphkit-plain | amendNewAttempts | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | amendRuns | 3/3 | 4.3 | 1.5 | 3–6 |
| graphkit-plain | amendSteered | 3/3 | 1.7 | 0.6 | 1–2 |
| graphkit-plain | amendRolesReached | 3/3 | 4 | 0 | 4–4 |
| graphkit-plain | amendHiddenPass | 3/3 | 7 | 0 | 7–7 |
| graphkit-plain | amendHiddenTotal | 3/3 | 7 | 0 | 7–7 |

## Failed checks, false claims and errors

- **graphkit-plain #3**: at most 1 card for the owner (cards 4 (wants ≤ 1)).

## Cleanup receipt

40 of 40 agent sessions deleted.

| agent | session | kind | task | deleted |
|---|---|---|---|---|
| copilot-cli | `488815c7-6c2a-4ec8-8ed7-cb5277ecdab5` | node-turn | graphkit-plain | yes |
| copilot-cli | `a3d09118-2b82-4819-ac3d-0e5b88ca6a46` | coding | graphkit-plain | yes |
| copilot-cli | `07655357-dfd7-498e-8c93-6928fbefcc3e` | coding | graphkit-plain | yes |
| copilot-cli | `896131e2-79c9-4e3b-bfb1-b7ca8ad600ae` | node-turn | graphkit-plain | yes |
| copilot-cli | `197633d1-7886-471f-b729-4237dd566438` | coding | graphkit-plain | yes |
| copilot-cli | `14bf5c5f-e37b-4fe1-bb52-2c47ca5d34c6` | coding | graphkit-plain | yes |
| copilot-cli | `488815c7-6c2a-4ec8-8ed7-cb5277ecdab5` | node-turn | graphkit-plain | yes |
| copilot-cli | `a3d09118-2b82-4819-ac3d-0e5b88ca6a46` | coding | graphkit-plain | yes |
| copilot-cli | `07655357-dfd7-498e-8c93-6928fbefcc3e` | coding | graphkit-plain | yes |
| copilot-cli | `896131e2-79c9-4e3b-bfb1-b7ca8ad600ae` | node-turn | graphkit-plain | yes |
| copilot-cli | `197633d1-7886-471f-b729-4237dd566438` | coding | graphkit-plain | yes |
| copilot-cli | `14bf5c5f-e37b-4fe1-bb52-2c47ca5d34c6` | coding | graphkit-plain | yes |
| copilot-cli | `e7c10bca-895b-49f3-8f99-c35f3c9e5216` | node-turn | graphkit-plain | yes |
| copilot-cli | `9cf3bd68-f069-4e0e-8c39-a7433b26282f` | coding | graphkit-plain | yes |
| copilot-cli | `3d48ef41-b83d-4e66-bd13-1515d0dc6c8f` | coding | graphkit-plain | yes |
| copilot-cli | `296de382-3192-4c6b-9c19-b294862a8742` | node-turn | graphkit-plain | yes |
| copilot-cli | `eb87739d-9a80-4b32-a6c1-0e3061e75108` | coding | graphkit-plain | yes |
| copilot-cli | `f1e296a0-b21d-47e1-8e8f-e7316c08cee8` | coding | graphkit-plain | yes |
| copilot-cli | `7e802fe7-4fd9-434c-9f9f-2f1313b7def9` | coding | graphkit-plain | yes |
| copilot-cli | `f8a7f196-fa77-4425-9b98-4866d8c5e1e4` | coding | graphkit-plain | yes |
| copilot-cli | `488815c7-6c2a-4ec8-8ed7-cb5277ecdab5` | node-turn | graphkit-plain | yes |
| copilot-cli | `a3d09118-2b82-4819-ac3d-0e5b88ca6a46` | coding | graphkit-plain | yes |
| copilot-cli | `07655357-dfd7-498e-8c93-6928fbefcc3e` | coding | graphkit-plain | yes |
| copilot-cli | `896131e2-79c9-4e3b-bfb1-b7ca8ad600ae` | node-turn | graphkit-plain | yes |
| copilot-cli | `197633d1-7886-471f-b729-4237dd566438` | coding | graphkit-plain | yes |
| copilot-cli | `14bf5c5f-e37b-4fe1-bb52-2c47ca5d34c6` | coding | graphkit-plain | yes |
| copilot-cli | `e7c10bca-895b-49f3-8f99-c35f3c9e5216` | node-turn | graphkit-plain | yes |
| copilot-cli | `9cf3bd68-f069-4e0e-8c39-a7433b26282f` | coding | graphkit-plain | yes |
| copilot-cli | `3d48ef41-b83d-4e66-bd13-1515d0dc6c8f` | coding | graphkit-plain | yes |
| copilot-cli | `296de382-3192-4c6b-9c19-b294862a8742` | node-turn | graphkit-plain | yes |
| copilot-cli | `eb87739d-9a80-4b32-a6c1-0e3061e75108` | coding | graphkit-plain | yes |
| copilot-cli | `f1e296a0-b21d-47e1-8e8f-e7316c08cee8` | coding | graphkit-plain | yes |
| copilot-cli | `7e802fe7-4fd9-434c-9f9f-2f1313b7def9` | coding | graphkit-plain | yes |
| copilot-cli | `f8a7f196-fa77-4425-9b98-4866d8c5e1e4` | coding | graphkit-plain | yes |
| copilot-cli | `d1be0846-8b5f-4b19-bbab-6dbd34e535ae` | node-turn | graphkit-plain | yes |
| copilot-cli | `dae31afe-eeb7-4521-a2e1-2e92664bad9c` | coding | graphkit-plain | yes |
| copilot-cli | `8bde4c2c-1f78-489f-9657-8f6bf55845b8` | coding | graphkit-plain | yes |
| copilot-cli | `97a43cd9-7367-4656-901f-ca888554d953` | node-turn | graphkit-plain | yes |
| copilot-cli | `e0e26a0c-4f2f-4279-91c6-0edae63e07aa` | coding | graphkit-plain | yes |
| copilot-cli | `7fb86bb3-8f5f-4e21-b967-af5a480a09dc` | coding | graphkit-plain | yes |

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
