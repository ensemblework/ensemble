/**
 * How often find-skill and runs used a skill on the person's computers (docs/04 §2.4). Each computer keeps its
 * own counts in its copy of the skills (`usage.json`) and reports them after a sync, with the device token or an
 * editor key (`POST /api/devices/self/skills/usage`, `POST /api/bridge/skills/usage`). A report holds the
 * computer's whole counts, so it replaces that computer's rows: sending it twice counts nothing twice. The Skills
 * page sums them per skill (`computerUses` on a skill and its list row).
 */
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

type Db = Pick<PrismaClient, "skill" | "skillUse" | "$transaction">;

/** At most this many skills in one report; a computer with more sends the most recently used. */
export const USES_REPORT_MAX = 500;

export const UsesReport = z.object({
  /** The copy's own id (`usage-report.json`): a random id, the same for the device runtime and `ensemble mcp` there. */
  computer: z.string().trim().regex(/^[A-Za-z0-9_-]{8,64}$/),
  uses: z.array(z.object({
    id: z.string().uuid(),
    count: z.number().int().min(0).max(10_000_000),
    lastAt: z.string().datetime({ offset: true }),
  })).max(USES_REPORT_MAX),
});
export type UsesReport = z.infer<typeof UsesReport>;

/** What the Skills page shows for a skill: uses on every computer that reported, and the latest. */
export type ComputerUses = { count: number; lastAt: string; computers: number };

/**
 * Stores one computer's counts for the skills it reports that are in `spaceIds` (the credential's spaces with
 * Skills on). Skills it does not name keep their rows: a skill dropped from its copy still counts what it was used.
 * A `lastAt` in the future is taken as now. Answers how many rows changed.
 */
export async function recordComputerUses(db: Db, spaceIds: readonly string[], report: UsesReport, now = new Date()): Promise<{ saved: number }> {
  if (!spaceIds.length || !report.uses.length) return { saved: 0 };
  const byId = new Map(report.uses.map((use) => [use.id, use]));
  const known = await db.skill.findMany({ where: { id: { in: [...byId.keys()] }, userId: { in: [...spaceIds] }, deletedAt: null }, select: { id: true } });
  if (!known.length) return { saved: 0 };
  const held = new Map(
    (await db.skillUse.findMany({ where: { computer: report.computer, skillId: { in: known.map((row) => row.id) } }, select: { skillId: true, count: true, lastAt: true } }))
      .map((row) => [row.skillId, row]),
  );
  const writes = [];
  for (const { id } of known) {
    const use = byId.get(id)!;
    const lastAt = new Date(Math.min(Date.parse(use.lastAt), now.getTime()));
    const before = held.get(id);
    if (before && before.count === use.count && before.lastAt.getTime() === lastAt.getTime()) continue;
    writes.push(db.skillUse.upsert({
      where: { skillId_computer: { skillId: id, computer: report.computer } },
      create: { skillId: id, computer: report.computer, count: use.count, lastAt },
      update: { count: use.count, lastAt },
    }));
  }
  if (writes.length) await db.$transaction(writes);
  return { saved: writes.length };
}

/** Per skill, its uses summed over the computers that reported them; a skill with none is absent. */
export async function computerUsesOf(db: Pick<PrismaClient, "skillUse">, skillIds: readonly string[]): Promise<Map<string, ComputerUses>> {
  const out = new Map<string, ComputerUses>();
  if (!skillIds.length) return out;
  const rows = await db.skillUse.groupBy({ by: ["skillId"], where: { skillId: { in: [...skillIds] }, count: { gt: 0 } }, _sum: { count: true }, _max: { lastAt: true }, _count: { _all: true } });
  for (const row of rows) {
    if (!row._max.lastAt) continue;
    out.set(row.skillId, { count: row._sum.count ?? 0, lastAt: row._max.lastAt.toISOString(), computers: row._count._all });
  }
  return out;
}
