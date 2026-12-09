import { type StoredElement, wins } from "@ensemble/drawing";
import type { DrawApi, DrawingDocument, DrawingPageView, DrawingTarget } from "@/lib/api-draw";

/**
 * The drawing routes in memory, for the annotation harness (development only): the same contract as
 * hub-api's `/api/drawings/:kind/:id` (find or make a file's drawing with its page sizes, one page per
 * source page, reads, catch-up, and the element write merged by version), with every request logged so an
 * end-to-end run can check what was sent. Nothing here touches Files.
 */

export type HarnessRequest = { method: "document" | "open" | "page" | "changes" | "write"; target: DrawingTarget; pageId?: string; pages?: number; sizes?: Array<{ width: number; height: number }>; elements?: number };

type Page = { id: string; index: number; width: number; height: number; seq: number; rows: Map<string, { element: StoredElement; seq: number }> };
type Doc = { id: string; targetId: string; pages: Page[]; sha256: string };

export function memoryDrawApi(options: { fileSha256: string; recordedSha256?: string }): { client: DrawApi; requests: HarnessRequest[]; elements: (index: number) => StoredElement[] } {
  const requests: HarnessRequest[] = [];
  let doc: Doc | null = null;
  const now = new Date().toISOString();
  const pageView = (page: Page): DrawingPageView => ({
    id: page.id,
    documentId: doc!.id,
    position: String(page.index),
    title: `Page ${page.index + 1}`,
    seq: page.seq,
    sourcePageIndex: page.index,
    pageWidth: page.width,
    pageHeight: page.height,
    elementCount: [...page.rows.values()].filter((row) => !row.element.isDeleted).length,
    lastInput: null,
    thumbnailSeq: null,
    updatedAt: now,
    archivedAt: null,
    settings: {},
    approxBytes: 0,
    sweptThroughSeq: 0,
    budget: { elements: 2_000, limit: 4_000 },
  });
  const view = (): DrawingDocument => ({
    id: doc!.id,
    kind: "file",
    targetId: doc!.targetId,
    title: "Sample",
    sourceSha256: doc!.sha256,
    sourceChanged: doc!.sha256 !== options.fileSha256,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    pages: doc!.pages.map(pageView),
  });
  const pageOf = (pageId: string) => {
    const page = doc?.pages.find((each) => each.id === pageId);
    if (!page) throw Object.assign(new Error("Not found"), { status: 404 });
    return page;
  };
  const settle = <T,>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), 15));
  const targetInfo = (target: DrawingTarget) => ({ kind: target.kind, id: target.id, taskId: null, title: "Sample" });

  const client = {
    document: (target: DrawingTarget) => {
      requests.push({ method: "document", target });
      return settle({ document: doc ? view() : null, target: targetInfo(target) });
    },
    open: (target: DrawingTarget, sizes?: Array<{ width: number; height: number }>) => {
      requests.push({ method: "open", target, pages: sizes?.length, sizes });
      if (!sizes?.length) return Promise.reject(Object.assign(new Error("Send the size of each page of the file."), { status: 400 }));
      if (!doc) doc = { id: "harness-doc", targetId: target.id, pages: [], sha256: options.recordedSha256 ?? options.fileSha256 };
      for (let index = doc.pages.length; index < sizes.length; index += 1) {
        doc.pages.push({ id: `harness-page-${index}`, index, width: sizes[index]!.width, height: sizes[index]!.height, seq: 0, rows: new Map() });
      }
      return settle({ document: view(), target: targetInfo(target) });
    },
    page: (target: DrawingTarget, pageId: string) => {
      requests.push({ method: "page", target, pageId });
      const page = pageOf(pageId);
      return settle({ document: view(), page: pageView(page), seq: page.seq, elements: [...page.rows.values()].map((row) => row.element) });
    },
    changes: (target: DrawingTarget, pageId: string, since: number) => {
      requests.push({ method: "changes", target, pageId });
      const page = pageOf(pageId);
      return settle({ seq: page.seq, elements: [...page.rows.values()].filter((row) => row.seq > since).map((row) => row.element) });
    },
    write: (target: DrawingTarget, pageId: string, body: { clientId: string; elements: StoredElement[] }) => {
      requests.push({ method: "write", target, pageId, elements: body.elements.length });
      const page = pageOf(pageId);
      const accepted: string[] = [];
      const superseded: StoredElement[] = [];
      let wrote = false;
      for (const element of body.elements) {
        const current = page.rows.get(element.id)?.element;
        if (wins(element, current)) {
          if (!wrote) page.seq += 1;
          wrote = true;
          page.rows.set(element.id, { element, seq: page.seq });
          accepted.push(element.id);
        } else if (current) superseded.push(current);
      }
      return settle({ seq: page.seq, wrote, accepted, superseded, refused: [], kept: [] });
    },
  } as unknown as DrawApi;

  // Recorded marks made before the original changed: a drawing that already exists, made for another hash.
  if (options.recordedSha256) {
    doc = { id: "harness-doc", targetId: "", pages: [], sha256: options.recordedSha256 };
  }

  return { client, requests, elements: (index) => [...(doc?.pages[index]?.rows.values() ?? [])].map((row) => row.element) };
}
