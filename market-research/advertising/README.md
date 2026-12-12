# Advertising on $50 a month

Written 10 December 2026. This folder plans **paid advertising** for Ensemble with a budget of about **$50 (about ₹4,300) a month**, spent only when it produces sign-ups or sales. It complements the outreach playbooks in `../go-to-market/`, where most growth comes from channels that don't need paid ads.

Platform costs are published 2026 benchmarks (sources in `01-platform-guide.md`). Everything else is my **recommendation**.

---

## Folder map

```
advertising/
├── README.md                      ← strategy, budget rules, 12-month calendar
├── 01-platform-guide.md           every platform: minimums, typical costs, verdict on $50
├── 02-creative-and-copy.md        what to show: formats, scripts, headlines, landing pages
├── 03-tracking-and-budget-rules.md UTMs, pixels (privacy-safe), kill and scale rules
└── by-segment/                    who to target, where, with what, for how much
    ├── individual-developers.md
    ├── tech-startups.md
    ├── non-tech-businesses.md
    ├── law-firms.md
    ├── edtech-teachers-and-coaching.md
    ├── students.md
    ├── researchers.md
    └── engineers-aec.md
```

---

## 1. The hard truth about $50

- **Ad platforms need data to optimise.** Reddit suggests a daily budget of about 3× your target cost per action, Meta about 5× your target cost per result, and B2B advertisers on Reddit often need $20–30 a day before the data means much. $50 a month is below every platform's "learning" budget.
- **So $50 can't be a growth engine. It can be:**
  1. a **booster** for content that already works without paying (proven posts, demo clips), so the right people see them;
  2. a **monthly experiment** that answers one question ("do agency owners in India click on 'client updates write themselves'?");
  3. **retargeting** people who already visited the site (cheap, warm).
- **Never pay to find product–market fit.** Pay only to amplify something people already respond to.

## 2. Ten budget rules

1. **One experiment a month:** one platform, one segment, one message, one landing page.
2. **Boost winners only.** A post qualifies for paid boosting if it was in your top 10% by engagement without paying.
3. **Concentrate the spend.** $5 a day for 10 days beats $1.60 a day for 30 days: the platform gets enough data in a short window.
4. **Cheapest audience that can pay.** Indian audiences cost far less per click, but pay less. Test messages cheaply in India, then spend on paying markets (US, UK, EU, Singapore, Gulf) only for segments with proven conversion.
5. **Free first.** Use every no-cost channel before paying: listings, launches, communities (see `by-segment/`).
6. **Track every rupee or dollar** with UTMs and a sign-up event (`03-tracking-and-budget-rules.md`).
7. **Kill fast.** Stop an ad after 1,000 impressions with a click-through rate under 0.5%, or after $15 with zero sign-ups.
8. **Scale only from revenue.** When ads pay back, reinvest a fixed share (for example 20%) of the new monthly revenue they brought in. Never increase ad spend from savings.
9. **Respect the privacy promise.** Ad pixels go on the **marketing website only**, never inside the app. Ensemble's pitch is "we don't collect your work," so tracking users inside the product for ads would undercut it.
10. **Prefer "earned" placements over bought ones.** A newsletter mention, a Show HN, a creator video or a listing on an AI-tools directory usually beats a banner.

## 3. Which platforms for whom (summary)

| Segment | Best paid channel on $50 | Second choice | Don't use |
|---|---|---|---|
| Individual developers | **Reddit** (subreddit targeting) | **X** (boost demo clips) | Meta, LinkedIn |
| Tech startup founders and CTOs (5–20) | **X** (follower and keyword targeting) | LinkedIn boost (5 days, once a quarter) | Meta, Google Search |
| Mid and large startups | None (account-based outreach) | LinkedIn boost of a case study | Everything else |
| Agencies and consultancies (non-tech, small) | **Meta in India** (Facebook and Instagram) | LinkedIn boost | Google Search |
| Mid and large non-tech | None (events, partners) | LinkedIn boost | — |
| Law firms | **LinkedIn boost** (job title and industry targeting) | A small legal newsletter sponsorship | Google Search (legal keywords cost about $7–23 a click) |
| Teachers, coaching institutes, edtech | **Meta in India** (Instagram Reels, click-to-WhatsApp) | YouTube Shorts organic | LinkedIn |
| Students | Spend nothing (ambassadors, Reels organic) | Meta India during exam or semester start | Everything else |
| Researchers | Spend nothing (papers, conferences) | Reddit r/MachineLearning or r/PhD | Meta, LinkedIn |
| Civil, mechanical and AEC engineers | Spend nothing until the role exists | LinkedIn boost later | — |

**Facebook Marketplace:** not a fit. Marketplace is for physical goods; Marketplace ads can't be bought on their own (only together with the Facebook feed); and people there are shopping for items, not work software. See `01-platform-guide.md`.

## 4. A 12-month advertising calendar

Each month spends **at most $50**, and only if the month's precondition is met. Otherwise the money stays unspent.

