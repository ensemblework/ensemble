import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BrandStatus } from "@/components/brand/BrandStatus";
import { InkHarnessLoader } from "@/components/ink/harness/loader";
import { desktopExport } from "@/lib/desktop-export";

export const metadata: Metadata = { title: "Ink harness", robots: { index: false } };

/**
 * Development only: the ink layer's test harness (components/ink/harness). Production answers 404, unless
 * the build was made with ENSEMBLE_INK_HARNESS=1 to measure the stroke budget (never set in a deploy).
 */
export default function InkHarnessPage() {
  if (process.env.NODE_ENV === "production" && process.env.ENSEMBLE_INK_HARNESS !== "1") {
    if (desktopExport()) return <BrandStatus kind="404" />;
    notFound();
  }
  return <InkHarnessLoader />;
}
