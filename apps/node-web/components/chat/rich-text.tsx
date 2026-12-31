/** @jsxRuntime automatic */

import { createContext, Fragment, useContext, type CSSProperties, type MouseEvent } from "react";
import type { Avatar } from "@node/lib/types";
import { NodeGlyph } from "../node-avatar";
import { ENSEMBLE_APP } from "@node/lib/config";
import { routeHubClick } from "@node/lib/embed-client";
import { formatEntityText, type EntityRef } from "@node/lib/entity-text";
import { BULLETS } from "@node/lib/chat-format";
import { blocks, boldParts } from "@node/lib/markdown";
import { linkTarget, pieces } from "@node/lib/text";
import { linkLabel } from "@node/lib/link-label";
import { Globe, Square, SquareCheck } from "lucide-react";
import { CodeBlock } from "./code-block";
import { RichTable } from "./rich-table";
import { asset } from "@node/lib/config";

/** Who a handle is in the open conversation, so its mentions show its face and colour (GrokBot). */
export type MentionLook = { avatar?: Avatar; person?: boolean };
export const MentionLooks = createContext<ReadonlyMap<string, MentionLook>>(new Map());

function Mention({ text, handle }: { text: string; handle: string }) {
  const look = useContext(MentionLooks).get(handle);
  if (look?.avatar) {
    return (
      <span className="mention node-ink" data-mention={handle} style={{ "--node": look.avatar.color } as CSSProperties}>
        <NodeGlyph avatar={look.avatar} size={16} />
        {text.replace(/^@/, "")}
      </span>
    );
  }
  return <span className={`mention ${look?.person ? "mention-person" : "node-ink"}`} data-mention={handle}>{text}</span>;
}

function Inline({ text, handles }: { text: string; handles: ReadonlySet<string> }) {
  return (
    <>
      {boldParts(text).map((part, index) => {
        const inner = pieces(part.text, handles).map((piece, at) => {
          if (piece.code) {
            return (
              <code key={at} className="rounded-[5px] bg-ink/[.08] px-[0.35em] py-[0.1em] font-mono text-[0.86em]">
                {piece.text}
              </code>
            );
          }
          if (piece.link) {
            const target = linkTarget(piece.link, ENSEMBLE_APP);
            // A bare link (its text is the address) reads as a chip: GitHub items as "owner/repo #12".
            const chip = piece.text === piece.link && !target.here ? linkLabel(piece.link) : null;
            if (chip) {
              return (
                <a key={at} href={target.href} target="_blank" rel="noopener noreferrer" onClick={event => routeHubClick(event, target.href)} className="link-chip" title={piece.link} data-link-kind={chip.kind}>
                  {chip.kind === "github" ? <span className="link-chip-mark" style={{ maskImage: `url(${asset("/providers/github.svg")})`, WebkitMaskImage: `url(${asset("/providers/github.svg")})` }} aria-hidden /> : <Globe size={12} className="shrink-0 opacity-70" aria-hidden />}
                  <span className="truncate">{chip.label}</span>
                </a>
              );
            }
            return (
              <a key={at} href={target.href} {...(target.here ? {} : { target: "_blank", rel: "noopener noreferrer", onClick: (event: MouseEvent<HTMLAnchorElement>) => routeHubClick(event, target.href) })} className="font-medium text-ink underline decoration-ink/30 underline-offset-[3px] transition-colors duration-100 hover:decoration-ink">
                {piece.text}
              </a>
            );
          }
          return piece.mention ? (
            <Mention key={at} text={piece.text} handle={piece.mention} />
          ) : (
            <Fragment key={at}>{piece.text}</Fragment>
          );
        });
        return part.bold ? <strong key={index}>{inner}</strong> : <Fragment key={index}>{inner}</Fragment>;
      })}
    </>
  );
}

/**
 * A message body: Markdown blocks with mentions, links and code. `small` for text inside a card.
 * With `refs` (a node's message), records show by title (lib/entity-text.ts): record links show
 * their label and a known id its title, linked, unless `showIds`. `streaming` holds back a
 * half-written id at the end. `kindLinks` (a node's messages, briefs and reports on cards) shows a
 * record link nobody named (`ensemble://task/…` with no title the message knows) as its kind, linked. `labelHeadings` shows headings as small labels, as cards name their parts
 * (a packet's "## Goal").
 */
