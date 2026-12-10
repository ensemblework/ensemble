# Engineers who don't write software: civil, structural, mechanical, electrical, architecture and manufacturing

*Part of `market-research/professions/`. Written 10 December 2026. **Recommendation** marks my judgement.*

## 1. Summary
- **This profession is not in Ensemble's onboarding today.** The "Engineer" role is software ("Reviews, releases, and on-call"; tiles for repos, checks and deploys). A civil or mechanical engineer who signs up as "Engineer" lands on a software desk.
- **The market is large, adopting AI fast, and served badly by general tools.** 75% of AEC firms use AI, up about 20 points in a year (Unanet 2026), but only 28% have moved AI into production and 7% use it across multiple core workflows (Bluebeam, July 2026). Firms mostly reach AI through Copilot, Gemini or ChatGPT.
- **Big platforms (Procore, Autodesk Construction Cloud, Bentley) target contractors and large projects,** with credit-priced AI agents. Small **design consultancies and engineering teams in manufacturing companies** still coordinate through email, Excel, PDFs and meetings. That coordination layer is where Ensemble fits.
- **IP sensitivity is high** (drawings, designs, client project data), and about a fifth of infrastructure firms cite data and IP risk (Bentley survey). Local-only and self-hosted deployment is a strong story here too.
- **Recommendation:** add a **"Design and site engineer"** role with templates for project coordination, RFI and submittal logs, design reviews, site visits and calculations. Sell to **small design consultancies (5–50 people)** and **engineering teams in SME manufacturers**.

## 2. Segments
| Segment | Examples | Buyer | Priority |
|---|---|---|---|
| **Design consultancies** (structural, MEP, civil, geotechnical) | 5–50 engineers | Principal or partner | ✅ High |
| **Architecture practices** | 3–30 people | Partner | ◐ Medium (shares the AEC workflow) |
| **Engineering teams in SME manufacturers** (mechanical, electrical, product) | 3–20 engineers inside a 50–500 person company | Head of engineering | ✅ Medium-high |
| **Contractors and site teams** | GC, subcontractors | Project manager | ◐ Procore territory; integrate, don't compete |
| Large EPC firms | Bechtel-scale | IT procurement | ❌ |

## 3. The work and its pain points
**AEC design consultancy:**
- Coordinating drawings and revisions across disciplines; **RFIs** (requests for information) and **submittals** with deadlines; meeting minutes with action owners; **site visit reports** with photos and markups; calculations and their checks; client and contractor correspondence; codes and standards compliance (IS codes in India, Eurocodes, ACI and AISC); fee and hours tracking per project stage.

**Mechanical and product engineering:**
- Design reviews, ECOs and ECNs (engineering change orders and notices), BOM questions, supplier and quality issues (NCRs, 8D reports), test reports and data, decisions and their rationale ("why did we choose this material?"), knowledge lost when people leave.

**Shared pain:** knowledge scattered across email, PDFs, CAD comments and people's heads. AI tools that don't know *this project's* constraints. Markups on drawings that never become tracked tasks.

## 4. Competition
| Category | Players | Price | Strength | Gap for Ensemble |
|---|---|---|---|---|
| **Construction management** | Procore (with Digital Coworker AI agents: 5 / 20 / 20+ agents on credit-based pricing), Autodesk Construction Cloud (Docs from about $500 a year), Bentley iTwin and ProjectWise, Trimble, Fieldwire, Contractor Foreman | High, quote-based | RFIs, submittals, drawings, field | Built for contractors and large projects; heavy and expensive for a 10-person design firm |
| **PDF markup** | Bluebeam Revu, Drawboard, Adobe | $260–$440 per user a year | Drawing markups | Markups don't become tracked tasks or graph knowledge |
| **CAD and PLM AI** | Autodesk AI (AutoCAD 2026), Onshape AI Advisor plus Arena PLM, SolidWorks AURA and LEO, Siemens NX and Teamcenter, PTC | Bundled | AI inside the design tool | Ensemble should not compete inside CAD |
| **Engineering AI specialists** | CoLab (design review), Leo AI (mechanical knowledge), Synera, Neural Concept, Document Crunch (construction contracts), Trunk Tools | Enterprise | Narrow, deep | Point solutions for larger companies |
| **AEC firm ERP** | Unanet, Deltek, BQE Core, Monograph | Per user | Projects, time, invoicing | Financial focus. Ensemble can be the day-to-day coordination layer. |
| **General tools** | Microsoft 365 (Teams, SharePoint, Copilot), Google Workspace, Excel, ClickUp, Notion | $6–$30/user | Everyone has them | No engineering structure (RFI logs, revisions, site reports) |

