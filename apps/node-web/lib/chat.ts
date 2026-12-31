/** Pure helpers for the conversation view: filters, reactions, days, unread, search highlights, emails, sending. */
import { messageFiles } from "./attachments";
import { readableBody } from "./entity-text";
import { evidenceCount, mediaItems } from "./evidence";
import { isWorkCard } from "./plan";
import type { Member, Message, MessageFile, NodeMember, ReplyTo } from "./types";
import { wireQuotes, type FileQuote, type FileTarget } from "./original-files";
import { leadsStatus } from "./rooms";

/** All: everything. people: what people wrote, and system lines. nodes: what nodes wrote. mentions: messages that mention me. */
export type ViewFilter = "all" | "people" | "nodes" | "mentions";

/** The `author` the server filters on for a view (mentions are filtered here, from all messages). */
export const serverAuthor = (filter: ViewFilter): "all" | "people" | "nodes" => (filter === "people" || filter === "nodes" ? filter : "all");

/** Whether a live message belongs in a list fetched with this `author`. */
export function matchesAuthor(message: Pick<Message, "authorKind">, author: "all" | "people" | "nodes"): boolean {
  if (author === "people") return message.authorKind === "human" || message.authorKind === "system";
  if (author === "nodes") return message.authorKind === "node";
  return true;
}

/**
 * The plans whose card holds their own cards: a crew's plan card in this list (not a node's own work card,
 * which stays one compact block). Its approval cards are answered inside it.
 */
export function planHolders(list: ReadonlyArray<Pick<Message, "id" | "kind" | "data">>): Set<string> {
  return new Set(list.filter((row) => row.kind === "plan" && !isWorkCard({ kind: row.data?.kind, steps: Array.isArray(row.data?.steps) ? row.data.steps : [] })).map((row) => row.id));
}

/**
 * Whether a message shows in the conversation's timeline. A plan step's run card shows inside its plan's
 * card instead, and so does a question to its owner (an approval card) when that plan's card is shown
 * (`holders`, from `planHolders`). Without its plan's card (not loaded, a work card, or an older Ensemble
 * that leaves the plan out) the question stays in the chat, so it is never missed.
 */
export const inTimeline = (message: Pick<Message, "planId" | "kind">, holders?: ReadonlySet<string>): boolean => !message.planId || (message.kind === "approval" && !holders?.has(message.planId));

export function mentionsMe(message: Pick<Message, "mentions">, meId: string): boolean {
  return (message.mentions ?? []).some((row) => row.kind === "human" && row.id === meId);
}

export const isDeleted = (message: Pick<Message, "data">): boolean => message.data?.deleted === true;

export type Reactions = Record<string, string[]>;

export function reactionsOf(message: Pick<Message, "data">): Reactions {
  const raw = message.data?.reactions;
  if (!raw || typeof raw !== "object") return {};
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter((entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].length > 0));
}

/** Adds my reaction, or takes it back when it is already there (what the server does). */
export function toggleReaction(reactions: Reactions, emoji: string, meId: string): Reactions {
  const who = new Set(reactions[emoji] ?? []);
  if (who.has(meId)) who.delete(meId);
  else who.add(meId);
  const next = { ...reactions };
  if (who.size) next[emoji] = [...who];
  else delete next[emoji];
  return next;
}

/** Reactions in the room's emoji order: count, whether one is mine, and who reacted ("You, Ben"). */
export function reactionRows(reactions: Reactions, order: readonly string[], meId: string, nameOf: (accountId: string) => string): Array<{ emoji: string; count: number; mine: boolean; names: string }> {
  const known = order.filter((emoji) => reactions[emoji]?.length);
  const extra = Object.keys(reactions).filter((emoji) => !order.includes(emoji) && reactions[emoji]?.length);
  return [...known, ...extra].map((emoji) => {
    const who = reactions[emoji]!;
    const mine = who.includes(meId);
    const others = who.filter((id) => id !== meId).map(nameOf);
    return { emoji, count: who.length, mine, names: [...(mine ? ["You"] : []), ...others].join(", ") };
  });
}

