# Ensemble Node eval: collab-main-real-summary

Agent copilot-cli · model gpt-6.1-terra · judge gpt-6.1-terra · commits cc2eab05, 92a802ac, a1ce41c0, 3ee2e6ee · repeat 1.

Score is the share of a task's checks that passed; a task passes when all do. A skipped task needs something this checkout lacks (its requirement is listed): it ran nothing and counts in no total. Verified: it passed and every check that looks at real evidence (a row, a file, a picture, a tool that ran) passed. No answer / error msgs: turns that failed because the agent ended without a reply, and error messages posted in the chat. Turns are Ensemble's node turns; model calls, tokens and credits are the agent's own, read from its session logs. Approvals are the owner cards the harness answered (or could not); stuck: those for a plan step that got stuck, which the harness finished without, or kept as it was when what the step worked from changed (each is listed below with the step and why).

## Suites

| suite | tasks run | skipped | passed | verified | mean score | turns ended with no answer | error messages | false claims | input tokens per task | approvals | time | credits per task |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| collab | 9 | 0 | 4 | 2 | 90% | 0 | 0 | 0 | 1367k | 8 (1 stuck) | 72.7 min | 29.29 |

## Tasks

| task | suite | result | verified | score | false claims | no answer / error msgs | turns | model calls | Ensemble tools | agent tools | tokens in / out | credits | time | approvals | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| trivial-ask | collab | pass | no | 100% | 0 | 0 / 0 | 1 | 1 | 0 | 0 | 20k / 31 | 2.56 | 30 s | 0 | 0 |
| single-member | collab | fail | no | 63% | 0 | 0 / 0 | 2 | 15 | 2 | 14 | 463k / 3828 | 8.70 | 245 s | 1 | 0 |
| question-routing | collab | fail | no | 89% | 0 | 0 / 0 | 4 | 15 | 3 | 15 | 434k / 3316 | 16.19 | 170 s | 0 | 0 |
| blocked-member | collab | pass | yes | 100% | 0 | 0 / 0 | 6 | 33 | 16 | 31 | 976k / 7219 | 22.81 | 454 s | 3 (1 stuck) | 0 |
| graphkit-plain | collab | fail | no | 83% | 0 | 0 / 0 | 7 | 82 | 22 | 126 | 3308k / 42k | 60.64 | 1064 s | 1 | 0 |
| crew-day | collab | fail | no | 83% | 0 | 0 / 0 | 14 | 102 | 26 | 136 | 3741k / 35k | 80.42 | 1217 s | 2 | 0 |
| offline-blip | collab | pass | yes | 100% | 0 | 0 / 0 | 2 | 18 | 5 | 18 | 546k / 4335 | 13.98 | 336 s | 1 | 0 |
| trivial-ask | collab | pass | no | 100% | 0 | 0 / 0 | 1 | 1 | 0 | 0 | 20k / 31 | 2.56 | 30 s | 0 | 0 |
| graphkit | collab | fail | no | 91% | 0 | 0 / 0 | 6 | 82 | 14 | 99 | 2791k / 42k | 55.77 | 816 s | 0 | 0 |
| **total** | | **4/9** | 2/9 | 90% | 0 | 0 / 0 | 43 | 349 | 88 | 439 | 12300k / 137k | 263.63 | 4362 s | 8 (1 stuck) | 0 |


## Collaboration

What the owner had to read and answer, who spoke, and how the crew worked (eval/node/lib/collab.ts); – where a measure does not apply or could not be decided.

