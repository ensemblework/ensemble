"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

/**
 * Links to Ensemble's own records in text, drawn as chips of the mention family (docs/02 §8): the
 * kind's icon, the record's title (looked up when the text only has an address or a handle), a task's
 * status, and a quiet chip for one this space does not have. A plain click opens it in this window
 * with the Hub's router, the same in a browser tab and in the desktop app; Cmd, Ctrl or a middle
 * click keep the browser's new tab, because every chip has a real `href`. Other Ensemble
 * environments open there, in a new tab. Every in-app href is rebuilt from the record or page it names
 * (`lib/ensemble-links.ts`) and checked again with `hubHref` before it is drawn.
 */
import { QueryClientContext, useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Circle, CircleAlert, CircleCheck, CircleDashed, CircleDot, CirclePause, CircleSlash, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { memo, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type ComponentType, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, inItemView, type NodeShelf } from "@/lib/api";
import { HUB_ORIGINS, NODE_ORIGINS, ensembleLink, hubHref, meaningfulLabel, pairedNodeOrigin, shortId, type EnsembleLink, type LinkKind } from "@/lib/ensemble-links";
import { STATUS } from "@/lib/format";
import { useRecordLook, type RecordLook } from "@/lib/link-records";
import { KIND_LABEL } from "@/lib/mentions/menu";
import { guestOrigin } from "@/lib/node-bridge";
import { EnsembleIcon } from "./agent-icon";
import { LINK_CLASS } from "./link-class";
import { kindIcon } from "./mentions/mention-icons";
import { useNodeDestination, useOpenInOwnSpace } from "./nodes/node-link";
import { NODE_SHELF_KEY } from "./nodes/node-shelf";
import { CodeLayer, codeLayerProps, useLayerZ } from "./ui";

type Icon = LucideIcon | ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

const KIND_NAME: Record<string, string> = { ...KIND_LABEL, board: "Board", room: "Node chat" };
const kindName = (kind: string): string => KIND_NAME[kind] ?? "Record";

/** Words that only repeat the kind (`task`, `the page`): the chip shows the title instead. */
const kindWords = (kind: string): string[] => {
  const name = kindName(kind).toLowerCase();
  return [kind, `${kind}s`, name, `${name}s`, `the ${name}`, `this ${name}`];
};

const STATUS_ICON: Record<string, LucideIcon> = {
  proposed: CircleDashed,
  todo: Circle,
  in_progress: CircleDot,
  waiting_approval: CirclePause,
  blocked: CircleAlert,
  done: CircleCheck,
  dropped: CircleSlash,
};

/** A task's status in words, as the board says it (`lib/format.ts`), or null. */
export const taskStatusLabel = (status: string | null | undefined): string | null => (status ? (STATUS as Record<string, { label: string }>)[status]?.label ?? null : null);

const MISSING_REASON = "Not in this space. It may be in Trash, in another space, or not shared with you.";

// A link inside something clickable (a click-to-edit field, a row that expands) opens only the link.
const stop = (event: MouseEvent) => event.stopPropagation();

const noSubscription = () => () => undefined;
/** This Hub's origin; null while rendering on the server, so the first client render matches it. */
function useOrigin(): string | null {
  return useSyncExternalStore(noSubscription, () => window.location.origin, () => null);
}

const clean = (label: string | null | undefined): string => (label ?? "").replace(/^@+/, "").replace(/\s+/g, " ").trim();

type Shown = {
  kind: string;
  icon: Icon;
  title: string;
  state: "ready" | "loading" | "missing";
  /** A task's status key (`in_progress`), for its icon and words. */
  status?: string | null;
  /** The record's own title when the chip shows the writer's words instead. */
  fullTitle?: string;
  kindLabel: string;
};

type Open = { kind: "app"; href: string } | { kind: "own-space"; href: string; onClick: (event: MouseEvent<HTMLAnchorElement>) => void } | { kind: "new-tab"; href: string; host: string } | null;

/** The tooltip and the accessible name. The name starts with the words on the chip (WCAG 2.5.3). */
function describe(shown: Shown, open: Open): { tip: string; name: string } {
  const status = taskStatusLabel(shown.status);
  const what = [shown.kindLabel, status].filter(Boolean).join(", ");
  const full = shown.fullTitle && shown.fullTitle !== shown.title ? shown.fullTitle : null;
  const away = open?.kind === "new-tab" ? `opens ${open.host} in a new tab` : null;
  return {
    tip: [full ?? shown.title, [what, away && away.charAt(0).toUpperCase() + away.slice(1)].filter(Boolean).join(" · ")].filter(Boolean).join("\n"),
    name: [shown.title, full, what, away].filter(Boolean).join(", "),
  };
}

/**
 * A chip this space has no record for: a button that is not a link. Why it is unavailable is its
 * accessible description, always, and on screen while it is hovered, has focus or was tapped or
 * clicked (a click keeps it open; a tap elsewhere, leaving it or Escape closes it).
 */
function MissingChip({ shown, card }: { shown: Shown; card: boolean }) {
  const reasonId = useId();
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = hover || focus || pinned;
  const [box, setBox] = useState<{ left: number; top: number } | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const codeLayer = useContext(CodeLayer);
  const z = useLayerZ(130);
  const IconView = shown.icon as ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  const close = () => {
    setHover(false);
    setFocus(false);
    setPinned(false);
  };
  useEffect(() => {
    if (!open || !anchor.current) return setBox(null);
    const rect = anchor.current.getBoundingClientRect();
    const width = Math.min(280, window.innerWidth - 16);
    setBox({ left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), top: rect.bottom + 6 });
    // A tap or click anywhere else closes it (a tapped button does not always take focus, so blur is not enough).
    const outside = (event: PointerEvent) => {
      if (!anchor.current?.contains(event.target as Node)) close();
    };
    window.addEventListener("scroll", close, true);
    document.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("scroll", close, true);
      document.removeEventListener("pointerdown", outside);
    };
  }, [open]);
  const body = card ? (
    <>
      <span className="record-card-icon" aria-hidden="true">
        <IconView className="record-card-glyph" aria-hidden />
      </span>
      <span className="record-card-title">{shown.title}</span>
      <span className="record-card-meta">Not in this space</span>
    </>
  ) : (
    <>
      <IconView className="record-link-icon" aria-hidden />
      <span className="record-link-title">{shown.title}</span>
      <span className="record-link-note">{" unavailable"}</span>
    </>
  );
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={card ? "record-card" : "record-link"}
        data-kind={shown.kind}
        data-state="missing"
        aria-describedby={reasonId}
        onClick={(event) => {
          stop(event);
          setPinned(true);
        }}
        onFocus={() => setFocus(true)}
        onBlur={() => {
          setFocus(false);
          setPinned(false);
        }}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.stopPropagation();
            close();
          }
        }}
      >
        {body}
      </button>
      {/* The description, read with the chip and kept out of its name and of the text around it. */}
      <span id={reasonId} hidden>
        {MISSING_REASON}
      </span>
      {open && box && typeof document !== "undefined"
        ? createPortal(
            // What the description says, on screen; assistive technology reads the description instead.
            <div aria-hidden="true" className="record-link-tip" data-record-tip="" {...codeLayerProps(codeLayer)} style={{ position: "fixed", left: box.left, top: box.top, zIndex: z }}>
              {MISSING_REASON}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/** One chip: inline in a line of text, or with `card` a one-line card of its own. */
export function LinkChip({ shown, open: wanted, card = false }: { shown: Shown; open: Open; card?: boolean }) {
  // The last check before an in-app href is drawn: one path on this origin, or no link at all.
  const open: Open = wanted && wanted.kind !== "new-tab" && !hubHref(wanted.href) ? null : wanted;
  if (shown.state === "missing") return <MissingChip shown={shown} card={card} />;
  const { tip, name } = describe(shown, open);
  const status = shown.status ? STATUS_ICON[shown.status] : undefined;
  const statusLabel = taskStatusLabel(shown.status);
  const IconView = (status ?? shown.icon) as ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  const meta = [shown.kindLabel, statusLabel].filter(Boolean).join(" · ");
  const body = card ? (
    <>
      <span className="record-card-icon" aria-hidden="true">
        <IconView className="record-card-glyph" aria-hidden />
      </span>
      <span className="record-card-title">{shown.title}</span>
      <span className="record-card-meta">{meta}</span>
      {open?.kind === "new-tab" ? <ArrowUpRight className="record-card-out" aria-hidden /> : null}
    </>
  ) : (
    <>
      <IconView className="record-link-icon" aria-hidden />
      <span className="record-link-title">{shown.title}</span>
      {open?.kind === "new-tab" ? <ArrowUpRight className="record-link-out" aria-hidden /> : null}
    </>
  );
  const attrs = { className: card ? "record-card" : "record-link", "data-kind": shown.kind, "data-state": shown.state, "data-status": shown.status ?? undefined, title: tip };
  if (!open) return <span {...attrs}>{body}</span>;
  if (open.kind === "app") {
    return (
      <Link href={open.href} prefetch={false} {...attrs} aria-label={name} onClick={stop}>
        {body}
      </Link>
    );
  }
  if (open.kind === "own-space") {
    return (
      <a href={open.href} {...attrs} aria-label={name} onClick={(event) => { stop(event); open.onClick(event); }}>
        {body}
      </a>
    );
  }
  return (
    <a href={open.href} target="_blank" rel="noopener noreferrer" {...attrs} aria-label={name} onClick={stop}>
      {body}
    </a>
  );
}

/** What a record chip shows: the writer's words when they name it, else the title the Hub knows. */
function recordShown(link: Extract<EnsembleLink, { to: "record" }>, label: string | null | undefined, written: string, look: RecordLook): Shown {
  const named = meaningfulLabel(label, written, kindWords(link.kind)) ? clean(label) : link.label ?? null;
  // Before the title is known (or when it cannot be), the kind and the start of the id tell links apart.
  const placeholder = look.state === "missing" ? kindName(link.kind) : `${kindName(link.kind)} ${shortId(link.id)}`.trim();
  const title = named ?? look.title ?? placeholder;
  return {
    kind: link.kind,
    icon: kindIcon(link.kind, look.title ?? named ?? ""),
    title,
    state: look.state === "missing" ? "missing" : look.state === "loading" && !named ? "loading" : "ready",
    status: link.kind === "task" && look.state === "found" ? look.status ?? null : null,
    fullTitle: look.title,
    kindLabel: kindName(link.kind),
  };
}

function LiveRecord({ link, label, written, card }: { link: Extract<EnsembleLink, { to: "record" }>; label?: string | null; written: string; card?: boolean }) {
  const look = useRecordLook(link.kind, link.id);
  return <LinkChip shown={recordShown(link, label, written, look)} open={{ kind: "app", href: link.href }} card={card} />;
}

const NODE_PAGE = /^\/(?:nodes\/)?r\/[^/?#]+/;

/** A link into Ensemble Node: the Nodes tab, your own space's from a space shared with you, or Node's site (`node-link.tsx`). */
function NodeChip({ link, label, written, fallback }: { link: Extract<EnsembleLink, { to: "node" }>; label?: string | null; written: string; fallback: ReactNode }) {
  const destination = useNodeDestination()(link.target);
  const ownSpace = useOpenInOwnSpace();
  if (!destination) return <>{fallback}</>;
  const path = link.target.startsWith("/") ? link.target : new URL(link.target).pathname;
  const room = NODE_PAGE.test(path);
  const kind: LinkKind | "ensemble" = room ? "room" : "ensemble";
  const named = meaningfulLabel(label, written, kindWords(kind)) ? clean(label) : null;
  const shown: Shown = { kind, icon: room ? kindIcon("room") : EnsembleIcon, title: named ?? (room ? "Node chat" : "Ensemble Node"), state: "ready", kindLabel: room ? "Node chat" : "Ensemble Node" };
  const open: Open =
    destination.mode === "tab"
      ? { kind: "app", href: destination.href }
      : destination.mode === "own-space"
        ? { kind: "own-space", href: destination.href, onClick: (event) => ownSpace(destination, event) }
        : { kind: "new-tab", href: destination.href, host: new URL(destination.href).host };
  return <LinkChip shown={shown} open={open} />;
}

/** The section of the Hub a page link opens, as its name: `/settings?tab=…` is Settings. */
export function sectionName(pathname: string): string {
  const first = pathname.split("/")[1] ?? "";
  return SECTION[first] ?? (first ? first.charAt(0).toUpperCase() + first.slice(1).replace(/-/g, " ") : "Ensemble");
}

const SECTION: Record<string, string> = {
  today: "Today",
  board: "Board",
  "needs-me": "Needs me",
  meetings: "Meeting notes",
  recap: "Weekly recap",
  runs: "Runs",
  context: "Context",
  skills: "Skills",
  code: "Agents",
  diagrams: "Diagrams",
  plots: "Plots",
  files: "Files",
  metrics: "Metrics",
  connect: "Editors",
  settings: "Settings",
  shared: "Shared with you",
  "shared-by-me": "Shared by you",
  "morning-brief": "Morning brief",
  workspace: "Runs",
};

function elsewhereShown(link: Extract<EnsembleLink, { to: "elsewhere" }>, label: string | null | undefined, written: string): Shown {
  const kind = link.kind ?? "ensemble";
  const named = meaningfulLabel(label, written, link.kind ? kindWords(link.kind) : []) ? clean(label) : null;
  const what = link.kind ? kindName(link.kind) : "Ensemble";
  return { kind, icon: link.kind ? kindIcon(link.kind) : EnsembleIcon, title: named ?? `${what} on ${link.host}`, state: "ready", kindLabel: what };
}

type LinkProps = {
  href: string;
  /** The writer's words for the link (`[words](href)`); none for a bare address. */
  label?: string | null;
  /** A paragraph that is only this link: a one-line card instead of a chip. */
  card?: boolean;
  /** What the text shows when the address is not an Ensemble link, or not one that is drawn here. */
  fallback: ReactNode;
  /** What `fallback` shows, as text: a chip draws again only when this, the address or the words change. */
  fallbackKey?: string;
};

/**
 * Whether an address could be this environment's Node site when that is not one of Ensemble's hosted
 * pairs (a server of your own, development): a web address on an origin that is neither this Hub's nor
 * one of Ensemble's.
 */
function mayBeOwnNode(href: string, origin: string | null): boolean {
  if (!/^https?:\/\//i.test(href.trim())) return false;
  try {
    const at = new URL(href.trim()).origin;
    return at !== origin && !HUB_ORIGINS.includes(at) && !NODE_ORIGINS.includes(at) && !pairedNodeOrigin(origin);
  } catch {
    return false;
  }
}

const nodeUrlOf = (shelf: NodeShelf) => shelf.nodeUrl ?? null;

/** Such an address watches only the Nodes shelf's `nodeUrl` (never fetching it, and not its counts), so it turns into a Node chip once the shell has it. */
function OwnNodeLink({ origin, ...props }: LinkProps & { origin: string | null }) {
  const shelf = useQuery({ queryKey: NODE_SHELF_KEY, queryFn: api.nodeShelf, enabled: false, select: nodeUrlOf });
  const link = ensembleLink(props.href, { origin, nodeOrigin: guestOrigin(shelf.data) });
  return <Drawn link={link} href={props.href} label={props.label} card={props.card} fallback={props.fallback} live />;
}

/** Ensemble's hosted Hubs know their Node site (`pairedNodeOrigin`); other addresses need no Node at all. */
function LiveLink(props: LinkProps) {
  const origin = useOrigin();
  if (mayBeOwnNode(props.href, origin)) return <OwnNodeLink {...props} origin={origin} />;
  const link = ensembleLink(props.href, { origin, nodeOrigin: pairedNodeOrigin(origin) });
  return <Drawn link={link} href={props.href} label={props.label} card={props.card} fallback={props.fallback} live />;
}

function StaticLink({ href, label, card, fallback }: LinkProps) {
  const origin = useOrigin();
  return <Drawn link={ensembleLink(href, { origin, nodeOrigin: pairedNodeOrigin(origin) })} href={href} label={label} card={card} fallback={fallback} live={false} />;
}

function Drawn({ link, href, label, card, fallback, live }: { link: EnsembleLink | null; href: string; label?: string | null; card?: boolean; fallback: ReactNode; live: boolean }) {
  if (!link) return <>{fallback}</>;
  const shared = inItemView();
  switch (link.to) {
    case "record": {
      if (live) return <LiveRecord link={link} label={label} written={href} card={card} />;
      // A shared item or public link cannot reach the owner's records: the chip is not a link there.
      return <LinkChip shown={recordShown(link, label, href, { state: "unknown" })} open={shared ? null : { kind: "app", href: link.href }} card={card} />;
    }
    case "node":
      return live && !card ? <NodeChip link={link} label={label} written={href} fallback={fallback} /> : <>{fallback}</>;
    case "page": {
      if (card || shared) return <>{fallback}</>;
      // A page link the writer named stays words in the text, opening in this window.
      if (meaningfulLabel(label, href)) {
        return (
          <Link href={link.href} prefetch={false} className={LINK_CLASS} onClick={stop}>
            {label}
          </Link>
        );
      }
      return <LinkChip shown={{ kind: "ensemble", icon: EnsembleIcon, title: sectionName(link.pathname), state: "ready", kindLabel: "Ensemble" }} open={{ kind: "app", href: link.href }} />;
    }
    case "elsewhere":
      return <LinkChip shown={elsewhereShown(link, label, href)} open={{ kind: "new-tab", href: link.url, host: link.host }} card={card} />;
  }
}

/**
 * An address shown exactly as written (a log, a file's text): an Ensemble record or Hub page still
 * opens in this window; anything else shows `fallback`.
 */
export function PlainLink({ href, children, fallback }: { href: string; children: ReactNode; fallback: ReactNode }) {
  const origin = useOrigin();
  const link = ensembleLink(href, { origin, nodeOrigin: pairedNodeOrigin(origin) });
  const to = hubHref(link?.to === "record" || link?.to === "page" ? link.href : null);
  if (!to || inItemView()) return <>{fallback}</>;
  return (
    <Link href={to} prefetch={false} className={LINK_CLASS} onClick={stop}>
      {children}
    </Link>
  );
}

function SmartLinkView(props: LinkProps) {
  const live = Boolean(useContext(QueryClientContext)) && !inItemView();
  return live ? <LiveLink {...props} /> : <StaticLink {...props} />;
}

/**
 * An address in text. An Ensemble link becomes a chip (or with `card`, a card); any other address
 * shows `fallback`. Without a query client (a test, a page outside the app) titles are not looked up.
 * Memoised on the address and words, so a reply that is still streaming does not draw its chips again.
 */
export const SmartLink = memo(SmartLinkView, (before, after) => before.href === after.href && before.label === after.label && before.card === after.card && before.fallbackKey === after.fallbackKey);
