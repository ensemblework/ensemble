import type { PrismaClient, Prisma } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { accountIdOf, readCookie, SESSION_COOKIE, sha256 } from "./auth.js";
import { lockUserTransaction } from "./user-lock.js";

export const PLACE_HEADER = "x-ensemble-place";
export const PLACE_ACCOUNT_HEADER = "x-ensemble-place-account";
export const PLACE_SURFACE_HEADER = "x-ensemble-place-surface";
/**
 * How long a place stays occupied with no heartbeat. Three minutes covers a short sleep and a
 * background tab whose timers are clamped to about a minute, so those are not a new session.
 * A tab that actually went away still frees its slot. The same window id renews after this
 * without counting as another place.
 */
export const PLACE_LEASE_MS = 180_000;
/** Open places per pool: Ensemble's web and desktop windows share three; Ensemble Node is live in one window at a time. */
export const PLACE_LIMITS = { ensemble: 3, node: 1 } as const;
export const PlaceInput = z.object({
  id: z.string().uuid(),
  seq: z.number().int().min(1).max(2_147_483_647),
  surface: z.enum(["hub", "node", "desktop"]),
  accountId: z.string().min(1).max(256).optional(),
});
type Db = PrismaClient | Prisma.TransactionClient;
type PlaceSurface = z.infer<typeof PlaceInput>["surface"];

const poolOf = (surface: string): keyof typeof PLACE_LIMITS => surface === "node" ? "node" : "ensemble";
export const placeLimit = (surface: string): number => PLACE_LIMITS[poolOf(surface)];
const poolSurfaces = (surface: PlaceSurface) => surface === "node" ? ["node"] : ["hub", "desktop"];
const requestSurface = (request: FastifyRequest): PlaceSurface => request.headers[PLACE_SURFACE_HEADER] === undefined
  ? request.url.split("?")[0] === "/api/node/events" ? "node" : "hub"
  : PlaceInput.shape.surface.parse(request.headers[PLACE_SURFACE_HEADER]);
const streamPlace = (request: FastifyRequest) => request.url.split("?")[0] === "/api/node/events"
  ? z.object({ place: z.string().optional(), placeAccount: z.string().optional() }).parse(request.query)
  : null;

