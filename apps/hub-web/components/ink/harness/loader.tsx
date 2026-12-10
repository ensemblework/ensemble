"use client";

import dynamic from "next/dynamic";

// In a production build the condition is constant, so the harness and its import are dropped. A build made
// with ENSEMBLE_INK_HARNESS=1 keeps it, to measure the stroke budget on production React.
const Harness =
  process.env.NODE_ENV === "production" && process.env.ENSEMBLE_INK_HARNESS !== "1"
    ? () => null
    : dynamic(() => import("./ink-harness"), { ssr: false });

export function InkHarnessLoader() {
  return <Harness />;
}
