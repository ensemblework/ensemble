/**
 * `skills.changed` on the owner's computers' event streams (docs/25 §4.2) when what a space's skills
 * manifest holds changes: each computer then asks for the manifest again, one conditional request
 * (docs/26 §3.1). Changes to one space within a few seconds become one event. Called after the change
 * is committed: the skill routes, Trash, Undo and redo, an assistant or editor tool that changed a skill,
 * the miner, the find-skill switch, the Skills module (`setOwnModule`, a marketplace desk), and making,
 * renaming or deleting a space.
 */
import { SKILLS_CHANGED_EVENT } from "../remote/contract.js";

const WAIT_MS = 3_000;

const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; accountId?: string }>();

async function send(spaceId: string, accountId?: string): Promise<void> {
  // Loaded when a change is sent, so settings and the routes that call this stay light to import.
  const [{ prisma }, { publishDeviceFrame }] = await Promise.all([import("../lib/prisma.js"), import("../devices/revoke-notify.js")]);
  let account = accountId;
  if (!account) {
    const space = await prisma.user.findUnique({ where: { id: spaceId }, select: { id: true, ownerId: true } });
    if (!space) return;
    account = space.ownerId ?? space.id;
  }
  const devices = await prisma.device.findMany({ where: { userId: account, revokedAt: null }, select: { id: true } });
  for (const device of devices) publishDeviceFrame(device.id, SKILLS_CHANGED_EVENT, { spaceId });
}

/**
 * The skills of this space changed: tell the owner's computers, once for changes close together. A space
 * being deleted names its account, which can no longer be read from it.
 */
export function notifySkillsChanged(spaceId: string | null | undefined, accountId?: string): void {
  if (!spaceId) return;
  const waiting = pending.get(spaceId);
  if (waiting) {
    waiting.accountId ??= accountId;
    return;
  }
  const timer = setTimeout(() => {
    const row = pending.get(spaceId);
    pending.delete(spaceId);
    void send(spaceId, row?.accountId).catch(() => undefined);
  }, WAIT_MS);
  timer.unref?.();
  pending.set(spaceId, { timer, accountId });
}

/** After an assistant or editor tool committed: when it changed a skill (`invalidate`), tell the computers. */
export function notifySkillsChangedBy(spaceId: string, result: { invalidate?: readonly string[] } | null | undefined): void {
  if (result?.invalidate?.some((key) => key === "skill" || key === "skills")) notifySkillsChanged(spaceId);
}

/** Sends what is waiting now (tests, and shutdown). */
export async function flushSkillsChanged(): Promise<void> {
  const waiting = [...pending.entries()];
  pending.clear();
  for (const [spaceId, row] of waiting) {
    clearTimeout(row.timer);
    await send(spaceId, row.accountId).catch(() => undefined);
  }
}
