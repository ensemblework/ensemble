/**
 * What a node remembers (docs/35 §5.6): facts and preferences its owner gave it, each with a scope, what it
 * is about (`key`), where it came from, and its earlier revisions kept as history.
 *
 * - Scopes: `owner` (about the owner: every node of theirs reads it, and it outlives the node that wrote it),
 *   `node` (the node's own, the default), `room` (read only in that room), `project` (read when that project is
 *   open in a turn).
 * - A node's writes: a key is one fact per node. Its new words replace the memory with that key in the scope it
 *   writes to, and the node's own memories with that key in the turn's other scopes; the old rows stay, linked to
 *   the new one (`supersededById`). No node changes a pinned memory, and an edit the owner made in Node after the
 *   turn began wins over the node's (compare-and-set on `updatedAt`). Saving what an archived memory says brings
 *   it back.
 * - The owner's writes: a key is one fact per scope (and room or project); their edits replace a fact the same
 *   way and may change a pinned one.
 * - A node's note longer than `MEMORY_CHARS` (up to `MEMORY_INPUT_CHARS`) is kept in parts under one key, “key (1/3)”…,
 *   split at paragraphs, then sentences, all in one transaction (`rememberLong`); saving the key again replaces the
 *   node's own earlier parts in that scope (never another scope's, node's or the owner's), and a pinned part or one
 *   the owner changed during the turn refuses the whole save. A turn is given a note's parts together or none.
 * - Past `MAX_MEMORIES` live memories (a node's own, or the owner's owner-wide ones), the least recently used or
 *   made (not pinned, never the one just written) are archived, never deleted.
 * - Reads (`memoriesForTurn`): pinned memories and the owner's preferences always (within `alwaysBytes`), then
 *   the rest by full-text rank for the turn's words, newest first among equals, within the token budget of the
 *   versioned config (context/config.ts). Each memory given is marked used.
 */
import { randomUUID } from "node:crypto";
import { Prisma, type NodeMemory, type PrismaClient } from "@prisma/client";
import type { MemoryConfig } from "../context/config.js";
import { queryTerms, tsQuery } from "../context/fulltext.js";
import { truncateText } from "../lib/text.js";

/** Live memories a node keeps, and owner-wide ones an owner keeps; past it the least recently used are archived. */
export const MAX_MEMORIES = 200;
/** The most one memory holds; a node's longer note is kept in numbered parts (`rememberLong`). */
export const MEMORY_CHARS = 2_000;
/** The most a node may ask to keep in one call: a long note is a few parts, not a document. */
export const MEMORY_INPUT_CHARS = 4_000;
export const KEY_CHARS = 80;
export const MEMORY_SCOPES = ["owner", "node", "room", "project"] as const;
export type MemoryScope = (typeof MEMORY_SCOPES)[number];

type Db = PrismaClient | Prisma.TransactionClient;
type Owner = { id: string; userId: string };

/** A write a memory's rules refuse: `status` for a route, `hint` for a tool. */
export class MemoryRefused extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly hint?: string,
  ) {
    super(message);
    this.name = "MemoryRefused";
  }
}

const normal = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const cleanKey = (key: string | null | undefined) => (key?.replace(/\s+/g, " ").trim() ? truncateText(key.replace(/\s+/g, " ").trim(), KEY_CHARS) : null);

/** The memories a turn of `node` may read: the owner's, its own, and those of this room and project. */
export function visibleTo(node: Owner, roomId: string | null, projectId: string | null): Prisma.NodeMemoryWhereInput {
  return {
    userId: node.userId,
    OR: [{ scope: "owner" }, { scope: "node", nodeId: node.id }, ...(roomId ? [{ scope: "room", scopeId: roomId }] : []), ...(projectId ? [{ scope: "project", scopeId: projectId }] : [])],
  };
}

/** What a node's memory page lists and edits: the node's own memories and its owner's owner-wide ones. */
function onPage(node: Owner): Prisma.NodeMemoryWhereInput {
  return { userId: node.userId, OR: [{ nodeId: node.id }, { scope: "owner" }] };
}

