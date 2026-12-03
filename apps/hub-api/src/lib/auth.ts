/**
 * Accounts, sessions and personal API tokens.
 *
 * Browser requests carry an httpOnly session cookie. Editor hooks and the
 * Context Bridge carry `Authorization: Bearer ens_…`. agent-runtime carries
 * the internal token plus x-ensemble-user. ENSEMBLE_DEV_AUTH_BYPASS keeps the old
 * single-user localhost mode for scripts and tests.
 */
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { FastifyReply, FastifyRequest } from "fastify";
import { FULL_MODULE_SET } from "@ensemble/shared-types";
import { env } from "../config.js";
import { ensembleCookieName, normalizeCookieDomain } from "@ensemble/shared-types/cookie-site";
import { fullReach, knownTokenScope, TRANSFER_KEY_MS } from "../bridge/auth.js";
import { sessionCookieHeader, sessionCookieSecure } from "./cookie.js";
import { prisma } from "./prisma.js";
import { openableSpace, SPACE_COOKIE, spaceLabel } from "../spaces/store.js";
import { SHARE_KINDS, type Access, type ShareKind } from "../sharing/context.js";
import { LINK_HEADER, resolveLink, VISITOR_HEADER } from "../sharing/links.js";
import { anonymousVisitor, cleanVisitorId } from "../sharing/visitors.js";
import { colorFor } from "../sharing/presence.js";
import { displayName } from "../sharing/store.js";
import { oauthResource } from "../mcp-oauth/protocol.js";

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;

export const SESSION_COOKIE = ensembleCookieName("session", process.env.ENSEMBLE_COOKIE_NAMESPACE);
const SESSION_DAYS = 30;

