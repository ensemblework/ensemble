# Teachers, schools, coaching institutes and edtech companies

*Part of `market-research/professions/`. Written 10 December 2026. **Recommendation** marks my judgement.*

## 1. Summary
- **Teachers use AI a lot but rarely pay for it themselves.** In the US, 62% of teachers use AI in class (EdWeek, Aug–Oct 2026), and adoption has **plateaued**. Most rely on general tools (ChatGPT, Gemini, Copilot), with education tools like MagicSchool, Brisk and Diffit as add-ons, often free.
- **Schools buy, teachers don't.** Schools buy through ERPs and LMSs (in India: Teachmint, Schoolites at about ₹10 per student per month; globally: Google Classroom, Canvas, PowerSchool). Every purchase that touches **student data** needs a data-privacy agreement (FERPA and COPPA in the US; India's **DPDP Act children's-data rules apply fully from 13 May 2027**).
- **Edtech companies (PhysicsWallah, Classplus, upGrad and hundreds of small startups) are a different customer:** they're *startups*. Their content, ops and engineering teams fit Ensemble's Team plan like any startup, so sell them as Tier A, not as "education."
- **Ensemble already has a teacher profile** (This week's lessons, Who needs a check-in, Marking pile, Office hours, Course hub, Exam setter) with tiles for periods, marking, attendance, syllabus, duty and paper dates.
- **Recommendation:** treat individual teachers as a **free or low-cost growth channel** (no student personal data stored, so no school procurement). Sell **coaching institutes and private schools' staff teams** later. Sell **edtech companies** now, as startups.

## 2. Segments
| Segment | Buyer | Pays? | Data risk | Priority |
|---|---|---|---|---|
| **Individual teachers** (K-12, college lecturers, tutors) | Themselves | Rarely; at most $5–10/month | Low, if no student records are stored | ◐ Free and Pro funnel |
| **Private schools and school chains** (staff productivity) | Principal or management | Yes, per school, usually via ERP | **High** (minors' data) | ◐ Later, staff-only use |
| **Coaching institutes** (JEE, NEET, UPSC, CLAT in India; tutoring centres globally) | Owner | Yes, cost-sensitive | Medium (often adult or teen students) | ◐ Medium |
| **Universities** (faculty, research groups, admin) | Department or IT | Yes, slow procurement | Medium | ◐ Later; through research labs |
| **Edtech companies** (content, ops, tech teams) | Founder or CTO | **Yes** | Their own business data | ✅ **Now, as Tier A startups** |

## 3. The work and its pain points
**Teachers:** lesson planning; making worksheets and differentiated material; **marking and feedback** (the biggest time sink); attendance and records; parent communication; tracking students who need a check-in; exam setting and analysis; their own professional development. Teachers who use AI weekly save about **6 hours a week** (Gallup).

**Coaching institutes and edtech operations:** batch schedules, faculty coordination, doubt resolution, content production pipelines (video, notes, tests), test analytics, counsellor follow-ups, parent updates (in India, WhatsApp is the channel).

## 4. Trust and regulation
- **US:** FERPA (education records) and COPPA (under-13s; updated rules with compliance due **22 April 2026**). Districts expect a signed DPA, no training on student data, encryption, and breach notification (often within 72 hours).
- **India:** DPDP Act and Rules 2025. Core obligations, **including processing children's data with verifiable parental consent**, apply from **13 May 2027**. Surveys show 70% of Indian parents are uncomfortable with AI accessing their children's data.
- **Implication for Ensemble:** **don't store student personal data in the first versions.** Market teacher use as "your planning and marking workspace", with students as initials or IDs, and keep a local-only option.

## 5. Competition map
| Category | Players | Price | Strength | Gap for Ensemble |
|---|---|---|---|---|
| **Teacher AI toolkits** | MagicSchool (80+ tools), Brisk (Chrome extension), Diffit, SchoolAI, Khanmigo for Teachers, Curipod, Eduaide | Free to about $10/month; school licences | One-click lesson plans, quizzes, rubrics, feedback | Generators, not a workspace. No memory of *your* classes, students, timetable or past lessons. |
| **Big-tech AI for education** | Gemini for Education (Google Workspace for Education), Copilot (Microsoft 365 A), ChatGPT Edu and ChatGPT for Teachers, Claude for Education | Often free or bundled for schools | Distribution through the school's suite | Hard to beat on price. Ensemble should *connect to* Google Classroom and Drive. |
| **LMS** | Google Classroom, Canvas, Moodle, Schoology, Microsoft Teams for Education | Institutional | Assignments, grades | Ensemble isn't an LMS and shouldn't become one |
| **School ERP (India)** | Teachmint, Schoolites, Fedena (open source), Classplus (coaching SaaS), Vidyalaya | Per student or per module; Schoolites about ₹10/student/month | Fees, attendance, parent apps, WhatsApp | Administrative. Weak at the teacher's own planning and marking. |
| **Notes and planning** | Notion, OneNote, Goodnotes, Planboard, Planbook | $0–$10 | Flexible notes, planners | No education structure (periods, marking piles) and no AI on your classes |

## 6. What Ensemble already has
- **Teacher templates:** This week's lessons (timetable by period, lesson plan per class, next paper date), Who needs a check-in, Marking pile, Office hours, Course hub, Exam setter.
- **Tiles:** periods, marking, syllabus, attendance, duty, paper, countdown, mocks, accuracy, reading, citations, 1:1s.
- **Ink plan:** stylus marking and annotation of PDFs and slides is in the build plan (`docs/stylus-drawing-*.md`). That's **directly valuable to teachers** (marking scanned scripts).
- Meeting notes → tasks (parent meetings, department meetings).

## 7. Gaps
| # | Gap | Fix (Recommendation) |
|---|---|---|
| 1 | **Teacher-quality generators** (lesson plans, quizzes, rubrics) are missing as one-click actions | Ship "teacher skills" for the assistant: lesson plan, quiz, rubric, differentiated worksheet, report-card comment. Each saves into the course project. |
| 2 | **Marking with ink plus AI-suggested feedback** | Combine the planned PDF ink annotation with rubric-based feedback suggestions. The teacher approves each one (Apply and Undo fits). |
| 3 | **Google Classroom, Drive and Forms connectors** | Import rosters as initials, assignments and due dates; push materials back |
| 4 | **Student data safety posture** | "No student personal data" by default; pseudonymous student labels; data-retention presets per academic year |
| 5 | **Mobile and WhatsApp (India)** | Parent and student reminders through WhatsApp Business (later) |
| 6 | **Indian languages** | Hindi and regional-language worksheet generation and OCR |

## 8. Features that matter most (ranked)
1. Marking and feedback (time saved is the value).
2. Lesson and material generation grounded in *my* syllabus and past lessons.
3. Weekly timetable and plan (already there).
4. Student check-in tracking (pseudonymous).
5. Ink on PDFs (scripts, worksheets).
6. Classroom and Drive integration.

## 9. How to sell
| Segment | Approach |
|---|---|
| Teachers | **Free personal plan** (local-only or cloud with no student personal data), with Pro at about $5 a month or ₹199–299 a month. Grow through teacher communities, YouTube and Instagram educators, template marketplaces (Ensemble already has a marketplace), TPT-style sharing. |
| Coaching institutes | Staff Team plan at about ₹499 per staff member per month. Pitch content-pipeline management and faculty coordination. Partner with Classplus-type SaaS rather than compete. |
| Schools | Later. Needs DPA, parental-consent flows and DPDP compliance by May 2027. Pilot with **staff-only** use in one private school. |
| Edtech companies | Sell as startups (Team plan): content production, product and engineering, ops |

**Message:** "Your classes, lessons and marking in one place, with an assistant that knows your syllabus. No student data needed."

## 10. Verdict
**Priority: 5 of 7.** Good for **growth and brand** (teachers share tools), weak for revenue. Sell edtech companies now as startups. Keep the teacher plan cheap, safe and free of student data. Revisit schools after DPDP readiness.

## Sources
- EdWeek teacher AI survey, Nov 2026: https://edweek.org/technology/why-teacher-ai-use-has-plateaued-and-what-could-come-next/2026/11 · https://www.govtech.com/education/k-12/proportion-of-teachers-using-ai-powered-tools-plateaus-around-62
- Chartered College (general vs specialist tools): https://my.chartered.college/?p=41701
- MagicSchool usage study (Stanford SCALE): https://scale.stanford.edu/research-in-action/how-highly-active-k12-educators-are-using-ai-tools-like-magicschool
- Gallup 6 hours a week: https://www.yahoo.com/news/survey-60-teachers-used-ai-103000145.html
- Student data: https://schoolai.com/blog/ensuring-ferpa-coppa-compliance-school-ai-infrastructure · https://dev.to/bhavesh_pawar_8205920953a/what-is-coppa-in-2026-and-when-does-it-apply-to-your-edtech-product-56dd · https://www.orfonline.org/research/governing-learner-data-risks-in-india-the-dpdp-act-and-the-case-for-edtech-specific-regulation · https://analyticsindiamag.com/ai-features/what-schools-are-not-telling-you-about-ai-in-classrooms
- DPDP timeline: https://www.barandbench.com/view-point/meity-notifies-final-digital-personal-data-protection-rules-2025 · https://www.mondaq.com/india/privacy-protection/1707558/digital-personal-data-protection-rules-2025-highlights
- India edtech and ERPs: https://india.entrepreneur.com/?p=99335 · https://www.mordorintelligence.com/industry-reports/india-k-12-edtech-market · https://schoolites.com/compare/top-10-school-management-software-india · https://indiacsr.in/top-6-new-age-edtech-startups-in-india-in-2026/
