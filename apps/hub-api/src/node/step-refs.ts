/**
 * How a lead names a plan's steps (node_plan_revise `replaces`, `after`, `verifies`, `cancel`, `resolve`, `amend.steps`;
 * node_plan's `after`): by the stored id (`s1-444668`), its short id (`s1`) or another prefix of it, the member's handle
 * when that member has one step that is not finished (written with or without @ and hyphens), or words of one step's
 * brief. A reference that matches no step, or more than one, is refused with every step's references, one per line, so
 * the next call can name it. Steps a revision replaced are never offered. Pure.
 */

export type RefStep = { id: string; handle: string; kind: string; brief: string; status: string; outcome?: string; supersededBy?: string | null };
export type Resolved = { id: string } | { problem: string };

const loose = (text: string) => text.toLowerCase().replace(/^@/, "").replace(/[^a-z0-9#]+/g, "");
const words = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/** The short id a stored id begins with ("s1" of "s1-444668"), or the id itself. */
export function shortId(id: string): string {
  return /^(s\d+)-[0-9a-f]{4,}$/i.exec(id)?.[1] ?? id;
}

/** A step that is done or passed with nothing left: a member's other steps are its open ones. */
const finished = (step: RefStep) => step.status === "done" && (step.outcome === "done" || step.outcome === "pass" || step.outcome === undefined);
const ended = (step: RefStep) => step.status === "skipped" || step.status === "stopped";

/**
 * The step `ref` names. `prefer: "latest"` (for `after`): a member's handle names its latest step, finished or not,
 * as it always has; otherwise its one open step.
 */
export function resolveStep(ref: string, steps: readonly RefStep[], options: { prefer?: "open" | "latest" } = {}): Resolved {
  const wanted = ref.trim();
  const exact = steps.find((step) => step.id === wanted) ?? steps.find((step) => step.id.toLowerCase() === wanted.toLowerCase());
  if (exact) return { id: exact.id };
  const live = steps.filter((step) => !step.supersededBy);
  const one = (found: readonly RefStep[]): Resolved | null => (found.length === 1 ? { id: found[0]!.id } : found.length > 1 ? { problem: `“${wanted}” matches more than one step (${found.map((step) => step.id).join(", ")}).` } : null);
  const lower = wanted.toLowerCase();
  if (/^s\d+(-[0-9a-f]*)?$/i.test(wanted)) {
    const byPrefix = one(live.filter((step) => step.id.toLowerCase() === lower || step.id.toLowerCase().startsWith(lower.includes("-") ? lower : `${lower}-`)));
    if (byPrefix) return byPrefix;
  }
  const member = live.filter((step) => loose(step.handle) === loose(wanted));
  if (member.length) {
    if (options.prefer === "latest") return { id: member.at(-1)!.id };
    const open = member.filter((step) => !finished(step) && !ended(step));
    if (open.length === 1) return { id: open[0]!.id };
    if (member.length === 1) return { id: member[0]!.id };
    return { problem: `@${member[0]!.handle} has more than one step (${member.map((step) => step.id).join(", ")}): name the one you mean.` };
  }
  if (words(wanted).length >= 4) {
    const byBrief = one(live.filter((step) => words(step.brief).includes(words(wanted))));
    if (byBrief) return byBrief;
  }
  return { problem: `“${wanted}” is not a step of this plan.` };
}

/** Every step a lead may name, one per line: its id, short id, member, kind, state and brief. */
export function stepList(steps: readonly RefStep[]): string {
  const live = steps.filter((step) => !step.supersededBy);
  const brief = (text: string) => {
    const line = text.replace(/\s+/g, " ").trim();
    return line.length <= 70 ? line : `${line.slice(0, 69).trimEnd()}…`;
  };
  return [
    "The plan's steps (use the id, the short id, or the member when it has one open step):",
    ...live.map((step) => `- ${step.id}${shortId(step.id) !== step.id ? ` (${shortId(step.id)})` : ""}: @${step.handle}, ${step.kind}, ${step.status}: “${brief(step.brief)}”`),
  ].join("\n");
}
