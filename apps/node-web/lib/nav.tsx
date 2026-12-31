"use client";

/**
 * Node's links and navigation. On the standalone site they are Next's own. In the Hub's native view
 * (lib/native.ts) the Hub provides them: Node keeps naming its own pages (`/r/abc`), and the Hub shows them
 * at its own addresses (`/nodes/r/abc`), so one ⌘K, back button and address bar serve both.
 */
import NextLink from "next/link";
import { useParams as useNextParams, usePathname as useNextPathname, useRouter as useNextRouter, useSearchParams as useNextSearchParams } from "next/navigation";
import { createContext, forwardRef, use, type ComponentProps } from "react";

type Router = ReturnType<typeof useNextRouter>;
type Search = ReturnType<typeof useNextSearchParams>;

export type NodeNav = {
  /** Node's page: its path, query and route parameters (`{ roomId }` on `/r/:roomId`). */
  pathname: string;
  search: Search;
  params: Record<string, string>;
  router: Router;
  /** The Hub's address for a Node page, for a link's `href`. */
  href: (path: string) => string;
};

const Nav = createContext<NodeNav | null>(null);
export const NodeNavProvider = Nav.Provider;

export function useRouter(): Router {
  const next = useNextRouter();
  return use(Nav)?.router ?? next;
}

export function usePathname(): string {
  const next = useNextPathname();
  const nav = use(Nav);
  return nav ? nav.pathname : next;
}

export function useSearchParams(): Search {
  const next = useNextSearchParams();
  return use(Nav)?.search ?? next;
}

export function useParams<T extends Record<string, string | string[]> = Record<string, string | string[]>>(): T {
  const next = useNextParams<T>();
  const nav = use(Nav);
  return (nav ? nav.params : next) as T;
}

type LinkProps = ComponentProps<typeof NextLink>;

/** Next's Link; in the native view a Node path becomes the Hub's address for it. */
export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link({ href, ...props }, ref) {
  const nav = use(Nav);
  const target = nav && typeof href === "string" && href.startsWith("/") && !href.startsWith("//") ? nav.href(href) : href;
  return <NextLink ref={ref} href={target} {...props} />;
});
