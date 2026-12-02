/** Skill slugs: unique in a space (`@@unique([userId, slug])`), at most 60 characters. */

export const SLUG_LENGTH = 60;

/** `base`, or `base-2`, `base-3`… when the person already has a skill with that slug. */
export function nextSlug(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base.slice(0, SLUG_LENGTH - String(n).length - 1)}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
}

/** What every slug `nextSlug` makes from `base` starts with: a long base is cut to fit "-2", "-10"… */
export function slugStem(base: string): string {
  return base.slice(0, SLUG_LENGTH - 10);
}

export function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, SLUG_LENGTH) || "skill";
}