/** The local calendar day of a time, for date separators. */
export function dayKey(iso: string): string {
  const date = new Date(iso);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/** "Today", "Yesterday", "Monday 20 October", or with the year when it is not this year. */
export function dayLabel(iso: string, now = Date.now()): string {
  const date = new Date(iso);
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  if (dayKey(iso) === dayKey(today.toISOString())) return "Today";
  if (dayKey(iso) === dayKey(yesterday.toISOString())) return "Yesterday";
  return date.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", ...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
}

/** Whether a message counts as unread news, as Ensemble counts it: not my own, not a status line, not a card of a plan (it is in the plan's card). */
export const countsUnread = (message: Pick<Message, "authorKind" | "authorAccountId" | "kind" | "planId">, meId: string): boolean =>
  message.kind !== "status" && !message.planId && !(message.authorKind === "human" && message.authorAccountId === meId);

/** The first message someone else wrote after what I had read, for the "New" divider: the first one the unread count counts. */
export function firstUnread(list: ReadonlyArray<Pick<Message, "id" | "seq" | "authorKind" | "authorAccountId" | "kind" | "planId">>, readSeq: number, meId: string): string | null {
  const hit = list.find((row) => row.seq > readSeq && countsUnread(row, meId));
  return hit?.id ?? null;
}

/** Only text and run cards that everyone in the room can read may be pinned. */
export function canPin(message: Pick<Message, "kind" | "private" | "data" | "id">): boolean {
  return !message.private && !isDeleted(message) && (message.kind === "text" || message.kind === "run") && !message.id.startsWith("local-");
}

export function canDelete(message: Pick<Message, "kind" | "authorKind" | "authorAccountId" | "data" | "id">, meId: string): boolean {
  return message.kind === "text" && message.authorKind === "human" && message.authorAccountId === meId && !isDeleted(message) && !message.id.startsWith("local-");
}

export function canReact(message: Pick<Message, "kind" | "data" | "id">): boolean {
  return (message.kind === "text" || message.kind === "run") && !isDeleted(message) && !message.id.startsWith("local-");
}

/** The words of a search query, as the server matches them (every word must be in the message). */
export function searchWords(query: string): string[] {
  return query.trim().split(/\s+/).filter(Boolean).slice(0, 6);
}

/** Splits text into parts that match a word of the query and parts that do not. */
export function highlightParts(text: string, query: string): Array<{ text: string; hit: boolean }> {
  const words = searchWords(query).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length || !text) return [{ text, hit: false }];
  const out: Array<{ text: string; hit: boolean }> = [];
  let last = 0;
  for (const match of text.matchAll(new RegExp(words.join("|"), "gi"))) {
    const at = match.index ?? 0;
    if (!match[0]) continue;
    if (at > last) out.push({ text: text.slice(last, at), hit: false });
    out.push({ text: match[0], hit: true });
    last = at + match[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), hit: false });
  return out.length ? out : [{ text, hit: false }];
}

/** A short piece of a long message around the first matching word, on one line. */
export function snippet(text: string, query: string, room = 70): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const words = searchWords(query).map((word) => word.toLowerCase());
  const lower = flat.toLowerCase();
  const at = words.map((word) => lower.indexOf(word)).filter((index) => index >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, at - room);
  const end = Math.min(flat.length, at + room * 2);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
}

const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

export const isEmail = (value: string): boolean => EMAIL.test(value.trim());

/**
 * Takes the finished addresses out of what was typed or pasted ("a@x.dev, b@y.dev c"): separators are
 * commas, semicolons, spaces and new lines; the last piece stays in the box unless `all` is set.
 */
export function takeEmails(input: string, all = false): { emails: string[]; rest: string } {
  const parts = input.split(/[\s,;]+/);
  const rest = all ? "" : (parts.pop() ?? "");
  const emails = parts.map((part) => part.trim().replace(/^<|>$/g, "").toLowerCase()).filter(Boolean);
  return { emails: [...new Set(emails)], rest };
}

/**
 * A refetch of a room's newest page, merged with what is already loaded: earlier pages stay (they were
 * loaded on purpose) and messages still on their way stay too.
 */
