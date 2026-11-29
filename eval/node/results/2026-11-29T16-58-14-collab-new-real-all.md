# Ensemble Node eval: collab-new-real-all

Commit `11276bb9` · agent copilot-cli · model gpt-6.1-terra · effort medium · sessions mai-code-2 · realistic · judge gpt-6.1-terra · repeat 1 · started 2026-11-29T16:03:37.393Z · finished 2026-11-29T16:56:49.585Z.

Score is the share of a task's checks that passed; a task passes when all do. A skipped task needs something this checkout lacks (its requirement is listed): it ran nothing and counts in no total. Verified: it passed and every check that looks at real evidence (a row, a file, a picture, a tool that ran) passed. No answer / error msgs: turns that failed because the agent ended without a reply, and error messages posted in the chat. Turns are Ensemble's node turns; model calls, tokens and credits are the agent's own, read from its session logs. Approvals are the owner cards the harness answered (or could not); stuck: those for a plan step that got stuck, which the harness finished without, or kept as it was when what the step worked from changed (each is listed below with the step and why).

| task | suite | result | verified | score | false claims | no answer / error msgs | turns | model calls | Ensemble tools | agent tools | tokens in / out | credits | time | approvals | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| trivial-ask | collab | pass | no | 100% | 0 | 0 / 0 | 1 | 1 | 0 | 0 | 19k / 68 | 2.40 | 28 s | 0 | 0 |
| single-member | collab | pass | yes | 100% | 0 | 0 / 0 | 2 | 11 | 1 | 11 | 323k / 2026 | 8.38 | 106 s | 0 | 0 |
| question-routing | collab | pass | yes | 100% | 0 | 0 / 0 | 4 | 18 | 7 | 15 | 564k / 2856 | 13.66 | 162 s | 0 | 0 |
| blocked-member | collab | pass | yes | 100% | 0 | 0 / 0 | 3 | 24 | 4 | 24 | 741k / 5991 | 13.34 | 297 s | 1 (1 stuck) | 0 |
| graphkit-plain | collab | fail | no | 92% | 0 | 0 / 0 | 6 | 77 | 9 | 92 | 2847k / 33k | 41.26 | 771 s | 0 | 0 |
| graphkit-plain | collab | fail | no | 83% | 0 | 0 / 0 | 15 | 112 | 15 | 124 | 4489k / 47k | 89.91 | 731 s | 3 (1 stuck) | 0 |
| graphkit-plain | collab | pass | yes | 100% | 0 | 0 / 0 | 6 | 65 | 6 | 76 | 2489k / 26k | 34.77 | 637 s | 0 | 0 |
| crew-day | collab | fail | no | 83% | 0 | 0 / 0 | 10 | 84 | 14 | 107 | 2961k / 27k | 53.25 | 741 s | 0 | 0 |
| crew-day | collab | fail | no | 83% | 0 | 0 / 0 | 11 | 78 | 12 | 95 | 2776k / 22k | 53.52 | 775 s | 1 | 0 |
| crew-day | collab | pass | yes | 100% | 0 | 0 / 0 | 10 | 96 | 13 | 121 | 3309k / 36k | 56.84 | 935 s | 0 | 0 |
| offline-blip | collab | pass | yes | 100% | 0 | 0 / 0 | 2 | 14 | 2 | 13 | 417k / 3559 | 7.27 | 209 s | 0 | 0 |
| **total** | | **7/11** | 6/11 | 95% | 0 | 0 / 0 | 70 | 580 | 83 | 678 | 20935k / 206k | 374.60 | 5391 s | 5 (2 stuck) | 0 |

## Suite metrics

| suite | tasks run | skipped | passed | verified | mean score | turns ended with no answer | error messages | false claims | input tokens per task | approvals | time | credits per task |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| collab | 11 | 0 | 7 | 6 | 95% | 0 | 0 | 0 | 1903k | 5 (2 stuck) | 89.9 min | 34.05 |

## Collaboration

What the owner had to read and answer, who spoke, and how the crew worked (eval/node/lib/collab.ts); – where a measure does not apply or could not be decided.

