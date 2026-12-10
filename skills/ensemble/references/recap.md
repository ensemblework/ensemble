---
name: recap
title: Weekly recap, briefs and status updates
when: weekly recap, what happened this or last week, what is coming up, a status update or standup summary, the morning brief
tools: hub_weekly_recap, hub_list_due, hub_list_events, hub_list_tasks, hub_list_meeting_notes, hub_read_meeting_note, hub_search_context, hub_create_page, hub_update_page, hub_list_pages, hub_list_approvals
match: \b(recap|weekly|this week|last week|past week|next week|status update|standup|stand-up|summary of (my|the|our) (week|day)|what did i (do|get done)|what('?s| is) (coming|ahead)|morning brief|brief me|catch me up)\b
paths: /recap, /today
---
Build it from Ensemble's records, not memory.

A weekly recap
1. hub_weekly_recap with date, any day in that week (none for this week; "last week" is 7 days ago): what was finished, decided and slipped, the week's meetings, and what is due through next week.
2. More colour when they want it: hub_list_meeting_notes and hub_read_meeting_note for the big meetings, hub_search_context for notable mail and threads.
3. Write it as **Done** (3 to 7 bullets of outcomes), **Slipped** (with the new date when known), **Decisions** and **Next week** (hub_list_due and hub_list_events), naming people and projects as they appear.
4. Save it only when asked: hub_create_page titled with the absolute week ("Week of Oct 13 recap"), or hub_update_page mode append on an existing recap page.

Other summaries
- "What is coming up": hub_list_due and hub_list_events for today to 7 days on.
- "Catch me up" or a morning brief: overdue and due today (hub_list_due), today's meetings (hub_list_events), what waits on them (hub_list_approvals), mail worth a look from the last day (hub_search_context).
- A standup: yesterday's done, today's plan, blockers (tasks with status blocked).

Short enough to read in a minute; link items by their paths (`/tasks/<id>`).
