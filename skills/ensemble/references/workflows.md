---
name: workflows
title: Dependent actions
when: several actions where one creates a record another must use; complete a linked request under one Apply
tools: hub_run_workflow, hub_list_people, hub_list_projects, hub_list_tasks, hub_create_person, hub_create_project, hub_create_tasks, hub_create_page
match: \b(then (attach|link|create|add|invite)|and (attach|link) (it|them)|workflow|dependent|everything together)\b
---
Several writes where one needs a record another creates, proposed as one plan: read the existing targets first, then hub_run_workflow with a title and ordered steps, each with id, tool and input. Point at an earlier step's result with a reference object such as {"$ref":"person.person.id"}, never a guessed id or a placeholder string.

Example: step person runs hub_create_person; step tasks runs hub_create_tasks with people [{"$ref":"person.person.id"}]. A project's id is project.project.id, a page's page.id, the first created task's tasks.tasks.0.id; the exact fields come from each tool's result. References point only at earlier steps; no read tools and no workflow inside a workflow.

One Apply approves the plan shown. Finished steps are kept: a failed step stops the rest, and the same Apply again carries on without repeating them. A step cut off before its receipt is checked, not run again.
