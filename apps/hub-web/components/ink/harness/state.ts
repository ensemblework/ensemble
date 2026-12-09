"use client";

import { useCallback, useState } from "react";
import type { InkChangeMeta, InkElement } from "../index";

/** The harness's stand-in for the sync layer: elements per frame, and what the layer emitted. */
export type Log = { frame: string; meta: InkChangeMeta; ids: string[] };

export const frames = new Map<string, InkElement[]>();
export const log: Log[] = [];

export function useFrameElements(frame: string, initial?: () => InkElement[]): [InkElement[], (changed: InkElement[], meta: InkChangeMeta) => void] {
  const [elements, setElements] = useState<InkElement[]>(() => {
    const start = frames.get(frame) ?? initial?.() ?? [];
    frames.set(frame, start);
    return start;
  });
  const onChange = useCallback(
    (changed: InkElement[], meta: InkChangeMeta) => {
      log.push({ frame, meta, ids: changed.map((element) => element.id) });
      setElements((current) => {
        const byId = new Map(current.map((element) => [element.id, element]));
        for (const element of changed) byId.set(element.id, element);
        const next = [...byId.values()];
        frames.set(frame, next);
        return next;
      });
    },
    [frame],
  );
  return [elements, onChange];
}
