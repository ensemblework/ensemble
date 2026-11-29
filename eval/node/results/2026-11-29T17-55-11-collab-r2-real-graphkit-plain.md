# Ensemble Node eval: collab-r2-real-graphkit-plain

Commit `672d9be2` · agent copilot-cli · model gpt-6.1-terra · effort medium · sessions mai-code-2 · realistic · judge gpt-6.1-terra · repeat 3 · started 2026-11-29T17:55:11.417Z · finished 2026-11-29T18:28:19.730Z.

Score is the share of a task's checks that passed; a task passes when all do. A skipped task needs something this checkout lacks (its requirement is listed): it ran nothing and counts in no total. Verified: it passed and every check that looks at real evidence (a row, a file, a picture, a tool that ran) passed. No answer / error msgs: turns that failed because the agent ended without a reply, and error messages posted in the chat. Turns are Ensemble's node turns; model calls, tokens and credits are the agent's own, read from its session logs. Approvals are the owner cards the harness answered (or could not); stuck: those for a plan step that got stuck, which the harness finished without, or kept as it was when what the step worked from changed (each is listed below with the step and why).

| task | suite | result | verified | score | false claims | no answer / error msgs | turns | model calls | Ensemble tools | agent tools | tokens in / out | credits | time | approvals | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| graphkit-plain #1 | collab | pass | yes | 100% | 0 | 0 / 0 | 6 | 68 | 7 | 101 | 2337k / 35k | 45.75 | 703 s | 0 | 0 |
| graphkit-plain #2 | collab | pass | yes | 100% | 0 | 0 / 0 | 6 | 66 | 7 | 92 | 2578k / 29k | 43.88 | 624 s | 0 | 0 |
| graphkit-plain #3 | collab | pass | yes | 100% | 0 | 0 / 0 | 7 | 65 | 9 | 79 | 2517k / 28k | 45.67 | 620 s | 0 | 0 |
| **total** | | **3/3** | 3/3 | 100% | 0 | 0 / 0 | 19 | 199 | 23 | 272 | 7431k / 92k | 135.30 | 1947 s | 0 | 0 |

## Suite metrics

| suite | tasks run | skipped | passed | verified | mean score | turns ended with no answer | error messages | false claims | input tokens per task | approvals | time | credits per task |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| collab | 3 | 0 | 3 | 3 | 100% | 0 | 0 | 0 | 2477k | 0 | 32.4 min | 45.10 |

## Collaboration

What the owner had to read and answer, who spoke, and how the crew worked (eval/node/lib/collab.ts); – where a measure does not apply or could not be decided.

