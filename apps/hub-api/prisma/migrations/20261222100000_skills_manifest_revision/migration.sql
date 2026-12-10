-- The skills manifest (skills/manifest.ts, docs/26 §3.1) and hosted find-skill without reading bodies per
-- request: each skill keeps the SHA-256 and the length of its body and whether find-skill may load it by itself;
-- each space a skills revision that moves whenever a column the manifest lists changes. Triggers keep them right
-- for every writer (routes, the miner, Trash and Undo, imports, seeds); skills/triggers.ts has the same
-- statements and makes them again at start on a database made without migrations (db push).

-- AlterTable
ALTER TABLE "skills" ADD COLUMN "body_sha256" TEXT,
ADD COLUMN "body_chars" INTEGER,
ADD COLUMN "manual_only" BOOLEAN;

-- A body with front matter keeps manual_only unknown (NULL): Ensemble reads its start once, when first needed.
UPDATE "skills" SET
  "body_sha256" = encode(sha256(convert_to("body", 'UTF8')), 'hex'),
  "body_chars" = char_length("body"),
  "manual_only" = CASE WHEN left("body", 4) LIKE '---%' OR left("body", 4) LIKE chr(65279) || '---%' THEN NULL
    ELSE COALESCE("source"->>'kind' = 'github' AND "source"->>'manualOnly' = 'true', false) END;

-- CreateTable
CREATE TABLE "skill_revisions" (
    "space_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "skill_revisions_pkey" PRIMARY KEY ("space_id")
);

-- AddForeignKey
ALTER TABLE "skill_revisions" ADD CONSTRAINT "skill_revisions_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A space's revision moves once per statement that changes what its manifest lists, in a table of its own so a
-- skill write never locks the space's users row.
CREATE OR REPLACE FUNCTION "skills_body_facts"() RETURNS TRIGGER AS $$
BEGIN
  NEW."body_sha256" := encode(sha256(convert_to(NEW."body", 'UTF8')), 'hex');
  NEW."body_chars" := char_length(NEW."body");
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION "skills_manual_only"() RETURNS TRIGGER AS $$
BEGIN
  NEW."manual_only" := CASE WHEN left(NEW."body", 4) LIKE '---%' OR left(NEW."body", 4) LIKE chr(65279) || '---%' THEN NULL
    ELSE COALESCE(NEW."source"->>'kind' = 'github' AND NEW."source"->>'manualOnly' = 'true', false) END;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION "skills_bump_revisions"() RETURNS TRIGGER AS $$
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
      WHERE (a."body_sha256", a."user_id", a."slug", a."name", a."description", a."scope", a."version", a."enabled", a."provenance", a."source", a."license", a."deleted_at")
        IS DISTINCT FROM (b."body_sha256", b."user_id", b."slug", b."name", b."description", b."scope", b."version", b."enabled", b."provenance", b."source", b."license", b."deleted_at")
    ) changed;
  END IF;
  IF spaces IS NOT NULL THEN
    INSERT INTO "skill_revisions" ("space_id", "revision")
    SELECT u."id", 1 FROM "users" u WHERE u."id" = ANY (spaces)
    ON CONFLICT ("space_id") DO UPDATE SET "revision" = "skill_revisions"."revision" + 1;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "skills_body_facts"
BEFORE INSERT OR UPDATE OF "body", "body_sha256", "body_chars" ON "skills"
FOR EACH ROW EXECUTE FUNCTION "skills_body_facts"();

CREATE TRIGGER "skills_manual_only"
BEFORE INSERT OR UPDATE OF "body", "source" ON "skills"
FOR EACH ROW EXECUTE FUNCTION "skills_manual_only"();

CREATE TRIGGER "skills_revision_inserted"
AFTER INSERT ON "skills" REFERENCING NEW TABLE AS "after_rows"
FOR EACH STATEMENT EXECUTE FUNCTION "skills_bump_revisions"();

CREATE TRIGGER "skills_revision_updated"
AFTER UPDATE ON "skills" REFERENCING OLD TABLE AS "before_rows" NEW TABLE AS "after_rows"
FOR EACH STATEMENT EXECUTE FUNCTION "skills_bump_revisions"();

CREATE TRIGGER "skills_revision_deleted"
AFTER DELETE ON "skills" REFERENCING OLD TABLE AS "before_rows"
FOR EACH STATEMENT EXECUTE FUNCTION "skills_bump_revisions"();
