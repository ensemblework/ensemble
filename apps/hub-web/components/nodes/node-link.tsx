"use client";

/**
 * Links into Ensemble Node from the rest of the Hub (Needs me, the top bar's activity). Where the Nodes tab is
 * offered they open that page there, in this tab (`/nodes/r/<room>#m-<id>`). In a space shared with you, which has
 * no Nodes tab, they open your own space on that page. A server whose Hub has no tab opens Node's own site in a new
 * tab. The packaged desktop app (local-only, which has no Node) shows no link.
 */
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { api } from "@/lib/api";
import { desktopExport } from "@/lib/desktop-export";
import { guestOrigin, guestPathFor, hubPathFor, isNodesPath, nodePath, standaloneUrl } from "@/lib/node-bridge";
import { switchSpace } from "@/lib/spaces";
import { useToast } from "@/components/toast";
import { useNodesTab } from "./node-shelf";

/** `site`: Node's own address for the same page, where it is known. */
export type NodeDestination = { href: string; mode: "tab" | "own-space" | "site"; site?: string };
export type NodeLinkContext = { offered: boolean; guest: boolean; desktop: boolean; nodeUrl: string | null | undefined };

/**
 * Where a link into Node goes: `target` is a Hub address under `/nodes` or an address on Node's site
 * (`https://node.ensemblework.com/r/abc#m-1`). Null when it is neither, or when Node is not reachable from here.
 */
export function nodeDestination(target: string | null | undefined, context: NodeLinkContext): NodeDestination | null {
  if (!target || context.desktop) return null;
  let page: string | null = null;
  let origin = guestOrigin(context.nodeUrl);
  if (target.startsWith("/")) {
    const url = new URL(target, "https://hub.invalid");
    page = isNodesPath(url.pathname) ? guestPathFor(url.pathname, url.search, url.hash) : null;
  } else {
    try {
      const url = new URL(target);
      origin = guestOrigin(url.origin);
      page = origin ? nodePath(`${url.pathname}${url.search}${url.hash}`) : null;
    } catch {
      page = null;
    }
  }
  if (!page) return null;
  const site = origin ? standaloneUrl(origin, page) : undefined;
  if (context.offered) return { href: hubPathFor(page), mode: "tab", ...(site ? { site } : {}) };
  if (context.guest) return { href: hubPathFor(page), mode: "own-space", ...(site ? { site } : {}) };
  return site ? { href: site, mode: "site", site } : null;
}

/** Opens `path` (a `/nodes` address) in the person's own space: a space shared with you has no Nodes tab. */
export async function openInOwnSpace(path: string): Promise<void> {
  const { spaces } = await api.spaces();
  const own = spaces.find((space) => space.primary) ?? spaces[0];
  if (!own) throw new Error("No space of your own to open Ensemble Node in.");
  await switchSpace(own.id, path);
}

/** `nodeDestination` for this Hub: whether the tab is offered, and whether this is a space shared with you. */
export function useNodeDestination(): (target: string | null | undefined) => NodeDestination | null {
  const { offered, shelf } = useNodesTab();
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000 });
  const context: NodeLinkContext = { offered, guest: Boolean(shell.data?.space?.shared), desktop: desktopExport(), nodeUrl: shelf.data?.nodeUrl };
  return (target) => nodeDestination(target, context);
}

/** The click of a link that opens the person's own space on a Node page; a failure says so. */
export function useOpenInOwnSpace(): (destination: NodeDestination, event: MouseEvent<HTMLAnchorElement>) => void {
  const toast = useToast();
  return (destination, event) => {
    event.preventDefault();
    void openInOwnSpace(destination.href).catch((error: Error) => toast(error.message, { tone: "error" }));
  };
}

/** A link into Node, by `nodeDestination`; `onOpen` runs as it opens (a panel closing); `label` names it apart from links with the same words. */
export function NodeLink({ url, className, iconSize = 13, onOpen, label, children }: { url: string | null | undefined; className?: string; iconSize?: number; onOpen?: () => void; label?: string; children: ReactNode }) {
  const destination = useNodeDestination()(url);
  const ownSpace = useOpenInOwnSpace();
  if (!destination) return null;
  if (destination.mode === "site") {
    return (
      <a className={className} href={destination.href} target="_blank" rel="noreferrer" onClick={onOpen} aria-label={label}>
        {children} <ArrowUpRight size={iconSize} aria-hidden />
      </a>
    );
  }
  if (destination.mode === "own-space") {
    return (
      <a className={className} href={destination.href} aria-label={label} onClick={(event) => { onOpen?.(); ownSpace(destination, event); }}>
        {children}
      </a>
    );
  }
  return (
    <Link className={className} href={destination.href} onClick={onOpen} aria-label={label}>
      {children}
    </Link>
  );
}
