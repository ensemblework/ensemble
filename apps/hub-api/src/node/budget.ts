/**
 * The posting budget of a crew (docs/35 §6.2, "Who sees what"): which node texts reach the owner's chat as
 * messages, which become the plan card's one-line note, and which are dropped. Pure: node/brain.ts reads the
 * facts at the point where a turn's reply is posted and applies the verdict. Limits come from
 * node/heuristics.ts `posting`.
 *
 * In a crew room, while a plan of its lead runs there, the lead talks through the plan card: a turn that
 * changed the plan (node_plan, node_plan_revise, node_assign, node_delegate), a re-plan turn or an unblock turn
 * puts its words on the card as a note, and so does any other turn that is not a direct answer to the owner.
 * Only direct answers, an unblock turn's one question to the owner and the final report post. Everywhere in a
 * crew: the same words twice since the owner's last message are dropped, and after `streak` node texts in a
 * row with no owner message in between, the next folds into the card (or is dropped when no plan runs). The
 * final report and direct answers are never held back by the streak.
 */

/** What the turn was, for posting. */
export type PostTurn =
  /** The owner's own message started it, or it carries on their answer to a card. */
  | "answer"
  /** The lead's report turn: the one final message of a plan. */
  | "report"
  /** The lead's re-plan turn for stuck steps. */
  | "replan"
  /** The lead's turn for a step that ended blocked while others work (node/escalation.ts). */
  | "unblock"
  /** Anything else: a run's end, a watchdog note, a question routed to the lead. */
  | "other";

export type PostLimits = {
  /** Node texts in a row, with no owner message in between, after which the next is held back. */
  streak: number;
};

export type PostInput = {
  /** The room is a crew. Outside crews nothing is held back here. */
  crew: boolean;
  /** The node leads this crew. */
  lead: boolean;
  /** A plan this lead runs in this conversation is live: its card can take the note. */
  planLive: boolean;
  turn: PostTurn;
  /** Tool names the turn called successfully. */
  tools: readonly string[];
  /** The reply as it would be posted. */
  text: string;
  /** Node texts posted in this conversation since the owner's last message there, oldest first. */
  since: readonly string[];
  limits: PostLimits;
};

export type PostVerdict = { action: "post" } | { action: "note"; why: PostWhy } | { action: "drop"; why: PostWhy };
export type PostWhy = "plan_changed" | "replan" | "unblock" | "plan_live" | "duplicate" | "streak";

/** Tools that change a live plan: a turn that called one says so on the plan card, not in the chat. */
export const PLAN_TOOLS: ReadonlySet<string> = new Set(["node_plan", "node_plan_revise", "node_assign", "node_delegate"]);

/** Text as compared for repeats: case, punctuation, markup and spacing do not matter; words do. */
export function normaliseText(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[*_`#>~|[\]()]/g, " ")
    .replace(/[^\p{L}\p{N}@#$%+\-\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Whether the text asks the owner something: a question mark ends one of its sentences. */
export function asksOwner(text: string): boolean {
  return /\?(?:\s|$|["”')\]])/.test(text);
}

/** Where a turn's reply goes: a message, the plan card's note, or nowhere. */
export function postVerdict(input: PostInput): PostVerdict {
  if (!input.crew) return { action: "post" };
  const text = normaliseText(input.text);
  if (text && input.since.some((said) => normaliseText(said) === text)) return { action: "drop", why: "duplicate" };
  if (input.turn === "report") return { action: "post" };
  if (input.lead && input.planLive) {
    if (input.tools.some((name) => PLAN_TOOLS.has(name))) return { action: "note", why: "plan_changed" };
    if (input.turn === "replan") return { action: "note", why: "replan" };
    // An unblock turn posts only its one question for the owner, which a card cannot ask for it.
    if (input.turn === "unblock") return asksOwner(input.text) ? { action: "post" } : { action: "note", why: "unblock" };
    if (input.turn !== "answer") return { action: "note", why: "plan_live" };
  }
  if (input.turn !== "answer" && input.since.length >= input.limits.streak) return input.planLive ? { action: "note", why: "streak" } : { action: "drop", why: "streak" };
  return { action: "post" };
}

/** The card's note: the reply's first paragraph on one line, at most `max` characters. */
export function noteLine(text: string, max = 240): string {
  const first = text.trim().split(/\n\s*\n/)[0] ?? "";
  const line = first.replace(/^\s*(?:[-*]|\d+[.)])\s+/gm, "").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}