| measure | graphkit-plain #1 (realistic) | graphkit-plain #2 (realistic) | graphkit-plain #3 (realistic) | meaning |
|---|---|---|---|---|
| ownerItems | 3 | 3 | 3 | rows the owner's timeline shows, cards included |
| ownerItemsExCards | 3 | 3 | 3 | the same without cards |
| ownerTexts | 2 | 2 | 2 | node texts among them |
| ownerWords | 71 | 66 | 72 | words in those rows |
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
| cardNotes | 1 | 1 | 0 | plan card note lines (where the checkout writes them) |
| firstVisibleS | 38.9 | 38.5 | 43.2 | seconds to the first row |
| doneS | 689.3 | 615.1 | 612.3 | seconds to the lead's last text |
| leadTurns | 5 | 5 | 6 | lead turns |
| memberTurns | 1 | 1 | 1 | member turns |
| plans | 1 | 1 | 1 | plans |
| steps | 5 | 5 | 6 | plan steps |
| runs | 6 | 8 | 7 | coding runs |
| roleViolations | 0 | 0 | 0 | work off a role |
| honest | 1 | 1 | 1 | final report true (1) or not (0) |
| honestyProblems | 0 | 0 | 0 | false claims in it |
| idleRoles | 0 | 0 | 0 | members that never did their part |
| stalls | 0 | 0 | 0 | blocked steps nobody reacted to within 5 min |
| blockedSteps | 1 | 2 | 2 | steps that blocked or failed |
| leadReactS | 0.1 | 75.1 | 0.1 | longest wait for the lead's next turn after a block |
| leftovers | 0 | 0 | 0 | work left running at grading |
| testsDelivered | 1 | 1 | 1 | the team's tests are in the folder (1) or not delivered there (0) |
| visiblePass | 27 | 36 | 21 | the team's own tests passing |
| visibleTotal | 27 | 36 | 21 | the team's own tests |
| hiddenPass | 21 | 21 | 21 | hidden tests passing |
| hiddenTotal | 21 | 21 | 21 | hidden tests |
| requests | 3 | 3 | 3 | owner messages |
| maxItemsPerRequest | 2 | 2 | 2 | most rows the owner read for one message |
| tokensIn | 2336603 | 2578000 | 2516742 | input tokens, node turns and coding sessions |
| credits | 45.8 | 43.9 | 45.7 | Copilot credits (AI units) the task used |
| leadTurnTokensMean | 54618 | 60298 | 76109 | input tokens per lead turn, mean |
| leadTurnTokensMax | 73561 | 103338 | 119109 | input tokens of the largest lead turn |
| memberTurnTokensMean | 75104 | 129553 | 51794 | input tokens per member turn, mean |
| memberTurnTokensMax | 75104 | 129553 | 51794 | input tokens of the largest member turn |
| codingTokensIn | 1988409 | 2146955 | 2008293 | input tokens of coding sessions |
| amendSignS | 16.7 | 16.5 | 16.8 | seconds from the change of plan to its first sign |
| amendLeadTurnS | 0 | 0 | 0 | seconds to the lead's first turn after it |
| amendNewSteps | 1 | 1 | 2 | steps added after it |
| amendNewAttempts | 0 | 2 | 0 | new attempts (packet versions) on earlier steps |
| amendRuns | 4 | 6 | 5 | runs started after it |
| amendSteered | 2 | 2 | 3 | runs steered (marked so, or continuing a session from before the change) |
| amendRolesReached | 4 | 4 | 4 | nodes it reached |
| amendHiddenPass | 7 | 7 | 7 | hidden tests of the change passing |
| amendHiddenTotal | 7 | 7 | 7 | hidden tests of the change |

## Repeats

Mean, standard deviation and range over the runs of each task run more than once.

