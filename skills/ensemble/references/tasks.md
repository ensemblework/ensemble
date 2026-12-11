---
name: tasks
title: Tasks, todos, projects and deliverables
when: create, change, move, finish, delete or restore tasks, todos, projects and deliverables; what is due or overdue
tools: hub_list_tasks, hub_get_task, hub_item_context, hub_search_work, hub_create_tasks, hub_update_task, hub_delete_task, hub_delete_tasks, hub_assign_to_agent, hub_list_agent_options, hub_restore_entity, hub_read_task_page, hub_read_page, hub_update_page, hub_list_projects, hub_create_project, hub_list_deliverables, hub_create_deliverable, hub_update_deliverable, hub_complete_deliverable, hub_delete_deliverable, hub_delete_entity, hub_list_due, hub_list_people, hub_list_repos, hub_link_repo, hub_unlink_repo, hub_list_approvals, hub_create_watcher, hub_list_watchers, hub_cancel_watcher, hub_update_project, hub_run_workflow, hub_manage_record, hub_read_record_details
match: \b(tasks?|todos?|to-dos?|deliverables?|projects?|board|backlog|kanban|clear (it|everything|all)|due|overdue|priorit(y|ies)|assign(ed)?|mark(ed)? .{0,30}(done|complete)|move .{0,40} to|in progress|blocked)\b
paths: /board, /tasks, /projects, /completed, /today
mentions: task, project, deliverable
---
A task (a todo) has a status: proposed, todo, in_progress, waiting_approval, blocked, done or dropped. It can have a project, a deliverable, people, labels, a priority (critical, p0 High, p1 Medium, p2 Low), a due date, an owner (me, agent, unassigned) and a page.

Find
- By words: hub_list_tasks with query; narrow with status, owner or label, and use offset when total is larger than what came back.
- By id: from a mention, the open task or a list result. Never reuse a similar task's id.
- Everything around one task (the meeting and words it came from, people, dependencies, related and earlier work): hub_item_context with its handle, before preparing, explaining or assigning it.
- Projects hub_list_projects; deliverables hub_list_deliverables with projectId; people hub_list_people.

Do
- Add one or several: one hub_create_tasks call. The title is a short action ("Send Q3 deck to Mira"); detail, steps and context go in page (Markdown for its page). Status proposed for work you inferred, todo when they asked for it.
- Set owner, priority, due, labels, project (projectName) and people only when the request says so: "for Mira by Friday" means people and due, "urgent" priority p0, "have the agent do it" owner agent. Never guess the rest.
- Change, move or finish: hub_update_task with taskId, matchTitle (its exact current title) and only the fields that change. "Done" is status done; "move to project X" is projectId or projectName; "due Friday" is a YYYY-MM-DD date from today. Several tasks: one call each, in the same step.
- Delete one: hub_delete_task (Trash). Several, "all" or "every done task": one hub_delete_tasks call with all: true or a filter (status, owner, label, projectId, query), never one call per task. Bring back: hub_restore_entity kind task.
- A task's page: hub_read_page with taskId; add with hub_update_page (taskId, matchTitle, mode append). Your text goes on the page: the short description under the title and the notes field are the person's.
- Projects: hub_create_project, hub_update_project; remove with hub_delete_entity kind project. Deliverables: hub_create_deliverable, hub_update_deliverable, hub_complete_deliverable, hub_delete_deliverable. Link a GitHub repo: hub_link_repo.
- Due, overdue or this week: hub_list_due with from and to (overdue: a past date to yesterday).
- "Tell me when every task under X is done": hub_create_watcher (hub_list_watchers, hub_cancel_watcher).
- To an agent: hub_assign_to_agent (hub_how_to agents). A custom board ("my EnsembleWork board", a `/board?board=<id>` link): hub_how_to boards.
- A created task waiting for Apply has no id yet: do not update it in the same turn.

Examples
- "Mark the deck task done and push the budget one to next Monday": hub_list_tasks for "deck" and for "budget", then two hub_update_task calls.
- "Clear out everything that is done": one hub_delete_tasks with status done.
- "Add todos from this page": read the page, then one hub_create_tasks with each action item, status proposed.