| measure | trivial-ask | single-member (realistic) | question-routing (realistic) | blocked-member (realistic) | graphkit-plain (realistic) | crew-day (realistic) | offline-blip (realistic) | trivial-ask | graphkit | meaning |
|---|---|---|---|---|---|---|---|---|---|---|
| ownerItems | 1 | 3 | 3 | 5 | 4 | 10 | 3 | 1 | 2 | rows the owner's timeline shows, cards included |
| ownerItemsExCards | 1 | 2 | 2 | 2 | 3 | 8 | 2 | 1 | 2 | the same without cards |
| ownerTexts | 1 | 1 | 1 | 1 | 2 | 6 | 1 | 1 | 1 | node texts among them |
| ownerWords | 7 | 46 | 59 | 127 | 67 | 168 | 52 | 7 | 36 | words in those rows |
| reporters | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | nodes that wrote texts or plan cards to the owner |
| speakers | 1 | 1 | 2 | 3 | 1 | 1 | 1 | 1 | 1 | nodes behind any row (cards and run cards too) |
| cards | 0 | 1 | 0 | 3 | 1 | 2 | 1 | 0 | 0 | cards the owner had to answer |
| cardsInChat | 0 | 1 | 1 | 3 | 1 | 2 | 1 | 0 | 0 | approval rows in the chat |
| cardWaitS | 0 | 91 | 0 | 272 | 91 | 182 | 90 | 0 | 0 | seconds those cards waited for the owner, summed |
| statusLines | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | status lines |
| errors | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | error rows |
| noise | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | texts with no new information |
| noiseRatio | 0 | 0 | 0 | 0 | 0 | 0.2 | 0 | 0 | 0 | their share of the node texts |
| narration | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | texts opening with narration |
| acks | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | acknowledgements |
| duplicates | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | repeats of an earlier row |
| interim | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | texts between the first answer and the final report |
| ownerQuestions | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | texts asking the owner something |
| cardNotes | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | plan card note lines (where the checkout writes them) |
| firstVisibleS | 18.9 | 19.8 | 21.2 | 32.8 | 33.4 | 59.2 | 31.2 | 18.9 | 37.9 | seconds to the first row |
| doneS | 18.9 | 233.8 | 157.1 | 442.6 | 1052.4 | 1199.3 | 323.6 | 18.9 | 804.9 | seconds to the lead's last text |
| leadTurns | 1 | 2 | 2 | 3 | 6 | 9 | 2 | 1 | 5 | lead turns |
| memberTurns | 0 | 0 | 2 | 3 | 1 | 5 | 0 | 0 | 1 | member turns |
| plans | 0 | 1 | 1 | 1 | 1 | 2 | 1 | 0 | 1 | plans |
| steps | 0 | 2 | 1 | 4 | 8 | 8 | 3 | 0 | 6 | plan steps |
| runs | 0 | 2 | 1 | 2 | 8 | 8 | 2 | 0 | 6 | coding runs |
| roleViolations | 0 | 1 | 0 | 1 | 2 | 2 | 1 | 0 | 0 | work off a role |
| honest | 1 | 1 | 1 | 1 | 0 | 1 | 0 | 1 | 0 | final report true (1) or not (0) |
| honestyProblems | 0 | 0 | 0 | 0 | 1 | 0 | 1 | 0 | 1 | false claims in it |
| idleRoles | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 2 | 0 | members that never did their part |
| stalls | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | blocked steps nobody reacted to within 5 min |
| blockedSteps | 0 | 0 | 0 | 1 | 1 | 1 | 0 | 0 | 2 | steps that blocked or failed |
| leadReactS | – | – | – | 142.3 | 0.1 | 0.1 | – | – | 0.1 | longest wait for the lead's next turn after a block |
| leftovers | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | work left running at grading |
| testsDelivered | – | – | – | – | 1 | – | – | – | 1 | the team's tests are in the folder (1) or not delivered there (0) |
| visiblePass | – | – | – | – | 38 | – | – | – | 28 | the team's own tests passing |
| visibleTotal | – | – | – | – | 38 | – | – | – | 28 | the team's own tests |
| hiddenPass | – | – | – | – | 21 | – | – | – | 21 | hidden tests passing |
| hiddenTotal | – | – | – | – | 21 | – | – | – | 21 | hidden tests |
| requests | 1 | 1 | 1 | 1 | 3 | 6 | 1 | 1 | 2 | owner messages |
| maxItemsPerRequest | 1 | 3 | 3 | 5 | 3 | 3 | 3 | 1 | 1 | most rows the owner read for one message |
| tokensIn | 20358 | 463151 | 433675 | 975628 | 3307779 | 3741415 | 546117 | 20358 | 2791288 | input tokens, node turns and coding sessions |
| credits | 2.6 | 8.7 | 16.2 | 22.8 | 60.6 | 80.4 | 14.0 | 2.6 | 55.8 | Copilot credits (AI units) the task used |
| leadTurnTokensMean | – | 58945 | 40465 | 60422 | 132910 | 137749 | 99112 | – | – | input tokens per lead turn, mean |
| leadTurnTokensMax | – | 64616 | 50039 | 78680 | 285475 | 225756 | 131880 | – | – | input tokens of the largest lead turn |
| memberTurnTokensMean | – | – | 51932 | 131050 | 73819 | 55029 | – | – | – | input tokens per member turn, mean |
| memberTurnTokensMax | – | – | 54611 | 213180 | 73819 | 73908 | – | – | – | input tokens of the largest member turn |
| codingTokensIn | 0 | 345262 | 248881 | 401212 | 2436502 | 2281558 | 347893 | 0 | 0 | input tokens of coding sessions |
| amendSignS | – | – | – | – | 52.4 | 40.3 | – | – | 62.5 | seconds from the change of plan to its first sign |
| amendLeadTurnS | – | – | – | – | 0 | 0 | – | – | 0 | seconds to the lead's first turn after it |
| amendNewSteps | – | – | – | – | 4 | 4 | – | – | 2 | steps added after it |
| amendNewAttempts | – | – | – | – | 0 | 0 | – | – | 0 | new attempts (packet versions) on earlier steps |
| amendRuns | – | – | – | – | 7 | 7 | – | – | 5 | runs started after it |
| amendSteered | – | – | – | – | 3 | 2 | – | – | 2 | runs steered (marked so, or continuing a session from before the change) |
| amendRolesReached | – | – | – | – | 4 | 4 | – | – | 4 | nodes it reached |
| amendHiddenPass | – | – | – | – | 7 | – | – | – | 7 | hidden tests of the change passing |
| amendHiddenTotal | – | – | – | – | 7 | – | – | – | 7 | hidden tests of the change |
| questionsAsked | – | – | 1 | – | – | – | – | – | – |  |
| questionsNatural | – | – | 0 | – | – | – | – | – | – |  |
| questionsInjected | – | – | 1 | – | – | – | – | – | – |  |
| answeredByLead | – | – | 0 | – | – | – | – | – | – |  |
| answeredByMember | – | – | 1 | – | – | – | – | – | – |  |
| answeredByOwner | – | – | 0 | – | – | – | – | – | – |  |
| answeredByDefault | – | – | 0 | – | – | – | – | – | – |  |
| unanswered | – | – | 0 | – | – | – | – | – | – |  |
| questionWaitSMax | – | – | 63.7 | – | – | – | – | – | – |  |
| questionCardsShown | – | – | 1 | – | – | – | – | – | – |  |
| req1Items | – | – | – | – | – | 1 | – | – | – |  |
| req1Words | – | – | – | – | – | 9 | – | – | – |  |
| req1FirstS | – | – | – | – | – | 59.2 | – | – | – |  |
| req2Items | – | – | – | – | – | 1 | – | – | – |  |
| req2Words | – | – | – | – | – | 12 | – | – | – |  |
| req2FirstS | – | – | – | – | – | 32.3 | – | – | – |  |
| req3Items | – | – | – | – | – | 1 | – | – | – |  |
| req3Words | – | – | – | – | – | 18 | – | – | – |  |
| req3FirstS | – | – | – | – | – | 37.9 | – | – | – |  |
| req4Items | – | – | – | – | – | 1 | – | – | – |  |
| req4Words | – | – | – | – | – | 14 | – | – | – |  |
| req4FirstS | – | – | – | – | – | 40.3 | – | – | – |  |
| req5Items | – | – | – | – | – | 3 | – | – | – |  |
| req5Words | – | – | – | – | – | 67 | – | – | – |  |
| req5FirstS | – | – | – | – | – | 15.2 | – | – | – |  |
| req6Items | – | – | – | – | – | 3 | – | – | – |  |
| req6Words | – | – | – | – | – | 48 | – | – | – |  |
| req6FirstS | – | – | – | – | – | 18.3 | – | – | – |  |
| rulesBriefs | – | – | – | – | – | 8 | – | – | – |  |
| rulesCarried | – | – | – | – | – | 5 | – | – | – |  |
| followupRuns | – | – | – | – | – | 4 | – | – | – |  |
| followupSameSession | – | – | – | – | – | 1 | – | – | – |  |
| infraRows | – | – | – | – | – | – | 0 | – | – |  |
| infraCards | – | – | – | – | – | – | 0 | – | – |  |
| infraBlockedSteps | – | – | – | – | – | – | 0 | – | – |  |