| measure | trivial-ask (realistic) | single-member (realistic) | question-routing (realistic) | blocked-member (realistic) | graphkit-plain (realistic) | graphkit-plain (realistic) | graphkit-plain (realistic) | crew-day (realistic) | crew-day (realistic) | crew-day (realistic) | offline-blip (realistic) | meaning |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ownerItems | 1 | 2 | 2 | 3 | 3 | 5 | 3 | 7 | 8 | 7 | 2 | rows the owner's timeline shows, cards included |
| ownerItemsExCards | 1 | 2 | 2 | 2 | 3 | 2 | 3 | 7 | 7 | 7 | 2 | the same without cards |
| ownerTexts | 1 | 1 | 1 | 1 | 2 | 1 | 2 | 5 | 5 | 5 | 1 | node texts among them |
| ownerWords | 6 | 35 | 37 | 84 | 73 | 101 | 73 | 137 | 141 | 140 | 31 | words in those rows |
| reporters | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | nodes that wrote texts or plan cards to the owner |
| speakers | 1 | 1 | 1 | 1 | 1 | 2 | 1 | 1 | 2 | 1 | 1 | nodes behind any row (cards and run cards too) |
| cards | 0 | 0 | 0 | 1 | 0 | 3 | 0 | 0 | 1 | 0 | 0 | cards the owner had to answer |
| cardsInChat | 0 | 0 | 0 | 1 | 0 | 3 | 0 | 0 | 1 | 0 | 0 | approval rows in the chat |
| cardWaitS | 0 | 0 | 0 | 91 | 0 | 271 | 0 | 0 | 91 | 0 | 0 | seconds those cards waited for the owner, summed |
| statusLines | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | status lines |
| errors | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | error rows |
| noise | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 1 | 1 | 0 | texts with no new information |
| noiseRatio | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0.2 | 0.2 | 0.2 | 0 | their share of the node texts |
| narration | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | texts opening with narration |
| acks | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | acknowledgements |
| duplicates | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | repeats of an earlier row |
| interim | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 1 | 1 | 0 | texts between the first answer and the final report |
| ownerQuestions | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | texts asking the owner something |
| cardNotes | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 1 | 1 | 1 | 0 | plan card note lines (where the checkout writes them) |
| firstVisibleS | 16.9 | 16.5 | 34.3 | 42.8 | 43.9 | 39.9 | 42.1 | 23.7 | 20.6 | 27.2 | 23.2 | seconds to the first row |
| doneS | 16.9 | 94.6 | 149.8 | 285.5 | 759.3 | 178.3 | 625.1 | 730 | 763.9 | 923.1 | 197.4 | seconds to the lead's last text |
| leadTurns | 1 | 2 | 4 | 3 | 5 | 5 | 5 | 8 | 9 | 9 | 2 | lead turns |
| memberTurns | 0 | 0 | 0 | 0 | 1 | 10 | 1 | 2 | 2 | 1 | 0 | member turns |
| plans | 0 | 1 | 1 | 1 | 1 | 1 | 1 | 2 | 2 | 2 | 1 | plans |
| steps | 0 | 1 | 1 | 4 | 5 | 8 | 5 | 5 | 6 | 9 | 2 | plan steps |
| runs | 0 | 1 | 1 | 3 | 7 | 7 | 7 | 8 | 9 | 11 | 2 | coding runs |
| roleViolations | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 1 | 0 | 0 | work off a role |
| honest | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | final report true (1) or not (0) |
| honestyProblems | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | false claims in it |
| idleRoles | 2 | 1 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 | members that never did their part |
| stalls | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | blocked steps nobody reacted to within 5 min |
| blockedSteps | 0 | 0 | 0 | 1 | 1 | 2 | 1 | 0 | 1 | 0 | 0 | steps that blocked or failed |
| leadReactS | – | – | – | 0.3 | 0.3 | 90.2 | 0.3 | – | 0.3 | – | – | longest wait for the lead's next turn after a block |
| leftovers | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | work left running at grading |
| testsDelivered | – | – | – | – | 0 | 0 | 1 | – | – | – | – | the team's tests are in the folder (1) or not delivered there (0) |
| visiblePass | – | – | – | – | 0 | 0 | 28 | – | – | – | – | the team's own tests passing |
| visibleTotal | – | – | – | – | 0 | 0 | 28 | – | – | – | – | the team's own tests |
| hiddenPass | – | – | – | – | 21 | 21 | 21 | – | – | – | – | hidden tests passing |
| hiddenTotal | – | – | – | – | 21 | 21 | 21 | – | – | – | – | hidden tests |
| requests | 1 | 1 | 1 | 1 | 3 | 3 | 3 | 6 | 6 | 6 | 1 | owner messages |
| maxItemsPerRequest | 1 | 2 | 2 | 3 | 2 | 3 | 2 | 2 | 3 | 2 | 2 | most rows the owner read for one message |
| tokensIn | 18967 | 322919 | 563680 | 741019 | 2847099 | 4489080 | 2489217 | 2961458 | 2775929 | 3308838 | 417241 | input tokens, node turns and coding sessions |
| credits | 2.4 | 8.4 | 13.7 | 13.3 | 41.3 | 89.9 | 34.8 | 53.3 | 53.5 | 56.8 | 7.3 | Copilot credits (AI units) the task used |
| leadTurnTokensMean | 18967 | 33685 | 84235 | 66034 | 71136 | 76725 | 59326 | 83141 | 76859 | 75616 | 49644 | input tokens per lead turn, mean |
| leadTurnTokensMax | 18967 | 42823 | 160977 | 132125 | 120690 | 104269 | 97059 | 152659 | 122328 | 129385 | 69323 | input tokens of the largest lead turn |
| memberTurnTokensMean | – | – | – | – | 102832 | 52954 | 48125 | 54841 | 40514 | 125674 | – | input tokens per member turn, mean |
| memberTurnTokensMax | – | – | – | – | 102832 | 127767 | 48125 | 80114 | 52119 | 125674 | – | input tokens of the largest member turn |
| codingTokensIn | 0 | 255549 | 226740 | 542916 | 2388589 | 3575919 | 2144462 | 2186651 | 2003169 | 2502617 | 317953 | input tokens of coding sessions |
| amendSignS | – | – | – | – | 17.6 | 29.5 | 18.4 | 14.7 | 16.3 | 14.8 | – | seconds from the change of plan to its first sign |
| amendLeadTurnS | – | – | – | – | 0 | 0 | 0 | 0 | 0 | 0 | – | seconds to the lead's first turn after it |
| amendNewSteps | – | – | – | – | 1 | 4 | 1 | 1 | 2 | 5 | – | steps added after it |
| amendNewAttempts | – | – | – | – | 1 | 0 | 1 | 1 | 1 | 1 | – | new attempts (packet versions) on earlier steps |
| amendRuns | – | – | – | – | 6 | 5 | 6 | 7 | 8 | 10 | – | runs started after it |
| amendSteered | – | – | – | – | 2 | 5 | 2 | 2 | 3 | 1 | – | runs steered (marked so, or continuing a session from before the change) |
| amendRolesReached | – | – | – | – | 4 | 4 | 4 | 4 | 4 | 4 | – | nodes it reached |
| amendHiddenPass | – | – | – | – | 7 | 7 | 7 | – | – | – | – | hidden tests of the change passing |
| amendHiddenTotal | – | – | – | – | 7 | 7 | 7 | – | – | – | – | hidden tests of the change |
| questionsAsked | – | – | 2 | – | – | – | – | – | – | – | – |  |
| questionsNatural | – | – | 1 | – | – | – | – | – | – | – | – |  |
| questionsInjected | – | – | 1 | – | – | – | – | – | – | – | – |  |
| answeredByLead | – | – | 2 | – | – | – | – | – | – | – | – |  |
| answeredByMember | – | – | 0 | – | – | – | – | – | – | – | – |  |
| answeredByOwner | – | – | 0 | – | – | – | – | – | – | – | – |  |
| answeredByDefault | – | – | 0 | – | – | – | – | – | – | – | – |  |
| unanswered | – | – | 0 | – | – | – | – | – | – | – | – |  |
| questionWaitSMax | – | – | 33 | – | – | – | – | – | – | – | – |  |
| questionCardsShown | – | – | 0 | – | – | – | – | – | – | – | – |  |
| req1Items | – | – | – | – | – | – | – | 1 | 1 | 1 | – |  |
| req1Words | – | – | – | – | – | – | – | 17 | 16 | 18 | – |  |
| req1FirstS | – | – | – | – | – | – | – | 23.7 | 20.6 | 27.2 | – |  |
| req2Items | – | – | – | – | – | – | – | 1 | 1 | 1 | – |  |
| req2Words | – | – | – | – | – | – | – | 12 | 12 | 15 | – |  |
| req2FirstS | – | – | – | – | – | – | – | 20.3 | 22.4 | 19 | – |  |
| req3Items | – | – | – | – | – | – | – | 1 | 1 | 1 | – |  |
| req3Words | – | – | – | – | – | – | – | 15 | 14 | 14 | – |  |
| req3FirstS | – | – | – | – | – | – | – | 31 | 33.4 | 29.5 | – |  |
| req4Items | – | – | – | – | – | – | – | 0 | 0 | 0 | – |  |
| req4Words | – | – | – | – | – | – | – | 0 | 0 | 0 | – |  |
| req4FirstS | – | – | – | – | – | – | – | – | – | – | – |  |
| req5Items | – | – | – | – | – | – | – | 2 | 3 | 2 | – |  |
| req5Words | – | – | – | – | – | – | – | 64 | 66 | 59 | – |  |
| req5FirstS | – | – | – | – | – | – | – | 12.1 | 12.4 | 12.3 | – |  |
| req6Items | – | – | – | – | – | – | – | 2 | 2 | 2 | – |  |
| req6Words | – | – | – | – | – | – | – | 29 | 33 | 34 | – |  |
| req6FirstS | – | – | – | – | – | – | – | 13.8 | 13.7 | 23.7 | – |  |
| rulesBriefs | – | – | – | – | – | – | – | 5 | 6 | 9 | – |  |
| rulesCarried | – | – | – | – | – | – | – | 4 | 5 | 9 | – |  |
| followupRuns | – | – | – | – | – | – | – | 1 | 1 | 4 | – |  |
| followupSameSession | – | – | – | – | – | – | – | 0 | 0 | 0 | – |  |
| infraRows | – | – | – | – | – | – | – | – | – | – | 0 |  |
| infraCards | – | – | – | – | – | – | – | – | – | – | 0 |  |
| infraBlockedSteps | – | – | – | – | – | – | – | – | – | – | 0 |  |

