-- The text a diagram started from, frozen when it was made, copied or imported (drawings/diagram-habits.ts): learning
-- counts only what the person changed from it, whatever the starter or templates say later.
ALTER TABLE "block_diagrams" ADD COLUMN "started_with" TEXT;
