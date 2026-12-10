/**
 * The triggers that keep a skill's facts and its space's skills revision right for every writer (routes, the
 * miner, Trash and Undo, imports, seeds): migration `20261222100000_skills_manifest_revision` creates them, and
 * `ensureSkillTriggers` creates them again at start on a database made without migrations (`db push`, a
 * baseline in `scripts/migrate-deploy.mjs`), so its manifest ETag cannot stand still after an edit.
 */
import type { PrismaClient } from "@prisma/client";

type Db = Pick<PrismaClient, "$queryRawUnsafe" | "$executeRawUnsafe">;

/** The columns the skills manifest lists, compared by the revision trigger. */
const LISTED = ["body_sha256", "user_id", "slug", "name", "description", "scope", "version", "enabled", "provenance", "source", "license", "deleted_at"];

const FUNCTIONS = [
  `CREATE OR REPLACE FUNCTION "skills_body_facts"() RETURNS TRIGGER AS $$
BEGIN
  NEW."body_sha256" := encode(sha256(convert_to(NEW."body", 'UTF8')), 'hex');
  NEW."body_chars" := char_length(NEW."body");
  RETURN NEW;
END;
$$ LANGUAGE plpgsql`,
  `CREATE OR REPLACE FUNCTION "skills_manual_only"() RETURNS TRIGGER AS $$
BEGIN
  NEW."manual_only" := CASE WHEN left(NEW."body", 4) LIKE '---%' OR left(NEW."body", 4) LIKE chr(65279) || '---%' THEN NULL
    ELSE COALESCE(NEW."source"->>'kind' = 'github' AND NEW."source"->>'manualOnly' = 'true', false) END;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql`,
  `CREATE OR REPLACE FUNCTION "skills_bump_revisions"() RETURNS TRIGGER AS $$
DECLARE
  spaces TEXT[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT array_agg(DISTINCT "user_id") INTO spaces FROM "after_rows";
  ELSIF TG_OP = 'DELETE' THEN
    SELECT array_agg(DISTINCT "user_id") INTO spaces FROM "before_rows";
  ELSE
    SELECT array_agg(DISTINCT space) INTO spaces FROM (
      SELECT unnest(ARRAY[a."user_id", b."user_id"]) AS space
      FROM "after_rows" a JOIN "before_rows" b ON b."id" = a."id"
      WHERE (${LISTED.map((column) => `a."${column}"`).join(", ")})
        IS DISTINCT FROM (${LISTED.map((column) => `b."${column}"`).join(", ")})
    ) changed;
  END IF;
  IF spaces IS NOT NULL THEN
    INSERT INTO "skill_revisions" ("space_id", "revision")
    SELECT u."id", 1 FROM "users" u WHERE u."id" = ANY (spaces)
    ON CONFLICT ("space_id") DO UPDATE SET "revision" = "skill_revisions"."revision" + 1;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql`,
];

const TRIGGERS: Record<string, string> = {
  skills_body_facts: `CREATE TRIGGER "skills_body_facts"
BEFORE INSERT OR UPDATE OF "body", "body_sha256", "body_chars" ON "skills"
FOR EACH ROW EXECUTE FUNCTION "skills_body_facts"()`,
  skills_manual_only: `CREATE TRIGGER "skills_manual_only"
BEFORE INSERT OR UPDATE OF "body", "source" ON "skills"
FOR EACH ROW EXECUTE FUNCTION "skills_manual_only"()`,
  skills_revision_inserted: `CREATE TRIGGER "skills_revision_inserted"
AFTER INSERT ON "skills" REFERENCING NEW TABLE AS "after_rows"
FOR EACH STATEMENT EXECUTE FUNCTION "skills_bump_revisions"()`,
  skills_revision_updated: `CREATE TRIGGER "skills_revision_updated"
AFTER UPDATE ON "skills" REFERENCING OLD TABLE AS "before_rows" NEW TABLE AS "after_rows"
FOR EACH STATEMENT EXECUTE FUNCTION "skills_bump_revisions"()`,
  skills_revision_deleted: `CREATE TRIGGER "skills_revision_deleted"
AFTER DELETE ON "skills" REFERENCING OLD TABLE AS "before_rows"
FOR EACH STATEMENT EXECUTE FUNCTION "skills_bump_revisions"()`,
};

/** The functions and triggers, as the migration creates them (a test checks the migration has each). */
export const SKILL_TRIGGER_SQL: readonly string[] = [...FUNCTIONS, ...Object.values(TRIGGERS)];

/**
 * Creates the triggers a database lacks, and fills the facts of rows written while it lacked them. False when
 * all were there (one catalog read). Idempotent.
 */
export async function ensureSkillTriggers(db: Db): Promise<boolean> {
  const rows = await db.$queryRawUnsafe<Array<{ name: string }>>(`SELECT tgname AS name FROM pg_trigger WHERE tgrelid = '"skills"'::regclass AND NOT tgisinternal`);
  const have = new Set(rows.map((row) => row.name));
  const missing = Object.keys(TRIGGERS).filter((name) => !have.has(name));
  if (!missing.length) return false;
  for (const sql of FUNCTIONS) await db.$executeRawUnsafe(sql);
  for (const name of missing) {
    await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${name}" ON "skills"`);
    await db.$executeRawUnsafe(TRIGGERS[name]!);
  }
  // Through the triggers just made: the hash, the length, manual-only, and a new revision for those spaces.
  await db.$executeRawUnsafe(`UPDATE "skills" SET "body" = "body" WHERE "body_sha256" IS NULL OR "body_chars" IS NULL`);
  return true;
}
