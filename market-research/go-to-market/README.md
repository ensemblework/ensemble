# Go-to-market: how Ensemble reaches each customer

Written 10 December 2026. This folder turns the research in `../professions/` and `../selling-to-companies/` into **outreach playbooks**. Each file answers *how* to reach a segment, not just *who* they are: where to find them, what to offer, what to say, the steps from first contact to paying customer, and how to scale it.

Everything here is a **plan** (my recommendation), written for a solo founder with a small budget, based in India and selling both in India and abroad.

> **Update, 12 December 2026: India first.** The plan now starts with Indian **CA and tax firms**, **tech startups of 5–20**, **small law firms and solo advocates**, and **agencies**, sold through founder-led outreach (email, LinkedIn, X, Reddit, WhatsApp communities) with paid ads under $50 a month. US, UK and UAE startups come after (`international/us-uk-uae.md`). Pricing is now capped plans at $5, $8 and $15 with every tab on every plan (`foundations/01-offers-and-pricing.md` §0).
>
> **Change in direction:** `../00-tldr.md` recommended leading with solo developers who run their own coding agents. Leading with Indian CA, law and agency firms instead means the document-agent story (draft, review, file with Apply and Undo) and the free client-guest role matter more than the Code tab in the first 90 days. The developer wedge stays the lead story abroad.

---

## Folder map

```
go-to-market/
├── README.md                          ← you are here: principles, order, the 12-month plan
├── foundations/                       ← read first; every playbook relies on these
│   ├── 01-offers-and-pricing.md       what we sell, to whom, at what price; design-partner deal
│   ├── 02-sales-assets-and-tools.md   website, demo, trust page, CRM, email setup, templates
│   ├── 03-hosting-and-scaling.md      hosting stages as customers grow; regions; self-host; costs
│   └── 04-pipeline-and-metrics.md     funnel stages, weekly numbers, how to review them
├── individual-developers/
│   └── individual-developers.md       solo devs and builders (bottom of the funnel, top of reach)
├── tech-startups/
│   ├── 01-small-5-to-20.md            first paying segment
│   ├── 02-mid-20-to-100.md            second wave; needs org and admin features
│   └── 03-large-100-plus.md           land with one team; needs SSO and a security review
├── non-tech-businesses/
│   ├── 01-small-under-20.md           agencies, consultancies, small service firms
│   ├── 02-mid-20-to-200.md            multi-team businesses
│   └── 03-large-200-plus.md           enterprises: later, through partners
├── law-firms/
│   ├── 01-small-firms-and-in-house.md solo to 20 lawyers, plus in-house counsel at startups
│   └── 02-mid-size-firms.md           20 to 200 lawyers
├── ca-firms/
│   └── ca-and-tax-firms.md            CA and tax firms in India (new, 12 Dec 2026)
├── edtech/
│   └── edtech-and-education.md        edtech startups, coaching institutes, teachers
├── international/
│   └── us-uk-uae.md                   when and how to expand abroad (new, 12 Dec 2026)
└── researchers/
    └── researchers-and-labs.md        PhD students, research labs, R&D teams
```

> **15 December 2026:** 13 more profiles, ranked by how easy they are to reach, with needs, features, channels and pricing, are in `../new-profiles/` (waves A to C there slot into the waves below). The monetization plan for every segment, including AI credits and limits per plan, is in `../monetization/`.

---

## The order to run them in

You can't run eleven playbooks at once. Each segment's proof makes the next one easier to sell, so run them in waves.

| Wave | When | Segments | Why this order |
|---|---|---|---|
| **0: Get ready** | Weeks 0–4 | none | Fix trust blockers, build sales assets, set up hosting (`foundations/`). Outreach before this wastes your first impressions. |
| **1: Prove it** | Months 1–3 | Individual developers · Small tech startups (5–20) · Researchers (labs) | Fastest to sign up, no procurement, closest to what the product does best. Goal: **10 design partners, 3 case studies, first revenue.** |
| **2: Expand by word of mouth** | Months 3–6 | Small non-tech (agencies, consultancies) · Small law firms and in-house counsel · Edtech startups | Uses wave 1 proof. Needs Organizations, client guests and private AI. |
| **3: Move up-market** | Months 6–12 | Mid tech startups (20–100) · Mid non-tech · Mid law firms | Needs admin, SSO through Google and Microsoft, billing, Team Server, a security pack |
| **4: Enterprise and partners** | Month 12+ | Large startups (100+) · Large non-tech | Needs SOC 2 (paid for by revenue), partners and resellers |

### India-first order (12 December 2026)

| Rank | Segment | Who decides | Ensemble hook | Start |
|---|---|---|---|---|
| 1 | CA and tax firms (2–30 staff) | Founding or managing partner | Compliance calendar, client request tracker, meeting notes to tasks | Month 1 |
| 2 | Tech startups (5–20) | Founder or CTO | Tasks and docs become briefs for their own coding agents | Month 1 |
| 3 | Small law firms and solo advocates | Senior partner or the advocate | Matter spaces, hearing dates, drafts that cite the matter's own files | Month 2 |
| 4 | Agencies and consultancies (under 20) | Owner | One space per client, free client guests, weekly update drafted | Month 2 |
| 5 | Edtech startups and coaching institutes | Founder or centre head | Course pipeline, faculty schedule, test papers drafted from syllabus | Month 3 |

