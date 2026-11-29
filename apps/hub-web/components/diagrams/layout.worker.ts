import type { DiagramModel } from "@ensemble/block-diagrams";
import { layoutDiagram, placeMissing, type LayoutFit } from "@ensemble/block-diagrams/layout";

// elkjs treats a worker that has no `document` as its own worker thread and
// then refuses to export the in-thread layout constructor. A stand-in keeps
// Reorganize off the main thread.
if (typeof document === "undefined") {
  (globalThis as { document?: object }).document = {};
}

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<{ id: number; model: DiagramModel; fit?: LayoutFit; missing?: boolean }>) => void) | null;
  postMessage: (data: unknown) => void;
};

scope.onmessage = (event) => {
  (event.data.missing ? placeMissing(event.data.model) : layoutDiagram(event.data.model, event.data.fit))
    .then((model) => scope.postMessage({ id: event.data.id, model }))
    .catch((error: unknown) => {
      scope.postMessage({ id: event.data.id, error: error instanceof Error ? error.message : "Layout failed" });
    });
};
