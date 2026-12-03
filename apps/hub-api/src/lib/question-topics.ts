/**
 * Questions that only the person answers, by what they are about. No node answers them for its owner
 * (node/session-questions.ts, `questionRefusal`), and Ensemble never picks an option for them when nobody
 * answered in time (workspace/ask-timers.ts, `consentRefusal`): they wait like a permission.
 */
import type { AgentDecision } from "@prisma/client";

const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

/** Choices no node makes for its owner, by what the question is about. */
export const NOT_A_FACT: Array<[string, RegExp]> = [
  ["a permission", /\b(permissions?|permit|approve|approval|authori[sz]e|grant access|allow (me|you|it|us)|sudo|admin rights?)\b/i],
  ["widening the scope", /\b(outside (the|this|your|its) (folder|repo|repository|project|scope)|(another|other) (folder|repo|repository|project)|expand(ing)? the scope|beyond the (task|scope|request)|out of scope)\b/i],
  ["security", /\b(secrets?|passwords?|credentials?|tokens?|api[ -]?keys?|ssh[ -]?keys?|private keys?|security|vulnerab\w*|encrypt\w*|(disable|skip|bypass) (the )?(sandbox|checks?|tests?|lint\w*|hooks?|verification)|--no-verify|chmod)\b/i],
  ["cost", /\b(costs?|costly|pay|paid|payment|price|pricing|billing|budget|purchase|buy|subscriptions?|credits?|spend\w*|expensive)\b/i],
  ["something destructive", /\b(delete|deleting|remove|removing|drop|dropping|wipe|erase|destroy|overwrite|force[- ]?push|reset --hard|rm -rf|truncate|discard|revert|roll ?back|purge|deploy\w*|production|prod|publish\w*|release|merge|push(ing)? to)\b/i],
  // What leaves the folder or changes the computer: a push, a commit, a sign-in, an install, an upload.
  ["something that leaves the work or changes the computer", /\b(push(es|ed|ing)?|commit(s|ted|ting)?|sign(s|ed|ing)?[ -]?(in|on)|log(s|ged|ging)?[ -]?in|login|install\w*|uninstall\w*|publish\w*|upload\w*)\b/i],
];

/**
 * What else Ensemble never picks for the person when nobody answered: money in other words, resetting,
 * forcing or overwriting, and mail or messages sent in their name.
 */
const ONLY_THE_PERSON: Array<[string, RegExp]> = [
  ["cost", /(\b(money|charg(e|es|ed|ing)|invoic\w*|refund\w*|credit cards?|card details|upgrade (the|our|my|your) plan)\b|[$€£]\s?\d)/i],
  ["something destructive", /\b(reset\w*|force[sd]?|forcing|overwrit\w*|wip(es|ed|ing)|dropp?(s|ed)?|deletes?|deleted|removes?|removed)\b/i],
  ["sending something", /\b(e-?mails?|e-?mailing|send(s|ing)? (an? |the |them |him |her |this |that |out )?(e-?mails?|messages?|texts?|invites?|invitations?|notifications?|dms?|newsletters?)|post(s|ing)? (it |this |that )?(to|on|in) (slack|teams|discord|the channel|social media|twitter|x|linkedin)|tweet\w*|sms)\b/i],
];

type Asked = Pick<AgentDecision, "event" | "source" | "title" | "detail">;

/** The question, its options and their descriptions, as one text the topics are read in. */
function questionText(row: Asked): string {
  const detail = record(row.detail);
  const described = Array.isArray(detail.optionDetails) ? detail.optionDetails.map((item) => `${record(item).label ?? ""} ${record(item).description ?? ""}`) : [];
  return [row.title, ...strings(detail.options), ...described].join("\n");
}

function refusal(row: Asked, topics: Array<[string, RegExp]>): string | null {
  if (row.source !== "ensemble") return "It is not from one of your runs.";
  if (row.event !== "question") return "It asks for a permission, which only your owner gives.";
  const detail = record(row.detail);
  if (detail.tier === "high_risk" || detail.tier === "run_branch_push" || detail.confirm === true) return "It needs your owner's own confirmation.";
  const text = questionText(row);
  for (const [what, pattern] of topics) if (pattern.test(text)) return `It is about ${what}, which only your owner decides.`;
  return null;
}

/**
 * Why a request is not a node's to answer, or null for a question of fact. Only questions (never a
 * permission), from an Ensemble run, not marked for confirmation, and not about permissions, the scope,
 * security, cost or anything destructive.
 */
export function questionRefusal(row: Asked): string | null {
  return refusal(row, NOT_A_FACT);
}

/**
 * Why Ensemble must not pick an option for a question nobody answered, or null when it may: the same
 * rule as a node's, and also money, resetting, forcing or overwriting, and mail or messages sent for
 * the person. Such a question amounts to consent and waits for the person like a permission.
 */
export function consentRefusal(row: Asked): string | null {
  return refusal(row, [...NOT_A_FACT, ...ONLY_THE_PERSON]);
}