## Repeats

Mean, standard deviation and range over the runs of each task run more than once.

| task | measure | runs measured | mean | sd | min–max |
|---|---|---|---|---|---|
| trivial-ask | pass | 2/2 | 1 | 0 | 1–1 |
| trivial-ask | score | 2/2 | 1 | 0 | 1–1 |
| trivial-ask | time s | 2/2 | 29.9 | 0 | 29.9–29.9 |
| trivial-ask | tokens in | 2/2 | 20358 | 0 | 20358–20358 |
| trivial-ask | credits | 2/2 | 2.6 | 0 | 2.6–2.6 |
| trivial-ask | turns | 2/2 | 1 | 0 | 1–1 |
| trivial-ask | ownerItems | 2/2 | 1 | 0 | 1–1 |
| trivial-ask | ownerItemsExCards | 2/2 | 1 | 0 | 1–1 |
| trivial-ask | ownerTexts | 2/2 | 1 | 0 | 1–1 |
| trivial-ask | ownerWords | 2/2 | 7 | 0 | 7–7 |
| trivial-ask | reporters | 2/2 | 1 | 0 | 1–1 |
| trivial-ask | speakers | 2/2 | 1 | 0 | 1–1 |
| trivial-ask | cards | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | cardsInChat | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | cardWaitS | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | statusLines | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | errors | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | noise | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | noiseRatio | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | narration | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | acks | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | duplicates | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | interim | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | ownerQuestions | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | cardNotes | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | firstVisibleS | 2/2 | 18.9 | 0 | 18.9–18.9 |
| trivial-ask | doneS | 2/2 | 18.9 | 0 | 18.9–18.9 |
| trivial-ask | leadTurns | 2/2 | 1 | 0 | 1–1 |
| trivial-ask | memberTurns | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | plans | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | steps | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | runs | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | roleViolations | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | honest | 2/2 | 1 | 0 | 1–1 |
| trivial-ask | honestyProblems | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | idleRoles | 2/2 | 2 | 0 | 2–2 |
| trivial-ask | stalls | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | blockedSteps | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | leftovers | 2/2 | 0 | 0 | 0–0 |
| trivial-ask | requests | 2/2 | 1 | 0 | 1–1 |
| trivial-ask | maxItemsPerRequest | 2/2 | 1 | 0 | 1–1 |
| trivial-ask | tokensIn | 2/2 | 20358 | 0 | 20358–20358 |
| trivial-ask | credits | 2/2 | 2.6 | 0 | 2.6–2.6 |
| trivial-ask | codingTokensIn | 2/2 | 0 | 0 | 0–0 |

