# Usage, credits and limits

*Part of `market-research/monetization/`. Written 15 December 2026. Builds on the credit system that already exists (`docs/33_INCLUDED_AI.md`, `apps/hub-api/src/included/`). **Recommendation** throughout; cost figures are estimates to replace with Metrics data.*

## 1. What exists today
- **Unit:** 1,000 Ensemble credits = $1 of provider cost (`CREDITS_PER_USD = 1000`). People see credits, never dollars.
- **Allowance:** 20,000 credits per verified account per month, the same for everyone (`DEFAULT_MONTHLY_CREDITS = 20_000`), resetting at 00:00 UTC on the 1st. No paid top-up or larger plan.
- **Server ceiling:** $180 a month by default (`DEFAULT_TOTAL_MONTHLY_USD`); once reached, included AI pauses for everyone.
- **Mechanics already built:** reserve an estimate before a call, settle on reported usage, charge the reservation if usage is missing, expire unsettled reservations after 30 minutes, usage by model, purpose and day in Metrics.
- **Not built:** plans, billing, per-plan allowances, top-ups, transcription, hosted compute meters.

## 2. Meters (Recommendation)

| Meter | What it counts | Why it's metered |
|---|---|---|
| **Credits** | Included model calls: assistant, document agents, routines, Node turns on included models, embeddings for answers, summaries | Direct provider cost |
| **Transcription minutes** | Audio and video minutes transcribed | Direct speech-model cost; a 60-minute interview can cost more than a month of chat |
| **Search index** | Text stored for semantic search | Database size grows forever |
| **Compute hours** | Ensemble Cloud runs on hosted machines | VM cost |
| Counts from §0 | Boards, diagrams, plot tiles, datasets, whiteboards, storage, Nodes, routines, guests, members | Value fences (cost little) |

Own keys, own AI plans and own coding agents are **never metered**.

## 3. What an action costs (estimates, GPT-5 mini)

