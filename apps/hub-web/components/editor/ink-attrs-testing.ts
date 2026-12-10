import { INK_ATTRS } from "@ensemble/shared-types/page-blocks";

const INK = new Set<string>(INK_ATTRS);

/**
 * Page JSON (or a node's attributes) without block ids and writing spaces, for tests that compare
 * documents exactly: the editor names every block it changes (`block-ids.ts`).
 */
export function withoutInkAttrs<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutInkAttrs) as T;
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (INK.has(key)) continue;
    if (key === "attrs" && item && typeof item === "object" && !Array.isArray(item)) {
      const attrs = withoutInkAttrs(item as Record<string, unknown>);
      if (Object.keys(attrs).length) out.attrs = attrs;
      continue;
    }
    out[key] = withoutInkAttrs(item);
  }
  return out as T;
}