/** The memories one fact of a scope lives among: the owner's for owner-wide ones, the room's or project's, else the node's. */
function inScope(node: Owner, scope: MemoryScope, scopeId: string | null): Prisma.NodeMemoryWhereInput {
  if (scope === "owner") return { userId: node.userId, scope };
  if (scope === "node") return { userId: node.userId, scope, nodeId: node.id };
  return { userId: node.userId, scope, scopeId };
}

/** The rows a cap counts: the owner's owner-wide memories, or the node's own. */
function capOf(node: Owner, scope: string): Prisma.NodeMemoryWhereInput {
  return scope === "owner" ? { userId: node.userId, scope: "owner" } : { nodeId: node.id };
}

/** Which node a row belongs to: none for an owner-wide memory, which outlives the node that wrote it. */
const holder = (node: Owner, scope: string) => (scope === "owner" ? null : node.id);

const SPECIFIC: Record<string, number> = { room: 0, project: 1, node: 2, owner: 3 };

/** The current memories with this key the turn can read (archived ones too), the most specific scope first. */
async function sameKey(db: Db, node: Owner, key: string, roomId: string | null, projectId: string | null): Promise<NodeMemory[]> {
  const rows = await db.nodeMemory.findMany({ where: { AND: [visibleTo(node, roomId, projectId), { supersededById: null, key: { equals: key, mode: "insensitive" } }] }, orderBy: { updatedAt: "desc" } });
  return rows.sort((a, b) => (SPECIFIC[a.scope] ?? 9) - (SPECIFIC[b.scope] ?? 9));
}

/** When a memory was last of use: its last use, else when it was made. */
const lastOfUse = (row: { lastUsedAt: Date | null; createdAt: Date }) => (row.lastUsedAt ?? row.createdAt).getTime();

/**
 * Archives the least recently used (or made) memories of `group` past `max` live ones, never a pinned one or one
 * of `keep` (the row being written); how many. Archiving is not an edit: `updatedAt` stays.
 */
export async function archiveBeyondLimit(db: Db, group: Prisma.NodeMemoryWhereInput, now = new Date(), keep: readonly string[] = [], max = MAX_MEMORIES): Promise<number> {
  const live = await db.nodeMemory.findMany({ where: { AND: [group, { supersededById: null, archivedAt: null }] }, select: { id: true, pinned: true, lastUsedAt: true, createdAt: true } });
  const extra = live.length - max;
  if (extra <= 0) return 0;
  const oldest = live
    .filter((row) => !row.pinned && !keep.includes(row.id))
    .sort((a, b) => lastOfUse(a) - lastOfUse(b) || a.createdAt.getTime() - b.createdAt.getTime())
    .slice(0, extra);
  if (!oldest.length) return 0;
  await db.nodeMemory.updateMany({ where: { id: { in: oldest.map((row) => row.id) } }, data: { archivedAt: now } });
  return oldest.length;
}

/** Replaces `current` with `next` in one step: false when `current` changed since it was read. */
async function supersede(db: Db, current: NodeMemory, nextId: string, now: Date, guard: { pinned?: false }): Promise<boolean> {
  const moved = await db.nodeMemory.updateMany({ where: { id: current.id, supersededById: null, updatedAt: current.updatedAt, ...guard }, data: { supersededById: nextId, updatedAt: now } });
  return moved.count === 1;
}

/** The row as the database holds it now. */
const reread = async (db: Db, row: NodeMemory): Promise<NodeMemory> => (await db.nodeMemory.findUnique({ where: { id: row.id } })) ?? row;

export type NodeRemember = {
  node: Owner;
  /** The room the turn is in: a room memory's room. */
  roomId: string;
  turnId: string | null;
  /** The owner's message that asked for it. */
  sourceMessageId: string | null;
  content: string;
  key?: string | null;
  scope?: MemoryScope;
  /** A project memory's project. */
  projectId?: string | null;
  /** When the turn began: an edit the owner made after it wins. */
  since: Date;
  now?: Date;
};

export type Remembered = { status: "saved" | "revised" | "same" | "restored"; memory: NodeMemory; replaced: NodeMemory | null; archived: number };

