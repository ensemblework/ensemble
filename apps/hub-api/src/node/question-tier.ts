/**
 * The slim tier of a lead's turn that only answers a question its plan step's coding agent asked (node/run-decisions.ts
 * `askLead`; docs/35 §6.2). Such a turn needs the question and the words it may quote, not the crew's conversation: it
 * runs in a conversation of its own with no history, its update (`questionNote`) holds the question, the owner's words
 * and the crew's rules, the plan's goal, requirements and constraints, the step's brief and that step's line on the
 * board, and it is offered only `node_answer_question` and a few reads (node/brain.ts). Pure.
 */
import { renderConstraints } from "./plan-contract.js";
import { boardLine } from "./board.js";
import { rulesList } from "./crew-rules.js";
import type { PlanData, PlanStep } from "./plans.js";
import type { NodeTurn } from "@prisma/client";

/** The node tools a question turn keeps: the answer, and the computer's files to read (when its owner lets it). */
export const QUESTION_NODE_TOOLS: ReadonlySet<string> = new Set(["node_answer_question", "node_computer_files"]);

/** Ensemble's own tools a question turn keeps: reads of the owner's work, for a spec or page the plan names. */
export const QUESTION_HUB_TOOLS: readonly string[] = ["hub_search_work", "hub_read_page", "hub_read_task_page", "hub_read_file"];

/** `node_turns.operation_id` of a lead's turn for its step's question. */
export const questionOperation = (decisionId: string) => `question:${decisionId}`;

/** Whether this is a lead's turn that only answers its step's question. */
export function questionTurn(turn: Pick<NodeTurn, "reason" | "planStep" | "operationId">): boolean {
  return turn.reason === "attention" && !turn.planStep && Boolean(turn.operationId?.startsWith("question:"));
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const cut = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`);

export type StepQuestion = { id: string; title: string; options?: readonly string[]; recommended?: string | null };

/**
 * What the lead's question turn is told: the question, then everything it may quote (each with the source to name) and
 * the step's line on the board; then what to do. About 3,000 characters at most.
 */
export function questionNote(input: { data: PlanData; step: PlanStep; question: StepQuestion; rules?: readonly string[] }): string {
  const { data, step, question } = input;
  const options = question.options?.length ? ` (options: ${question.options.map((option) => `“${option}”`).join(", ")})` : "";
  const suggested = question.recommended?.trim() ? `; it suggests “${question.recommended.trim()}”` : "";
  const words = data.ownerWords;
  const owner = [words?.request ? `“${cut(words.request.trim(), 900)}”` : "", ...(words?.changes ?? []).slice(-3).map((change) => `“${cut(change.text.trim(), 400)}”`)].filter(Boolean);
  const requirements = data.requirements.map((row) => `${row.id}: ${cut(oneLine(row.text), 200)}${row.acceptance.length ? ` (${row.acceptance.map((item) => `${item.id}: ${cut(oneLine(item.text), 160)}`).join("; ")})` : ""}`);
  const mission = [data.goal ? cut(oneLine(data.goal), 300) : "", ...requirements.slice(0, 6)].filter(Boolean);
  const constraints = renderConstraints(data.constraints);
  return [
    `@${step.handle}'s coding agent (step ${step.id} of your plan, ${step.kind}) asks: “${cut(oneLine(question.title), 400)}”${options}${suggested}. It waits for the answer (question ${question.id}).`,
    "",
    "What you may quote, word for word:",
    owner.length ? `Your owner's words (source owner):\n${owner.join("\n")}` : "",
    input.rules?.length ? `The crew's rules (source owner):\n${rulesList(input.rules).join("\n")}` : "",
    mission.length ? `The plan's goal and requirements (source mission):\n${mission.join("\n")}` : "",
    `The step's brief (source step):\n${cut(step.brief.trim(), 700)}`,
    constraints ? `The plan's constraints (source constraints):\n${cut(constraints, 700)}` : "",
    "",
    `On the board:\n${boardLine(step, data.steps)}`,
    "",
    `Answer it with node_answer_question when one of these states the answer: quote those words exactly and name the source${suggested ? ", or take the agent's own suggestion (source default) when nothing here says otherwise" : ""}.`,
    "If only your owner can decide it (a sign-in, money, a secret, a matter of taste, something that cannot be undone), leave it: they get it as a card when your turn ends. Then reply exactly (no reply).",
  ]
    .filter((line, index, lines) => line !== "" || (index > 0 && lines[index - 1] !== ""))
    .join("\n");
}
