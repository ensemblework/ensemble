-- Ensemble Node plans (docs/35 §6.2, a plan's bounds): who added a step after the plan started. lead: its crew's lead in
-- a turn it took on its own (counted against plans.maxAddedSteps); owner: in a turn its owner's message started. Null:
-- in the plan as made. Additive: one nullable column.
ALTER TABLE "node_steps" ADD COLUMN "added" TEXT;
