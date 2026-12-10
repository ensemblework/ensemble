import type { StoredElement } from "@ensemble/drawing";
import { drawApi, type DrawingTarget } from "@/lib/api-draw";

const target = (id: string): DrawingTarget => ({ kind: "diagram", id });

/** The diagram's ink, read once, for a page that cannot sync (a public link) or a picture of it. Empty when it has none. */
export async function loadDiagramInk(id: string): Promise<StoredElement[]> {
  try {
    const { document } = await drawApi.document(target(id));
    const page = document?.pages[0];
    if (!page) return [];
    return (await drawApi.page(target(id), page.id)).elements;
  } catch {
    // Drawing turned off in the space, or nothing to read: the diagram without ink.
    return [];
  }
}
