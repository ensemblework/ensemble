/**
 * Whether find-skill may load a skill by itself (docs/CONTEXT_BRIDGE.md §5.6): never one its own front matter
 * marks manual-only (`manualOnlyIn`), whatever its source, nor one its GitHub source marks so
 * (`SkillSource.manualOnly`, which covers the source's `agents/openai.yaml` too). Kept in `skills.manual_only`: a
 * trigger sets it for a body without front matter (skills/triggers.ts) and leaves it unknown for one with front
 * matter, which the first reader that needs it works out here from the start of the body, and keeps.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { MANUAL_ONLY_HEAD, manualOnlyIn } from "@ensemble/skill-library/skill-md";
import { SkillSource } from "@ensemble/shared-types";

/** The start of a body whose flag is still unknown, enough for `manualOnlyIn`: read with `left`, so a long body is not read whole. */
export const UNKNOWN_MANUAL_HEAD = Prisma.sql`CASE WHEN manual_only IS NULL THEN left(body, ${MANUAL_ONLY_HEAD + 1}::int) END`;

export function manualOnlyOf(source: SkillSource | undefined, head: string | null): boolean {
  return (source?.kind === "github" && source.manualOnly === true) || (head !== null && manualOnlyIn(head));
}

const sourceOf = (value: unknown): SkillSource | undefined => {
  const parsed = value ? SkillSource.safeParse(value) : null;
  return parsed?.success ? parsed.data : undefined;
};

/** A skill row as a reader of the flag has it: `head` is `UNKNOWN_MANUAL_HEAD`, `sha256` the stored hash its text had. */
export type ManualOnlyRow = { id: string; manualOnly: boolean | null; head: string | null; source: unknown; sha256: string };

/**
 * Each row's flag: the stored one, else worked out from its `head` and kept, while its text and source are still
 * the ones read (a write in between leaves it unknown for the next reader).
 */
export async function resolveManualOnly(db: Pick<PrismaClient, "$executeRaw">, rows: readonly ManualOnlyRow[]): Promise<Map<string, boolean>> {
  const flags = new Map<string, boolean>();
  await Promise.all(
    rows.map(async (row) => {
      if (row.manualOnly !== null) return void flags.set(row.id, row.manualOnly);
      const value = manualOnlyOf(sourceOf(row.source), row.head);
      flags.set(row.id, value);
      const source = row.source === null || row.source === undefined ? null : JSON.stringify(row.source);
      await db.$executeRaw`UPDATE skills SET manual_only = ${value}
        WHERE id = ${row.id} AND manual_only IS NULL AND body_sha256 = ${row.sha256} AND source IS NOT DISTINCT FROM ${source}::jsonb`.catch(() => 0);
    }),
  );
  return flags;
}

/**
 * A GitHub source after a person edited the skill's text: `manualOnly` follows the new text, and stays when the
 * source may say it too (its files have `agents/openai.yaml`) or the old text did not say it. Null when the source
 * stays as it is.
 */
export function sourceAfterEdit(source: unknown, before: string, after: string): Prisma.InputJsonObject | null {
  if (!source || typeof source !== "object" || (source as { kind?: unknown }).kind !== "github") return null;
  const { manualOnly, ...rest } = source as Record<string, Prisma.InputJsonValue> & { manualOnly?: unknown };
  const files = Array.isArray(rest.files) ? (rest.files as Array<{ path?: unknown }>) : [];
  const policy = files.some((file) => file?.path === "agents/openai.yaml");
  const was = manualOnly === true;
  const now = manualOnlyIn(after) || (was && (policy || !manualOnlyIn(before)));
  if (now === was) return null;
  return now ? { ...rest, manualOnly: true } : rest;
}
