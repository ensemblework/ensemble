/**
 * Every question to the owner is a card in the chat where the node is talking. While it waits it stays
 * open; once answered it folds into a checkpoint: a small chip with one line saying what was decided,
 * which opens back into the card. These are the rules: which cards are still open, the chip's words for
 * each kind of card, the answer a computer's question sends, and the chips of a run's own questions.
 */
import { computerAskAction, computerAskKind, ownAsk, runAgent, runAsk } from "./cards";
import { deviceCodeCommand } from "./device-code";
import { liveEndedText, liveOpen } from "./live-session";
import { loginCommand, loginProvider, loginPurpose, loginSite } from "./login";
import { TOOL_LABEL } from "./text";
import type { AgentDecision, DecisionBody } from "./types";

export type CheckpointTone = "ok" | "muted" | "danger" | "warn";
/** The chip's round icon: done, not done, went wrong, or ran out of time. */
export type CheckpointIcon = "check" | "x" | "alert" | "clock";
export type Checkpoint = { text: string; tone: CheckpointTone; icon: CheckpointIcon };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CardData = Record<string, any> | null | undefined;

/** A card waits for its owner (pending, or a code a sign-in asks for), or its computer or Ensemble is acting on the answer. */
const OPEN: ReadonlySet<string> = new Set(["pending", "needs_code", "applying", "saving", "working", "running"]);

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Whether a card stays open in the chat: it waits for an answer, or the answer is being carried out; a live session's card while it lasts. */
export const cardOpen = (data: CardData): boolean => (data?.type === "live" ? liveOpen(data) : OPEN.has(text(data?.status) || "pending"));

/** A secret's save older than this is stuck, and the card waits on its owner again (hub-api node/node-secrets.ts `SAVE_STALE_MS`). */
const SECRET_SAVE_STALE_MS = 30_000;

/**
 * Whether a card waits on its owner, as Ensemble's Needs me counts it (hub-api node/needs-me.ts `cardWaits`, node/routes.ts
 * `pendingApprovals`): pending, a sign-in its computer works on or whose site asks for a code, a secret whose save is
 * stuck. A card being carried out (applying, saving, running) no longer waits: Ensemble works on the answer.
 */
export function waitsOnOwner(data: CardData, now = Date.now()): boolean {
  const status = text(data?.status) || "pending";
  if (status === "pending") return true;
  if (data?.type === "login") return status === "working" || status === "needs_code";
  if (data?.type === "secret" && status === "saving") return typeof data?.savingAt === "string" && now - Date.parse(data.savingAt) > SECRET_SAVE_STALE_MS;
  return false;
}

/**
 * The owner cards still open in the loaded lists, at most `limit`: the chat on screen's first (`first`),
 * then the rest, each newest first by `createdAt` (a `seq` counts only within its room). After a gap in
 * the live stream each is read again, so one answered meanwhile elsewhere (Needs me, a phone) settles
 * here, also when it is older than the newest page a refetch brings.
 */
export function openCardIds(lists: Iterable<ReadonlyArray<{ id: string; kind: string; roomId: string; createdAt: string; data?: CardData }> | undefined>, first: string | null = null, limit = 20): string[] {
  const open = new Map<string, { here: boolean; at: number }>();
  for (const list of lists) {
    for (const row of list ?? []) {
      if (row.kind === "approval" && !row.id.startsWith("local-") && cardOpen(row.data)) open.set(row.id, { here: row.roomId === first, at: Date.parse(row.createdAt) || 0 });
    }
  }
  return [...open].sort(([, a], [, b]) => Number(b.here) - Number(a.here) || b.at - a.at).slice(0, limit).map(([id]) => id);
}

/** An answer given here that the card does not show yet: the server updates the card soon after. A run's question also keeps allow or deny and its scope. */
export type LocalAnswer = { status: string; answer?: string | null; answeredAt: string; decision?: "allow" | "deny"; scope?: string };

