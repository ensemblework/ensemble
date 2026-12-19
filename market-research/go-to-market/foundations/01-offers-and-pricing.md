# Offers and pricing

*Shared by every playbook in `../`. These are recommended starting prices, to be tested with design partners and adjusted.*

*Updated 12 December 2026: section 0 replaces the plan table in section 1 with cheaper, capped plans for an India-first launch, topping out at $15. Section 1 is kept for reference. Final prices and billing are still to be planned separately; treat section 0 as the working draft.*

## 0. Revised plans and caps (12 December 2026)

**Every plan gets every tab.** Plans differ only in how much you can create, store and ask the included assistant, so a free user sees the whole AI-native workspace and upgrades when they run out of room. Locking the Diagrams or Plots tab would break the "everything together" story.

> **15 December 2026:** `../../monetization/02-usage-and-credits.md` proposes metering included AI in Ensemble credits rather than messages (the code already counts credits, at 1,000 credits per $1 of provider cost), with allowances per plan for India and abroad, transcription minutes, and top-ups at cost. The plan prices below stay the same.

### 0.1 Plans
| Plan | Global price | India price | Who it's for |
|---|---|---|---|
| **Free** | $0 | ₹0 | Trying it, students, solo professionals |
| **Plus** | $5 a month | ₹199 a month | PAs, freelancers, solo CAs and advocates |
| **Pro** | $8 a month | ₹299 a month | Founders, consultants, power users |
| **Team** | $15 per member a month ($12 on annual billing) | ₹499 per member a month | Firms and startups of 2 to 50 |
| **India Firm pack** | n/a | ₹1,499 a month for up to 5 members | Small CA and law firms that think in one firm price |

Pro and Team carry over from section 1; Plus and the Firm pack are new. The **$30 Professional plan is dropped** to stay inside the $15 ceiling; its extras (private AI setup, client portal) can become paid add-ons or services later. **Team Server** stays as in section 1 for later waves.

### 0.2 Caps per plan (recommendation, to test)
| What | Free | Plus | Pro | Team (per member unless pooled) |
|---|---|---|---|---|
| Tabs and features | All | All | All | All, plus admin, roles and audit view |
| Members in a shared space | 2 | 3 | 5 | Unlimited (paid seats) |
| Client guests (view, comment, approve) | 2 | 10 | 25 | Unlimited, free |
| Pages and tasks | Unlimited | Unlimited | Unlimited | Unlimited |
| Boards | 3 | 10 | Unlimited | Unlimited |
| Diagrams | 5 | 25 | Unlimited (fair use) | Unlimited |
| Plot tiles | 5 | 25 | Unlimited (fair use) | Unlimited |
| Datasets | 3 (1 MB each) | 20 (10 MB each) | 100 (50 MB each) | Unlimited |
| Whiteboards | 3 | 10 | Unlimited | Unlimited |
| File storage | 50 MB total, 5 MB per file | 2 GB, 50 MB per file | 10 GB, 250 MB per file | 20 GB per member, pooled |
| Meeting notes imported | 10 a month | 50 a month | Unlimited | Unlimited |
| Assistant on small included models | 30 messages a month | 300 a month | 1,000 a month | 1,500 per member a month, pooled |
| Your own AI keys or subscriptions | Yes | Yes | Yes | Yes |
| Your own coding agents (Code tab, runs) | Yes | Yes | Yes | Yes |
| AI teammates (Node) | 1 | 2 | 5 | 10 per space |
| Routines and reminders | 2 routines | 10 | Unlimited | Unlimited |
| Page history | 7 days | 30 days | 1 year | 1 year |
| Run history | 30 days | 90 days | 1 year | 1 year |

### 0.3 Rules that keep it fair
- **Never lock what someone made.** Over a cap, existing diagrams, plots and files stay readable and editable; only creating a new one asks for an upgrade. After a downgrade, extras become read-only, never deleted.
- **Show the meter.** A small usage bar in Settings and next to each create button ("4 of 5 diagrams").
- **Your own AI is always free and unlimited.** Runs on the user's own Claude, ChatGPT, Codex or Cursor plans cost Ensemble almost nothing, so they make the best free hook.
- **Hard caps on included AI** with a monthly reset, so one account can't cause a bill spike (see `03-hosting-and-scaling.md`).
- **Referral bonus:** +2 diagrams, +2 plot tiles, +25 MB and +20 assistant messages for 3 months per referred sign-up who stays active.

### 0.4 What to meter and why
| Meter | Costs us money? | Why meter it |
|---|---|---|
| Included assistant messages | Yes, the largest cost | Direct AI spend |
| File storage | A little | Grows forever if not capped |
| Diagrams, plot tiles, whiteboards, datasets | Almost nothing | A value fence: heavy users of these are the ones who pay |
| Members and guests | No | Guests drive sign-ups, so keep them generous |
| Pages and tasks | No | The daily habit; capping them would stop people forming it |

### 0.5 Cost to serve

> **19 December 2026:** `../../monetization/06-unit-economics-azure.md` reworks this section for hosting on Microsoft Azure (Central India), with Azure prices and dates, the credit allowances from `02-usage-and-credits.md`, and ₹92 = $1. Its headline: the plan prices below leave 80–85% gross margin at typical use and stay profitable at full use, but today's 20,000-credit included AI allowance ($20 per account) loses money on every India plan and on Plus, so it has to change before billing starts. The table below is kept for reference.
Ensemble's included AI uses GPT-5 mini today, at $0.25 per million input tokens and $2.00 per million output tokens; OpenAI now lists it as deprecated, so plan the move to its suggested replacement and recheck the price ([OpenAI](https://developers.openai.com/api/docs/models/gpt-5-mini)). Cloudflare R2 costs $0.0185 per GB-month for new accounts from 1 January 2027, with 10 GB free each month and no egress fees ([Cloudflare](https://developers.cloudflare.com/r2/pricing)). Assuming an assistant message uses about 3,000 input and 500 output tokens (my estimate), each costs about $0.00175.

