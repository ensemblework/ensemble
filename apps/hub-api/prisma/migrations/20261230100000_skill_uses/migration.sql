-- How often a skill was used on each computer, as the computer reports it from its copy of the skills (docs/04 §2.4).
CREATE TABLE "skill_uses" (
    "skill_id" TEXT NOT NULL,
    "computer" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "last_at" TIMESTAMP(3) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "skill_uses_pkey" PRIMARY KEY ("skill_id","computer")
);

ALTER TABLE "skill_uses" ADD CONSTRAINT "skill_uses_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "skills"("id") ON DELETE CASCADE ON UPDATE CASCADE;
