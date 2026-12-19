# Monetization plan: AI features, usage and revenue for every profession

Written 15 December 2026, against Ensemble 0.9.21 on `main`. This folder answers one question for **every profession Ensemble targets**, old and new: *which AI features and functionality should Ensemble have for them, how is usage priced and limited, and how does that turn into revenue?* It builds on the capped plans in `../go-to-market/foundations/01-offers-and-pricing.md` §0 (Free, Plus $5, Pro $8, Team $15, India Firm pack ₹1,499) and keeps them. The profiles come from `../professions/`, `../go-to-market/` and `../new-profiles/`.

**Recommendation** marks my judgement. Facts about Ensemble come from the code, with file paths.

## Read in this order

| # | File | What's in it |
|---|---|---|
| 1 | `README.md` | The plan on one page, and three findings from the code that change the numbers |
| 2 | `01-ai-features-catalog.md` | Every AI feature, existing and proposed: what it does, what it costs to serve, how it's metered, which plan gets it, which professions value it |
| 3 | `02-usage-and-credits.md` | The usage system: credits per plan (global and India), what an action costs, top-ups, transcription minutes, model tiers, guardrails, and the code changes needed |
| 4 | `03-monetization-by-profession.md` | For each of 23 professions: the free hook, the moment they pay, the AI features they pay for, plan, add-ons, expected revenue per account, AI cost intensity |
| 5 | `04-revenue-model.md` | Revenue scenarios at months 6, 12 and 24; AI and hosting cost; gross margin; what moves the numbers |
| 6 | `05-build-order.md` | What to build, in which order, and which profession's revenue each step unlocks |
| 7 | `06-unit-economics-azure.md` | Added 19 December 2026. Cost to serve each plan on Microsoft Azure (hosting, database, storage, egress, AI, payment fees) against its price; gross and contribution margin; break-even accounts; a 24-month revenue and profit plan (conservative, base, optimistic); where today's $20 allowance and the lab licence lose money; every assumption |

## Three findings from the code

1. **Included AI is generous and has no plans behind it.** Every verified account gets **20,000 Ensemble credits a month** (`DEFAULT_MONTHLY_CREDITS` in `packages/shared-types/src/included.ts`), and **1,000 credits equal $1 of provider cost** (`CREDITS_PER_USD` in `apps/hub-api/src/included/config.ts`). So each account, free or not, may use up to **$20 of AI a month**. A server-wide ceiling of $180 a month (`DEFAULT_TOTAL_MONTHLY_USD`) protects the bill, but it means **nine heavy accounts can pause included AI for everyone** (`docs/33_INCLUDED_AI.md` §2). There are no subscription, plan or billing tables in `apps/hub-api/prisma/schema.prisma`.
2. **Credits are already the right meter.** The budget code reserves an estimate before each call, settles on the provider's reported usage, and shows usage by model, purpose and day in Metrics (`apps/hub-api/src/included/budget.ts`, `docs/33` §2 and §6). Pricing needs a per-plan allowance and a top-up ledger on top of it, not a new system.
3. **The message counts in the §0 pricing are probably too generous.** §0 assumed about 3,000 input tokens per assistant message (about 1.75 credits). Ensemble's own docs compare models on a 25,000-input, 1,000-output turn, which costs about **8 credits** on GPT-5 mini at $0.25 / $2.00 per million tokens. Tool definitions and context make real turns large. **Meter credits, not messages**, and show "about N assistant turns at your recent average" next to the meter.

## The plan on one page (Recommendation)

### Where revenue comes from

| Stream | Share of revenue (year 1 target) | Margin | Notes |
|---|---|---|---|
| **Plan subscriptions** (Plus, Pro, Team, Firm pack, lab licence) | about 85% | 70–85% | The business. Plans are priced on workflow value, not on tokens. |
| **Professional services** (private AI setup, firm onboarding, template setup) | about 8% | High, but takes time | One-time; India firms expect it |
| **Usage top-ups** (credits, transcription minutes, hosted runs) | about 5% | Near cost | Keeps heavy users from leaving; **AI is never marked up** (principle 7 in `../go-to-market/README.md`) |
| **Licences** (Team Server, university and department) | about 2% in year 1, growing | High | Later waves |
| Marketplace commission (templates and skills sold by others) | 0% in year 1 | High | Year 2 |

### What every plan gets

**Every tab on every plan** (§0 stays). Plans differ in four meters and a few business features:

| | Free | Plus | Pro | Team (per member) | India Firm pack (5 members) |
|---|---|---|---|---|---|
| Price, global | $0 | $5 | $8 | $15 ($12 annual) | n/a |
| Price, India | ₹0 | ₹199 | ₹299 | ₹499 | ₹1,499 |
| **Included AI credits a month**, global | 300 | 2,000 | 3,000 | 5,000, pooled | n/a |
| **Included AI credits a month**, India | 300 | 800 | 1,200 | 2,000, pooled | 6,000, pooled |
| **Transcription minutes a month** (when built), global / India | 20 / 20 | 120 / 60 | 240 / 120 | 600 / 240, pooled | 400, pooled |
| **Semantic search index** (when built) | 50 MB of text | 500 MB | 2 GB | 5 GB per member, pooled | 10 GB |
| **Premium models** (larger included models) | No | No | Yes, at their credit cost | Yes | Yes |
| Your own keys, AI plans and coding agents | Unlimited | Unlimited | Unlimited | Unlimited | Unlimited |
| Client guests | 2 | 10 | 25 | Unlimited, free | Unlimited, free |
| Admin, roles, audit export, GST invoice | — | — | — | Yes | Yes |

Other caps (boards, diagrams, plots, datasets, storage, Nodes, routines, history) stay as in §0.

### Four rules
1. **Own AI is free and unlimited.** Runs on a user's own Claude, ChatGPT, Codex or Cursor plan, or their own API key, cost Ensemble almost nothing. This is the hook for builders, researchers and maintainers.
2. **AI at cost, shown honestly.** Included credits and top-ups are priced near provider cost plus payment fees. Revenue comes from the workspace, the graph and the workflows, not reselling tokens. This is a sales line against Notion, which sells extra credits at $10 per 1,000 on monthly Business plans.
3. **Never lock what someone made.** Over a cap, existing work stays editable; only new AI calls or new items ask for an upgrade (§0.3).
4. **Meter what costs money; fence what signals value.** Credits, transcription minutes and hosted compute cost money, so they're metered. Guests and pages cost nothing, so they stay generous.

### The money in one line per profession family
| Family | Pays for | Main plan | Year-1 role |
|---|---|---|---|
| CA, CS, law, IP firms | Compliance calendars, client request tracking, document agents with citations, private AI | Firm pack, Team | **Largest revenue in India** |
| Startups, PMs, engineers, builders | Briefs to their own agents, runs with evidence, decision logs | Team, Pro | Largest revenue abroad |
| Agencies, freelancers, consultants, PAs | Client portal, approvals, weekly updates, proposals | Plus, Team | Volume and spread through guests |
| Researchers, analysts, UX | Literature matrix, semantic search, transcription and coding, experiment log | Free, Plus, lab licence, Team | Growth; UX teams pay |
| Teachers, edtech, students | Lesson and marking help, learning mode, group projects | Free, Plus, Team for edtech | Growth; edtech companies pay |
| Creators, maintainers, incubators, NGOs | Transcript-to-content, triage, cohort reports | Free, Plus; partnerships | Distribution |

Details in `03-monetization-by-profession.md`; numbers in `04-revenue-model.md`.
