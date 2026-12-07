/**
 * Ensemble Node's asks in Needs me, in Node's own words, so a question reads the same in its chat and here:
 * a node's computer-tool question (its decision, tool name `Computer tools`, hub-api node/device-tool-decisions.ts)
 * with the answers its card offers, and a node's owner-only card with its title and, for a card with two answers,
 * those answers. The words are Ensemble Node's (`cardWords` in its lib/cards.ts, `computerChoices` and `choiceHint`
 * in its lib/checkpoints.ts); the two-answer cards are the ones Ensemble's phone app answers in place too.
 */
import type { AgentDecisionRecord, NodeApprovalCard } from "./api";

/** `agent_decisions.tool_name` of a node's question about its owner's computer. */
export const COMPUTER_TOOLS = "Computer tools";

/** Whether a request is a node's question about its owner's computer (folder, address, program, app). */
export function isComputerAsk(decision: Pick<AgentDecisionRecord, "source" | "toolName">): boolean {
  return decision.source === "ensemble" && decision.toolName === COMPUTER_TOOLS;
}

const text = (value: unknown, fallback = ""): string => (typeof value === "string" && value.trim() ? value.trim() : fallback);

/** A computer question as its card in the chat carries it (`data.type: "computer"`). */
export type ComputerAskData = {
  capability?: string | null;
  label?: string | null;
  scope?: string | null;
  screen?: string | null;
  deviceName?: string | null;
  call?: string | null;
  options?: unknown;
  own?: { kind?: string | null } | null;
  plan?: { id?: string | null } | null;
};

/** The question's card data, from its decision: the node's tool (`detail.nodeTool`), its options and its call. */
export function computerAskData(decision: Pick<AgentDecisionRecord, "detail" | "origin">): ComputerAskData {
  const tool = decision.detail.nodeTool ?? null;
  return {
    capability: tool?.capability ?? null,
    label: tool?.label ?? null,
    scope: tool?.scope ?? null,
    screen: tool?.screen ?? null,
    deviceName: text(tool?.deviceName) || text(decision.origin?.computer) || null,
    call: decision.detail.command ?? null,
    options: decision.detail.options,
    own: tool?.own ? { kind: tool.own.kind ?? "write" } : null,
    plan: tool?.planId ? { id: tool.planId } : null,
  };
}

/**
 * What a computer question asks about: the node's computer tools in a folder or at an address; one of the agent's
 * own calls on its owner's AI plan, by what an answer covers (`own_folder`, `own_address`, `own_call`,
 * `own_unnamed`, or `own` when the card does not say); or an app on a screen (`app`).
 */
export type ComputerAskKind = "folder" | "origin" | "own_folder" | "own_address" | "own_call" | "own_unnamed" | "own" | "app";

const OWN_KINDS = new Map<string, ComputerAskKind>([
  ["write", "own_folder"],
  ["origin", "own_address"],
  ["program", "own_call"],
  ["tool", "own_call"],
  ["unnamed", "own_unnamed"],
]);

/** Ensemble's answers for each kind (`OWN_CHOICES`), for a question that does not name its kind. */
const OWN_ANSWERS: ReadonlyArray<readonly [ComputerAskKind, readonly string[]]> = [
  ["own_folder", ["allow changes and commands", "allow changes and commands for this run"]],
  ["own_address", ["allow this address", "allow this address for this run"]],
  ["own_call", ["allow once", "allow for this run"]],
  ["own_unnamed", ["allow once"]],
];

export function computerAskKind(data: ComputerAskData | null | undefined): ComputerAskKind {
  if (data?.scope === "app") return "app";
  const kind = data?.own?.kind;
  if (typeof kind === "string") return OWN_KINDS.get(kind) ?? "own";
  const options = new Set(Array.isArray(data?.options) ? data.options.filter((row): row is string => typeof row === "string").map((row) => row.trim().toLowerCase()).filter(Boolean) : []);
  const named = OWN_ANSWERS.find(([, answers]) => answers.length === options.size && answers.every((answer) => options.has(answer)));
  if (named) return named[0];
  // The node's computer tools answer Once, This mission or Always; only the agent's own calls say Allow.
  if (data?.own || [...options].some((option) => /^allow\b/.test(option))) return "own";
  return data?.scope === "origin" ? "origin" : "folder";
}