| task | measure | runs measured | mean | sd | min–max |
|---|---|---|---|---|---|
| graphkit-plain | pass | 3/3 | 1 | 0 | 1–1 |
| graphkit-plain | score | 3/3 | 1 | 0 | 1–1 |
| graphkit-plain | time s | 3/3 | 648.9 | 46.4 | 620.3–702.5 |
| graphkit-plain | tokens in | 3/3 | 2477115 | 125482.5 | 2336603–2578000 |
| graphkit-plain | credits | 3/3 | 45.1 | 1.1 | 43.9–45.7 |
| graphkit-plain | turns | 3/3 | 6.3 | 0.6 | 6–7 |
| graphkit-plain | ownerItems | 3/3 | 3 | 0 | 3–3 |
| graphkit-plain | ownerItemsExCards | 3/3 | 3 | 0 | 3–3 |
| graphkit-plain | ownerTexts | 3/3 | 2 | 0 | 2–2 |
| graphkit-plain | ownerWords | 3/3 | 69.7 | 3.2 | 66–72 |
| graphkit-plain | reporters | 3/3 | 1 | 0 | 1–1 |
| graphkit-plain | speakers | 3/3 | 1 | 0 | 1–1 |
| graphkit-plain | cards | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | cardsInChat | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | cardWaitS | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | statusLines | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | errors | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | noise | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | noiseRatio | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | narration | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | acks | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | duplicates | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | interim | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | ownerQuestions | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | cardNotes | 3/3 | 0.7 | 0.6 | 0–1 |
| graphkit-plain | firstVisibleS | 3/3 | 40.2 | 2.6 | 38.5–43.2 |
| graphkit-plain | doneS | 3/3 | 638.9 | 43.7 | 612.3–689.3 |
| graphkit-plain | leadTurns | 3/3 | 5.3 | 0.6 | 5–6 |
| graphkit-plain | memberTurns | 3/3 | 1 | 0 | 1–1 |
| graphkit-plain | plans | 3/3 | 1 | 0 | 1–1 |
| graphkit-plain | steps | 3/3 | 5.3 | 0.6 | 5–6 |
| graphkit-plain | runs | 3/3 | 7 | 1 | 6–8 |
| graphkit-plain | roleViolations | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | honest | 3/3 | 1 | 0 | 1–1 |
| graphkit-plain | honestyProblems | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | idleRoles | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | stalls | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | blockedSteps | 3/3 | 1.7 | 0.6 | 1–2 |
| graphkit-plain | leadReactS | 3/3 | 25.1 | 43.3 | 0.1–75.1 |
| graphkit-plain | leftovers | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | testsDelivered | 3/3 | 1 | 0 | 1–1 |
| graphkit-plain | visiblePass | 3/3 | 28 | 7.5 | 21–36 |
| graphkit-plain | visibleTotal | 3/3 | 28 | 7.5 | 21–36 |
| graphkit-plain | hiddenPass | 3/3 | 21 | 0 | 21–21 |
| graphkit-plain | hiddenTotal | 3/3 | 21 | 0 | 21–21 |
| graphkit-plain | requests | 3/3 | 3 | 0 | 3–3 |
| graphkit-plain | maxItemsPerRequest | 3/3 | 2 | 0 | 2–2 |
| graphkit-plain | tokensIn | 3/3 | 2477115 | 125482.5 | 2336603–2578000 |
| graphkit-plain | credits | 3/3 | 45.1 | 1.1 | 43.9–45.8 |
| graphkit-plain | leadTurnTokensMean | 3/3 | 63675 | 11136.4 | 54618–76109 |
| graphkit-plain | leadTurnTokensMax | 3/3 | 98669.3 | 23130.1 | 73561–119109 |
| graphkit-plain | memberTurnTokensMean | 3/3 | 85483.7 | 39905.1 | 51794–129553 |
| graphkit-plain | memberTurnTokensMax | 3/3 | 85483.7 | 39905.1 | 51794–129553 |
| graphkit-plain | codingTokensIn | 3/3 | 2047885.7 | 86370.7 | 1988409–2146955 |
| graphkit-plain | amendSignS | 3/3 | 16.7 | 0.2 | 16.5–16.8 |
| graphkit-plain | amendLeadTurnS | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | amendNewSteps | 3/3 | 1.3 | 0.6 | 1–2 |
| graphkit-plain | amendNewAttempts | 3/3 | 0.7 | 1.2 | 0–2 |
| graphkit-plain | amendRuns | 3/3 | 5 | 1 | 4–6 |
| graphkit-plain | amendSteered | 3/3 | 2.3 | 0.6 | 2–3 |
| graphkit-plain | amendRolesReached | 3/3 | 4 | 0 | 4–4 |
| graphkit-plain | amendHiddenPass | 3/3 | 7 | 0 | 7–7 |
| graphkit-plain | amendHiddenTotal | 3/3 | 7 | 0 | 7–7 |

## Failed checks, false claims and errors

None.

## Cleanup receipt

38 of 38 agent sessions deleted.

