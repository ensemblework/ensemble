"use client";

import { useSyncExternalStore } from "react";
import type { DrawingBackground } from "@ensemble/shared-types/drawing-backgrounds";
import { drawApi, type DrawingChangedNotice, type DrawingTarget } from "../api-draw";
import { DRAWING_CHANGED_EVENT } from "../events";

/**
 * Each open target's background as its screen knows it: written by the target's drawing sync (`useDrawingSync`)
 * when its document loads or a notice changes it, and by `chooseBackground`, so the paper and the pickers on one
 * screen agree without asking the server again.
 */
const known = new Map<string, DrawingBackground>();
const listeners = new Set<() => void>();

const keyOf = (target: DrawingTarget) => `${target.kind}:${target.id}`;

export function rememberBackground(target: DrawingTarget, background: DrawingBackground): void {
  const key = keyOf(target);
  if (known.get(key) === background) return;
  known.set(key, background);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The target's background: `none` until its drawing has loaded, and for no target. */
export function useDrawingBackground(target: DrawingTarget | null): DrawingBackground {
  const key = target ? keyOf(target) : null;
  return useSyncExternalStore(
    subscribe,
    () => (key ? (known.get(key) ?? "none") : "none"),
    () => "none",
  );
}

/**
 * Sets the target's background on the server (every device shows it), at once on this screen. The answer is
 * passed to this tab's open views as the `drawing.changed` notice the server also sends, so a view that had no
 * drawing yet reads the one just made. Throws the server's refusal after putting the old background back.
 */
export async function chooseBackground(target: DrawingTarget, background: DrawingBackground): Promise<void> {
  const key = keyOf(target);
  const before = known.get(key) ?? "none";
  rememberBackground(target, background);
  try {
    const { document, target: stored } = await drawApi.setBackground(target, background);
    const page = document.pages[0];
    if (!page) return;
    const notice: DrawingChangedNotice = {
      kind: stored.kind,
      id: stored.id ?? document.id,
      taskId: stored.taskId,
      documentId: document.id,
      pageId: page.id,
      seq: page.seq,
      clientId: null,
      background: document.background,
    };
    window.dispatchEvent(new CustomEvent(DRAWING_CHANGED_EVENT, { detail: notice }));
  } catch (error) {
    rememberBackground(target, before);
    throw error;
  }
}
