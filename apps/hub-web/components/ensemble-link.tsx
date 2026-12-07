"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

/**
 * Links to Ensemble's own records in text, drawn as chips of the mention family (docs/02 §8): the
 * kind's icon, the record's title (looked up when the text only has an address or a handle), a task's
 * status, and a quiet chip for one this space does not have. A plain click opens it in this window
 * with the Hub's router, the same in a browser tab and in the desktop app; Cmd, Ctrl or a middle
 * click keep the browser's new tab, because every chip has a real `href`. Other Ensemble
 * environments open there, in a new tab.
 */
import { QueryClientContext } from "@tanstack/react-query";
import { ArrowUpRight, Circle, CircleAlert, CircleCheck, CircleDashed, CircleDot, CirclePause, CircleSlash, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useContext, useSyncExternalStore, type ComponentType, type MouseEvent, type ReactNode } from "react";
import { inItemView } from "@/lib/api";
import { ensembleLink, meaningfulLabel, shortId, type EnsembleLink, type LinkKind } from "@/lib/ensemble-links";
import { useRecordLook, type RecordLook } from "@/lib/link-records";
import { KIND_LABEL } from "@/lib/mentions/menu";
import { guestOrigin } from "@/lib/node-bridge";
import { EnsembleIcon } from "./agent-icon";
import { LINK_CLASS } from "./link-class";
import { kindIcon } from "./mentions/mention-icons";
import { useNodeDestination, useOpenInOwnSpace } from "./nodes/node-link";
import { useNodesTab } from "./nodes/node-shelf";

type Icon = LucideIcon | ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

const KIND_NAME: Record<string, string> = { ...KIND_LABEL, board: "Board", room: "Node chat" };
const kindName = (kind: string): string => KIND_NAME[kind] ?? "Record";

/** Words that only repeat the kind (`task`, `the page`): the chip shows the title instead. */
const kindWords = (kind: string): string[] => {
  const name = kindName(kind).toLowerCase();
  return [kind, `${kind}s`, name, `${name}s`, `the ${name}`, `this ${name}`];
};

const TASK_STATUS: Record<string, { label: string; icon: LucideIcon }> = {
  proposed: { label: "Proposed", icon: CircleDashed },
  todo: { label: "To do", icon: Circle },
  in_progress: { label: "In progress", icon: CircleDot },
  waiting_approval: { label: "Waiting on you", icon: CirclePause },
  blocked: { label: "Blocked", icon: CircleAlert },
  done: { label: "Done", icon: CircleCheck },
  dropped: { label: "Dropped", icon: CircleSlash },
};

/** A task's status in words (`in_progress` is "In progress"), or null. */
export const taskStatusLabel = (status: string | null | undefined): string | null => (status ? TASK_STATUS[status]?.label ?? null : null);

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

function describe(shown: Shown, open: Open): { tip: string; name: string } {
  const status = shown.status ? TASK_STATUS[shown.status]?.label : null;
  const what = [shown.kindLabel, status].filter(Boolean).join(", ");
  if (shown.state === "missing") {
    return {
      tip: `${shown.title}\n${shown.kindLabel} not in this space. It may be in Trash, in another space, or not shared with you.`,
      name: `${shown.kindLabel} unavailable: ${shown.title}`,
    };
  }
  const full = shown.fullTitle && shown.fullTitle !== shown.title ? shown.fullTitle : shown.title;
  const away = open?.kind === "new-tab" ? `Opens ${open.host} in a new tab` : null;
  return {
    tip: [full, [what, away].filter(Boolean).join(" · ")].filter(Boolean).join("\n"),
    name: `${what}: ${full}${away ? `. ${away}` : ""}`,
  };
}

