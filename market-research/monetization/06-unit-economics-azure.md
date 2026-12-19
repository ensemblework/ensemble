# Unit economics on Azure: cost to serve, prices, margins and a 24-month plan

*Part of `market-research/monetization/`. Written 19 December 2026. It answers: **what does each user and each plan cost Ensemble to serve on Microsoft Azure, what do users pay, and what margin, revenue and profit follow?** It builds on the plans in `../go-to-market/foundations/01-offers-and-pricing.md` §0 (Free, Plus $5 / ₹199, Pro $8 / ₹299, Team $15 / ₹499, India Firm pack ₹1,499), the credit allowances in `02-usage-and-credits.md` §4 and the account targets in `04-revenue-model.md` §2, and keeps all three.*

*Every price below has a source and a date in §2. Every assumption is in §9 so it can be checked and replaced with real data. **Recommendation** marks my judgement. Prices are before GST.*

## 1. The answer on one page

1. **The proposed plans make money on every plan, even at full use.** With the credit allowances from `02-usage-and-credits.md`, a typical user (30% of the allowance) leaves a **gross margin of 80–85%** on every paid plan, in India and abroad. A user who uses every credit and fills their storage still leaves **42–58%**. No paid plan loses money.
2. **Today's included AI allowance loses money.** Every verified account, free or paid, can use 20,000 credits, which is **$20 of AI a month**. At 30% use that is $6 per account: a Free user costs $6, a $5 Plus user loses $1.31, and **every India plan loses money**. At full use every plan, Team included, loses money. Only the $180 server ceiling stops the bill, and it does that by pausing included AI for everyone once about **nine heavy accounts** have used it up.
3. **The lab licence loses money at full use** if each of its 15 members gets Team allowances at India levels: up to $30 of AI a month against $13.60 of revenue (₹15,000 a year). Give labs one pooled 6,000-credit allowance instead, like the Firm pack.
4. **Hosting is small next to AI.** A single-VM Azure setup in Central India costs about **$200 a month** up to about 3,000 active users, and about $650 up to 20,000. AI and payment fees are the costs that grow with users.
5. **Base case** (account counts from `04-revenue-model.md`): operating break-even (before founder pay) in **month 3**; month 12 at about **$5,050 MRR**, **58% gross margin** and **$2,800 a month** operating profit; month 24 at about **$26,000 MRR**, **67% gross margin** and **$17,100 a month** operating profit. Year 1 revenue about $25,000; year 2 about $190,000.
6. **Recommendation: keep the prices, change the limits.** Put the `02` allowances live before taking money, cap the server allowance at 2,000 credits until then, pool the lab allowance, and move the default included model to GPT-6 Luna when Azure quota allows (it costs about 64% less per turn).

## 2. Azure and payment prices used

