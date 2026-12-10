# Selling Ensemble to startups and companies: audit and plan

Written 10 December 2026, against Ensemble 0.9.20 (`main` at `9ac5174`). The audit is based on the repo's docs and code. Market facts come from the surveys linked at the end. Everything marked **Recommendation** is my judgement.

**Constraint taken as given:** no budget for certifications or paid assessments (SOC 2, ISO 27001, CASA, pen tests) for now. The plan earns trust through **architecture, transparency and control** instead, and sells to the customers who accept that.

---

## 1. Summary

1. **Start with companies that don't have a procurement team.** These are AI-native startups (2–30 people), software agencies and dev shops, and small research or product teams. A founder or tech lead buys, usually on a card, after a trial. Companies with 200+ employees routinely require SOC 2 before onboarding a vendor, so leave them for later.
2. **Their top worry is their data, not features.** In 2026 surveys, security and privacy is the #1 barrier for small businesses adopting AI. Ease of use is the #1 selection criterion, and security comes right behind it.
3. **Ensemble's architecture is already a strong trust story,** better than most competitors': code and files stay on the company's own computers, agents run on their own subscriptions, there's a desktop app that stores everything on the computer, Apply and Undo plus an audit ledger, an open codebase, and export and erasure. **But four things undercut it today:**
   - ❗ **The AI activity log keeps every model call's prompts and answers for 30 days, always on**, "so the operator can look into how Ensemble served them and build features on it" (`docs/07` §1.4). That directly contradicts "we don't collect your work."
   - ❗ **Production runs on a home server**, and **included AI runs on Visual Studio Azure credits**, which Microsoft restricts to individual dev/test use, not production.
   - ❗ **There's no "company" in the product.** Spaces belong to a person, a space allows 2 members by default (up to 50), sharing works through personal contacts, and there's no admin, no domain join, no offboarding and no billing.
   - ❗ **There's no team self-host package.** The local-only desktop mode is single-person: no sharing, no Node, no sync.