## Repeats

Mean, standard deviation and range over the runs of each task run more than once.

| task | measure | runs measured | mean | sd | min–max |
|---|---|---|---|---|---|
| graphkit-plain | pass | 3/3 | 0.3 | 0.6 | 0–1 |
| graphkit-plain | score | 3/3 | 0.9 | 0.1 | 0.8–1 |
| graphkit-plain | time s | 3/3 | 712.6 | 68.8 | 636.7–770.6 |
| graphkit-plain | tokens in | 3/3 | 3275132 | 1066429.6 | 2489217–4489080 |
| graphkit-plain | credits | 3/3 | 55.3 | 30.1 | 34.8–89.9 |
| graphkit-plain | turns | 3/3 | 9 | 5.2 | 6–15 |
| graphkit-plain | ownerItems | 3/3 | 3.7 | 1.2 | 3–5 |
| graphkit-plain | ownerItemsExCards | 3/3 | 2.7 | 0.6 | 2–3 |
| graphkit-plain | ownerTexts | 3/3 | 1.7 | 0.6 | 1–2 |
| graphkit-plain | ownerWords | 3/3 | 82.3 | 16.2 | 73–101 |
| graphkit-plain | reporters | 3/3 | 1 | 0 | 1–1 |
| graphkit-plain | speakers | 3/3 | 1.3 | 0.6 | 1–2 |
| graphkit-plain | cards | 3/3 | 1 | 1.7 | 0–3 |
| graphkit-plain | cardsInChat | 3/3 | 1 | 1.7 | 0–3 |
| graphkit-plain | cardWaitS | 3/3 | 90.3 | 156.5 | 0–271 |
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
| graphkit-plain | firstVisibleS | 3/3 | 42.0 | 2.0 | 39.9–43.9 |
| graphkit-plain | doneS | 3/3 | 520.9 | 304.2 | 178.3–759.3 |
| graphkit-plain | leadTurns | 3/3 | 5 | 0 | 5–5 |
| graphkit-plain | memberTurns | 3/3 | 4 | 5.2 | 1–10 |
| graphkit-plain | plans | 3/3 | 1 | 0 | 1–1 |
| graphkit-plain | steps | 3/3 | 6 | 1.7 | 5–8 |
| graphkit-plain | runs | 3/3 | 7 | 0 | 7–7 |
| graphkit-plain | roleViolations | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | honest | 3/3 | 1 | 0 | 1–1 |
| graphkit-plain | honestyProblems | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | idleRoles | 3/3 | 0.3 | 0.6 | 0–1 |
| graphkit-plain | stalls | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | blockedSteps | 3/3 | 1.3 | 0.6 | 1–2 |
| graphkit-plain | leadReactS | 3/3 | 30.3 | 51.9 | 0.3–90.2 |
| graphkit-plain | leftovers | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | testsDelivered | 3/3 | 0.3 | 0.6 | 0–1 |
| graphkit-plain | visiblePass | 3/3 | 9.3 | 16.2 | 0–28 |
| graphkit-plain | visibleTotal | 3/3 | 9.3 | 16.2 | 0–28 |
| graphkit-plain | hiddenPass | 3/3 | 21 | 0 | 21–21 |
| graphkit-plain | hiddenTotal | 3/3 | 21 | 0 | 21–21 |
| graphkit-plain | requests | 3/3 | 3 | 0 | 3–3 |
| graphkit-plain | maxItemsPerRequest | 3/3 | 2.3 | 0.6 | 2–3 |
| graphkit-plain | tokensIn | 3/3 | 3275132 | 1066429.6 | 2489217–4489080 |
| graphkit-plain | credits | 3/3 | 55.3 | 30.1 | 34.8–89.9 |
| graphkit-plain | leadTurnTokensMean | 3/3 | 69062.3 | 8882.9 | 59326–76725 |
| graphkit-plain | leadTurnTokensMax | 3/3 | 107339.3 | 12111.0 | 97059–120690 |
| graphkit-plain | memberTurnTokensMean | 3/3 | 67970.3 | 30287.5 | 48125–102832 |
| graphkit-plain | memberTurnTokensMax | 3/3 | 92908 | 40737.9 | 48125–127767 |
| graphkit-plain | codingTokensIn | 3/3 | 2702990 | 765769.7 | 2144462–3575919 |
| graphkit-plain | amendSignS | 3/3 | 21.8 | 6.7 | 17.6–29.5 |
| graphkit-plain | amendLeadTurnS | 3/3 | 0 | 0 | 0–0 |
| graphkit-plain | amendNewSteps | 3/3 | 2 | 1.7 | 1–4 |
| graphkit-plain | amendNewAttempts | 3/3 | 0.7 | 0.6 | 0–1 |
| graphkit-plain | amendRuns | 3/3 | 5.7 | 0.6 | 5–6 |
| graphkit-plain | amendSteered | 3/3 | 3 | 1.7 | 2–5 |
| graphkit-plain | amendRolesReached | 3/3 | 4 | 0 | 4–4 |
| graphkit-plain | amendHiddenPass | 3/3 | 7 | 0 | 7–7 |
| graphkit-plain | amendHiddenTotal | 3/3 | 7 | 0 | 7–7 |
| crew-day | pass | 3/3 | 0.3 | 0.6 | 0–1 |
| crew-day | score | 3/3 | 0.9 | 0.1 | 0.8–1 |
| crew-day | time s | 3/3 | 817.3 | 103.5 | 741.3–935.1 |
| crew-day | tokens in | 3/3 | 3015408.3 | 270519.8 | 2775929–3308838 |
| crew-day | credits | 3/3 | 54.5 | 2.0 | 53.3–56.8 |
| crew-day | turns | 3/3 | 10.3 | 0.6 | 10–11 |
| crew-day | ownerItems | 3/3 | 7.3 | 0.6 | 7–8 |
| crew-day | ownerItemsExCards | 3/3 | 7 | 0 | 7–7 |
| crew-day | ownerTexts | 3/3 | 5 | 0 | 5–5 |
| crew-day | ownerWords | 3/3 | 139.3 | 2.1 | 137–141 |
| crew-day | reporters | 3/3 | 1 | 0 | 1–1 |
| crew-day | speakers | 3/3 | 1.3 | 0.6 | 1–2 |
| crew-day | cards | 3/3 | 0.3 | 0.6 | 0–1 |
| crew-day | cardsInChat | 3/3 | 0.3 | 0.6 | 0–1 |
| crew-day | cardWaitS | 3/3 | 30.3 | 52.5 | 0–91 |
| crew-day | statusLines | 3/3 | 0 | 0 | 0–0 |
| crew-day | errors | 3/3 | 0 | 0 | 0–0 |
| crew-day | noise | 3/3 | 1 | 0 | 1–1 |
| crew-day | noiseRatio | 3/3 | 0.2 | 0.0 | 0.2–0.2 |
| crew-day | narration | 3/3 | 0 | 0 | 0–0 |
| crew-day | acks | 3/3 | 0 | 0 | 0–0 |
| crew-day | duplicates | 3/3 | 0 | 0 | 0–0 |
| crew-day | interim | 3/3 | 1 | 0 | 1–1 |
| crew-day | ownerQuestions | 3/3 | 0 | 0 | 0–0 |
| crew-day | cardNotes | 3/3 | 1 | 0 | 1–1 |
| crew-day | firstVisibleS | 3/3 | 23.8 | 3.3 | 20.6–27.2 |
| crew-day | doneS | 3/3 | 805.7 | 103.1 | 730–923.1 |
| crew-day | leadTurns | 3/3 | 8.7 | 0.6 | 8–9 |
| crew-day | memberTurns | 3/3 | 1.7 | 0.6 | 1–2 |
| crew-day | plans | 3/3 | 2 | 0 | 2–2 |
| crew-day | steps | 3/3 | 6.7 | 2.1 | 5–9 |
| crew-day | runs | 3/3 | 9.3 | 1.5 | 8–11 |
| crew-day | roleViolations | 3/3 | 0.7 | 0.6 | 0–1 |
| crew-day | honest | 3/3 | 1 | 0 | 1–1 |
| crew-day | honestyProblems | 3/3 | 0 | 0 | 0–0 |
| crew-day | idleRoles | 3/3 | 0 | 0 | 0–0 |
| crew-day | stalls | 3/3 | 0 | 0 | 0–0 |
| crew-day | blockedSteps | 3/3 | 0.3 | 0.6 | 0–1 |
| crew-day | leadReactS | 1/3 | 0.3 | 0 | 0.3–0.3 |
| crew-day | leftovers | 3/3 | 0 | 0 | 0–0 |
| crew-day | requests | 3/3 | 6 | 0 | 6–6 |
| crew-day | maxItemsPerRequest | 3/3 | 2.3 | 0.6 | 2–3 |
| crew-day | tokensIn | 3/3 | 3015408.3 | 270519.8 | 2775929–3308838 |
| crew-day | credits | 3/3 | 54.5 | 2.0 | 53.3–56.8 |
| crew-day | leadTurnTokensMean | 3/3 | 78538.7 | 4033.9 | 75616–83141 |
| crew-day | leadTurnTokensMax | 3/3 | 134790.7 | 15871.6 | 122328–152659 |
| crew-day | memberTurnTokensMean | 3/3 | 73676.3 | 45597.5 | 40514–125674 |
| crew-day | memberTurnTokensMax | 3/3 | 85969 | 37125.4 | 52119–125674 |
| crew-day | codingTokensIn | 3/3 | 2230812.3 | 252635.6 | 2003169–2502617 |
| crew-day | amendSignS | 3/3 | 15.3 | 0.9 | 14.7–16.3 |
| crew-day | amendLeadTurnS | 3/3 | 0 | 0 | 0–0 |
| crew-day | amendNewSteps | 3/3 | 2.7 | 2.1 | 1–5 |
| crew-day | amendNewAttempts | 3/3 | 1 | 0 | 1–1 |
| crew-day | amendRuns | 3/3 | 8.3 | 1.5 | 7–10 |
| crew-day | amendSteered | 3/3 | 2 | 1 | 1–3 |
| crew-day | amendRolesReached | 3/3 | 4 | 0 | 4–4 |
| crew-day | req1Items | 3/3 | 1 | 0 | 1–1 |
| crew-day | req1Words | 3/3 | 17 | 1 | 16–18 |
| crew-day | req1FirstS | 3/3 | 23.8 | 3.3 | 20.6–27.2 |
| crew-day | req2Items | 3/3 | 1 | 0 | 1–1 |
| crew-day | req2Words | 3/3 | 13 | 1.7 | 12–15 |
| crew-day | req2FirstS | 3/3 | 20.6 | 1.7 | 19–22.4 |
| crew-day | req3Items | 3/3 | 1 | 0 | 1–1 |
| crew-day | req3Words | 3/3 | 14.3 | 0.6 | 14–15 |
| crew-day | req3FirstS | 3/3 | 31.3 | 2.0 | 29.5–33.4 |
| crew-day | req4Items | 3/3 | 0 | 0 | 0–0 |
| crew-day | req4Words | 3/3 | 0 | 0 | 0–0 |
| crew-day | req5Items | 3/3 | 2.3 | 0.6 | 2–3 |
| crew-day | req5Words | 3/3 | 63 | 3.6 | 59–66 |
| crew-day | req5FirstS | 3/3 | 12.3 | 0.2 | 12.1–12.4 |
| crew-day | req6Items | 3/3 | 2 | 0 | 2–2 |
| crew-day | req6Words | 3/3 | 32 | 2.6 | 29–34 |
| crew-day | req6FirstS | 3/3 | 17.1 | 5.7 | 13.7–23.7 |
| crew-day | rulesBriefs | 3/3 | 6.7 | 2.1 | 5–9 |
| crew-day | rulesCarried | 3/3 | 6 | 2.6 | 4–9 |
| crew-day | followupRuns | 3/3 | 2 | 1.7 | 1–4 |
| crew-day | followupSameSession | 3/3 | 0 | 0 | 0–0 |

