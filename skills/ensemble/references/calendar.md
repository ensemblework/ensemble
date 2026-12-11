---
name: calendar
title: Calendar, meetings and reminders
when: upcoming meetings and events, what is on a day or week, free time, creating or moving calendar events, reminders
tools: hub_list_events, hub_list_due, hub_list_meeting_notes, hub_read_meeting_note, hub_list_reminders, hub_create_reminder, hub_update_reminder, hub_delete_reminder, hub_dismiss_reminder, hub_list_people, calendar_list_events, calendar_create_event, calendar_update_event, outlook_calendar_list_events, outlook_calendar_create_event, zoom_list_meetings, calendar_list_calendars, outlook_calendar_list_calendars, calendar_free_busy, outlook_calendar_free_busy, calendar_manage_event, outlook_calendar_manage_event, hub_run_workflow
match: \b(calendar|meetings?|events?|schedule[ds]?|agenda|tomorrow|today|tonight|this week|next week|monday|tuesday|wednesday|thursday|friday|saturday|sunday|remind(er)?s?|availability|free (time|slot)|busy|invite|book|reschedule)\b
paths: /today, /meetings
---
Ensemble keeps the person's calendars as one list: Google Calendar, Outlook (Teams meetings included) and calendar links (ICS), read every 30 minutes, each meeting once even when several calendars have it. hub_list_events reads that list; its calendar field names where an event came from. For an event's live state, or its id before a change, use the Google or Outlook tools.

Read
- "What meetings do I have tomorrow": hub_list_events with absolute dates; give time, title, who and the meeting link, each meeting once.
- "What is my day like": hub_list_events and hub_list_due for today (overdue work first, then what is due), and reminders from hub_list_reminders.
- Free time: the events in the range, and the gaps inside working hours (9:00 to 18:00 unless they say otherwise). Exact availability: calendar_free_busy or outlook_calendar_free_busy with real calendar ids (calendar_list_calendars, outlook_calendar_list_calendars) and absolute instants; a calendar you cannot read is unknown, never free.
- Notes for a meeting: hub_list_meeting_notes, then hub_read_meeting_note; notes kept as a page named after the meeting turn up in hub_search_work. Zoom summaries: zoom_list_meetings.
- hub_list_events empty or its sync shows an error while a calendar is connected: read it live with calendar_list_events or outlook_calendar_list_events.

Change
- New event: calendar_create_event or outlook_calendar_create_event with title, start and end (YYYY-MM-DDTHH:MM), attendees as email addresses (hub_list_people) and googleMeet or teamsMeeting for a call. Invites go out when it is created: say who gets one. Repeating: recurrence with frequency (daily, weekly, monthly, yearly), interval, weekdays MO to SU, and count or until.
- Move or rename (Google): calendar_update_event with the live event id. Cancel, RSVP, recurrence, or a change either app makes: calendar_manage_event or outlook_calendar_manage_event with the live id and its exact title (matchTitle); a move sends start and end. scope event is one occurrence; series is every one, only when asked. A change may notify attendees: say who.
- A repeating meeting is a calendar event, not a routine. A private nudge is a reminder: hub_create_reminder with dueDate (and dueTime), changed with hub_update_reminder, removed with hub_delete_reminder or hub_dismiss_reminder.
- Tool arguments take absolute dates and times, never "tomorrow" or "5pm".
- No calendar connected: say so and link [Settings → Connections](/settings?tab=connections#calendars) (Google, Microsoft 365, or a calendar link for iCloud, Proton, Fastmail or holidays).
