-- The Hub's Agents tab and the sessions nodes manage (docs/35 §8.12): a node asked to watch a turn at work
-- in one of its owner's Agents-tab threads, woken once when it ends (node/agents-tab.ts pollWatches).

-- CreateTable
CREATE TABLE "node_watches" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "node_id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "job_id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "note" TEXT,
    "reported_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "node_watches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "node_watches_node_id_job_id_key" ON "node_watches"("node_id", "job_id");

-- CreateIndex
CREATE INDEX "node_watches_reported_at_idx" ON "node_watches"("reported_at");

-- CreateIndex
CREATE INDEX "node_watches_user_id_session_id_idx" ON "node_watches"("user_id", "session_id");

-- AddForeignKey
ALTER TABLE "node_watches" ADD CONSTRAINT "node_watches_node_id_fkey" FOREIGN KEY ("node_id") REFERENCES "node_agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