I could not read prices on Azure's own pricing pages (they load prices by script, and my copy showed blanks), and the Azure Retail Prices API was not reachable from my environment. Where that happened, the figure comes from a price tracker that copies Azure's price list, or is marked as an assumption. **Recheck each line in the [Azure pricing calculator](https://azure.microsoft.com/en-us/pricing/calculator/) before signing anything.**

| Service | Price | Region | Source and date |
|---|---|---|---|
| **VM** Standard_D4as_v5 (4 vCPU, 16 GiB), Linux, pay as you go | $0.111 an hour, about **$81 a month** (East US: $0.172 an hour) | Central India | [cloudprice.net](https://cloudprice.net/vm/Standard_D4as_v5), data of 16 Dec 2026 |
| **Azure Database for PostgreSQL**, Flexible Server, Burstable B2s (2 vCores, 4 GiB) | **$72 a month** compute (East US: $50) | Central India | [Bytebase dbcost](https://www.bytebase.com/dbcost/azure-flexible/instance/B2s/), updated 16 Nov 2026 |
| PostgreSQL storage | about $0.13 per GiB a month (**assumption**, not verified). Backups free up to 100% of provisioned storage; zone-redundant HA bills the primary and the standby | — | Rate: assumption. Backup and HA rules: [Azure PostgreSQL pricing page](https://azure.microsoft.com/en-us/pricing/details/postgresql/flexible-server/), read 19 Dec 2026 |
| **Blob Storage**, Hot, LRS | **$0.0184 per GB a month**; writes $0.05 and reads $0.004 per 10,000 | East US 2 (Central India may differ) | [N2WS](https://n2ws.com/blog/microsoft-azure-cloud-services/azure-storage-costs/?page=3), checked Oct 2026 |
| **Internet egress** | First 100 GB a month free, then **$0.12 per GB** (next 10 TB); $0.11 with routing preference | From Central India | [Azure bandwidth pricing](https://azure.microsoft.com/en-in/pricing/details/bandwidth/), read 19 Dec 2026 |
| **Container Apps**, Consumption plan (for comparison) | $0.000024 per active vCPU-second, $0.000003 per GiB-second, $0.40 per million requests; free each month: 180,000 vCPU-seconds, 360,000 GiB-seconds, 2 million requests. Dedicated plan: $0.10 an hour management fee | East US | Rates: [DevZero](https://www.devzero.io/blog/azure-container-apps-pricing), updated 19 Dec 2026. Grants: [Microsoft Learn](https://learn.microsoft.com/nb-no/azure/container-apps/billing) |
| **Azure AI Foundry**, GPT-5 mini (the shipped default) | **$0.25** input, $0.025 cached input, **$2.00** output per million tokens | Global Standard (eastus2) | `apps/hub-api/src/included/pricing.ts`, checked 17 Oct 2026 against the Azure Retail Prices API |
| Azure AI Foundry, GPT-4.1 mini | $0.40 input, $0.10 cached, $1.60 output per million | Global Standard | Same file |
| Azure AI Foundry, GPT-6 Luna | **$0.10** input, $0.01 cached, **$0.50** output per million (double above 272,000 input tokens) | Global Standard | Same file |
| Hosted web search tool | $10 per 1,000 calls | — | Same file (checked 31 Oct 2026) |
| **Microsoft Entra External ID** (if sign-in moves to Azure) | Free for the first 50,000 monthly active users; SMS verification costs extra | — | [Azure pricing page](https://azure.microsoft.com/en-in/pricing/details/microsoft-entra-external-id/). Ensemble's own sign-in costs nothing extra, so auth is $0 in this plan |
| Speech-to-text (transcription, not built yet) | **Not verified.** I keep the $0.006 a minute upper estimate from `02-usage-and-credits.md` | — | Azure's speech page showed no prices when read on 19 Dec 2026 |
| **Razorpay** (India) | 2% on domestic cards, UPI and netbanking, plus 18% GST on the fee = **2.36%** | India | `../go-to-market/foundations/01-offers-and-pricing.md` §0.6 |
| **Stripe India** (customers abroad) | 3% on international cards plus 0.7% for Stripe Billing = **3.7%**; currency conversion can add about 1% more | — | [Stripe India pricing](https://stripe.com/in/pricing), read 19 Dec 2026; conversion: [Checkout Page](https://checkoutpage.com/blog/stripe-international-fees), updated Sep 2026 |
| **Exchange rate** | **₹92 = $1** (Bank of England: ₹92.30 on 17 Dec 2026; 2026 average ₹93.98) | — | [Pound Sterling Live](https://www.poundsterlinglive.com/data/currencies/usd-pairs/USDINR-exchange-rate/history/2026). Replaces the ₹88 used in `02` and `04`, which lowers India revenue in dollars by about 4% |

**Region (Recommendation):** host in **Central India**. VMs there are about 35% cheaper than in East US, PostgreSQL is about 44% dearer, and Indian customers get lower latency and an Indian data location to show on the Trust page (`../go-to-market/foundations/03-hosting-and-scaling.md` §3).

## 3. Fixed hosting cost by stage

The stages follow `../go-to-market/foundations/03-hosting-and-scaling.md`, counted here by **total active users** (free plus paid) because free users load the server too.

| Stage | Active users | Azure setup | A month |
|---|---|---|---|
| **A** | up to 3,000 | One D4as_v5 VM running the API, worker, Redis, agent runtime and the Hub ($81), its OS disk (about $10, assumption), PostgreSQL B2s ($72) with 64 GiB storage (about $9), plus monitoring, email, Key Vault and DNS (about $28, assumption) | **about $200** |
| **B** | 3,000 to 20,000 | Two API VMs and one worker VM ($243), a load balancer, PostgreSQL General Purpose with zone-redundant HA (HA doubles compute and storage), managed Redis, more monitoring | **about $650** (estimate: GP PostgreSQL and managed Redis prices not verified) |
| **C** | over 20,000 | Container Apps or AKS with autoscaling, read replica, second region | **about $1,800** (estimate) |

**Why a VM and not Container Apps at first:** one always-on 2 vCPU, 4 GiB app at Container Apps' active rates costs about **$152 a month** after the free grant ($0.000024 × 2 vCPU + $0.000003 × 4 GiB, for 2.63 million seconds), while the VM above gives 4 vCPU and 16 GiB for $81. Container Apps pays off at Stage C, when scaling to zero and autoscaling matter.

Not counted, but worth having: 1-year reserved VM pricing, and production-eligible credits from Microsoft for Startups (`03-hosting-and-scaling.md` §2). Both lower these figures.

## 4. Variable cost per user

### 4.1 AI, the largest cost

1,000 Ensemble credits = $1 of Azure cost (`CREDITS_PER_USD` in `apps/hub-api/src/included/config.ts`), so **a plan's credit allowance is also its AI cost cap**: 2,000 credits can never cost more than $2.

| A typical turn (25,000 input, 1,000 output tokens; Ensemble's reference turn in `docs/33_INCLUDED_AI.md`) | Cost | Credits |
|---|---|---|
| GPT-5 mini, no cache | $0.00825 | 8.3 |
| GPT-5 mini, half the input cached | $0.0054 | 5.4 |
| GPT-6 Luna, no cache | $0.0030 | 3.0 |
| GPT-6 Luna, half the input cached | $0.0019 | 1.9 |

So a 2,000-credit Plus allowance is about **240 typical turns** on GPT-5 mini, or about **670 on GPT-6 Luna**. The docs say the hosted dev/test subscription offers only GPT-5 mini and GPT-4.1 mini today (`docs/33` §1).

### 4.2 Everything else

| Cost | Free | Plus | Pro | Team (per member) | Basis |
|---|---|---|---|---|---|
| Stored files, average | 20 MB | 0.4 GB | 2 GB | 4 GB | Assumption: about 20% of each cap in `01-offers-and-pricing.md` §0.2 |
| Storage cost, average / at cap | $0.0004 / $0.001 | $0.01 / $0.04 | $0.04 / $0.18 | $0.07 / $0.37 | $0.0184 per GB |
| Egress a month | 0.2 GB ($0.02) | 1 GB ($0.12) | 1 GB ($0.12) | 1.5 GB ($0.18) | Assumption; doubled at full use. The first 100 GB a month are free, which this ignores, so it errs high |
| Payment fee | — | 2.36% India, 3.7% abroad | same | same | §2 |
| Database, auth, email | in fixed hosting | | | | §3 |

## 5. Cost against price, per plan

### 5.1 Typical user (30% of the credit allowance, average storage)

| Plan | Price (₹92 = $1) | Credits | AI | Storage + egress | Payment fee | **Cost to serve** | **Gross profit** | **Gross margin** |
|---|---|---|---|---|---|---|---|---|
| Free | $0 | 300 | $0.09 | $0.02 | — | **$0.11** | −$0.11 | — |
| Plus, global | $5.00 | 2,000 | $0.60 | $0.13 | $0.18 | **$0.91** | $4.09 | **82%** |
| Pro, global | $8.00 | 3,000 | $0.90 | $0.16 | $0.30 | **$1.35** | $6.65 | **83%** |
| Team, global, monthly | $15.00 | 5,000 | $1.50 | $0.25 | $0.55 | **$2.31** | $12.69 | **85%** |
| Team, global, annual | $12.00 | 5,000 | $1.50 | $0.25 | $0.44 | **$2.20** | $9.80 | **82%** |
| Plus, India | ₹199 ($2.16) | 800 | $0.24 | $0.13 | $0.05 | **$0.42** | $1.74 | **81%** |
| Pro, India | ₹299 ($3.25) | 1,200 | $0.36 | $0.16 | $0.08 | **$0.59** | $2.66 | **82%** |
| Team, India | ₹499 ($5.42) | 2,000 | $0.60 | $0.25 | $0.13 | **$0.98** | $4.44 | **82%** |
| Firm pack, India (5) | ₹1,499 ($16.29) | 6,000 pooled | $1.80 | $0.78 | $0.38 | **$2.97** | $13.32 | **82%** |

### 5.2 Heaviest user (every credit used, storage at cap, double egress)

| Plan | Cost to serve | Gross profit | Gross margin |
|---|---|---|---|
| Free | $0.35 | −$0.35 | — |
| Plus, global | $2.46 | $2.54 | 51% |
| Pro, global | $3.72 | $4.28 | 54% |
| Team, global, monthly / annual | $6.28 / $6.17 | $8.72 / $5.83 | 58% / 49% |
| Plus, India | $1.13 | $1.04 | 48% |
| Pro, India | $1.70 | $1.55 | 48% |
| Team, India | $2.86 | $2.57 | 47% |
| Firm pack, India | $9.42 | $6.87 | 42% |

Transcription is not in these tables because it isn't built. When it is, the `02` minute allowances at $0.006 a minute add up to $0.72 (Plus, global) and $3.60 (Team, global) at full use; Team in India at full use would still keep about 20% margin, which is why `02` §4b says to cut pooled minutes first if usage runs high.

### 5.3 Contribution margin after carrying free users

Each paying account also pays for the free users around it. In the base case at month 12 there are about **5.6 free active users per paid seat or pack** (5,000 ÷ 898), each costing $0.11, so each paid account carries about **$0.64**.

| Plan | Contribution a month | Contribution margin | Paid accounts that cover Stage A ($200 hosting + $150 other costs) |
|---|---|---|---|
| Plus, India | $1.10 | 51% | 317 |
| Plus, global | $3.45 | 69% | 101 |
| Pro, India | $2.02 | 62% | 173 |
| Pro, global | $6.01 | 75% | 58 |
| Team, India (per member) | $3.80 | 70% | 92 |
| Team, global, monthly (per member) | $12.05 | 80% | 29 |
| Firm pack, India | $12.68 | 78% | 28 |

**Break-even paid accounts at the base-case mix** (blended contribution about **$3.97** per paid account at month 12):

| Fixed costs to cover | A month | Paid accounts needed |
|---|---|---|
| Stage A hosting + other costs | $350 | about **90** |
| Stage B hosting + other costs | $800 | about **200** |
| Stage C hosting + other costs | $1,950 | about **490** |
| Stage B + one hire at ₹1.25 lakh ($1,360) | $2,160 | about **545** |

## 6. Where the current setup loses money

### 6.1 Today's $20 included AI allowance

Today every verified account gets 20,000 credits (`DEFAULT_MONTHLY_CREDITS`), whatever it pays. Gross profit per account a month:

| Plan | Uses 5% | Uses 30% | Uses 100% |
|---|---|---|---|
| Free | −$1.02 | **−$6.02** | **−$20.02** |
| Plus, global ($5) | $3.69 | **−$1.31** | **−$15.31** |
| Pro, global ($8) | $6.55 | $1.55 | **−$12.45** |
| Team, global ($15) | $13.19 | $8.19 | **−$5.81** |
| Plus, India (₹199) | $0.98 | **−$4.02** | **−$18.02** |
| Pro, India (₹299) | $2.02 | **−$2.98** | **−$16.98** |
| Team, India (₹499) | $4.04 | **−$0.96** | **−$14.96** |
| Firm pack (5 accounts × 20,000 credits) | $9.12 | **−$15** | **−$85** |

What stops this from becoming a real bill is the server ceiling of $180 a month (`DEFAULT_TOTAL_MONTHLY_USD`): about nine accounts at full use reach it, and then **included AI pauses for every account, paying customers included**. Without the ceiling, the base case at month 12 (5,000 free active users) would lose about **$2,200 a month at 5% use** and about **$32,000 a month at 30% use**, against $5,050 of revenue.

### 6.2 The lab licence

`02-usage-and-credits.md` §4c gives labs (₹15,000 a year, up to 15 members) Team allowances at India levels, 2,000 credits each. That is up to $30 of AI a month against **$13.60** of revenue, and $9 at 30% use. **Recommendation:** one pooled allowance of 6,000 credits per lab ($6 at full use, $1.80 at 30%), the same as the Firm pack.

### 6.3 Smaller risks

- **GST inside the price.** These tables treat ₹ prices as before GST, as `01-offers-and-pricing.md` §0.6 says. If consumer prices include GST, Ensemble keeps ₹168.64 of ₹199; Plus India's typical margin falls from 81% to about 77%, still healthy.
- **Annual Team at $12** is the thinnest global plan at full use (49%). Fine, but don't add allowance to it.
- **India Team at full use** keeps 47% before transcription. Don't raise India allowances without raising India prices.
- **The rupee.** Each ₹4 the rupee weakens against the dollar cuts India revenue in dollars by about 4%, while Azure bills in dollars.

## 7. Recommendations: prices and limits

1. **Keep every plan price.** At typical use they leave 80–85% gross margin, and no paid plan loses money even when a user uses everything.
2. **Switch on the `02` allowances before taking the first payment** (Free 300 credits; Plus 2,000 / 800 India; Pro 3,000 / 1,200; Team 5,000 / 2,000 per member, pooled; Firm pack 6,000 pooled). This one change turns today's loss into the margins in §5.
3. **Until billing exists, set `ENSEMBLE_INCLUDED_MONTHLY_CREDITS` to 2,000** (at most $2 per account), as `02` §6 suggests, so a few heavy accounts can't pause included AI for everyone.
4. **Pool the lab licence at 6,000 credits** (§6.2).
5. **Move the default included model to GPT-6 Luna once Azure quota allows.** The code already prices it. The same credits then buy about 2.75 times as many turns, which makes every plan feel more generous at no extra cost; or keep turn counts and cut AI cost by about 64%.
6. **Use prompt caching on the assistant's fixed context** (tool definitions, space context). Half the input cached cuts a GPT-5 mini turn from 8.3 to 5.4 credits.
7. **Set the server ceiling at about 1.5 times the expected AI cost of paid plans** (from `02` §6), and raise it as plans grow: about $1,500 at the base case's month 12 (1.5 times the roughly $1,000 of AI that paid and free users are expected to use then).
8. **Host in Central India on one VM until about 3,000 active users,** then split API and worker; move to Container Apps only at Stage C.
9. **Don't sell below the floor.** The Team per-seat floor of $6 a month (`01-offers-and-pricing.md` §5) still covers a full-use India seat ($2.86) with room for fees and support.

## 8. Revenue and profit plan, 24 months

Account counts follow `04-revenue-model.md` §2 (months 6, 12 and 24), joined in straight lines between them. India is 70% of paid accounts for the first 12 months, falling to 50% by month 24. Paid users use 30% of their allowance. Free active users: 1,500 at month 6, 5,000 at month 12, 20,000 at month 24. "Other costs" are $150 a month (the $50 ad budget from `../advertising/README.md` plus about $100 of tools, an assumption). **Operating profit is before founder pay, hiring and income tax.**

### 8.1 Base case

| Month | Paid seats and packs | Free active users | MRR | AI, storage, egress, fees (paid) | AI for free users | Azure hosting | Gross profit | Gross margin | Operating profit |
|---|---|---|---|---|---|---|---|---|---|
| 3 | 118 | 850 | $633 | $116 | $97 | $200 | $220 | 35% | $70 |
| 6 | 235 | 1,500 | $1,266 | $231 | $172 | $200 | $663 | 52% | $513 |
| 9 | 566 | 3,250 | $3,157 | $571 | $372 | $650 | $1,564 | 50% | $1,414 |
| 12 | 898 | 5,000 | **$5,049** | $912 | $572 | $650 | $2,915 | **58%** | **$2,765** |
| 15 | 1,618 | 8,750 | $9,707 | $1,739 | $1,001 | $650 | $6,318 | 65% | $6,168 |
| 18 | 2,339 | 12,500 | $14,746 | $2,627 | $1,430 | $650 | $10,040 | 68% | $9,890 |
| 21 | 3,060 | 16,250 | $20,164 | $3,575 | $1,858 | $1,800 | $12,931 | 64% | $12,781 |
| 24 | 3,780 | 20,000 | **$25,963** | $4,583 | $2,287 | $1,800 | $17,292 | **67%** | **$17,142** |

Gross margin dips at months 9 and 21, when hosting steps up a stage, then recovers as revenue grows into it.

### 8.2 Three cases

The conservative case has half the paid accounts and three-quarters of the free users; the optimistic case has twice the paid accounts and 1.5 times the free users.

| | Conservative | Base | Optimistic |
|---|---|---|---|
| Operating break-even (before founder pay) | Month 6 | Month 3 | Month 2 |
| MRR at month 12 | $2,524 | $5,049 | $10,098 |
| Gross margin at month 12 | 39% | 58% | 67% |
| Operating profit a month at month 12 | $840 | $2,765 | $6,616 |
| MRR at month 24 | $12,982 | $25,963 | $51,926 |
| Gross margin at month 24 | 64% | 67% | 72% |
| Operating profit a month at month 24 | $8,174 | $17,142 | $37,379 |
| **Revenue, year 1** | $12,600 | **$25,300** | $50,500 |
| **Revenue, year 2** | $95,200 | **$190,500** | $381,000 |
| Operating profit, year 1 | $2,500 | $11,200 | $29,800 |
| Operating profit, year 2 | $55,200 | $124,400 | $267,500 |

**One full-time hire** at ₹1–1.5 lakh a month (about $1,100–1,650, assumption from `04` §6) is covered by operating profit from about **month 9** in the base case, **month 13 to 14** in the conservative case and **month 5 to 6** in the optimistic case.

Revenue at month 12 lands about 4% below `04-revenue-model.md` ($5,236) because of the newer exchange rate and the pooled lab allowance; month 24 matches it.

### 8.3 Where the revenue comes from at month 12 (base)

| Plan | Paid seats or packs | MRR | Share |
|---|---|---|---|
| Plus | 400 | about $1,205 | 24% |
| Pro | 150 | about $700 | 14% |
| Team (members) | 300 | about $2,355 | 47% |
| Firm pack | 40 | about $650 | 13% |
| Lab licence | 8 | about $135 | 3% |
| Services and top-ups (`04` §2, not in MRR) | | about $500 | |

Team members are a third of paid accounts but nearly half of revenue and of gross profit, so the team playbooks in `../go-to-market/` matter more than Plus volume.

## 9. Every assumption

| Assumption | Value | Where it comes from, and how to replace it |
|---|---|---|
| Exchange rate | ₹92 = $1 | Bank of England, 17 Dec 2026 (§2) |
| Prices exclude GST | Yes | `01-offers-and-pricing.md` §0.6 |
| Credit allowances per plan | As in `02-usage-and-credits.md` §4, lab pooled at 6,000 | Recommendation |
| Share of allowance a typical paid user uses | 30% | `02` and `04` assumption; replace with the median from Metrics after 30 days of billing |
| Free user AI use | 30% of 300 credits ($0.09) | Same |
| Included model | GPT-5 mini at $0.25 / $2.00 per million tokens | `pricing.ts` |
| Typical turn | 25,000 input and 1,000 output tokens | `docs/33` |
| Stored files per user | 20 MB Free, 0.4 GB Plus, 2 GB Pro, 4 GB Team member, 10 GB Firm pack | Assumption, about 20% of the caps |
| Egress per user a month | 0.2 GB Free, 1 GB Plus and Pro, 1.5 GB Team, 5 GB Firm pack | Assumption; Azure Monitor gives the real figure |
| Payment fees | 2.36% India, 3.7% abroad | Razorpay and Stripe (§2) |
| Team global price | $13.50 a seat (half monthly at $15, half annual at $12) | `04` §1 |
| India share of paid accounts | 70% to month 12, falling to 50% at month 24 | `04` §1 |
| Paid account counts | Months 6, 12 and 24 from `04` §2, straight lines between | `04` |
| Free active users | 1,500 / 5,000 / 20,000 at months 6 / 12 / 24 | `04` (month 12); months 6 and 24 are mine |
| Hosting stages | $200 to 3,000 active users, $650 to 20,000, $1,800 above | §3 |
| Other monthly costs | $150 | $50 ads plus about $100 of tools |
| Not counted | Founder pay, hires, income tax, Azure startup credits, reserved-instance discounts, services revenue, top-ups, transcription | |

## 10. What to measure to replace the estimates

- **Credits per plan:** median and 90th percentile per account a month (Metrics already groups usage by model, purpose and day). If the median is above 30%, rerun §5.
- **Azure cost per active user:** tag resources by stage and read Cost Management monthly; divide by active users.
- **Egress and storage per plan:** from Azure Monitor and the blob store.
- **Free-to-paid ratio:** keep free active users per paid account under about 15 (`04` §6). At 15 rather than 5.6, Plus India's contribution margin falls from 51% to about 1%, so watch this one closely in India.
- **Payment fee share:** actual Razorpay and Stripe fees ÷ revenue.
