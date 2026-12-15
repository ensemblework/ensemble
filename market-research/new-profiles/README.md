# New customer profiles: who else Ensemble should go after

Written 15 December 2026, against Ensemble 0.9.21 on `main`. This folder adds **13 profiles that the earlier research does not cover, or covers only in a line**, ranks them by how easy they are to reach, and plans the market research around each one: what they need, which Ensemble features they would value (existing and new), how to reach them, and what they would pay. The monetization plan that ties every profession, old and new, to AI features, usage limits and revenue is in `../monetization/`.

**Recommendation** marks my judgement. Everything else comes from the code, the docs in `docs/`, or the sources in `12-sources.md`.

## What was already covered, and what this folder adds

| Already covered (keep using these files) | Where |
|---|---|
| Software engineers, builders, tech startups | `../professions/06-…`, `../go-to-market/tech-startups/` |
| Lawyers and law firms | `../professions/01-…`, `../go-to-market/law-firms/` |
| CA and tax firms (India) | `../go-to-market/ca-firms/ca-and-tax-firms.md` |
| Teachers, schools, edtech, coaching | `../professions/02-…`, `../go-to-market/edtech/` |
| Students, research labs (short playbook) | `../professions/03-…`, `../go-to-market/researchers/` |
| Managers, agencies, consultancies, SMBs; PAs, ops managers, founders | `../professions/05-…` (§8a for roles) |
| Civil, mechanical and site engineers | `../professions/04-…` |

The earlier files treat **researchers** as one short playbook and **freelancers**, **analysts** and **consultants** as one row each. Akash asked for researchers (tech and non-tech) and other easy-to-reach profiles in detail, so this folder splits researchers into two files and adds eleven profiles that have no file yet.

## The ranking

Each profile is scored 1–5 on five things. **Reach** and **Speed** together say how easy it is to get them; the weighted total adds fit and money.

| Factor | Weight | 5 means |
|---|---|---|
| **Reach** | 30% | Public lists, dense online communities, can be contacted for free |
| **Speed** | 20% | Signs up alone, no procurement, decides in a day |
| **Fit today** | 25% | Ensemble's current features already do most of the job |
| **Pay** | 15% | Pays for tools out of their own or their firm's pocket |
| **Spread** | 10% | Brings others in (guests, students, portfolio companies, readers) |

| Rank | Profile | File | Reach | Speed | Fit | Pay | Spread | Score | Ease of reach |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Open-source maintainers | `05-open-source-maintainers.md` | 5 | 5 | 5 | 1 | 5 | **4.40** | Very easy |
| 2 | Freelancers and solo professionals | `03-freelancers-and-solo-professionals.md` | 5 | 5 | 4 | 3 | 4 | **4.35** | Very easy |
| 3 | Tech researchers (AI/ML and computational students, labs, independent researchers, data scientists) | `01-researchers-tech.md` | 5 | 4 | 5 | 2 | 4 | **4.25** | Very easy |
| 4 | Product managers | `06-product-managers.md` | 4 | 4 | 5 | 4 | 4 | **4.25** | Easy |
| 5 | Content creators and newsletter writers | `04-content-creators-and-newsletter-writers.md` | 5 | 5 | 3 | 2 | 3 | **3.85** | Very easy |
| 6 | Company secretaries (India) | `07-company-secretaries.md` | 4 | 3 | 4 | 4 | 3 | **3.70** | Easy |
| 7 | Data and business analysts | in `01-researchers-tech.md` §2e | 4 | 3 | 4 | 3 | 3 | **3.55** | Easy |
| 8 | UX and market researchers | in `02-researchers-non-tech.md` §2c–2d | 4 | 3 | 3 | 4 | 3 | **3.45** | Easy |
| 9 | Patent agents and IP professionals | `10-patent-and-ip-professionals.md` | 3 | 3 | 4 | 5 | 2 | **3.45** | Medium |
| 10 | Non-tech academic researchers (social sciences, humanities, management, public health) | `02-researchers-non-tech.md` §2a | 4 | 3 | 3 | 2 | 4 | **3.25** | Easy |
| 11 | Incubators, accelerators and angel networks | `08-incubators-accelerators-and-investors.md` | 3 | 2 | 3 | 3 | 5 | **3.00** | Medium (but one deal brings a cohort) |
| 12 | Policy researchers and think tanks | in `02-researchers-non-tech.md` §2b | 3 | 2 | 3 | 3 | 2 | **2.70** | Medium |
| 13 | NGOs and CSR teams | `09-ngos-and-csr-teams.md` | 3 | 2 | 3 | 1 | 3 | **2.50** | Medium |

Scores are my judgement from the evidence in each file. Change a weight and the order moves: if revenue matters most this quarter, put Pay at 30% and product managers, company secretaries and patent professionals rise above maintainers and creators.

## Waves (Recommendation)

These slot into the India-first plan in `../go-to-market/README.md` without replacing it. The CA, startup, law and agency waves stay first for revenue; the profiles below are cheaper to reach and fill the funnel around them.

| Wave | When | Profiles | Role in the plan |
|---|---|---|---|
| **A** | Months 1–3, alongside CA and startups | Open-source maintainers, tech researchers, freelancers, product managers, creators | Fast sign-ups, public proof, templates and case studies. Mostly Free and Plus. Product managers are the paid one. |
| **B** | Months 2–5 | Company secretaries (sell with CA firms), data analysts, UX and market researchers, non-tech academics, incubators (as a channel to startups) | Paid seats in firms; incubators bring whole cohorts of startups |
| **C** | Months 5–9 | Patent and IP professionals, policy think tanks, NGOs and CSR teams | Higher price or grant-funded; need private AI, citations and client guests first |

## Features that serve many new profiles at once (Recommendation)

The full matrix with effort and plan placement is in `../monetization/01-ai-features-catalog.md`. These six unlock the most profiles per unit of work:

| Feature | Profiles it unlocks | Builds on |
|---|---|---|
| **Semantic search with citations to your own files** ("no source, no claim") | All researchers, PMs, CS, patent, policy, NGOs | Unused pgvector columns (`docs/03` §5) |
| **Transcription and qualitative coding** (tag quotes in interviews, cluster into themes) | UX and market researchers, non-tech academics, PMs, creators, NGOs | Meeting notes import; no transcription today (`docs/00`) |
| **Literature matrix and citation styles** (APA, IEEE, Bluebook, BibTeX export) | All researchers, patent, policy | Zotero connector, arXiv and Semantic Scholar search (exist) |
| **Client and stakeholder guests with an approval step** | Freelancers, CS, patent, agencies, incubators, NGOs | Sharing and guests (`docs/29`) |
| **Compliance and deadline calendars as templates** (MCA, GST, patent office, grant dates) | CS, patent, NGOs, incubators, researchers | Routines and reminders (exist) |
| **Survey and CSV to dataset to plot** | Data analysts, market researchers, NGOs, social scientists | Datasets and Plots (exist), CSV import (exists) |

## Not a fit, or later

| Profile | Why not now |
|---|---|
| Wedding and event planners | Work runs on WhatsApp and calls with vendors; little document or research work. Revisit after WhatsApp notifications ship. |
| Real estate agents, D2C sellers, recruiters | CRM-shaped work and personal data (see `../professions/07-professions-to-add-next.md`) |
| Clinicians, therapists, clinical research coordinators | Health data. Avoid until certified. |
| School students under 18 | Minors' data rules |

## Read next
- `11-validation-research-plan.md`: how to test every claim here with interviews, a survey and smoke tests in six weeks, before building.
- `../monetization/README.md`: the money side for every profession.
