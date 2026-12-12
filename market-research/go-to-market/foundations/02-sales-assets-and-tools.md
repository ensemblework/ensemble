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

## 4a. India-first templates (added 12 December 2026)

Personalise the first line of every message so it could not have gone to anyone else. Keep emails under 90 words. Each segment playbook links here.

**CA firm, email**
> Subject: GST and ITR status for {firm}'s clients
>
> Hi {name}, I saw {firm} handles {GST, audits, startups} for clients in {city}. Most small CA firms I talk to track client documents across WhatsApp and Excel and chase them by hand. I built Ensemble: one board shows every client's GST, TDS and ITR status, and it drafts the document-chasing messages for your team. Free for a small team to start. Could I show you in 15 minutes this week? Here's a 60-second video: {link} {Your name}

**Law firm or advocate, email**
> Subject: Hearing dates and drafts for {firm}
>
> Hi {name}, I read {their article, post or a matter in the news}. I'm building Ensemble, a private workspace where every matter's hearing dates, drafts and client notes sit together, and your juniors can't lose them. Nothing you put in is used to train AI, and it can run on your own computer only. Would a 15-minute look be useful? {link} {Your name}

**LinkedIn connection note (under 200 characters).** LinkedIn caps notes at 200 characters on free accounts and allows about 100 invitations a week ([PhantomBuster](https://phantombuster.com/blog/social-selling/linkedin-connection-request-limit/)), which replaces the 300-character figure in section 4.
> Hi {name}, I'm building a workspace for {CA firms, small law firms, founders} in India and would value your view on how {firm} tracks client work. No pitch, promise.

**PA or EA, LinkedIn message after accepting**
> Thanks for connecting, {name}. I built Ensemble so assistants can turn every meeting promise into a tracked follow-up. Happy to give you a free personal account, no card. Want the link?

**WhatsApp or Telegram group share (with the admin's permission)**
> Made a free GST and ITR client tracker template for small CA firms: client list, monthly due dates, documents pending. Happy to share it with anyone who wants it.

## 4b. Finding leads for free

| Segment | Where the names are | How to qualify |
|---|---|---|
| CA firms | ICAI member and firm search, CAclubindia forum members, LinkedIn "Chartered Accountant" plus "Partner" at company size 2–50, Google Maps "CA firm in {city}" | Has a website or LinkedIn page, 3 or more staff, posts about GST or audits |
| Law firms and advocates | LinkedIn "Partner" or "Founder" at law practices of 2–50, Bar & Bench and LiveLaw firm news, Lawctopus and law-school alumni groups, Google Maps "law firm in {city}" | Advises startups or companies, has juniors, mentions technology |
| Tech startups | Inc42 and YourStory funding news, Startup India listings, Wellfound job posts, YC and Indian incubator directories, GitHub orgs with `AGENTS.md` or `CLAUDE.md` | Raised in the last 6 months, hiring engineers, uses AI coding tools |
| Agencies | Clutch, GoodFirms, DesignRush, Google Maps, LinkedIn companies of 11–50 in marketing services | Lists 5 or more clients, runs retainers |
| Edtech and coaching | Inc42 edtech coverage, Google Maps and JustDial city searches | Staff of 5 or more, runs batches |
| PAs and EAs | LinkedIn titles "Executive Assistant", "Personal Assistant", "Chief of Staff" at Indian startups and firms | Posts or comments about tools and productivity |

Keep every lead in Ensemble itself: a Sales project, one person record per contact, one task per deal with its next step dated. That doubles as the demo.

## 4c. Channel rules
- **LinkedIn:** connect first, pitch only after they accept, and post three times a week about the pain, not the product ("How CA firms lose a week every GST month").
- **X:** reply to AI builders and Indian founders daily; post short demo clips. This is where startup and global reach comes from.
- **Reddit:** read each subreddit's rules, help for two weeks before posting, and use the allowed "share your project" threads; moderators ban thinly veiled pitches ([The VC Corner](https://www.thevccorner.com/p/20-best-subreddits-for-startup-founders-2026)). Useful places: r/StartUpIndia, r/IndiaStartups, r/SaaS, r/startups, r/SideProject, r/smallbusiness, r/ProductManagement.
- **Communities:** CAclubindia, Lawctopus, SaaSBoomi, Headstart, The Product Folks, Indie Hackers, NLU and IIT alumni groups. Offer a free talk or template; never post a raw link.
- **WhatsApp and Telegram groups:** 2–3 groups a week, one useful share each, only with the admin's permission.

## 4d. A free offer that opens doors
Give each segment something useful before asking for a call: a **GST and ITR client tracker** for CA firms, a **matter and hearing-date template** for advocates, an **agent-brief template** for startups, and a **weekly-status routine** for managers and PAs. Each one is an Ensemble template link, so using it is signing up.

## 5. The demo call (30 minutes)
1. **5 minutes: discovery.** How do you work today? Which AI tools? What breaks?
2. **10 minutes: one-loop demo** matching their pain (not a feature tour).
3. **5 minutes: trust.** Where data lives; show the Trust page.
4. **5 minutes: offer.** Design-partner deal or pilot.
5. **5 minutes: next step.** Book the onboarding call before you hang up.
