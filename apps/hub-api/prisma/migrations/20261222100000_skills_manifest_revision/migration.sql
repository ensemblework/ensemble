-- The skills manifest (skills/manifest.ts, docs/26 §3.1) without reading bodies per request: each skill keeps the
-- SHA-256 and the length of its body, and each space a revision that moves whenever a column the manifest lists
-- changes. Both are kept by triggers, so every writer of a skill (routes, the miner, Trash and Undo, seeds) keeps
-- them right.

-- AlterTable
ALTER TABLE "skills" ADD COLUMN "body_sha256" TEXT,
ADD COLUMN "body_chars" INTEGER;

-- AlterTable
ALTER TABLE "users" ADD COLUMN "skills_revision" INTEGER NOT NULL DEFAULT 0;

UPDATE "skills" SET "body_sha256" = encode(sha256(convert_to("body", 'UTF8')), 'hex'), "body_chars" = char_length("body");

CREATE OR REPLACE FUNCTION "skills_body_sha256"() RETURNS TRIGGER AS $$
BEGIN
  NEW."body_sha256" := encode(sha256(convert_to(NEW."body", 'UTF8')), 'hex');
  NEW."body_chars" := char_length(NEW."body");
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "skills_body_sha256"
BEFORE INSERT OR UPDATE OF "body", "body_sha256", "body_chars" ON "skills"
FOR EACH ROW EXECUTE FUNCTION "skills_body_sha256"();

-- The space a skill is in (and the one it left) gets a new revision. No row for a space that is gone: nothing to tell.
CREATE OR REPLACE FUNCTION "skills_bump_revision"() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    UPDATE "users" SET "skills_revision" = "skills_revision" + 1 WHERE "id" = OLD."user_id";
  END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW."user_id" IS DISTINCT FROM OLD."user_id") THEN
    UPDATE "users" SET "skills_revision" = "skills_revision" + 1 WHERE "id" = NEW."user_id";
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "skills_revision_added_or_deleted"
AFTER INSERT OR DELETE ON "skills"
FOR EACH ROW EXECUTE FUNCTION "skills_bump_revision"();

-- Only what the manifest holds: a skill's use time, counters or a miner's proposal leave it alone.
CREATE TRIGGER "skills_revision_changed"
AFTER UPDATE ON "skills"
FOR EACH ROW
WHEN (
  OLD."body_sha256" IS DISTINCT FROM NEW."body_sha256"
  OR OLD."user_id" IS DISTINCT FROM NEW."user_id"
  OR OLD."slug" IS DISTINCT FROM NEW."slug"
  OR OLD."name" IS DISTINCT FROM NEW."name"
  OR OLD."description" IS DISTINCT FROM NEW."description"
  OR OLD."scope" IS DISTINCT FROM NEW."scope"
  OR OLD."version" IS DISTINCT FROM NEW."version"
  OR OLD."enabled" IS DISTINCT FROM NEW."enabled"
  OR OLD."provenance" IS DISTINCT FROM NEW."provenance"
  OR OLD."source" IS DISTINCT FROM NEW."source"
  OR OLD."license" IS DISTINCT FROM NEW."license"
  OR OLD."deleted_at" IS DISTINCT FROM NEW."deleted_at"
)
EXECUTE FUNCTION "skills_bump_revision"();
