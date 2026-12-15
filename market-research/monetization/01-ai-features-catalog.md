# AI features catalog: what Ensemble has, what to add, and how each is priced

*Part of `market-research/monetization/`. Written 15 December 2026. **Status** is from the code and `docs/`; **cost**, **meter**, **plan** and **new features** are my recommendation. Credit costs are estimates at GPT-5 mini prices ($0.25 in, $2.00 out per million tokens; 1,000 credits = $1) and should be replaced by medians from Metrics after 30 days of real use.*

Legend for **Status**: ✅ exists · ◐ partly exists · 🆕 new. **Meter**: what the user's allowance is charged in. **Plan**: the lowest plan that gets it (every plan gets every tab; this is about AI features and their limits).

## 1. Assistant and document work (every profession)

| Feature | Status | What it does | Typical cost | Meter | Plan | Professions that value it most |
|---|---|---|---|---|---|---|
| Hub assistant chat and Ask | ✅ | Typed tools across tasks, pages, people, files; answers in pages and comments | 2–10 credits a turn | Credits | Free | All |
| Multi-step workflows with Apply and Undo | ✅ | The assistant proposes changes; the user applies or undoes | 20–60 credits a workflow | Credits | Free | All |
| **Document agents** (draft, review, summarise, extract dates and tasks, file) | ◐ | Packaged one-click actions on pages and files; today the assistant can do them when asked | 10–40 credits a document | Credits | Free (small), Plus+ | Lawyers, CA, CS, IP, consultants, PMs |
| Grounded answers with citations to own files ("no source, no claim") | 🆕 | Answers quote the passage and link the file | 5–15 credits a question + index | Credits + index size | Plus | Lawyers, CS, researchers, PMs, policy, IP |
| DOCX redline and compare | 🆕 | Tracked changes in, tracked changes out; compare two versions | 20–80 credits a document | Credits | Pro | Lawyers, IP, CA, consultants |
| Templates that the assistant fills (proposal, minutes, notice, PRD, lesson plan) | ◐ | Profession templates exist in onboarding; assistant filling is ad hoc | 10–30 credits | Credits | Free | All |
| Learning mode ("explain and question, don't write it for me") | 🆕 | A setting for students and teachers | Same as chat | Credits | Free | Students, teachers |
| Indic-language drafting and translation | 🆕 | Hindi and regional languages for drafts and documents | Same as chat | Credits | Free | India: lawyers, teachers, creators, NGOs |

## 2. Meetings and voice

| Feature | Status | What it does | Typical cost | Meter | Plan | Professions |
|---|---|---|---|---|---|---|
| Meeting notes import (Teams, Meet, Zoom, files, pastes, meeting-note apps) with actions to tasks | ✅ | `docs/00` §4 | 5–15 credits a meeting | Credits | Free (10 a month per §0) | All |
| Meeting prep brief | ✅ | Context on people and open items before a meeting | 5–10 credits | Credits | Free | Managers, PMs, PAs, consultants |
| **Transcription** of uploaded audio and video, speaker labels, timestamps | 🆕 | Today Ensemble performs no transcription (`docs/00` §11) | About 3–6 credits a minute at hosted speech-model prices (recheck when choosing a model) | **Minutes** | Free (20 min) | UX and market researchers, academics, creators, PMs, NGOs, CS |
| Minutes in the firm's format | 🆕 | Meeting note → formal minutes with resolutions and actions | 10–20 credits | Credits | Plus | CS, law, NGOs, boards |
| Recording in the app (desktop and phone) | 🆕 | Capture without a separate notetaker | Same as transcription | Minutes | Plus | Everyone; competes with Notion's notetaker and Granola |

## 3. Research and knowledge

| Feature | Status | What it does | Typical cost | Meter | Plan | Professions |
|---|---|---|---|---|---|---|
| Web research (dated news, public pages and PDFs) | ✅ | `docs/00` §4 | 5–20 credits a search plus search API cost | Credits | Free | All |
| Paper search (arXiv, Semantic Scholar) | ✅ | Newest papers, metadata | 5–10 credits | Credits | Free | Researchers, IP |
| Zotero connector | ✅ | References as reading tasks; notes posted back (`docs/31`) | None | — | Free | Researchers, policy |
| **Semantic search** across pages, files, transcripts, code | 🆕 | Fill the unused pgvector columns (`docs/03` §5) | Embeddings are cheap (about 1 credit per 100 pages of text, estimate); answers 5–15 credits | **Index size** + credits | Free (50 MB) | All; essential for research and professional services |
| **Literature and prior-art matrix** | 🆕 | Rows = papers or references; columns = extracted fields; every cell cited | 2–5 credits a cell (estimate) | Credits | Free (small), Plus+ | Researchers, IP, policy, consultants |
| **Qualitative coding and themes** | 🆕 | Tag quotes, cluster into themes, every theme linked to quotes | 20–100 credits a study pass | Credits | Plus | UX, market research, academics, PMs |
| Insight cards linked to tickets | 🆕 | A theme with quotes, linked to Linear, Jira or GitHub items | Small | Credits | Plus | UX, PMs |
| Report builder with citations | 🆕 | Assemble pages, plots and cited passages; export DOCX or PDF | 30–100 credits a report | Credits | Pro | Policy, NGOs, CSR, market research, consultants |