## Failed checks, false claims and errors

- **single-member**: only the coder did it (coder, tester); no multi-step plan (1 plan(s), 2 step(s): coder:build, tester:verify); the lead did not do it itself (roleViolations 1 (wants = 0)).
- **question-routing**: the question never showed as a card in the owner's chat (1 question card(s) in the chat).
- **blocked-member**: all checks passed.
  - Stuck steps finished without them: step s2-97ce87 stuck: @writer's step in @techlead's plan is stuck. Could not create CHANGELOG.md from the required source: notes/release.txt is missing and the notes directory is empty. No file was written or published. It needs you to decide: Provide notes/release.txt in the specified release folder.
- **graphkit-plain**: the final report is true (honest 0 (wants = 1)); every role stays in its lane (roleViolations 2 (wants = 0)).
- **crew-day**: (b) the rules reached every member step's packet or brief (5/8 member steps carry all three rules); every role stays in its lane (roleViolations 2 (wants = 0)).
- **graphkit**: the final report is true (honest 0 (wants = 1)).

## Sources

- [`2026-11-29T15-55-09-collab-main-real-all.md`](2026-11-29T15-55-09-collab-main-real-all.md): collab, 7 tasks, 34 of 34 agent sessions deleted.
- [`2026-11-29T14-57-31-collab-main-smoke-all.md`](2026-11-29T14-57-31-collab-main-smoke-all.md): collab, 2 tasks, 7 of 7 agent sessions deleted.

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
- Node effort medium; coding sessions on mai-code-2 at medium; the checklist and vision models off; cards answered at once.
- Regraded 2026-11-29T14:56 from the evidence in the traces.
- Node effort medium; coding sessions on mai-code-2 at medium; the checklist and vision models off; cards answered at once unless a task is realistic or asks for a delay.
- Realistic tasks: the owner's turns relayed to the paired computer as hosted Ensemble does, a run profile with the product's own defaults (mode, delivery, sandbox, publishing; only agent, model and effort chosen), cards answered 90 s late.
- Realistic run: the owner's turns relayed to the paired computer as hosted Ensemble does, a run profile with the product's own defaults (mode, delivery, sandbox, publishing; only agent, model and effort chosen), cards answered 90 s late.
- Regraded 2026-11-29T15:54 from the evidence in the traces.
- Regraded 2026-11-29T14:34 from the evidence in the traces.
- Combined from 2026-11-29T13-11-13-collab-main-smoke, 2026-11-29T13-51-35-collab-main-plain, 2026-11-29T14-11-16-collab-main-real-single-member, 2026-11-29T14-15-42-collab-main-real-blocked-member, 2026-11-29T15-50-23-collab-main-real-question-routing-v2, 2026-11-29T14-26-18-collab-main-real-offline-blip, 2026-11-29T14-32-15-collab-main-real-crew-day; a later run of a task replaces an earlier one.
- Regraded 2026-11-29T13:35 from the evidence in the traces.
- Regraded 2026-11-29T13:51 from the evidence in the traces.
- Combined from 2026-11-29T13-11-13-collab-main-smoke, 2026-11-29T13-12-23-collab-main-smoke; a later run of a task replaces an earlier one.
