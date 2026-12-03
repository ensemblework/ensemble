"use client";

import { CATALOG, type CatalogSkill } from "@ensemble/skill-library";
import { cx, useOverflowRight } from "@/components/ui";
import type { SkillSummary } from "@/lib/api";
import { CATEGORY_CHIPS, catalogFrom, catalogInLibrary, filterCatalog } from "./add-skills";
import { CatalogCard } from "./catalog-card";

/** Category chips: "All 46" first, one row that scrolls sideways. */
export function CategoryChips({ value, onChange }: { value: string | null; onChange: (category: string | null) => void }) {
  const [row, more] = useOverflowRight();
  const chip = (id: string | null, label: React.ReactNode) => (
    <button
      key={id ?? "all"}
      type="button"
      aria-pressed={value === id}
      onClick={() => onChange(id)}
      className={cx(
        "shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[12px] transition-colors",
        value === id ? "border-accent bg-accent-soft font-medium text-ink" : "border-line bg-raised text-muted hover:text-ink",
      )}
    >
      {label}
    </button>
  );
  return (
    <div
      ref={row}
      role="group"
      aria-label="Categories"
      className="flex gap-1.5 overflow-x-auto border-b border-line pb-3 pr-7 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      style={more ? { maskImage: "linear-gradient(to right, #000 calc(100% - 28px), transparent)", WebkitMaskImage: "linear-gradient(to right, #000 calc(100% - 28px), transparent)" } : undefined}
    >
      {chip(null, <>All<span className="ml-1 font-normal text-faint">{CATALOG.skills.length}</span></>)}
      {CATALOG.categories.map((category) => chip(category.id, CATEGORY_CHIPS[category.id] ?? category.label))}
    </div>
  );
}

/**
 * The catalog: popular skills sorted by installs, narrowed by the field's words and a category, or only
 * a repository's skills when the field holds that repository.
 */
export function CatalogBrowse({ search, category, repo, library, onOpen, headingRef }: { search: string; category: string | null; repo: string | null; library: SkillSummary[]; onOpen: (skill: CatalogSkill) => void; headingRef?: React.Ref<HTMLHeadingElement> }) {
  const list = repo ? catalogFrom(repo) : filterCatalog(search, category);
  const words = search.trim();
  if (!list.length) {
    if (repo) return null;
    return (
      <p className="empty-state mt-1" role="status">
        Nothing in the catalog matches “{words}”. Paste a link to add a skill from anywhere on GitHub.
      </p>
    );
  }
  const title = repo ? `In the catalog from ${repo}`
    : words ? "Matches"
      : category ? CATALOG.categories.find((row) => row.id === category)?.label ?? "Matches"
        : "Popular skills, most installed first";
  return (
    <>
      <h3 ref={headingRef} tabIndex={-1} className="mb-2 mt-0.5 flex items-baseline gap-1.5 px-0.5 text-[12px] font-medium text-muted outline-none">
        {title}<span className="font-normal text-faint">{list.length}</span>
      </h3>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-2 min-[784px]:grid-cols-3">
        {list.map((skill) => <CatalogCard key={skill.id} skill={skill} added={Boolean(catalogInLibrary(library, skill))} onOpen={() => onOpen(skill)} />)}
      </div>
    </>
  );
}
