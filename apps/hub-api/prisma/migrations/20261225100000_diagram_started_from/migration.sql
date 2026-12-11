-- What a block diagram started from (W8, learning how the person draws diagrams): "starter" (a blank diagram's
-- starting text), "template:<id>" (one of DIAGRAM_TEMPLATES) or "mermaid" (imported Mermaid text). Null for text the
-- maker wrote from scratch, or a diagram made before this was recorded. Learning counts only what differs from it.
ALTER TABLE "block_diagrams" ADD COLUMN "started_from" TEXT;
