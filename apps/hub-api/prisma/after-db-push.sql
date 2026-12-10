-- What `prisma db push` does not make: the triggers the migrations make. Run after a push by `pnpm prisma:push`
-- and by scripts/migrate-deploy.mjs when it baselines a pushed database. Idempotent, one run at a time, and it
-- does nothing before the schema it needs is there.

BEGIN;

SELECT pg_advisory_xact_lock(hashtext('ensemble.after-db-push'));

-- Skills (migration 20261223100000_skills_manifest_revision): the same functions and triggers.
DO $$
BEGIN
  IF to_regclass('"skill_revisions"') IS NULL OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'skills' AND column_name = 'manual_only') THEN
    RAISE EXCEPTION 'This database has no skill_revisions table or skills.manual_only column: push the schema first.';
  END IF;
END;
$$;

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

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = '"skills"'::regclass AND tgname = 'skills_body_facts') THEN
    CREATE TRIGGER "skills_body_facts"
    BEFORE INSERT OR UPDATE OF "body", "body_sha256", "body_chars" ON "skills"
    FOR EACH ROW EXECUTE FUNCTION "skills_body_facts"();
  END IF;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = '"skills"'::regclass AND tgname = 'skills_manual_only') THEN
    CREATE TRIGGER "skills_manual_only"
    BEFORE INSERT OR UPDATE OF "body", "source", "manual_only" ON "skills"
    FOR EACH ROW EXECUTE FUNCTION "skills_manual_only"();
  END IF;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = '"skills"'::regclass AND tgname = 'skills_revision_added') THEN
    CREATE CONSTRAINT TRIGGER "skills_revision_added"
    AFTER INSERT ON "skills" DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "skills_bump_revision"();
  END IF;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = '"skills"'::regclass AND tgname = 'skills_revision_changed') THEN
    CREATE CONSTRAINT TRIGGER "skills_revision_changed"
    AFTER UPDATE ON "skills" DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW WHEN ((OLD."body_sha256", OLD."user_id", OLD."slug", OLD."name", OLD."description", OLD."scope", OLD."version", OLD."enabled", OLD."provenance", OLD."source", OLD."license", OLD."deleted_at", OLD."manual_only") IS DISTINCT FROM (NEW."body_sha256", NEW."user_id", NEW."slug", NEW."name", NEW."description", NEW."scope", NEW."version", NEW."enabled", NEW."provenance", NEW."source", NEW."license", NEW."deleted_at", NEW."manual_only"))
    EXECUTE FUNCTION "skills_bump_revision"();
  END IF;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = '"skills"'::regclass AND tgname = 'skills_revision_deleted') THEN
    CREATE CONSTRAINT TRIGGER "skills_revision_deleted"
    AFTER DELETE ON "skills" DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "skills_bump_revision"();
  END IF;
END;
$$;

INSERT INTO "skill_revisions" ("space_id") SELECT "id" FROM "users" ON CONFLICT DO NOTHING;

-- Rows written while the triggers were missing.
UPDATE "skills" SET "body" = "body"
WHERE "body_sha256" IS DISTINCT FROM encode(sha256(convert_to("body", 'UTF8')), 'hex')
   OR "body_chars" IS DISTINCT FROM char_length("body")
   OR "manual_only" IS DISTINCT FROM "skills_manual_only_of"("body", "source");

COMMIT;
