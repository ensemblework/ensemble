-- Ensemble Node's nodes take their role from the space's Roles (agent_roles), one catalogue for nodes, crews and
-- Agents-tab teams (issue #490). Each top-level node's role label becomes a role of its owner's space: a live role of
-- that name when there is one, else a new custom role named after it, its first letter a capital (never a lead), within the 100-role limit.
ALTER TABLE "node_agents" ADD COLUMN "role_id" TEXT;
CREATE INDEX "node_agents_role_id_idx" ON "node_agents"("role_id");
ALTER TABLE "node_agents" ADD CONSTRAINT "node_agents_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "agent_roles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

WITH labels AS (
  SELECT DISTINCT ON (n."user_id", lower(btrim(n."role"))) n."user_id", btrim(n."role") AS "name"
  FROM "node_agents" n
  WHERE n."parent_node_id" IS NULL AND btrim(n."role") <> ''
    AND NOT EXISTS (
      SELECT 1 FROM "agent_roles" r WHERE r."user_id" = n."user_id" AND r."deleted_at" IS NULL AND lower(r."name") = lower(btrim(n."role"))
    )
  ORDER BY n."user_id", lower(btrim(n."role")), n."created_at"
),
numbered AS (
  SELECT l."user_id", l."name",
    left(coalesce(nullif(btrim(regexp_replace(lower(l."name"), '[^a-z0-9]+', '-', 'g'), '-'), ''), 'role'), 50) AS "base",
    row_number() OVER (PARTITION BY l."user_id" ORDER BY lower(l."name")) AS "n",
    (SELECT count(*) FROM "agent_roles" r WHERE r."user_id" = l."user_id" AND r."deleted_at" IS NULL) AS "live",
    (SELECT coalesce(max(r."position"), -1) FROM "agent_roles" r WHERE r."user_id" = l."user_id" AND r."deleted_at" IS NULL) AS "last"
  FROM labels l
)
INSERT INTO "agent_roles" ("id", "user_id", "slug", "name", "position", "updated_at")
SELECT gen_random_uuid()::text, m."user_id",
  CASE WHEN EXISTS (SELECT 1 FROM "agent_roles" r WHERE r."user_id" = m."user_id" AND r."slug" = m."base") THEN m."base" || '-node' ELSE m."base" END,
  upper(left(m."name", 1)) || substr(m."name", 2), m."last" + m."n", CURRENT_TIMESTAMP
FROM numbered m
WHERE m."live" + m."n" <= 100
ON CONFLICT ("user_id", "slug") DO NOTHING;

UPDATE "node_agents" n SET "role_id" = m."id", "role" = left(m."name", 40)
FROM (
  SELECT DISTINCT ON (a."id") a."id" AS "node_id", r."id", r."name"
  FROM "node_agents" a
  JOIN "agent_roles" r ON r."user_id" = a."user_id" AND r."deleted_at" IS NULL AND lower(r."name") = lower(btrim(a."role"))
  WHERE a."parent_node_id" IS NULL
  ORDER BY a."id", r."leads" DESC, r."position", r."created_at"
) m
WHERE n."id" = m."node_id";
