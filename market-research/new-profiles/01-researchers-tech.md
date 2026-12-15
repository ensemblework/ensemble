# Tech researchers: AI/ML and computational labs, independent researchers, data scientists and analysts

*Part of `market-research/new-profiles/`. Written 15 December 2026. Extends `../go-to-market/researchers/researchers-and-labs.md` (the short lab playbook) with sub-segments, needs, a feature plan and a research plan. **Recommendation** marks my judgement.*

## 1. Summary

Tech researchers are the profile Ensemble fits best after software engineers. They already work with code, data, plots, papers and coding agents, and Ensemble has all of these in one graph: Code tab runs on their own Claude Code or Codex, Datasets and Plots, Diagrams, LaTeX in pages, the Zotero connector, and arXiv and Semantic Scholar search (`docs/00`, `docs/31`). They are also among the easiest people to reach, because papers, lab pages and GitHub profiles list them publicly.

They pay little as individuals, but **labs pay from grants, industry data-science teams pay like startups, and every PhD student is a future team buyer.** Ease of reach: very easy. Score 4.25 (rank 3).

**Verdict (Recommendation):** wave A. Free for students, Plus for independent researchers, a lab licence for labs, Team for industry data teams. The one feature to build first is **experiment log linked to runs, datasets and plots**, because no general tool does it and Ensemble already has every part.

## 2. Sub-segments

| # | Sub-segment | Size signal | Buyer | Fit |
|---|---|---|---|---|
| 2a | **PhD and master's students in CS, AI/ML, data science** | India: 3.44 lakh PhD students across all fields in AISHE 2023-24; engineering and technology is about 20.5% of them, science about 23.4% | Themselves (rarely), their PI | Very strong: thesis, papers, code, experiments |
| 2b | **AI/ML and computational labs** (PI plus 3–15 students and postdocs) | Thousands worldwide; IITs, IISc, IIITs and NITs in India | PI or lab manager, from grant money | Strongest paying academic unit |
| 2c | **Independent and open researchers** (ML hobbyists, Kaggle, Hugging Face, open-model fine-tuners) | GitHub counted about 32 million developers in India in 2026 (Octoverse); a slice of them publish models and notebooks | Themselves | Strong; easy to reach on X, Hugging Face, Discord |
| 2d | **Industry research and data-science teams** (applied ML, R&D, quant research) | Every funded AI startup; corporate R&D centres in Bengaluru, Hyderabad, Pune | Team lead, like a startup buyer | Strong; pays like Team |
| 2e | **Data and business analysts** (SQL, spreadsheets, BI, Python notebooks) | Large; usually inside companies of 20+ | Manager, or themselves on Plus | Good: datasets, plots, write-ups, meeting notes |

## 3. Jobs and pain points

| Job | Pain today | Evidence or reasoning |
|---|---|---|
| Run experiments and remember which run gave which number | Results live in terminal scroll, W&B dashboards, notebooks and Slack; the "why" behind a run is lost | Common complaint; experiment trackers record metrics, not decisions |
| Keep up with papers | arXiv volume; reading lists scattered across Zotero, browser tabs and X bookmarks | Zotero connector exists; arXiv search exists |
| Turn results into figures and a paper | Copying numbers from logs into LaTeX tables by hand; figures go stale | Plots keep spec, data and code together (`docs/20_PLOTS_DESIGN.md`) |
| Brief a coding agent on research code | Agents lack the context of the experiment, the baseline and the dataset | Ensemble's brief and turn packets solve exactly this (`docs/16`) |
| Lab knowledge survives graduations | Students leave; their scripts, decisions and data locations leave with them | PIs say this in every lab-tools pitch; to test (§8) |
| Analysts: answer the same business question again | SQL, a chart and a Slack thread, never linked; next quarter it starts over | Same pattern |

## 4. What they use and pay for today

| Need | Tools | Price | Gap Ensemble can fill |
|---|---|---|---|
| Experiment tracking | Weights & Biases, MLflow, Neptune | Free for academics to enterprise | Metrics without decisions, tasks or the paper |
| Notebooks | Jupyter, Colab, Kaggle, Hex, Deepnote | Free to $20+ | No tasks, people, meetings or literature |
| Literature | Zotero, Semantic Scholar, Elicit, Connected Papers | Elicit Plus $12, Pro $49, Team $79 per seat a month | Elicit finds and extracts papers; it doesn't link them to your experiments and drafts |
| Writing | Overleaf, Google Docs, Notion | Free to $20 | Figures and numbers not tied to the run that made them |
| Coding agents | Claude Code, Codex, Cursor | Their own subscriptions | No research context unless someone writes it each time |
| Team space | Notion, Slack | Notion Business $20 per member a month annual, with AI credits | General; no runs, datasets or citations |

## 5. What they would value most

### 5a. Existing features, ranked by value to this profile
1. **Code tab with their own agent**, briefed from the task, dataset and literature. Pitch: "the agent knows the baseline and the dataset before it starts".
2. **Datasets and Plots**: data, figure spec and code in one record; exports for papers.
3. **Pages with LaTeX and Markdown**, diagrams in a DSL that agents can write.
4. **Zotero connector and arXiv / Semantic Scholar search**: references become "Read: ‹title›" tasks with DOI.
5. **Meeting notes import** for lab meetings and advisor 1:1s, with actions as tasks.
6. **Desktop local-only mode** for unpublished work and sensitive data.
7. **MCP Context Bridge**: their editor or agent reads the lab's graph.
8. **Hugging Face connector** (exists) for models and datasets.

