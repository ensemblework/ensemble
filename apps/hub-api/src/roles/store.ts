/**
 * The rules a space's roles keep however a role arrives (created, restored from Trash, put back by Undo):
 * at most `ROLES_MAX` live roles, and one live lead role (the partial unique index `agent_roles_one_lead`
 * backs it).
 */
import type { Prisma } from "@prisma/client";
import { ROLES_MAX } from "@ensemble/shared-types";
import { lockUserTransaction } from "../lib/user-lock.js";

/** The person's order, the lead's role first. */
export const ROLE_ORDER = [{ leads: "desc" }, { position: "asc" }, { createdAt: "asc" }, { id: "asc" }] satisfies Prisma.AgentRoleOrderByWithRelationInput[];

export const ROLE_ROOM = `A space can have up to ${ROLES_MAX} roles. Delete one to make room.`;

/** Refused because the space has no room for another role (409). Undo keeps its entry, so it can run once there is room. */
export class RoleRoomError extends Error {
  readonly statusCode = 409;
  constructor() {
    super(ROLE_ROOM);
  }
}

/** A second lead role, refused by the `agent_roles_one_lead` index. */
export function leadClash(error: unknown): boolean {
  const known = error as { code?: string; meta?: { target?: unknown } };
  if (known.code !== "P2002") return false;
  const target = known.meta?.target;
  return Array.isArray(target) ? !target.includes("slug") : !String(target ?? "").includes("slug");
}

/**
 * What a role in Trash changes as it comes back live (Undo of its deletion): refused when the space has no
 * room; a lead role comes back plain while another role leads. Call it in the same transaction, before the
 * write that brings it back (the index refuses a second lead at once).
 */
export async function returningRole(tx: Prisma.TransactionClient, userId: string, id: string): Promise<{ leads?: false }> {
  await lockUserTransaction(tx, userId);
  const row = await tx.agentRole.findFirst({ where: { id, userId }, select: { leads: true, deletedAt: true } });
  if (!row?.deletedAt) return {};
  if ((await tx.agentRole.count({ where: { userId, deletedAt: null } })) >= ROLES_MAX) throw new RoleRoomError();
  const leader = row.leads ? await tx.agentRole.findFirst({ where: { userId, deletedAt: null, leads: true, id: { not: id } }, select: { id: true } }) : null;
  return leader ? { leads: false } : {};
}

/**
 * Brings roles back from Trash under the rules above. One role (`id`) that does not fit is refused. Every
 * role (no `id`) comes back in the person's order up to the limit, and the rest stay in Trash, so running it
 * again changes nothing until there is room. A lead role whose space leads with another comes back plain.
 * Answers how many came back and how many stayed in Trash.
 */
export async function restoreRoles(tx: Prisma.TransactionClient, userId: string, id?: string): Promise<{ restored: number; left: number }> {
  await lockUserTransaction(tx, userId);
  const rows = await tx.agentRole.findMany({ where: { userId, deletedAt: { not: null }, ...(id ? { id } : {}) }, orderBy: ROLE_ORDER, select: { id: true, leads: true } });
  if (!rows.length) return { restored: 0, left: 0 };
  const room = Math.max(0, ROLES_MAX - (await tx.agentRole.count({ where: { userId, deletedAt: null } })));
  if (id && room < rows.length) throw new RoleRoomError();
  const back = rows.slice(0, room);
  let leader = Boolean(await tx.agentRole.findFirst({ where: { userId, deletedAt: null, leads: true }, select: { id: true } }));
  for (const row of back) {
    const leads = row.leads && !leader;
    if (leads) leader = true;
    await tx.agentRole.update({ where: { id: row.id }, data: { deletedAt: null, ...(row.leads && !leads ? { leads: false } : {}) } });
  }
  return { restored: back.length, left: rows.length - back.length };
}
