/**
 * What a cloud run is asked to do (docs/43): the task as the person wrote it, from the claim, the texts of the
 * skills linked to it (`cloudSkills` in cloud/request.ts), and a few lines on where it runs. The vendor's cloud
 * has none of Ensemble's tools, questions or files, so the prompt says so instead of naming them.
 */
import { CLOUD_OFFERS, type CloudAgent } from "@ensemble/shared-types";
import { PAGE_HEADING, withoutPageSection, type JobSpec } from "../../remote/contract.js";
import { SKILLS_COME_AFTER } from "../../workspace/skill-text.js";

/** Claude Code on the web takes the task on its command line, in a terminal window: kept short. */
const LIMIT: Record<CloudAgent, number> = { codex: 30_000, "copilot-cli": 30_000, "cursor-agent": 30_000, "claude-code": 8_000 };

export function cloudPrompt(spec: Pick<JobSpec, "title" | "task" | "instructions" | "attachments">, agent: CloudAgent, repo: string, thread = "", skills: ReadonlyArray<{ name: string; text: string; library?: boolean }> = []): string {
  const title = (spec.task?.title ?? spec.title ?? "Task").trim();
  const page = spec.task?.page?.trim() ?? "";
  const description = page ? withoutPageSection(spec.task?.description ?? "", page) : (spec.task?.description ?? "").replace(PAGE_HEADING, "## The task page").trim();
  const instructions = spec.instructions?.trim() ?? "";
  const files = spec.attachments.map((file) => file.filename).slice(0, 20);
  const notes = [
    `This task comes from Ensemble and runs in ${CLOUD_OFFERS[agent].name} on ${repo}.`,
    "Work on a new branch. When you finish, say what you changed and how you checked it.",
    "Ensemble's tools and the person's computer are not reachable from here: decide what you can, and list any question you would have asked.",
    files.length ? `Files attached to the task in Ensemble are not here: ${files.join(", ")}.` : "",
  ].filter(Boolean);
  // A turn of an Agents-tab thread: the conversation so far, then the message to act on now.
  const asked = thread.trim() ? [`## Earlier in this conversation\n${thread.trim()}`, instructions ? `## Now\n${instructions}` : ""] : [instructions ? `## For this attempt\n${instructions}` : ""];
  // Last before the notes: a task too long for the prompt loses them first.
  const linked = skills.length
    ? [`## Skills linked to this task`, ...(skills.some((skill) => skill.library) ? [SKILLS_COME_AFTER] : []), skills.map((skill) => `### ${skill.name}\n${skill.text}`).join("\n\n")].join("\n")
    : "";
  const parts = [`# ${title}`, page, description, ...asked, linked, `## How this run works\n${notes.join("\n")}`].filter(Boolean);
  const text = parts.join("\n\n");
  const limit = LIMIT[agent];
  if (text.length <= limit) return text;
  // The notes stay whole; the task's own text is cut.
  const tail = `\n\n## How this run works\n${notes.join("\n")}`;
  return `${parts.slice(0, -1).join("\n\n").slice(0, limit - tail.length - 40)}\n\n(The rest of the task is in Ensemble.)${tail}`;
}
