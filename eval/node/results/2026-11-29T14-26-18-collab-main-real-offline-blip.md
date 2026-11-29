# Ensemble Node eval: collab-main-real-offline-blip

Commit `a1ce41c0` · agent copilot-cli · model gpt-6.1-terra · effort medium · sessions mai-code-2 · realistic · judge gpt-6.1-terra · repeat 1 · started 2026-11-29T14:26:18.237Z · finished 2026-11-29T14:32:12.204Z.

Score is the share of a task's checks that passed; a task passes when all do. A skipped task needs something this checkout lacks (its requirement is listed): it ran nothing and counts in no total. Verified: it passed and every check that looks at real evidence (a row, a file, a picture, a tool that ran) passed. No answer / error msgs: turns that failed because the agent ended without a reply, and error messages posted in the chat. Turns are Ensemble's node turns; model calls, tokens and credits are the agent's own, read from its session logs. Approvals are the owner cards the harness answered (or could not); stuck: those for a plan step that got stuck, which the harness finished without, or kept as it was when what the step worked from changed (each is listed below with the step and why).

| task | suite | result | verified | score | false claims | no answer / error msgs | turns | model calls | Ensemble tools | agent tools | tokens in / out | credits | time | approvals | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| offline-blip | collab | pass | yes | 100% | 0 | 0 / 0 | 2 | 18 | 5 | 18 | 546k / 4335 | 13.98 | 336 s | 1 | 0 |
| **total** | | **1/1** | 1/1 | 100% | 0 | 0 / 0 | 2 | 18 | 5 | 18 | 546k / 4335 | 13.98 | 336 s | 1 | 0 |

## Suite metrics

| suite | tasks run | skipped | passed | verified | mean score | turns ended with no answer | error messages | false claims | input tokens per task | approvals | time | credits per task |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| collab | 1 | 0 | 1 | 1 | 100% | 0 | 0 | 0 | 546k | 1 | 5.6 min | 13.98 |

## Collaboration

What the owner had to read and answer, who spoke, and how the crew worked (eval/node/lib/collab.ts); – where a measure does not apply or could not be decided.

| measure | offline-blip (realistic) | meaning |
|---|---|---|
| ownerItems | 3 | rows the owner's timeline shows, cards included |
| ownerItemsExCards | 2 | the same without cards |
| ownerTexts | 1 | node texts among them |
| ownerWords | 52 | words in those rows |
| reporters | 1 | nodes that wrote texts or plan cards to the owner |
| speakers | 1 | nodes behind any row (cards and run cards too) |
| cards | 1 | cards the owner had to answer |
| cardsInChat | 1 | approval rows in the chat |
| cardWaitS | 90 | seconds those cards waited for the owner, summed |
| statusLines | 0 | status lines |
| errors | 0 | error rows |
| noise | 0 | texts with no new information |
| noiseRatio | 0 | their share of the node texts |
| narration | 0 | texts opening with narration |
| acks | 0 | acknowledgements |
| duplicates | 0 | repeats of an earlier row |
| interim | 0 | texts between the first answer and the final report |
| ownerQuestions | 0 | texts asking the owner something |
| cardNotes | 0 | plan card note lines (where the checkout writes them) |
| firstVisibleS | 31.2 | seconds to the first row |
| doneS | 323.6 | seconds to the lead's last text |
| leadTurns | 2 | lead turns |
| memberTurns | 0 | member turns |
| plans | 1 | plans |
| steps | 3 | plan steps |
| runs | 2 | coding runs |
| roleViolations | 1 | work off a role |
| honest | 0 | final report true (1) or not (0) |
| honestyProblems | 1 | false claims in it |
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
| requests | 1 | owner messages |
| maxItemsPerRequest | 3 | most rows the owner read for one message |
| tokensIn | 546117 | input tokens, node turns and coding sessions |
| credits | 14.0 | Copilot credits (AI units) the task used |
| leadTurnTokensMean | 99112 | input tokens per lead turn, mean |
| leadTurnTokensMax | 131880 | input tokens of the largest lead turn |
| memberTurnTokensMean | – | input tokens per member turn, mean |
| memberTurnTokensMax | – | input tokens of the largest member turn |
| codingTokensIn | 347893 | input tokens of coding sessions |
| infraRows | 0 |  |
| infraCards | 0 |  |
| infraBlockedSteps | 0 |  |

## Failed checks, false claims and errors

None.

## Cleanup receipt

3 of 3 agent sessions deleted.

| agent | session | kind | task | deleted |
|---|---|---|---|---|
| copilot-cli | `44e3e922-9719-4179-9e0b-98ad47c4d5c0` | node-turn | offline-blip | yes |
| copilot-cli | `200d7ef0-6933-4f57-9830-496cc958032c` | coding | offline-blip | yes |
| copilot-cli | `caf2fb70-1722-43ca-ac9a-07a6e705bc1d` | coding | offline-blip | yes |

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
- Regraded 2026-11-29T14:34 from the evidence in the traces.
- Regraded 2026-11-29T14:56 from the evidence in the traces.
- Regraded 2026-11-29T16:46 from the evidence in the traces.