const CHANGED = "That memory changed while you were saving; it was not replaced.";

/** `node_remember`: a node saves what its owner told it (see the file's comment for the rules). */
export async function rememberAsNode(prisma: PrismaClient, input: NodeRemember): Promise<Remembered> {
  return prisma.$transaction((tx) => rememberIn(tx, input));
}

/** rememberAsNode inside a transaction the caller holds (a long note's parts are written in one). */
async function rememberIn(db: Prisma.TransactionClient, input: NodeRemember): Promise<Remembered> {
  const content = input.content.trim();
  const key = cleanKey(input.key);
  const now = input.now ?? new Date();
  const projectId = input.projectId ?? null;
  const { node } = input;
  const mine = (row: NodeMemory) => row.nodeId === node.id || row.authorNodeId === node.id;
  const tx = db;
  {
    const keyed = key ? await sameKey(tx, node, key, input.roomId, projectId) : [];
    const scope: MemoryScope = input.scope ?? ((keyed[0]?.scope as MemoryScope | undefined) ?? "node");
    const scopeId = scope === "room" ? input.roomId : scope === "project" ? projectId : null;
    const current = keyed.find((row) => row.scope === scope && (scope === "owner" || (scope === "node" ? row.nodeId === node.id : row.scopeId === scopeId))) ?? null;
    // A key is one fact per node: its own memories with the key in the turn's other scopes are replaced too.
    let others = keyed.filter((row) => row !== current && mine(row));
    let same = current && normal(current.content) === normal(content) ? current : null;
    if (!key) {
      // Without a key the words are the fact: the same words are that memory, or move it to the scope asked for.
      const twin = await tx.nodeMemory.findFirst({
        where: { AND: [visibleTo(node, input.roomId, projectId), { supersededById: null, content: { equals: content, mode: "insensitive" } }] },
        orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { updatedAt: "desc" }],
      });
      if (twin && (input.scope === undefined || twin.scope === input.scope)) same = twin;
      else if (twin && mine(twin)) others = [twin];
    }
    const changing = [...(current && current !== same ? [current] : []), ...others, ...(same?.archivedAt ? [same] : [])];
    for (const row of changing) {
      if (row.pinned) throw new MemoryRefused(`Your owner pinned this memory: “${row.content}”. Only they can change it.`, 409, "Tell your owner what you would change instead.");
      if (!row.turnId && row.updatedAt > input.since) {
        throw new MemoryRefused(`Your owner changed this memory themselves a moment ago: “${row.content}”. Their version stands.`, 409, "Tell your owner if you think it should change.");
      }
    }
    const replaceAll = async (nextId: string) => {
      for (const row of [...(current ? [current] : []), ...others]) {
        if (row.id !== nextId && !(await supersede(tx, row, nextId, now, { pinned: false }))) throw new MemoryRefused(CHANGED, 409, "Read your memories again on your next turn.");
      }
    };
    if (same) {
      if (same.archivedAt) {
        // Bringing it back is a use, not an edit: `updatedAt` stays.
        const back = await tx.nodeMemory.updateMany({ where: { id: same.id, supersededById: null, updatedAt: same.updatedAt }, data: { archivedAt: null, lastUsedAt: now } });
        if (back.count !== 1) throw new MemoryRefused(CHANGED, 409, "Read your memories again on your next turn.");
      }
      await replaceAll(same.id);
      const archived = await archiveBeyondLimit(tx, capOf(node, same.scope), now, [same.id]);
      const replaced = others.find((row) => row.id !== same!.id) ?? null;
      return { status: same.archivedAt ? "restored" : replaced ? "revised" : "same", memory: await reread(tx, same), replaced, archived };
    }
    const memory = await tx.nodeMemory.create({
      data: {
        id: randomUUID(),
        userId: node.userId,
        nodeId: holder(node, scope),
        authorNodeId: node.id,
        content,
        key,
        scope,
        scopeId,
        turnId: input.turnId,
        sourceMessageId: input.sourceMessageId,
        createdAt: now,
        updatedAt: now,
      },
    });
    await replaceAll(memory.id);
    const archived = await archiveBeyondLimit(tx, capOf(node, scope), now, [memory.id]);
    return { status: current || others.length ? "revised" : "saved", memory: await reread(tx, memory), replaced: current ?? others[0] ?? null, archived };
  }
}

