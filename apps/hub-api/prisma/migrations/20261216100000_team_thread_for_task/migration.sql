-- A Code thread a board task's team works in links back to that task. Additive only.
ALTER TABLE "tasks" ADD COLUMN "for_task_id" TEXT;
CREATE INDEX "tasks_for_task_id_idx" ON "tasks"("for_task_id");
