"use client";

/**
 * A link into Ensemble Node. On the web it opens that page in the Hub's Nodes tab, in this tab
 * (`/nodes/r/<room>#m-<id>`); the packaged desktop app has no Nodes tab, so there it opens Node's own site
 * in a new tab, as before.
 */
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { desktopExport } from "@/lib/desktop-export";
import { guestOrigin, hubPathFor, nodePath, standaloneUrl } from "@/lib/node-bridge";

/** Where a Node address (`https://node.ensemblework.com/r/abc#m-1`) opens from the Hub, or null when it is not one. */
export function nodeLink(url: string | null | undefined): { href: string; external: boolean } | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const origin = guestOrigin(parsed.origin);
  const page = nodePath(`${parsed.pathname}${parsed.search}${parsed.hash}`);
  if (!origin || !page) return null;
  return desktopExport() ? { href: standaloneUrl(origin, page), external: true } : { href: hubPathFor(page), external: false };
}

export function NodeLink({ url, className, iconSize = 13, children }: { url: string | null | undefined; className?: string; iconSize?: number; children: ReactNode }) {
  const link = nodeLink(url);
  if (!link) return null;
  return link.external ? (
    <a className={className} href={link.href} target="_blank" rel="noreferrer">
      {children} <ArrowUpRight size={iconSize} aria-hidden />
    </a>
  ) : (
    <Link className={className} href={link.href}>
      {children}
    </Link>
  );
}
