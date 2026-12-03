-- When a run's ask reaches the person and when Ensemble answers a question nobody answered (workspace/ask-timers.ts):
-- held in its Code tab thread while the person is there, surfaced to Needs me, answered at its deadline with the
-- agent's recommended option, and that answer kept for Needs me's Decided for you. Additive: nullable columns.
ALTER TABLE "agent_decisions" ADD COLUMN "hold_until" TIMESTAMP(3);
ALTER TABLE "agent_decisions" ADD COLUMN "surfaced_at" TIMESTAMP(3);
ALTER TABLE "agent_decisions" ADD COLUMN "decide_at" TIMESTAMP(3);
ALTER TABLE "agent_decisions" ADD COLUMN "recommended_by_agent" BOOLEAN;
ALTER TABLE "agent_decisions" ADD COLUMN "auto_decided_at" TIMESTAMP(3);
ALTER TABLE "agent_decisions" ADD COLUMN "auto_choice" TEXT;
ALTER TABLE "agent_decisions" ADD COLUMN "auto_dismissed_at" TIMESTAMP(3);

CREATE INDEX "agent_decisions_status_hold_until_idx" ON "agent_decisions"("status", "hold_until");
CREATE INDEX "agent_decisions_status_decide_at_idx" ON "agent_decisions"("status", "decide_at");
CREATE INDEX "agent_decisions_user_id_auto_decided_at_idx" ON "agent_decisions"("user_id", "auto_decided_at");
