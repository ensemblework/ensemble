/**
 * How a lead names a plan's steps (node_plan_revise `replaces`, `after`, `verifies`, `cancel`, `resolve`, `amend.steps`;
 * node_plan's `after`): by the stored id (`s1-444668`), its short id (`s1`) or another prefix of it, or the member's
 * handle (written with or without @ and hyphens). A reference that stops, replaces or changes a step (`destructive`:
 * replaces, cancel, resolve, amend.steps) takes only those, and a handle only while its member has exactly one
 * unfinished step. Other references (after, verifies, integrates) may also name a step by three or more whole words of
 * its brief, when they fit exactly one step. A reference that matches no step, or more than one, is refused with every
 * step's references, one per line, so the next call can name it. Steps a revision replaced are never offered. Pure.
 */

export type RefStep = { id: string; handle: string; kind: string; brief: string; status: string; outcome?: string; supersededBy?: string | null };
export type Resolved = { id: string } | { problem: string };

const loose = (text: string) => text.toLowerCase().replace(/^@/, "").replace(/[^a-z0-9#]+/g, "");
/** The whole words of a text, in order. */
const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** How many whole words of a brief a reference needs to name its step. */
const BRIEF_WORDS = 3;

/** The short id a stored id begins with ("s1" of "s1-444668"), or the id itself. */
export function shortId(id: string): string {
  return /^(s\d+)-[0-9a-f]{4,}$/i.exec(id)?.[1] ?? id;
}

/** A step that is done or passed with nothing left: a member's other steps are its open ones. */
const finished = (step: RefStep) => step.status === "done" && (step.outcome === "done" || step.outcome === "pass" || step.outcome === undefined);
const ended = (step: RefStep) => step.status === "skipped" || step.status === "stopped";

/** Whether `words` are a run of whole words of `brief`. */
function inBrief(words: readonly string[], brief: string): boolean {
  const all = wordsOf(brief);
  for (let start = 0; start + words.length <= all.length; start += 1) if (words.every((word, index) => all[start + index] === word)) return true;
  return false;
}

/** The step a stored id or a short id (or a prefix of the id) names: null when it names none; a problem when several. */
export function stepById(ref: string, steps: readonly RefStep[]): Resolved | null {
  const wanted = ref.trim();
  const exact = steps.find((step) => step.id === wanted) ?? steps.find((step) => step.id.toLowerCase() === wanted.toLowerCase());
  if (exact) return { id: exact.id };
  if (!/^s\d+(-[0-9a-f]*)?$/i.test(wanted)) return null;
  const lower = wanted.toLowerCase();
  const found = steps.filter((step) => !step.supersededBy && (step.id.toLowerCase() === lower || step.id.toLowerCase().startsWith(lower.includes("-") ? lower : `${lower}-`)));
  if (found.length === 1) return { id: found[0]!.id };
  return found.length > 1 ? { problem: `“${wanted}” matches more than one step (${found.map((step) => step.id).join(", ")}).` } : null;
}

/**
 * The step `ref` names. `prefer: "latest"` (for `after`): a member's handle names its latest step, finished or not;
 * otherwise its one open step. `destructive`: only an id, a short id or a member with exactly one unfinished step.
 */
export function resolveStep(ref: string, steps: readonly RefStep[], options: { prefer?: "open" | "latest"; destructive?: boolean } = {}): Resolved {
  const wanted = ref.trim();
  const byId = stepById(wanted, steps);
  if (byId) return byId;
  const live = steps.filter((step) => !step.supersededBy);
  const member = live.filter((step) => loose(step.handle) === loose(wanted));
  if (member.length) {
    const open = member.filter((step) => !finished(step) && !ended(step));
    if (options.destructive) {
      if (open.length === 1) return { id: open[0]!.id };
      return { problem: open.length ? `@${member[0]!.handle} has more than one unfinished step (${open.map((step) => step.id).join(", ")}): name the one you mean by its id.` : `@${member[0]!.handle} has no unfinished step: name the step by its id.` };
    }
    if (options.prefer === "latest") return { id: member.at(-1)!.id };
    if (open.length === 1) return { id: open[0]!.id };
    if (member.length === 1) return { id: member[0]!.id };
    return { problem: `@${member[0]!.handle} has more than one step (${member.map((step) => step.id).join(", ")}): name the one you mean.` };
  }
  const words = wordsOf(wanted);
  if (!options.destructive && words.length >= BRIEF_WORDS) {
    const found = live.filter((step) => inBrief(words, step.brief));
    if (found.length === 1) return { id: found[0]!.id };
    if (found.length > 1) return { problem: `“${wanted}” matches more than one step (${found.map((step) => step.id).join(", ")}).` };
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
    "The plan's steps (use the id, the short id, or the member when it has one unfinished step):",
    ...live.map((step) => `- ${step.id}${shortId(step.id) !== step.id ? ` (${shortId(step.id)})` : ""}: @${step.handle}, ${step.kind}, ${step.status}: “${brief(step.brief)}”`),
  ].join("\n");
}