export const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scryptAsync(password, salt, 64);
  return `scrypt:${salt.toString("base64")}:${derived.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (!stored?.startsWith("scrypt:")) return false;
  const [, salt, hash] = stored.split(":");
  const expected = Buffer.from(hash!, "base64");
  const derived = await scryptAsync(password, Buffer.from(salt!, "base64"), expected.length);
  return timingSafeEqual(derived, expected);
}

function desktopTokenMatches(authorization: string | undefined, secret: string | undefined): boolean {
  if (!authorization?.startsWith("Bearer ") || !secret) return false;
  const given = Buffer.from(authorization.slice("Bearer ".length));
  const expected = Buffer.from(secret);
  if (given.length !== expected.length || given.length === 0) return false;
  return timingSafeEqual(given, expected);
}

export function readCookie(request: FastifyRequest, name: string): string | null {
  const header = request.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) {
      try {
        return decodeURIComponent(rest.join("="));
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function appendCookie(reply: FastifyReply, header: string): void {
  const current = reply.getHeader("Set-Cookie");
  const cookies = typeof current === "string" ? [current] : Array.isArray(current) ? current : [];
  reply.header("Set-Cookie", [...cookies, header]);
}

function cookieSecure(request: FastifyRequest): boolean {
  return sessionCookieSecure({
    nodeEnv: process.env.NODE_ENV,
    protocol: request.protocol,
    forwardedProto: request.headers["x-forwarded-proto"],
  });
}

export async function startSession(reply: FastifyReply, userId: string, request: FastifyRequest): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { moduleSet: true, lastSpaceId: true } });
  const agent = request.headers["user-agent"];
  const userAgent = Array.isArray(agent) ? (agent[0] ?? "") : (agent ?? "");
  await prisma.session.create({
    data: {
      id: sha256(token),
      userId,
      userAgent: userAgent.slice(0, 200),
      expiresAt,
      modules: user?.moduleSet ?? FULL_MODULE_SET,
    },
  });
  appendCookie(reply, sessionCookieHeader(SESSION_COOKIE, token, SESSION_DAYS * 86_400, cookieSecure(request), sessionCookieDomain()));
  // A new sign-in reopens the space used last. Anything else (or a deleted space) is the account's own.
  const last = await openableSpace(prisma, userId, user?.lastSpaceId);
  appendCookie(reply, sessionCookieHeader(SPACE_COOKIE, last?.id ?? "", last ? 400 * 86_400 : 0, cookieSecure(request), sessionCookieDomain()));
}

function sessionCookieDomain(): string | null {
  return normalizeCookieDomain(process.env.ENSEMBLE_COOKIE_DOMAIN);
}

export async function endSession(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = readCookie(request, SESSION_COOKIE);
  if (token) await prisma.session.deleteMany({ where: { id: sha256(token) } });
  appendCookie(reply, sessionCookieHeader(SESSION_COOKIE, "", 0, cookieSecure(request), sessionCookieDomain()));
  appendCookie(reply, sessionCookieHeader(SPACE_COOKIE, "", 0, cookieSecure(request), sessionCookieDomain()));
}

export function newApiToken(): { token: string; hash: string; prefix: string } {
  const token = `ens_${randomBytes(24).toString("base64url")}`;
  return { token, hash: sha256(token), prefix: token.slice(0, 8) };
}

export type AuthVia = "session" | "token" | "internal" | "bypass" | "desktop" | "link" | "node";
export type TokenScope = "full" | "mobile" | "bridge" | "device" | "hooks" | "transfer";

/**
 * `userId` is whose data the request reads and writes: the active Ensemble space.
 * `accountId` is who signed in. They differ only inside a space other than the account's own.
 * For a `bridge`, `full` or `mobile` key, `tokenSpaceId` is the space it was made in (its default) and
 * `tokenAccountId` the account it may act for in that account's other spaces, when known.
 */
export type Identity = {
  userId: string;
  accountId?: string;
  via: AuthVia;
  tokenScope?: TokenScope;
  tokenId?: string;
  tokenCanWrite?: boolean;
  tokenCanUseApps?: boolean;
  /** Connected-app tools the key's app may not use: an OAuth app's grant, else the key's own (assistant/tool-policy.ts). */
  tokenToolsOff?: string[];
  tokenSpaceId?: string;
  tokenAccountId?: string;
  tokenOAuthGrantId?: string;
  tokenOAuthScopes?: string[];
  modules: string | null;
  access?: Access;
};

export const SHARE_HEADER = "x-ensemble-share";

/**
 * Ensemble Node's delegated identity: the internal token plus these headers is a request a node makes
 * for its owner (the account) in one space, with the owner's current access there. Server-side only.
 * A `bridge` or `full` key sends `x-ensemble-space` alone to act in another space its account owns.
 */
export const NODE_ACCOUNT_HEADER = "x-ensemble-node-account";
export const NODE_SPACE_HEADER = "x-ensemble-space";
export const NODE_HEADER = "x-ensemble-node";

/** Headers for a request node `nodeId` makes for its owner `accountId` in `spaceId` (node/spaces.ts). */
export function nodeRequestHeaders(input: { accountId: string; spaceId: string; nodeId: string }): Record<string, string> {
  return {
    "x-ensemble-internal": env.ENSEMBLE_INTERNAL_TOKEN,
    [NODE_ACCOUNT_HEADER]: input.accountId,
    [NODE_SPACE_HEADER]: input.spaceId,
    [NODE_HEADER]: input.nodeId,
  };
}

/** A space an account can open right now, and how: its owner, or a member with a role. */
export type OpenedSpace = { id: string; moduleSet: string | null; access: { kind: "owner" } | { kind: "member"; role: "viewer" | "editor"; ownerId: string } };

/**
 * What `accountId` may do in `spaceId` now, read from the database each time: owner of its own account
 * row or of a space row, a member through `space_members`, or nothing (null). Browser requests (the
 * space cookie), Ensemble Node's delegated requests and keys naming a space resolve it with this one function.
 */
export async function openedSpace(accountId: string, spaceId: string): Promise<OpenedSpace | null> {
  if (spaceId === accountId) {
    const own = await prisma.user.findUnique({ where: { id: accountId }, select: { moduleSet: true, ownerId: true } });
    return own && !own.ownerId ? { id: accountId, moduleSet: own.moduleSet, access: { kind: "owner" } } : null;
  }
  const space = await openableSpace(prisma, accountId, spaceId);
  if (!space) return null;
  return { id: space.id, moduleSet: space.moduleSet, access: space.member ? { kind: "member", role: space.member.role, ownerId: space.member.ownerId } : { kind: "owner" } };
}

/** The signed-in account. Falls back to userId where nothing set it (service calls, test apps). */
export function accountIdOf(request: { userId: string; accountId?: string }): string {
  return request.accountId ?? request.userId;
}

/** True when the signed-in person owns the open space (always, outside sharing). */
export function ownsOpenSpace(request: { access?: Access }): boolean {
  return !request.access || request.access.kind === "owner";
}

/** The space whose settings apply to you: the open one if it is yours, else your own account. */
export function settingsUserOf(request: { userId: string; accountId?: string; access?: Access }): string {
  return ownsOpenSpace(request) ? request.userId : accountIdOf(request);
}

/**
 * Browser sign-ins open the space named by the space cookie: one you own, or one shared with
 * you as a member. The share header opens a single item shared with you instead, and wins over
 * the cookie. Tokens and service calls never read either.
 */
function headerValue(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

async function inSpace(request: FastifyRequest, who: Identity): Promise<Identity> {
  const account = who.userId;
  // A public link opened while signed in: you, by name, on that one item. Your own link: your space.
  const token = headerValue(request, LINK_HEADER);
  if (token) {
    const link = await resolveLink(prisma, token);
    if (!link) return { ...who, accountId: account, access: { kind: "gone" } };
    const space = link.space;
    if (space.id === account || space.ownerId === account) return { ...who, userId: space.id, accountId: account, modules: space.moduleSet, access: { kind: "owner" } };
    const me = await prisma.user.findUnique({ where: { id: account }, select: { name: true, email: true } });
    return {
      ...who,
      userId: space.id,
      accountId: account,
      modules: space.moduleSet,
      access: {
        kind: "link",
        linkId: link.id,
        resource: link.kind,
        resourceId: link.resourceId,
        role: link.role,
        ownerId: link.ownerId,
        visitor: { id: account, name: me ? displayName(me.name, me.email) : "Someone", emoji: null, color: colorFor(account), signedIn: true },
      },
    };
  }
  const header = request.headers[SHARE_HEADER];
  const shareId = Array.isArray(header) ? header[0] : header;
  if (shareId) {
    const share = await prisma.share.findFirst({
      where: { id: shareId, recipientId: account },
      select: { id: true, kind: true, resourceId: true, role: true, space: { select: { id: true, moduleSet: true, ownerId: true } } },
    });
    if (!share || !(SHARE_KINDS as readonly string[]).includes(share.kind)) return { ...who, accountId: account, access: { kind: "gone" } };
    return {
      ...who,
      userId: share.space.id,
      accountId: account,
      modules: share.space.moduleSet,
      access: {
        kind: "share",
        shareId: share.id,
        resource: share.kind as ShareKind,
        resourceId: share.resourceId,
        role: share.role === "edit" ? "edit" : "view",
        ownerId: share.space.ownerId ?? share.space.id,
      },
    };
  }
  const cookie = readCookie(request, SPACE_COOKIE);
  const space = cookie && cookie !== account ? await openedSpace(account, cookie) : null;
  if (!space) return { ...who, accountId: account, access: { kind: "owner" } };
  return { ...who, userId: space.id, accountId: account, modules: space.moduleSet, access: space.access };
}

async function modulesForUser(userId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { moduleSet: true } });
  return user?.moduleSet ?? null;
}

/**
 * A node acting for its owner in one space (node/spaces.ts): the owner's account, the space as
 * `userId`, and the owner's current access there, checked on every request. It installs the same
 * scope a member's own request gets, so the route policy and the assistant's guest rules apply
 * unchanged, and it is never a browser: browser-only routes refuse it. A space the owner can no
 * longer open answers 404 everywhere; nothing falls back to another space.
 */
async function nodeIdentity(request: FastifyRequest, accountId: string): Promise<Identity | null> {
  const nodeId = headerValue(request, NODE_HEADER);
  const spaceId = headerValue(request, NODE_SPACE_HEADER) || accountId;
  if (!nodeId) return null;
  const [account, node] = await Promise.all([
    prisma.user.findUnique({ where: { id: accountId }, select: { ownerId: true, moduleSet: true } }),
    prisma.nodeAgent.findFirst({ where: { id: nodeId, userId: accountId }, select: { id: true } }),
  ]);
  if (!account || account.ownerId || !node) return null;
  const space = await openedSpace(accountId, spaceId);
  if (!space) return { userId: accountId, accountId, via: "node", modules: account.moduleSet, access: { kind: "gone" } };
  return { userId: space.id, accountId, via: "node", modules: space.moduleSet, access: { ...space.access, node: node.id } };
}

type KeyRow = { userId: string; accountId: string | null; user: { ownerId: string | null; name: string; spaceName: string | null } };

/**
 * The account a key acts for: the one that made it, else, with no account recorded, the key's own row
 * when that row is an account. Null keeps the key in its space; a space's owner is never taken as a
 * key's account, since that would hand a member's key the owner's spaces.
 */
export function keyAccount(row: Pick<KeyRow, "userId" | "accountId"> & { user: Pick<KeyRow["user"], "ownerId"> }): string | null {
  return row.accountId ?? (row.user.ownerId ? null : row.userId);
}

const spaceRefused = (message: string, statusCode: 403 | 404) => Object.assign(new Error(message), { statusCode });

/**
 * A `bridge`, `full` or `mobile` key acts in the space it was made in, or in another space its account owns,
 * named by `x-ensemble-space` (docs/CONTEXT_BRIDGE.md §4). A space shared with the account is
 * refused: the bridge's reads and actions act as a space's owner. Nothing falls back to another space.
 */
async function keyIdentity(request: FastifyRequest, base: Identity, row: KeyRow): Promise<Identity> {
  const account = keyAccount(row);
  const own: Identity = { ...base, tokenSpaceId: row.userId, ...(account ? { tokenAccountId: account } : {}) };
  const wanted = headerValue(request, NODE_SPACE_HEADER)?.trim();
  if (!wanted || wanted === row.userId) return own;
  if (!account) throw spaceRefused(`This key works only in “${spaceLabel(row.user)}”: make a new key in Ensemble to reach your other spaces.`, 404);
  const space = await openedSpace(account, wanted);
  if (!space) throw spaceRefused("This key's account cannot open that space.", 404);
  if (space.access.kind === "member") {
    const shared = await prisma.user.findUnique({ where: { id: space.id }, select: { name: true, spaceName: true, ownerId: true } });
    throw spaceRefused(`“${shared ? spaceLabel(shared) : "That space"}” is shared with you, and keys act only in your own spaces: work there in Ensemble.`, 403);
  }
  return { ...own, userId: space.id, accountId: account, modules: space.moduleSet, access: { kind: "owner" } };
}

export async function identify(request: FastifyRequest): Promise<Identity | null> {
  const internal = request.headers["x-ensemble-internal"];
  if (internal && internal === env.ENSEMBLE_INTERNAL_TOKEN) {
    const delegated = headerValue(request, NODE_ACCOUNT_HEADER);
    if (delegated !== undefined) return nodeIdentity(request, delegated);
    const user = request.headers["x-ensemble-user"];
    const userId = (Array.isArray(user) ? user[0] : user) || env.ENSEMBLE_DEV_USER_ID;
    return { userId, via: "internal", modules: await modulesForUser(userId) };
  }
  const authorization = request.headers.authorization;
  if (desktopTokenMatches(authorization, process.env.ENSEMBLE_DESKTOP_TOKEN)) {
    const userId = env.ENSEMBLE_DEV_USER_ID;
    return inSpace(request, { userId, via: "desktop", tokenScope: "full", modules: await modulesForUser(userId) });
  }
  if (authorization?.startsWith("Bearer ens_")) {
    const row = await prisma.apiToken.findUnique({
      where: { tokenHash: sha256(authorization.slice(7)) },
      include: {
        user: { select: { moduleSet: true, ownerId: true, name: true, spaceName: true } },
        oauthGrant: { select: { revokedAt: true, resource: true, accountId: true, userId: true, scopes: true, toolsOff: true } },
      },
    });
    if (!row || row.revokedAt || (row.expiresAt && row.expiresAt <= new Date())) return null;
    if (row.oauthGrantId) {
      const grant = row.oauthGrant;
      if (!grant || grant.revokedAt || grant.resource !== oauthResource() || row.scope !== "bridge" ||
        grant.accountId !== row.accountId || grant.userId !== row.userId ||
        (row.userId === row.accountId ? row.user.ownerId !== null : row.user.ownerId !== row.accountId) ||
        !row.oauthScopes.includes("ensemble:read") || row.oauthScopes.some(scope => !grant.scopes.includes(scope)) ||
        row.canWrite !== row.oauthScopes.includes("ensemble:write") || row.canUseApps !== row.oauthScopes.includes("ensemble:apps")) return null;
    }
    const tokenScope = knownTokenScope(row.scope);
    if (!tokenScope) return null;
    if (tokenScope === "transfer" && Date.now() - row.createdAt.getTime() > TRANSFER_KEY_MS) return null;
    const usedAt = new Date();
    void prisma.apiToken.update({
      where: { id: row.id },
      data: { lastUsedAt: usedAt, ...(row.oauthGrantId ? { oauthGrant: { update: { lastUsedAt: usedAt } } } : {}) },
    }).catch((error: unknown) => request.log?.warn({ err: error }, "could not record MCP key use"));
    const base: Identity = {
      userId: row.userId, via: "token", tokenScope, tokenId: row.id, tokenCanWrite: row.canWrite, tokenCanUseApps: row.canUseApps, modules: row.user.moduleSet,
      tokenToolsOff: (row.oauthGrantId ? row.oauthGrant?.toolsOff : row.toolsOff) ?? [],
      ...(row.oauthGrantId ? { accountId: row.accountId ?? row.userId, tokenOAuthGrantId: row.oauthGrantId, tokenOAuthScopes: row.oauthScopes } : {}),
    };
    return tokenScope === "bridge" || fullReach(tokenScope) ? keyIdentity(request, base, row) : base;
  }
  const cookie = readCookie(request, SESSION_COOKIE);
  if (cookie) {
    const session = await prisma.session.findUnique({ where: { id: sha256(cookie) } });
    if (session && session.expiresAt > new Date()) return inSpace(request, { userId: session.userId, via: "session", modules: session.modules });
  }
  if (env.ENSEMBLE_DEV_AUTH_BYPASS) return inSpace(request, { userId: env.ENSEMBLE_DEV_USER_ID, via: "bypass", modules: await modulesForUser(env.ENSEMBLE_DEV_USER_ID) });
  // No account: a public link is the only way in, as an anonymous visitor on that one item.
  const token = headerValue(request, LINK_HEADER);
  if (token) {
    const link = await resolveLink(prisma, token);
    if (!link) return null;
    const visitorId = cleanVisitorId(request.headers[VISITOR_HEADER]) ?? sha256(`${request.ip}|${request.headers["user-agent"] ?? ""}`).slice(0, 24);
    const visitor = anonymousVisitor(visitorId);
    return {
      userId: link.space.id,
      accountId: visitor.id,
      via: "link",
      modules: link.space.moduleSet,
      access: { kind: "link", linkId: link.id, resource: link.kind, resourceId: link.resourceId, role: link.role, ownerId: link.ownerId, visitor },
    };
  }
  return null;
}
