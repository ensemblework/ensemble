-- What the person picked for their message ("write" or "draw": "Write this like me", "Draw this like me"), shown on it.
ALTER TABLE "assistant_messages" ADD COLUMN "asks" TEXT;
