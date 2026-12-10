# Hosting and scaling as customers grow

*Why this is in a go-to-market plan: a customer's first outage, or the first time they ask "where is our data?", decides whether they stay. Today the API runs on a home server behind a Cloudflare Tunnel, and included AI uses Visual Studio dev/test Azure credits (see `../../selling-to-companies/`). Fix both before wave 1.*

## 1. Stages

| Stage | Customers | Hosting | Approximate monthly cost (estimate) | Must have |
|---|---|---|---|---|
| **A: Launch** | 0–25 teams (up to about 300 users) | One managed VM (4–8 vCPU, 16–32 GB) running API, worker, Redis and model runtime; **managed Postgres** with point-in-time recovery; files in object storage; Hub on Vercel (as today) | $100–300 | Region published, nightly backups plus PITR, status page, alerts, restore test |
| **B: Growth** | 25–150 teams | Separate API and worker VMs (2+ API behind a load balancer), managed Redis, managed Postgres with a standby, CDN for files | $400–1,200 | Zero-downtime deploys, staging environment, on-call alerts to your phone, monthly restore test |
| **C: Scale** | 150+ teams or the first large customer | Container platform (managed Kubernetes or Fly Machines or Azure Container Apps), read replicas, queue autoscaling, **second region** (India plus EU or US) | $1,500+ | Uptime target 99.9%, incident process, data residency choice per org |

## 2. Where to host (options)

| Option | Good for | Notes |
|---|---|---|
| **Azure (paid subscription)** | Continuity with today's Azure blob and AI | Apply for **Microsoft for Startups** credits, which are meant for production, unlike Visual Studio credits. Central India region for Indian customers. |
| **AWS** | Broad services, **AWS Activate** credits, Mumbai and Hyderabad regions | Bedrock gives Claude models under AWS terms, useful for "private AI" |
| **Google Cloud** | **Google for Startups** credits; Vertex AI | Mumbai and Delhi regions |
| **Hetzner or OVH** | Cheapest EU hosting | Good for EU data residency; fewer managed services |
| **DigitalOcean, Fly.io, Railway, Render** | Simple managed Postgres and apps | Fast to move to; DigitalOcean has a Bangalore region |

**Recommendation:** apply to all three startup credit programmes at once, then move to whichever gives the largest production-eligible credit, so the first 12–24 months of hosting and included AI are largely covered.

## 3. Data residency as a sales feature
- Default region: **India** (for Indian customers) and **EU or US** later.
- Show the region on the Trust page and in each org's settings ("Your data is stored in: Mumbai").
- Large and legal customers will ask. The Team Server answers every residency question.

## 4. Team Server (self-hosted) as a product
- **Package:** `docker compose` (Postgres with pgvector, Redis, API, worker, Hub, Caddy), an `.env` wizard, a backup script, an `ensemble upgrade` command, and an optional Ollama container for local models.
- **Supported targets:** a Linux VM with 4 vCPU and 16 GB RAM in the customer's AWS, Azure or GCP account, or on their own hardware.
- **Licence key** for paid features; **telemetry off by default**; updates published monthly.
- **Support model:** email, plus a shared Slack or WhatsApp channel for the first 10 customers.

## 5. Reliability checklist before taking money
- [ ] Status page (Instatus, Better Stack or Upptime) linked from the app and the Trust page
- [ ] Alerts: API errors, queue backlog, disk, failed backups → push and SMS to the founder
- [ ] Backups: nightly plus PITR; **quarterly restore test**, logged with its date
- [ ] Deploy rollback in one command; database migrations tested on staging
- [ ] A documented incident template (what happened, impact, fix, prevention)
- [ ] Rate limits and per-org caps on included AI so one customer can't cause a bill spike
- [ ] A cost dashboard (hosting plus AI per org per month)

## 6. When hosting changes trigger sales changes
| Trigger | Sales effect |
|---|---|
| Managed Postgres plus status page live | Can sell to agencies and small firms with confidence |
| Team Server packaged | Can open law firms, IP-sensitive engineering firms, larger companies |
| Second region | Can sell to EU firms that require EU residency |
| SOC 2 Type 1, then Type 2 (when revenue allows) | Can enter procurement at companies of 200+ |