export type OwnerMemory = { content?: string; key?: string | null; scope?: MemoryScope; scopeId?: string | null; pinned?: boolean; archived?: boolean };

/** A room or project memory names one the owner has; the others name none. */
export async function checkScope(prisma: PrismaClient, node: Owner, scope: MemoryScope, scopeId: string | null | undefined): Promise<string | null> {
  if (scope === "owner" || scope === "node") return null;
  if (!scopeId) throw new MemoryRefused(`A ${scope} memory names its ${scope}.`, 400);
  const found =
    scope === "room"
      ? await prisma.nodeRoomMember.findFirst({ where: { roomId: scopeId, nodeId: node.id }, select: { roomId: true } })
      : await prisma.project.findFirst({ where: { id: scopeId, userId: node.userId, deletedAt: null }, select: { id: true } });
  if (!found) throw new MemoryRefused(scope === "room" ? "That room is not one of this node's." : "That project is not available.", 404);
  return scopeId;
}

/**
 * The owner adds a memory in Node (scope `node` unless they say); a key it already has in that scope (and room
 * or project) replaces that memory, which keeps its pin.
 */
export async function rememberAsOwner(prisma: PrismaClient, node: Owner, input: OwnerMemory & { content: string }): Promise<{ memory: NodeMemory; replaced: NodeMemory | null; archived: number }> {
  const key = cleanKey(input.key);
  const now = new Date();
  const scope: MemoryScope = input.scope ?? "node";
  const scopeId = scope === "room" || scope === "project" ? (input.scopeId ?? null) : null;
  return prisma.$transaction(async (tx) => {
    const current = key
      ? ((await tx.nodeMemory.findMany({ where: { AND: [inScope(node, scope, scopeId), { supersededById: null, key: { equals: key, mode: "insensitive" } }] }, orderBy: { updatedAt: "desc" } }))[0] ?? null)
      : null;
    const memory = await tx.nodeMemory.create({
      data: { id: randomUUID(), userId: node.userId, nodeId: holder(node, scope), content: input.content.trim(), key, scope, scopeId, pinned: input.pinned ?? current?.pinned ?? false, createdAt: now, updatedAt: now },
    });
    if (current && !(await supersede(tx, current, memory.id, now, {}))) throw new MemoryRefused("That memory changed meanwhile; read it again.", 409);
    const archived = await archiveBeyondLimit(tx, capOf(node, scope), now, [memory.id]);
    return { memory: await reread(tx, memory), replaced: current, archived };
  });
}

/**
 * The owner edits a memory in Node: new words make a new revision that replaces it (the owner's edit wins,
 * pinned or not); a key, scope, pin or archive change applies in place. A replaced revision cannot be edited.
 */
export async function editAsOwner(prisma: PrismaClient, node: Owner, id: string, input: OwnerMemory): Promise<NodeMemory> {
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const row = await tx.nodeMemory.findFirst({ where: { AND: [{ id }, onPage(node)] } });
    if (!row) throw new MemoryRefused("That memory is not available.", 404);
    if (row.supersededById) throw new MemoryRefused("A newer revision replaced this memory: edit that one.", 409);
    const key = input.key === undefined ? row.key : cleanKey(input.key);
    const scope = input.scope ?? (row.scope as MemoryScope);
    const scopeId = scope === "room" || scope === "project" ? (input.scopeId !== undefined ? input.scopeId : row.scope === scope ? row.scopeId : null) : null;
    // An owner-wide memory is nobody's node's; one moved off it becomes this node's.
    const nodeId = scope === "owner" ? null : scope === row.scope && row.nodeId ? row.nodeId : node.id;
    const pinned = input.pinned ?? row.pinned;
    const archivedAt = input.archived === undefined ? row.archivedAt : input.archived ? (row.archivedAt ?? now) : null;
    // Restored by the owner: used now, so it is not the next one archived.
    const lastUsedAt = input.archived === false && row.archivedAt ? now : row.lastUsedAt;
    const content = input.content?.trim();
    let saved: NodeMemory;
    if (content && content !== row.content) {
      saved = await tx.nodeMemory.create({
        data: { id: randomUUID(), userId: node.userId, nodeId, content, key, scope, scopeId, pinned, archivedAt, lastUsedAt, createdAt: now, updatedAt: now },
      });
      if (!(await supersede(tx, row, saved.id, now, {}))) throw new MemoryRefused("That memory changed meanwhile; read it again.", 409);
    } else {
      saved = await tx.nodeMemory.update({ where: { id: row.id }, data: { nodeId, key, scope, scopeId, pinned, archivedAt, lastUsedAt, updatedAt: now } });
    }
    await archiveBeyondLimit(tx, capOf(node, scope), now, [saved.id]);
    return reread(tx, saved);
  });
}

