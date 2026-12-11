---
name: files
title: Files and items from connected apps
when: find, read or summarise files (PDF, Word, slides, sheets) and items synced from apps; bring a file in from a connected app or a web link; attach a file to a page
tools: hub_list_files, hub_view_file, hub_search_context, hub_read_context, hub_import_app_file, hub_save_file, apps_search, apps_read, hub_update_page, hub_read_page, hub_delete_entity, hub_restore_entity, hub_file_edit_info, hub_edit_file, hub_file_to_page, hub_export_page_file, hub_run_workflow, hub_manage_record
appTools: true
match: \b(files?|pdfs?|docx?|word doc(ument)?s?|pptx?|powerpoint|slides?|decks?|xlsx?|excel|spreadsheets?|csv|attachments?|uploads?|uploaded|documents?|resume|cv|contract|invoice|report)\b
paths: /files
mentions: file
---
Files holds two things:
- Files (`/files`): uploaded or imported originals. hub_list_files lists them; hub_view_file opens one (you get the file itself). A file on the open page is listed with its id.
- Items from apps: mail, events, messages, pull requests and issues Ensemble synced. hub_search_context finds them, hub_read_context reads one.

Read
- "What does the contract say about X": hub_list_files query "contract", then hub_view_file; quote the passage you rely on. "Summarise the deck": a short summary by slide or section. A file you cannot read: say so.

Bring a file in
- From a connected app: apps_search with the words, app google_workspace (Drive, Gmail attachments), microsoft_365 (OneDrive, Outlook), dropbox or box, and kind file (attachment for mail; Gmail words work, like `from:arjun filename:pdf`). Let them pick unless one fits, then hub_import_app_file with source, kind and id. A Google Doc, Sheet or Slides comes in as Word, Excel or PowerPoint.
- From a web link: hub_how_to web-files.
- Hosted accounts keep at most 20 files and 100 MB: a refused import says which limit, and removing a file frees room.

Change
- Attach to a page: hub_update_page (pageId or taskId, matchTitle, mode append) with a line `[@<file name>](ensemble://file/<file id>)`, which becomes a file card.
- Edit an original: hub_view_file, hub_file_edit_info, then hub_edit_file with the expectedSha256 it returned. replace_text changes one unique passage in Word, PowerPoint or text, code and CSV; edit_cells takes sheet names and 1-based rows and columns, or deleteRows. Its id stays, so attachments follow.
- A page from a file: hub_file_to_page (from a PDF or Word file, write the Markdown from what you read). A file from a page: hub_export_page_file; a Word export rebuilds formatting, so say so before replacing an original.
- Remove: hub_delete_entity kind document (Trash; hub_restore_entity brings it back).
