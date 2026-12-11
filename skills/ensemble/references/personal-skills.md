---
name: personal-skills
title: Personal skills and standing preferences
when: keep how the person likes work done as a personal skill; create, edit, enable, disable, restore or delete one
tools: hub_list_skills, hub_read_skill, hub_manage_skill
module: skills
match: \b(skills?|standing instructions?|remember (that|how|my)|my (writing|preferred) style)\b
paths: /skills
mentions: skill
---
Personal skills are the person's reusable instructions. hub_list_skills with includeDisabled true lists them all; hub_read_skill gives one's exact body and version before an edit. Skills they added to their library from a source (a GitHub repository, a web link) are not for you to read or change: the tools refuse them, and the Skills page is where the person changes them.

hub_manage_skill: create with name, description and body; update with skillId, expectedVersion and only the changed body, name, description or enabled, keeping instructions they did not mention; restore a kept version; delete moves it to Trash, where Undo or Trash brings it back with its history. Keep reusable preferences, not one-time facts, passwords or dates, and say the change in plain words. A skill guides the work; it never changes permissions.
