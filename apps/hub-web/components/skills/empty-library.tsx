"use client";

import { catalogSkill } from "@ensemble/skill-library/catalog";
import type { CatalogSkill } from "@ensemble/skill-library";
import { Plus } from "lucide-react";
import { Empty } from "@/components/ui";
import { CatalogCard } from "./catalog-card";
import { useSkillsPage } from "./skills-page";

/** The catalog skills the empty Library suggests. */
const STARTERS = ["systematic-debugging", "test-driven-development", "frontend-design", "code-review", "security-review", "pr-writer"];

/** The Library before anything is added: Add skills and popular catalog skills. Loaded with the catalog only when shown. */
export function EmptyLibrary() {
  const { openAdd } = useSkillsPage();
  const starters = STARTERS.map((id) => catalogSkill(id)).filter((skill): skill is CatalogSkill => Boolean(skill));
  return (
    <div className="max-w-[760px]">
      <Empty title="Nothing in your library yet">
        Skills you add from GitHub, skills.sh or the catalog. Ensemble fetches them and never rewrites them.
        <div className="mt-3">
          <button type="button" className="btn" onClick={() => openAdd()}>
            <Plus size={14} aria-hidden /> Add skills
          </button>
        </div>
      </Empty>
      <h2 className="mb-2 mt-6 px-0.5 text-[12px] font-medium text-muted">Popular to start with</h2>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
        {starters.map((skill) => <CatalogCard key={skill.id} skill={skill} footer={false} onOpen={() => openAdd({ catalogId: skill.id })} />)}
      </div>
    </div>
  );
}