/** Whether a computer question is about the agent's own calls on its owner's AI plan. */
export const ownAsk = (kind: ComputerAskKind): boolean => kind === "own" || kind.startsWith("own_");

/** The options a computer question offers (Once, This mission, Always for this folder), in its order. */
export function computerOptions(data: ComputerAskData | null | undefined): string[] {
  const options = Array.isArray(data?.options) ? data.options.filter((row): row is string => typeof row === "string" && row.trim().length > 0).map((row) => row.trim()) : [];
  return options.length ? [...new Set(options)].slice(0, 4) : ["Once"];
}

/**
 * The answers as buttons, as Ensemble Node's card shows them. For the node's computer tools the lasting one first
 * (asked at most once per folder): "Allow in this folder from now on", "Only this mission", "Just once". For one of
 * the agent's own calls, and an app on a screen, exactly Ensemble's answers in its order ("Allow", "Allow for this
 * run", "Allow once", "This mission"). Each sends Ensemble's own words for it (`option`).
 */
export function computerChoices(data: ComputerAskData | null | undefined): Array<{ option: string; label: string }> {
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

/** The answer a press sends (`POST /api/decisions/:id/decide`): the option as the reason, or Don't allow. */
export function computerAnswer(option: string | null): { decision: "allow" | "deny"; scope: "once"; reason?: string } {
  return option ? { decision: "allow", scope: "once", reason: option } : { decision: "deny", scope: "once" };
}

/** How far "for this run" goes: the plan the call works for, else its chat for up to 30 days. */
function runReach(data: ComputerAskData | null | undefined): { covers: string; within: string } {
  return text(data?.plan?.id) ? { covers: "this plan's work", within: "for this plan's work" } : { covers: "its chat, for up to 30 days", within: "in its chat for up to 30 days" };
}

/** An answer that covers this call only: "Once", "Allow once". */
const onceAnswer = (option: string): boolean => /^(allow )?once$/i.test(option.trim());

/**
 * What a question's answers mean, for its ⓘ: the agent's own calls and an app on a screen; none for the node's
 * computer tools. It names only the answers the question offers: a push, a publish or a call out of the computer
 * is offered once only, never for good.
 */
export function computerAskInfo(data: ComputerAskData | null | undefined): string | null {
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
export function choiceHint(option: string, data: ComputerAskData | null | undefined): string {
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

/** What the question's label names, by its kind: a folder, an address, a program or tool, an app; nothing for a call that names no path. */
export function computerPlace(data: ComputerAskData | null | undefined): "folder" | "website" | "address" | "program" | "app" | null {
  const kind = computerAskKind(data);
  if (kind === "folder" || kind === "own_folder") return "folder";
  if (kind === "origin") return "website";
  if (kind === "own_address") return "address";
  if (kind === "own_call") return "program";
  if (kind === "app") return "app";
  return null;
}

type CardData = NodeApprovalCard["data"];

/** Sign-in sites by who runs them, for a command's sign-in: "login.microsoftonline.com" reads "Microsoft" (Ensemble Node's lib/login.ts). */
const PROVIDERS: ReadonlyArray<[RegExp, string]> = [
  [/(^|\.)(microsoftonline\.com|microsoft\.com|live\.com|windows\.net|microsoftonline\.us|azure\.com)$/, "Microsoft"],
  [/(^|\.)github\.com$/, "GitHub"],
  [/(^|\.)gitlab\.com$/, "GitLab"],
  [/(^|\.)(google\.com|cloud\.google\.com)$/, "Google"],
  [/(^|\.)(awsapps\.com|aws\.amazon\.com|signin\.aws|amazonaws\.com)$/, "AWS"],
  [/(^|\.)wandb\.ai$/, "Weights & Biases"],
  [/(^|\.)huggingface\.co$/, "Hugging Face"],
  [/(^|\.)vercel\.com$/, "Vercel"],
  [/(^|\.)netlify\.com$/, "Netlify"],
  [/(^|\.)cloudflare(access)?\.com$/, "Cloudflare"],
  [/(^|\.)heroku\.com$/, "Heroku"],
  [/(^|\.)fly\.io$/, "Fly.io"],
  [/(^|\.)supabase\.(com|io)$/, "Supabase"],
  [/(^|\.)okta\.com$/, "Okta"],
  [/(^|\.)auth0\.com$/, "Auth0"],
  [/(^|\.)atlassian\.com$/, "Atlassian"],
  [/(^|\.)salesforce\.com$/, "Salesforce"],
  [/(^|\.)openai\.com$/, "OpenAI"],
  [/(^|\.)anthropic\.com$/, "Anthropic"],
];

/** Who runs a sign-in site, as people say it ("Microsoft", "GitHub"); else its host. */
export function loginProvider(origin: unknown): string {
  const site = siteName(origin);
  const host = site.replace(/:\d+$/, "").toLowerCase();
  return PROVIDERS.find(([pattern]) => pattern.test(host))?.[1] ?? site;
}

/** A command's sign-in (`source: "cli"`): the command as it was run, on one line, cut at 80 characters. Null for a node's own browser. */
export function loginCommand(data: Pick<CardData, "source" | "command">): string | null {
  if (text(data.source) !== "cli") return null;
  const command = text(data.command).split("\n")[0]!.trim();
  return command ? (command.length > 80 ? `${command.slice(0, 79)}…` : command) : "a command";
}

/** A sign-in site's host: "https://github.com/login" reads "github.com". */
function siteName(origin: unknown): string {
  const value = text(origin);
  if (!value) return "the site";
  try {
    return new URL(value).host || value;
  } catch {
    return value.replace(/^[a-z]+:\/\//i, "").replace(/\/.*$/, "");
  }
}

/** A card's title and its two answers, in Ensemble Node's words. `handle` is the node's, `roomTitle` the conversation's. */
export function nodeCardWords(data: CardData, handle: string, roomTitle: string): { title: string; approve: string; discard: string } {
  const type = text(data.type, "tools");
  const on = (computer: unknown) => (text(computer) ? ` on ${text(computer)}` : "");
  switch (type) {
    case "plan_decision":
      return { title: `@${handle}'s plan needs your decision`, approve: text(data.approveLabel, "Try again"), discard: text(data.discardLabel, "Finish without it") };
    case "sudo":
      return { title: `@${handle} wants to run a command as administrator${on(data.deviceName)}`, approve: "Run as administrator", discard: "Don't run" };
    case "crew_add": {
      const slug = text(data.nodeSlug).replace(/^@/, "");
      const who = slug ? `@${slug}` : text(data.nodeName, "another of your nodes");
      const crew = text(data.crewTitle, roomTitle);
      return { title: `@${handle} wants to add ${who} to ${crew === roomTitle ? "this crew" : `“${crew}”`}`, approve: "Approve", discard: "Not now" };
    }
    case "post": {
      if (data.request) {
        const to = text(data.request.to?.handle).replace(/^@/, "");
        return { title: `Send this request to ${to ? `@${to}` : text(data.request.to?.name, "someone")}?`, approve: "Send request", discard: "Discard" };
      }
      if (data.result) return { title: `Post this result in “${roomTitle}” for you?`, approve: "Post", discard: "Discard" };
      return { title: data.disclosure || data.peerRequest ? `Post this answer in “${roomTitle}” for you?` : `Post this in “${roomTitle}” for you?`, approve: "Post", discard: "Discard" };
    }
    case "session": {
      if (data.action === "delete") return { title: `@${handle} wants to delete an agent session`, approve: "Delete session", discard: "Keep session" };
      if (data.action !== "hand_over") return { title: `@${handle} wants to start work on your computer`, approve: "Start it", discard: "Discard" };
      const to = text(data.input?.to).replace(/^@/, "");
      return { title: `@${handle} wants to hand a session to ${to ? `@${to}` : "another of your nodes"}`, approve: "Hand it over", discard: "Discard" };
    }
    case "secret":
      return { title: `@${handle} needs a secret: ${text(data.name, "a value")}`, approve: "Save", discard: "Decline" };
    case "login": {
      const site = siteName(data.origin);
      const command = loginCommand(data);
      if (command) return { title: `${command}${on(data.computer)} needs you to sign in to ${loginProvider(data.origin)}`, approve: "Sign in here", discard: "Not now" };
      return data.purpose === "human_check"
        ? { title: `@${handle} needs you to pass a human check on ${site}`, approve: "Open it here", discard: "Not now" }
        : { title: `@${handle} needs you to sign in to ${site}`, approve: "Sign in here", discard: "Not now" };
    }
    case "node_proposal":
      return data.action === "crew" ? { title: `@${handle} proposes a crew`, approve: "Make it", discard: "Discard" } : { title: `@${handle} proposes a new node`, approve: "Make it", discard: "Discard" };
    case "media_preview": {
      const files = Array.isArray(data.evidence) ? data.evidence.length : 0;
      return { title: `@${handle} has ${files > 1 ? `${files} captures` : "a capture"} for you to check first`, approve: "Send", discard: "Discard" };
    }
    case "peer_request": {
      const from = text(data.from?.name, "Someone");
      return { title: `${from} asks you for ${data.kind === "review" ? "a review" : "work"}`, approve: "Accept", discard: "Decline" };
    }
    case "disclosure": {
      const asker = text(data.asker?.name, "Someone");
      return data.mode === "answer"
        ? { title: `${asker} asked @${handle} something`, approve: "Answer", discard: "Don't answer" }
        : { title: `May @${handle} share this with the room?`, approve: "Allow", discard: "Don't share" };
    }
    default:
      return { title: `@${handle} wants to do this for you`, approve: "Approve", discard: "Discard" };
  }
}

/** Card types answered here in one press, approve or discard (a drafted request is edited in the chat before it is sent). */
const IN_PLACE: ReadonlySet<string> = new Set(["tools", "post", "session", "node_proposal", "crew_add", "plan_decision", "disclosure"]);

/** Whether a card is answered in Needs me with its two answers; every other card opens its chat. */
export function answeredInPlace(data: CardData): boolean {
  const type = text(data.type, "tools");
  return IN_PLACE.has(type) && !(type === "post" && data.request);
}

/** A card a node's run raised for its agent (a sign-in, captures to check): answered here as the session's own request. */
export function sessionCard(card: Pick<NodeApprovalCard, "data">): boolean {
  return (card.data.type === "login" || card.data.type === "media_preview") && Boolean(text(card.data.jobId));
}

/** The chat card a link opens (`…/r/<room>#m-<card>`), by id. */
export function cardIdOf(url: string | null | undefined): string | null {
  return /#m-([A-Za-z0-9_-]+)$/.exec(url ?? "")?.[1] ?? null;
}

/** A computer question's card in the chat, as `GET /api/node/messages/:id` returns it. */
export type ComputerCardMessage = { body?: string | null; data?: { call?: unknown; askers?: unknown } | null };

/**
 * What a computer question shows, as its card in the chat does: when other calls wait on the same question (a crew
 * plan's folder), the card names every node that asked ("@a and @b want to …") and the latest command; the decision
 * keeps the first. Without the card, the decision's own title and command.
 */
export function computerAskView(decision: Pick<AgentDecisionRecord, "title" | "detail" | "origin">, card: ComputerCardMessage | null | undefined): { title: string; call: string | null; handles: string[] } {
  const askers = Array.isArray(card?.data?.askers) ? (card.data.askers as Array<{ handle?: unknown }>).map((row) => text(row?.handle).replace(/^@/, "")).filter(Boolean) : [];
  const handle = decision.origin?.node?.slug ?? decision.detail.nodeTool?.nodeSlug ?? "node";
  return {
    title: text(card?.body) || decision.title,
    call: text(card?.data?.call) || decision.detail.command || null,
    handles: askers.length ? askers : [handle],
  };
}

/** Where a card opens in its Node chat: the server's link, else the card in its room on Node's site. */
export function cardUrl(card: Pick<NodeApprovalCard, "id" | "roomId" | "url">, nodeUrl: string | null): string | null {
  return card.url ?? (nodeUrl ? `${nodeUrl}/r/${card.roomId}#m-${card.id}` : null);
}