/** Deletes a memory of this node's page with its earlier revisions; false when it is not there. */
export async function forgetMemory(prisma: PrismaClient, node: Owner, id: string): Promise<boolean> {
  const row = await prisma.nodeMemory.findFirst({ where: { AND: [{ id }, onPage(node)] }, select: { id: true } });
  if (!row) return false;
  const ids = new Set([row.id]);
  let frontier = [row.id];
  // Revisions link old to new, so the history is found by walking back; a chain is short.
  for (let step = 0; frontier.length && step < 100; step += 1) {
    const older = await prisma.nodeMemory.findMany({ where: { supersededById: { in: frontier }, userId: node.userId }, select: { id: true } });
    frontier = older.map((item) => item.id).filter((item) => !ids.has(item));
    for (const item of frontier) ids.add(item);
  }
  await prisma.nodeMemory.deleteMany({ where: { id: { in: [...ids] }, userId: node.userId } });
  return true;
}

export type MemoryView = {
  id: string;
  content: string;
  key: string | null;
  scope: string;
  scopeId: string | null;
  /** The room's or the project's title, for a room or project memory. */
  scopeTitle: string | null;
  /** About the owner, read by all their nodes and listed on each node's page. */
  ownerWide: boolean;
  pinned: boolean;
  archived: boolean;
  archivedAt: string | null;
  /** The revision that replaced it (listed only with `history`). */
  supersededById: string | null;
  /** Who wrote it: a node (from its owner's words) or the owner in Node. */
  source: "node" | "owner";
  /** The node that wrote it, when a node did (it may have been deleted since). */
  authorNodeId: string | null;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
};

/**
 * The owner's view of a node's memories and their owner-wide ones: live ones first (pinned, then newest), then
 * archived; with `history`, replaced revisions too.
 */
export async function listMemories(prisma: PrismaClient, node: Owner, options: { history?: boolean } = {}): Promise<MemoryView[]> {
  const rows = await prisma.nodeMemory.findMany({
    where: { AND: [onPage(node), options.history ? {} : { supersededById: null }] },
    orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { pinned: "desc" }, { updatedAt: "desc" }],
  });
  const titles = await scopeTitles(prisma, node, rows);
  return rows.map((row) => memoryView(row, titles));
}

/** The titles of the rooms and projects these memories are scoped to, by id. */
export async function scopeTitles(prisma: PrismaClient, node: Owner, rows: readonly Pick<NodeMemory, "scope" | "scopeId">[]): Promise<Map<string, string>> {
  const rooms = [...new Set(rows.filter((row) => row.scope === "room" && row.scopeId).map((row) => row.scopeId!))];
  const projects = [...new Set(rows.filter((row) => row.scope === "project" && row.scopeId).map((row) => row.scopeId!))];
  const [roomRows, projectRows] = await Promise.all([
    rooms.length ? prisma.nodeRoom.findMany({ where: { id: { in: rooms } }, select: { id: true, title: true } }) : [],
    projects.length ? prisma.project.findMany({ where: { id: { in: projects }, userId: node.userId }, select: { id: true, name: true } }) : [],
  ]);
  return new Map<string, string>([...roomRows.map((row) => [row.id, row.title] as const), ...projectRows.map((row) => [row.id, row.name] as const)]);
}

