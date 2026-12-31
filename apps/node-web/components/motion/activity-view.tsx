"use client";

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

/**
 * One moving agent mark per view, as Ensemble's docs/BRAND.md asks: lists keep still cues and only one
 * visible cue moves. Marks that may move join the nearest view (the chat timeline, the work panel); the lowest
 * one on screen, the newest work, moves and the others keep the still knot. Outside a view a mark moves on its own.
 */
class Lead {
  private marks = new Map<Element, boolean>();
  private lead: Element | null = null;
  private listeners = new Set<() => void>();
  private observer: IntersectionObserver | null = null;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  current = () => this.lead;

  join(element: Element) {
    if (!this.observer && typeof IntersectionObserver !== "undefined") {
      this.observer = new IntersectionObserver((entries) => {
        for (const entry of entries) if (this.marks.has(entry.target)) this.marks.set(entry.target, entry.isIntersecting);
        this.choose();
      });
    }
    this.marks.set(element, !this.observer);
    this.observer?.observe(element);
    this.choose();
    return () => {
      this.observer?.unobserve(element);
      this.marks.delete(element);
      if (!this.marks.size) { this.observer?.disconnect(); this.observer = null; }
      this.choose();
    };
  }

  private choose() {
    let next: Element | null = null;
    for (const [element, seen] of this.marks) {
      if (seen && (!next || next.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)) next = element;
    }
    if (next === this.lead) return;
    this.lead = next;
    for (const listener of this.listeners) listener();
  }
}

const View = createContext<Lead | null>(null);
const none = () => () => {};
const nobody = () => null;

export function ActivityView({ children }: { children: ReactNode }) {
  const [lead] = useState(() => new Lead());
  return <View value={lead}>{children}</View>;
}

export const useInActivityView = () => useContext(View) !== null;

/** Whether the mark on `element` may move: always outside a view, inside one only while it leads. */
export function useMovesHere(element: Element | null, wants: boolean): boolean {
  const view = useContext(View);
  useEffect(() => {
    if (!view || !element || !wants) return;
    return view.join(element);
  }, [view, element, wants]);
  const lead = useSyncExternalStore(view?.subscribe ?? none, view?.current ?? nobody, nobody);
  return !view || (wants && element !== null && lead === element);
}
