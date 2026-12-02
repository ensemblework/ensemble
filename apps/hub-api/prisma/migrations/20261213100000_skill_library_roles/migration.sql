-- Library skills (fetched from a source) beside learned ones, agent roles, and parent links for child tasks and jobs.
-- Additive only. The new enum value is not used in this file: Postgres allows it only after this transaction.
ALTER TYPE "SkillProvenance" ADD VALUE IF NOT EXISTS 'library';

ALTER TABLE "skills" ADD COLUMN "source" JSONB,
ADD COLUMN "license" TEXT,
ADD COLUMN "fetched_at" TIMESTAMP(3),
ADD COLUMN "upstream" JSONB,
ADD COLUMN "edited" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "skill_versions" ADD COLUMN "source" JSONB;

CREATE TABLE "agent_roles" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "summary" TEXT NOT NULL DEFAULT '',
    "instructions" TEXT NOT NULL DEFAULT '',
    "skill_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "agent" TEXT,
    "model" TEXT,
    "effort" TEXT,
    "mode" TEXT NOT NULL DEFAULT 'prefer',
    "can_edit" BOOLEAN NOT NULL DEFAULT true,
    "template_id" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "agent_roles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "agent_roles_user_id_slug_key" ON "agent_roles"("user_id", "slug");
CREATE INDEX "agent_roles_user_id_deleted_at_idx" ON "agent_roles"("user_id", "deleted_at");

ALTER TABLE "tasks" ADD COLUMN "parent_task_id" TEXT;
CREATE INDEX "tasks_parent_task_id_idx" ON "tasks"("parent_task_id");

ALTER TABLE "workspace_jobs" ADD COLUMN "parent_job_id" TEXT;
CREATE INDEX "workspace_jobs_parent_job_id_idx" ON "workspace_jobs"("parent_job_id");
