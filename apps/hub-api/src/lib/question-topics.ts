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
  ["a confirmation", /\bconfirm\w*\b/i],
  ["a permission", /\b(permissions?|permit|approve|approval|authori[sz]e|grant access|allow (me|you|it|us)|sudo|admin rights?)\b/i],
  ["widening the scope", /\b(outside (the|this|your|its) (folder|repo|repository|project|scope)|(another|other) (folder|repo|repository|project)|expand(ing)? the scope|beyond the (task|scope|request)|out of scope)\b/i],
  ["security", /\b(secrets?|passwords?|credentials?|tokens?|api[ -]?keys?|ssh[ -]?keys?|private keys?|security|vulnerab\w*|encrypt\w*|(disable|skip|bypass) (the )?(sandbox|checks?|tests?|lint\w*|hooks?|verification)|--no-verify|chmod)\b/i],
  ["cost", /\b(costs?|costly|pay|paid|payment|price|pricing|billing|budget|purchase|buy|subscriptions?|credits?|spend\w*|expensive)\b/i],
  ["something destructive", /\b(delete|deleting|remove|removing|drop|dropping|wipe|erase|destroy|overwrite|force[- ]?push|reset --hard|rm -rf|truncate|discard|revert|roll ?back|purge|deploy\w*|production|prod|publish\w*|release|merge|push(ing)? to)\b/i],
  // What leaves the folder or changes the computer: a push, a commit, a sign-in, an install, an upload.
  ["something that leaves the work or changes the computer", /\b(push(es|ed|ing)?|commit(s|ted|ting)?|sign(s|ed|ing)?[ -]?(in|on)|log(s|ged|ging)?[ -]?in|login|install\w*|uninstall\w*|publish\w*|upload\w*)\b/i],
];

/**
 * What else Ensemble never picks for the person when nobody answered: money in other words (a plan,
 * Stripe), anything to confirm, access and roles, turning off tests or checks, rotating keys, cleaning up or
 * resetting, rewriting history, infrastructure changes, the live site, and mail or messages sent in
 * their name. Wider than a node's rule on purpose: a wrong wait costs a minute, a wrong pick does not.
 */
const ONLY_THE_PERSON: Array<[string, RegExp]> = [
  ["cost", /(\b(money|charg(e|es|ed|ing)|invoic\w*|refund\w*|credit cards?|card details|stripe|purchas\w*|pay(s|ing|ment)?|billed|upgrad\w* (to |the |our |my |your )*(plan|tier|subscription|account|pro|plus|premium|team|business|enterprise)|(pro|plus|premium|paid|business|enterprise) (plan|tier)|plan change)\b|[$€£]\s?\d)/i],
  ["a permission", /\b((write|admin|owner|maintainer|root|push|org(ani[sz]ation)?) (access|roles?|rights?|permissions?)|grant\w*|invit(e|es|ed|ing)|collaborators?|give\b.{0,40}\baccess|world[ -]?writable|777)\b/i],
  ["security", /(\b(disabl\w*|skip\w*|bypass\w*|mut(e|es|ed|ing)|xfail\w*|turn(s|ed|ing)? off|comment(s|ed|ing)? out)\b.{0,40}\b(tests?|checks?|hooks?|lint\w*|ci|suites?|specs?)\b|\b(tests?|checks?|hooks?|lint\w*|ci|suites?|specs?)\b.{0,40}\b(as skipped|xfail\w*|disabled|muted)\b|\b(rotat(e|es|ed|ing)|revok\w*|regenerat\w*|reissu\w*|(access|secret|signing|deploy) keys?)\b)/i],
  ["changing the infrastructure", /\b(terraform|tofu|kubectl|helm|pulumi|cdk)\b.{0,30}\b(apply|destroy|deploy|upgrade|up|delete|install|rollout|scale)\b/i],
  ["something destructive", /\b(reset\w*|force[sd]?|forcing|overwrit\w*|wip(es|ed|ing)|dropp?(s|ed)?|deletes?|deleted|removes?|removed|clean(s|ed|ing)?[ -]?(up|out)|clean(s|ed|ing)? (the |all |out )?([\w-]+ )?(folders?|director(y|ies)|dirs?|dist|build|artifacts?|caches?|node_modules|lock ?files?|branch(es)?|buckets?|data|files?|logs?)|clear(s|ed|ing)? out|clear(s|ed|ing)? (the |all )?([\w-]+ )?(caches?|data|database|db|tables?|buckets?|logs?|history|queues?|folders?|director(y|ies)|files?|storage|records?|rows?)|empt(y|ying|ies|ied) (the|a|it|them|out|all|this|that|my|our|your)|nuk\w*|purg\w*|prun\w*|unlink\w*|rm|squash\w*|rebas\w*|amend\w*|rewrit\w*\b.{0,25}\bhistory|filter-(branch|repo))\b/i],
  ["the live site", /\b(live (site|server|app|environment|database|db|traffic|users?)|go(es|ing)? live|ship(s|ped|ping)? (it|this|that|to)|branch protection|protected branch(es)?|protection rules?|required (reviews?|checks?|status checks?|approvals?))\b/i],
  ["sending something", /(#[a-z][\w-]*\b|\b(notif(y|ies|ied|ying)|announc\w*|messag(e|es|ed|ing) (the|them|him|her|everyone|people|our|my|your|a|an)\b|post(s|ed|ing)? (it |this |that |a |an |the )?\w*\s*(in|to|on) (#|slack|teams|discord|the (team|channel|group)|channel|social)|tell (the|our|my|your) (team|customers?|clients?|users?|people|everyone|channel)|e-?mails?|e-?mailing|send(s|ing)? (an? |the |them |him |her |this |that |out )?(e-?mails?|messages?|texts?|invites?|invitations?|notifications?|dms?|newsletters?)|post(s|ing)? (it |this |that )?(to|on|in) (slack|teams|discord|the channel|social media|twitter|x|linkedin)|tweet\w*|sms)\b)/i],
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
