-- Ensemble Node plans (docs/35 §6.3): a step the crew's lead marked as a tester's tests written from the spec while
-- the build goes on (tests = 'spec'). Its build's packet leaves the tests to the tester, and the tests are done once
-- written. Additive: one nullable column.
ALTER TABLE "node_steps" ADD COLUMN "tests" TEXT;
