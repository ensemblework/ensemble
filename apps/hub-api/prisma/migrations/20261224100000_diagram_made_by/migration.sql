-- Who made a block diagram's content (W8, learning how the person draws diagrams): "person" (a signed-in page, the
-- desktop app or the phone) with that person's account, "agent" (the assistant or a key), or "both". Null for
-- diagrams made before this was recorded: unknown, and never learned from.
ALTER TABLE "block_diagrams" ADD COLUMN "made_by" TEXT;
ALTER TABLE "block_diagrams" ADD COLUMN "made_by_account" TEXT;
