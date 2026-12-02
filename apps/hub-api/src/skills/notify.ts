/**
 * `skills.changed` on the owner's computers' event streams (docs/25 §4.1) when a space's skills change:
 * each computer then asks for the manifest again, one conditional request (docs/26 §3.1). Changes to one
 * space within a few seconds become one event. Callers: the skill routes, Trash and Undo for skills, the
 * miner, the settings switch, and the library's import and update.
 */
import { SKILLS_CHANGED_EVENT } from "../remote/contract.js";

const WAIT_MS = 3_000;

const pending = new Map<string, ReturnType<typeof setTimeout>>();

async function send(spaceId: string): Promise<void> {
  // Loaded when a change is sent, so settings and the routes that call this stay light to import.
  const [{ prisma }, { publishDeviceFrame }] = await Promise.all([import("../lib/prisma.js"), import("../devices/revoke-notify.js")]);
  const space = await prisma.user.findUnique({ where: { id: spaceId }, select: { id: true, ownerId: true } });
  if (!space) return;
  const account = space.ownerId ?? space.id;
  const devices = await prisma.device.findMany({ where: { userId: account, revokedAt: null }, select: { id: true } });
  for (const device of devices) publishDeviceFrame(device.id, SKILLS_CHANGED_EVENT, { spaceId });
}

/** The skills of this space changed: tell the owner's computers, once for changes close together. */
export function notifySkillsChanged(spaceId: string | null | undefined): void {
  if (!spaceId || pending.has(spaceId)) return;
  const timer = setTimeout(() => {
    pending.delete(spaceId);
    void send(spaceId).catch(() => undefined);
  }, WAIT_MS);
  timer.unref?.();
  pending.set(spaceId, timer);
}

/** Sends what is waiting now (tests, and shutdown). */
export async function flushSkillsChanged(): Promise<void> {
  const waiting = [...pending.entries()];
  pending.clear();
  for (const [spaceId, timer] of waiting) {
    clearTimeout(timer);
    await send(spaceId).catch(() => undefined);
  }
}
