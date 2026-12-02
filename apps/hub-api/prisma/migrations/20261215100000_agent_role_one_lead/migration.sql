-- One live lead role per space. A space with more keeps its first (by position, then age) and the others become plain roles.
UPDATE "agent_roles" r SET "leads" = false
WHERE r."leads" AND r."deleted_at" IS NULL AND EXISTS (
  SELECT 1 FROM "agent_roles" o
  WHERE o."user_id" = r."user_id" AND o."leads" AND o."deleted_at" IS NULL AND o."id" <> r."id"
    AND (o."position", o."created_at", o."id") < (r."position", r."created_at", r."id")
);

CREATE UNIQUE INDEX "agent_roles_one_lead" ON "agent_roles"("user_id") WHERE "leads" AND "deleted_at" IS NULL;