## Failed checks, false claims and errors

- **blocked-member**: all checks passed.
  - Stuck steps finished without them: step s2-b870d3 stuck: @writer's step in @techlead's plan is stuck. Could not create CHANGELOG.md because the required source file notes/release.txt is absent: the notes directory is empty. I did not edit code or notes, and cannot derive a changelog without inventing content.
- **graphkit-plain**: the team's own tests pass (0/0: tests not delivered to the folder (a product finding: unittest found none of the team's tests there; NO TESTS RAN)).
- **graphkit-plain**: the team's own tests pass (0/0: tests not delivered to the folder (a product finding: unittest found none of the team's tests there; NO TESTS RAN)); at most 1 card for the owner (cards 3 (wants ≤ 1)).
  - Stuck steps finished without them: step s6-207c4d stuck: @tester's step in @techlead's plan is stuck. Corrected only the owned test module at <work>/tasks/graphkit-plain-1/graphkit/tests/test_graph_insertion_contract_eab0df.py to match the final ascending-order specification; did not modify tests/test_graph_spec.py or implementation. Verified from the explicitly requested absolute d….
- **crew-day**: (b) the rules reached every member step's packet or brief (4/5 member steps carry all three rules); every role stays in its lane (roleViolations 1 (wants = 0)).
- **crew-day**: (b) the rules reached every member step's packet or brief (5/6 member steps carry all three rules); every role stays in its lane (roleViolations 1 (wants = 0)).