| Plan | AI at the cap | Storage at the cap | Total per user or member a month | Price |
|---|---|---|---|---|
| Free | $0.05 | under $0.01 | about $0.06 | $0 |
| Plus | $0.53 | $0.04 | about $0.57 | $5 |
| Pro | $1.75 | $0.19 | about $1.94 | $8 |
| Team | $2.63 | $0.37 | about $3.00 | $15 |

Most users won't reach their caps. The fixed cost is hosting: Stage A in `03-hosting-and-scaling.md` is $100 to $300 a month, which about 25 to 70 paying Plus users cover after AI, storage and payment fees.

### 0.6 Charging in India
- **GST:** 18% on software subscriptions. Show business prices before GST, since GST-registered firms can usually claim it back. Ask a CA design partner how to treat sales abroad.
- **Payment fees:** Razorpay charges 2% on domestic cards, UPI and netbanking and 3% on international cards, plus 18% GST on the fee; new merchants from 1 July 2026 may get 0% platform fees for up to 90 days or ₹5 lakh ([Razorpay](https://razorpay.com/blog/razorpay-payment-gateway-pricing-explained/)). On ₹199 that is about ₹4.70.
- **Autopay:** under RBI's 2026 e-mandate rules, recurring debits up to ₹15,000 run without an OTP once the mandate is set up, with a notice 24 hours before each debit ([Business Today](https://www.businesstoday.in/personal-finance/news/story/rbi-caps-recurring-payments-at-rs15000-without-otp-under-new-e-mandate-framework-526759-2026-04-21)). Every plan here is well under that.
- **Annual plans:** Indian firms often prefer to pay once a year. Offer about two months free on annual billing, and accept a GST invoice and bank transfer for Firm packs.


## 1. Earlier proposal (10 December 2026), kept for reference

*Section 0 replaces this table. The rules under it still apply.*

| Plan | Who | Global price | India price | What's included |
|---|---|---|---|---|
| **Free** | Individual developers, students, individual teachers, trials | $0 | ₹0 | Personal spaces, local-only desktop, MCP, the user's own AI subscriptions and keys, capped small included models, 30-day run history |
| **Pro** (individual) | Power users, freelancers, PhD students | $8 per month | ₹299 per month | Unlimited history, Node, routines, more included AI (capped), phone app |
| **Team** | Startups, agencies, consultancies, edtech companies, research labs | $12 per member per month (annual), $15 monthly | ₹499 per member per month | Organization, admin, roles, client guests (free), org spaces, 2FA enforcement, audit view, integrations, pooled included AI with a hard cap |
| **Professional** (Legal, Accounting, Engineering editions) | Firms with confidentiality duties | $30 per member per month | ₹1,499 per member per month | Team, plus private AI setup, answers that cite sources, DOCX redlines, matter or engagement structure, time capture, client portal, vertical templates |
| **Team Server** (self-hosted) | Confidentiality-first firms, larger companies | From $2,500 per server per year (up to 25 users), then $8 per user per month | From ₹1,50,000 per year | Every feature, running on the customer's own server, with updates, email support and a setup call |

**Rules that apply to every plan**
- **No markup on AI** the customer brings (their own Claude, ChatGPT, Codex or Cursor plans; their own API keys).
- **Hard caps** on anything metered, with a usage dashboard.
- **Guests are free** (clients, students, collaborators who only view, comment or approve).
- **Annual discount** of about 20%. **Startup discount** (under 2 years old, or in an incubator): 50% off the first year.
- **Education and non-profit discount:** 50%.

## 2. The design-partner deal (first 10 customers in each segment)

| You give | They give |
|---|---|
| Team (or the India Firm pack) free for 6 months, then 50% off for the next 12 | A 30-minute feedback call every week (or two weeks) for 8 weeks |
| Direct WhatsApp or Slack access to the founder | Permission to write a case study (anonymous if they prefer) |
| Their top feature request prioritised, if it fits the roadmap | 2 referrals or a reference call when they're happy |
| Free migration help (import from Notion, Linear, Jira or Clio) | Honest usage: at least 3 people using it weekly |

Put this in a one-page agreement (it isn't a contract, just a shared expectation) and keep it in the CRM.

## 3. Pilots (for mid-size customers)

- **Length:** 30 days, one team of 5–15 people.
- **Success criteria written up front** (examples: "every client meeting produces tracked actions", "agent runs reviewed in Ensemble", "weekly status report drafted automatically").
- **Kickoff call → week-2 check-in → day-30 review → proposal.** Keep the price fixed during the pilot.
- A paid pilot ($500–1,500, credited against year one) filters out tyre-kickers once demand exists. Keep pilots free in wave 1.

## 4. Services that unlock deals (for revenue and learning)

| Service | Price idea | Who it's for |
|---|---|---|
| Setup and import (Notion, Linear, Jira, Clio, Drive) | $300–1,000 one-time (free for design partners) | Teams that fear switching |
| Custom skills and templates for their workflow | $500–2,000 | Law firms, agencies, labs |
| Team Server installation | Included in the first year, then $500 per upgrade visit if they want hands-on help | Self-host customers |

## 5. What not to offer yet
- Financially backed SLAs, custom contracts with unlimited liability, on-premises installs at sites you can't reach remotely, or per-seat discounts below the floor of $6 per user per month.
