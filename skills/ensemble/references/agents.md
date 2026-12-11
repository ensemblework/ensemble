---
name: agents
title: Agents, runs, code and what is running now
when: assigning a task to an agent (on their computer or here), run profiles, what is running and stopping it, recent runs and their results, the Code tab and changes waiting for review
tools: hub_assign_to_agent, hub_list_agent_options, hub_list_agent_sessions, hub_list_activity, hub_stop_activity, hub_list_runs, hub_get_run, hub_list_code_folders, hub_list_agent_changes, hub_list_approvals, hub_list_tasks, hub_get_task, hub_update_task, hub_list_repos, hub_repo_overview, hub_repo_read_file
match: \b(running|agents?|sessions?|runs?|jobs?|processes|stop|cancel|kill|halt|pause|in progress|working on|code|coding|codebase|repo|repository|clone|pull requests?|prs?|reviews?|diffs?|changes waiting|workspace|claude code|codex|cursor|terminal|my (machine|computer|laptop|mac|pc|desktop)|on (this|my) (machine|computer|laptop)|profiles?|delegate)\b
paths: /runs, /workspace, /code, /needs-me
---
Assign a task to an agent
- "Do this on my machine", "have an agent do it", "run it with my Careful profile": hub_assign_to_agent with the task's id (a mention, the open task or hub_list_tasks).
- profile, computer, agent and mode only when they name one: a profile by name or id (else their default), a computer by name ("any" for just "my computer"), Claude Code, Codex, Cursor or Ensemble's agent, and ask, review only or unattended.
- The work's repository (a GitHub link or owner/repo on the task or in their words): repoUrl. A folder they shared from that computer: folder, by name. Neither: a fresh empty folder.
- instructions: what to do and how to check it, from the task's page and their message.
- Not sure which profile or computer, or they ask what exists: hub_list_agent_options (profiles with the default marked, computers with online and folders), then ask with Choices.
- Starting a run is not doing the work: link the task, where the run's progress shows, and Runs.

Sessions
- A session is one conversation with their own coding agent, carried across the tasks continued in it. "What are my agents doing", "the session where Claude fixed the login": hub_list_agent_sessions (newest first, each with a short summary and whether it is working, waiting or idle); say each as agent · computer · folder: summary.
- "Continue that Copilot session": hub_assign_to_agent with session (its id) and the task, leaving agent, computer and folder out.

Running now and past runs
- hub_list_activity: everything running in this space (agent runs, imports, fetches), with ids and whether each can be stopped. "Stop it": hub_stop_activity with that id, only for what they asked to stop. Your own reply is not on that list.
- hub_list_runs (recent first; taskId narrows) then hub_get_run: steps, result, files changed, branch and pull request links. Link a run as `/runs?run=<id>`; claim only what its record shows.
- An agent's questions wait in [Needs me](/needs-me) (hub_list_approvals): the person answers those.

Code
- hub_list_code_folders: the folders and repositories the Code tab can use. hub_list_agent_changes: agent changes waiting for review, each with its link (`/code/review?review=<id>`).
- A repository: hub_list_repos, hub_repo_overview, then hub_repo_read_file for one file.
- The assistant does not edit code or run commands: coding goes to an agent with hub_assign_to_agent, or to their own editor connected over MCP ([Connect an editor](/connect)).
