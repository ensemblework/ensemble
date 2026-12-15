# Build order: what to build for revenue, and when

*Part of `market-research/monetization/`. Written 15 December 2026. **Recommendation** throughout. Effort is a rough size: S (days), M (one to three weeks), L (a month or more) for a small team. It sits on top of the trust and hosting work already planned in `../selling-to-companies/` and `../go-to-market/foundations/03-hosting-and-scaling.md`.*

## Phase 0: Weeks 0–4. Be able to charge

Nothing else earns money until this exists.

| # | Build | Effort | Unlocks |
|---|---|---|---|
| 0.1 | Plans and subscriptions in the database; Razorpay (India) and Stripe or Paddle (abroad); GST invoices | M | All revenue |
| 0.2 | Per-plan credit allowances and pooled team allowances, replacing the single `monthlyCredits` (`apps/hub-api/src/included/`) | S–M | Plans with different AI limits |
| 0.3 | Lower the free allowance (20,000 → 300 credits) with a month's notice to current users | S | Protects margin and stops a few accounts pausing included AI for everyone |
| 0.4 | Top-up ledger and purchase | S | Heavy users stay |
| 0.5 | Usage meters on create buttons and the assistant ("1,240 of 2,000 credits", "4 of 5 diagrams") | S | Upgrade prompts |
| 0.6 | Upgrade triggers from `03-monetization-by-profession.md` §3 | S | Conversion |
| 0.7 | Update `docs/33_INCLUDED_AI.md` and the pricing page in the same change | S | Honest docs |

## Phase 1: Months 1–3. The features India's first paying firms need

| # | Build | Effort | Professions unlocked | Plan it sells |
|---|---|---|---|---|
| 1.1 | **Compliance and deadline calendar templates** (GST, TDS and ITR for CA; MCA and board-meeting dates for CS; patent dockets later), built on routines and reminders | S | CA, CS, IP, NGOs | Firm pack |
| 1.2 | **Client request tracker** and client guests with an approval step | S–M | CA, CS, agencies, freelancers | Firm pack, Plus, Team |
| 1.3 | **Document agents** packaged as one-click actions (summarise, extract dates and tasks, draft notice or minutes) | M | All professional services | Plus and up |
| 1.4 | **New onboarding roles or template sets:** Accountant, Company secretary, Researcher, Product manager, Freelancer or consultant, Creator, and an "Other" path | S–M | All new profiles | Free → paid |
| 1.5 | **Client portal view** (a clean page per client with status, files and Approve) | M | Freelancers, agencies, CA, CS | Plus, Team |
| 1.6 | **Time tracking** and timesheet export | S | Law, CA, CS, agencies, freelancers | Plus |

## Phase 2: Months 3–6. The features research and product people need

| # | Build | Effort | Professions unlocked | Plan or meter |
|---|---|---|---|---|
| 2.1 | **Semantic search with citations** (fill the pgvector columns; "no source, no claim") | M | Everyone; essential for law, CS, researchers, PMs | Index size by plan |
| 2.2 | **Transcription** (upload audio or video; speaker labels; timestamps) with the minutes meter | M | UX, market, academics, creators, PMs, CS | Minutes |
| 2.3 | **Experiment log** linked to runs, datasets and plots | M | Tech researchers, data scientists | Free; lab licence |
| 2.4 | **Literature and prior-art matrix** with cited cells | M | Researchers, IP, policy | Credits |
| 2.5 | **PRD to agent-ready briefs** and a decision log | S–M | PMs, startups | Pro, Team |
| 2.6 | **Triage assistant** for GitHub issues (drafts only) | M | Maintainers, startups | Free |

## Phase 3: Months 6–9. Higher-value professional features

| # | Build | Effort | Professions unlocked | Plan or service |
|---|---|---|---|---|
| 3.1 | **Private AI setup in one screen** (own Azure OpenAI, Bedrock or Anthropic key with zero retention, or local models) | M | Law, CA, CS, IP, consultancies | Team; setup service |
| 3.2 | **DOCX redline and compare** | L | Law, IP, CA, consultants | Pro, Team |
| 3.3 | **Qualitative coding and insight cards** linked to tickets | M | UX, market research, academics, PMs | Plus, Team |
| 3.4 | **Survey import presets and report builder** with citations, exporting DOCX or PDF | M | Market research, NGOs, CSR, policy | Pro, Team |
| 3.5 | **Feedback inbox** from Slack, Intercom, Zendesk, Front and HubSpot | M | PMs | Pro, Team |
| 3.6 | **One larger included model** for Pro and Team at its real credit cost | S | Power users | Pro, Team |

## Phase 4: Months 9–12. Scale and reach

| # | Build | Effort | Unlocks |
|---|---|---|---|
| 4.1 | **Ensemble Cloud runs** with a compute-hours meter | L | Startups, agencies, maintainers; compute revenue |
| 4.2 | **WhatsApp notifications** for approvals and deadlines | M | India: every client-facing profession |
| 4.3 | **Indic languages** for documents, drafts and transcripts | M–L | Law, teachers, creators, NGOs in India |
| 4.4 | **Store-released phone app** with capture and recording | L | Everyone |
| 4.5 | **Template and skills marketplace** with a revenue share | M | Creators of templates; year-2 revenue |
| 4.6 | **Admin, SSO and audit export** | M | Firms and startups of 20–100 |
| 4.7 | **Team Server licence** packaging | M | Confidentiality-first firms |

## How to decide when two items compete
1. Does it let a **paying segment that is already in the pipeline** pay, or pay more? Build it first.
2. Does it serve **three or more professions**? It beats a feature for one.
3. Does it **raise AI cost**? Ship it with its meter, never before it.
4. Did the **validation plan** (`../new-profiles/11-validation-research-plan.md`) mark its profile green? If red, wait.
