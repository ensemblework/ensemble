/**
 * The owner's answers for a node's tools on their computer (B9, plan §10.5). When the computer says a
 * call needs the owner (the first use of a folder, or of a web address when the owner asks before
 * browsing), one question asks, with Once, This mission and Always for this folder; another call for
 * the same folder in the same conversation or plan while it waits does not ask again. The question is
 * an inline card in the chat where the node is talking (`data.type: "computer"`, owner only), and an
 * Ensemble decision behind it, so Needs me (the Hub, the phone, `ensemble needs`) can answer it too; any
 * answer updates the card. Asked while the owner has that chat open, it waits there first
 * (workspace/ask-timers.ts `placeAsk`), then reaches Needs me with its alert.
 *
 * The node's tool call waits in its turn for the answer (`awaitAnswer`), then makes the call again with
 * it. When the owner does not answer in time, the turn parks on the question, and the answer wakes each
 * conversation or step parked on it (`watchDecision`), with the exact call to make again. The answer
 * reaches the computer with the node's next call there (the computer keeps "this mission" and "always"
 * as its own rules).
 *
 * The agent's own calls in a node's turn on its owner's plan ask the same way (node/own-tool-asks.ts),
 * with one press whose words say what it allows (`OWN_CHOICES`), or Don't allow (`own`). Those questions
 * and answers are their own: never merged with, nor answered by, one about the node's computer tools.
 *
 * In a crew plan, a question about changing files or running commands in the folder the plan names (`sharedTask`)
 * is the plan's, not one node's: every member's call there waits on the same question and card (it carries the
 * plan, `plan_id`, so it shows inside the plan card), offered as "Allow for this task", and that answer covers
 * every member's calls in that folder for the plan. A program, a tool, an address, an app on the screen, another
 * folder, and a push, a publish or a call out of the computer (`publish:` targets, asked once each) still ask on
 * their own; no node ever answers a question for itself or another.
 */
import { EventEmitter } from "node:events";
import type { OwnAskKind } from "../subscriptions/bridge.js";
import type { AgentDecision, NodeMessage, Prisma, PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { decisionBus, WORK_ENDED } from "../lib/decisions.js";
import { appendLedger } from "../lib/ledger.js";
import { nodeWebOrigin } from "../lib/node-origin.js";
import { sseHub } from "../lib/sse.js";
import type { NodeToolAsk, NodeToolGrant } from "../remote/contract.js";
import { publishTo } from "./events.js";
import { enqueueTurn, waitingForOwner } from "./queue.js";
import { postMessage, updateMessageDataIf } from "./store.js";
import { commandReachesOut } from "../workspace/guard.js";
import { placeAsk } from "../workspace/ask-timers.js";

/** `agent_decisions.tool_name` of these questions. */
export const NODE_TOOL_DECISION = "Computer tools";
/** `data.type` of the inline card. */
export const COMPUTER_CARD = "computer";
/** A question from work the owner started waits for them; it goes stale after this. */
const WAIT_DAYS = 30;
/** How long a tool call waits in its turn for the owner's answer before the turn parks. */
const PERMISSION_WAIT_MS = 180_000;
/** While a call waits, the question is read again this often (an answer given to another process). */
const WAIT_RECHECK_MS = 3_000;

export const CHOICES = { once: "Once", mission: "This mission", task: "Allow for this task", folder: "Always for this folder", origin: "Always for this address" } as const;
/** The agent's own changes and commands in a crew plan's folder, for every member, for the plan. */
export const OWN_TASK = "Allow changes and commands for this task";
/**
 * The answers to a question about one of the agent's own calls, by what it covers (bridge.ts `ownAskKind`);
 * Don't allow is the card's own. A program that changes the system or a tool Ensemble does not know is
 * never allowed beyond the run, and a call that names no path only once.
 */
export const OWN_CHOICES: Record<OwnAskKind, { always?: string; run?: string; once?: string }> = {
  write: { always: "Allow changes and commands", run: "Allow changes and commands for this run" },
  origin: { always: "Allow this address", run: "Allow this address for this run" },
  program: { once: "Allow once", run: "Allow for this run" },
  tool: { once: "Allow once", run: "Allow for this run" },
  unnamed: { once: "Allow once" },
  publish: { once: "Allow once" },
};

/** A question about a program, a tool, a call that names no path or one that sends something out: about no one folder or address. */
const placeless = (target: string) => /^(?:program|tool|unnamed|publish):/.test(target);
/** A push, a publish or a call out of the computer: answered for that call only (workspace/guard.ts `reachesOut`). */
const reaching = (target: string) => target.startsWith("publish:");

/**
 * Whether the call a question is about sends something out of the computer, from its text ("Run: git push", "Run:
 * npm publish\nIn: …", "Terminal screenshot: …", "git push …"). A computer from before it judged this itself asks
 * about such a command as a folder question: the web still offers it once only (`onceOnly`).
 */
export function callReachesOut(call: string): string | null {
  const line = call.split("\n")[0]!.trim();
  const command = /^(?:Run|Terminal screenshot): /.test(line) ? line.slice(line.indexOf(": ") + 2) : /^git\s/.test(line) ? line : "";
  return command ? commandReachesOut(command) : null;
}

/**
 * A question that is its crew plan's, not one node's: about the plan's own folder (changes and commands there, the
 * agent's own writes included; `inPlanFolder`, set when it is asked). Every member's call there shares it, and its
 * "for this task" answer. Any other folder, a push, a publish and a call out of the computer ask on their own.
 */
export function sharedTask(card: Pick<NodeToolCard, "planId" | "mission" | "scope" | "target" | "own" | "inPlanFolder">): boolean {
  return Boolean(card.planId) && card.mission === card.planId && card.inPlanFolder === true && card.scope === "folder" && !placeless(card.target) && (!card.own || (card.own.kind ?? "write") === "write");
}

/**
 * Whether a folder on the computer is the one a plan names (its `folder` constraint), or inside it: an absolute path
 * as it is; "~/..." from that computer's own home folder (`capabilities.home`), and never when the computer does not
 * say it (then no answer covers the plan's work there: each call asks).
 */
export function withinDeclared(target: string, declared: string | null | undefined, home: string | null | undefined): boolean {
  const trim = (path: string) => path.replace(/[\\/]+$/, "");
  const raw = declared?.trim();
  if (!raw || !target.startsWith("/")) return false;
  const folder = raw.startsWith("/") ? trim(raw) : /^~(?:[\\/]|$)/.test(raw) && home?.startsWith("/") ? trim(`${trim(home)}/${raw.replace(/^~[\\/]?/, "").replace(/\\/g, "/")}`) : null;
  if (!folder) return false;
  const path = trim(target);
  return path === folder || path.startsWith(`${folder}/`);
}

/** How long a tool call waits for its owner's answer (`ENSEMBLE_NODE_PERMISSION_WAIT_MS`). */
export function permissionWaitMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.ENSEMBLE_NODE_PERMISSION_WAIT_MS ?? "");
  return Number.isFinite(raw) && raw > 0 ? raw : PERMISSION_WAIT_MS;
}

