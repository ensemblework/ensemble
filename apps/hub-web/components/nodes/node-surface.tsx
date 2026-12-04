"use client";

import { createContext, use, useState, type ReactNode } from "react";

const Surface = createContext<{
  target: HTMLDivElement | null;
  attach: (target: HTMLDivElement | null) => void;
}>({ target: null, attach: () => undefined });

/** One frame owns Node's browser lease, even when its surface is inside Settings. */
export function NodeSurfaceProvider({ children }: { children: ReactNode }) {
  const [target, attach] = useState<HTMLDivElement | null>(null);
  return <Surface value={{ target, attach }}>{children}</Surface>;
}

export const useNodeSurface = () => use(Surface);

export function NodeSurface({ className }: { className: string }) {
  const { attach } = useNodeSurface();
  return <div ref={attach} className={className} data-node-surface />;
}