/** One chip: inline in a line of text, or with `card` a one-line card of its own. */
export function LinkChip({ shown, open, card = false }: { shown: Shown; open: Open; card?: boolean }) {
  const { tip, name } = describe(shown, open);
  const status = shown.status ? TASK_STATUS[shown.status] : undefined;
  const IconView = (status?.icon ?? shown.icon) as ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  const base = card ? "record-card" : "record-link";
  const meta = [shown.kindLabel, status?.label].filter(Boolean).join(" · ");
  const body = card ? (
    <>
      <span className="record-card-icon" aria-hidden="true">
        <IconView className="record-card-glyph" aria-hidden />
      </span>
      <span className="record-card-title">{shown.title}</span>
      <span className="record-card-meta">{shown.state === "missing" ? "Unavailable" : meta}</span>
      {open?.kind === "new-tab" ? <ArrowUpRight className="record-card-out" aria-hidden /> : null}
    </>
  ) : (
    <>
      <IconView className="record-link-icon" aria-hidden />
      <span className="record-link-title">{shown.title}</span>
      {shown.state === "missing" ? <span className="record-link-note">{" unavailable"}</span> : null}
      {open?.kind === "new-tab" ? <ArrowUpRight className="record-link-out" aria-hidden /> : null}
    </>
  );
  const attrs = { className: base, "data-kind": shown.kind, "data-state": shown.state, "data-status": shown.status ?? undefined, title: tip };
  if (!open || shown.state === "missing") return <span {...attrs}>{body}</span>;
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
function recordShown(link: Extract<EnsembleLink, { to: "record" }>, label: string | null | undefined, look: RecordLook): Shown {
  const named = meaningfulLabel(label, link.href, kindWords(link.kind)) ? clean(label) : link.label ?? null;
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

function LiveRecord({ link, label, card }: { link: Extract<EnsembleLink, { to: "record" }>; label?: string | null; card?: boolean }) {
  const look = useRecordLook(link.kind, link.id);
  return <LinkChip shown={recordShown(link, label, look)} open={{ kind: "app", href: link.href }} card={card} />;
}

const NODE_PAGE = /^\/(?:nodes\/)?r\/[^/?#]+/;

function NodeChip({ link, label, card, fallback }: { link: Extract<EnsembleLink, { to: "node" }>; label?: string | null; card?: boolean; fallback: ReactNode }) {
  const destination = useNodeDestination()(link.target);
  const ownSpace = useOpenInOwnSpace();
  if (!destination) return <>{fallback}</>;
  const path = link.target.startsWith("/") ? link.target : new URL(link.target).pathname;
  const room = NODE_PAGE.test(path);
  const kind: LinkKind | "ensemble" = room ? "room" : "ensemble";
  const named = meaningfulLabel(label, link.target, kindWords(kind)) ? clean(label) : null;
  const shown: Shown = { kind, icon: room ? kindIcon("room") : EnsembleIcon, title: named ?? (room ? "Node chat" : "Ensemble Node"), state: "ready", kindLabel: room ? "Node chat" : "Ensemble Node" };
  const open: Open =
    destination.mode === "tab"
      ? { kind: "app", href: destination.href }
      : destination.mode === "own-space"
        ? { kind: "own-space", href: destination.href, onClick: (event) => ownSpace(destination, event) }
        : { kind: "new-tab", href: destination.href, host: new URL(destination.href).host };
  return <LinkChip shown={shown} open={open} card={card} />;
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

function elsewhereShown(link: Extract<EnsembleLink, { to: "elsewhere" }>, label: string | null | undefined): Shown {
  const kind = link.kind ?? "ensemble";
  const named = meaningfulLabel(label, link.url, link.kind ? kindWords(link.kind) : []) ? clean(label) : null;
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
};

function LiveLink({ href, label, card, fallback }: LinkProps) {
  const origin = useOrigin();
  const { shelf } = useNodesTab();
  const link = ensembleLink(href, { origin, nodeOrigin: guestOrigin(shelf.data?.nodeUrl) });
  return <Drawn link={link} label={label} card={card} fallback={fallback} live />;
}

function StaticLink({ href, label, card, fallback }: LinkProps) {
  const origin = useOrigin();
  return <Drawn link={ensembleLink(href, { origin, nodeOrigin: null })} label={label} card={card} fallback={fallback} live={false} />;
}

function Drawn({ link, label, card, fallback, live }: { link: EnsembleLink | null; label?: string | null; card?: boolean; fallback: ReactNode; live: boolean }) {
  if (!link) return <>{fallback}</>;
  const shared = inItemView();
  switch (link.to) {
    case "record": {
      if (live) return <LiveRecord link={link} label={label} card={card} />;
      // A shared item or public link cannot reach the owner's records: the chip is not a link there.
      return <LinkChip shown={recordShown(link, label, { state: "unknown" })} open={shared ? null : { kind: "app", href: link.href }} card={card} />;
    }
    case "node":
      return live && !card ? <NodeChip link={link} label={label} fallback={fallback} /> : <>{fallback}</>;
    case "page": {
      if (card || shared) return <>{fallback}</>;
      // A page link the writer named stays words in the text, opening in this window.
      if (meaningfulLabel(label, link.href)) {
        return (
          <Link href={link.href} prefetch={false} className={LINK_CLASS} onClick={stop}>
            {label}
          </Link>
        );
      }
      return <LinkChip shown={{ kind: "ensemble", icon: EnsembleIcon, title: sectionName(link.pathname), state: "ready", kindLabel: "Ensemble" }} open={{ kind: "app", href: link.href }} />;
    }
    case "elsewhere":
      return <LinkChip shown={elsewhereShown(link, label)} open={{ kind: "new-tab", href: link.url, host: link.host }} card={card} />;
  }
}

/**
 * An address shown exactly as written (a log, a file's text): an Ensemble record or Hub page still
 * opens in this window; anything else shows `fallback`.
 */
export function PlainLink({ href, children, fallback }: { href: string; children: ReactNode; fallback: ReactNode }) {
  const link = ensembleLink(href, { origin: useOrigin(), nodeOrigin: null });
  const to = link?.to === "record" || link?.to === "page" ? link.href : null;
  if (!to || inItemView()) return <>{fallback}</>;
  return (
    <Link href={to} prefetch={false} className={LINK_CLASS} onClick={stop}>
      {children}
    </Link>
  );
}

/**
 * An address in text. An Ensemble link becomes a chip (or with `card`, a card); any other address
 * shows `fallback`. Without a query client (a test, a page outside the app) titles are not looked up.
 */
export function SmartLink(props: LinkProps) {
  const live = Boolean(useContext(QueryClientContext)) && !inItemView();
  return live ? <LiveLink {...props} /> : <StaticLink {...props} />;
}
