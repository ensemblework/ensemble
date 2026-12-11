-- Run before `prisma db push` (pnpm db:push, and the baseline in scripts/migrate-deploy.mjs): drops the table and
-- columns a migration retired, as that migration does, so a push of a database that holds rows never needs to
-- accept data loss for them. Any other difference still stops the push.

-- 20261224100000_skills_unused_columns
DROP TABLE IF EXISTS "skill_feedback";

ALTER TABLE IF EXISTS "skills"
  DROP COLUMN IF EXISTS "evidence",
  DROP COLUMN IF EXISTS "confidence",
  DROP COLUMN IF EXISTS "style_profile",
  DROP COLUMN IF EXISTS "acceptance_rate",
  DROP COLUMN IF EXISTS "accepted_count",
  DROP COLUMN IF EXISTS "edited_count",
  DROP COLUMN IF EXISTS "rejected_count",
  DROP COLUMN IF EXISTS "proposed_body",
  DROP COLUMN IF EXISTS "proposed_changes",
  DROP COLUMN IF EXISTS "proposed_at";

ALTER TABLE IF EXISTS "skill_versions" DROP COLUMN IF EXISTS "evidence";
