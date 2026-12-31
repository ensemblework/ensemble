"use client";

import { Check, CircleAlert, Clock3, CornerUpLeft, Ellipsis, Handshake, ListTree, Lock, MessageSquareShare, Paperclip, Pin, PinOff, RefreshCw, Reply, Send, SmilePlus, SquareCheckBig, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { canDelete, canPin, canReact, isDeleted, messagePreview, reactionRows, reactionsOf, wideReply } from "@node/lib/chat";
import { ENSEMBLE_APP, ENSEMBLE_LINKS } from "@node/lib/config";
import { useDeleteMessage, usePin, useReact } from "@node/lib/hooks";
import { clock, TOOL_LABEL } from "@node/lib/text";
import { formatEntityText, messageRefs, readableBody } from "@node/lib/entity-text";
import { mediaItems } from "@node/lib/evidence";
import { canShare, sharedLabel, type RoomTab } from "@node/lib/rooms";
import type { HelperThread } from "@node/lib/threads";
import { toast, toastError } from "@node/lib/toast";
import { messageTurn } from "@node/lib/trace";
import type { Member, Message, MessageFile, NodePublic, PeerRequest, ReplyTo, RoomKind, ToolChip } from "@node/lib/types";
import { messageTask } from "@node/lib/work";
import { NodeGlyph, nodeTint, PersonAvatar } from "../node-avatar";
import { External, LinkMark } from "../ui";
import { useOpensInHub } from "@node/lib/embed-client";
import { EvidenceGallery } from "./evidence";
import { MessageFiles } from "./file-chips";
import { ApprovalCard } from "./approval-card";
import { HelperThreadChip } from "./helper-thread";
import { CopyButton } from "./code-block";
import { RichText } from "./rich-text";
import { StepsRow } from "./steps-row";
import { RunCard } from "./run-card";
import { PlanCard } from "./plan-card";
import { WorkReceipt } from "./receipt";
import { AskLine } from "./ask-tray";
import { isAsk } from "@node/lib/work-tree";
import { RequestCard, StatusCardsMessage } from "./room-cards";
import { DecisionLine, DeclinedLine, DigestCard, PageRoleLine, ResultCard, RoomEventsExtras, SpaceOfferCard } from "./room-work";
import { OriginalFilesCard, SentFileQuotes } from "../files/cards";

export type MessageContext = {
  meId: string;
  roomId: string;
  roomTitle: string;
  roomKind: RoomKind;
  handles: ReadonlySet<string>;
  nodes: Map<string, NodePublic>;
  people: Map<string, Extract<Member, { kind: "person" }>>;
  /** The eight reactions this server offers. */
  reactions: readonly string[];
  pinned: ReadonlySet<string>;
  onReply: (message: Message) => void;
  onJump: (messageId: string) => void;
  /** A message that was not sent: send it again as it was, or put it back in the composer. */
  onRetry: (message: Message) => void;
  onEdit: (message: Message) => void;
  /** Cards of plan steps, by plan: shown inside the plan card. */
  inPlan: Map<string, Message[]>;
  /** Helpers' threads a message brought in, shown under it (lib/threads.ts). */
  threadsOf?: (message: Message) => HelperThread[];
  /** A helper's thread by the helper's node id: a plan's helper step links to it. */
  helperOf?: (nodeId: string) => HelperThread | undefined;
  onHelper?: (thread: HelperThread) => void;
  /** In a room with other people: the tab shown (Room, or my My crew). */
  tab?: RoomTab;
  /** A peer request as the room's list has it (my own card's id, its plan). */
  requestOf?: (requestId: string) => PeerRequest | undefined;
  /** Share to room, as me or through my lead (`lead`: whether I have one here). */
  onShare?: (message: Message, as: "me" | "lead") => void;
  myLead?: NodePublic | null;
  /** The Room's copy of a message of mine shared from My crew. */
  sharedCopyOf?: (messageId: string) => Message | undefined;
  /** A session's newest card in this conversation: it keeps the session's line (who manages it, Hand to…) once its run ended. */
  sessionCardOf?: (sessionId: string) => string | undefined;
  /** A run's card here, by its job: a run's question card links to it and names its agent. */
  runCardOf?: (jobId: string) => Message | undefined;
  /** The card in the chat for one of a run's questions, by its decision: the run card then leaves it out. */
  decisionCardOf?: (decisionId: string) => string | undefined;
  /** In a room with other people: shows another view of the room (its Board). */
  onView?: (view: "board") => void;
  /** The space that holds the room's work, when it has one: tasks and pages there open in it. */
  spaceId?: string | null;
  /** In a chat with only my nodes: asks them to save a file I attached on my computer (a reply to its message, in the composer). */
  onAskSave?: (message: Message, file: MessageFile) => void;
  /** Opens the trace of the turn that posted a message of one of my own nodes (lib/trace.ts). */
  onTrace?: (turnId: string) => void;
  /**
   * Opens a plan or a run in the work panel. With it, plans and runs leave one line in the chat (a
   * receipt, components/chat/receipt.tsx); without it (the panel itself, a detached card) they show in full.
   */
  onOpenWork?: (messageId: string | null) => void;
  /** The card open in the work panel: its receipt is highlighted. */
  workOpen?: string | null;
  /** Whether a plan or run waits on one of my answers. */
  askingOf?: (message: Message) => boolean;
  /** Opens a waiting question in the strip above the composer (it also shows in full in the chat). */
  onAsk?: (messageId: string) => void;
  /** The question the strip names. */
  askOpen?: string | null;
  /** A message of mine sent while its node was working: that node's name, until its next turn starts (spec §4.5). */
  readsNext?: (message: Message) => string | null;
  /** A failed turn's Retry, only on the newest one my own message started (spec §4.2; lib/chat.ts `retryAfterFailure`). */
  retryAfter?: (message: Message) => (() => void) | null;
};

const appLink = (href: string | null | undefined) => (href ? (href.startsWith("http") ? href : `${ENSEMBLE_APP}${href}`) : null);

/** The Ensemble task a node's message is about (one assigned to it), opening in Ensemble. */
function TaskChip({ message, ctx }: { message: Message; ctx: MessageContext }) {
  const task = messageTask(message.data);
  const href = task ? ENSEMBLE_LINKS.inSpace(`/tasks/${encodeURIComponent(task.id)}`, ctx.spaceId) : null;
  const inHub = useOpensInHub(href);
  if (!task || !href) return null;
  return (
    <External
      href={href}
      className="mt-1.5 inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-md bg-ink/[.05] px-2 py-1 text-xs transition-colors duration-100 hover:bg-ink/10"
      title="Open the task in Ensemble"
      data-task-chip
    >
      <SquareCheckBig size={13} className="shrink-0 text-muted" aria-hidden />
      <span className="shrink-0 text-muted">Task</span>
      <span className="min-w-0 truncate font-medium">{task.title}</span>
      {task.due ? <span className="shrink-0 text-muted">· due {task.due}</span> : null}
      <LinkMark inHub={inHub} size={11} className="text-muted" />
    </External>
  );
}

/** What a reply used in Ensemble: one line ("Used 4 tools") that opens into the list, so ordinary chats stay clean. */
/** Tools a node uses to write to another room or another node: they read as a quiet line (GrokBot's "Messaged"). */
const MESSAGING = new Set(["node_post", "node_delegate"]);

/** "Posted in “Design review”.": one quiet line under the bubble, its room's mentions and links working. */
function MessagedLine({ tool, handles }: { tool: ToolChip; handles: ReadonlySet<string> }) {
  const summary = tool.summary ? formatEntityText(tool.summary, tool.refs, { plain: true }) : TOOL_LABEL(tool.name);
  const link = appLink(tool.href);
  const body = <><Send size={12} className="shrink-0" aria-hidden /><span className="min-w-0 [&_p]:inline [&>div]:inline"><RichText text={summary} handles={handles} small /></span></>;
  const style = `mt-1.5 inline-flex max-w-full items-center gap-1.5 px-1 text-xs [&_*]:!text-[12px] [&_*]:!leading-4 ${tool.state === "failed" ? "text-danger" : "text-faint"}`;
  return link ? <External href={link} className={`${style} hover:text-ink`}>{body}</External> : <span className={style} data-messaged>{body}</span>;
}

/** A reply's tool calls: the messages it sent elsewhere as quiet lines, the rest as its folded steps row (spec §4.4). */
function Messaged({ tools, handles }: { tools: ToolChip[]; handles: ReadonlySet<string> }) {
  const messaged = tools.filter((tool) => MESSAGING.has(tool.name));
  if (!messaged.length) return null;
  return <div className="flex flex-col items-start">{messaged.map((tool) => <MessagedLine key={tool.id} tool={tool} handles={handles} />)}</div>;
}

function ReplySteps({ tools }: { tools: ToolChip[] }) {
  const steps = tools.filter((tool) => !MESSAGING.has(tool.name));
  return steps.length ? <StepsRow steps={steps} appOrigin={ENSEMBLE_APP} /> : null;
}

/** Who wrote a message in a crew or a room (spec §4.1): a 16 px face, the name in its colour, the time; DMs have none. */
export function NameLine({ node, name, person, asker, owner, time, pinned, onlyYou }: { node?: NodePublic; name: string; person?: boolean; asker?: boolean; owner?: string | null; time?: string; pinned?: boolean; onlyYou?: boolean }) {
  return (
    <div className="mb-1 flex flex-wrap items-center gap-x-1.5 px-1 text-[12.5px] leading-4">
      {node ? <NodeGlyph avatar={node.avatar} size={16} /> : asker ? <Handshake size={14} className="text-muted" aria-hidden /> : person ? <PersonAvatar name={name} size={16} /> : null}
      <span className={`font-medium ${node ? "node-ink" : "text-muted"}`}>{name}</span>
      {owner ? <span className="text-faint">· {owner}&apos;s node</span> : null}
      {time ? <span className="text-[11px] tabular-nums text-faint">{clock(time)}</span> : null}
      {pinned ? (
        <span className="inline-flex items-center gap-1 text-[11px] text-muted">
          <Pin size={10} /> pinned
        </span>
      ) : null}
      {onlyYou ? (
        <span className="inline-flex items-center gap-1 text-[11px] text-private">
          <Lock size={10} /> only you
        </span>
      ) : null}
    </div>
  );
}

/** Who wrote a message, as a short label for quotes and search results. */
export function authorLabel(message: Pick<Message, "authorKind" | "authorAccountId" | "authorNodeId">, ctx: Pick<MessageContext, "meId" | "nodes" | "people">): string {
  if (message.authorKind === "system") return "Ensemble";
  if (message.authorNodeId) return ctx.nodes.get(message.authorNodeId)?.name ?? "A node";
  if (message.authorAccountId === ctx.meId) return "You";
  return ctx.people.get(message.authorAccountId)?.name ?? "Someone";
}

/** What a reply quotes: shown above the reply, and above the composer while writing one. */
export function replyOf(message: Message, ctx: Pick<MessageContext, "meId" | "nodes" | "people">): ReplyTo {
  return {
    id: message.id,
    seq: message.seq,
    authorKind: message.authorKind,
    handle: message.authorNodeId ? (ctx.nodes.get(message.authorNodeId)?.slug ?? null) : (ctx.people.get(message.authorAccountId)?.handle ?? null),
    excerpt: messagePreview(message).slice(0, 160),
  };
}

function ReplyQuote({ reply, onJump, mine }: { reply: ReplyTo; onJump: (id: string) => void; mine: boolean }) {
  return (
    <button
      type="button"
      onClick={() => onJump(reply.id)}
      className={`mb-1 flex max-w-full items-start gap-1.5 rounded-xl bg-raised/60 px-2.5 py-1.5 text-left text-xs text-muted transition-colors duration-100 hover:bg-raised hover:text-ink ${mine ? "ml-auto" : ""}`}
      title="Go to the message"
    >
      <CornerUpLeft size={12} className="mt-0.5 shrink-0 text-faint" />
      <span className="min-w-0">
        <span className="font-medium text-ink">{reply.handle ? `@${reply.handle}` : reply.authorKind === "node" ? "A node" : "Someone"}</span>{" "}
        <span className="line-clamp-2 break-words">{reply.excerpt || <span className="inline-flex items-center gap-1"><Paperclip size={11} aria-hidden /> Files</span>}</span>
      </span>
    </button>
  );
}

function Reactions({ message, ctx, mine }: { message: Message; ctx: MessageContext; mine: boolean }) {
  const react = useReact();
  const rows = reactionRows(reactionsOf(message), ctx.reactions, ctx.meId, (id) => ctx.people.get(id)?.name ?? "Someone");
  if (!rows.length) return null;
  return (
    <div className={`mt-1 flex flex-wrap gap-1 ${mine ? "justify-end" : ""}`}>
      {rows.map((row) => (
        <button
          key={row.emoji}
          type="button"
          title={row.names}
          aria-label={`${row.emoji} ${row.count}: ${row.names}. ${row.mine ? "Take back yours" : "Add yours"}`}
          aria-pressed={row.mine}
          onClick={() => react.mutate({ message, emoji: row.emoji })}
          className={`inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs transition-colors duration-100 ${row.mine ? "bg-accent/[.22] text-ink" : "bg-raised text-muted shadow-[inset_0_0_0_1px_rgb(var(--line))] hover:text-ink"}`}
        >
          <span className="text-sm leading-none">{row.emoji}</span>
          <span className="tabular-nums">{row.count}</span>
        </button>
      ))}
    </div>
  );
}

function ActionButton({ label, onClick, children, tone, ref }: { label: string; onClick: () => void; children: ReactNode; tone?: "danger"; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button ref={ref} type="button" aria-label={label} title={label} onClick={onClick} className={`inline-flex size-7 items-center justify-center rounded-md text-muted transition-colors duration-100 hover:bg-raised ${tone === "danger" ? "hover:text-danger" : "hover:text-ink"}`}>
      {children}
    </button>
  );
}

/** The message bar that shows more than Reply, Copy and ⋯ now: opening another closes it. */
let openBar: (() => void) | null = null;

/** Reply, Copy and ⋯ (react, share to room, pin, show steps, delete; spec §4.6): on hover or focus on a computer, after a long press on a phone. */
function MessageActions({ message, ctx, mine, open, setOpen, place }: { message: Message; ctx: MessageContext; mine: boolean; open: boolean; setOpen: (open: boolean) => void; place: "left" | "right" | "card" }) {
  const react = useReact();
  const pin = usePin(ctx.roomId);
  const remove = useDeleteMessage();
  const [emoji, setEmoji] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [more, setMore] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const pinned = ctx.pinned.has(message.id);
  const shareable = Boolean(ctx.onShare) && canShare(message, ctx.meId) && !ctx.sharedCopyOf?.(message.id);
  const close = () => {
    setEmoji(false);
    setSharing(false);
    setMore(false);
    setOpen(false);
  };
  const expanded = emoji || sharing || more;
  // One expanded bar at a time; Escape or a click or tap elsewhere closes it, and Escape gives focus back to ⋯.
  useEffect(() => {
    if (!expanded) return;
    const collapse = () => {
      setEmoji(false);
      setSharing(false);
      setMore(false);
    };
    openBar?.();
    openBar = collapse;
    const away = (event: PointerEvent) => {
      if (bar.current && !bar.current.contains(event.target as Node)) collapse();
    };
    // Only while focus is in this bar: Escape elsewhere (a dialog, the composer) is not this bar's.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !bar.current?.contains(document.activeElement)) return;
      event.preventDefault();
      collapse();
      requestAnimationFrame(() => moreButton.current?.focus());
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", escape);
    return () => {
      if (openBar === collapse) openBar = null;
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", escape);
    };
  }, [expanded]);
  const turnId = ctx.onTrace ? messageTurn(message, ctx.meId, (id) => ctx.nodes.get(id)?.ownerId) : null;
  const reactable = canReact(message);
  // A card of my own node's (an ask, a plan) offers only its trace here.
  if (!reactable && !turnId) return null;
  const share = (as: "me" | "lead") => {
    ctx.onShare?.(message, as);
    close();
  };
  const textButton = "inline-flex h-7 items-center rounded-md px-2 text-xs font-medium text-ink transition-colors duration-100 hover:bg-raised";
  return (
    <div
      ref={bar}
      // Beside the bubble where there is room (GrokBot), on its top corner otherwise (globals.css `.msg-actions`).
      className={`msg-actions z-20 flex items-center gap-px rounded-lg bg-panel p-0.5 shadow-float transition-opacity duration-150 ${open || emoji || sharing || more ? "opacity-100" : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"}`}
      data-place={place}
      data-wide={emoji || sharing || more || undefined}
      role="toolbar"
      aria-label="Message actions"
    >
      {sharing ? (
        <>
          <span className="px-1.5 text-[11px] text-muted">Share to room</span>
          <button type="button" className={textButton} onClick={() => share("me")} title="Posted in the Room as you">
            As me
          </button>
          {ctx.myLead ? (
            <button type="button" className={textButton} onClick={() => share("lead")} title={`Posted in the Room by @${ctx.myLead.slug}, for you`}>
              Through @{ctx.myLead.slug}
            </button>
          ) : null}
        </>
      ) : emoji ? (
        ctx.reactions.map((value) => (
          <button
            key={value}
            type="button"
            aria-label={`React with ${value}`}
            onClick={() => {
              react.mutate({ message, emoji: value });
              close();
            }}
            className="inline-flex size-7 items-center justify-center rounded-md text-base transition-[transform,background-color] duration-150 ease-out hover:scale-110 hover:bg-raised active:scale-[.96]"
          >
            {value}
          </button>
        ))
      ) : more ? (
        // The rest, behind ⋯ (spec §4.6): react, share to room, pin, show steps, delete.
        <>
          {reactable ? (
            <ActionButton label="Add a reaction" onClick={() => setEmoji(true)}>
              <SmilePlus size={15} />
            </ActionButton>
          ) : null}
          {reactable && shareable ? (
            <ActionButton label="Share to room" onClick={() => setSharing(true)}>
              <MessageSquareShare size={14} />
            </ActionButton>
          ) : null}
          {reactable && (pinned || canPin(message)) ? (
            <ActionButton label={pinned ? "Unpin" : "Pin for everyone here"} onClick={() => (pin.mutate({ messageId: message.id, pinned: !pinned }, { onSuccess: () => toast(pinned ? "Unpinned." : "Pinned.", "ok") }), close())}>
              {pinned ? <PinOff size={14} /> : <Pin size={14} />}
            </ActionButton>
          ) : null}
          {turnId ? (
            <ActionButton label="Show steps" onClick={() => (ctx.onTrace?.(turnId), close())}>
              <ListTree size={14} />
            </ActionButton>
          ) : null}
          {reactable && canDelete(message, ctx.meId) ? (
            <ActionButton
              label="Delete"
              tone="danger"
              onClick={() => {
                close();
                if (confirm("Delete this message? Its text goes for everyone; a “Message deleted” line stays.")) remove.mutate(message);
              }}
            >
              <Trash2 size={14} />
            </ActionButton>
          ) : null}
        </>
      ) : (
        <>
          {reactable ? (
            <ActionButton label="Reply" onClick={() => (ctx.onReply(message), close())}>
              <Reply size={15} />
            </ActionButton>
          ) : null}
          {reactable && message.body ? <CopyButton text={readableBody(message)} label="Copy text" className="hover:!bg-raised" /> : null}
          <ActionButton ref={moreButton} label="More actions" onClick={() => setMore(true)}>
            <Ellipsis size={15} />
          </ActionButton>
        </>
      )}
      {emoji || sharing || more ? (
        <ActionButton label={sharing ? "Do not share" : emoji ? "Close reactions" : "Fewer actions"} onClick={() => (setEmoji(false), setSharing(false), setMore(false), requestAnimationFrame(() => moreButton.current?.focus()))}>
          <X size={14} />
        </ActionButton>
      ) : null}
    </div>
  );
}

/** Opens the action bar after a long press (phones), and closes it on a tap elsewhere. */
function useLongPress(): { open: boolean; setOpen: (open: boolean) => void; bind: Record<string, unknown>; ref: React.RefObject<HTMLDivElement | null> } {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => cancel, []);
  return {
    open,
    setOpen,
    ref,
    bind: {
      onTouchStart: () => {
        cancel();
        timer.current = setTimeout(() => setOpen(true), 450);
      },
      onTouchEnd: cancel,
      onTouchMove: cancel,
      onContextMenu: (event: React.MouseEvent) => {
        if (window.matchMedia("(pointer: coarse)").matches) event.preventDefault();
      },
    },
  };
}

