# Sales assets and tools

*Build these once, in weeks 0–4, and reuse them in every playbook.*

## 1. Assets checklist

| Asset | What it is | Used by |
|---|---|---|
| **Landing page** (refresh ensemblework.com) | One headline, one 60-second demo video, three proof points, pricing, "Start free" and "Book a demo" | Everyone |
| **Segment pages** | `/for/startups`, `/for/agencies`, `/for/law`, `/for/research`, `/for/developers`, `/for/education`: same layout, segment-specific story, screenshots and templates | Each playbook links its own page |
| **Trust page** (`/trust`) | Data flows, what is and isn't stored, subprocessors, region, backups, export and erasure, open-source link, `security.txt` | Every non-developer sale |
| **Security pack** (PDF) | 2–4 page security overview, pre-filled questionnaire (CAIQ-Lite or SIG-Lite style), DPA template, subprocessor list | Mid-size and up, all law firms |
| **Demo videos** | One 60-second "loop" video plus one 3-minute video per segment | Cold outreach, social, segment pages |
| **Live demo space** | A seeded demo org per segment (a fake startup, agency, law firm or lab) you can show in calls | Discovery and demo calls |
| **Templates gallery** | Public templates per profession (already in the product) with "Use this template" links | Developers, students, teachers, researchers |
| **Case studies** | One page each: before, after, numbers, quote | From month 3 on |
| **Comparison pages** | "Ensemble vs Notion", "vs Linear", "vs ClickUp", "vs Multica": fair, factual, with a table | SEO and late-stage buyers |
| **Docs** | docs.ensemblework.com (exists), plus "Getting started for teams" | Everyone |
| **Founder story** | Why you built it, on the About page and in a pinned post | Warm outreach, communities |

## 2. Tools (low cost)

| Need | Tool options | Monthly cost (approximate) |
|---|---|---|
| CRM | HubSpot free, Attio free tier, Notion or a Sheet at first, **or Ensemble itself** (a "Sales" space with people, companies as projects, and deals as tasks; use your own product) | $0 |
| Prospect lists | LinkedIn (free plus manual), Apollo free tier, Crunchbase or Tracxn free views, YC and incubator directories, Wellfound | $0–50 |
| Cold email | A **separate sending domain** (for example `tryensemble.com`) with Google Workspace; a sequencer such as Instantly, Lemlist or Smartlead; or plain Gmail at low volume | $10–40 |
| Scheduling | Cal.com (open source) or Calendly | $0–12 |
| Video | Loom or Screen Studio for demos | $0–15 |
| Analytics | PostHog (product, already in use per `docs/07`), Plausible for the website | $0–10 |
| Newsletter | Buttondown, Substack, Beehiiv | $0 |

## 3. Cold email: protect your domain

- Send from a **separate domain**, never `ensemblework.com`, so a spam problem can't hurt product email.
- Set up **SPF, DKIM and DMARC**, and add a one-click unsubscribe. Gmail and Yahoo require these of bulk senders, and keep the spam-complaint rate under 0.3%.
- Warm up the domain for 2–3 weeks, then send **no more than 30–50 emails a day per inbox.**
- **Personalise the first line** of every email, so it couldn't have gone to anyone else.
- Laws: CAN-SPAM in the US (identify yourself, a postal address, an opt-out). In the EU and UK, B2B outreach usually relies on legitimate interest: keep it relevant, offer an opt-out, and don't keep data you don't need. In India, the DPDP Act's main duties start 13 May 2027, so treat prospect data carefully from now. *Not legal advice.*

## 4. Message templates (adapt per playbook)

**Warm intro request** (to a friend who knows the founder):
> Could you introduce me to {name}? I'm building Ensemble, a work hub where a team's tasks, docs and meetings become briefs their own AI agents can act on. I think {company} could get value because {specific reason}. Here's a 2-line blurb you can forward: "…"

**Cold email, version 1** (to a startup founder or CTO):
> Subject: {company}'s agents + your tasks
>
> Hi {first name}. Saw {specific: your post about using Claude Code / your job ad for…}. Most teams we talk to run 2–3 coding agents but re-explain context every time.
> Ensemble turns a task, its docs and meeting notes into a brief your own Claude Code or Codex picks up on your machines, and shows you what the agent did before you accept it. No AI markup. Your code stays on your laptops.
> Worth a 15-minute look? Here's a 60-second video: {link}
> {Your name}, founder

**Follow-up** (day 4): one line plus a different proof point. **Break-up** (day 10): "Shall I close this out?"

**LinkedIn connection note** (300 characters): who you are, why them, no pitch. Pitch only after they accept.

## 5. The demo call (30 minutes)
1. **5 minutes: discovery.** How do you work today? Which AI tools? What breaks?
2. **10 minutes: one-loop demo** matching their pain (not a feature tour).
3. **5 minutes: trust.** Where data lives; show the Trust page.
4. **5 minutes: offer.** Design-partner deal or pilot.
5. **5 minutes: next step.** Book the onboarding call before you hang up.
