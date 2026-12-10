---
name: pages
title: Pages and notes
when: find, read, write, add to, rewrite or delete pages (standalone notes) and task pages; drafts, outlines and write-ups saved in Ensemble
tools: hub_list_pages, hub_read_page, hub_create_page, hub_update_page, hub_delete_page, hub_delete_pages, hub_restore_entity, hub_read_task_page, hub_list_tasks, hub_list_files, hub_read_page_blocks, hub_edit_page, hub_move_page, hub_export_page_file, hub_run_workflow, hub_manage_record, hub_read_record_details
match: \b(pages?|notes?|write[- ]?up|draft|outline|document this|jot|notebook|wiki)\b
paths: /pages
---
Pages are documents in the sidebar (`/pages/<id>`); every task also has one (`/tasks/<id>`). They hold headings, lists, checklists, tables, code, equations, and cards for files, diagrams, plots and people.

Read
- hub_list_pages (query matches titles), then hub_read_page with pageId (taskId for a task's page); long pages come in parts (nextOffset). The open page, when there is one, comes with the message.
- Exact blocks for a precise edit: hub_read_page_blocks (revision, paths, each block's Markdown).

Write
- New page: hub_create_page with a clear title and a Markdown body: `#` and `##` headings, `-` lists, `- [ ]` checklists, `| a | b |` tables, fenced code, math as `$x^2$` in a line and `$$` lines around a display equation (a price as `\$5`).
- Add to a page: hub_update_page with pageId (or taskId), matchTitle (its current title) and mode append. Rewrite it: mode replace, only when they asked to rewrite.
- A precise change: hub_edit_page with the revision and paths from hub_read_page_blocks and replace, replace_text (a phrase, keeping its formatting), insert_before, insert_after or delete; blocks you leave alone stay as they are, and paths in later edits refer to the page after the earlier ones.
- Mention a record in the Markdown as `[@Label](ensemble://<kind>/<id>)` (file, people, project, task, diagram, plot, deliverable, repo); a file link becomes a file card.
- Move: hub_move_page. Export: hub_export_page_file. Delete: hub_delete_page, or hub_delete_pages for several (one Undo restores them all, children included); a task's page goes with its task.
- Your text goes in the page body: a task's short description under its title is the person's.

A good page leads with the point, keeps the person's words and facts, writes dates in full ("Oct 14"), and is no longer than it needs to be.
