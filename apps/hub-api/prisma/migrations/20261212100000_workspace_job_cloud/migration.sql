-- Cloud runs (docs/43): a run in the coding agent's own cloud, started from the person's computer. The state its
-- computer last read from the vendor (the vendor's id and link, status, branch, pull request, when it last synced).
-- Null for every run on a computer or this server. Additive: one nullable column.
ALTER TABLE "workspace_jobs" ADD COLUMN "cloud" JSONB;
