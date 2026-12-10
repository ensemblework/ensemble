# Playbook: large startups and scale-ups (100+ engineers)

*Wave 4 (month 12 and later). Start earlier only through **one team** inside the company ("land small"). Company-wide deals need SOC 2, SSO and SCIM, a DPA and a security review.*

## 1. Who exactly
- **Profile:** late-stage startups and scale-ups (Series C+), unicorns, product companies with 100–1,000+ engineers. In India: the well-known product companies and unicorns; globally, scale-ups.
- **Buying centre:** VP or SVP Engineering, Platform or DevEx team (often owns AI tooling), CISO and security, procurement, legal.
- **What they care about:** governance and audit, security posture, cost control across hundreds of agent seats, integration with internal systems, vendor stability.

## 2. Realistic path without certifications
| Step | Approach |
|---|---|
| **Land** (possible now) | One innovation-minded team (5–20 engineers) uses the **Team Server** inside the company's own cloud. No customer data leaves the company, which often avoids a full vendor review for a pilot. |
| **Prove** | A 60-day pilot with measured outcomes (agent loops, review time, onboarding time) |
| **Expand** | Platform or DevEx team adopts it as the "agent coordination layer"; needs SSO and SCIM, policies, audit export |
| **Enterprise contract** | Needs SOC 2 Type 2 (start Type 1 when revenue allows), a pen test, a negotiated DPA, an uptime target with credits |

## 3. Where to find them
- **Engineers inside them who already use Ensemble** (free users with corporate domains). This is the main entry point; set up an alert in the CRM.
- **DevEx and Platform engineering communities** (Platform Engineering Slack, DevEx conferences, internal-tools talks at conferences like React India, GopherCon India, KubeCon).
- **Former colleagues and design-partner alumni** who joined larger companies.
- **Cloud marketplaces** (AWS and Azure Marketplace): large companies prefer buying through committed cloud spend.

## 4. What to sell
- **Pilot:** Team Server licence for one team, free or a paid pilot of $2,000–5,000 credited against year one.
- **Enterprise (later):** custom annual contract from about $30,000 a year; per-seat Team pricing, volume discounts, a support package, optional dedicated deployment.

## 5. The message
- **Platform or DevEx:** "One layer to brief, govern and audit every coding agent your engineers use, inside your own cloud."
- **CISO:** "Self-hosted; agents run on company machines; sealed secrets; tamper-evident ledger; open-source code you can audit."
- **Engineering leadership:** "Standardise agent workflows without forcing one vendor's agent on every team."

## 6. Sales steps (long cycle: 3–9 months)
1. Champion found (inside user) → 2. Intro to their manager → 3. Team pilot on Team Server → 4. Results deck → 5. Platform or DevEx sponsor → 6. Security review (questionnaire, architecture review, pen-test report when available) → 7. Procurement (vendor onboarding, contract, DPA) → 8. Rollout plan by team.

## 7. Product prerequisites
- Team Server mature (upgrades, monitoring, backup), SSO (SAML) and SCIM, admin policies, audit export to SIEM, usage analytics per team, an API
- SOC 2 Type 1 → Type 2; an external pen test; an incident-response policy; a named support contact

## 8. When to invest in SOC 2
**Trigger (recommendation):** about $10–20k in monthly recurring revenue **and** 2+ enterprise opportunities blocked only by SOC 2. Use a compliance-automation tool's startup programme (Vanta, Drata, Sprinto, Scrut; the last two are India-based), and expect several months of observation for Type 2.

## 9. Metrics
- Inside-user champions at large companies (count, from free sign-ups)
- Team-level pilots started and converted
- Enterprise pipeline value; cycle length; reasons deals are blocked (track them to prioritise compliance)

## 10. Scaling
- Founding account executive plus solutions engineer (month 12+); partner with system integrators and AI consultancies; list on cloud marketplaces.