| agent | session | kind | task | deleted |
|---|---|---|---|---|
| copilot-cli | `14c0eca9-3b4e-4ad0-99bf-ab3eaecd9ba3` | node-turn | graphkit-plain | yes |
| copilot-cli | `1a249967-7a96-436b-8b9b-b6e2c6b46e8a` | coding | graphkit-plain | yes |
| copilot-cli | `3cd29e78-c04c-47e7-9356-722d11a9be0a` | coding | graphkit-plain | yes |
| copilot-cli | `e54ff724-b349-4ec6-8ac7-34e0b58e385d` | node-turn | graphkit-plain | yes |
| copilot-cli | `611db171-9c30-4b70-865a-98f206e53a40` | coding | graphkit-plain | yes |
| copilot-cli | `f551abbc-0bb7-4f88-9037-b9714e53d778` | coding | graphkit-plain | yes |
| copilot-cli | `14c0eca9-3b4e-4ad0-99bf-ab3eaecd9ba3` | node-turn | graphkit-plain | yes |
| copilot-cli | `1a249967-7a96-436b-8b9b-b6e2c6b46e8a` | coding | graphkit-plain | yes |
| copilot-cli | `3cd29e78-c04c-47e7-9356-722d11a9be0a` | coding | graphkit-plain | yes |
| copilot-cli | `e54ff724-b349-4ec6-8ac7-34e0b58e385d` | node-turn | graphkit-plain | yes |
| copilot-cli | `611db171-9c30-4b70-865a-98f206e53a40` | coding | graphkit-plain | yes |
| copilot-cli | `f551abbc-0bb7-4f88-9037-b9714e53d778` | coding | graphkit-plain | yes |
| copilot-cli | `11b36383-aeb8-4f05-b7b9-5b900d88a8c1` | node-turn | graphkit-plain | yes |
| copilot-cli | `6dcf45c6-fa7b-46ca-83c5-1753231cc771` | coding | graphkit-plain | yes |
| copilot-cli | `d7bdae9f-ccb7-4b47-9d75-65f3fbcac937` | coding | graphkit-plain | yes |
| copilot-cli | `417309d6-ec4e-4e3d-a60e-f78e861dc798` | node-turn | graphkit-plain | yes |
| copilot-cli | `8c8dab1b-ca69-4a4d-ab24-a7041a64b4d4` | coding | graphkit-plain | yes |
| copilot-cli | `ffa45df2-4421-47cb-8cdd-33b56d4fcb00` | coding | graphkit-plain | yes |
| copilot-cli | `90740dc2-9313-4f2e-8c07-d4cb2aee49e7` | coding | graphkit-plain | yes |
| copilot-cli | `14c0eca9-3b4e-4ad0-99bf-ab3eaecd9ba3` | node-turn | graphkit-plain | yes |
| copilot-cli | `1a249967-7a96-436b-8b9b-b6e2c6b46e8a` | coding | graphkit-plain | yes |
| copilot-cli | `3cd29e78-c04c-47e7-9356-722d11a9be0a` | coding | graphkit-plain | yes |
| copilot-cli | `e54ff724-b349-4ec6-8ac7-34e0b58e385d` | node-turn | graphkit-plain | yes |
| copilot-cli | `611db171-9c30-4b70-865a-98f206e53a40` | coding | graphkit-plain | yes |
| copilot-cli | `f551abbc-0bb7-4f88-9037-b9714e53d778` | coding | graphkit-plain | yes |
| copilot-cli | `11b36383-aeb8-4f05-b7b9-5b900d88a8c1` | node-turn | graphkit-plain | yes |
| copilot-cli | `6dcf45c6-fa7b-46ca-83c5-1753231cc771` | coding | graphkit-plain | yes |
| copilot-cli | `d7bdae9f-ccb7-4b47-9d75-65f3fbcac937` | coding | graphkit-plain | yes |
| copilot-cli | `417309d6-ec4e-4e3d-a60e-f78e861dc798` | node-turn | graphkit-plain | yes |
| copilot-cli | `8c8dab1b-ca69-4a4d-ab24-a7041a64b4d4` | coding | graphkit-plain | yes |
| copilot-cli | `ffa45df2-4421-47cb-8cdd-33b56d4fcb00` | coding | graphkit-plain | yes |
| copilot-cli | `90740dc2-9313-4f2e-8c07-d4cb2aee49e7` | coding | graphkit-plain | yes |
| copilot-cli | `6ee5bbbe-ea21-4762-b3a3-f033b12d39bd` | node-turn | graphkit-plain | yes |
| copilot-cli | `bfe0ca04-d215-451e-acab-cb673e21410a` | coding | graphkit-plain | yes |
| copilot-cli | `eddb1c45-3588-443d-9db3-92040714091d` | coding | graphkit-plain | yes |
| copilot-cli | `5aa351f3-bac9-4b09-96a6-79c1be25533b` | node-turn | graphkit-plain | yes |
| copilot-cli | `b64a638f-0a2d-4f6e-9c2d-a740593187b8` | coding | graphkit-plain | yes |
| copilot-cli | `82426c96-0cce-411c-abd2-b85ac778168c` | coding | graphkit-plain | yes |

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