Roles cut across all of these: PAs and executive assistants, operations managers, founders and consultants are often the first to sign up (`../professions/05-managers-agencies-and-small-businesses.md` §8a).

Market size in India: 4,23,105 ICAI members, about 1,61,565 in practice (1 April 2025, [Juris Hour](https://www.jurishour.in/columns/india-has-around-4-23-lakh-active-ca/)); about 2 million enrolled advocates (estimate, [eCourtsIndia](https://blogs.ecourtsindia.com/2026/04/17/district-court-lawyers-forgotten-market/)); over 2.23 lakh recognised startups on 31 March 2026 ([Angel One](https://www.angelone.in/news/economy/startup-count-crosses-2-23-lakh-as-india-recognises-55-200-entities-in-fy26-employment-expands)).

---

## Ten principles behind every playbook

1. **Warm before cold.** Intros, communities and content convert far better than cold email. Cold email is one channel among six, never the only one.
2. **Design partners before customers.** The first 10 users of each segment get a deal (free or discounted for 6 months) in exchange for weekly feedback, a case study and a reference call.
3. **Sell one loop, not seventeen features.** Each segment gets *one* demo story (for example, a meeting turns into tasks, an agent does the work, and you review the evidence).
4. **Land small, then expand.** Start with one team or one practice group, prove value in 2–4 weeks, then grow seats.
5. **Proof compounds.** Every win becomes a case study, a logo, a quote, a template and a referral. The playbooks show where to reuse each one.
6. **Free guests spread the product.** Clients, students and collaborators invited for free are the cheapest acquisition channel.
7. **Price by segment, never mark up AI.** See `foundations/01-offers-and-pricing.md`.
8. **Trust is part of the pitch.** A no-content-logging default, the Trust page, local-only and self-host options open doors that certifications would otherwise open.
9. **Track everything in one pipeline.** One CRM, one weekly review (`foundations/04-pipeline-and-metrics.md`).
10. **Founder-led until it repeats.** Don't hire sales until one segment converts the same way ten times in a row.

---

## A 12-month plan on one page

| Month | Outreach focus | Product prerequisites (from earlier research) | Target by end of month |
|---|---|---|---|
| 1 | Get ready: assets, Trust page, CRM, the 50 warmest contacts | Activity log off by default; hosting moved; status page | 50 warm contacts listed; landing page live |
| 2 | Developers (launch content), small tech startups (warm intros), 2 research labs | Organizations v1, billing v1 | 5 design partners |
| 3 | Same, plus the first case study; HN or Product Hunt launch | Team onboarding path | 10 design partners, 3 paying |
| 4 | Agencies and consultancies; in-house counsel at partner startups | Client guests, approvals | 15 paying teams |
| 5 | Small law firms (India and US design partners); edtech startups | Private AI setup, citations | 2 law firms in pilot |
| 6 | Referrals and the template marketplace; first partner (reseller or bar association) | DOCX fidelity, time capture | 25–30 paying teams, ₹/$ MRR milestone set |
| 7–9 | Mid tech startups (20–100); mid agencies | Admin console, Google and Microsoft SSO, Team Server | 50 paying teams; 2 Team Server customers |
| 10–12 | Mid law firms; security pack; plan SOC 2 if revenue allows | Policies, audit export | 80–100 paying teams; SOC 2 decision |

These targets are illustrative and meant to be adjusted after each monthly review.

---

## First 90 days, India first (12 December 2026)

Goal: **10 design partners in India (at least 4 CA or law firms), 3 case studies, the first 20 paying users.**

**Weeks 1–2: get ready**
- Pick the plan caps and build the usage meter and soft upgrade prompt
- Make the four free templates: CA client tracker, matter and hearing dates, agent brief, weekly status
- Record one 60-second video per segment (CA, law, startup, PA)
- Buy the sending domain, set up SPF, DKIM and DMARC, and start warming it
- Set up a Sales project in Ensemble and list the 50 warmest contacts
- Add UTMs and a sign-up source field on the marketing site

**Weeks 3–6: first conversations**
- Ask the 50 warm contacts for one intro each
- Start the weekly outreach targets (`foundations/04-pipeline-and-metrics.md` §2a): about 80 emails, 80 LinkedIn connections, daily X replies
- List on Peerlist, Indie Hackers, DevHunt and AlternativeTo
- Offer one free talk to an ICAI branch study circle or a bar association tech committee
- Sign the first 5 design partners

**Weeks 7–10: first proof**
- Run the Meta India click-to-WhatsApp test for CA and agency owners (`../advertising/README.md` §4a)
- Turn on billing in INR and USD, with Razorpay for India
- Write the first case study with a CA or law design partner
- Start the referral bonus

**Weeks 11–13: launch and review**
- Launch on Product Hunt with the case study and templates
- Run the LinkedIn boost to CA and law partners
- Review every channel by cost per activated user; keep the best two
- Decide whether the UAE readiness checks are close

---

## Related research
- Who each profession is and what they need: `../professions/`
- What companies need before they'll pay: `../selling-to-companies/selling-to-startups-and-companies.md`
- Paid advertising on a $50 monthly budget: `../advertising/README.md`
- Competitors: `../02-competitor-landscape.md`, `../07-all-apps-by-category.md`
