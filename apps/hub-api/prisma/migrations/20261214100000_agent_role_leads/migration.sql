-- A lead role: the thread's own agent plans with its instructions and skills, and is never handed work.
ALTER TABLE "agent_roles" ADD COLUMN "leads" BOOLEAN NOT NULL DEFAULT false;