/** The card as it should read now: its own data, or the answer just given here while the card still says pending. */
export function withLocalAnswer<T extends CardData>(data: T, local: LocalAnswer | null | undefined): T {
  if (!local || text(data?.status) !== "pending") return data;
  return { ...(data ?? {}), status: local.status, answer: local.answer ?? null, answeredAt: local.answeredAt, ...(local.decision ? { decision: local.decision } : {}), ...(local.scope ? { scope: local.scope } : {}) } as unknown as T;
}

/** How a run's question card reads straight after an answer here. */
export function runDecisionAnswered(body: DecisionBody, now = new Date()): LocalAnswer {
  return { status: "answered", answer: body.reason ?? null, answeredAt: now.toISOString(), decision: body.decision, scope: body.scope };
}

/** The options a computer's question offers (Once, This mission, Always for this folder), in its order. */
export function computerOptions(data: CardData): string[] {
  const options = Array.isArray(data?.options) ? data.options.filter((row: unknown): row is string => typeof row === "string" && row.trim().length > 0).map((row: string) => row.trim()) : [];
  return options.length ? [...new Set(options)].slice(0, 4) : ["Once"];
}

/**
 * The computer's answers as buttons. For the node's computer tools, the lasting one first (the owner's
 * rule: ask at most once per folder): "Allow in this folder from now on", "Only this mission", "Just
 * once". For one of the agent's own calls, and for an app on the owner's screen, exactly the answers
 * Ensemble offers, in its order: "Allow" and "Allow for this run" (the card's title already says what
 * for), "Allow once", "This mission"; an own call of a kind the card does not make clear keeps
 * Ensemble's words whole. Each sends Ensemble's own words for it (`option`).
 */
export function computerChoices(data: CardData): Array<{ option: string; label: string }> {
  const kind = computerAskKind(data);
  if (kind === "app" || ownAsk(kind)) return computerOptions(data).map((option) => ({ option, label: kind === "own" ? option : option.replace(/^allow (?:changes and commands|this address)(?= for this run$|$)/i, "Allow") }));
  const rank = (option: string) => (/^always/i.test(option) ? 0 : /mission/i.test(option) ? 1 : /^once$/i.test(option) ? 2 : 3);
  const site = data?.scope === "origin";
  return computerOptions(data)
    .map((option, at) => ({ option, at }))
    .sort((a, b) => rank(a.option) - rank(b.option) || a.at - b.at)
    .map(({ option }) => ({
      option,
      label: /^always/i.test(option) ? (site ? "Allow this address from now on" : "Allow in this folder from now on") : /mission/i.test(option) ? "Only this mission" : /^once$/i.test(option) ? "Just once" : option,
    }));
}

/**
 * How far "for this run" goes for the agent's own calls: Ensemble keeps that answer for the plan the call
 * works for, else for this chat, for up to 30 days (its node/device-tools.ts `missionOf`). A card from a
 * plan's step names the plan (`data.plan`); one from the lead's own turn for a plan does not, and reads as
 * the chat.
 */
export function runReach(data: CardData): { covers: string; within: string } {
  return text(data?.plan?.id) ? { covers: "this plan's work", within: "for this plan's work" } : { covers: "this chat, for up to 30 days", within: "in this chat for up to 30 days" };
}

/** An answer that covers this call only: "Once", "Allow once". */
const onceAnswer = (option: string): boolean => /^(allow )?once$/i.test(option.trim());

/**
 * What a computer card's answers mean, for its ⓘ: the agent's own calls and an app on a screen; none for
 * the node's computer tools. It names only the answers the card offers: a push, a publish or a call out of
 * the computer is offered once only, never for good.
 */
