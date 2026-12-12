-- The paper behind a target's ink (dots, ruled, grid...), shared by every device; null is none.
ALTER TABLE "drawing_documents" ADD COLUMN "background" TEXT;