export function memoryView(row: NodeMemory, titles: ReadonlyMap<string, string> = new Map()): MemoryView {
  return {
    id: row.id,
    content: row.content,
    key: row.key,
    scope: row.scope,
    scopeId: row.scopeId,
    scopeTitle: row.scopeId ? (titles.get(row.scopeId) ?? null) : null,
    ownerWide: row.scope === "owner",
    pinned: row.pinned,
    archived: Boolean(row.archivedAt),
    archivedAt: row.archivedAt?.toISOString() ?? null,
    supersededById: row.supersededById,
    source: row.turnId ? "node" : "owner",
    authorNodeId: row.authorNodeId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  };
}

/** One memory given to the model and why: the turn's record keeps these (node/instructions.ts `selected`). */
export type SelectedMemory = { id: string; scope: string; key: string | null; pinned: boolean; rank: number; why: "pinned" | "owner" | "relevant" | "recent" };

/** One memory as the node reads it: its words, the key it can replace it by, and where it applies. */
export function memoryLine(row: Pick<NodeMemory, "content" | "key" | "pinned" | "scope">): string {
  const notes = [row.key ? `key “${row.key}”` : "", row.pinned ? "pinned" : "", row.scope === "room" ? "this conversation" : row.scope === "project" ? "this project" : ""].filter(Boolean);
  return `${row.content.replace(/\s+/g, " ").trim()}${notes.length ? ` (${notes.join(", ")})` : ""}`;
}

const newest = (unit: readonly NodeMemory[]) => Math.max(...unit.map((row) => row.updatedAt.getTime()));

/** The memories as units: a long note's parts (same base key, scope and holder) together in their order, every other memory alone. */
function memoryUnits(rows: readonly NodeMemory[]): NodeMemory[][] {
  const families = new Map<string, NodeMemory[]>();
  const units: NodeMemory[][] = [];
  for (const row of rows) {
    const base = partBase(row.key);
    if (!base) {
      units.push([row]);
      continue;
    }
    const family = `${row.scope}|${row.scopeId ?? row.nodeId ?? ""}|${base.toLowerCase()}`;
    const members = families.get(family);
    if (members) members.push(row);
    else {
      const fresh = [row];
      families.set(family, fresh);
      units.push(fresh);
    }
  }
  const index = (row: NodeMemory) => Number(/\((\d+)\/\d+\)$/.exec(row.key ?? "")?.[1] ?? 0);
  for (const members of families.values()) members.sort((a, b) => index(a) - index(b));
  return units;
}

/** Full-text ranks of the memories a turn can read, for its words; only those that match. */
async function ranks(prisma: PrismaClient, node: Owner, roomId: string | null, projectId: string | null, query: string): Promise<Map<string, number>> {
  const rows = await prisma.$queryRaw<Array<{ id: string; rank: number }>>(Prisma.sql`
    SELECT m.id, ts_rank(m.doc, q.query, 1)::float8 AS rank
    FROM (
      SELECT id, setweight(to_tsvector('simple', coalesce(key, '')), 'A') || setweight(to_tsvector('simple', content), 'B') AS doc
      FROM node_memories
      WHERE user_id = ${node.userId} AND superseded_by_id IS NULL AND archived_at IS NULL
        AND (scope = 'owner' OR (scope = 'node' AND node_id = ${node.id}) OR (scope = 'room' AND scope_id = ${roomId}) OR (scope = 'project' AND scope_id = ${projectId}))
    ) m, (SELECT to_tsquery('simple', ${query}) AS query) q
    WHERE m.doc @@ q.query`);
  return new Map(rows.map((row) => [row.id, Number(row.rank) || 0]));
}

export type TurnMemories = { lines: string[]; selected: SelectedMemory[]; left: number };

