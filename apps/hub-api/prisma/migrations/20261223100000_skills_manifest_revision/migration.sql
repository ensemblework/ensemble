-- The skills manifest (skills/manifest.ts, docs/CONTEXT_BRIDGE.md §5.7) and hosted find-skill without reading
-- bodies per request: each skill keeps the SHA-256 and the length of its body and whether find-skill may load it by
-- itself; each space a skills revision that moves whenever a column the manifest lists changes. Triggers keep them
-- right for every writer (routes, the miner, Trash and Undo, imports, seeds). prisma/after-db-push.sql makes the
-- same functions and triggers on a database made with `prisma db push`.

-- CreateTable
CREATE TABLE "skill_revisions" (
    "space_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "skill_revisions_pkey" PRIMARY KEY ("space_id")
);

-- AddForeignKey
ALTER TABLE "skill_revisions" ADD CONSTRAINT "skill_revisions_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Every space has its row from the start, so a bump updates it and never inserts one (which would wait on the
-- space's users row).
INSERT INTO "skill_revisions" ("space_id") SELECT "id" FROM "users";

-- AlterTable
ALTER TABLE "skills" ADD COLUMN "body_sha256" TEXT,
ADD COLUMN "body_chars" INTEGER,
ADD COLUMN "manual_only" BOOLEAN;

-- manual_only is NULL only for a front matter that names one of the manual-only keys or has an escape (YAML may
-- spell a key with one): Ensemble decides those from the text when it reads them (skills/manual-only.ts).
CREATE OR REPLACE FUNCTION "skills_body_facts"() RETURNS TRIGGER AS $$
BEGIN
  NEW."body_sha256" := encode(sha256(convert_to(NEW."body", 'UTF8')), 'hex');
  NEW."body_chars" := char_length(NEW."body");
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION "skills_manual_only_of"(body TEXT, source JSONB) RETURNS BOOLEAN AS $$
DECLARE
  head TEXT;
  rest TEXT;
  ends INTEGER;
  front TEXT;
BEGIN
  IF COALESCE(source->>'kind' = 'github' AND source->>'manualOnly' = 'true', false) THEN
    RETURN true;
  END IF;
  head := replace(replace(left(body, 20001), chr(13) || chr(10), chr(10)), chr(13), chr(10));
  IF left(head, 1) = chr(65279) THEN
    head := substr(head, 2);
  END IF;
  IF left(head, 3) <> '---' OR position(chr(10) in head) = 0 THEN
    RETURN false;
  END IF;
  rest := substr(head, position(chr(10) in head) + 1);
  ends := regexp_instr(rest, '(^|\n)(---|\.\.\.)[[:blank:]]*(\n|$)');
  IF ends = 0 THEN
    RETURN false;
  END IF;
  front := left(rest, ends);
  IF strpos(front, '\') > 0 OR front ~* 'd[^a-z]*i[^a-z]*s[^a-z]*a[^a-z]*b[^a-z]*l[^a-z]*e[^a-z]*m[^a-z]*o[^a-z]*d[^a-z]*e[^a-z]*l[^a-z]*i[^a-z]*n[^a-z]*v[^a-z]*o[^a-z]*c[^a-z]*a[^a-z]*t[^a-z]*i[^a-z]*o[^a-z]*n' OR front ~* 'a[^a-z]*l[^a-z]*l[^a-z]*o[^a-z]*w[^a-z]*i[^a-z]*m[^a-z]*p[^a-z]*l[^a-z]*i[^a-z]*c[^a-z]*i[^a-z]*t[^a-z]*i[^a-z]*n[^a-z]*v[^a-z]*o[^a-z]*c[^a-z]*a[^a-z]*t[^a-z]*i[^a-z]*o[^a-z]*n' THEN
    RETURN NULL;
  END IF;
  RETURN false;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

CREATE OR REPLACE FUNCTION "skills_manual_only"() RETURNS TRIGGER AS $$
BEGIN
  NEW."manual_only" := "skills_manual_only_of"(NEW."body", NEW."source");
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION "skills_bump_space"(space TEXT) RETURNS VOID AS $$
BEGIN
  UPDATE "skill_revisions" SET "revision" = "revision" + 1 WHERE "space_id" = space;
  IF NOT FOUND THEN
    INSERT INTO "skill_revisions" ("space_id", "revision")
    SELECT u."id", 1 FROM "users" u WHERE u."id" = space
    ON CONFLICT ("space_id") DO UPDATE SET "revision" = "skill_revisions"."revision" + 1;
  END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION "skills_bump_revision"() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM "skills_bump_space"(OLD."user_id");
  END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW."user_id" IS DISTINCT FROM OLD."user_id") THEN
    PERFORM "skills_bump_space"(NEW."user_id");
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

UPDATE "skills" SET
  "body_sha256" = encode(sha256(convert_to("body", 'UTF8')), 'hex'),
  "body_chars" = char_length("body"),
  "manual_only" = "skills_manual_only_of"("body", "source");

-- A space's revision moves at commit, once per changed row: the revision row is taken only then, after every row
-- lock of the transaction, so writers of a space neither wait on each other through it nor deadlock.
CREATE TRIGGER "skills_body_facts"
BEFORE INSERT OR UPDATE OF "body", "body_sha256", "body_chars" ON "skills"
FOR EACH ROW EXECUTE FUNCTION "skills_body_facts"();

CREATE TRIGGER "skills_manual_only"
BEFORE INSERT OR UPDATE OF "body", "source", "manual_only" ON "skills"
FOR EACH ROW EXECUTE FUNCTION "skills_manual_only"();

CREATE CONSTRAINT TRIGGER "skills_revision_added"
AFTER INSERT ON "skills" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "skills_bump_revision"();

CREATE CONSTRAINT TRIGGER "skills_revision_changed"
AFTER UPDATE ON "skills" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN ((OLD."body_sha256", OLD."user_id", OLD."slug", OLD."name", OLD."description", OLD."scope", OLD."version", OLD."enabled", OLD."provenance", OLD."source", OLD."license", OLD."deleted_at", OLD."manual_only") IS DISTINCT FROM (NEW."body_sha256", NEW."user_id", NEW."slug", NEW."name", NEW."description", NEW."scope", NEW."version", NEW."enabled", NEW."provenance", NEW."source", NEW."license", NEW."deleted_at", NEW."manual_only"))
EXECUTE FUNCTION "skills_bump_revision"();

CREATE CONSTRAINT TRIGGER "skills_revision_deleted"
AFTER DELETE ON "skills" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "skills_bump_revision"();