function Deleted() {
  return <span className="text-sm italic text-muted">Message deleted</span>;
}

/** "Shared from Mira's crew" over a message shared to the Room; on mine it goes back to where it came from. */
function SharedLine({ message, ctx, mine }: { message: Message; ctx: MessageContext; mine: boolean }) {
  const label = sharedLabel(
    message.data,
    { accountId: message.authorAccountId, nodeId: message.authorNodeId },
    ctx.meId,
    (id) => ctx.people.get(id)?.name ?? "Someone",
    (id) => ctx.nodes.get(id)?.slug ?? null,
  );
  if (!label) return null;
  const origin: unknown = message.data.sharedFrom?.id;
  const owner = typeof message.data.sharedBy === "string" ? message.data.sharedBy : message.authorAccountId;
  const content = (
    <>
      <MessageSquareShare size={11} aria-hidden /> {label}
    </>
  );
  return (
    <div className={`mb-1 flex ${mine ? "justify-end" : ""}`}>
      {owner === ctx.meId && typeof origin === "string" ? (
        <button type="button" onClick={() => ctx.onJump(origin)} className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-ink" title="Go to where it came from">
          {content}
        </button>
      ) : (
        <span className="inline-flex items-center gap-1 text-[11px] text-muted">{content}</span>
      )}
    </div>
  );
}