/** The memories a turn is given (see the file's comment), each marked used. */
export async function memoriesForTurn(
  prisma: PrismaClient,
  input: { node: Owner; roomId: string | null; projectId: string | null; words: string; config: MemoryConfig; terms?: { max: number; prefixFrom: number }; now?: Date },
): Promise<TurnMemories> {
  const now = input.now ?? new Date();
  const rows = await prisma.nodeMemory.findMany({ where: { AND: [visibleTo(input.node, input.roomId, input.projectId), { supersededById: null, archivedAt: null }] }, orderBy: { updatedAt: "desc" }, take: 2_000 });
  if (!rows.length) return { lines: [], selected: [], left: 0 };
  const chosen: Array<{ row: NodeMemory; line: string; rank: number; why: SelectedMemory["why"] }> = [];
  // A long note's parts are one unit: given together, in order, or not at all.
  const units = memoryUnits(rows);
  let bytes = 0;
  const always = units.filter((unit) => unit.some((row) => row.pinned || row.scope === "owner")).sort((a, b) => Number(b.some((row) => row.pinned)) - Number(a.some((row) => row.pinned)) || newest(b) - newest(a));
  for (const unit of always) {
    const lines = unit.map(memoryLine);
    const size = lines.reduce((sum, line) => sum + Buffer.byteLength(line, "utf8") + 1, 0);
    if (bytes + size > input.config.alwaysBytes) continue;
    unit.forEach((row, index) => chosen.push({ row, line: lines[index]!, rank: 0, why: row.pinned ? "pinned" : "owner" }));
    bytes += size;
  }
  const query = tsQuery(queryTerms(input.words, input.terms?.max ?? 16), input.terms?.prefixFrom ?? 6);
  const found = query ? await ranks(prisma, input.node, input.roomId, input.projectId, query) : new Map<string, number>();
  const best = Math.max(0, ...found.values());
  const taken = new Set(chosen.map((item) => item.row.id));
  const rest = units
    .filter((unit) => !unit.some((row) => taken.has(row.id)))
    .map((unit) => ({ unit, rank: Math.max(...unit.map((row) => found.get(row.id) ?? 0)) }))
    .filter((item) => input.config.minRank <= 0 || (best > 0 && item.rank / best >= input.config.minRank))
    .sort((a, b) => b.rank - a.rank || newest(b.unit) - newest(a.unit));
  const budget = input.config.budgetTokens * 4;
  // Each line goes in as "- <memory>" and a line break.
  let chars = chosen.reduce((sum, item) => sum + item.line.length + 3, 0);
  for (const item of rest) {
    const lines = item.unit.map(memoryLine);
    const size = lines.reduce((sum, line) => sum + line.length + 3, 0);
    if (chars + size > budget) continue;
    item.unit.forEach((row, index) => chosen.push({ row, line: lines[index]!, rank: item.rank, why: item.rank > 0 ? "relevant" : "recent" }));
    chars += size;
  }
  if (chosen.length) await prisma.nodeMemory.updateMany({ where: { id: { in: chosen.map((item) => item.row.id) } }, data: { lastUsedAt: now } });
  return {
    lines: chosen.map((item) => item.line),
    selected: chosen.map((item) => ({ id: item.row.id, scope: item.row.scope, key: item.row.key, pinned: item.row.pinned, rank: Math.round(item.rank * 10_000) / 10_000, why: item.why })),
    left: rows.length - chosen.length,
  };
}

/** `text` in parts of at most `max` characters: whole paragraphs together, else sentences, else words. */
export function splitMemory(text: string, max = MEMORY_CHARS): string[] {
  const pieces: string[] = [];
  const pack = (units: string[], joiner: string, smaller?: (unit: string) => string[]) => {
    const out: string[] = [];
    let current = "";
    for (const unit of units) {
      if (unit.length > max) {
        if (current) out.push(current);
        current = "";
        out.push(...(smaller ? smaller(unit) : [unit.slice(0, max), ...splitMemory(unit.slice(max), max)]));
        continue;
      }
      if (!current) current = unit;
      else if (current.length + joiner.length + unit.length <= max) current += joiner + unit;
      else {
        out.push(current);
        current = unit;
      }
    }
    if (current) out.push(current);
    return out;
  };
  const words = (sentence: string) => pack(sentence.split(/\s+/).filter(Boolean), " ");
  const sentences = (paragraph: string) => pack(paragraph.split(/(?<=[.!?;:])\s+/).filter(Boolean), " ", words);
  pieces.push(...pack(text.trim().split(/\n{2,}/).map((part) => part.trim()).filter(Boolean), "\n\n", sentences));
  return pieces;
}