| Action | Input / output tokens (estimate) | Credits |
|---|---|---|
| Short question, small context | 5,000 / 500 | about 2 |
| Typical assistant turn with tools and context (Ensemble's own reference turn) | 25,000 / 1,000 | about 8 |
| Multi-step workflow (5 turns) | | 30–50 |
| Meeting note → summary and tasks (hour-long transcript) | 12,000 / 1,500 | about 6 |
| Review a 30-page PDF | 25,000 / 2,000 | about 10 per pass |
| Weekly status routine | | 15–30 |
| Literature matrix: 20 papers × 5 columns | 20 × (10,000 / 500) | about 70 |
| Draft minutes in the firm's format | 15,000 / 2,000 | about 8 |
| Embed 100 pages of text for search | | about 1 |
| Same typical turn on a frontier model | | about 80–100 |
| Transcribe 60 minutes | | about 180–360 (at $0.003–0.006 a minute; recheck) |

Cached input is cheaper, so repeated context costs less than these figures. **Action:** after 30 days with real users, replace this table with the median and 90th percentile per purpose from Metrics.

## 4. Allowances per plan

Set so that a user who uses **all** of their allowance still leaves a margin, and a typical user (about 30% of the allowance, to be measured) leaves 75–85%.

### 4a. Global prices

| Plan | Price | Credits a month | Transcription minutes | Search index | AI cost at full use | AI cost at 30% use |
|---|---|---|---|---|---|---|
| Free | $0 | 300 (about 40 typical turns) | 20 | 50 MB | about $0.40 | about $0.12 |
| Plus | $5 | 2,000 (about 250) | 120 | 500 MB | about $2.70 | about $0.80 |
| Pro | $8 | 3,000 (about 375) | 240 | 2 GB | about $4.40 | about $1.30 |
| Team | $15 per member ($12 annual) | 5,000 per member, pooled | 600 per member, pooled | 5 GB per member | about $8.60 | about $2.60 |

### 4b. India prices

| Plan | Price | Credits a month | Transcription minutes | AI cost at full use (₹88 = $1, assumption) | Share of price |
|---|---|---|---|---|---|
| Free | ₹0 | 300 | 20 | about ₹35 | — |
| Plus | ₹199 | 800 | 60 | about ₹100 | 51% |
| Pro | ₹299 | 1,200 | 120 | about ₹170 | 57% |
| Team | ₹499 per member | 2,000 per member, pooled | 240 per member, pooled | about ₹300 | 61% |
| Firm pack (5) | ₹1,499 | 6,000 pooled | 400 pooled | about ₹740 | 49% |

Costs at full use assume the higher transcription estimate ($0.006 a minute). India allowances are lower because the prices are about 45% of global. At full use, Team and Pro in India leave a thin margin; they rely on most members using a third or less, which is typical for seat-based tools but must be checked in the first month. If usage runs higher, cut pooled transcription minutes first, because they are the most expensive meter.

### 4c. Discounts
- **Students (verified):** Free with 1,000 credits and 60 minutes. Cost at full use about $1.30; fund it from the growth budget.
- **Open-source maintainers (verified):** Pro allowances at $0.
- **Labs:** lab licence (₹15,000 / $300 a year, up to 15 members) with Team allowances at India levels.
- **Nonprofits:** 50% off Team.
- **Annual billing:** two months free (already in §0).

## 5. Top-ups

| Pack | Global | India | Basis |
|---|---|---|---|
| 2,000 credits | $2.50 | ₹199 | $2 cost + payment fee + reservation slack |
| 10,000 credits | $11 | ₹949 | Same, slightly cheaper per credit |
| 300 transcription minutes | $2 | ₹179 | Cost at the higher estimate + fee |
| 10 compute hours (Ensemble Cloud) | Set when the VM size and price are known | | Cost + 20% (hosting is a service, not AI resale) |

- Top-ups don't expire for 12 months; monthly allowances reset.
- Team top-ups go to the pool; an admin can set a monthly top-up limit.
- **No automatic top-up** unless the user turns it on and sets a limit. In India, autopay mandates under ₹15,000 need no OTP per debit after set-up (`../go-to-market/foundations/01-offers-and-pricing.md` §0.6).

## 6. Guardrails
1. **Lower the free allowance before launch.** Move from 20,000 to 300 credits for Free on the day plans go live, and email current users a month before. Until billing exists, consider lowering `ENSEMBLE_INCLUDED_MONTHLY_CREDITS` (it applies to every account on the server) to about 2,000, so a few heavy accounts can't pause included AI for everyone.
2. **Keep the server ceiling,** but raise it as paid plans grow; set it at about 1.5× the expected paid-plan AI cost.
3. **Model menu shows cost per typical turn** for each model, and the meter shows "about N turns left at your recent average".
4. **Background work is labelled.** Routines, summaries and skill learning show their credit use in Metrics by purpose (already done) and can be paused when credits run low.
5. **Soft wall, not a hard stop, at 100%:** offer a top-up, a cheaper model, or own key. Never lose work.
6. **Abuse limits:** per-minute rate limits, a verified-account requirement (exists), and no included AI for local-only computers (exists).

## 7. Code changes needed (for whoever builds it)

| Change | Where | Notes |
|---|---|---|
| Plan and subscription records per account and organisation | New Prisma models in `apps/hub-api/prisma/schema.prisma` (new migration, never a reset) | Plan, status, period, billing provider ids, India or global price list |
| Per-plan allowance | `apps/hub-api/src/included/budget.ts` and `config.ts` | Replace the single `monthlyCredits` with a lookup by plan, plus pooled allowances for organisations |
| Top-up ledger | Same module | Grants with expiry; spend from the monthly allowance first, then top-ups |
| Transcription and compute meters | New modules beside `included/` | Same reserve-and-settle pattern |
| Billing | Razorpay for India, Stripe or Paddle abroad | Webhooks update the plan; GST invoices for India |
| Usage meter UI | Metrics page (exists) and create buttons | "4 of 5 diagrams", "1,240 of 2,000 credits" |
| Docs | `docs/33_INCLUDED_AI.md` must change in the same PR as the code (`AGENTS.md` rule) | |
