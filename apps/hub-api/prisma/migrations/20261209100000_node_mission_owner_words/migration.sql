-- The owner's own words a crew mission answers: the request verbatim and each change they sent while it ran.
ALTER TABLE "node_missions" ADD COLUMN "owner_words" JSONB NOT NULL DEFAULT '{}';
