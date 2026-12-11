-- The text a diagram started from, frozen when it was made, copied or imported (drawings/diagram-habits.ts): learning
-- counts only what the person changed from it, whatever the starter or templates say later. `started_before`: the
-- start a Mermaid import replaced, still a start for what the import's undo or a restore brings back. `copied_from`:
-- the diagram a copy was made from, whose own start the copy is read against when the original is not.
ALTER TABLE "block_diagrams" ADD COLUMN "started_with" TEXT;
ALTER TABLE "block_diagrams" ADD COLUMN "started_before" TEXT;
ALTER TABLE "block_diagrams" ADD COLUMN "copied_from" TEXT;