export function keepOlder<T extends { id: string; seq: number; clientId?: string | null; sending?: boolean; failed?: string }>(current: readonly T[], fresh: readonly T[], page: number): T[] {
  const local = (row: T) => row.id.startsWith("local-") || row.sending || row.failed;
  const oldest = fresh.length ? Math.min(...fresh.map((row) => row.seq)) : Infinity;
  const older = fresh.length >= page ? current.filter((row) => !local(row) && row.seq < oldest && !fresh.some((item) => item.id === row.id)) : [];
  const waiting = current.filter((row) => local(row) && !fresh.some((item) => item.id === row.id || (row.clientId && item.clientId === row.clientId)));
  return [...older, ...fresh, ...waiting].sort((a, b) => a.seq - b.seq);
}

/** A one-line preview of a message for lists and quotes: Markdown marks and line breaks out. */
export function plainPreview(text: string): string {
  return text
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/^\s{0,3}(#{1,4}|>|[-*•]|\d+[.)])\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** A message list's one-line preview: the words, else the files or media it carries. */
export function messagePreview(message: Pick<Message, "authorKind" | "body" | "data">): string {
  if (isDeleted(message)) return "Message deleted";
  const text = plainPreview(readableBody(message));
  if (text) return text;
  const files = messageFiles(message);
  if (files.length) return files.length === 1 ? files[0]!.name : `${files.length} files`;
  if (Array.isArray(message.data?.sources) && message.data.sources.length) return `${message.data.sources.length} files changed`;
  if (message.data?.fileQuotes?.length) return `Quoted lines from ${message.data.fileQuotes[0]!.source.path}`;
  const media = message.authorKind === "node" ? mediaItems(message.data?.media) : [];
  if (media.length === 1) return media[0]!.name;
  return media.length ? (evidenceCount(media) ?? "") : "";
}

/** Whether a message's preview names its files or media rather than its words: the list shows a paperclip beside it. */
export function previewIsFiles(message: Pick<Message, "authorKind" | "body" | "data">): boolean {
  if (isDeleted(message) || plainPreview(readableBody(message))) return false;
  return messageFiles(message).length > 0 || (message.authorKind === "node" && mediaItems(message.data?.media).length > 0);
}

/** What I send to a room. `files` are already in my Files; only their ids go to the server. */
/** `expect`: the node that should answer and in which thread (`replyExpectedFrom`); it shows working at once. Not sent to the server. */
export type SendInput = { body: string; private: boolean; clientId: string; replyTo?: ReplyTo; files?: MessageFile[]; fileQuotes?: FileQuote[]; fileTarget?: FileTarget; expect?: { nodeId: string; private: boolean } };

/** The body of `POST /api/node/rooms/:id/messages`. */
export function sendBody(input: SendInput): { body: string; private: boolean; clientId: string; replyToId?: string; files?: string[]; fileQuotes?: FileQuote[] } {
  return {
    body: input.body,
    private: input.private,
    clientId: input.clientId,
    ...(input.replyTo ? { replyToId: input.replyTo.id } : {}),
    ...(input.files?.length ? { files: input.files.map((file) => file.id) } : {}),
    ...(input.fileQuotes?.length ? { fileQuotes: wireQuotes(input.fileQuotes) } : {}),
  };
}

/** The message shown at once while it is on its way; the server's copy replaces it by clientId. */
export function optimisticMessage(roomId: string, meId: string, input: SendInput, now = new Date()): Message {
  return {
    id: `local-${input.clientId}`,
    roomId,
    seq: Number.MAX_SAFE_INTEGER,
    authorKind: "human",
    authorAccountId: meId,
    authorNodeId: null,
    kind: "text",
    body: input.body,
    data: { ...(input.replyTo ? { replyTo: input.replyTo } : {}), ...(input.files?.length ? { files: input.files } : {}), ...(input.fileQuotes?.length ? { fileQuotes: input.fileQuotes } : {}), ...(input.fileTarget ? { fileTarget: input.fileTarget } : {}) },
    private: input.private,
    mentions: [],
    rootMessageId: null,
    clientId: input.clientId,
    createdAt: now.toISOString(),
    sending: true,
  };
}

/** A failed message sent again: the same words, files and clientId, so the server keeps one copy and nothing is uploaded again. */
export function resendInput(message: Message): SendInput {
  const files = messageFiles(message);
  return {
    body: message.body,
    private: message.private,
    clientId: message.clientId ?? message.id.replace(/^local-/, ""),
    ...(message.data?.replyTo ? { replyTo: message.data.replyTo } : {}),
    ...(files.length ? { files } : {}),
    ...(message.data?.fileQuotes?.length ? { fileQuotes: message.data.fileQuotes } : {}),
    ...(message.data?.fileTarget ? { fileTarget: message.data.fileTarget } : {}),
  };
}

/** "stop" or "stop all" (the API's own words, node/stop.ts): it stops work at once, and no node answers it. */
const STOP_COMMAND = /^\/?\s*stop(?:\s+(?:all|everything|it all))?\s*[.!]*\s*$/i;

/**
 * Mentions as the API reads them (Ensemble `node/mentions.ts` `parseMentions`, ported as it is): `@handle`, and
 * `@everyone` / `@nodes` for every node. Text in backticks or code fences, an email address and a bare `@` are
 * not mentions; a handle's trailing `-` or `_` is not part of it. Handles in order, lower case, once each.
 */
export function parseMentions(text: string): Array<{ handle: string; special: "everyone" | "nodes" | null }> {
  const HANDLE = /[a-z0-9][a-z0-9_-]*/iy;
  const BEFORE_OK = /[\s([{"'>,;]/;
  const out: Array<{ handle: string; special: "everyone" | "nodes" | null }> = [];
  let i = 0;
  let fence = false;
  while (i < text.length) {
    if (text.startsWith("```", i)) {
      fence = !fence;
      i += 3;
      continue;
    }
    const ch = text[i];
    if (fence) {
      i += 1;
      continue;
    }
    if (ch === "`") {
      const close = text.indexOf("`", i + 1);
      i = close === -1 ? text.length : close + 1;
      continue;
    }
    if (ch === "@" && (i === 0 || BEFORE_OK.test(text[i - 1] ?? ""))) {
      HANDLE.lastIndex = i + 1;
      const match = HANDLE.exec(text);
      if (match) {
        let raw = match[0];
        while (/[_-]$/.test(raw)) raw = raw.slice(0, -1);
        const handle = raw.toLowerCase();
        const special = handle === "everyone" || handle === "nodes" ? handle : null;
        if (!out.some((row) => row.handle === handle)) out.push({ handle, special });
        i += 1 + raw.length;
        continue;
      }
    }
    i += 1;
  }
  return out;
}

/**
 * The node of mine that will answer what I send here, and whether it answers in My crew (`private`), so its
 * working row shows at once; null when no reply of mine is sure to come. The same rules as the API's router
 * (Ensemble `node/router.ts` `whoSpeaks`), with its mentions (`parseMentions`): a DM's node, unless I name a
 * person; in a crew the one node I name, else its lead (also when I name several, or only people), and with
 * independent views (`mode`) the first node named; in a room with other people the node of mine I name (my
 * lead answers in the Room, another of mine in My crew), and asking my nodes privately my lead. A paused node
 * wakes only in its DM or when I name it. `stop`, `@leads status` and a file question routed to an editor wake nobody.
 */
export function replyExpectedFrom(input: { kind: string; meId: string; members: ReadonlyArray<Member>; body: string; private: boolean; fileTarget?: boolean; mode?: "coordinated" | "independent" }): { nodeId: string; private: boolean } | null {
  const body = input.body;
  if (input.fileTarget || STOP_COMMAND.test(body.trim())) return null;
  const nodes = input.members.filter((row): row is NodeMember => row.kind === "node");
  const mine = nodes.filter((row) => row.accountId === input.meId);
  if (!mine.length) return null;
  const parsed = parseMentions(body);
  const byHandle = new Map(input.members.map((row) => [row.handle.toLowerCase(), row]));
  const allNodes = parsed.some((row) => row.special);
  const namedRows = parsed.flatMap((row) => (row.special ? [] : byHandle.get(row.handle) ? [byHandle.get(row.handle)!] : []));
  const named = allNodes ? nodes : namedRows.filter((row): row is NodeMember => row.kind === "node");
  const namedPeople = namedRows.some((row) => row.kind === "person");
  const awake = (row: NodeMember | undefined, wakes: boolean) => (row && (row.node.status !== "paused" || wakes) ? row.node.id : null);
  const answer = (nodeId: string | null, isPrivate = input.private) => (nodeId ? { nodeId, private: isPrivate } : null);
  if (input.kind === "dm") return named.includes(mine[0]!) ? answer(awake(mine[0], true)) : namedRows.length ? null : answer(awake(mine[0], true));
  if (input.kind === "crew") {
    if (named.length === 1) return answer(awake(named[0], true));
    // Independent views: each node named answers on its own first; the lead only brings the answers together after.
    if (named.length > 1 && input.mode === "independent") return answer(awake(named[0], true));
    if (!named.length && namedPeople) return null;
    // A paused node wakes when I name it (the API's `dispatchMessage`), the lead too.
    const lead = mine.find((row) => row.lead && (row.node.status !== "paused" || named.includes(row)));
    return answer(lead?.node.id ?? mine.find((row) => row.node.status !== "paused" && row.node.role.toLowerCase() === "manager")?.node.id ?? mine.find((row) => row.node.status !== "paused")?.node.id ?? null);
  }
  if (input.kind === "room") {
    if (leadsStatus(body)) return null;
    const own = named.filter((row) => row.accountId === input.meId);
    if (input.private) return own.length ? answer(awake(own[0], true), true) : answer(awake(mine.find((row) => row.representative), false), true);
    // In the Room: my lead answers there; another node of mine answers me in My crew.
    const first = own[0];
    return first ? answer(awake(first, true), !first.representative) : null;
  }
  return null;
}

/** A reply with a table, a code block or two headings or more widens its bubble (spec §4.1). */
export function wideReply(body: string): boolean {
  if (/^\s*```/m.test(body)) return true;
  if (/^\s*\|.*\|\s*$/m.test(body) && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/m.test(body)) return true;
  return (body.match(/^#{1,6}\s+\S/gm) ?? []).length >= 2;
}

/** Notices that are not a failed turn (a computer offline, files not tracked): no Retry on them. */
const NOT_A_TURN = new Set(["computer_offline", "file_tracking"]);

/**
 * The one failed turn Retry may send again (spec §4.2), with the message of mine to resend: the newest failure
 * notice, right after my own words (status lines aside), from the node those words were to wake (`expects`,
 * `replyExpectedFrom`), with nothing of mine after it, sent or not. A routine's, a plan step's or someone else's
 * turn, a message to a person, an offline or file-tracking notice, or one already retried, has none.
 */
export function retryAfterFailure(messages: readonly Message[], meId: string, expects: (message: Message) => string | null): { errorId: string; message: Message } | null {
  const rows = messages.filter((row) => !row.sending && !row.failed && !row.id.startsWith("local-") && row.kind !== "status");
  let at = -1;
  for (let index = rows.length - 1; index >= 0 && at < 0; index -= 1) if (rows[index]!.kind === "error") at = index;
  const failure = rows[at];
  if (!failure || NOT_A_TURN.has(String(failure.data?.type ?? ""))) return null;
  const before = rows.slice(0, at).filter((row) => row.kind !== "error").at(-1);
  if (!before || before.authorKind !== "human" || before.authorAccountId !== meId || before.kind !== "text" || before.data?.deleted) return null;
  if (!failure.authorNodeId || expects(before) !== failure.authorNodeId) return null;
  // Anything of mine after it, also a message on its way or not sent (its own Retry is the one to use).
  const mineAfter = (row: Message) => row.authorKind === "human" && row.authorAccountId === meId && (row.seq > failure.seq || row.sending || Boolean(row.failed) || row.id.startsWith("local-"));
  if (messages.some(mineAfter)) return null;
  return { errorId: failure.id, message: before };
}
