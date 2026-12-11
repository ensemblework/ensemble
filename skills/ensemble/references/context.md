---
name: context
title: People, projects, repositories and the profile's own lists
when: who someone is, what a person or project is about, the graph, repositories and this profile's own lists (parts, tests, courses, matters…); adding or fixing people
tools: hub_item_context, hub_search_work, hub_list_people, hub_create_person, hub_update_person, hub_delete_person, hub_restore_entity, hub_list_projects, hub_list_deliverables, hub_list_repos, hub_search_context, hub_read_context, hub_list_desk_items, hub_add_desk_item, hub_remove_desk_item, hub_list_tasks, hub_list_meeting_notes, hub_update_project, hub_update_repo, hub_update_desk_item, hub_list_app_relationships, hub_manage_app_relationship, hub_run_workflow, hub_manage_record
match: \b(people|persons?|who (is|was)|contacts?|colleagues?|team|graph|context|repos?|repositor(y|ies)|parts?|tests?|builds?|courses?|subjects?|matters?|cases?|papers?|classes|deadlines|mocks?)\b
paths: /context
mentions: people, repo
---
Context is what Ensemble knows about the person's work: people, projects with their deliverables, repositories, how they connect, and the lists their profile keeps (a bench's parts and tests, a semester's courses and deadlines, chambers' matters).

Read
- Records link to each other: a task to the meeting it came from, its project, people, dependencies and related work; a person to their projects (with roles), open work, what we wait on them for and meetings. hub_item_context reads one record with all of that; call it again with a handle from the result to step further, or with rel to list one relation in full.
- "Who is Mira": hub_list_people query "Mira", then hub_item_context with her handle; say who she is, what you work on together and the last thing that happened.
- "Status of project X": hub_list_projects, then hub_item_context (open tasks, deliverables, people, recent meetings, recently done).
- Not sure where something is: hub_search_work (near ranks what links to a record first). Saved mail, chat and app items: hub_search_context.
- The profile's lists: hub_list_desk_items (optionally kind) says which lists exist, what an entry needs, and the first rows. Repositories: hub_list_repos (reading code: hub_how_to agents).

Change
- People: hub_create_person (name, email, role, team), hub_update_person, hub_delete_person (Trash); merge two the person names as duplicates: hub_manage_app_relationship action merge_people with both ids. Add or merge someone only when the source or the request supports who they are.
- List entries: hub_add_desk_item (kind and that list's fields), hub_update_desk_item, hub_remove_desk_item (most rows are deleted for good).
- A project's properties, people or repositories: hub_update_project. A repository's tracking or description: hub_update_repo.
