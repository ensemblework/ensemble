-- A person's open node cards (node/routes.ts `pendingApprovals`), read by Node's activity, the Hub's Needs me and the
-- Hub's Nodes shelf item (node/shelf.ts): by the account and the card kind instead of a scan of every message.
CREATE INDEX "node_messages_user_id_kind_idx" ON "node_messages"("user_id", "kind");
