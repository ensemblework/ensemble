"use client";

import { ArrowUp, CornerUpLeft, ListChecks, Lock, Paperclip, Quote, Square, Users, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { leadsStatus } from "@node/lib/rooms";
import { draftMentionParts, insertMention, matchHandles, typingMention } from "@node/lib/text";
import type { Avatar, MessageFile, NodeFull, NodePublic } from "@node/lib/types";
import { fileName, type FileQuote } from "@node/lib/original-files";
import { toastError } from "@node/lib/toast";
import { toMarkdown } from "@node/lib/chat-format";
import { useChatFormat } from "@node/lib/use-chat-format";
import { NodeAvatar, PersonAvatar } from "../node-avatar";
import { AttachButton, AttachmentShelf, DropHint, pasteFiles, useAttachments, useFileDrop } from "./attachments";
import { ModelChip } from "./model-chip";

export type MentionOption = { handle: string; label: string; detail: string; avatar?: Avatar; node?: NodePublic; person?: boolean };
const drafts = new Map<string, { body: string; private: boolean; fileQuotes: FileQuote[] }>();

/** The message being replied to, shown above the composer. */
export type ComposerReply = { id: string; author: string; excerpt: string; private: boolean };

/** A message put back into the composer (a failed one, to edit). A new `nonce` puts it back again. */
export type ComposerDraft = { nonce: number; body: string; private: boolean; files: MessageFile[]; fileQuotes?: FileQuote[] };

/**
 * Who reads what is sent. none: a chat with only my nodes. choice: a room's shared thread, where I send
 * to everyone or ask my nodes privately. private: my My crew, where everything is mine and my nodes'.
 */
export type ComposerPrivacy = "none" | "choice" | "private";

export function Composer({
  options,
  draftKey,
  placeholder,
  privatePlaceholder,
  privacy,
  extra,
  busy,
  disabled,
  disabledReason,
  reply,
  onCancelReply,
  attachHint,
  draft,
  onSend,
  onStop,
  modelNode,
}: {
  options: MentionOption[];
  draftKey: string;
  placeholder: string;
  /** The placeholder while it goes only to my nodes. */
  privatePlaceholder?: string;
  privacy: ComposerPrivacy;
  /** More buttons beside the attach button (a room's Request…). */
  extra?: ReactNode;
  busy: boolean;
  disabled?: boolean;
  disabledReason?: React.ReactNode;
  reply?: ComposerReply | null;
  onCancelReply?: () => void;
  /** Turns attachments on; says who can read what is attached here. */
  attachHint?: string;
  draft?: ComposerDraft | null;
  onSend: (body: string, isPrivate: boolean, files: MessageFile[], fileQuotes: FileQuote[]) => void;
  onStop: () => void;
  /** The node whose model, thinking and permissions the chip left of Send shows and changes (a DM's node, a crew's lead). */
  modelNode?: NodeFull | null;
}) {
  const [value, setValue] = useState(() => drafts.get(draftKey)?.body ?? "");
  const [fileQuotes, setFileQuotes] = useState<FileQuote[]>(() => drafts.get(draftKey)?.fileQuotes ?? []);
  const [cursor, setCursor] = useState(0);
  const [index, setIndex] = useState(0);
  const [isPrivate, setPrivate] = useState(() => drafts.get(draftKey)?.private ?? false);
  const area = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const format = useChatFormat(value, (next) => {
    setValue(next);
    setCursor(area.current?.selectionStart ?? next.length);
  });
  const attachments = useAttachments();
  const canAttach = Boolean(attachHint) && !disabled;
  const fileTarget = fileQuotes[0]?.target;
  const drop = useFileDrop(attachments.addFiles, canAttach);
  const blockerId = useId();
  const mentionId = useId();
  const parts = draftMentionParts(value, new Set(options.map(option => option.handle.toLowerCase())));
  const mentioned = [...new Set(parts.flatMap(part => part.mention ? [`@${part.mention}`] : []))];
  const typing = typingMention(value, cursor);
  const matches = typing ? matchHandles(options, typing.query) : [];
  // A public reply may not quote a private message, so a reply to one is private too; My crew is all private.
  const lockedPrivate = Boolean(reply?.private) || privacy === "private";
  const privateNow = isPrivate || lockedPrivate;
  const statusAsk = privacy !== "none" && leadsStatus(value);
  useEffect(() => {
    if (value || fileQuotes.length) drafts.set(draftKey, { body: value, private: privateNow, fileQuotes });
    else drafts.delete(draftKey);
  }, [draftKey, value, privateNow, fileQuotes]);
  useEffect(() => {
    const quoted = (event: Event) => {
      const { draftKey: target, quote } = (event as CustomEvent<{ draftKey: string; quote: FileQuote }>).detail;
      if (target !== draftKey) return;
      setFileQuotes(current => {
        const target = current[0]?.target;
        if (target && (target.roomId !== quote.target?.roomId || target.sessionId !== quote.target?.sessionId)) {
          toastError(new Error("These selections belong to different editors. Send the first file question before adding another destination.")); return current;
        }
        if (current.length >= 4 || quote.text.length > 12_000 || current.reduce((sum, item) => sum + item.text.length, quote.text.length) > 24_000) {
          toastError(new Error("Add up to four selections, with at most 24,000 characters in total.")); return current;
        }
        return [...current, quote];
      });
      requestAnimationFrame(() => area.current?.focus());
    };
    window.addEventListener("node:file-quote", quoted);
    return () => window.removeEventListener("node:file-quote", quoted);
  }, [draftKey]);

  const replyId = reply?.id;
  useEffect(() => {
    if (replyId) area.current?.focus();
  }, [replyId]);

  useEffect(() => {
    const element = area.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(220, element.scrollHeight)}px`;
    if (mirror.current) mirror.current.scrollTop = element.scrollTop;
  }, [value]);
  useEffect(() => setIndex(0), [typing?.query]);

  const { addExisting } = attachments;
  const draftNonce = draft?.nonce;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  useEffect(() => {
    const restored = draftRef.current;
    if (!draftNonce || !restored) return;
    setValue((current) => (current.trim() ? `${current}\n${restored.body}` : restored.body));
    setPrivate(restored.private);
    if (restored.files.length) addExisting(restored.files);
    if (restored.fileQuotes?.length) setFileQuotes(restored.fileQuotes);
    area.current?.focus();
  }, [draftNonce, addExisting]);

  const choose = (handle: string) => {
    if (!typing) return;
    const next = insertMention(value, typing.start, cursor, handle);
    setValue(next.value);
    setCursor(next.cursor);
    requestAnimationFrame(() => {
      area.current?.focus();
      area.current?.setSelectionRange(next.cursor, next.cursor);
    });
  };

  const files = attachments.files;
  const blocker = attachments.blocker;
  const canSend = Boolean(fileTarget ? value.trim() : value.trim() || files.length || fileQuotes.length) && !blocker && !disabled;

  const send = () => {
    if (!canSend) return;
    if (fileTarget && (files.length || reply)) { toastError(new Error("Send your attachments or message reply separately from this file question.")); return; }
    drafts.delete(draftKey);
    onSend(toMarkdown(value).trim(), privateNow, files, fileQuotes);
    setValue("");
    setCursor(0);
    attachments.clear();
    setFileQuotes([]);
  };

  return (
    <div className="relative mx-auto w-full max-w-[800px] shrink-0 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6 md:pb-5">
      {matches.length ? (
        <ul className="popover-in absolute bottom-full left-3 right-3 mb-2 overflow-hidden rounded-xl bg-panel p-1 shadow-pop md:left-6 md:right-auto md:w-80" role="listbox">
          {matches.map((option, at) => (
            <li key={option.handle}>
              <button
                type="button"
                onMouseDown={event => event.preventDefault()}
                onClick={() => choose(option.handle)}
                className={`flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] ${at === index ? "bg-raised" : ""}`}
              >
                {option.person ? <PersonAvatar name={option.label} size={28} /> : <NodeAvatar node={option.node} avatar={option.avatar} size={28} />}
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {option.label} <span className="text-xs font-normal text-faint">@{option.handle}</span>
                  </span>
                  <span className="block truncate text-xs text-faint">{option.detail}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {disabled && disabledReason ? <div className="mb-2 text-center text-[13px] text-muted">{disabledReason}</div> : null}
      <div {...drop.bind} className={`chat-composer relative rounded-[24px] bg-panel p-1.5 ${privateNow ? "bg-private/[.08] shadow-[inset_0_0_0_1px_rgb(var(--line))]" : "shadow-[inset_0_0_0_1px_rgb(var(--line))]"}`}>
        {drop.over ? <DropHint /> : null}
        {reply ? (
          <div className="mb-1 flex items-start gap-2 rounded-[18px] bg-raised/70 px-3 py-2 text-[13px]">
            <CornerUpLeft size={14} className="mt-0.5 shrink-0 text-faint" />
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-medium text-ink">
                Replying to {reply.author}
                {reply.private ? (
                  <span className="ml-1.5 inline-flex items-center gap-1 text-private">
                    <Lock size={10} /> private, so your reply is too
                  </span>
                ) : null}
              </span>
              <span className="line-clamp-1 text-muted">{reply.excerpt || <span className="inline-flex items-center gap-1"><Paperclip size={11} aria-hidden /> Files</span>}</span>
            </span>
            <button type="button" onClick={onCancelReply} className="rounded-md p-1 text-muted hover:bg-line/60 hover:text-ink" aria-label="Cancel reply">
              <X size={14} />
            </button>
          </div>
        ) : null}
        {statusAsk ? (
          <p className="mb-1 flex items-center gap-1.5 rounded-[18px] bg-raised/70 px-3 py-1.5 text-xs text-muted" role="status">
            <ListChecks size={13} className="shrink-0 text-muted" aria-hidden /> Ensemble answers with everyone&apos;s status card. No node is woken.
          </p>
        ) : null}
        <AttachmentShelf attachments={attachments} />
        {fileQuotes.length ? <div className="mx-1 mb-2 space-y-1.5" aria-label="Quoted file selections">{fileTarget ? <p className="px-1 text-xs text-muted" role="status">{fileTarget.kind === "session" ? `Direct to ${fileTarget.agentName} · ${fileTarget.nodeName}'s session · queued without interrupting` : `Ask ${fileTarget.nodeName} · last recorded editor`}</p> : null}{fileQuotes.map((quote, index) => <div key={index} className="flex items-start gap-2 rounded-xl border border-line bg-bg/70 px-3 py-2">
          <Quote size={14} className="mt-0.5 shrink-0 text-muted" />
          <span className="min-w-0 flex-1" title={quote.location ?? quote.source.path}><span className="block truncate text-xs font-medium">{fileName(quote.source.path)} <span className="font-normal text-muted">· {quote.from === quote.to ? `line ${quote.from}` : `lines ${quote.from}–${quote.to}`}{quote.draft ? " · unsaved" : ""}</span></span><span className="mt-0.5 line-clamp-2 whitespace-pre-wrap font-mono text-[11px] leading-5 text-muted">{quote.text}</span></span>
          <button type="button" aria-label={`Remove quoted selection from ${fileName(quote.source.path)}`} onClick={() => setFileQuotes(current => current.filter((_, at) => at !== index))} className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-ink"><X size={13} /></button>
        </div>)}<p className="px-1 text-[10px] text-muted">These selected lines and their file reference will be included in your message.</p></div> : null}
        <span id={mentionId} className="sr-only" role="status">{mentioned.length ? `Valid mentions: ${mentioned.join(", ")}` : ""}</span>
        {privacy === "choice" || privacy === "private" || blocker ? (
          <div className="mb-1 flex min-w-0 items-center gap-2 px-1 pt-0.5">
            {privacy === "choice" ? (
              <div role="radiogroup" aria-label="Who reads it" className="inline-flex shrink-0 rounded-full bg-raised/70 p-0.5 text-xs">
                <button
                  type="button"
                  role="radio"
                  aria-checked={!privateNow}
                  aria-label="Send to everyone"
                  disabled={lockedPrivate}
                  onClick={() => setPrivate(false)}
                  title="Everyone here reads it. Only a lead you name answers, in the room."
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-1 transition disabled:cursor-not-allowed disabled:opacity-50 ${privateNow ? "text-muted hover:text-ink" : "bg-panel font-medium text-ink shadow-[0_1px_2px_rgb(0_0_0/.25)]"}`}
                >
                  <Users size={12} aria-hidden />
                  <span className="sm:hidden">Everyone</span>
                  <span className="hidden sm:inline">Send to everyone</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={privateNow}
                  aria-label="Ask my nodes"
                  onClick={() => setPrivate(true)}
                  title="Only you and your nodes read it. Your lead, or the node you name, answers in My crew."
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-1 transition ${privateNow ? "bg-private/15 font-medium text-private" : "text-muted hover:text-ink"}`}
                >
                  <Lock size={12} aria-hidden />
                  <span className="sm:hidden">My nodes</span>
                  <span className="hidden sm:inline">Ask my nodes</span>
                </button>
              </div>
            ) : privacy === "private" ? (
              <span className="inline-flex min-w-0 items-center gap-1 truncate rounded-full bg-private/15 px-2.5 py-1 text-xs text-private" title="Only you and your nodes read My crew">
                <Lock size={12} className="shrink-0" aria-hidden /> <span className="truncate">Only you and your nodes</span>
              </span>
            ) : null}
            {blocker ? (
              <span id={blockerId} className="min-w-0 truncate px-1 text-xs text-warn" role="status" title={blocker}>
                {blocker}
              </span>
            ) : null}
          </div>
        ) : null}
        <div className="flex items-end gap-1">
          <div className="flex shrink-0 items-center">
            {attachHint ? <AttachButton attachments={attachments} hint={attachHint} disabled={disabled} /> : null}
            {extra}
          </div>
          <div className="mention-editor relative min-w-0 flex-1">
        <div ref={mirror} aria-hidden className="mention-copy mention-mirror pointer-events-none absolute inset-0 overflow-hidden">
          {parts.map((part, at) => part.mention ? <span key={at} className="draft-mention" data-mention={part.mention}>{part.text}</span> : <span key={at}>{part.text}</span>)}{"\n"}
        </div>
        <textarea
          ref={area}
          value={value}
          disabled={disabled}
          rows={1}
          placeholder={privateNow && privatePlaceholder ? privatePlaceholder : placeholder}
          onChange={(event) => {
            setValue(event.target.value);
            setCursor(event.target.selectionStart);
            format.onChange(event);
          }}
          onSelect={(event) => {
            setCursor((event.target as HTMLTextAreaElement).selectionStart);
            format.onSelect(event);
          }}
          onScroll={event => { if (mirror.current) { mirror.current.scrollTop = event.currentTarget.scrollTop; mirror.current.scrollLeft = event.currentTarget.scrollLeft; } }}
          onPaste={canAttach ? (event) => pasteFiles(event, attachments.addFiles) : undefined}
          onKeyDown={(event) => {
            if (matches.length) {
              if (event.key === "ArrowDown") return (event.preventDefault(), setIndex((index + 1) % matches.length));
              if (event.key === "ArrowUp") return (event.preventDefault(), setIndex((index - 1 + matches.length) % matches.length));
              if (event.key === "Enter" || event.key === "Tab") return (event.preventDefault(), choose(matches[index]!.handle));
              if (event.key === "Escape") return setCursor(-1);
            }
            if (event.key === "Escape" && reply) {
              event.preventDefault();
              onCancelReply?.();
              return;
            }
            if (format.onKeyDown(event)) return;
            // A fine pointer sends with Enter; on a touch screen Return adds a line and the button sends (spec §7).
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && !(typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches && !event.ctrlKey && !event.metaKey)) {
              event.preventDefault();
              send();
            }
          }}
          aria-label={privateNow && privatePlaceholder ? privatePlaceholder : placeholder}
          aria-describedby={mentioned.length ? mentionId : undefined}
          className="mention-copy relative block max-h-[220px] w-full resize-none bg-transparent outline-none placeholder:text-faint disabled:opacity-60"
        />
        </div>
          <div className="flex shrink-0 items-center gap-2">
          {format.inList ? <span className="hidden self-center whitespace-nowrap text-[11px] text-faint lg:inline" aria-live="polite">Enter for the next item · Ctrl/⌘+Enter to send</span> : null}
          {modelNode ? <ModelChip node={modelNode} /> : null}
          {busy && !value.trim() && !attachments.items.length ? (
            <button type="button" onClick={onStop} className="inline-flex size-9 items-center justify-center rounded-full bg-ink text-bg transition-transform duration-150 ease-out active:scale-[.96]" aria-label="Stop">
              <Square size={12} fill="currentColor" />
            </button>
          ) : (
            <button
              type="button"
              onClick={send}
              disabled={!canSend}
              title={blocker ?? undefined}
              aria-describedby={blocker ? blockerId : undefined}
              className="send-button inline-flex size-9 shrink-0 items-center justify-center rounded-full transition-[transform,opacity,filter] duration-150 ease-out hover:brightness-110 enabled:active:scale-[.96] disabled:opacity-35"
              aria-label="Send"
            >
              <ArrowUp size={18} />
            </button>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
