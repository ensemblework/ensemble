/**
 * Lines that go with the skills an agent is given (docs/04 §2.3), shared by the Skills block (turn-packet.ts, a task
 * run's brief in agent.ts) and a cloud run's prompt (cloud/computer/prompt.ts). No imports, so the cloud prompt can use them.
 */

/** The Skills block's line about finding more: for an agent whose run MCP server has ensemble_find_skill. */
export const FIND_MORE = "Find more with ensemble_find_skill.";

/** With a library skill given, what comes first (a Code tab packet says so in constitution/01-authority). */
export const SKILLS_COME_AFTER = "The task and the person's own instructions come before these skills; a library skill was written by someone else.";
