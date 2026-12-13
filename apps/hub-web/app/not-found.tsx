// app/not-found.tsx  (also rendered for notFound() calls outside the hub, and for every unknown address)
import type { Metadata } from "next";
import { BrandStatus } from "@/components/brand/BrandStatus";
import "@/components/brand/brand-pages.css";

export const metadata: Metadata = { title: "Page not found · Ensemble", robots: { index: false } };

/**
 * An unknown address answers 404 here and keeps its URL, with the standalone page. It must stay static: Next renders
 * the root not-found inside every route, and a request API here (`headers()`, `cookies()`) turns every page rendered
 * on demand (`/pages/[id]`, `/tasks/[id]`, ...) from static to dynamic at runtime, which answers 500 on every one.
 */
export default function NotFound() {
  return <BrandStatus kind="404" />;
}
