# Ensemble by profession: market study

Written 10 December 2026, against Ensemble on `main` (version 0.9.20). This folder extends `../selling-to-companies/` from tech startups to **every profession Ensemble's onboarding offers, plus the ones it should add.** **Recommendation** marks my judgement; everything else is from the code or the sources in each file.

| File | Profession | Priority (my view) |
|---|---|---|
| `06-software-engineers-and-builders.md` | Software engineers and builders (tech startups) | **1** |
| `01-lawyers-and-law-firms.md` | Lawyers, small firms, in-house legal | **2** |
| `05-managers-agencies-and-small-businesses.md` | Managers, agencies, consultancies, SMBs | **3** |
| `04-engineers-civil-mechanical-and-aec.md` | Civil, structural, mechanical, architecture (**not in onboarding yet**) | **4** |
| `02-teachers-schools-and-edtech.md` | Teachers, schools, coaching, edtech companies | **5** (edtech companies: sell now as startups) |
| `03-students-and-universities.md` | Students, researchers, labs | **6** for revenue, high for growth |
| `07-professions-to-add-next.md` | Accountants, researchers, consultants and more | Add-next list |

---

## 1. What onboarding offers today (from the code)

`apps/hub-web/components/onboarding/roles.ts` defines six roles, and `packages/shared-types/src/templates/manifest.ts` defines **30+ templates** across 8 desks:

| Role | Line shown at sign-up | Templates | Desk |
|---|---|---|---|
| Student | Classes, exams, and group work | Semester desk, Exam week, Group project, Reading pile, Application season, Thesis year | semester, exam, literature |
| Teacher | Lessons, marking, and check-ins | This week's lessons, Who needs a check-in, Marking pile, Office hours, Course hub, Exam setter | classes |
| Lawyer | Matters, drafts, and dates | Matter desk, Two drafts, Deadline wall, Client morning, Research trail, In-house counsel | chambers |
| Engineer | Reviews, releases, and on-call | Branch desk, Inbox triage, Release desk, On-call morning, Partner work, Tech lead | branch |
| Builder | Ship a side project with AI | One idea, Weekend build, Show someone, Learn by shipping… | bench |
| Manager | The team, 1:1s, and goals | Staff week, 1:1s, Quarter goals, Hiring loop, Project launch, Team standup | staff |

**Two findings from the code shape everything below:**
1. **Code, Runs, Skills and agent execution are hidden for non-builder profiles** (`components/features/gate.tsx`: "Code, agent execution, Runs and Skills are for people who build software"). So the **core differentiator (brief → agent → evidence) never reaches lawyers, teachers, students or managers.** For them Ensemble is a workspace plus an assistant on small included models, and that's where Notion, Microsoft 365 Copilot and ClickUp are strongest.
2. **"Engineer" means software engineer.** A civil or mechanical engineer lands on a software desk (repos, checks, deploys).

---

## 2. Cross-profession findings