async function lockPlaceSession(tx: Prisma.TransactionClient, userId: string, sessionId: string) {
  // Session deletion cascades to places, so lock the session before a place row.
  const sessions = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM sessions WHERE id = ${sessionId} AND user_id = ${userId} AND expires_at > clock_timestamp() FOR KEY SHARE`;
  if (!sessions.length) throw Object.assign(new Error("Sign in to Ensemble first."), { statusCode: 401 });
}

export function placeSession(request: FastifyRequest): string {
  if (request.authVia !== "session") throw Object.assign(new Error("Open places need a browser sign-in."), { statusCode: 403 });
  return sha256(readCookie(request, SESSION_COOKIE) ?? "");
}

export function placeLabel(agent: string): string {
  const browser = /Edg\//.test(agent) ? "Edge" : /Firefox\//.test(agent) ? "Firefox" : /Chrome\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "Browser";
  const computer = /Android/.test(agent) ? "Android" : /iPhone|iPad/.test(agent) ? "iOS" : /Windows/.test(agent) ? "Windows" : /Macintosh|Mac OS/.test(agent) ? "Mac" : /Linux/.test(agent) ? "Linux" : "this computer";
  return `${browser} on ${computer}`;
}

export async function activePlaces(db: Db, userId: string, surface: PlaceSurface = "hub", now = new Date()) {
  return db.activePlace.findMany({
    where: { userId, surface: { in: poolSurfaces(surface) }, released: false, revoked: false, lastSeen: { gt: new Date(now.getTime() - PLACE_LEASE_MS) }, session: { expiresAt: { gt: now } } },
    orderBy: [{ lastSeen: "asc" }, { windowId: "asc" }],
    select: { windowId: true, surface: true, label: true, lastSeen: true },
  });
}

export async function heartbeatPlace(db: PrismaClient, request: FastifyRequest, input: z.infer<typeof PlaceInput>, replace?: string | "oldest") {
  const userId = accountIdOf(request);
  const sessionId = placeSession(request);
  if (input.accountId && input.accountId !== userId) return { allowed: false, code: "PLACE_ACCOUNT_CHANGED", accountId: userId, places: [] };
  return db.$transaction(async (tx) => {
    await lockUserTransaction(tx, userId);
    await lockPlaceSession(tx, userId, sessionId);
    const now = new Date();
    const key = { userId, windowId: input.id };
    const existing = await tx.activePlace.findUnique({ where: { userId_windowId: key } });
    const places = await activePlaces(tx, userId, input.surface, now);
    if (existing && poolOf(existing.surface) !== poolOf(input.surface)) return { allowed: false, code: "PLACE_SURFACE_CHANGED", places };
    const held = places.some((place) => place.windowId === input.id);
    if (existing && input.seq <= existing.seq) {
      return { allowed: held, code: existing.revoked ? "PLACE_REPLACED" : "PLACE_EXPIRED", places };
    }
    const limit = placeLimit(input.surface);
    if (replace !== undefined) {
      if (replace !== "oldest" && replace !== input.id) {
        const candidate = await tx.activePlace.findUnique({ where: { userId_windowId: { userId, windowId: replace } } });
        if (candidate && poolOf(candidate.surface) !== poolOf(input.surface)) return { allowed: false, code: "PLACE_WRONG_SURFACE", places };
      }
      // The named place first, then the least recently heard, until this one fits: a pool can hold more live places
      // than its limit (a lower limit deployed while they were open), and one replacement must still let this window in.
      const live = places.filter((place) => place.windowId !== input.id).map((place) => place.windowId);
      const named = replace === "oldest" || replace === input.id ? [] : [replace];
      const targets = [...named, ...live.filter((id) => !named.includes(id))].slice(0, Math.max(1, live.length - limit + 1, named.length));
      if (targets.length) await tx.activePlace.updateMany({ where: { userId, windowId: { in: targets }, surface: { in: poolSurfaces(input.surface) }, revoked: false }, data: { revoked: true } });
    } else if (existing?.revoked) {
      return { allowed: false, code: "PLACE_REPLACED", places };
    }
    const others = (await activePlaces(tx, userId, input.surface, now)).filter((place) => place.windowId !== input.id);
    // This window's own row is one place even when its lease has lapsed: only other live places count, so coming
    // back does not add a second row. A place already live keeps its slot unless `limit` live places rank before it
    // (by window id: stable, so the same ones keep theirs on every heartbeat). A new window needs a free slot.
    const ahead = held && replace === undefined ? others.filter((place) => place.windowId < input.id) : others;
    if (ahead.length >= limit) return { allowed: false, code: "PLACE_LIMIT", places: others };
    const label = placeLabel(String(request.headers["user-agent"] ?? ""));
    const data = { sessionId, surface: input.surface, label, lastSeen: now, seq: input.seq, released: false, revoked: false };
    await tx.activePlace.upsert({ where: { userId_windowId: key }, create: { ...key, ...data }, update: data });
    return { allowed: true, places: await activePlaces(tx, userId, input.surface, now) };
  });
}

export async function releasePlace(db: PrismaClient, request: FastifyRequest, input: z.infer<typeof PlaceInput>) {
  const userId = accountIdOf(request);
  const sessionId = placeSession(request);
  if (input.accountId && input.accountId !== userId) throw Object.assign(new Error("Your account changed. Open Ensemble again."), { statusCode: 409, code: "PLACE_ACCOUNT_CHANGED" });
  // Keep the sequence so a delayed heartbeat cannot bring a closed tab back.
  await db.$transaction(async (tx) => {
    await lockUserTransaction(tx, userId);
    await lockPlaceSession(tx, userId, sessionId);
    const key = { userId, windowId: input.id };
    const current = await tx.activePlace.findUnique({ where: { userId_windowId: key } });
    if (current && poolOf(current.surface) !== poolOf(input.surface)) throw Object.assign(new Error("Choose a place in this app."), { statusCode: 409, code: "PLACE_WRONG_SURFACE" });
    if (current && current.seq >= input.seq) return;
    await tx.activePlace.upsert({
      where: { userId_windowId: key },
      create: { ...key, sessionId, seq: input.seq, surface: input.surface, label: placeLabel(String(request.headers["user-agent"] ?? "")), lastSeen: new Date(), released: true },
      update: { released: true, seq: input.seq, sessionId },
    });
  });
}

const placeRefusal = (code: "PLACE_WRONG_SURFACE" | "PLACE_REPLACED" | "PLACE_EXPIRED" | "PLACE_LIMIT", places: Awaited<ReturnType<typeof activePlaces>>) => ({
  error: code === "PLACE_WRONG_SURFACE" ? "Choose a place in this app." : "Choose an open place to continue here.",
  code,
  places,
});

export async function checkPlace(db: PrismaClient, request: FastifyRequest) {
  const id = request.headers[PLACE_HEADER] ?? streamPlace(request)?.place;
  if (request.authVia !== "session" || id === undefined) return null;
  const userId = accountIdOf(request);
  const surface = requestSurface(request);
  const windowId = typeof id === "string" && z.string().uuid().safeParse(id).success ? id : null;
  const place = windowId ? await db.activePlace.findUnique({ where: { userId_windowId: { userId, windowId } } }) : null;
  if (place && poolOf(place.surface) !== poolOf(surface)) return placeRefusal("PLACE_WRONG_SURFACE", await activePlaces(db, userId, surface));
  if (place?.revoked) return placeRefusal("PLACE_REPLACED", await activePlaces(db, userId, surface));
  // A live lease needs no write. A lapsed one on this same window is still that place: renew it when the
  // other live places leave room, so a wake-up request is not mistaken for a session that has to choose.
  if (place && !place.released && place.lastSeen.getTime() > Date.now() - PLACE_LEASE_MS) return null;
  if (!place || place.released) return placeRefusal("PLACE_EXPIRED", await activePlaces(db, userId, surface));
  return db.$transaction(async (tx) => {
    await lockUserTransaction(tx, userId);
    const now = new Date();
    const current = await tx.activePlace.findUnique({ where: { userId_windowId: { userId, windowId: place.windowId } } });
    if (!current || current.released || poolOf(current.surface) !== poolOf(surface)) return placeRefusal("PLACE_EXPIRED", await activePlaces(tx, userId, surface, now));
    if (current.revoked) return placeRefusal("PLACE_REPLACED", await activePlaces(tx, userId, surface, now));
    if (current.lastSeen.getTime() > now.getTime() - PLACE_LEASE_MS) return null;
    const others = (await activePlaces(tx, userId, surface, now)).filter((row) => row.windowId !== current.windowId);
    if (others.length >= placeLimit(surface)) return placeRefusal("PLACE_LIMIT", others);
    await tx.activePlace.update({ where: { userId_windowId: { userId, windowId: current.windowId } }, data: { lastSeen: now } });
    return null;
  });
}

export function checkPlaceAccount(request: FastifyRequest) {
  const expected = request.headers[PLACE_ACCOUNT_HEADER] ?? streamPlace(request)?.placeAccount;
  if (request.authVia === "session" && expected !== undefined && expected !== accountIdOf(request)) {
    return { error: "Your account changed. Open Ensemble again.", code: "PLACE_ACCOUNT_CHANGED", places: [] };
  }
  return null;
}
