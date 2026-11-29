/** How a node's answer becomes a room message. Pure. */

export const NO_REPLY = "(no reply)";
const APPLY_HINT = /\n*Nothing has changed yet(?: —|\.) [pP]ress Apply\.\s*$/;

/** Outcome lines the assistant loop adds when the reply does not mention them (assistant/reply.ts). */
const OUTCOME = /^(Done|Proposed, not applied yet|Not added|Not done): /;

/** The reply as posted. Where tool chips and approval cards show the outcomes, their repeated lines go. */
export function cleanReply(text: string, outcomesShown: boolean): string {
  const body = text.replace(APPLY_HINT, "").trim();
  if (!outcomesShown) return body;
  const kept = body.split(/\n{2,}/).filter((paragraph) => !paragraph.split("\n").every((line) => OUTCOME.test(line.trim())));
  return kept.join("").trim() ? kept.join("\n\n").trim() : body;
}

/** What opens a progress line: "let me", "I'll", "I'm now", after an optional "OK," or "Now". */
const ABOUT_TO = /^(?:(?:ok(?:ay)?|alright|great|good|now|next|first|then|so)[,.!]?\s+)?(?:let me|let's|i(?:'ll|’ll| will| am going to|'m going to|’m going to)|i(?:'m|’m| am) now)\b/i;
/** A first word ending in -ing that is a verb at work ("Reading", "Checking"), not a noun ("Nothing", "Morning"). */
const GERUND = /^(?:(?:ok(?:ay)?|alright|now|next|first|then|so)[,.!]?\s+)?([A-Za-z]+ing)\b(?!:)/i;
const NOT_VERBS = new Set(["nothing", "something", "everything", "anything", "morning", "evening", "thing", "string", "spring", "king", "ring", "wing", "building", "during", "pending", "missing", "remaining", "warning", "heading", "ceiling", "setting", "meeting", "funding", "pricing", "timing", "rating", "ranking", "thinking"]);
/** One sentence that is not a question, a list item, a heading or a quote: narration never carries those. */
const ONE_LINE = /^(?![-*>#|]|\d+[.)])[^\n?]{1,240}$/;

/** A short line that says what the agent is about to do: progress narration, not an answer. */
export function isNarration(paragraph: string): boolean {
  const line = paragraph.trim();
  if (!ONE_LINE.test(line)) return false;
  if (ABOUT_TO.test(line)) return true;
  const word = GERUND.exec(line)?.[1]?.toLowerCase();
  return Boolean(word && !NOT_VERBS.has(word));
}

/**
 * The reply without the progress narration an agent on its owner's AI plan wrote before its answer: a
 * computer whose Ensemble joined every message of the turn (before the CLI kept only the agent's last
 * message, subscriptions/copilot-output.ts) sends "Reading…\n\nChecking…\n\nThe answer". Only leading
 * narration goes, never the answer itself: a reply that is nothing but narration stays as it is. Sentences
 * glued without a space ("…compare.Pulling the board") are set apart first.
 */
export function dropNarration(text: string): string {
  const body = text.replace(/([a-z0-9)\]”"'…])\.(?=(?:Let me|Now|Next|[A-Z][a-z]+ing)\b)/g, "$1.\n\n").trim();
  const paragraphs = body.split(/\n\s*\n/);
  let from = 0;
  while (from < paragraphs.length - 1 && isNarration(paragraphs[from]!)) from += 1;
  return from ? paragraphs.slice(from).join("\n\n").trim() : text.trim();
}
