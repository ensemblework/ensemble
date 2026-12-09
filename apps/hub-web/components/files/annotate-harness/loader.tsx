"use client";

import dynamic from "next/dynamic";

// In a production build the condition is constant, so the harness and its import are dropped.
const Harness = process.env.NODE_ENV === "production" ? () => null : dynamic(() => import("./annotate-harness"), { ssr: false });

export function AnnotateHarnessLoader() {
  return <Harness />;
}
