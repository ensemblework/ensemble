-- Ensemble Node posting budget (docs/35 §6.2): while a plan runs, what its lead writes in a turn that changed the
-- plan, re-planned or unblocked a step is a one-line note on the plan card instead of a chat message. The latest
-- note replaces the one before. Additive: one nullable column.
ALTER TABLE "node_missions" ADD COLUMN "note" JSONB;
