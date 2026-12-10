/**
 * The block ids and writing spaces every page-editor write keeps (docs/stylus-drawing-build.md, D2): pages
 * and task pages (`TaskPage.content`), project pages (`Project.content`) and meeting notes
 * (`MeetingSession.content`). Collaborative steps get the same rules inside the authority
 * (`collab-core.ts`, as server steps); every whole-document write passes its content through
 * `withBlocks` with the stored content, and, when the ids changed, `judgeInk` marks the record's
 * ink whose block is gone as lost (and finds ink whose block came back).
 */
import type { PageDocument } from "@ensemble/shared-types";
import { blockIdsOf, normalizeBlocks, sameBlockIds } from "@ensemble/shared-types/page-blocks";
import { judgePageInk } from "../drawings/store.js";
import type { Prisma, PrismaClient } from "@prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;

export type InkRecordKind = "page" | "project" | "meeting";

/**
 * `content` as it is stored: ids unique, one on every top-level block, valid spaces, and the ids and
 * spaces a writer left out taken from the `previous` blocks it matches in order (the `live` document's,
 * when the page is open for co-editing). `moved` is whether the set of ids differs from `previous`'s.
 */
export function withBlocks(content: PageDocument, previous?: unknown, live?: PageDocument | null): { content: PageDocument; moved: boolean } {
  const asDoc = (value: unknown) => (value && typeof value === "object" && Array.isArray((value as PageDocument).content) ? (value as PageDocument) : null);
  const prior = asDoc(previous);
  // An open page's ids come from its live document (`live-pages.ts`) first, then from the stored copy for blocks
  // the live page changed since (typed or pasted into); `moved` is judged against the stored copy.
  const result = normalizeBlocks(content, { previous: [asDoc(live), prior] });
  return { content: result.doc, moved: !sameBlockIds(blockIdsOf(prior), result.ids) };
}

/** Whether two stored bodies hold different sets of block ids. */
export function idsMoved(before: unknown, after: unknown): boolean {
  return !sameBlockIds(blockIdsOf(before as PageDocument | null), blockIdsOf(after as PageDocument | null));
}

/** After a write whose ids `moved`: the record's ink whose block is gone is marked lost, ink whose block is back is found. */
export async function judgeInk(db: Db, space: string, kind: InkRecordKind, id: string, moved: boolean): Promise<void> {
  if (moved) await judgePageInk(db, { space, target: { kind, id } });
}
