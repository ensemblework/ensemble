# Validation research plan: test the new profiles before building for them

*Part of `market-research/new-profiles/`. Written 15 December 2026. Everything in this folder is desk research and judgement. This file is the plan to check it against real people in **six weeks, for under ₹10,000 / $120**, so that features are built for the profiles that pass. **Recommendation** throughout.*

## 1. What we need to learn

For each profile, five questions decide whether to invest:

| # | Question | Measured by |
|---|---|---|
| Q1 | Is the pain real and frequent? | Interviews: a specific recent example, how often it happens |
| Q2 | What do they use now, and what does it cost? | Interviews and survey |
| Q3 | Which Ensemble features would make them switch? | Feature ranking in the survey; fake-door clicks |
| Q4 | What will they pay, and who pays? | Price test on landing pages; direct ask after a demo |
| Q5 | How do we reach them cheaply? | Reply rate and cost per activated user by channel |

## 2. Methods

### 2a. Interviews (the core)
- **Sample:** 6–12 per profile for the wave A and B profiles; 4–6 for wave C. About 80 interviews in total.
- **Recruit:** the channels in each profile file. Offer a ₹500 / $10 gift card or 3 months of Plus. Never pay more; it attracts the wrong people.
- **Length:** 25 minutes, recorded with consent; import the transcript into Ensemble's meeting notes (use the product to run the research).
- **Rule:** ask about the past, not the future ("tell me about the last time…"), and never pitch before the last five minutes.

**Interview guide (adapt per profile)**
1. Walk me through your last week of work. Where did the time go?
2. Tell me about the last time [the profile's key pain from its file] happened. What did you do?
3. Which tools did you use for that? What do you pay for them, and who pays?
4. What have you tried to fix it? Why did it stick or not?
5. If you could hand one part of your week to an assistant, which part? What would it need to know?
6. What would stop you from putting client or research material into an AI tool?
7. (Last five minutes) Show a 2-minute demo of the closest Ensemble flow. "What would you use first? What's missing? Would you pay ₹X / $Y a month for this?"
8. Who else should I talk to?

### 2b. Survey (breadth)
- One survey with a profile question at the start and branching sections; target 300 responses across profiles.
- Distribute through the communities in each file and to Ensemble's existing sign-ups.
- **Core questions:** role and size of team; top three time sinks (pick from a list); tools used and paid for; monthly tool spend; ranking of 8 candidate features for their profile (from section 5b of each file); concerns about AI and data; willingness to pay at three price points (Van Westendorp: too cheap, a bargain, getting expensive, too expensive).

### 2c. Fake-door and landing-page tests
- One landing page per profile at `/for/<profile>` with the profile's message and a feature list; a "Start free" button and one "Get early access to [new feature]" button.
- Small traffic from free community posts plus $10–15 of Reddit or Meta per page (inside the `../advertising/` monthly budget).
- **Measure:** visit → sign-up, and fake-door click rate per new feature.

### 2d. Concierge pilots
For the riskiest new features (transcription plus coding, transcript-to-everything for creators, draft minutes for CS firms, experiment log for labs), deliver the result **by hand** to 3–5 users for two weeks before building. If they won't use it when it's free and handmade, don't build it.

### 2e. Usage data from the product
Tag every sign-up with the profile chosen at onboarding (requires adding the new roles or template sets). Track activation (the profile's first meaningful action), week-4 retention and plan upgrades per profile.

## 3. Six-week schedule

| Week | Work | Output |
|---|---|---|
| 1 | Write interview guides and survey; build 5 landing pages (wave A); list 40 contacts per wave A profile | Guides, survey link, pages live |
| 2 | 30 interviews (wave A); survey out; community posts | Notes in Ensemble, tagged by profile |
| 3 | 25 interviews (wave B); start 2 concierge pilots | First patterns |
| 4 | 15 interviews (wave B and C); 2 more concierge pilots; small paid traffic to pages | Click and sign-up data |
| 5 | Close survey; analyse; price tests | Scorecard per profile |
| 6 | Decision review; update the ranking in `README.md` and the build order in `../monetization/05-build-order.md` | Go / wait / drop per profile |

## 4. Scorecard and decision rules

Score each profile after week 5:

| Signal | Green | Red |
|---|---|---|
| Pain (interviews with a specific recent example) | Over 60% | Under 30% |
| Will pay at the planned price (asked directly after demo) | Over 25% | Under 10% |
| Landing page visit → sign-up | Over 8% | Under 2% |
| Top fake-door feature click rate | Over 6% | Under 2% |
| Cost per activated user (paid tests) | Under $3 | Over $10 |
| Concierge pilot retention (still using at week 2) | 3 of 5 | 0–1 of 5 |

- **Go:** four or more green, no red on pain → build the profile's top feature and template set; start outreach at full weekly targets.
- **Wait:** mixed → keep the free template and landing page, revisit in a quarter.
- **Drop:** red on pain or on pay for a paid profile → remove from the plan; keep a note of why.

## 5. Where the data lives
- One **Research** project in Ensemble: a page per interview (transcript plus notes), tagged by profile and pain; a dataset for survey results with plots; a board for the decision per profile.
- This dogfoods the qualitative-coding and survey-to-dataset flows from `02-researchers-non-tech.md` and shows where they hurt.

## 6. Rules
- Consent for every recording; delete recordings after 90 days; keep only anonymised notes in the repo.
- Never put a participant's name, contact or employer in this repository.
- Don't promise features in interviews; say "we're deciding what to build".
