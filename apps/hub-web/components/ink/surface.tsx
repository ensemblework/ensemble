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