4. **Where they'll pay:** a hub their *team* shares, with admin control, predictable cost, and the option to keep data in-house. Charge per **human** seat with spend caps. Keep agent work on the customer's own subscriptions (no markup), and sell **self-hosting** as a paid licence. Buyers in 2026 reject per-seat pricing *for agents* but are fine with it for people.
5. **Next 90 days:** fix the four blockers, ship **Organizations and Admin**, publish a **Trust page** (data flows, subprocessors, what's logged), add **billing**, then recruit **5–10 design-partner startups**.

---

## 2. Who to sell to first

| Tier | Who | Why they fit | What they need from Ensemble | Sell now? |
|---|---|---|---|---|
| **A** | **AI-native startups, 2–30 people.** Engineering-heavy, already paying for Claude, ChatGPT, Codex or Cursor. | Feel the pain of scattered context and many agents. Founder buys. No procurement. | Shared team hub, brief → agent → evidence loop, GitHub, Linear and Slack, a predictable bill | ✅ **Primary** |
| **B** | **Software agencies, dev shops, consultancies, freelance collectives** (5–50 people) | Client work needs strict separation, and **one space per client** already fits. Clients ask "where does our code go?", and code that stays on their machines is the answer. | Client spaces, guest access for clients, per-client exports, NDA-friendly data story, time and handoff tracking | ✅ **Secondary**, and a good word-of-mouth channel |
| **C** | **Small privacy-sensitive firms**: legal, finance and health-adjacent boutiques, R&D labs, defence-adjacent startups | They want AI but can't send documents to a vendor cloud | **Self-hosted team server** and **local models** (Ollama or their own Azure OpenAI or Bedrock) | ◐ **After** the self-host package exists |
| **D** | **Mid-size and enterprise (200+)** | Procurement routinely blocks vendors without SOC 2; SSO and SCIM are mandatory | SOC 2, SSO and SCIM, DPA, SLA, pen test | ❌ **Not yet.** Revisit when revenue can fund SOC 2 (Type 2 is reported at $30k–80k all-in). |

**Personas inside Tier A and B:**
- **Founder or CTO (buyer):** cost, data safety, "will this vendor be around next year?", setup time.
- **Tech lead (champion):** agent workflow, GitHub and Linear fit, briefs, reviewing runs.
- **PM, ops or designer (daily user):** pages, meetings → tasks, Today. Needs it to be simple.
- **The client** (for agencies): read-only access to progress, docs and decisions.

---

## 3. What matters most to them, and the evidence

| # | What they care about | Evidence (2026) | What it means for Ensemble |
|---|---|---|---|
| 1 | **Data security and privacy** | It's the top barrier small businesses cite for going deeper with AI (Bluevine: 33%, up from 23%). Implementing technology securely is SMBs' #1 challenge, above budget (IDC). Nine in ten UK SMEs using AI worry their data trains global models (Startups/Sage). | Lead with data control. Make "we don't read or keep your content" **true by default** (§5, blocker 1). |
| 2 | **Ease of use and quick setup** | Ease of use and integration is the #1 selection criterion (73%), with security next (60%) (QuickBlox survey) | 17 surfaces is a lot. A **team onboarding path** that shows only the core is essential. |
| 3 | **Predictable cost** | Most SMBs spend $25–249 a month on AI tools in total (Bluevine). Buyers want real-time usage dashboards and monthly spend caps before they accept variable spend (G2 via SaaStr). | Flat per-seat price for people. BYO subscriptions for agents. **Hard caps** on any included AI. |
| 4 | **Proof it works (ROI)** | Buyers want cost-per-outcome reporting (G2) | Use Runs and evidence data as a **"what your agents did this month"** report per team |
| 5 | **Fit with existing tools** | Small companies won't migrate off GitHub, Slack, Google or Microsoft 365, Linear or Notion | Two-way sync and import, not replacement. Many connectors already exist. |
| 6 | **Control over AI agents** | Leaders worry about staff pasting company data into unapproved AI. Around half of workers use AI tools without approval (BlackFog), and in companies under 1,500 employees, 40% have put customer data into public AI models (PagerDuty). | Ensemble can be the **sanctioned, governed way** for a team to use the AI subscriptions they already pay for: approvals, audit, sealed secrets, folder trust. This is a strong selling point. |
| 7 | **Vendor longevity** (a solo founder is a risk to them) | Not measured in these surveys, but always asked | Open-source code (FSL becomes MIT), **full export**, and **self-host** mean "if we disappear, you keep everything." Say this explicitly. |
| 8 | **Reliability** | — | Uptime, backups and a status page. Today's home server is the weakest link. |

---

## 4. Audit: what Ensemble offers companies today

✅ ready · ◐ partial · ❌ missing · ❗ works against the business pitch

### 4.1 Identity and access
| Item | Status | Detail (source) |
|---|---|---|
| Password sign-in, email verification | ✅ | scrypt passwords, hashed-cookie sessions (`docs/02` §16, `docs/07` §1) |
| Sign in with Google, GitHub or Microsoft | ✅ | Configured providers (`docs/07` §1) |
| Two-factor authentication or passkeys for login | ❌ (not documented) | SimpleWebAuthn is a dependency, but no login 2FA is documented. **Cheap, and expected.** |
| SSO (SAML or OIDC per company) and SCIM | ❌ | Enterprise-tier. Not needed for Tier A and B. |
| Sign-up control | ◐ | `ENSEMBLE_SIGNUP_MODE` open, allowlist or closed, but only per deployment, not per company |
| Simultaneous-place limits | ✅ | 3 places for Ensemble, 1 for Node (`docs/07` §1) |

### 4.2 Company and team model
| Item | Status | Detail |
|---|---|---|
| Spaces (separate lines of work) | ✅ | Own tasks, pages, graph, files, apps (`docs/28`) |
| Share a space or item, viewer and editor roles | ✅ | `docs/29` |
| **Organization or company entity** | ❌ | A space is a row owned by one *person*. There's no company that owns spaces, members and billing. |
| **Admin role and admin console** | ❌ | Only owner, editor and viewer. No one can manage all members, see usage or set policies. |
| Members per space | ◐ | Default **2**, cap **50**. Contacts default **5**, cap 500 (`docs/29` limits table). Fine for a pilot, not for a company rollout. |
| Invite by email or domain ("anyone @acme.com can join") | ❌ | Sharing searches existing accounts or personal contacts |
| Groups and teams | ❌ | — |
| Offboarding (remove a person, reassign their work, revoke keys and paired computers) | ◐ | Ownership transfer exists (`docs/29`), but there's no company-wide offboarding flow |
| Guest access for clients | ◐ | Item share and public links exist, but there's no "client guest" role per space |

### 4.3 Data handling
| Item | Status | Detail |
|---|---|---|
| Export everything | ✅ | `GET /api/auth/export`, per space (`docs/28` §5) |
| Erasure and account deletion | ✅ | Scoped erasure, typed confirmation (`docs/02` §Settings › Data, `docs/07` §6) |
| Retention for completed work and Trash | ✅ | Per-person settings (`docs/07` §1.1) |
| Usage telemetry has no content | ✅ | "Never content." Paths are reduced to their shape (`docs/07` §1.3). Good. |
| **AI activity log** (prompts, answers, tool inputs and outputs, agents' own tool calls, 30 days) | ❗ | Always on for the hosted service. Its stated purpose is the operator investigating and building features (`docs/07` §1.4). It's disclosed in the privacy policy and redacts secrets, but **it is collection of customer work content.** |
| Nightly backups | ✅ | `pg_dump` plus state tarball, 7 kept, copied to blob storage (`docs/01` §8) |
| Encryption | ◐ | OAuth credentials are encrypted, and secrets sent to a computer are sealed for that computer's key. Encryption at rest for the database and disk isn't documented, and the docs explicitly don't claim end-to-end content encryption (`docs/07`). |
| Data region | ❌ (not stated) | The home server's location and the Azure blob region aren't published. Buyers in the EU and India will ask. |
| Subprocessor list, DPA | ❌ | There's a privacy policy and terms, but no DPA template and no list of subprocessors (Vercel, Azure, Cloudflare, Resend, model providers…) |

### 4.4 Where work and AI run (the strongest part)
| Item | Status | Detail |
|---|---|---|
| Agent work runs on **the company's own computers** with **their own AI subscriptions** | ✅ | Paired computers, 12 engines (`docs/25`, `docs/30`) |
| Bring your own API keys | ✅ | Model keys per space |
| Local models (Ollama, LM Studio, OpenAI-compatible) | ◐ | Work in the desktop app and on "a server of one's own". On the hosted site, only for the operator (`docs/30`). |
| Desktop **local-only** mode (PGlite, no account) | ◐ | Great for one person. No sharing, Node, sync or included models (`docs/DESKTOP.md` §limits). |
| **Team self-host** (company runs its own Ensemble server) | ❌ as a product | The infra exists (`infra/deploy`: Docker, Caddy, systemd, backups), and FSL allows internal use, but there's no supported installer, docs or licence offer for customers |
| Included AI | ❗ | GPT-5 mini and GPT-4.1 mini on a **Visual Studio monthly-credit** Azure subscription (`docs/33`). Microsoft says these credits are for individual dev/test only, and production needs a paid subscription. |

### 4.5 Governance of AI agents (a selling point)
| Item | Status |
|---|---|
| Apply and Undo; connected-app writes always wait for Apply | ✅ |
| Hash-linked audit ledger | ✅ |
| Run evidence, traces, checks run again; Needs me approvals | ✅ |
| Sealed secrets (the model never sees them), folder trust, sandbox (beta) | ✅ / ◐ |
| **Company-wide audit view and export for an admin** | ❌ (per person only) |
| **Company policies** (allowed engines, models, connectors; "no public links"; required approvals) | ❌ |

### 4.6 Commercial and operational
| Item | Status |
|---|---|
| Billing, plans, invoices, tax | ❌ |
| Hosted production infrastructure | ❗ Home server behind a Cloudflare Tunnel |
| Status page and uptime history | ❌ |
| Support channel and response times | ❌ (only a support email forwarding route exists) |
| Trust or security page | ❌ |
| Business terms (a B2B agreement, acceptable use, liability) | ◐ General terms only |
| Integrations (Google, Microsoft 365, GitHub, Jira, Zoom, DocuSign, Notion, Hugging Face…) | ✅ Broad |

---

## 5. Blockers to fix before approaching companies (ranked)

### Blocker 1: Make "we don't keep your work" true by default ❗
- **Change:** turn the AI activity log **off by default** for every account, or at least for every business space. Make it **opt-in** ("Help improve Ensemble: share my AI activity for 30 days"), or keep only content-free metadata (model, tokens, duration, error class, purpose) without messages or tool inputs and outputs.
- Keep content logging available as a **customer-controlled debug switch** ("Turn on detailed AI logs for 24 hours so support can help"), visible in an admin view.
- **Then say it plainly** on the Trust page: "We don't store your prompts, documents or code, and we never train on them. Here's exactly what we log." Link the source file, which you can do because the code is open.
- Why first: this costs almost nothing, and without it the privacy pitch isn't honest. Buyers who read the open code or the privacy policy will find it.

### Blocker 2: Production-grade hosting and properly licensed AI ❗
- Move the API and database off the home server to a paid host with managed Postgres, encrypted disks, point-in-time recovery and a documented region. Cheap options: Hetzner or OVH (EU), DigitalOcean, Fly, Railway, or Azure on a **paid** subscription.
- Move included AI to a **production-eligible** subscription. Apply for startup credits meant for production (Microsoft for Startups, AWS Activate, Google for Startups) instead of Visual Studio dev/test credits.
- Publish: the region, the backup schedule, a restore-test date, and a **status page** (Better Stack, Instatus or Upptime are free to start).

### Blocker 3: Organizations (a company inside Ensemble) ❗
The minimum business feature set (**Recommendation**):
1. **Organization** with a name, logo, domain(s), and an **owner and admin** role.
2. **Members**: invite by email, **auto-join by verified domain**, seats counted from this.
3. **Org spaces** owned by the organization, not a person, so they survive someone leaving.
4. **Roles**: Admin · Member · Guest (client) · Viewer. Raise the per-space member limits for org spaces.
5. **Offboarding**: remove a member, which moves their org-space work to an admin, revokes their keys, MCP grants and paired computers from org spaces, and leaves their personal spaces with them.
6. **Admin console**: members, seats, spaces, connected apps, paired computers, active keys and OAuth grants, usage and credits, the audit ledger filtered by org, and an export of all org data.
7. **Policies**: allowed engines, models and providers; included AI on or off; public links on or off; connected apps allowlist; "connected-app writes need admin approval."
8. **2FA**: TOTP or passkeys, which the admin can require.

### Blocker 4: A team self-host package
- Package what's already in `infra/deploy` as **"Ensemble Team Server"**: one `docker compose up` (Postgres with pgvector, Redis, API, worker, Hub), an `.env` wizard, built-in backups, an upgrade command, and local models (Ollama) or the company's own Azure OpenAI, Bedrock or Vertex keys.
- It's the answer to "we can't send documents to a startup's cloud", which is exactly what you said gives companies confidence. Combined with agents on their own computers, **nothing leaves the company except calls to the model provider *they* choose.**
- FSL already allows internal use. Sell **support, updates and admin features** as a licence (§7).

### Blocker 5: Billing
- Stripe Billing (or Paddle or Lemon Squeezy as merchant of record, if handling sales tax and VAT yourself is a burden): plans, seats, trial, invoices, spend caps for included AI.

### Blocker 6: Trust page and paperwork (free to do)
See §6.

---

## 6. Earning trust without certifications

Everything here is cheap or free and answers what small-company buyers actually ask. Security reviewers say a trust or security page, a whitepaper and a clear posture satisfy many customers without a questionnaire. Selling to small startups often never triggers a security review at all.

### 6.1 Four deployment levels (make this the centre of the sales story)
| Level | Where Ensemble's data lives | Where agent work runs | Who it's for |
|---|---|---|---|
| **1 · Ensemble Cloud** | Ensemble's hosted service (with blocker 1 fixed: no content logging) | The company's own computers, their own subscriptions | Most startups |
| **2 · Cloud + your models** | Hosted | Their computers, plus **their own** API keys (Azure OpenAI, Bedrock, Anthropic, OpenAI with zero data retention) | Startups with a provider agreement |
| **3 · Team Server (self-hosted)** | **The company's own server or VPC** | Their computers, local or own-contract models | Agencies with NDAs, privacy-sensitive firms |
| **4 · Local only (desktop)** | One computer | That computer | Individuals and evaluations |

### 6.2 The Trust page (publish on ensemblework.com/trust)
1. **Data flow diagram:** what goes to the hosted service, what stays on your computer, what goes to which model provider. (Your diagram DSL could draw it.)
2. **What we store, and what we never store,** linked to the source files that prove it.
3. **Subprocessors:** Vercel, Cloudflare, Azure (blob, AI), Resend, each model provider, each with its purpose and region.
4. **Hosting and region,** backups, restore tests, encryption at rest and in transit.
5. **AI and training:** "We never train on your data. Included AI goes to Azure OpenAI under Microsoft's terms" (state the actual terms). BYO keys follow your own provider agreement.
6. **Access:** who at Ensemble can access production (today: you alone), how access is logged, and that you don't read customer content.
7. **Agent safety:** Apply and Undo, approvals, sealed secrets, folder trust, sandbox, the audit ledger.
8. **Your rights:** export, erasure, retention, deletion timelines including backups (state the backup expiry, for example 7 days).
9. **Open source:** "Our code is public. Audit it." And the FSL → MIT promise, which protects customers if Ensemble stops.
10. **Security contact:** `security.txt`, a disclosure policy, and a hall of thanks instead of a paid bounty.
11. **Status page link** and **changelog.**

### 6.3 Paperwork to prepare once, then reuse
- **DPA template** (GDPR Art. 28, with Standard Contractual Clauses if data leaves the EU). India's DPDP Act also applies if you serve Indian companies. Open templates exist; have a lawyer review it once when revenue allows.
- **Pre-filled security questionnaire:** answer a short, standard one (for example CAIQ-Lite or SIG-Lite) once and publish it as a PDF. There's also a free template for assessing a startup vendor without SOC 2 that you can answer.
- **Security whitepaper** (2–4 pages): architecture, data flows, controls, incident response.
- **Incident response plan** (1 page): who, how fast, how customers are notified (for example within 72 hours).
- **Business terms:** a B2B subscription agreement, acceptable use, a liability cap, an uptime *target* (not a financially backed SLA yet).

### 6.4 Cheap security hygiene that answers common questions
- 2FA on your own GitHub, Vercel, Azure, Cloudflare and Stripe. Least-privilege keys. Dependabot or Renovate. Secret scanning. CodeQL (free for public repos).
- A free external scan (OWASP ZAP) before launch, then publish a summary.
- Rotate operator secrets; document who has access.
- Run a restore test from backup every quarter and note the date on the Trust page.

---

## 7. Where companies will pay, and how to price

### 7.1 What they pay for (in order of willingness, my view)
1. **A shared team workspace with admin control** (org, members, roles, offboarding). This is the classic reason to pay for a "Team" plan.
2. **Keeping data in-house:** Team Server with support, the strongest differentiator for Tiers B and C.
3. **Governed agent work:** approvals, audit export, policies. This is the reason to pick Ensemble over letting staff use agents with no oversight.
4. **Integrations that save time:** GitHub, Linear, Slack, Google or Microsoft 365, meeting imports, two-way sync.
5. **Included AI convenience** (only with caps), for non-technical teammates who don't have their own subscriptions.
6. **Onboarding help:** a paid setup session, import from Notion, Linear or Jira, custom skills.

### 7.2 What the pricing data says
- Buyers dislike per-seat pricing **for agents**: only 9% call it the fairest model, and 57% prefer usage-based (G2 2026).
- But for software they use day to day, buyers **ask for per-seat or capped, budgetable pricing for AI features** (Futurum 2H 2026). Hybrid (seats plus metered AI) is the most common model in 2026 (Growth Unhinged survey).
- Buyers prefer agent access **bundled into plan tiers** (43%) over per-agent fees (6%) (Simon-Kucher 2026).
- Small businesses' typical total AI budget is **$25–249 a month** (Bluevine). Price so a 5-person team fits inside that.

### 7.3 Suggested plans (Recommendation; validate with design partners)
| Plan | Price idea | For | Includes |
|---|---|---|---|
| **Free** | $0 | Individuals, evaluation | Personal spaces, local-only desktop, BYO subscriptions and keys, MCP, limited history |
| **Team** | **$10–15 per member per month** (annual discount) | Startups, agencies | Organization, admin, roles, guests, org spaces, 2FA enforcement, audit view and export, policies, integrations, **agents on your own subscriptions at no markup**, a small pooled credit of included AI with a **hard cap** and dashboard |
| **Team Server** (self-hosted) | **About $1,500–5,000 per year per server** (or $6–10 per member per month), first year discounted for design partners | Agencies with NDAs, privacy-sensitive firms | Same features, runs on the customer's server, updates, email support, a setup call |
| **Add-ons** | Credit packs; paid onboarding (import, skills setup) | — | — |
| *Later: Business and Enterprise* | When SOC 2 exists | 50+ seats | SSO and SCIM, SLA, DPA negotiation |

Principles: **never mark up the customer's own AI subscriptions;** charge humans per seat, cap anything metered, show a usage dashboard. That answers the three things buyers ask for: fairness, predictability and control.

---

## 8. Feature plan for business customers (ordered)

### Phase 0, now to week 3: honesty and stability (no new features)
- [ ] AI activity log off by default, or metadata only, with an opt-in debug switch (Blocker 1)
- [ ] Move hosting and included AI to production-eligible infrastructure, publish the region, add a status page (Blocker 2)
- [ ] Trust page v1, subprocessor list, security.txt (§6.2)
- [ ] Refresh the landing page for companies: "Your team's work hub for AI agents, with your data on your machines"

### Phase 1, weeks 3–8: the minimum for a team to pay
- [ ] **Organizations:** org, admin role, invite by email and domain, org spaces, raised member limits (Blocker 3)
- [ ] **2FA** (TOTP or passkey), admin can enforce
- [ ] **Offboarding** flow
- [ ] **Billing:** Team plan, trial, seats, invoices, AI spend caps (Blocker 5)
- [ ] **Team onboarding path:** a 5-surface default (Board, Pages, Meetings → tasks, Runs, Connect GitHub and Slack), with the rest optional
- [ ] **Guest (client) role** for agencies

### Phase 2, weeks 8–16: trust differentiators
- [ ] **Team Server:** a supported docker-compose package, docs, licence keys, upgrade path (Blocker 4)
- [ ] **Admin console:** usage, connected apps, paired computers, keys and grants, org audit export
- [ ] **Policies:** allowed engines, models and connectors; public links on or off; approval requirements
- [ ] **Monthly "agent work report"** per org (runs, outcomes, time saved). It doubles as ROI proof for the buyer.
- [ ] **Hybrid semantic search** (pgvector is already in the schema). Briefs get better, and the value shows in demos.

### Phase 3, months 4–9: grow inside accounts
- [ ] Two-way **Linear** and **GitHub Issues** sync; **Slack** notifications and approvals (approve a run from Slack)
- [ ] App Store and Play Store phone app with Needs me, approvals and run status (today `ensemble-app` runs only in Expo Go)
- [ ] Templates by company type (startup product team, agency client delivery, research lab)
- [ ] Shared skills library for the org ("how we do code review", "client report format")
- [ ] SSO through Google Workspace or Microsoft Entra as **OIDC** (cheap). SAML and SCIM wait for the Enterprise tier.

### Freeze until there are paying teams (Recommendation)
Ink and stylus expansion beyond what's on `main`, whiteboard extras, new Today tiles, consumer-style Node features, plot extras. Each is good, but none moves a company to pay.

---

## 9. Reliability: what to make sure of before charging
| Area | Minimum standard |
|---|---|
| Uptime | Target 99.5% to start (about 3.6 hours down a month), measured publicly on the status page |
| Backups | Nightly plus point-in-time recovery if the host supports it; quarterly restore test, logged |
| Incidents | Status-page post within 30 minutes; written follow-up for anything over an hour |
| Deploys | Keep main → production, but add a rollback command and maintenance windows for migrations |
| Monitoring | Alerts on API errors, queue backlog, disk, backup failure (Prometheus and Grafana already exist; add paging) |
| Data safety | A tested "export everything" for an org; a documented deletion timeline including backups |
| Support | One channel (email or shared Slack Connect for design partners), with a stated response time (for example one business day) |
| Key-person risk | A documented runbook in `private/` and an emergency contact. Tell customers about export, open source and self-host as the continuity plan. |

---

## 10. How to reach them (go-to-market)
1. **5–10 design partners** from your network, Indian and global startup communities, agencies, and open-source users of the repo. Offer free Team for 6 months in exchange for weekly feedback and a case study.
2. **Founder-led demos** of one loop: *meeting → tasks → assign to Claude Code on the dev's own laptop → evidence → accepted → the page updates itself.*
3. **The agency angle:** "Run each client in its own space; give clients a guest view; their code never leaves your machines."
4. **The privacy angle** for Tier C: "Self-host Ensemble on your own server. Use your own models. We never see your data."
5. **Content:** "How we govern AI agents at a 10-person startup", the data flow diagram, the open-source audit trail. Post on HN and X, and in communities around Claude Code, Codex and Cursor.
6. **Listings:** MCP directories, Linear's integrations directory (as an agent), GitHub Marketplace, Product Hunt once billing exists.

---

## 11. Risks to manage
| Risk | Mitigation |
|---|---|
| A buyer reads the code or policy and finds content logging | Blocker 1, first |
| An outage on the home server during a pilot | Blocker 2 before any paid pilot |
| Microsoft suspends dev/test-credit resources used for production | Move to a paid or startup-credit subscription |
| Too many surfaces confuse teams | Team onboarding path; freeze list |
| A larger customer demands SOC 2 | Say no politely for now; use the Trust page, questionnaire and self-host; revisit after about $10–20k MRR |
| Legal exposure (DPA, liability) without a lawyer | Use reputable templates; cap liability in terms; get one lawyer review when the first paying customers arrive |
| Solo-founder support load | Limit design partners to 10; build an admin console that removes support tickets (self-serve export, offboarding, usage) |

---

## Sources
- IDC, SMBs and AI (June 2026): https://www.idc.com/resource-center/blog/from-wait-and-see-to-all-in-how-smbs-are-rewriting-their-ai-story/
- Bluevine 2026 Business Owner Success Survey (via tech.co and Bluevine): https://www.bluevine.com/blog/small-business-ai-trends-report-2026 · https://tech.co/news/barriers-to-ai-study
- Startups.co.uk and Sage founder survey: https://startups.co.uk/news/half-of-business-founders-are-leaking-sensitive-data/
- QuickBlox SMB AI survey: https://quickblox.com/blog/ai-adoption-in-small-businesses-real-insights-from-business-owners/
- G2 2026 AI Agents report (via SaaStr): https://saastr.com/g2s-2026-ai-agents-report-only-9-of-buyers-think-seat-pricing-is-fair-57-want-usage-based-and-74-will-shop-you-at-renewal
- Simon-Kucher 2026 (via MarketScale): https://www.marketscale.com/industries/software-and-technology/only-23-of-software-vendors-price-ai-agent-access-apart-from-human-seats
- Futurum 2H 2026 pricing split: https://futurumgroup.com/wp-content/uploads/2026/08/The-Pricing-Split-Why-Core-Software-and-AI-Cant-Share-One-Commercial-Model_AIOKK202608.pdf
- Growth Unhinged, State of B2B Monetization 2026: https://www.growthunhinged.com/p/the-state-of-b2b-monetization-in-2026
- Shadow AI: https://www.cio.com/article/4124760/roughly-half-of-employees-are-using-unsanctioned-ai-tools-and-enterprise-leaders-are-major-culprits.html · https://www.pagerduty.com/?p=100313
- Security without SOC 2: https://www.foundra.ai/key-reads/security-questionnaire-soc2-enterprise-sales-gate-2026 · https://www.foundra.ai/key-reads/security-trust-reviews-close-enterprise-deals-2026 · https://ramimac.me/dsqs · https://www.stackmatix.com/blog/startup-security-trust-page · https://safe.security/resources/templates/startup-vendor-security-questionnaire-no-soc-2/ · https://www.entrepreneur.com/building-a-business/what-is-soc-2-compliance-and-does-your-saas-business-need-it
- Visual Studio Azure credits are dev/test only: https://learn.microsoft.com/visualstudio/subscriptions/faq/subscriber/azure/ · https://azure.microsoft.com/pricing/member-offers/msdn-benefits-details/
- Ensemble repo: `docs/07`, `docs/28`, `docs/29`, `docs/30`, `docs/33`, `docs/01` §8, `docs/DESKTOP.md`, `docs/02` §16
