"use client";
import { useEffect, useState } from "react";
export const cx = (...values: Array<string | false | undefined | null>) => values.filter(Boolean).join(" ");
/** Ensemble's LocalSpinner, as the Hub's viewers use it: at least 14 px, shown after 250 ms (styled by the app's `.m-local-spinner`). */
export function Spinner({ size = 16, className }: { size?: number; className?: string }) {
  const [shown, setShown] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setShown(true), 250); return () => clearTimeout(timer); }, []);
  const pixels = Math.max(14, size);
  return <span aria-label="Loading preview" role="status" className={cx("m-local-spinner-slot", className)} data-visible={shown ? "1" : "0"} style={{ width: pixels, height: pixels }}><span className="m-local-spinner" aria-hidden /></span>;
}