const PART = / \(\d+\/\d+\)$/;
const partKey = (base: string, index: number, count: number) => `${base} (${index}/${count})`;

/** A key for a long note saved without one: its first words. */
const keyFromWords = (text: string) => text.replace(/\s+/g, " ").trim().split(" ").slice(0, 6).join(" ").replace(/[.,;:!?]+$/, "");

/** The base of a part's key ("build workflow" of "build workflow (2/3)"), or null for a key that is no part. */
const partBase = (key: string | null) => (key && PART.test(key) ? key.replace(PART, "") : null);

/**
 * Replaces, with `next`, the node's own earlier memories of a long note in the scope `next` was written to: the
 * parts of `base` (and, for a note now in parts, its plain key), never another scope's, another node's or the
 * owner's own. A pinned one, or one the owner changed since the turn began, refuses the whole save.
 */
async function replaceParts(tx: Prisma.TransactionClient, node: Owner, base: string, next: NodeMemory, keep: readonly string[], since: Date, now: Date, plainToo: boolean): Promise<number> {
  const rows = await tx.nodeMemory.findMany({
    where: {
      userId: node.userId,
      scope: next.scope,
      ...(next.scope === "node" ? { nodeId: node.id } : next.scope === "owner" ? {} : { scopeId: next.scopeId }),
      authorNodeId: node.id,
      supersededById: null,
      archivedAt: null,
      key: { startsWith: base, mode: "insensitive" },
    },
  });
  const lower = base.toLowerCase();
  const stale = rows.filter((row) => !keep.includes(row.id) && (partBase(row.key)?.toLowerCase() === lower || (plainToo && row.key?.toLowerCase() === lower)));
  for (const row of stale) {
    if (row.pinned) throw new MemoryRefused(`Your owner pinned this memory: “${row.content}”. Only they can change it.`, 409, "Tell your owner what you would change instead.");
    if (!row.turnId && row.updatedAt > since) throw new MemoryRefused(`Your owner changed this memory themselves a moment ago: “${row.content}”. Their version stands.`, 409, "Tell your owner if you think it should change.");
  }
  for (const row of stale) if (!(await supersede(tx, row, next.id, now, { pinned: false }))) throw new MemoryRefused(CHANGED, 409, "Read your memories again on your next turn.");
  return stale.length;
}

/**
 * `node_remember` for a note of any length up to `MEMORY_INPUT_CHARS`, in one transaction: one memory up to
 * `MEMORY_CHARS`, else numbered parts under one key (see the file's comment). The note's earlier parts in that
 * scope are replaced; nothing is written if any of it is refused.
 */
export async function rememberLong(prisma: PrismaClient, input: NodeRemember): Promise<{ memories: Remembered[]; retired: number }> {
  const content = input.content.trim();
  const now = input.now ?? new Date();
  const given = cleanKey(input.key);
  if (content.length <= MEMORY_CHARS) {
    return prisma.$transaction(async (tx) => {
      const saved = await rememberIn(tx, { ...input, now });
      const retired = given && !PART.test(given) ? await replaceParts(tx, input.node, given, saved.memory, [saved.memory.id], input.since, now, false) : 0;
      return { memories: [saved], retired };
    });
  }
  const base = (given?.replace(PART, "") ?? keyFromWords(content)).slice(0, KEY_CHARS - 10).trim();
  const chunks = splitMemory(content);
  return prisma.$transaction(async (tx) => {
    const memories: Remembered[] = [];
    for (const [index, chunk] of chunks.entries()) memories.push(await rememberIn(tx, { ...input, content: chunk, key: partKey(base, index + 1, chunks.length), now }));
    const retired = await replaceParts(tx, input.node, base, memories[0]!.memory, memories.map((saved) => saved.memory.id), input.since, now, true);
    return { memories, retired };
  });
}