/** The owner's first name (or their email's name), as a node's notes name them. */
export async function ownerName(prisma: Pick<PrismaClient, "user">, userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } });
  return user?.name?.trim().split(/\s+/)[0] || user?.email.split("@")[0] || "your owner";
}

type Waiting = { turnId: string; ownerId: string; nodeId: string; roomId: string; private: boolean; threadRootId: string | null };

/**
 * A tool call waits in its turn for the owner's answer on a card: the node shows as waiting for them
 * (`node.status` "waiting", with the card), and its turn gives its slot back meanwhile (queue.ts).
 */
export async function waitForOwner<T>(where: Waiting, cardId: string, wait: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const frame = { roomId: where.roomId, nodeId: where.nodeId, private: where.private, threadRootId: where.threadRootId, turnId: where.turnId };
  publishTo([where.ownerId], "node.status", { ...frame, state: "waiting", cardId });
  try {
    return await waitingForOwner(where.turnId, wait);
  } finally {
    publishTo([where.ownerId], "node.status", { ...frame, state: "thinking" });
  }
}

export type NodeToolCard = {
  nodeId: string;
  nodeSlug: string;
  roomId: string;
  private: boolean;
  planId: string | null;
  planStep: string | null;
  mission: string;
  /** The folder is the one its plan names, or inside it (`withinDeclared`): only then is the question the plan's. */
  inPlanFolder?: boolean;
  deviceId: string;
  deviceName: string;
  capability: NodeToolAsk["capability"];
  target: string;
  label: string;
  scope: NodeToolAsk["scope"];
  /** An app's screen: the node's own agent screen, or the owner's (absent: the owner's, as an older computer asks). */
  screen?: NodeToolAsk["screen"];
  /** A question about one of the agent's own calls (its shell, files, web): what it wants to do, in a few words, and what an answer covers. */
  own?: { what: string; kind?: OwnAskKind };
  /** The conversations and steps whose turn parked waiting on this question: its answer wakes each (absent on older questions: the one that asked). */
  parked?: ParkedLane[];
  /** The computer has used the answer (it keeps "this mission" and "always" itself). */
  delivered: boolean;
  /** The node heard the answer. */
  announced: boolean;
};

/** A conversation (a room's shared or private thread) or a plan step whose turn parked on a question, with the exact call it makes again. */
export type ParkedLane = { roomId: string; private: boolean; planId: string | null; planStep: string | null; retry: string | null };

export const laneKey = (lane: Pick<ParkedLane, "roomId" | "private" | "planId" | "planStep">): string => `${lane.roomId}|${lane.private ? "p" : "s"}|${lane.planId ?? ""}|${lane.planStep ?? ""}`;

