-- Drawings (packages/drawing, docs/stylus-drawing-build.md): one document per page, project, meeting,
-- diagram or file with ink, or per whiteboard; its pages; one row per Excalidraw element, merged by version and nonce; and
-- the pictures a drawing holds (not Files rows). PGlite on the desktop applies this same file.
--
-- `position` and `z_index` are fractional keys compared byte by byte, as Excalidraw compares them. The
-- default collation sorts them differently (it puts "a0" before "Zz"), so both columns are COLLATE "C",
-- and every ORDER BY on them names it too.

-- CreateTable
CREATE TABLE "drawing_documents" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "target_kind" TEXT NOT NULL,
    "target_id" TEXT,
    "title" TEXT NOT NULL DEFAULT '',
    "source_sha256" TEXT,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "drawing_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drawing_pages" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "position" TEXT COLLATE "C" NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "seq" INTEGER NOT NULL DEFAULT 0,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "source_page_index" INTEGER,
    "page_width" DOUBLE PRECISION,
    "page_height" DOUBLE PRECISION,
    "element_count" INTEGER NOT NULL DEFAULT 0,
    "approx_bytes" INTEGER NOT NULL DEFAULT 0,
    "search_text" TEXT NOT NULL DEFAULT '',
    "last_input" TEXT,
    "thumbnail_seq" INTEGER,
    "snapshot_seq" INTEGER,
    "snapshot_wanted_at" TIMESTAMP(3),
    "swept_through_seq" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "updated_by" TEXT,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "drawing_pages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drawing_elements" (
    "page_id" TEXT NOT NULL,
    "element_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "version_nonce" INTEGER NOT NULL,
    "z_index" TEXT COLLATE "C",
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,
    "data" JSONB NOT NULL,
    "size" INTEGER NOT NULL DEFAULT 0,
    "seq" INTEGER NOT NULL,
    "updated_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "anchor_lost_at" TIMESTAMP(3),

    CONSTRAINT "drawing_elements_pkey" PRIMARY KEY ("page_id","element_id")
);

-- CreateTable
CREATE TABLE "drawing_blobs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "page_id" TEXT,
    "role" TEXT NOT NULL,
    "file_id" TEXT,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "bytes" BYTEA,
    "blob_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" TEXT,

    CONSTRAINT "drawing_blobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "drawing_documents_user_id_target_kind_updated_at_idx" ON "drawing_documents"("user_id", "target_kind", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "drawing_documents_user_id_target_kind_target_id_key" ON "drawing_documents"("user_id", "target_kind", "target_id");

-- CreateIndex
CREATE INDEX "drawing_pages_document_id_position_idx" ON "drawing_pages"("document_id", "position");

-- CreateIndex
CREATE INDEX "drawing_pages_user_id_updated_at_idx" ON "drawing_pages"("user_id", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "drawing_pages_document_id_source_page_index_key" ON "drawing_pages"("document_id", "source_page_index");

-- CreateIndex
CREATE INDEX "drawing_elements_page_id_seq_idx" ON "drawing_elements"("page_id", "seq");

-- CreateIndex
CREATE INDEX "drawing_elements_user_id_anchor_lost_at_idx" ON "drawing_elements"("user_id", "anchor_lost_at");

-- CreateIndex
CREATE INDEX "drawing_blobs_user_id_created_at_idx" ON "drawing_blobs"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "drawing_blobs_document_id_file_id_key" ON "drawing_blobs"("document_id", "file_id");

-- AddForeignKey
ALTER TABLE "drawing_documents" ADD CONSTRAINT "drawing_documents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drawing_pages" ADD CONSTRAINT "drawing_pages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drawing_pages" ADD CONSTRAINT "drawing_pages_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "drawing_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drawing_elements" ADD CONSTRAINT "drawing_elements_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drawing_elements" ADD CONSTRAINT "drawing_elements_page_id_fkey" FOREIGN KEY ("page_id") REFERENCES "drawing_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drawing_blobs" ADD CONSTRAINT "drawing_blobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drawing_blobs" ADD CONSTRAINT "drawing_blobs_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "drawing_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A target's ink goes when the target is deleted for good, whichever path deletes it: the Trash sweep,
-- Empty Trash, a task taking its page with it, a page template removed, or account deletion. While the target is only in Trash its
-- ink stays, hidden by the routes, and comes back when the target is restored.
CREATE OR REPLACE FUNCTION "drawings_follow_their_target"() RETURNS TRIGGER AS $$
BEGIN
  DELETE FROM "drawing_documents"
  WHERE "target_kind" = TG_ARGV[0] AND "target_id" = OLD."id" AND "user_id" = OLD."user_id";
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "task_pages_drawings_follow"
AFTER DELETE ON "task_pages"
FOR EACH ROW EXECUTE FUNCTION "drawings_follow_their_target"('page');

CREATE TRIGGER "block_diagrams_drawings_follow"
AFTER DELETE ON "block_diagrams"
FOR EACH ROW EXECUTE FUNCTION "drawings_follow_their_target"('diagram');

CREATE TRIGGER "context_documents_drawings_follow"
AFTER DELETE ON "context_documents"
FOR EACH ROW EXECUTE FUNCTION "drawings_follow_their_target"('file');

CREATE TRIGGER "projects_drawings_follow"
AFTER DELETE ON "projects"
FOR EACH ROW EXECUTE FUNCTION "drawings_follow_their_target"('project');

CREATE TRIGGER "meeting_sessions_drawings_follow"
AFTER DELETE ON "meeting_sessions"
FOR EACH ROW EXECUTE FUNCTION "drawings_follow_their_target"('meeting');

CREATE TRIGGER "page_templates_drawings_follow"
AFTER DELETE ON "page_templates"
FOR EACH ROW EXECUTE FUNCTION "drawings_follow_their_target"('template');
