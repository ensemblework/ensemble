---
name: apps
title: Connected apps and bringing data in
when: anything in a connected app (Vercel, Notion, Jira, GitHub, Google Drive, Todoist, an MCP app…), what is connected, importing items, creating docs in an app, posting updates back
tools: hub_list_connections, apps_search, apps_read, apps_post_update, hub_import_app_file, hub_save_app_item_as_page, hub_import_meeting_notes, hub_list_files, hub_list_pages, hub_create_tasks, hub_search_context, drive_list_files, drive_read_file, onedrive_search, onedrive_read_file, sheets_read, slides_read, jira_search, jira_get_issue, hub_list_app_relationships, hub_manage_app_relationship, hub_preview_board_import, hub_start_board_import, hub_read_import, hub_manage_import, hub_run_workflow
appTools: true
match: \b(notion|google drive|drive|onedrive|one drive|dropbox|box|confluence|jira|linear|github|gitlab|asana|trello|clickup|monday|hubspot|salesforce|figma|zendesk|intercom|airtable|vercel|todoist|azure devops|google docs?|google sheets?|google slides?|sharepoint|connected apps?|connectors?|integrations?|connections?|what('?s| is| are)( \w+)? connected|is .{1,40} connected|which apps|my apps|import(ing)?|bring (it|them|in)|pull in)\b
---
What is connected in this space: hub_list_connections (app to check one). An app that is not connected: say so and link [Settings → Connections](/settings?tab=connections) with one sentence on what to connect.

Find things in an app
- apps_search with app (its id: "vercel", "todoist", "notion", "atlassian" for Jira and Confluence; omit to search every app), kind (project, deployment, issue, page, file, task) and query (words, a link or an id like ENG-42; empty lists recent items). Then apps_read with the same app, kind and id for the whole item as Markdown, in parts.
- An app connected through MCP has its own tools, named mcp_<app>_…. One connected without a sign-in sees public data only: say so when they ask about their own account there.
- Sharper searches: Google Drive drive_list_files (query, kind document, spreadsheet, presentation, pdf or folder); OneDrive onedrive_search; Jira jira_search with JQL (`assignee = currentUser() AND status != Done`); sheets_read, slides_read.
- Show matches as a short list (title, app, date, link) before acting on many; read an item before summarising it.

Bring things into Ensemble
- A file into Files: hub_import_app_file with source (google_workspace, microsoft_365, dropbox or box), kind (file or attachment) and id.
- A page or document as an Ensemble page (Notion, Confluence, Google Docs): hub_save_app_item_as_page with source, kind and id, one call per item, at most 10 a turn (say how many remain). Notion keeps nested pages and formatting; databases become tables with linked row pages; importing again keeps local edits.
- An issue, card or ticket as a task: hub_create_tasks with its title, and its link and a short summary in page.
- Meeting notes from Granola, Fireflies, Fathom, tl;dv, Krisp, Jamie or Otter connected with a key: hub_import_meeting_notes (source, since); connected through MCP, read them live with their mcp_ tools.
- A whole board or workspace: hub_preview_board_import, pick the real containers, preview again with previewId, check the sample and status mapping, then hub_start_board_import. hub_read_import shows progress (an import is finished only when its job says so); hub_manage_import cancels or undoes.
- Keep a source linked instead of copying it: hub_list_app_relationships, then hub_manage_app_relationship (attach, detach, refresh, add_as_task, import_people, link_project, unlink_project).

Create or change things in an app
- Google: docs_create, docs_append, sheets_create, sheets_append_rows, slides_create. Microsoft: word_create, excel_create, powerpoint_create. Give the link the result returns.
- A status update on a task's linked issue or ticket: apps_post_update with taskId.