type Detail = { nodeTool?: NodeToolCard; options?: string[]; command?: string | null } & Record<string, unknown>;

const detailOf = (row: Pick<AgentDecision, "detail">): Detail => (row.detail && typeof row.detail === "object" && !Array.isArray(row.detail) ? (row.detail as Detail) : {});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the card's answer covers: once, the mission, or always (the folder or the address); a question about the agent's own call only by its own answers. */
export function grantScope(row: Pick<AgentDecision, "decision" | "reason" | "detail">): NodeToolGrant["scope"] | null {
  if (row.decision !== "allow") return null;
  // A push, a publish or a call out of the computer: whatever the answer said, it covers this call only.
  if ((row.detail as { onceOnly?: unknown } | null)?.onceOnly === true || reaching(detailOf(row).nodeTool?.target ?? "")) return "once";
  const reason = (row.reason ?? "").trim();
  const own = detailOf(row).nodeTool?.own;
  if (own) {
    const choices = OWN_CHOICES[own.kind ?? "write"];
    if (reason && reason === choices.always) return "always";
    if (reason && (reason === choices.run || (reason === OWN_TASK && own.kind !== "unnamed"))) return "mission";
    return "once";
  }
  if (reason === CHOICES.mission || reason === CHOICES.task) return "mission";
  if (reason === CHOICES.folder || reason === CHOICES.origin) return "always";
  return "once";
}

const VERBS: Record<NodeToolAsk["capability"], string> = { run: "run commands", git: "read git", files: "change files", http: "call", browse: "browse", read: "share files", desktop: "use" };

/** The card's question: what the node wants to do, where, on which computer. */
function title(card: Pick<NodeToolCard, "nodeSlug" | "capability" | "label" | "scope" | "screen" | "deviceName" | "target" | "own">): string {
  if (card.scope === "app") return `@${card.nodeSlug} wants to use ${card.label} on ${card.screen === "agent" ? "its own screen" : "your screen"} on ${card.deviceName}`;
  if (card.target.startsWith("program:")) return `@${card.nodeSlug} wants to run ${card.label} on ${card.deviceName}`;
  if (card.target.startsWith("tool:")) return `@${card.nodeSlug} wants to use ${card.label} on ${card.deviceName}`;
  if (card.target.startsWith("unnamed:")) return `@${card.nodeSlug} wants to ${card.capability === "read" ? "read" : "change"} files it does not name on ${card.deviceName}`;
  if (card.scope === "origin" && card.capability === "browse") return `@${card.nodeSlug} wants to open ${card.label} in the Ensemble browser on ${card.deviceName}`;
  if (card.scope === "origin") return `@${card.nodeSlug} wants to call ${card.label} on ${card.deviceName}`;
  return `@${card.nodeSlug} wants to ${VERBS[card.capability]} in ${card.label} on ${card.deviceName}`;
}

/** Where the node would act, in words: "in app on Mira's laptop", or the address. */
export function placeOf(card: Pick<NodeToolCard, "scope" | "label" | "deviceName" | "target">): string {
  if (placeless(card.target)) return `on ${card.deviceName}`;
  return card.scope === "folder" ? `in ${card.label} on ${card.deviceName}` : `${card.label} on ${card.deviceName}`;
}

/**
 * Opens the question for this node, computer and folder (or address) in this conversation or plan, or
 * finds the one still waiting. Returns it and whether it is new; a new one is announced with
 * `noticeAsked` once its card is posted.
 */
