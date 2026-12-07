"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import type { PageMention } from "@ensemble/shared-types";
import { Fragment, useContext, type MouseEvent, type ReactNode } from "react";
import { LookupScopeContext, useLookupScope } from "@/lib/link-records";
import { linkPieces } from "@/lib/linkify";
import { mentionRanges, splitAtRanges } from "@/lib/mentions/text";
import { PlainLink, SmartLink } from "./ensemble-link";
import { LINK_CLASS } from "./link-class";
import { MentionChip } from "./mentions/mention-chip";

export { LINK_CLASS };

// A link inside something clickable (a click-to-edit field, a row that expands) opens only the link.
const stop = (event: MouseEvent) => event.stopPropagation();

/** One address. Web addresses open in a new tab; `mailto:` hands off to the mail app. */
export function TextLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  const web = /^https?:/i.test(href);
  return (
    <a href={href} {...(web ? { target: "_blank", rel: "noopener noreferrer" } : {})} className={className ?? LINK_CLASS} onClick={stop}>
      {children}
    </a>
  );
}

/**
 * One address written in text. An Ensemble link (a record, a page of this Hub, Ensemble Node) is a chip
 * that opens in this window (`ensemble-link.tsx`); with `plain` it keeps its exact text. A handle of
 * an unknown kind stays text, and any other web address opens in a new tab.
 */
export function AddressLink({ href, text, plain = false }: { href: string; text: string; plain?: boolean }) {
  const fallback = /^ensemble:/i.test(href) ? text : <TextLink href={href}>{text}</TextLink>;
  if (plain) return <PlainLink href={href} fallback={fallback}>{text}</PlainLink>;
  return <SmartLink href={href} fallback={fallback} fallbackKey={text} />;
}

/** The addresses in `text` as links; the rest stays text. With `plain`, every character stays as written. */
export function linkify(text: string, plain = false): ReactNode[] {
  return linkPieces(text).map((piece, index) => (piece.kind === "link" ? <AddressLink key={index} href={piece.href} text={piece.text} plain={plain} /> : piece.text));
}

/**
 * Plain text with clickable addresses and, when the exact `mentions` are known,
 * `@kind:Label` written as mention chips. White space and fonts come from the
 * parent, so it works inside `<pre>` and `whitespace-pre-wrap` boxes. `plain` (a log,
 * a file's own text) keeps every address as written instead of drawing chips.
 */
export function LinkifiedText({ text, mentions, plain = false }: { text: string; mentions?: PageMention[] | null; plain?: boolean }) {
  const ranges = mentions?.length ? mentionRanges(text, mentions) : [];
  // Inside a Markdown message the message's share of record lookups applies; on its own, this text has its own.
  const parent = useContext(LookupScopeContext);
  const own = useLookupScope();
  return (
    <LookupScopeContext.Provider value={parent ?? own}>
      {splitAtRanges(text, ranges).map((piece, index) =>
        piece.range?.mention ? <MentionChip key={index} mention={piece.range.mention} /> : <Fragment key={index}>{linkify(piece.text, plain)}</Fragment>,
      )}
    </LookupScopeContext.Provider>
  );
}