## 4. Data and charts

| Feature | Status | What it does | Typical cost | Meter | Plan | Professions |
|---|---|---|---|---|---|---|
| Datasets and Plots; the assistant drafts plots | ✅ | Data, figure spec and code together (`docs/20_PLOTS_DESIGN.md`) | 5–20 credits a chart | Credits + dataset caps (§0) | Free | Researchers, analysts, NGOs, incubators |
| Survey import to dataset with auto-summary | ◐ | CSV import exists; add presets for Google Forms, Typeform, Kobo, ODK | 10–30 credits | Credits | Free | Market research, NGOs, academics |
| Experiment log linked to runs, datasets and plots | 🆕 | Hypothesis → config → run → metrics → plot → decision | Small | Credits for summaries | Free | Tech researchers, data scientists |
| Results-to-paper (tables and figures stay linked) | 🆕 | Refresh numbers from the latest run | Small | — | Pro | Researchers |
| Read-only warehouse connector (Postgres, BigQuery) | 🆕 | Query → dataset → chart → write-up | Small | Credits | Pro | Analysts |

## 5. Agents, code and AI teammates

| Feature | Status | What it does | Typical cost to Ensemble | Meter | Plan | Professions |
|---|---|---|---|---|---|---|
| Code tab with the user's own agent (Claude Code, Codex, Cursor and others) | ✅ | Threads, diffs, terminal, review (`docs/16`) | Near zero: runs on the user's machine and plan | None | Free | Engineers, builders, researchers, maintainers |
| Runs with evidence and Needs me | ✅ | Separate states for finished, checks passed, accepted, PR opened | Near zero | None | Free | Startups, PMs, maintainers |
| Agent sessions in the vendor's cloud on the user's plan | ✅ | `docs/43_CLOUD_RUNS.md` | Near zero | None | Free | Engineers |
| **Ensemble Cloud runs** (an Ensemble-hosted machine for agents when the user's computer is off) | 🆕 (open item in Akash's space) | Runs continue without the user's computer | VM time | **Compute hours** | Pro (small allowance), top-ups | Startups, agencies, maintainers |
| Ensemble Node: AI teammates with memory, routines, rooms, computer use | ✅ | `docs/35_ENSEMBLE_NODE.md` | Included credits or the user's own model | Credits; Node count by plan (§0) | Free (1 Node) | Founders, PAs, managers, agencies |
| Routines (morning brief, weekly status, monthly reports) | ✅ | Scheduled assistant work | 10–40 credits a run | Credits; routine count by plan (§0) | Free (2) | All |
| Triage assistant for issues; PR review brief | 🆕 | Drafts labels, duplicates, questions; review context | 5–20 credits an item | Credits or own key | Free | Maintainers, startups |
| PRD to agent-ready briefs | 🆕 | Split a spec into tasks with acceptance criteria | 20–50 credits a PRD | Credits | Plus | PMs, founders |
| Skills (personal, Library, learned from work) | ✅ | `docs/04_MODULE_SKILL_FORGE.md` | Learning uses credits | Credits | Free | All |

## 6. Business and trust features (not AI, but they decide which plan a firm buys)

| Feature | Status | Plan | Professions |
|---|---|---|---|
| Client guests (view, comment, approve) | ✅ sharing; ◐ approval step | Free (2) to Team (unlimited) | Agencies, freelancers, CA, CS, law, IP, incubators |
| Client portal view | 🆕 | Plus | Freelancers, agencies, CA, CS |
| Time tracking and timesheet export | 🆕 | Plus | Law, CA, CS, agencies, freelancers, IP |
| Compliance and deadline calendar templates | 🆕 (templates on existing routines and reminders) | Free | CA, CS, IP, NGOs, researchers (grants) |
| Private AI setup (own Azure OpenAI, Bedrock or Anthropic key with zero retention, or local models) in one screen | ◐ own keys exist | Team; setup service | Law, CA, CS, IP, consultancies |
| Hash-linked audit ledger and export | ✅ ledger; ◐ export | Team | Firms |
| Admin, roles, organisations | ◐ | Team | Firms, startups |
| SSO (Google, Microsoft) | 🆕 | Team (later) | Mid-size firms |
| Team Server (self-host) | ◐ | Licence | Confidentiality-first firms |

## 7. Premium models

Ensemble offers GPT-5 mini and GPT-4.1 mini today (`docs/33` §1). **Recommendation:** add one larger model for Pro and Team, charged at its real credit cost (a frontier model can cost about 10× an everyday model per turn), and show the cost per turn in the model menu. Free and Plus keep the everyday models; anyone can use a larger model through their own key or plan at no Ensemble cost.

## 8. What not to build
Video editing, social scheduling, CRMs, accounting ledgers, LMSs, case-law databases, CAD, patient records, and anything that files with a government portal on someone's behalf. Each has a funded incumbent or a legal risk; Ensemble connects to them instead (`../professions/README.md` §5).
