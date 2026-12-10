/**
 * Lines that go with the skills an agent is given (docs/04 §2.3), shared by the Skills block (turn-packet.ts, a task
 * run's brief in agent.ts) and a cloud run's prompt (cloud/computer/prompt.ts). Only @ensemble/shared-types, which the
 * cloud prompt imports too.
 */
import { SKILL_TRUST } from "@ensemble/shared-types";

/** The Skills block's line about finding more: for an agent whose run MCP server has ensemble_find_skill. */
export const FIND_MORE = "Find more with ensemble_find_skill.";

/** With a library skill given, what comes first (a Code tab packet says so in constitution/01-authority): the wording every surface uses. */
export const SKILLS_COME_AFTER = SKILL_TRUST.library;
