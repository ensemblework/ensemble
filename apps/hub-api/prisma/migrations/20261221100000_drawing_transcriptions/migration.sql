-- AI reading of drawings (docs/stylus-drawing-build.md, D6): the account's consent to have its handwriting read,
-- and the handwriting read per stroke group of a drawing page. PGlite on the desktop applies this same file.

-- AlterTable
ALTER TABLE "users" ADD COLUMN "handwriting_ai_at" TIMESTAMP(3);

-- AlterTable: the account that first stored each element (whose handwriting it is), kept through edits and copies.
-- No backfill: an element stored before this reads its writer from `updated_by` until its next edit fills it.
ALTER TABLE "drawing_elements" ADD COLUMN "created_by" TEXT;

-- CreateTable
CREATE TABLE "drawing_transcriptions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "page_id" TEXT NOT NULL,
    "group_key" TEXT NOT NULL,
    "author_id" TEXT NOT NULL,
    "element_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "strokes" INTEGER NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    "uncertain" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "drawing_transcriptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "drawing_transcriptions_page_id_group_key_key" ON "drawing_transcriptions"("page_id", "group_key");

-- CreateIndex
CREATE INDEX "drawing_transcriptions_user_id_author_id_idx" ON "drawing_transcriptions"("user_id", "author_id");

-- CreateIndex
CREATE INDEX "drawing_transcriptions_document_id_idx" ON "drawing_transcriptions"("document_id");

-- AddForeignKey
ALTER TABLE "drawing_transcriptions" ADD CONSTRAINT "drawing_transcriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drawing_transcriptions" ADD CONSTRAINT "drawing_transcriptions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "drawing_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drawing_transcriptions" ADD CONSTRAINT "drawing_transcriptions_page_id_fkey" FOREIGN KEY ("page_id") REFERENCES "drawing_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
