-- A board task's team thread remembers the lead's turn whose settle it reported, so each settle moves the task once. Additive only.
ALTER TABLE "tasks" ADD COLUMN "team_settled_job_id" TEXT;
