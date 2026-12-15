# Professions Ensemble doesn't offer yet: which to add next

*Part of `market-research/professions/`. Written 10 December 2026. **Recommendation** marks my judgement.*

Today's onboarding roles (`apps/hub-web/components/onboarding/roles.ts`) are **Student, Teacher, Lawyer, Engineer (software), Builder and Manager**. `roleFromProfession` maps typed professions onto these six and returns nothing for everyone else, so an accountant, a doctor or a civil engineer gets no matching desk.

## Candidates, ranked

| Rank | Profession | Why | Pays? | Data sensitivity | Recommendation |
|---|---|---|---|---|---|
| 1 | **Design and site engineer** (civil, structural, mechanical, electrical, architecture) | Large, document-heavy, poorly served by general tools; ink and PDF markup fit | Yes (firm) | IP-sensitive | **Add now.** See `04-engineers-civil-mechanical-and-aec.md`. |
| 2 | **Accountant / chartered accountant / tax professional** | Client-based like lawyers; deadline-driven (tax and compliance calendars); 95% of small firms use or explore AI, but **90% have no written AI policy** and only 20% have measurable ROI (Financial Cents 2026); 56% use AI but only 10% have integrated it (Ramp and CalCPA) | Yes (firm) | High (client financials) | **Add next.** Desks: Compliance calendar (GST, TDS and ITR in India; 1099 and quarterly estimates in the US), Client requests, Engagement checklist, Review queue. Integrate Tally, Zoho Books, QuickBooks and Xero as sources. Same "private AI on client files" story as law. |
| 3 | **Consultant** (management, IT, HR, independent advisors) | Client engagements, documents, decisions; overlaps the Manager and agency profile | Yes | Medium-high | Add as a **template set under Manager** ("Client engagement", "Proposal pipeline") rather than a new role |
| 4 | **Researcher** (academic lab, R&D, think tank) | Literature, data, plots, diagrams, code; overlaps Student (Thesis) and Builder | Yes (grants and companies) | Medium | Add **"Researcher"** as a role: Literature map, Experiment log, Lab meeting, Grant deadlines, Paper pipeline. Strong fit with plots, datasets, diagrams and code. |
| 5 | **Product designer / creative** | Agencies and startups; ink and whiteboard; client feedback | Yes | Low-medium | Template set under Builder or Manager (Design review, Client feedback rounds) |
| 6 | **Recruiter / HR** | Candidates, interviews, follow-ups | Yes | High (candidate personal data) | Later. Personal-data heavy. |
| 7 | **Real estate, sales and field roles** | CRM-shaped work | Yes | Medium | ❌ Not a fit (CRM territory) |
| 8 | **Doctors and clinics** | Huge need | Yes | **Very high** (health data: HIPAA, DPDP sensitive data) | ❌ **Avoid** until certified. Clinic *admin* work (non-patient) could fit under Manager. |
| 9 | **Journalists and writers** | Research trail, sources, drafts | Low | Medium (sources) | Templates only (Research trail already fits) |

> **12 December 2026:** CA and tax firms are now a wave-1 segment in India. Full playbook: `../go-to-market/ca-firms/ca-and-tax-firms.md`.
>
> **15 December 2026:** researchers (split into tech and non-tech), consultants and freelancers, product managers, company secretaries, patent and IP professionals and seven more profiles now have full files in `../new-profiles/`, ranked by how easy they are to reach. How each profession is monetized is in `../monetization/`.

## Onboarding changes (Recommendation)
1. Split **"Engineer"** into **"Software engineer"** (current desks) and **"Design and site engineer"** (new desks). Update `roleFromProfession`, since "civil", "mechanical", "structural", "electrical", "architect" and "MEP" currently fall through to `null`, or to "engineer" if the typed text contains "engineer".
2. Add **"Accountant"** and **"Researcher"** roles, each with 4–6 templates and their own tiles (compliance calendar, filing status, review queue; experiment log, literature, grant deadlines).
3. Add an **"Other / my own"** path that builds a desk from the profession typed in (the assistant suggests tiles from the existing pool), so no sign-up lands on the wrong desk.
4. Keep Code, Runs, Skills and agent execution hidden for non-builder roles by default, but **offer "document agents"** (draft, review, summarise and file, with Apply and Undo) to every role. Otherwise the core differentiator never reaches non-tech users (see `README.md` §4).

## Sources
- Accounting AI adoption: https://financial-cents.com/?p=39931 · https://ramp.com/reports/benchmarking-the-modern-cpa-firm-2026-or-calcpa-and-ramp · https://www.icaew.com/policy-and-research/sole-practitioners-and-small-firms-in-focus/sole-practitioners-and-small-firms-use-of-technology · https://www.cpapracticeadvisor.com/2026/11/16/ai-use-in-accounting-firms-surges-78-with-39-higher-revenue-per-employee/
- Ensemble roles: `apps/hub-web/components/onboarding/roles.ts`
