# Tracking and budget rules

If you can't tell which $10 brought a sign-up, you can't spend the next $10 well. This file sets up measurement for free.

## 1. What to measure

| Step | Metric | Where it comes from |
|---|---|---|
| Seen | Impressions, CPM | Ad platform |
| Clicked | Clicks, click-through rate (CTR), cost per click (CPC) | Ad platform |
| Landed | Landing-page visits (by UTM) | Website analytics |
| Signed up | Sign-ups by UTM, **cost per sign-up** | Website analytics + sign-up form |
| Activated | Created a space + used it on 3 days in the first week (or connected an agent through MCP) | Product database (counts only) |
| Paid | First payment; **cost per paying customer (CAC)** | Billing (or manual record until billing exists) |

The number that matters is **cost per activated user**, and later **CAC**. Cheap clicks that don't sign up are worthless.

## 2. Free tracking setup (one afternoon)

1. **UTM on every ad link.** Format: `?utm_source=reddit&utm_medium=paid&utm_campaign=2026-02-dev-claudecode&utm_content=demo-a`.
2. **Website analytics** on the marketing site only: PostHog (free tier), Plausible or Umami (self-hosted). Keep the first-touch UTM in a cookie or local storage and attach it to the sign-up request.
3. **Store the source at sign-up**: add an optional `signupSource` field (UTM values only, no tracking IDs). Update the matching doc in `docs/` if this field is added, per the repo rule.
4. **Ad pixels** (Meta Pixel, Reddit Pixel, X Pixel, LinkedIn Insight Tag): only on marketing pages, only after cookie consent where required (EU and UK visitors). Never inside the app. Fire one event: `SignUp`.
5. **A simple spreadsheet** (one row per experiment): date, platform, segment, ad, spend, impressions, clicks, sign-ups, activated, paid, notes. Review every Sunday.
6. **Ask on sign-up:** "Where did you hear about us?" (free text). Many people won't remember, but those who do tell you more than a pixel.

## 3. Targets (starting points; adjust after month 3)

*Updated 12 December 2026 for the capped plans in `../go-to-market/foundations/01-offers-and-pricing.md` §0 (Plus $5, Pro $8, Team $15, India Firm pack ₹1,499; the $30 plan is dropped).*

| Segment | Max cost per sign-up | Max cost per activated user | Max CAC (paying) |
|---|---|---|---|
| Developers (global) | $5 | $15 | $24 (3 months of Pro at $8) |
| Startup teams | $8 | $25 | $225 per team (5 seats × $15 × 3 months) |
| Agencies (India) | ₹300 | ₹800 | ₹4,500 per team |
| CA and law firms (India) | ₹300, or ₹100 per WhatsApp chat | ₹800 | ₹4,500 per firm (Firm pack ₹1,499 × 3 months) |
| Law firms (abroad, later) | $20 per demo request | — | $135 per firm (3 seats × $15 × 3 months) |
| Solo users on Plus (India) | ₹100 | ₹300 | ₹600 (Plus ₹199 × 3 months) |
| Teachers (India) | ₹50 | ₹150 | ₹900 |
| Students | ₹20 | ₹60 | Free plan: no CAC target; aim for word of mouth |

Rule of thumb: CAC under **3 months of revenue** from that customer is healthy at this stage.

## 4. Kill and scale rules

**Kill an ad when any of these is true:**
- 1,000 impressions and CTR under 0.5% (Reddit, Meta) or under 0.3% (LinkedIn).
- $15 spent and zero sign-ups.
- The comments are mostly negative or confused. Read them; they explain why.

**Keep an ad when:**
- CTR is above the platform average and cost per sign-up is within target.

**Scale (spend more on that ad next month) when:**
- It hit target cost per activated user for 2 experiments in a row, **and**
- At least one paying customer came from it.

**Stop all paid ads for a month when:**
- Two experiments in a row produce no activated users. Fix the product or landing page first.

## 5. Monthly routine (30 minutes on the 1st)

1. Check last month's spreadsheet row.
2. Decide: kill, repeat, or scale.
3. Pick this month's single experiment from `README.md` §4.
4. Prepare 2–3 creatives from the month's best organic posts.
5. Set the campaign end date before it starts, so money can't keep spending by accident.
6. Set a platform-level **account spending limit** of $50 (Meta, X and Reddit all support limits).