export function RichText({
  text,
  handles,
  small = false,
  refs,
  showIds = false,
  streaming = false,
  kindLinks = false,
  labelHeadings = false,
  document = false,
}: {
  text: string;
  handles: ReadonlySet<string>;
  small?: boolean;
  refs?: readonly EntityRef[];
  showIds?: boolean;
  streaming?: boolean;
  kindLinks?: boolean;
  labelHeadings?: boolean;
  document?: boolean;
}) {
  // Only a node's own words are formatted; what people write shows as they wrote it.
  const shown = refs || kindLinks ? formatEntityText(text, refs ?? [], { showIds, streaming, app: ENSEMBLE_APP, kindLinks }) : text;
  return (
    <div className={`min-w-0 max-w-full space-y-2 break-words ${small ? "text-[13.5px] leading-[20px]" : "text-[15px] leading-[22px]"}`}>
      {blocks(shown).map((block, index) => {
        if (block.kind === "heading" && labelHeadings) return <p key={index} className="pt-1 text-[11px] font-medium text-muted">{block.text}</p>;
        if (block.kind === "heading" && document) {
          const Heading = (["h1", "h2", "h3", "h4"] as const)[block.level - 1] ?? "h4";
          return <Heading key={index} className={`font-semibold ${block.level === 1 ? "text-2xl" : block.level === 2 ? "text-xl" : "text-lg"}`}><Inline text={block.text} handles={handles} /></Heading>;
        }
        // Headings (spec §6.1): 18 and 16 px, then body size, all semibold, with room above.
        if (block.kind === "heading") return <p key={index} className={`font-semibold ${index ? "!mt-3.5" : ""} ${small ? "" : block.level === 1 ? "text-[18px] leading-6" : block.level === 2 ? "text-[16px] leading-[22px]" : ""}`}>{<Inline text={block.text} handles={handles} />}</p>;
        if (block.kind === "code") return <CodeBlock key={index} code={block.text} lang={block.lang} streaming={streaming} />;
        if (block.kind === "quote") return <blockquote key={index} className="border-l-2 border-line pl-3 text-muted"><Inline text={block.text} handles={handles} /></blockquote>;
        if (block.kind === "table") return <RichTable key={index} table={block} cell={(cell) => <Inline text={cell} handles={handles} />} streaming={streaming} />;
        if (block.kind === "list") {
          const first = block.items[0];
          const flat = block.items.every((item, at) => !item.depth && item.task === null && item.ordered === block.ordered && (!item.ordered || item.number === (first?.number ?? 1) + at));
          if (flat) {
            const List = block.ordered ? "ol" : "ul";
            return (
              <List key={index} start={block.ordered && first && first.number !== 1 ? first.number : undefined} className={`space-y-1 pl-5 marker:text-faint ${block.ordered ? "list-decimal" : "list-disc"}`}>
                {block.items.map((item, at) => (
                  <li key={at}>
                    <Inline text={item.text} handles={handles} />
                  </li>
                ))}
              </List>
            );
          }
          // Nested, mixed or task lists: each item keeps its own marker, its number as written and its depth.
          return (
            <ul key={index} role="list" className="space-y-1">
              {block.items.map((item, at) => (
                <li key={at} className="flex gap-2" style={item.depth ? { paddingLeft: `${item.depth * 1.25}rem` } : undefined}>
                  <span className={`shrink-0 text-faint ${item.ordered ? "min-w-[1.25rem] text-right tabular-nums" : "w-3 text-center"}`} aria-hidden={!item.ordered || undefined}>
                    {item.task !== null ? (item.task ? <SquareCheck size={14} className="mt-1 inline text-muted" aria-label="Done" role="img" /> : <Square size={14} className="mt-1 inline text-muted" aria-label="Open" role="img" />) : item.ordered ? `${item.number}.` : BULLETS[item.depth % BULLETS.length]}
                  </span>
                  <span className="min-w-0 flex-1 whitespace-pre-wrap">
                    <Inline text={item.text} handles={handles} />
                  </span>
                </li>
              ))}
            </ul>
          );
        }
        return (
          <p key={index} className="whitespace-pre-wrap">
            <Inline text={block.text} handles={handles} />
          </p>
        );
      })}
    </div>
  );
}
