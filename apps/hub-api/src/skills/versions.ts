import type { Prisma } from "@prisma/client";

/** Versions kept per skill, the current one included (docs/04 §1). */
export const KEEP_VERSIONS = 3;

/** Keeps the newest `KEEP_VERSIONS` versions. */
export async function trimVersions(tx: Prisma.TransactionClient, skillId: string): Promise<void> {
  const stale = await tx.skillVersion.findMany({ where: { skillId }, orderBy: { version: "desc" }, skip: KEEP_VERSIONS, select: { id: true } });
  if (stale.length) await tx.skillVersion.deleteMany({ where: { id: { in: stale.map((row) => row.id) } } });
}