### 5b. New features to add (Recommendation)

| # | Feature | Why they'd pay for it | Effort | Plan placement (see `../monetization/`) |
|---|---|---|---|---|
| 1 | **Experiment log**: a record type linking hypothesis → config → run (Code tab or imported W&B/MLflow run) → metrics → plot → decision | Nothing else ties the "why" to the run and the figure | M | Every plan; AI summaries use credits |
| 2 | **Results-to-paper**: tables and figures in pages stay linked to the dataset; "refresh from latest run" | Ends hand-copying numbers | M | Pro |
| 3 | **Literature matrix**: papers as rows, extracted fields (method, dataset, metric, result) as columns, each cell cited | Elicit charges $12–49 for this alone | M | Free with low caps; heavier extraction on credits |
| 4 | **Semantic search across papers, notes and code** with citations | "What did we try for X?" across years of lab work | M (embeddings) | Plus and up; index size by plan |
| 5 | **Jupyter notebook import and preview** with outputs, linked to tasks | Notebooks are where the work is | S–M | Every plan |
| 6 | **W&B and MLflow connectors** (read runs, attach to experiment log) | Meet them where metrics already are | S each | Every plan |
| 7 | **BibTeX export and citation styles**; Overleaf sync later | Paper writing | S | Every plan |
| 8 | **Lab handover pack**: one-click export of a student's projects, decisions, data locations and scripts | The PI's top fear | S | Team (Academic) |
| 9 | **Reproducibility bundle**: data hash, code commit, environment and plot spec in one archive, optionally deposited to Zenodo | Reviewers and journals ask for it | M | Pro |
| 10 | **GPU and compute cost notes per run** (manual or from the cloud bill) | Grant reporting | S | Team |

For analysts (2e): **SQL connector to a read-only warehouse** (Postgres, BigQuery) feeding Datasets, and a **"question → query → chart → write-up" page** that the assistant fills and keeps linked. Effort M. Plan: Pro and Team.

## 6. How to reach them

| Channel | How | Cost |
|---|---|---|
| Paper authors | arXiv cs.LG, cs.CL, cs.AI, stat.ML; email the corresponding author with one line about their paper and a 60-second lab demo | Free |
| Lab and department pages | IITs, IISc, IIITs, NITs, then alumni at foreign universities | Free |
| X and Bluesky research community, Hugging Face, ML Discord servers (EleutherAI, ML Collective, LAION) | Post the experiment-log demo; answer questions | Free |
| Kaggle and Hugging Face | Publish a template notebook that logs into Ensemble's experiment log | Free |
| Reddit | r/MachineLearning (follow self-promotion rules), r/LocalLLaMA, r/datascience, r/PhD | Free; small paid test per `../advertising/by-segment/researchers.md` |
| Workshops | Agent and tooling workshops at NeurIPS, ICML, ICLR, ACL; CODS-COMAD in India | Travel or a remote demo |
| Analysts | LinkedIn titles "Data Analyst", "Business Analyst", "Analytics Lead"; dbt and Metabase communities | Free |

**First offer:** free for verified students; a free semester for 5 design-partner labs in exchange for a public "how our lab uses Ensemble" note.

**Message:** "Your experiments, data, plots and paper drafts in one place. Your coding agent gets the baseline, the dataset and the papers before it starts, and every figure stays linked to the run that made it."

## 7. Pricing fit and money (Recommendation)

| Sub-segment | Plan | India | Abroad | Upgrade trigger |
|---|---|---|---|---|
| Students | Free (verified, higher caps) | ₹0 | $0 | Graduates into a team; lab adopts |
| Independent researchers | Plus | ₹199 | $5 | Runs out of datasets, plots or search index |
| Labs | Lab licence: up to 15 members, billed yearly to the grant | ₹15,000 a year | $300 a year | 3+ active members; handover pack |
| Industry data teams | Team | ₹499 per member | $15 per member | Shared experiment log; warehouse connector |
| Analysts | Pro | ₹299 | $8 | Warehouse connector and write-up pages |

Most AI use here runs on their **own** agent subscriptions, which cost Ensemble nothing, so the gross margin is high even at low prices.

## 8. What to validate (feeds `11-validation-research-plan.md`)

| Hypothesis | Test | Pass if |
|---|---|---|
| H1. Researchers lose the "why" behind runs and would use an experiment log | 12 interviews (6 students, 3 PIs, 3 industry) | 8 of 12 describe a recent loss of a result or decision |
| H2. PIs will pay a lab licence from grants | Ask 6 PIs for a ₹15,000 / $300 yearly licence after a demo | 2 say yes or ask for an invoice |
| H3. A literature matrix with citations is worth Plus | Smoke-test landing page with a "Get the matrix" button | Over 5% of visitors click |
| H4. Briefing a coding agent with the experiment context saves time | Design partners run 10 tasks with and without Ensemble's brief | Fewer clarifying turns, same or better results |

## 9. When not to pitch
- Wet labs with no code or data work: the fit is weaker; use `02-researchers-non-tech.md`.
- Labs bound by data agreements that forbid cloud storage: offer the local-only desktop or skip.
- Classified or defence research.
