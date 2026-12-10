-- One drawing style profile per account (docs/stylus-drawing-build.md D6): pen and diagram habits and handwriting
-- glyphs, written by Teach my handwriting and the weekly learning job. Keyed by the account, so it stays personal in a
-- shared space; it goes with the account's export and deletion. PGlite on the desktop applies this same file.

-- CreateTable
CREATE TABLE "drawing_style_profiles" (
    "user_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "profile" JSONB NOT NULL,
    "glyph_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "drawing_style_profiles_pkey" PRIMARY KEY ("user_id")
);

-- AddForeignKey
ALTER TABLE "drawing_style_profiles" ADD CONSTRAINT "drawing_style_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
