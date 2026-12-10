---
name: meeting-notes
title: Meeting notes
when: find, read, write, edit, recap or delete meeting notes; action items and decisions from a meeting; notes imported from Zoom or other meeting tools
tools: hub_import_meeting_notes, hub_list_meeting_notes, hub_read_meeting_note, hub_item_context, hub_search_work, hub_create_meeting_note, hub_update_meeting_note, hub_delete_meeting_note, hub_restore_entity, hub_list_events, hub_list_people, hub_create_tasks, hub_search_context, zoom_list_meetings, zoom_get_meeting_summary, zoom_get_transcript, zoom_list_recordings, hub_manage_record
match: \b(meeting notes?|minutes|transcripts?|standup|stand-up|1:1|one-on-one|sync notes|retro|action items?|decisions?|recap (of|from) (the|my|our|today'?s|yesterday'?s) (meeting|call|sync))\b
paths: /meetings
---
Meeting notes live at `/meetings`: written in Ensemble, or brought in from meeting tools (read only, and they say where they came from).

Find and read
- hub_list_meeting_notes with query (a title or a person) and from and to, then hub_read_meeting_note with meetingId: notes, attendees, decisions and action items, in parts when long.
- A meeting written up as a page is a page: when no note matches, hub_search_work without kinds finds it.
- "What did we decide with Mira last week": the notes for that range with query "Mira", each read, then the decisions and who owns what.
- Before a recurring meeting, or "what happened last time": hub_item_context with the meeting's handle (its summary, decisions, the tasks made from it and their status, and earlier meetings of the series, rel earlier).
- Meeting tools: one connected through MCP (Granola, Fireflies, Fathom, Krisp, Jamie, Otter) is read live with its mcp_ tools (hub_how_to apps adds them); one connected with a key is imported with hub_import_meeting_notes (source, since; at most 20 meetings; proposeTasks only when they also want action items as tasks). A Zoom meeting with no note: zoom_list_meetings, then zoom_get_meeting_summary, or zoom_list_recordings and zoom_get_transcript.

Write
- New note: hub_create_meeting_note with title, date, time, notes in Markdown (Notes, Decisions, Action items), attendeeIds from hub_list_people, and eventId from hub_list_events for a calendar meeting (its title, time and attendees come from the event).
- Add or rewrite: hub_update_meeting_note with meetingId, matchTitle, mode append or replace. Delete: hub_delete_meeting_note (Trash). Imported notes cannot be changed here.
- Action items as tasks: one hub_create_tasks call, status proposed, with owner and due where the note gives them.
- A recap: 3 to 6 bullets of decisions and next steps; saved (mode append, under a Recap heading) only when they ask.
- Use only what the notes or transcript say; name an owner only when the text does.
