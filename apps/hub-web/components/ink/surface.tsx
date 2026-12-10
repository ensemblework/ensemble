"use client";

import { type HTMLAttributes, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { useInkContext } from "./context";
import { attachInput } from "./driver";

export type InkSurfaceProps = HTMLAttributes<HTMLDivElement> & {
  /**
   * Where a pen tap on a link, button, form control, or mention goes, instead of the default (`focus()` for
   * a text field, `click()` otherwise; `defaultInkTap`). A page routes mentions to its own handler here.
   */
  onTap?: (target: HTMLElement) => void;
};

/**
 * The area that listens for ink input, wrapped around the host's content (an editor's scroller, a React
 * Flow canvas, a file viewer). Pointers the layer does not take reach the content unchanged.
 */
export function InkSurface({ className, children, onTap, ...rest }: InkSurfaceProps) {
  const { store } = useInkContext();
  const ref = useRef<HTMLDivElement>(null);
  const tapRef = useRef(onTap);
  useLayoutEffect(() => {
    tapRef.current = onTap;
  });
  const ui = useSyncExternalStore(store.subscribeUi, store.ui, store.ui);
  const busy = useSyncExternalStore(store.subscribeBusy, store.busy, store.busy);

  useEffect(() => {
    const surface = ref.current;
    if (!surface) return;
    return attachInput(surface, store, { onTap: () => tapRef.current });
  }, [store]);

  const fingers = ui.fingerDraws || (ui.mode === "draw" && !ui.penSeen);
  return (
    <div
      {...rest}
      ref={ref}
      className={className ? `ink-surface ${className}` : "ink-surface"}
      data-ink-keys=""
      data-ink-mode={ui.mode}
      data-ink-tool={ui.tool}
      data-ink-busy={busy ? "" : undefined}
      data-ink-fingers={fingers && ui.mode !== "off" ? "" : undefined}
    >
      {children}
    </div>
  );
}

const SURFACE_ATTRS = ["data-ink-keys", "data-ink-mode", "data-ink-tool", "data-ink-busy", "data-ink-fingers"] as const;

/**
 * The surface on an element the host owns, for a host that must not remount its content when ink arrives (a
 * page's editor, wrapped before the ink layer's code has loaded): the same input and the same state attributes
 * as `InkSurface`, set on `element`, and taken off again when the layer goes.
 */
export function useInkSurface(element: HTMLElement | null, options: { className?: string; onTap?: (target: HTMLElement) => void } = {}): void {
  const { store } = useInkContext();
  const tapRef = useRef(options.onTap);
  useLayoutEffect(() => {
    tapRef.current = options.onTap;
  });
  const ui = useSyncExternalStore(store.subscribeUi, store.ui, store.ui);
  const busy = useSyncExternalStore(store.subscribeBusy, store.busy, store.busy);
  const className = options.className ? `ink-surface ${options.className}` : "ink-surface";

  useEffect(() => {
    if (!element) return;
    return attachInput(element, store, { onTap: () => tapRef.current });
  }, [element, store]);

  useLayoutEffect(() => {
    if (!element) return;
    const classes = className.split(/\s+/).filter(Boolean);
    element.classList.add(...classes);
    element.setAttribute("data-ink-keys", "");
    return () => {
      element.classList.remove(...classes);
      for (const name of SURFACE_ATTRS) element.removeAttribute(name);
    };
  }, [element, className]);

  const fingers = ui.fingerDraws || (ui.mode === "draw" && !ui.penSeen);
  useLayoutEffect(() => {
    if (!element) return;
    element.setAttribute("data-ink-mode", ui.mode);
    element.setAttribute("data-ink-tool", ui.tool);
    if (busy) element.setAttribute("data-ink-busy", "");
    else element.removeAttribute("data-ink-busy");
    if (fingers && ui.mode !== "off") element.setAttribute("data-ink-fingers", "");
    else element.removeAttribute("data-ink-fingers");
  }, [element, ui.mode, ui.tool, busy, fingers]);
}
