"use client";

import dynamic from "next/dynamic";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Editor } from "@tiptap/core";
import type { PageMention } from "@ensemble/shared-types";
import { inItemView } from "@/lib/api";
import type { DrawingRouteKind } from "@/lib/api-draw";
import { useOpenModuleState } from "@/lib/module-flag";

/**
 * Where ink goes on a page, a task's page, a project page or meeting notes (docs/stylus-drawing-build.md, D2).
 * This part loads with every page editor and stays small: a wrapper around the editor that never remounts, and
 * two empty slots (the tool row's dock, the status line). The ink layer itself (`page-ink-layer.tsx`, with
 * `components/ink` and its stylesheet) is a chunk of its own, loaded only while the drawings module is on, and
 * attaches to the wrapper by reference: with drawings off a page downloads none of it and listens to nothing.
 */

export type PageRef = { kind: string; id: string };

export type TapRoutes = {
  /** A pen tap on a mention: as its click (ProseMirror opens mentions from mouse events). */
  onMention?: (mention: PageMention) => void;
  /** A pen tap on a link: `click()` on a link inside the editable page does not follow it. */
  navigate?: (href: string) => void;
};

/** The host's elements the ink layer works in: the surface, and the places its tool row and status line go. */
export type PageInkSlots = { wrapper: HTMLDivElement; dock: HTMLDivElement; status: HTMLDivElement };

const ROUTE_KINDS: Record<string, DrawingRouteKind> = { page: "page", task: "task", project: "project", meeting: "meeting" };

const PageInkLayer = dynamic(() => import("./page-ink-layer").then((mod) => mod.PageInkLayer), { ssr: false });

export function PageInk({ page, editable, editor, onMention, navigate, children }: { page?: PageRef; editable: boolean; editor: Editor | null; children: ReactNode } & TapRoutes) {
  const drawings = useOpenModuleState("drawings") === true;
  const kind = page ? (ROUTE_KINDS[page.kind] ?? null) : null;
  // A shared item or a public link cannot read the owner's modules: its ink loads, and the API answers 404
  // when drawings is off there. A public link only reads it (the layer's mode is off; the API refuses writes).
  const active = Boolean(page) && kind !== null && (inItemView() || drawings);
  const wrapper = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const [slots, setSlots] = useState<PageInkSlots | null>(null);
  useLayoutEffect(() => {
    if (wrapper.current && dock.current && status.current) setSlots({ wrapper: wrapper.current, dock: dock.current, status: status.current });
  }, []);
  return (
    <div ref={wrapper}>
      <div ref={dock} className="contents" />
      <div ref={status} className="contents" />
      {children}
      {active && slots && editor && page && kind ? <PageInkLayer page={page} kind={kind} editable={editable} slots={slots} editor={editor} onMention={onMention} navigate={navigate} /> : null}
    </div>
  );
}