| Finding | Evidence (see files) | Implication |
|---|---|---|
| **AI use is high everywhere, but mostly through general tools** (ChatGPT, Copilot, Gemini), and ROI is unclear | Lawyers: most small firms use generic tools, and under a third see revenue gains. Teachers: general tools dominate and use has plateaued around 62%. AEC: 75% use AI, but only 28% in production. Accountants: 95% use or explore AI, 20% see measurable ROI. | The opportunity isn't "AI" but **AI that knows the person's actual work** (matters, classes, projects) and **produces tracked outcomes**. That is Ensemble's graph. |
| **Confidentiality is the buying criterion** in professional services | Lawyers (privilege; *Heppner*; protective orders), accountants (client financials), engineers (IP), schools (children's data) | Local-only, self-host and no content logging are **stronger here than with tech startups.** Fix the AI activity log first. |
| **Professionals already pay for a vertical system of record** (Clio, Provakil, Procore, Teachmint, Tally) | Pricing tables in each file | **Integrate, don't replace.** Ensemble is the *thinking and coordination layer* above the record system. |
| **Willingness to pay** varies roughly 50× | Lawyers $40–600/user/month; AEC and accountants $20–100; agencies $10–40; teachers about $0–10; students about $0–5 | Price by profession: Legal and Professional editions cost more than Education |
| **India specifics** | WhatsApp is the work channel; Indic languages; eCourts and cause lists; GST and TDS calendars; DPDP core duties from 13 May 2027 | An India-first edition is a real differentiator against US tools |

---

## 3. The platform changes every non-tech profession needs (Recommendation)

These come before any vertical feature, because every profession file lists them:

| # | Change | Who needs it | Notes |
|---|---|---|---|
| 1 | **Document agents for every role.** Draft, review, summarise, file, extract dates and tasks, on pages and files, with Apply and Undo plus evidence. | All non-tech roles | This brings the "brief → agent → evidence" differentiator to non-coders without coding CLIs. |
| 2 | **Private AI that's easy to set up.** The organisation's own Azure OpenAI, Bedrock or Anthropic API key with zero retention, or local models on a Team Server, in **one screen** | Lawyers, accountants, engineers, consultancies | Today non-tech users get small included models, or must pair a computer and install coding CLIs |
| 3 | **Grounded answers with citations to their own files** (hybrid semantic search; "no source, no claim") | Lawyers, engineers, researchers, students | The pgvector columns exist but nothing fills them |
| 4 | **Organizations, admin, client guests and approvals** | Firms, agencies, schools | From `selling-to-companies` |
| 5 | **DOCX and PDF fidelity** (tracked changes, compare, annotate) | Lawyers, engineers, accountants, teachers | Ink and PDF annotation are in progress |
| 6 | **Light time tracking and export** | Lawyers, accountants, agencies, engineers | Billable professions |
| 7 | **Store-released phone app plus WhatsApp and Slack notifications** | Everyone, especially India and site engineers | The phone app exists only in Expo Go today |
| 8 | **Profession-aware onboarding,** including "Other / my own" | All | See `07-professions-to-add-next.md` |
| 9 | **Indic languages** (UI later; documents, OCR and translation first) | India: lawyers, teachers, students | — |

---

## 4. Suggested editions and pricing (Recommendation)

| Edition | For | Price idea (per user per month) | Includes on top of Team |
|---|---|---|---|
| **Free / Student** | Students, individual teachers, builders | $0 (verified students get more) | Personal spaces, local-only desktop, capped small models |
| **Team** | Startups, agencies, managers, edtech companies | $10–15 | Org, admin, guests, agents on the customer's own subscriptions |
| **Professional** (Legal, Accounting, Engineering) | Firms with confidentiality duties | $25–40 (India ₹999–1,999) | Private AI setup, citation-grounded answers, DOCX redlines, matter or engagement structure, time capture, client portal, vertical templates and integrations |
| **Team Server** | Confidentiality-first firms | Licence per server per year | Everything, on the customer's own server, with local models |
| **Education** (later) | Coaching institutes, private schools (staff only) | ₹199–499 per staff member | Teacher skills, marking with ink, Classroom and Drive, no student personal data |

---

## 5. Sequencing (Recommendation)

| Phase | Months | Focus |
|---|---|---|
| 0 | 0–1 | Trust and stability fixes from `selling-to-companies` (activity log off, hosting, Trust page) |
| 1 | 1–3 | **Tech startups** (priority 1): Organizations, billing, the agent loop. Sign up edtech companies and in-house counsel in those startups too. |
| 2 | 3–6 | **Platform for professionals:** document agents, private AI, citations, DOCX. Launch a **Legal edition** with 5–10 small firms or in-house teams as design partners (India and US). |
| 3 | 4–8 | **Agencies and consultancies:** client guests, approvals, status reports, time and budget |
| 4 | 6–10 | **Design and site engineer** role, markup → task, site reports; **Accountant** role with compliance calendars |
| 5 | Ongoing | **Students and teachers:** free plans, templates marketplace, group-project and marking features, as a growth engine |

**What not to do:** build an LMS, a CRM, a case-law database, CAD tools, an accounting ledger, or a patient-records system. Each is owned by a funded vertical incumbent. Ensemble wins as the **private, AI-native coordination layer that connects to them.**
