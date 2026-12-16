-- A role's backup: the agent, model and effort it runs on when its own agent is out of its plan's usage. Null: none.
ALTER TABLE "agent_roles" ADD COLUMN "backup_agent" TEXT;
ALTER TABLE "agent_roles" ADD COLUMN "backup_model" TEXT;
ALTER TABLE "agent_roles" ADD COLUMN "backup_effort" TEXT;
