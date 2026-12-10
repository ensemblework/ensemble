import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BrandStatus } from "@/components/brand/BrandStatus";
import { AnnotateHarnessLoader } from "@/components/files/annotate-harness/loader";
import { desktopExport } from "@/lib/desktop-export";

export const metadata: Metadata = { title: "Annotation harness", robots: { index: false } };

/** Development only: annotation on sample files with the drawing routes in memory (components/files/annotate-harness). Production answers 404. */
export default function AnnotateHarnessPage() {
  if (process.env.NODE_ENV === "production") {
    if (desktopExport()) return <BrandStatus kind="404" />;
    notFound();
  }
  return <AnnotateHarnessLoader />;
}
