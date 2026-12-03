"use client";
// app/error.tsx: route-level error boundary (the root layout, theme and fonts stay mounted)
import { useEffect } from "react";
import { ApiError } from "@/lib/api";
import { FailureScreen } from "@/components/load-error";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  const cause = typeof navigator !== "undefined" && navigator.onLine === false
    ? new TypeError("Failed to fetch")
    : error instanceof ApiError ? error : new ApiError("The page could not be opened.", 500);
  return <FailureScreen error={cause} onRetry={reset} />;

}