| Month | Experiment | Segment | Precondition | Success = |
|---|---|---|---|---|
| 1 | **None.** Install tracking; post organically every day; collect winners | — | — | 3 posts with strong organic engagement |
| 2 | Reddit: $5 a day for 10 days in AI-coding subreddits | Developers | 5-minute install works; landing page live | Cost per sign-up under $5 |
| 3 | X: boost the best demo clip, plus retargeting at $1 a day; **Product Hunt launch (free)** | Developers and startup founders | A proven clip | Cost per sign-up under $8; 1 team trial |
| 4 | Meta India: 20-second "client update writes itself" Reel to agency owners | Small agencies and consultancies | Client guest role live | Cost per demo booked under $15 |
| 5 | LinkedIn: boost a "using AI without waiving privilege" post to law-firm partners (5 days × $10) | Law firms | Private AI and citations live; checklist PDF | 3+ demo requests |
| 6 | Meta India: teacher Reel (Hindi and English versions), plus click-to-WhatsApp for coaching owners | Teachers and coaching | Teacher skills live | Cost per sign-up under ₹50 |
| 7 | Re-run month 2 or 3, whichever had the lowest cost per activated team | Best performer | A winner exists | Same or better |
| 8 | X or LinkedIn: boost the first case study | Tech startups | A case study | 5 team trials |
| 9 | Small newsletter sponsorship ($25–50) in an AI-coding or legal-tech newsletter | Developers or lawyers | A sponsor-ready landing page | Cost per sign-up under $10 |
| 10 | Retargeting only (X and Meta, $1–2 a day): site visitors who didn't sign up | All | 1,000+ monthly site visitors | Cost per sign-up under $5 |
| 11 | Repeat the best two experiments | Best performers | — | — |
| 12 | **Review the year.** Set next year's budget as 10–20% of the revenue that ads brought in | — | — | A clear budget rule |

## 4a. India-first version of the calendar (added 12 December 2026)

The go-to-market plan now starts with Indian CA firms, small law firms, agencies and small tech startups (`../go-to-market/README.md`). For the first six months, use this calendar in place of months 1–6 above; months 7–12 carry on as before.

### Where each dollar goes
| Item | Monthly cost | Why |
|---|---|---|
| Sending domain (about ₹800 a year, my estimate) | about ₹70 ($1) | Keeps cold email off ensemblework.com |
| One Google Workspace Business Starter inbox, flexible plan | ₹383.50 with GST ($4.50); ₹318.60 on the annual plan ([Leads Monky](https://leadsmonky.com/google-workspace-pricing-india/)) | Reputable sending |
| One paid experiment | up to ₹3,800 ($45) | One platform, one segment, one message, one landing page |
| Unspent money | stays unspent | Never top up a losing month |

Indian ad invoices add 18% GST on some platforms, LinkedIn among them (`01-platform-guide.md`), so plan the experiment at about $38 before tax.

### First six months
| Month | Free launches and organic | Paid experiment (at most $45) | Segment | Success looks like |
|---|---|---|---|---|
| 1 | Peerlist, Indie Hackers, DevHunt, AlternativeTo and free G2 and Capterra profiles; post daily on LinkedIn and X | None; set up UTMs and the sign-up source field | All | 3 posts that do well without paying |
| 2 | Share free CA and law templates in groups; start the referral offer | Meta India: click-to-WhatsApp Reel to CA and agency owners, about ₹150 a day for 20 days | CA firms, agencies | Cost per WhatsApp chat under ₹100; 5 demo calls |
| 3 | Product Hunt launch; Show HN for the agent loop | LinkedIn: boost the best organic post for 4 days at $10 a day to Partner and Founder titles at accounting and law practices of 2–50 in India | CA and law partners | 3 or more demo requests |
| 4 | Write the first case study | Reddit: $5 a day for 8 days in r/SaaS, r/startups and r/SideProject with a demo clip | Startups, global builders | Cost per sign-up under $5 |
| 5 | Guest posts on CAclubindia and Lawctopus | X: boost the best demo clip, plus site retargeting at $1 a day | Startups, PAs, founders | Cost per sign-up under $8 |
| 6 | Review all channels | Repeat the cheapest month by cost per activated user | Best performer | Same or better |

Uneed and Fazier also offer free launches, and BetaList takes paid submissions only ([Superframeworks](https://superframeworks.com/articles/best-product-hunt-alternatives)).

### Creative for each platform
| Platform | Format | Idea |
|---|---|---|
| Instagram and Facebook (India) | 20-second Reel, Hindi and English versions | "GST month in a CA office": WhatsApp chaos, then one board with every client's status |
| LinkedIn | Carousel or text post | "5 follow-ups juniors forget in GST month, and how we track them" |
| X | 30–60 second screen recording | A meeting note turns into tasks, an agent does one, you press Apply |
| Reddit | Helpful post in an allowed thread, with a clip | "I built a free tracker for small CA firms; what's missing?" |
| YouTube Shorts | Organic only | Weekly how-to clips per profession |

### Free growth loops worth more than ads
- **Referrals:** each friend who signs up gives both people a bigger cap for 3 months (see `../go-to-market/foundations/01-offers-and-pricing.md` §0.3).
- **Free client guests:** every client a CA, lawyer or agency invites sees "Made with Ensemble" on shared pages.
- **Template gallery:** CA, law, agency and PA templates published as public links that open in Ensemble.
- **Talks:** free 30-minute sessions for ICAI branch study circles, bar association tech committees and startup communities on using AI safely with client work.

With entry prices of $5 to $8, three months of revenue is only $15 to $24 per paying user, so outreach and referrals, not ads, must bring most customers.

## 5. When to spend more than $50

Raise the budget only when **all** are true for a segment:
- Cost per paying customer (CAC) is below about **3× the customer's monthly revenue**. A 5-seat Team at $15 a seat brings in $75 a month (or an India Firm pack at ₹1,499), so up to about $225 per paying team is acceptable.
- At least **3 paying customers** came from ads in that segment.
- The landing page converts at least **5%** of ad clicks into sign-ups.

Then double the budget for that one experiment (not all of them) and check again after a month.
