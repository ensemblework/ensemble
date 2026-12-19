# Revenue model

*Part of `market-research/monetization/`. Written 15 December 2026. **Every number here is an illustrative plan, not a forecast.** Assumptions are listed so they can be replaced with real data after the first month of billing. Prices before GST; ₹88 = $1 assumed.*

> **19 December 2026:** `06-unit-economics-azure.md` recomputes costs for hosting on Microsoft Azure, at ₹92 = $1, with a month-by-month plan in three cases. Its base case lands within about 4% of the figures here.

## 1. Revenue per paying account (blended)

| Plan | India price | Global price | Blend at 70% India, 30% abroad (months 1–12) | Blend at 50/50 (month 24) |
|---|---|---|---|---|
| Plus | ₹199 ($2.26) | $5 | $3.08 | $3.63 |
| Pro | ₹299 ($3.40) | $8 | $4.78 | $5.70 |
| Team, per member | ₹499 ($5.67) | $15 monthly, $12 annual (use $13.50) | $8.02 | $9.59 |
| Firm pack (5 members) | ₹1,499 ($17.03) | n/a | $17.03 | $17.03 |
| Lab licence | ₹15,000 a year | $300 a year | $25 a month | $25 a month |

## 2. Three points on the base case

Paying-account targets follow the wave plan in `../go-to-market/README.md` (80–100 paying teams by month 12) and add the individual plans from `../new-profiles/`.

| | Month 6 | Month 12 | Month 24 |
|---|---|---|---|
| Plus accounts | 120 | 400 | 1,500 |
| Pro accounts | 40 | 150 | 600 |
| Team members (teams) | 60 (15) | 300 (60) | 1,500 (250) |
| Firm packs | 12 | 40 | 150 |
| Lab licences | 3 | 8 | 30 |
| **Paying teams and firms** | 27 | 100 | 400 |
| **Recurring revenue a month (MRR)** | **about $1,300** | **about $5,200** (₹4.6 lakh) | **about $26,500** |
| Services a month (average) | $150 | $400 | $1,500 |
| Top-ups (near cost, not counted as margin) | $20 | $100 | $600 |

Account counts assume about 15,000 registered users and 5,000 monthly active free users at month 12, so the 658 paying accounts are about 4.4% of registered users.

How month 12 adds up: Plus 400 × $3.08 = $1,232; Pro 150 × $4.78 = $717; Team 300 × $8.02 = $2,406; Firm 40 × $17.03 = $681; labs 8 × $25 = $200. Total $5,236.

**Revenue by profession family at month 12 (estimate):** professional services in India (CA, CS, law, IP) about 30%; tech startups and PMs about 30%; agencies, freelancers and PAs about 25%; research and education about 10%; creators and others about 5%.

## 3. Costs and gross margin at month 12

| Cost | Basis | A month |
|---|---|---|
| Included AI for paying accounts | Each at about 30% of its allowance (`02-usage-and-credits.md` §4) | about $720 |
| Included AI for free accounts | 5,000 monthly active free users at about $0.12 each | about $600 |
| Hosting | Stage A to B in `../go-to-market/foundations/03-hosting-and-scaling.md` | $300–800 |
| Payment fees | About 2.5% blended (Razorpay 2% domestic, 3% international, plus GST on the fee) | about $130 |
| **Total** | | **about $1,750–2,250** |
| **Gross margin** | (MRR − costs) ÷ MRR | **about 57–67%** |

Founder time, marketing and tools are not included.

## 4. What moves the numbers most

| Lever | Change | Effect on month-12 margin or revenue |
|---|---|---|
| **Free-user AI use** | Free users average 10% of their allowance instead of 30% | Margin rises about 8 points |
| **Keeping today's 20,000-credit allowance** | 5,000 free users using just 5% of it = $1 each | About $5,000 a month of AI cost, roughly equal to all month-12 revenue. **This is the single biggest risk.** |
| India share of accounts | 50% instead of 70% | MRR about +16% at the same account counts |
| Team size | 7 members per team instead of 5 | MRR about +18% |
| Annual billing | 40% of teams pay yearly | Cash up front; about 10% lower MRR per seat abroad ($12 vs $15) |
| Transcription demand | Paying users use 60% of their minutes instead of 30% | AI cost about +$300 a month; still profitable |
| Conversion | Paid accounts at 3% of registered users instead of 4.4% | MRR about −30% |

## 5. Conservative and optimistic cases (month 12)

| Case | Assumption | MRR |
|---|---|---|
| Conservative | Half the base account counts | about $2,600 |
| Base | As in §2 | about $5,200 |
| Optimistic | Twice the base counts, or base counts with 50% abroad and 7-member teams | about $8,000–10,500 |

## 6. Break-even points
- **Hosting:** about 25–70 paying Plus users cover Stage A hosting after AI, storage and fees (§0.5 of the offers file). The base case passes this before month 6.
- **AI for free users:** each paying Plus user (India) covers about 15 free users at $0.12 each. Keep the ratio of free monthly users to paying accounts under about 15:1, or lower the free allowance.
- **One full-time hire** (₹1–1.5 lakh a month, assumption): about $2,500–3,500 of gross profit a month, which the base case reaches around month 12.

## 7. What to measure from day one of billing
- Median and 90th-percentile credits and minutes per plan per month (replace §3's 30% assumption).
- Free-to-paid conversion by profession (onboarding role) and by channel.
- Revenue per account by profession family.
- Net revenue retention for Team: seats added minus seats removed.
- Top-up buyers: if more than 10% of a plan buys top-ups every month, that plan's allowance is too low.
