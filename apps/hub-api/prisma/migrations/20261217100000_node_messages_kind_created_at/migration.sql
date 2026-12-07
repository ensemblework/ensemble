-- Recent node cards by kind (workspace/ask-timers.ts `heldCards`): the scheduler's minute sweep reads the last day's
-- approval cards still held in their chat instead of a scan of every message.
CREATE INDEX "node_messages_kind_created_at_idx" ON "node_messages"("kind", "created_at");
