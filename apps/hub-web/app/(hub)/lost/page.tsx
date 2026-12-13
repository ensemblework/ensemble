import type { Metadata } from "next";
import { BrandStatus } from "@/components/brand/BrandStatus";
import "@/components/brand/brand-pages.css";

export const metadata: Metadata = { title: "Page not found · Ensemble", robots: { index: false, follow: false } };

/** The desktop app's page for an address it does not have. On the web an unknown address gets `app/not-found.tsx`, which shows this card inside the hub when signed in. */
export default function LostPage() {
  return <BrandStatus kind="404" shell />;
}