export function computerAskInfo(data: CardData): string | null {
  const kind = computerAskKind(data);
  const reach = `Allow for this run covers ${runReach(data).covers}.`;
  const offered = computerOptions(data);
  const onceOnly = offered.every(onceAnswer);
  const run = offered.some((option) => /for this (run|task)$/i.test(option)) ? ` ${reach}` : "";
  const lasting = offered.some((option) => !onceAnswer(option) && !/for this (run|task)$/i.test(option));
  if ((kind === "own_folder" || kind === "own_address") && onceOnly) return "This call sends something out of your computer, so it is allowed once at a time: Allow once covers just this call.";
  if (kind === "own_folder") return `Your agent's own tools, on your AI plan, want to change files or run commands here.${lasting ? " Allow covers them in this folder from now on." : ""}${run}`;
  if (kind === "own_address") return `Your agent's own tools, on your AI plan, want to call this address.${lasting ? " Allow covers it from now on." : ""}${run}`;
  if (kind === "own_call") return `A program that can change your system, or a tool Ensemble does not know, is never allowed for good.${run}`;
  if (kind === "own_unnamed") return "A call that names no file or folder is asked about each time.";
  if (kind === "own") return "Your agent's own tools, on your AI plan, want to make this call. Each answer allows just what it says.";
  if (kind === "app") return "Password managers, system settings, terminals, banking or wallet apps, and your own pointer and keyboard are asked about once per app for this piece of work, never for good.";
  return null;
}

/** What an answer covers, for its button's tooltip. */
export function choiceHint(option: string, data: CardData): string {
  const kind = computerAskKind(data);
  const label = text(data?.label);
  const run = /for this run$/i.test(option);
  const reach = runReach(data);
  // Once is this call only, whatever the question is about: never "from now on".
  if (onceAnswer(option)) return "Only this call";
  if (kind === "own_folder") return `Changes and commands in ${label || "this folder"}, ${run ? reach.within : "from now on"}`;
  if (kind === "own_address") return `Calls to ${label || "this address"}, ${run ? reach.within : "from now on"}`;
  if (run) return `Covers ${reach.covers}`;
  if (/mission/i.test(option)) return "Until this piece of work ends";
  if (/^always/i.test(option)) {
    const place = data?.scope === "origin" ? label || "this address" : `${label || "this folder"}${text(data?.deviceName) ? ` on ${text(data?.deviceName)}` : ""}`;
    return `From now on, for this node in ${place}`;
  }
  return option;
}

/** An answer about the agent's own calls or an app, short for a checkpoint: "For this run", "From now on", "Once". */
export function answerScope(answer: string): string {
  if (/for this run$/i.test(answer)) return "For this run";
  if (/^allow once$/i.test(answer)) return "Once";
  if (/^allow (changes and commands|this address)$/i.test(answer)) return "From now on";
  return answer;
}

/** Whose step a stuck plan step's card is about, from its question ("@tester's step in @lead's plan…"). */
export function planDecisionStep(data: CardData): string {
  const handle = /^(@[a-z0-9][a-z0-9-]*)'s step\b/i.exec(text(data?.question))?.[1];
  return handle ? `${handle}'s step` : "the stuck step";
}

export type PlanChoice = { label: string; hint: string };

/**
 * A stuck plan step's two answers, one press each, in Ensemble's own words for its buttons, with what each
 * does for the buttons' tooltips and the card's ⓘ: try the step again or finish the plan without it; or,
 * when what it worked from changed (`why: "conflict"`), redo it with the new version or keep its result.
 */
export function planDecisionChoices(data: CardData): { approve: PlanChoice; discard: PlanChoice } {
  const conflict = data?.why === "conflict";
  const approve = text(data?.approveLabel) || (conflict ? "Redo with the new version" : "Try again");
  const discard = text(data?.discardLabel) || (conflict ? "Keep the result" : "Finish without it");
  return conflict
    ? { approve: { label: approve, hint: "the step runs again on the new version" }, discard: { label: discard, hint: "its result stands as it is" } }
    : { approve: { label: approve, hint: "the step runs once more" }, discard: { label: discard, hint: "the plan ends without this step" } };
}

/** What answering a computer's question sends to `POST /api/decisions/:id/decide`: the option picked travels as `reason`. */
export function computerDecision(option: string | null): DecisionBody {
  return option ? { decision: "allow", scope: "once", reason: option } : { decision: "deny", scope: "once" };
}

/** How the card reads straight after an answer here: allowed with the option, or not allowed. */
export function computerAnswered(option: string | null, now = new Date()): LocalAnswer {
  return { status: option ? "allowed" : "denied", answer: option ?? "No", answeredAt: now.toISOString() };
}

