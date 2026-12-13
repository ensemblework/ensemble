// app/not-found.tsx  (also rendered for notFound() calls outside the hub, and for every unknown address)
import type { Metadata } from "next";
import { headers } from "next/headers";
import { BrandStatus } from "@/components/brand/BrandStatus";
import { HubNotFoundShell } from "@/components/brand/hub-not-found-shell";
import { NOT_FOUND_SHELL_HEADER } from "@/lib/app-routes";
import { desktopExport } from "@/lib/desktop-export";
import "@/components/brand/brand-pages.css";

export const metadata: Metadata = { title: "Page not found · Ensemble", robots: { index: false } };

/**
 * An unknown address answers 404 here and keeps its URL. The middleware marks a signed-in request, which gets the
 * card inside the hub; anyone else gets the standalone page. The desktop export is static and has no request.
 */
export default async function NotFound() {
  if (!desktopExport() && (await headers()).get(NOT_FOUND_SHELL_HEADER) === "1") return <HubNotFoundShell />;
  return <BrandStatus kind="404" />;
}
