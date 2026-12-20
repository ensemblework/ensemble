# 22 · Block diagrams for agents

What an agent is given when a turn asks for a diagram is the `diagrams` skill, Ensemble's own, in the skills registry ([04 §2.1](04_MODULE_SKILL_FORGE.md#21-ensembles-bundled-skills)):

- [`skills/diagrams/SKILL.md`](../skills/diagrams/SKILL.md): whether a diagram is the right answer (a table, a sentence or a chart in Plots may be), which kind by what carries the meaning, where the blocks come from (only what the agent read, a pasted diagram redrawn from its content, or a well-known system's standard design), cutting to the budget, labels, the diagram tools, writing the text, the signs it went wrong, checking and saving, changing a diagram, and one worked example.
- [`skills/diagrams/references/dsl.md`](../skills/diagrams/references/dsl.md): every shape, edge and style property, the edit operations of `hub_edit_diagram`, common mistakes and the worked examples (a swimlane, a data model, layers and cutting a crowded picture among them).

This page says how they reach agents and does not repeat them. The language itself is [21](21_BLOCK_DIAGRAMS_DSL.md) and its [cheat sheet](21_BLOCK_DIAGRAMS_CHEATSHEET.md).

- **The Hub assistant**: the `diagrams` playbook (`skills/ensemble/references/diagrams.md`, [11 §10.1](11_HOW_THE_ASSISTANT_WORKS.md#101-adding-a-playbook)) is the skill's `SKILL.md`, loaded when the message is about a diagram or mentions one, or the model asks for it (an open diagram page only breaks a tie) with `hub_how_to diagrams`; it is not in unrelated turns. The reference is the `diagram-language` playbook, which is never routed: the model loads it with `hub_how_to diagram-language`. Both need the diagrams module.
- **Ensemble Node** gets the same playbook in a turn its owner started, routed by the owner's words.
- **Agents through MCP** run the same tools with `ensemble_act`, and `hub_how_to` gives them the same text.
- **Where the text is read**: the API from `@ensemble/prompts` (`SKILLS`); each CLI release and sidecar ships the skill as files in `share/skills/diagrams/`.