const handleOf = (value: unknown, fallback: string): string => {
  const slug = text(value).replace(/^@/, "");
  return slug ? `@${slug}` : fallback;
};

/** A site's address without its scheme: "https://github.com/login" → "github.com". */
export const siteName = loginSite;

/** "Create tasks, Update page +2": the calls a card held, by their labels. */
function callNames(data: CardData): string {
  const calls: unknown[] = Array.isArray(data?.calls) ? data.calls : [];
  const names = [...new Set(calls.map((call) => TOOL_LABEL(text((call as { name?: unknown })?.name) || "change")))];
  if (!names.length) return "the changes";
  return names.length > 3 ? `${names.slice(0, 3).join(", ")} +${names.length - 3}` : names.join(", ");
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const ok = (value: string): Checkpoint => ({ text: value, tone: "ok", icon: "check" });
const no = (value: string): Checkpoint => ({ text: value, tone: "muted", icon: "x" });
const late = (value: string): Checkpoint => ({ text: value, tone: "muted", icon: "clock" });
const failed = (value: string): Checkpoint => ({ text: value, tone: "danger", icon: "alert" });

/**
 * The checkpoint's one line for a settled card: "Allowed @assistant-3 to browse walmart.com · Once",
 * "Ran as administrator: apt-get install -y xvfb · exit 0", "Saved secret STRIPE_KEY". `handle` is the
 * node's, `roomTitle` the conversation's.
 */
export function cardCheckpoint(data: CardData, context: { handle: string; roomTitle: string }): Checkpoint {
  const status = text(data?.status);
  const type = text(data?.type) || "tools";
  const node = handleOf(context.handle, "The node");
  const expired = status === "expired";
  switch (type) {
    case "computer": {
      const action = computerAskAction(data);
      const kind = computerAskKind(data);
      const answer = text(data?.answer);
      const how = answer && (kind === "app" || ownAsk(kind)) ? answerScope(answer) : answer;
      if (status === "allowed") return ok(`Allowed ${node} to ${action}${how ? ` · ${how}` : ""}`);
      if (status === "denied") return no(`Didn't allow ${node} to ${action}`);
      if (expired) return late(`No answer in time: ${node} asked to ${action}`);
      break;
    }
    case "plan_decision": {
      const step = planDecisionStep(data);
      const choices = planDecisionChoices(data);
      if (status === "approved") return ok(`Chose “${choices.approve.label}” for ${step}`);
      if (status === "discarded") return no(`Chose “${choices.discard.label}” for ${step}`);
      if (expired) return late(`The plan moved on before an answer about ${step}`);
      break;
    }
    case "sudo": {
      const command = text(data?.command) || "the command";
      const code = typeof data?.exitCode === "number" ? data.exitCode : null;
      // A command that ran and exited with another code than 0 did not work, whether Ensemble calls it done or failed.
      if ((status === "done" || status === "failed") && code !== null && code !== 0) return failed(`Ran as administrator: ${command} · failed, exit ${code}`);
      if (status === "done") return ok(`Ran as administrator: ${command}${code === 0 ? " · exit 0" : ""}`);
      if (status === "failed") return failed(`Couldn't run as administrator: ${command}`);
      if (status === "denied") return no(`Didn't run as administrator: ${command}`);
      if (expired) return late(`No answer in time: ${command} was not run`);
      break;
    }
    case "crew_add": {
      const who = handleOf(data?.handle ?? data?.nodeSlug, text(data?.nodeName) || "the node");
      // Asked outside the crew (its own chat), the crew is named.
      const crew = text(data?.crewTitle) && text(data?.crewTitle) !== context.roomTitle ? `“${text(data?.crewTitle)}”` : "the crew";
      if (status === "approved" || status === "applied") return ok(`Added ${who} to ${crew}`);
      if (status === "discarded" || status === "declined") return no(`Didn't add ${who} to ${crew}`);
      if (expired) return late(`No answer in time: ${node} asked to add ${who}`);
      break;
    }
    case "session": {
      if (data?.action === "delete") {
        if (status === "applied") return ok("Deleted agent session · project files kept");
        if (status === "discarded") return no("Kept the agent session");
        break;
      }
      if (data?.action === "hand_over") {
        const to = handleOf(data?.input?.to, "another node");
        if (status === "applied") return ok(`Handed the session to ${to}`);
        if (status === "discarded") return no(`Didn't hand the session to ${to}`);
        break;
      }
      const title = text(data?.input?.title) || text(data?.input?.prompt).split("\n")[0] || "the work";
      if (status === "applied") return ok(`Started work on your computer: ${title}`);
      if (status === "discarded") return no(`Didn't start: ${title}`);
      break;
    }
    case "post": {
      if (data?.request) {
        const who = handleOf(data.request?.to?.handle, text(data.request?.to?.name) || "them");
        if (status === "posted") return ok(`Sent the request to ${who}`);
        if (status === "discarded") return no(`Didn't send the request to ${who}`);
        break;
      }
      const what = data?.result ? "the result" : data?.disclosure || data?.peerRequest ? "the answer" : null;
      if (status === "posted") return ok(`Posted ${what ? `${what} ` : ""}in “${context.roomTitle}”`);
      if (status === "discarded") return no(`Didn't post ${what ?? "the draft"}`);
      break;
    }
    case "secret": {
      const name = text(data?.name) || "a secret";
      if (status === "saved") return ok(`Saved secret ${name}`);
      if (status === "discarded") return no(`Declined secret ${name}`);
      break;
    }
    case "login": {
      const site = siteName(data?.origin);
      const check = loginPurpose(data ?? {}) === "human_check";
      const command = loginCommand(data);
      if (command) {
        const provider = loginProvider(data?.origin);
        if (status === "signed_in") return ok(`Signed in to ${provider} for ${command}`);
        if (status === "declined") return no(`Didn't sign in to ${provider} for ${command}`);
        if (expired) return late(`No answer in time: ${command} wanted a sign-in to ${provider}`);
        if (status === "ended") return late(`${command} ended before signing in to ${provider}`);
      }
      if (status === "signed_in") return ok(`Signed in to ${site}`);
      if (status === "passed") return ok(`Passed the human check on ${site}`);
      if (status === "declined") return no(check ? `Skipped the human check on ${site}` : `Didn't sign in to ${site}`);
      if (expired) return late(check ? `No answer in time: human check on ${site}` : `No answer in time: sign-in to ${site}`);
      if (status === "ended") return late(check ? `Human check on ${site} ended` : `Sign-in to ${site} ended`);
      break;
    }
    case "device_code": {
      const command = deviceCodeCommand(data);
      const on = text(data?.computer) ? ` on ${text(data?.computer)}` : "";
      if (status === "done") return ok(`Signed in with a code: ${command}${on}`);
      if (expired) return late(`Sign-in code expired: ${command}${on}`);
      if (status === "replaced") return late(`Sign-in code replaced by a newer one: ${command}${on}`);
      break;
    }
    case "live":
      return late(liveEndedText(data ?? {}));
    case "run_decision": {
      const agent = runAgent(data) ?? "the agent";
      const question = text(data?.event) === "question";
      const what = question ? text(data?.title) || "its question" : runAsk(data);
      // The node may answer its own run's question; then the chip says so.
      const by = data?.answeredBy === "node" ? node : null;
      if (status === "answered" || status === "decided") {
        const answer = text(data?.answer);
        if (data?.decision === "deny") return no(question ? `Skipped, the agent chose: ${what}` : `${by ? `${by} didn't allow` : "Didn't allow"} ${agent} to ${what}`);
        if (question) return ok(answer ? `${by ? `${by} answered` : "Answered"}: “${answer}”` : `${by ? `${by} answered` : "Answered"}: ${what}`);
        const scope = text(data?.scope);
        const how = scope === "session" ? "For this run" : scope === "always" ? "Always" : answer && !/^(allow|yes)$/i.test(answer) ? answer : "Once";
        return ok(`${by ? `${by} allowed` : "Allowed"} ${agent} to ${what} · ${how}`);
      }
      if (expired) return late(`No answer in time: ${question ? what : `${agent} asked to ${what}`}`);
      if (status === "closed") return late(`The run ended before an answer: ${question ? what : `${agent} asked to ${what}`}`);
      break;
    }
    case "media_preview": {
      const count = Array.isArray(data?.evidence) ? data.evidence.length : 0;
      const what = count > 1 ? plural(count, "capture", "captures") : "a capture";
      if (status === "released") return ok(`Sent ${what}`);
      if (status === "discarded") return no(`Discarded ${what}`);
      break;
    }
    case "node_proposal": {
      const crew = data?.action === "crew";
      const name = crew ? `the crew “${text(data?.input?.title) || "crew"}”` : handleOf(data?.result?.handle, text(data?.input?.name) || "the node");
      if (status === "applied") return ok(`Made ${name}`);
      if (status === "discarded") return no(`Didn't make ${name}`);
      break;
    }
    case "peer_request": {
      const from = text(data?.from?.name) || "Someone";
      const what = data?.kind === "review" ? "a review" : "work";
      if (status === "accepted" || status === "approved") return ok(`Accepted ${from}'s request for ${what}`);
      if (status === "answered") return ok(`Answered ${from}'s request`);
      if (status === "declined") return no(`Declined ${from}'s request for ${what}`);
      if (status === "cancelled") return no(`${from} cancelled the request`);
      if (expired) return late(`No answer in time: ${from}'s request`);
      break;
    }
    case "disclosure": {
      const asker = text(data?.asker?.name) || "them";
      const share = data?.mode !== "answer";
      if (status === "approved") return ok(share ? `Allowed ${node} to share with ${asker}` : `Let ${node} answer ${asker}`);
      if (status === "declined") return no(share ? `Didn't share with ${asker}` : `Didn't answer ${asker}`);
      if (expired) return late(`No answer in time: ${asker}'s question`);
      break;
    }
    case "tools": {
      const names = callNames(data);
      if (status === "applied") return Array.isArray(data?.result?.failed) && data.result.failed.length ? { text: `Partly applied: ${names}`, tone: "warn", icon: "alert" } : ok(`Approved: ${names}`);
      if (status === "partial") return { text: `Partly applied: ${names}`, tone: "warn", icon: "alert" };
      if (status === "discarded") return no(`Discarded: ${names}`);
      break;
    }
  }
  if (expired) return late("No answer in time");
  if (status === "discarded" || status === "declined" || status === "denied") return no(status === "denied" ? "Not allowed" : "Discarded");
  if (status === "failed") return failed(text(data?.error) || "It did not work");
  return ok(status ? `${status.charAt(0).toUpperCase()}${status.slice(1).replace(/_/g, " ")}` : "Answered");
}

type AnsweredDecision = Pick<AgentDecision, "event" | "title" | "detail" | "status"> & { decision?: string | null; scope?: string | null; reason?: string | null };

/** A run's question once answered (or no longer waiting), as a checkpoint: "Allowed once: npm test", "Answered “SQLite”". */
export function decisionCheckpoint(row: AnsweredDecision): Checkpoint {
  const command = text(row.detail?.command);
  const what = command || text(row.title) || "the request";
  const question = row.event === "question" || (Array.isArray(row.detail?.options) && row.detail.options.length > 0);
  if (row.status === "expired") return late(`No answer in time: ${text(row.title) || what}`);
  if (row.decision === "allow") {
    if (question) return ok(text(row.reason) ? `Answered “${text(row.reason)}”` : `Answered: ${text(row.title) || what}`);
    return ok(`${row.scope === "session" ? "Allowed for this run" : row.scope === "always" ? "Always allowed" : "Allowed once"}: ${what}`);
  }
  if (row.decision === "deny") return question ? no(`Skipped, the agent chose: ${text(row.title) || what}`) : no(`Denied: ${what}`);
  return ok(`Answered: ${text(row.title) || what}`);
}

/** A run approval answered here: "Approved: Push to main". */
export function approvalCheckpoint(row: { title: string; decision: "approved" | "rejected" }): Checkpoint {
  return row.decision === "approved" ? ok(`Approved: ${row.title}`) : no(`Rejected: ${row.title}`);
}