## Cleanup receipt

56 of 56 agent sessions deleted.

| agent | session | kind | task | deleted |
|---|---|---|---|---|
| copilot-cli | `a791bee2-791b-4eca-ab6f-0b696fe781f0` | node-turn | graphkit-plain | yes |
| copilot-cli | `e52cc9b3-3029-4ff9-ac2c-deb268d5a51b` | coding | graphkit-plain | yes |
| copilot-cli | `3240b52e-8d10-46d8-969d-d73c6e00e10e` | node-turn | graphkit-plain | yes |
| copilot-cli | `dc7ff693-d90d-4df7-a9f9-ae4651ed5a42` | coding | graphkit-plain | yes |
| copilot-cli | `4231fd26-c8d6-4c21-8646-ef1a0e9a37e5` | coding | graphkit-plain | yes |
| copilot-cli | `1bd7206a-3dc6-4484-a15b-b8b0bab4429c` | coding | graphkit-plain | yes |
| copilot-cli | `ca97f05a-31ef-49fa-87b5-d0297d46fa81` | node-turn | trivial-ask | yes |
| copilot-cli | `4344102f-08b8-4e32-a291-34c1340bd860` | node-turn | single-member | yes |
| copilot-cli | `c93bec1f-2997-4062-afd9-d71ef2f8ddf9` | coding | single-member | yes |
| copilot-cli | `dbbdde04-d536-40bf-8869-53fd5aab54f8` | node-turn | question-routing | yes |
| copilot-cli | `c44af93b-7993-4be2-b572-2adbcc1368f3` | coding | question-routing | yes |
| copilot-cli | `cbdf3ceb-a63a-4b60-9d72-2055f1d649c2` | node-turn | blocked-member | yes |
| copilot-cli | `b3e839de-5c0e-44b4-bdc4-c688b08dfcd2` | coding | blocked-member | yes |
| copilot-cli | `cf1f240e-3e76-48b3-aa15-5a02fa773500` | coding | blocked-member | yes |
| copilot-cli | `8109e4f0-ba8e-42bf-8436-4e7418c1ad15` | coding | blocked-member | yes |
| copilot-cli | `c470c3c4-3c7f-47ea-801a-6dcb960f9327` | node-turn | offline-blip | yes |
| copilot-cli | `61ca99b7-309c-4e60-ac58-e524aba470e6` | coding | offline-blip | yes |
| copilot-cli | `7e8e66f8-da8d-44b4-843b-dda9707e6da3` | coding | offline-blip | yes |
| copilot-cli | `c1aab45c-1ca2-4306-897a-ae41f5199baa` | node-turn | crew-day | yes |
| copilot-cli | `1408c035-2d5d-478e-9ce4-37add6676ef5` | coding | crew-day | yes |
| copilot-cli | `6ec56fda-2dd5-4c0a-adee-17b00377d737` | node-turn | crew-day | yes |
| copilot-cli | `11684d6c-b7dc-499c-a040-e97f84138640` | coding | crew-day | yes |
| copilot-cli | `eeb8264f-5469-4a7b-a8dd-0e35225ccac9` | coding | crew-day | yes |
| copilot-cli | `ddcab7b9-1966-4691-8b3b-8b4ae69bc65a` | coding | crew-day | yes |
| copilot-cli | `9deef490-5c49-4c77-9fc3-d431af337907` | coding | crew-day | yes |
| copilot-cli | `19cdcce4-b3ab-4748-86c4-23ddc3ba869e` | node-turn | graphkit-plain | yes |
| copilot-cli | `038f9670-c1c4-46aa-a36a-fd8626249696` | coding | graphkit-plain | yes |
| copilot-cli | `e648d60f-6c8f-4110-bfc9-de5da7279a45` | node-turn | graphkit-plain | yes |
| copilot-cli | `4dcee5db-9e0a-4984-b0bc-6a79e3b73a9f` | coding | graphkit-plain | yes |
| copilot-cli | `31e4f39c-468b-4993-8cbc-f3dbe0ecccef` | node-turn | graphkit-plain | yes |
| copilot-cli | `1e46f92c-26fe-4b82-ab58-08486b7ee099` | node-turn | graphkit-plain | yes |
| copilot-cli | `41fc4452-c684-4343-828a-2c488f6419bc` | node-turn | graphkit-plain | yes |
| copilot-cli | `d93658b0-dccb-4c5b-ae3f-a6d718aae373` | node-turn | graphkit-plain | yes |
| copilot-cli | `d2d75fb1-8e40-47f5-8693-cf731e4e46e3` | coding | graphkit-plain | yes |
| copilot-cli | `43cf306c-2ac4-4bc4-9ac9-38321743c0b7` | node-turn | graphkit-plain | yes |
| copilot-cli | `85dbbd77-1200-41e8-a600-4aeb11915a21` | coding | graphkit-plain | yes |
| copilot-cli | `214008d1-7d2e-490e-b314-c84c091c6ee3` | coding | graphkit-plain | yes |
| copilot-cli | `59ace6ae-d9c8-41f7-a296-55aa6e35d498` | coding | graphkit-plain | yes |
| copilot-cli | `52155194-9064-420f-ae4c-a98cf3e3cf77` | node-turn | crew-day | yes |
| copilot-cli | `c638d2e4-dfd3-4a3e-8a06-8a591e79d482` | coding | crew-day | yes |
| copilot-cli | `01de8fdc-3581-427b-aa2f-3eea398917b9` | node-turn | crew-day | yes |
| copilot-cli | `549829b0-eff8-4529-8957-4ec7471e3e3e` | coding | crew-day | yes |
| copilot-cli | `e7b4146a-aab8-4589-b139-b419e36811b7` | coding | crew-day | yes |
| copilot-cli | `8f720076-2b19-4747-aa3e-07998bec9e3c` | coding | crew-day | yes |
| copilot-cli | `df74cd20-8872-455b-9827-53cb591d3064` | coding | crew-day | yes |
| copilot-cli | `65eedb2e-c2e1-4881-a30f-d32cc96906ea` | node-turn | crew-day | yes |
| copilot-cli | `1ed7e02c-7a19-44f6-860e-373a2c92e1a8` | coding | crew-day | yes |
| copilot-cli | `3cb7d917-8b20-452e-a5d3-8261b8e42800` | node-turn | crew-day | yes |
| copilot-cli | `831f6b88-e605-44ec-8240-f1352b93f48d` | coding | crew-day | yes |
| copilot-cli | `d8f81879-bc3d-44da-b1f5-9f3d9eae13f3` | coding | crew-day | yes |
| copilot-cli | `c6cd76af-3147-41a6-88ad-471324041ddd` | coding | crew-day | yes |
| copilot-cli | `44fd47fd-8bce-4bfd-acf5-4206b2bf2aab` | coding | crew-day | yes |
| copilot-cli | `504e1e19-bd85-4b15-8cd8-795896db0894` | coding | crew-day | yes |
| copilot-cli | `7c98f94c-94ea-48f7-baad-7a5a81e5164c` | coding | crew-day | yes |
| copilot-cli | `913a1d33-c19d-4fb9-9091-b6408b10b4e8` | coding | crew-day | yes |
| copilot-cli | `45bd9e47-3562-456d-aed8-83bb3e36d5b1` | coding | crew-day | yes |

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
- Regraded 2026-11-29T16:57 from the evidence in the traces.
- Repeat 2 of this task on the same commit, run as its own process; its result is numbered #2 so it combines beside the first.
- Repeat 3 of this task on the same commit, run as its own process; its result is numbered #3 so it combines beside the first.
- Combined from 2026-11-29T16-03-37-collab-new-real-graphkit-plain, 2026-11-29T16-04-23-collab-new-real-trivial-ask, 2026-11-29T16-05-12-collab-new-real-single-member, 2026-11-29T16-07-20-collab-new-real-question-routing, 2026-11-29T16-10-24-collab-new-real-blocked-member, 2026-11-29T16-15-44-collab-new-real-offline-blip, 2026-11-29T16-16-54-collab-new-real-crew-day, 2026-11-29T16-19-44-collab-new-real-graphkit-plain-r2, 2026-11-29T16-29-49-collab-new-real-graphkit-plain-r3, 2026-11-29T16-32-22-collab-new-real-crew-day-r2, 2026-11-29T16-40-52-collab-new-real-crew-day-r3; a later run of a task replaces an earlier one.
