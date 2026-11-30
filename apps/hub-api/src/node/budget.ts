/**
 * The posting budget of a crew (docs/35 §6.2, "Who sees what"): which node texts reach the owner's chat as
 * messages, which become the plan card's one-line note, and which are dropped. Pure: node/brain.ts reads the
 * facts at the point where a turn's reply is posted and applies the verdict. Limits come from
 * node/heuristics.ts `posting`.
 *
 * In a crew room, while a plan of its lead runs there, the lead talks through the plan card: a turn that
 * changed the plan (it called one of node/plan-tools.ts `PLAN_TOOLS`), a re-plan turn or an unblock turn
 * puts its words on the card as a note, and so does any other turn that is not a direct answer to the owner.
 * Only direct answers (an answer to the owner's question posts even when the turn also changed the plan), an
 * unblock turn's one question to the owner and the final report post. Everywhere in a crew: a node's same words
 * twice since the owner's last message are dropped, and after `streak` node texts in a row with no owner message
 * in between, the next folds into a live plan's card (with no plan it posts). The final report and direct answers
 * are never held back by the streak.
 *
 * One voice: a crew's member speaks to the owner only when the owner's message behind its turn named it alone (or
 * among several in an independent round), or the owner answered its own card. Any other words of a member (a watchdog
 * note, a run's end outside that, a routed question) go on its working step's line, which its lead's board and the plan
 * card show, or nowhere.
 */

/** What the turn was, for posting. */
export type PostTurn =
  /** The owner's own message started it, it carries on their answer to a card, or a run outside a plan ended (its result goes to whoever asked). */
  | "answer"
  /** The lead's report turn: the one final message of a plan. */
  | "report"
  /** The lead's re-plan turn for stuck steps. */
  | "replan"
  /** The lead's turn for a step that ended blocked while others work (node/escalation.ts). */
  | "unblock"
  /** Anything else: a plan step's run that ended, a watchdog note, a question routed to the lead. */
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
  /** The turn made or changed a plan: it called one of node/plan-tools.ts `PLAN_TOOLS`, and the call did not fail. */
  changedPlan: boolean;
  /** The reply as it would be posted. */
  text: string;
  /** Node texts posted in this conversation since the owner's last message there, oldest first. */
  since: readonly string[];
  /** This node's own of them (another node's same words are not its repeat). Absent: all of `since`. */
  mine?: readonly string[];
  /** The owner's message that started the turn asks something: its answer is a direct reply, whatever else the turn did. */
  asked?: boolean;
  /** The node is a member of this crew, not its lead: the crew's voice is its lead. */
  member?: boolean;
  /** The owner's message behind the turn named this node alone (or among several in an independent round), or the owner answered its own card. */
  addressed?: boolean;
  /** This member has a working step in a live plan of the conversation: its words can go on that step's line. */
  memberStep?: boolean;
  limits: PostLimits;
};

export type PostVerdict = { action: "post" } | { action: "note"; why: PostWhy } | { action: "drop"; why: PostWhy };
export type PostWhy = "plan_changed" | "replan" | "unblock" | "plan_live" | "duplicate" | "streak" | "member";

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
  if (text && (input.mine ?? input.since).some((said) => normaliseText(said) === text)) return { action: "drop", why: "duplicate" };
  // One voice: a member the owner did not address speaks through its lead (its step's line), never in the chat.
  if (input.member && !input.addressed) return input.memberStep ? { action: "note", why: "member" } : { action: "drop", why: "member" };
  // The report, unless it went on with the plan (then it is not the final one, and its words go on the card).
  if (input.turn === "report") return input.lead && input.planLive && input.changedPlan ? { action: "note", why: "plan_changed" } : { action: "post" };
  if (input.lead && input.planLive) {
    // Their question gets its answer, even when the turn also changed the plan (the change gets the card's note too).
    if (input.turn === "answer" && input.asked) return { action: "post" };
    if (input.changedPlan) return { action: "note", why: "plan_changed" };
    if (input.turn === "replan") return { action: "note", why: "replan" };
    // An unblock turn posts only its one question for the owner, which a card cannot ask for it.
    if (input.turn === "unblock") return asksOwner(input.text) ? { action: "post" } : { action: "note", why: "unblock" };
    if (input.turn !== "answer") return { action: "note", why: "plan_live" };
  }
  // Past the streak a node's words fold into a live plan's card; with no plan to take them they still post.
  if (input.turn !== "answer" && input.since.length >= input.limits.streak && input.planLive) return { action: "note", why: "streak" };
  return { action: "post" };
}

/** Whether the owner's message asks something: a question mark, or a question word first. */
export function asksSomething(text: string): boolean {
  return asksOwner(text) || /^\W*(?:how|what|when|where|why|who|which|is|are|was|were|do|does|did|can|could|will|would|should|any)\b/i.test(text.trim());
}

/** How a question about progress opens: how is it going, how long, the status, any update, is it done. */
const STATUS = /^(?:(?:hi|hey|ok|so)[,!]?\s+)?(?:how(?:'?s| is| are)? (?:it|things|we|that|this|the \w+) (?:going|doing|coming(?: along)?)|how (?:long|far|much longer)|what(?:'?s| is) (?:the )?(?:status|progress|eta|update)|any (?:news|update|progress)|(?:status|update|progress)\b|where (?:are|is) (?:we|things|it)|is it (?:done|ready|finished)|are (?:you|we) (?:done|there)|still (?:working|going))/i;
/** What a status question never holds after its opening: another clause, or a change. */
const NOT_STATUS = /\b(?:and|but|also|plus|then|if|need|needs|put|use|add|make|switch|change|instead|should|must|want|please|don'?t|do not|move|rename|remove|drop|fix|write|skip|keep)\b|[,;:]/i;

/**
 * Whether the owner's message is nothing but a question about how the work is going: every sentence opens as one
 * and goes on at most a few words with no further clause or change ("any update on the build?"). An amendment never
 * takes such a message (node/plan-tools.ts node_plan_revise); "any update? we need dark mode too" is a change.
 */
export function statusQuestion(text: string): boolean {
  const said = text.replace(/@[a-z0-9-]+/gi, " ").replace(/\s+/g, " ").trim();
  if (!said || said.length > 120) return false;
  const sentences = said.split(/(?<=[?.!])\s+/).map((sentence) => sentence.trim()).filter(Boolean);
  return sentences.every((sentence) => {
    const opening = STATUS.exec(sentence.replace(/^\W+/, ""));
    if (!opening) return false;
    const rest = sentence.replace(/^\W+/, "").slice(opening[0].length).replace(/[?.!]+$/, "").trim();
    return rest.split(/\s+/).filter(Boolean).length <= 5 && !NOT_STATUS.test(rest);
  });
}

/**
 * Whether the owner's message asks for a change (the rule amendments follow, node/plan-tools.ts): any words but a question
 * about how the work is going. Steps added in a turn such a message started are the owner's, not its lead's growth.
 */
export function asksForChange(text: string | null | undefined): boolean {
  return Boolean(text?.trim()) && !statusQuestion(text!);
}

/** The card's note: the reply's first paragraph on one line, at most `max` characters. */
export function noteLine(text: string, max = 240): string {
  const first = text.trim().split(/\n\s*\n/)[0] ?? "";
  const line = first.replace(/^\s*(?:[-*]|\d+[.)])\s+/gm, "").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}