## 5. What Ensemble already has that fits
- Projects, people, meetings → tasks, decisions log, files with previews and text extraction, **PDF annotation and planned ink markup** (`docs/stylus-drawing-*.md`): ideal for drawing markups.
- **Diagrams** (a DSL agents can edit) for system and process diagrams; **plots and datasets** for test data and calculations.
- Graph view, routines (weekly site report reminders), boards, Needs me approvals.
- Local-only desktop mode, plus Team Server (planned) for IP protection.

## 6. Gaps (Recommendation)
| # | Gap | Fix |
|---|---|---|
| 1 | **No profession and templates** | Add a role "Engineer (design or site)" or split "Engineer" into "Software engineer" and "Design and site engineer". Templates: Project coordination, RFI and submittal log, Design review, Site visit week, Calculation register, Change orders (ECO and ECN), Quality issues (NCR and 8D). |
| 2 | **Structured logs** (RFIs, submittals, revisions, NCRs) | Typed task variants with fields (number, discipline, due, status, revision, responsible party). This fits the board and tile system. |
| 3 | **Drawing markup → task** | Ink or markup on a PDF sheet creates a linked task with a crop snapshot and location. This is a feature that's hard for competitors to copy. |
| 4 | **Large files and CAD previews** | Preview DWG, DXF, IFC and STEP as thumbnails, or link to Autodesk Docs and Onshape, rather than rendering CAD |
| 5 | **Site use** | Mobile photo capture with location and time into a site report; offline (the phone app needs a store release) |
| 6 | **Standards-aware assistant** | Let the firm upload its codes and standards library and ground answers on it with citations (the same semantic-search gap as lawyers) |
| 7 | **Hours per project stage** | Light time tracking per project and stage, exported to the ERP (Unanet, BQE) |
| 8 | **Integrations** | Autodesk Docs and ACC, Procore (read RFIs and submittals), Onshape and Arena, SharePoint and OneDrive (already connected), Bluebeam sessions (export) |

## 7. Features that matter most (ranked)
1. Project coordination hub: meetings → actions, RFIs and submittals, decisions with rationale.
2. Drawing and PDF markup that becomes tasks (ink).
3. Assistant grounded on project documents and standards, with citations.
4. Site reports from phone photos.
5. Change orders and quality issues.
6. Calculations, test data and plots attached to the decision they support.

## 8. How to sell
| Item | Recommendation |
|---|---|
| First customers | Structural and MEP consultancies of 5–30 people (India has many in Tier 1 and 2 cities); engineering teams at SME manufacturers; architecture studios |
| Message | "Every RFI, markup, meeting and decision on a project, connected, with an assistant that knows your drawings and codes. Your designs stay on your machines." |
| Pricing | Team $12–20 per user per month; Team Server for IP-sensitive firms |
| Channels | Professional bodies (ASCE, ICE, IStructE, Institution of Engineers (India), ACCE), AEC tech communities and LinkedIn, AEC newsletters, partnerships with small AEC software resellers, regional engineering colleges' alumni |
| Objections | "We use Procore" → "Keep it for site. Ensemble is the design-office coordination layer and connects to it." "Our data is confidential" → local-only, self-host, no content logging. |

## 9. Verdict
**Priority: 4 of 7, and a sizeable gap in today's market.** It needs a new role, templates and the markup → task feature, all of which build on things already planned (ink, PDF annotation, boards). It's less crowded with workspace-style tools than the legal or startup markets, but the sales cycle is slower and less digital.

## Sources
- Unanet 2026 AEC Inspire: https://vendordirectory.shrm.org/company/779592/news/3822340/unanet-releases-2026-aec-inspire-report-revealing-ai-adoption-surge-while-data-confidence-lags · https://www.bdcnetwork.com/aec-tech/news/55386606/aec-report-reveals-firms-are-in-the-throes-of-ai-transition
- Bluebeam 2027 outlook (July 2026 survey): https://www.forconstructionpros.com/construction-technology/automation-and-ai/article/22978060/bluebeam-inc-construction-firms-slow-to-scale-ai-despite-roi-gains
- Bentley and partners infrastructure AI survey: https://www.asce.org/publications-and-news/civil-engineering-source/article/2025/12/08/ai-use-in-infrastructure-set-to-soar-as-firms-weigh-risks-and-returns
- Procore AI plans: https://www.procore.com/ai/plans · https://tms-outsource.com/blog/posts/best-procore-alternatives/
- Autodesk vs Procore pricing: https://www.g2.com/compare/autodesk-bim-360-vs-procore
- Mechanical engineering AI tools: https://www.fictiv.com/articles/ai-tools-mechanical-engineers · https://www.colabsoftware.com/ai-tools-for-mechanical-engineers-guide · https://www.onshape.com/en/blog/artificial-intelligence-cloud-native-cad-pdm-plm
