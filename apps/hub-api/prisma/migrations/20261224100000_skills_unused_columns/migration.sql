-- Skill data nothing reads (docs/04): the feedback table, the acceptance counters and proposal fields, a skill's
-- confidence (always its default) and evidence (written only by the miner, for itself), and a version's evidence
-- (never written). The skills manifest's triggers (20261223100000, prisma/after-db-push.sql) read none of them.
DROP TABLE IF EXISTS "skill_feedback";

ALTER TABLE "skills"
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

ALTER TABLE "skill_versions" DROP COLUMN IF EXISTS "evidence";