export async function askOwner(app: Pick<FastifyInstance, "prisma">, owner: string, card: Omit<NodeToolCard, "delivered" | "announced" | "parked">, call: string, weak: boolean): Promise<{ row: AgentDecision; created: boolean }> {
  // Whether the folder is the one the plan names: only there does one answer cover the plan's work (`sharedTask`).
  const constraints = card.planId && card.scope === "folder" ? (await app.prisma.nodeMission.findUnique({ where: { id: card.planId }, select: { constraints: true } }))?.constraints : null;
  const home = constraints ? ((await app.prisma.device.findUnique({ where: { id: card.deviceId }, select: { capabilities: true } }))?.capabilities as { home?: unknown } | null)?.home : null;
  // A command that sends something out is never the plan's to answer once for all.
  const outward = reaching(card.target) || Boolean(callReachesOut(call));
  const asked = { ...card, inPlanFolder: !outward && withinDeclared(card.target, (constraints as { folder?: string | null } | null)?.folder ?? null, typeof home === "string" ? home : null) };
  // One at a time per owner, in every process: calls that ask at once find one question.
  return (app.prisma as PrismaClient).$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS held FROM pg_advisory_xact_lock(hashtext(${`ensemble:node-tool-ask:${owner}`}))`;
    return openQuestion(tx, owner, asked, call, weak);
  });
}

async function openQuestion(prisma: Pick<PrismaClient, "agentDecision">, owner: string, card: Omit<NodeToolCard, "delivered" | "announced" | "parked">, call: string, weak: boolean): Promise<{ row: AgentDecision; created: boolean }> {
  const waiting = await prisma.agentDecision.findMany({ where: { userId: owner, toolName: NODE_TOOL_DECISION, status: "pending" }, orderBy: { requestedAt: "asc" }, take: 200 });
  const same = waiting.find((row) => {
    const known = detailOf(row).nodeTool;
    // Within one conversation or plan: "This mission" means the same there for every call it covers. A question
    // about the agent's own calls is only ever the same as one of the same kind.
    // A crew plan's folder question is the plan's: another member's call there waits on the same one.
    const sameAsker = known?.nodeId === card.nodeId || Boolean(known && sharedTask(known) && sharedTask(card));
    return known && sameAsker && known.deviceId === card.deviceId && known.target === card.target && known.mission === card.mission && (known.own ? (known.own.kind ?? "write") : null) === (card.own ? (card.own.kind ?? "write") : null);
  });
  if (same) return { row: same, created: false };
  // Where the computer's sandbox is weak, "always" would not cover commands there: it is not offered. The agent's own call: one press.
  // A sensitive app on the owner's screen is answered once per mission, never for good.
  const own = card.own ? OWN_CHOICES[card.own.kind ?? "write"] : null;
  const task = sharedTask(card);
  // A push, a publish or a call out of the computer, also from a computer that asks about it as a folder: once only.
  const onceOnly = reaching(card.target) || Boolean(callReachesOut(call));
  const options = onceOnly
    ? [own ? (own.once ?? "Allow once") : CHOICES.once]
    : own
    ? [own.always, own.once, task ? OWN_TASK : own.run].filter((option): option is string => Boolean(option))
    : card.scope === "app"
      ? [CHOICES.mission]
      : reaching(card.target)
        ? [CHOICES.once]
        : [CHOICES.once, task ? CHOICES.task : CHOICES.mission, ...(weak ? [] : [card.scope === "origin" ? CHOICES.origin : CHOICES.folder])];
  const row = await prisma.agentDecision.create({
    data: {
      userId: owner,
      source: "ensemble",
      event: "question",
      toolName: NODE_TOOL_DECISION,
      title: title(card),
      cwd: card.scope === "folder" ? card.label : null,
      detail: {
        options,
        ...(onceOnly ? { onceOnly: true } : {}),
        allowCustom: false,
        recommended: null,
        command: call.slice(0, 2000),
        header: weak ? "This computer's sandbox is weak, so commands ask once per mission" : null,
        nodeTool: { ...card, parked: [], delivered: false, announced: false },
      } as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + WAIT_DAYS * 86_400_000),
    },
  });
  return { row, created: true };
}

/**
 * A new question reaches the owner (workspace/ask-timers.ts `placeAsk`): while they have the chat with its card open
 * it waits there first; otherwise, and once that wait ends, it is in Needs me everywhere with a notification that opens
 * its card in the Node chat (or Needs me). The ledger has it either way.
 */
export async function noticeAsked(app: Pick<FastifyInstance, "prisma">, row: AgentDecision, roomId: string, cardId: string | null): Promise<void> {
  const card = detailOf(row).nodeTool;
  const origin = nodeWebOrigin();
  const url = origin ? `${origin}/r/${roomId}${cardId ? `#m-${cardId}` : ""}` : "/needs-me";
  await placeAsk(app.prisma as PrismaClient, row, { card: cardId ? { id: cardId, roomId } : null, alertFor: () => ({ userId: row.userId, title: row.title, body: card?.label ?? "", url }) });
  await appendLedger({ userId: row.userId, actor: "agent", action: "node.tool.asked", payload: { nodeId: card?.nodeId ?? null, deviceId: card?.deviceId ?? null, capability: card?.capability ?? null, target: card?.label ?? null } });
}

type CardInput = {
  node: { id: string; slug: string; userId: string };
  roomId: string;
  private: boolean;
  rootMessageId: string | null;
  botDepth?: number;
  /** What the node tried, in a line ("Run: npm test"). */
  call: string;
  planId: string | null;
  planStep: string | null;
};

const cardWhere = (decisionId: string): Prisma.NodeMessageWhereInput => ({ kind: "approval", AND: [{ data: { path: ["type"], equals: COMPUTER_CARD } }, { data: { path: ["decisionId"], equals: decisionId } }] });

/** Card writes in this process, one at a time per question and room: calls waiting on one question at once share its card. */
const cardWrites = new Map<string, Promise<void>>();

/**
 * The question's card in this conversation: owner only, with the node's call and the answers it offers.
 * One card per question and room; a later call that waits on it renames what it tried.
 */
export function computerCard(app: Pick<FastifyInstance, "prisma">, row: AgentDecision, input: CardInput): Promise<NodeMessage> {
  const key = `${row.id}|${input.roomId}`;
  const next = (cardWrites.get(key) ?? Promise.resolve()).then(() => postCard(app, row, input));
  const settled = next.then(
    () => undefined,
    () => undefined,
  );
  cardWrites.set(key, settled);
  void settled.then(() => {
    if (cardWrites.get(key) === settled) cardWrites.delete(key);
  });
  return next;
}

async function postCard(app: Pick<FastifyInstance, "prisma">, row: AgentDecision, input: CardInput): Promise<NodeMessage> {
  const prisma = app.prisma as PrismaClient;
  const tool = detailOf(row).nodeTool;
  const existing = await prisma.nodeMessage.findFirst({ where: { roomId: input.roomId, userId: input.node.userId, ...cardWhere(row.id) }, orderBy: { createdAt: "desc" } });
  if (existing) {
    const data = existing.data as { status?: unknown; call?: unknown; askers?: Asker[] };
    if (data.status !== "pending") return existing;
    // A plan's folder question that several members asked: the card names each, with its latest command.
    const askers = [...(data.askers?.length ? data.askers : [{ nodeId: existing.authorNodeId ?? "", handle: tool?.nodeSlug ?? "", call: typeof data.call === "string" ? data.call : "" }])];
    const at = askers.findIndex((row) => row.nodeId === input.node.id);
    const mine = { nodeId: input.node.id, handle: input.node.slug, call: input.call.slice(0, 500) };
    if (at >= 0) askers[at] = mine;
    else askers.push(mine);
    if (askers.length < 2 && data.call === input.call) return existing;
    const body = askers.length > 1 ? askedBy(row.title, askers.map((asker) => asker.handle)) : undefined;
    return (await updateMessageDataIf(prisma, existing, { data: { path: ["status"], equals: "pending" } }, { call: input.call.slice(0, 500), ...(askers.length > 1 ? { askers } : {}) }, body)) ?? existing;
  }
  const options = Array.isArray(detailOf(row).options) ? detailOf(row).options! : [CHOICES.once, CHOICES.mission];
  const { message } = await postMessage(prisma, {
    // A plan's card shows inside the plan card (the website keeps a question for its owner in sight there).
    planId: input.planId ?? null,
    roomId: input.roomId,
    userId: input.node.userId,
    authorKind: "node",
    authorNodeId: input.node.id,
    kind: "approval",
    body: row.title,
    data: {
      type: COMPUTER_CARD,
      status: row.status === "pending" ? "pending" : statusOf(row),
      decisionId: row.id,
      capability: tool?.capability ?? null,
      label: tool?.label ?? null,
      scope: tool?.scope ?? null,
      ...(tool?.screen ? { screen: tool.screen } : {}),
      deviceName: tool?.deviceName ?? null,
      call: input.call.slice(0, 500),
      options,
      // A question about one of the agent's own calls says which kind (own-tool-asks.ts): what its answers cover.
      ...(tool?.own ? { own: { kind: tool.own.kind ?? "write" } } : {}),
      answer: null,
      answeredAt: null,
      private: input.private,
      // The plan the turn works for, whose work an answer "for this run" covers (device-tools.ts `missionOf`), and the
      // step that waits for the answer and is not nudged or ended meanwhile: null on the lead's own turn.
      ...(input.planId ? { plan: { id: input.planId, step: input.planStep } } : {}),
    },
    visibleTo: [input.node.userId],
    rootMessageId: input.rootMessageId,
    ...(input.botDepth !== undefined ? { botDepth: input.botDepth } : {}),
  });
  return message;
}

/** A member that asked a plan's folder question, and its latest command. */
type Asker = { nodeId: string; handle: string; call: string };

/** The question with every member that asked it: "@a and @b want to …", or "Your crew wants to …" for more. */
function askedBy(question: string, handles: readonly string[]): string {
  const first = /^@[a-z0-9-]+ wants to /.exec(question);
  if (!first) return question;
  const who = handles.length === 2 ? `@${handles[0]} and @${handles[1]} want to ` : "Your crew wants to ";
  return `${who}${question.slice(first[0].length)}`;
}

/** A closed question's card status: allowed, denied or expired. */
function statusOf(row: Pick<AgentDecision, "status" | "decision">): "allowed" | "denied" | "expired" {
  if (row.status !== "decided") return "expired";
  return row.decision === "allow" ? "allowed" : "denied";
}

/** The answer as the card shows it: the option chosen, or No. */
function answerOf(row: AgentDecision): string | null {
  const scope = grantScope(row);
  if (row.status !== "decided") return null;
  if (!scope) return "No";
  const own = detailOf(row).nodeTool?.own;
  const offered = detailOf(row).options ?? [];
  if (own) {
    const choices = OWN_CHOICES[own.kind ?? "write"];
    if (scope === "mission" && offered.includes(OWN_TASK)) return OWN_TASK;
    return (scope === "mission" ? choices.run : scope === "always" ? choices.always : choices.once) ?? "Allow";
  }
  if (scope === "mission") return offered.includes(CHOICES.task) ? CHOICES.task : CHOICES.mission;
  if (scope === "always") return detailOf(row).nodeTool?.scope === "origin" ? CHOICES.origin : CHOICES.folder;
  return CHOICES.once;
}

/** Every card of an answered question says how it was answered (the room hears the change). */
export async function settleComputerCards(app: Pick<FastifyInstance, "prisma">, row: AgentDecision): Promise<void> {
  if (row.status === "pending") return;
  const prisma = app.prisma as PrismaClient;
  const cards = await prisma.nodeMessage.findMany({ where: { userId: row.userId, ...cardWhere(row.id) } });
  const patch = { status: statusOf(row), answer: answerOf(row), answeredAt: (row.decidedAt ?? new Date()).toISOString() };
  for (const card of cards) {
    if ((card.data as { status?: unknown }).status !== "pending") continue;
    await updateMessageDataIf(prisma, card, { data: { path: ["status"], equals: "pending" } }, patch);
  }
}

/**
 * A card's work ended (its plan step closed it): that step no longer waits on the question, and the
 * question closes unless another conversation or step is parked on it, so nobody answers it for work
 * that is over.
 */
export async function closeComputerQuestion(app: Pick<FastifyInstance, "prisma">, card: Pick<NodeMessage, "data">): Promise<void> {
  const data = card.data as { type?: unknown; decisionId?: unknown; plan?: { id?: unknown; step?: unknown } } | null;
  if (data?.type !== COMPUTER_CARD || typeof data.decisionId !== "string") return;
  const ended = (lane: ParkedLane) => lane.planId === data.plan?.id && lane.planStep === data.plan?.step;
  await changeRecord(app.prisma, data.decisionId, (tool) => (tool.parked?.some(ended) ? { ...tool, parked: tool.parked.filter((lane) => !ended(lane)) } : null));
  const row = await app.prisma.agentDecision.findUnique({ where: { id: data.decisionId } });
  if (!row || row.status !== "pending" || detailOf(row).nodeTool?.parked?.length) return;
  const closed = await app.prisma.agentDecision.updateMany({ where: { id: data.decisionId, toolName: NODE_TOOL_DECISION, status: "pending" }, data: { status: "expired", reason: WORK_ENDED, decidedAt: new Date() } });
  if (closed.count) decisionBus.emit(data.decisionId);
}

/**
 * The owner's answers about the node's computer tools on this computer that it has not used yet, for a call in
 * `mission`: Once and This mission only from that conversation or plan, Always from any. An answer about the
 * agent's own calls goes back by its own ask (own-tool-asks.ts), never with a computer tool's call.
 */
export async function pendingGrants(prisma: Pick<PrismaClient, "agentDecision">, owner: string, nodeId: string, deviceId: string, mission: string): Promise<NodeToolGrant[]> {
  const rows = await prisma.agentDecision.findMany({
    where: { userId: owner, toolName: NODE_TOOL_DECISION, status: "decided", decision: "allow", decidedAt: { gte: new Date(Date.now() - WAIT_DAYS * 86_400_000) } },
    orderBy: { decidedAt: "asc" },
    take: 200,
  });
  const grants: NodeToolGrant[] = [];
  for (const row of rows) {
    const card = detailOf(row).nodeTool;
    const scope = grantScope(row);
    // Another member's answer counts only for its crew plan's folder, "for this task".
    if (!card || !scope || card.own || card.delivered || card.deviceId !== deviceId || (card.nodeId !== nodeId && !(scope === "mission" && sharedTask(card)))) continue;
    // Once and This mission are the answer for that conversation's or plan's calls, never another's.
    if (scope !== "always" && card.mission !== mission) continue;
    grants.push({ id: row.id, scope, target: card.target });
  }
  return grants.slice(-20);
}

/**
 * Changes a question's node-tool record: `change` gets it as read and returns the new one, or null for
 * no change. A compare-and-set on the whole record, tried again when another change came first.
 */
async function changeRecord(prisma: Pick<PrismaClient, "agentDecision">, id: string, change: (tool: NodeToolCard) => NodeToolCard | null): Promise<NodeToolCard | null> {
  for (let tries = 0; tries < 8; tries += 1) {
    const row = await prisma.agentDecision.findUnique({ where: { id } });
    const detail = row ? detailOf(row) : null;
    const next = detail?.nodeTool ? change(detail.nodeTool) : null;
    if (!row || !next) return null;
    const changed = await prisma.agentDecision.updateMany({ where: { id, detail: { equals: row.detail as Prisma.InputJsonValue } }, data: { detail: { ...detail, nodeTool: next } as Prisma.InputJsonValue } });
    if (changed.count === 1) return next;
  }
  return null;
}

/** Sets a flag of a question's node-tool record, once: true when this call set it. */
async function markCard(prisma: Pick<PrismaClient, "agentDecision">, id: string, field: "delivered" | "announced"): Promise<boolean> {
  return Boolean(await changeRecord(prisma, id, (tool) => (tool[field] ? null : { ...tool, [field]: true })));
}

/** A turn parks on this question: its answer wakes that conversation or step with the call to make again. */
async function parkOn(prisma: Pick<PrismaClient, "agentDecision">, id: string, lane: ParkedLane): Promise<void> {
  await changeRecord(prisma, id, (tool) => ({ ...tool, parked: [...(tool.parked ?? []).filter((row) => laneKey(row) !== laneKey(lane)), lane].slice(-10) }));
}

/** Takes an answer for one call: true only for the call that used it, so an Allow once is used once. */
export async function claimGrant(prisma: Pick<PrismaClient, "agentDecision">, id: string): Promise<boolean> {
  return UUID.test(id) && (await markCard(prisma, id, "delivered"));
}

/** The computer used these answers: they are not sent again. Grants that are not the owner's answers (a standing one for browsing) are not questions. */
export async function markGrantsUsed(prisma: Pick<PrismaClient, "agentDecision">, ids: readonly string[]): Promise<void> {
  for (const id of ids) if (UUID.test(id)) await markCard(prisma, id, "delivered");
}

/** Questions a tool call is waiting on in its turn, in this process: their answer is the call's to hear, not a new turn's. */
const heldInTurn = new Map<string, number>();
/** Says when a question is no longer held by a waiting call. */
const holds = new EventEmitter();
holds.setMaxListeners(0);

/** Resolves once no tool call in this process waits on this question. */
function released(id: string): Promise<void> {
  return new Promise((resolve) => {
    if (!heldInTurn.has(id)) return resolve();
    holds.once(id, () => resolve());
  });
}

/** Resolves when the decision bus says this question changed, after `ms`, or when `signal` aborts. */
function changed(id: string, ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      decisionBus.off(id, done);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    timer.unref?.();
    decisionBus.once(id, done);
    if (signal?.aborted) done();
    else signal?.addEventListener("abort", done, { once: true });
  });
}

/** Reads a question, closing it first when its time ran out. */
async function current(app: Pick<FastifyInstance, "prisma">, id: string): Promise<AgentDecision | null> {
  const row = await app.prisma.agentDecision.findUnique({ where: { id } });
  if (!row || row.status !== "pending" || row.expiresAt >= new Date()) return row;
  await app.prisma.agentDecision.updateMany({ where: { id, status: "pending" }, data: { status: "expired" } });
  return app.prisma.agentDecision.findUnique({ where: { id } });
}

/**
 * A tool call of the conversation or step `lane` waits for the owner's answer to this question, up to
 * `ms` or until `signal` ends the wait. The answered question (its cards updated, and the other
 * conversations parked on it woken); or null when the wait ended first: the lane is then parked on the
 * question, and its answer wakes it (`watchDecision`).
 */
export async function awaitAnswer(app: FastifyInstance, id: string, signal: AbortSignal, ms: number, lane: ParkedLane): Promise<AgentDecision | null> {
  heldInTurn.set(id, (heldInTurn.get(id) ?? 0) + 1);
  try {
    const deadline = Date.now() + ms;
    for (;;) {
      const row = await current(app, id);
      if (!row) return null;
      if (row.status !== "pending") {
        await answered(app, row, laneKey(lane));
        return row;
      }
      const left = deadline - Date.now();
      if (signal.aborted || left <= 0) break;
      await changed(id, Math.min(left, WAIT_RECHECK_MS), signal);
    }
    // Parked before the hold ends, so an answer from now on wakes this lane too; one that came meanwhile is heard here.
    await parkOn(app.prisma, id, lane);
    const last = await current(app, id);
    if (!last || last.status === "pending") return null;
    await answered(app, last, laneKey(lane));
    return last;
  } finally {
    const left = (heldInTurn.get(id) ?? 1) - 1;
    if (left > 0) heldInTurn.set(id, left);
    else {
      heldInTurn.delete(id);
      holds.emit(id);
    }
  }
}

/** Where the agent's own call would act, for the note that wakes its turn: " in ~/projects/site", or nothing for a program or an address. */
export function ownPlace(tool: Pick<NodeToolCard, "scope" | "label" | "target">): string {
  return tool.scope === "folder" && !placeless(tool.target) ? ` in ${tool.label}` : "";
}

/** The note that wakes a conversation or step parked on an answered question: the answer, and the call to make again. */
function wakeNote(row: AgentDecision, tool: NodeToolCard, again: string | null): string {
  const scope = grantScope(row);
  if (tool.own) {
    const what = `${tool.own.what}${ownPlace(tool)}`;
    if (row.status !== "decided") return `Your owner did not answer the card about ${what}, and it closed. Go on without it, or ask again later if it is still needed.`;
    if (!scope) return `Not allowed: ${what}. Your owner chose not to allow it: go on without it, or say what cannot be done without it.`;
    return `Allowed: ${what}. Do it now.`;
  }
  const where = placeOf(tool);
  if (row.status !== "decided") return `Your owner did not answer the card about your computer tools ${where}, and it closed. Go on without them, or ask again later if they are still needed.`;
  if (!scope) return `Your owner chose not to allow your computer tools ${where}. Go on without them, or say what cannot be done without them.`;
  return `Your owner allowed your computer tools ${where}${scope === "once" ? " for one call" : scope === "mission" ? " for this mission" : " from now on"}. Make this call again now${again ? `: ${again}` : "."}`;
}

/**
 * An answered question is heard, once: its cards say how, and each conversation or step parked on it
 * is woken with the call it makes again, except `except` (the one whose call heard it while waiting).
 */
async function answered(app: FastifyInstance, row: AgentDecision, except: string | null): Promise<void> {
  if (!(await markCard(app.prisma, row.id, "announced"))) return;
  await settleComputerCards(app, row);
  const fresh = (await app.prisma.agentDecision.findUnique({ where: { id: row.id } })) ?? row;
  const detail = detailOf(fresh);
  const tool = detail.nodeTool;
  if (!tool) return;
  // An older question (asked before turns parked on it) wakes the conversation that asked.
  const lanes: ParkedLane[] = tool.parked ?? [{ roomId: tool.roomId, private: tool.private, planId: tool.planId, planStep: tool.planStep, retry: detail.command ?? null }];
  for (const lane of lanes) {
    if (laneKey(lane) === except) continue;
    await enqueueTurn(app, { nodeId: await laneNode(app.prisma as PrismaClient, tool, lane), roomId: lane.roomId, reason: "approval", note: wakeNote(row, tool, lane.retry), private: lane.private, ...(lane.planId ? { planId: lane.planId, planStep: lane.planStep } : {}) });
  }
}

/** Whose turn a parked lane is: a step's node, a plan's lead, or the node that asked (a crew plan's shared question has several). */
async function laneNode(prisma: PrismaClient, tool: NodeToolCard, lane: ParkedLane): Promise<string> {
  if (!sharedTask(tool) || !lane.planId) return tool.nodeId;
  if (lane.planStep) return (await prisma.nodeStep.findUnique({ where: { missionId_id: { missionId: lane.planId, id: lane.planStep } }, select: { nodeId: true } }))?.nodeId ?? tool.nodeId;
  return (await prisma.nodeMission.findUnique({ where: { id: lane.planId }, select: { leadNodeId: true } }))?.leadNodeId ?? tool.nodeId;
}

const watching = new Set<string>();
/** Between answers seen on the bus, the question is read again this often (an answer from another process). */
const RECHECK_MS = 5 * 60_000;

/** Waits for the owner's answer in this process and then tells the node. A restart picks it up again (`recoverNodeToolDecisions`). */
export function watchDecision(app: FastifyInstance, id: string): void {
  if (watching.has(id)) return;
  watching.add(id);
  void (async () => {
    try {
      for (;;) {
        const row = await app.prisma.agentDecision.findUnique({ where: { id } });
        if (!row) return;
        if (row.status !== "pending") {
          // A call waiting in its turn hears it first; whatever it leaves is heard here after.
          if (heldInTurn.has(id)) {
            await released(id);
            continue;
          }
          return await answered(app, row, null);
        }
        if (row.expiresAt < new Date()) {
          const closed = await app.prisma.agentDecision.updateMany({ where: { id, status: "pending" }, data: { status: "expired" } });
          if (closed.count) sseHub.publish(row.userId, { event: "decision", data: { id, status: "expired" } });
          continue;
        }
        await changed(id, RECHECK_MS);
      }
    } catch (error) {
      app.log.warn({ err: error, decisionId: id }, "could not follow a node tool question");
    } finally {
      watching.delete(id);
    }
  })();
}

/** After a restart: follow the questions still waiting, and tell nodes about answers they missed. */
export async function recoverNodeToolDecisions(app: FastifyInstance): Promise<void> {
  const rows = await app.prisma.agentDecision.findMany({ where: { toolName: NODE_TOOL_DECISION, OR: [{ status: "pending" }, { decidedAt: { gte: new Date(Date.now() - 86_400_000) } }] }, take: 500 });
  for (const row of rows) {
    if (row.status === "pending") watchDecision(app, row.id);
    else if (!detailOf(row).nodeTool?.announced) await answered(app, row, null).catch(() => undefined);
  }
}