/** Under a private message of mine that was shared: where its copy is. */
function SharedTo({ message, ctx }: { message: Message; ctx: MessageContext }) {
  const copy = message.private ? ctx.sharedCopyOf?.(message.id) : undefined;
  if (!copy) return null;
  return (
    <button type="button" onClick={() => ctx.onJump(copy.id)} className="inline-flex items-center gap-1 text-[11px] text-ok hover:underline" title="Go to it in the Room">
      <Check size={11} aria-hidden /> Shared to room
    </button>
  );
}

/** True once `active` has lasted `ms`: "Sending…" shows only when the server is slow to take a message (spec §4.2). */
function useLate(active: boolean | undefined, ms = 600): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!active) return setLate(false);
    const timer = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(timer);
  }, [active, ms]);
  return Boolean(active) && late;
}

export function MessageItem({ message, ctx, grouped, tail = true, highlighted, fresh }: { message: Message; ctx: MessageContext; grouped: boolean; tail?: boolean; highlighted?: boolean; fresh?: boolean }) {
  const press = useLongPress();
  const slow = useLate(message.sending);
  // A failed turn's Retry goes the moment it is pressed: it never sends twice.
  const [retried, setRetried] = useState(false);
  if (message.kind === "status") {
    const type = message.data?.type;
    if (type === "status_cards" || type === "space_offer" || type === "digest" || type === "room_events") {
      return (
        <div id={`m-${message.id}`} data-new-message={fresh || undefined} className={`chat-message mt-6 rounded-2xl transition ${highlighted ? "msg-highlight" : ""}`}>
          {type === "status_cards" ? (
            <StatusCardsMessage message={message} ctx={ctx} />
          ) : type === "space_offer" ? (
            <SpaceOfferCard message={message} ctx={ctx} />
          ) : type === "digest" ? (
            <DigestCard message={message} ctx={ctx} />
          ) : (
            <div className="rounded-2xl border border-transparent bg-private/10 px-3 py-2">
              <RichText text={message.body} handles={ctx.handles} />
              <RoomEventsExtras message={message} ctx={ctx} />
            </div>
          )}
        </div>
      );
    }
    if (type === "decision_logged") return <DecisionLine message={message} ctx={ctx} highlighted={highlighted} />;
    if (message.data?.pageRole) return <PageRoleLine message={message} highlighted={highlighted} />;
    if (message.data?.declineNote === true || message.data?.declined === true) return <DeclinedLine message={message} ctx={ctx} highlighted={highlighted} />;
    return (
      <div id={`m-${message.id}`} className={`py-2 text-center text-[12px] text-faint ${highlighted ? "rounded-lg bg-accent/10" : ""}`}>
        {message.body}
      </div>
    );
  }
  const mine = message.authorKind === "human" && message.authorAccountId === ctx.meId;
  const node = message.authorNodeId ? ctx.nodes.get(message.authorNodeId) : undefined;
  const person = message.authorKind === "human" ? ctx.people.get(message.authorAccountId) : undefined;
  const ownerName = node && node.ownerId !== ctx.meId ? ctx.people.get(node.ownerId)?.name : null;
  // A peer request's card is the system's, on behalf of the person who asked.
  const asker = message.kind === "request" && typeof message.data?.from?.name === "string" ? (message.data.from.name as string) : null;
  // In My crew everything is private: the tab says so once.
  const privateLabel = message.private && ctx.tab !== "crew";
  const media = mediaItems(message.data?.media);
  const deleted = isDeleted(message);
  const reply = message.data?.replyTo as ReplyTo | undefined;
  const pinned = ctx.pinned.has(message.id);
  const ring = highlighted ? "msg-highlight" : "";

  // GrokBot's bubbles: corners tighten to 6px on the sender's side where a group's bubbles join.
  const joined = (side: "l" | "r") => `${grouped ? `rounded-t${side}-md` : ""} ${tail ? "" : `rounded-b${side}-md`}`;

  if (mine && message.kind === "text") {
    const readsNext = !message.failed ? ctx.readsNext?.(message) : null;
    return (
      <div id={`m-${message.id}`} ref={press.ref} {...press.bind} data-new-message={fresh || undefined} className={`chat-message group relative flex justify-end ${grouped ? "mt-0.5" : "mt-5"}`}>
        <div className="flex min-w-0 max-w-[86%] flex-col items-end md:max-w-[72%]">
          {reply ? <ReplyQuote reply={reply} onJump={ctx.onJump} mine /> : null}
          {deleted ? null : <SharedLine message={message} ctx={ctx} mine />}
          {deleted ? null : <SentFileQuotes quotes={message.data.fileQuotes} own />}
          {deleted || message.body ? (
            <div className="relative max-w-full">
              <MessageActions message={message} ctx={ctx} mine open={press.open} setOpen={press.setOpen} place="left" />
              <div data-message-surface className={`chat-bubble rounded-[18px] px-3.5 py-2 ${joined("r")} ${ring} ${message.failed ? "opacity-60" : ""} ${deleted ? "bg-transparent shadow-[inset_0_0_0_1px_rgb(var(--line))]" : message.private ? "chat-bubble-private" : "chat-bubble-own"}`}>
                {deleted ? <Deleted /> : <RichText text={message.body} handles={ctx.handles} />}
              </div>
            </div>
          ) : <MessageActions message={message} ctx={ctx} mine open={press.open} setOpen={press.setOpen} place="card" />}
          {deleted ? null : (
            <div className={`flex max-w-full flex-col items-end rounded-2xl ${message.body ? "" : ring}`}>
              <EvidenceGallery items={media} messageId={message.id} label="Media" className={message.body ? "mt-1" : ""} />
              <MessageFiles message={message} meId={ctx.meId} align="end" onSave={ctx.onAskSave && !message.sending && !message.failed ? (file) => ctx.onAskSave!(message, file) : undefined} />
            </div>
          )}
          {deleted ? null : (ctx.threadsOf?.(message) ?? []).map((thread) => (
            <div key={thread.roomId} className="flex flex-col items-end">
              <HelperThreadChip thread={thread} />
            </div>
          ))}
          <Reactions message={message} ctx={ctx} mine />
          {message.failed ? (
            // Not sent (spec §4.2): the reason on hover, Retry sends it again with the same files, Edit puts it back.
            <div data-not-sent className="mt-1 flex flex-wrap items-center justify-end gap-x-2 px-1 text-[12px] text-danger" title={message.failed}>
              <span className="inline-flex items-center gap-1">
                <CircleAlert size={12} aria-hidden /> Not sent<span className="sr-only">: {message.failed}</span>
              </span>
              <button type="button" onClick={() => ctx.onRetry(message)} className="inline-flex items-center gap-1 font-medium text-ink underline-offset-2 hover:underline" title="Send it again, with the same files">
                <RefreshCw size={12} aria-hidden /> Retry
              </button>
              <button type="button" onClick={() => ctx.onEdit(message)} className="font-medium text-ink underline-offset-2 hover:underline" title="Put it back in the message box">
                Edit
              </button>
            </div>
          ) : readsNext ? (
            <div className="mt-1 inline-flex items-center gap-1 px-1 text-[11px] text-faint">
              <Clock3 size={12} aria-hidden /> {readsNext} reads this next
            </div>
          ) : tail || slow || pinned || privateLabel ? (
            // Its height is kept while the message is on its way, so what is under it does not jump when the time shows.
            <div className="mt-1 flex min-h-4 flex-wrap justify-end gap-x-2 px-1 text-[11px] text-faint">
              {pinned ? (
                <span className="inline-flex items-center gap-1 text-muted">
                  <Pin size={10} /> pinned
                </span>
              ) : null}
              {deleted ? null : <SharedTo message={message} ctx={ctx} />}
              {privateLabel ? (
                <span className="inline-flex items-center gap-1 text-private">
                  <Lock size={10} /> only you and your nodes
                </span>
              ) : null}
              {message.sending ? (slow ? "Sending…" : null) : <span className="tabular-nums">{clock(message.createdAt)}</span>}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  const authorName = node ? node.name : (asker ?? person?.name ?? (message.authorKind === "system" ? "Ensemble" : "Someone"));
  const retryFailed = message.kind === "error" ? (ctx.retryAfter?.(message) ?? null) : null;
  // Plain words get a bubble; cards (plans, runs, questions, files…) stand on their own.
  const bubbled = !deleted && message.kind === "text" && !["device_code", "live", "digest", "room_result"].includes(message.data.type);
  const tools: ToolChip[] = Array.isArray(message.data.tools) ? message.data.tools : [];
  // A DM's header names its node: its rows carry no name line, only the time under a group's last bubble (spec §4.1).
  const dm = ctx.roomKind === "dm" && Boolean(node);
  const width = bubbled && !wideReply(message.body) ? "max-w-[86%] md:max-w-[78%]" : "max-w-[94%] md:max-w-[86%]";
  const extras = bubbled ? (
    <>
      {message.authorKind === "node" ? <TaskChip message={message} ctx={ctx} /> : null}
      <EvidenceGallery items={media} messageId={message.id} label="Media" className="mt-1" />
      <MessageFiles message={message} meId={ctx.meId} sender={person?.name} />
      <Messaged tools={tools} handles={ctx.handles} />
      {(ctx.threadsOf?.(message) ?? []).map((thread) => (
        <HelperThreadChip key={thread.roomId} thread={thread} />
      ))}
      {message.data.type === "room_events" ? <RoomEventsExtras message={message} ctx={ctx} /> : null}
      <SharedTo message={message} ctx={ctx} />
    </>
  ) : null;

  return (
    <div id={`m-${message.id}`} ref={press.ref} {...press.bind} data-new-message={fresh || undefined} className={`chat-message group relative ${grouped ? "mt-0.5" : "mt-5"}`} style={node ? nodeTint(node.avatar) : undefined}>
      <div className={`relative min-w-0 ${width}`}>
        {grouped || dm ? null : <NameLine node={node} name={authorName} person={Boolean(person)} asker={Boolean(asker)} owner={ownerName} time={message.createdAt} pinned={pinned} onlyYou={Boolean(privateLabel && message.kind === "text")} />}
        {reply ? <ReplyQuote reply={reply} onJump={ctx.onJump} mine={false} /> : null}
        {deleted ? null : <SentFileQuotes quotes={message.data.fileQuotes} own={message.authorAccountId === ctx.meId} />}
        {bubbled ? (
          <>
            <ReplySteps tools={tools} />
            {message.body || message.data?.sharedFrom ? (
              <div className="relative w-fit max-w-full">
                <MessageActions message={message} ctx={ctx} mine={false} open={press.open} setOpen={press.setOpen} place="right" />
                <div data-message-surface className={`chat-bubble rounded-[18px] px-3.5 py-2 ${joined("l")} ${ring} ${message.private ? "chat-bubble-private" : "bg-bubble"}`}>
                  <SharedLine message={message} ctx={ctx} mine={false} />
                  {message.body ? <RichText text={message.body} handles={ctx.handles} {...(message.authorKind === "node" ? { refs: messageRefs(message.data), showIds: message.data.showIds === true, kindLinks: true } : {})} /> : null}
                </div>
              </div>
            ) : <MessageActions message={message} ctx={ctx} mine={false} open={press.open} setOpen={press.setOpen} place="card" />}
            <div className={`flex flex-col items-start ${ring && !message.body ? ring : ""}`}>{extras}</div>
          </>
        ) : (
          <>
          <MessageActions message={message} ctx={ctx} mine={false} open={press.open} setOpen={press.setOpen} place="card" />
          <div data-message-surface className={`rounded-2xl ${ring}`}>
            {message.kind === "approval" ? (
              <AskLine message={message} ctx={ctx} node={node} asking={isAsk(message) && Boolean(ctx.onAsk)} />
            ) : (message.kind === "run" || message.kind === "plan") && ctx.onOpenWork ? (
              <div className="flex flex-col items-start gap-1">
                {message.kind === "plan" && message.body && message.body !== "Plan" && message.body !== "Work" ? (
                  <div className="chat-bubble w-fit max-w-full rounded-[18px] bg-bubble px-3.5 py-2">
                    <RichText text={message.body} handles={ctx.handles} refs={messageRefs(message.data)} kindLinks />
                  </div>
                ) : null}
                <WorkReceipt message={message} selected={ctx.workOpen === message.id} asking={ctx.askingOf?.(message) ?? false} onOpen={() => ctx.onOpenWork?.(message.id)} />
              </div>
            ) : message.kind === "run" ? (
              <RunCard message={message} ctx={ctx} node={node} />
            ) : message.kind === "files" ? (
              <OriginalFilesCard message={message} />
            ) : message.kind === "plan" ? (
              <PlanCard message={message} ctx={ctx} />
            ) : message.kind === "request" ? (
              <RequestCard message={message} ctx={ctx} />
            ) : message.kind === "error" ? (
              // A turn that failed (spec §4.2): one plain sentence and Retry, in the chat, never a banner.
              <div className="flex w-fit max-w-full flex-col items-start gap-2 rounded-xl bg-danger/[.08] px-3.5 py-2.5 text-[13.5px] leading-5" data-turn-failed>
                <span className="flex items-start gap-2">
                  <CircleAlert size={16} className="mt-0.5 shrink-0 text-danger" aria-hidden />
                  <span>{message.body}</span>
                </span>
                {retryFailed && !retried ? (
                  <button type="button" onClick={() => (setRetried(true), retryFailed())} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-raised px-3 text-[13px] font-medium transition-colors duration-150 hover:bg-line/70">
                    <RefreshCw size={14} aria-hidden /> Retry
                  </button>
                ) : null}
              </div>
            ) : deleted ? (
              <div className="w-fit rounded-[18px] px-3.5 py-2 shadow-[inset_0_0_0_1px_rgb(var(--line))]"><Deleted /></div>
            ) : message.data.type === "device_code" || message.data.type === "live" ? (
              // Owner-only cards that ask nothing to approve: a device code, a live session.
              <ApprovalCard message={message} ctx={ctx} node={node} />
            ) : message.data.type === "digest" ? (
              <DigestCard message={message} ctx={ctx} />
            ) : message.data.type === "room_result" ? (
              <ResultCard message={message} ctx={ctx} />
            ) : null}
          </div>
          </>
        )}
        {/* A helper's thread whose asking message is not loaded goes under the plan card its step is in. */}
        {message.kind === "plan"
          ? (ctx.threadsOf?.(message) ?? []).map((thread) => (
              <HelperThreadChip key={thread.roomId} thread={thread} />
            ))
          : null}
        <Reactions message={message} ctx={ctx} mine={false} />
        {dm && (tail || pinned) ? (
          <div className="mt-1 flex items-center gap-1 px-1 text-[11px] tabular-nums text-faint">
            {tail ? clock(message.createdAt) : null}
            {pinned ? (
              <span className="inline-flex items-center gap-1 text-muted">
                {tail ? <span className="text-faint">·</span> : null}
                <Pin size={10} aria-hidden /> pinned
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
