"use client";
import { ASSISTANT_CHANGED_EVENT } from "@/lib/live-models";
import { useTrackOpen } from "@/lib/telemetry";
import { assistantSurface } from "@/lib/assistant-surface";
import { createPortal } from "react-dom";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { LayerFloor, Popover } from "../ui";
import { ModelLogo } from "../connectors/provider-logo";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, Check, ChevronDown, CircleAlert, Copy, History, Maximize2, Minimize2, PenLine, Plus, Quote, RotateCcw, Trash2, Unplug, X } from "lucide-react";
import { ToolsPicker } from "@/components/agent/tools-picker";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, type DragEvent, type MouseEvent as ReactMouseEvent } from "react";
import { Mark } from "../mark";
import { AskLauncher } from "./ask-launcher";
import { ToolProposals, ToolSteps } from "./tool-calls";
import { asksForIds, assistantErrorText, ASSISTANT_UNAVAILABLE, CHAT_FILES_MAX, CONNECT_COMPUTER_HREF, formatChord, formatEntityText, INCLUDED_LABEL, INCLUDED_PROVIDER, INCLUDED_SOURCE, includedModelName, isSubscriptionProvider, SUBSCRIPTION_INFO, type AssistantRef, type PageMention } from "@ensemble/shared-types";
import { callRefs, replyContext, savedRefs, type ReplyContext } from "@/lib/assistant-refs";
import { isApplePlatform } from "@/lib/platform";
import { useShortcuts } from "@/lib/shortcut-store";
import { API, ApiError, api, type AssistantMessageRecord, type AssistantToolCallRecord, type Complexity, type ConversationRecord } from "@/lib/api";
import { isSilentCancellation } from "@/lib/fetch-cancel";
import { readSse } from "@/lib/sse";
import { refreshAfterAssistantWrite } from "@/lib/assistant-apply";
import { useAutoGrow } from "@/lib/auto-grow";
import { relative } from "@/lib/format";
import { markModelOutOfQuota, quotaMessage, quotaSuffix, useQuotaMarks } from "@/lib/model-quota";
import { includedLocalOnly, includedNote, includedRefusal, INCLUDED_USAGE_KEY, needsConnection, refreshIncluded, tierModelLabel, tierModelName, useIncludedUsage } from "@/lib/included";
import { IncludedLocalOnly } from "@/components/metrics/included-credits";
import { AssistantAnswer, splitCutOffReply } from "./cut-off-notice";
import { MarkdownText, choiceLines } from "../markdown-text";
import { MentionPopover, useMentionMenu } from "../mentions/mention-menu";
import { MentionTextarea } from "../mentions/mention-field";
import { useModKey } from "@/lib/platform";
import { toMarkdown } from "@/lib/chat-format";
import { ChatText } from "../chat-text";
import { useChatFormat } from "@/lib/use-chat-format";
import { usePersistentState } from "@/lib/prefs";
import { useLive } from "../live";
import { isNodesPath } from "@/lib/node-bridge";
import { usePeek } from "../shell/peek";
import { useToast } from "../toast";
import { BrandMorph } from "@/components/motion/brand-morph";
import { AgentActivityMark } from "@/components/motion/agent-activity-mark";
import { cx } from "../ui";
import { pastedFiles } from "@/lib/files/pasted";
import { AttachMenu, AttachmentShelf, MessageFiles, attachmentMentions, attachmentsOnlyMessage, fileCount, useChatAttachments, withAttachedFiles, type ChatAttachment } from "./chat-attachments";
import { ATTACH_EVENT, attachmentContext, attachToAssistant, quoteAttachments, splitQuoted, type AssistantAttachment, type AttachRequest } from "@/lib/assistant-attach";
import { copyText } from "../context-menu/builders";
import { openContextMenu } from "../context-menu/menu-store";
import { mentionToken } from "@ensemble/shared-types";
import { PANEL_EDGES, usePanelSize } from "./use-panel-size";
import { LIKE_ME_LABEL, LikeMePicker, useLikeMeChoices, type LikeMePick } from "./like-me";

/** Only the first useful output is awaited here; arriving content is never held. */
function WaitingTime({ waiting }: { waiting: boolean }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    setSeconds(0);
    if (!waiting) return;
    const since = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - since) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [waiting]);
  return waiting && seconds >= 10 ? <span aria-hidden className="text-[12px] tabular-nums text-muted">{seconds}s elapsed</span> : null;
}

/** Short, page-aware starters. They never quote a record title, so an Untitled task never shows up here. */
/** Three starters fitted to the screen the assistant is opened on (and, on Today, to the time of day). */
export function starterPrompts(pathname: string, now = new Date()): string[] {
  const hour = now.getHours();
  const on = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
  if (on("/board")) return ["What is blocked, and why?", "Which tasks could an agent take for me?", "What moved this week?"];
  if (on("/context")) return ["Who have I not talked to in a while?", "Which project has the most open work?", "What changed with my people this week?"];
  if (on("/needs-me")) return ["What should I answer first?", "Summarize what is waiting on me.", "What can wait until tomorrow?"];
  if (on("/pages") || on("/tasks")) return pathname.split("/").length > 2 ? ["Summarize this page.", "Turn this into a checklist.", "What is missing here?"] : ["Find the page I wrote about…", "Which pages have I not touched in a month?", "Start a page for a new idea."];
  if (on("/plots")) return ["Which chart fits this data?", "Plot one column against another.", "Make these charts ready for a paper."];
  if (on("/diagrams")) return pathname.split("/").length > 2 ? ["Simplify this diagram.", "Explain this diagram in words.", "Add the missing steps."] : ["Draw a diagram of a project.", "Turn a process into a flowchart.", "Map how my systems connect."];
  if (on("/meetings")) return ["Summarize my last meeting.", "What decisions did we make this week?", "Find action items across my notes."];
  if (on("/code")) return pathname.split("/").length > 2 ? ["What is left to review here?", "Explain this change.", "Write a commit message for it."] : ["What did agents change today?", "Which runs still need a review?", "Start a coding task."];
  if (on("/runs")) return ["Which runs failed, and why?", "What is running right now?", "Retry the last failed run."];
  if (on("/skills")) return ["Which skill fits what I do most?", "Make a skill from my last task.", "What can my skills do?"];
  if (on("/routines")) return ["Suggest a routine for my mornings.", "What did my routines do this week?", "Pause the routines I do not use."];
  if (on("/files")) return ["Find a file I uploaded last week.", "Summarize this file.", "Which files are not attached anywhere?"];
  if (on("/recap")) return ["What went well this week?", "What slipped, and why?", "Draft my update for the team."];
  if (on("/metrics")) return ["Where did model calls go this week?", "Which model cost the most?", "How can I spend less?"];
  if (on("/settings")) return ["Which settings should I check?", "Connect my calendar.", "Turn on quiet hours."];
  if (on("/shared")) return ["What was shared with me lately?", "Summarize what my team shared.", "Which shared pages changed?"];
  if (on("/connect")) return ["Connect Ensemble to Claude Code in VS Code.", "Which way should I connect my editor?", "My editor does not show Ensemble."];
  if (hour >= 17) return ["Wrap up my day.", "What is left for tomorrow?", "Turn today's notes into tasks."];
  return ["Plan my day.", "What is due this week?", "Turn a note into tasks."];
}

export function greeting(name: string | null | undefined, now = new Date()): string {
  const first = (name ?? "").trim().split(/\s+/)[0];
  const hour = now.getHours();
  const part = hour < 5 ? "Hello" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  return first ? `${part}, ${first}` : part;
}

/** The assistant window floats above the page; menus and dialogs it opens start above it. */
const ASSISTANT_LAYER = 2000;

const TIER_LABEL: Record<Complexity, string> = { easy: "Low", medium: "Medium", high: "High", max: "Max" };

function CopyReply({ content }: { content: string }) {
  const [copied, setCopied] = useState(false);
  const toast = useToast();
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return <button type="button" aria-label="Copy reply" title="Copy reply" onClick={() => {
    if (!navigator.clipboard) { toast("Copy is unavailable in this browser.", { tone: "error" }); return; }
    void navigator.clipboard.writeText(content).then(() => setCopied(true)).catch(() => toast("Could not copy this reply.", { tone: "error" }));
  }}>{copied ? <Check size={12} /> : <Copy size={12} />} {copied ? "Copied" : "Copy"}</button>;
}

export function AssistantFailure({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const connect = needsConnection(message);
  return <div role="alert" className="m-3 rounded-xl border border-danger/40 bg-danger/10 p-3 text-[13px] text-ink"><div className="flex items-start gap-2">{connect ? <Unplug size={16} className="mt-0.5 shrink-0 text-danger" /> : <CircleAlert size={16} className="mt-0.5 shrink-0 text-danger" />}<p className="flex-1">{assistantErrorText(message)}</p></div>{onRetry && !connect ? <button type="button" className="btn mt-3" onClick={onRetry}>Retry</button> : null}{connect ? <a className="btn btn-primary mt-3 inline-flex" href={CONNECT_COMPUTER_HREF}>Connect this computer</a> : null}{/key|provider|model.*configure/i.test(message) ? <a className="btn ml-2 mt-3 inline-flex" href="/settings?tab=assistant#models">Open model settings</a> : null}</div>;
}

export function Message({
  message,
  conversationId,
  onChoose,
  onRetry,
  context,
  sharedHeading = false,
}: {
  message: AssistantMessageRecord;
  conversationId: string | null;
  onChoose?: (text: string) => void;
  onRetry?: () => void;
  /** The records this reply may name by id, and whether its question asked for ids. Default: its own. */
  context?: ReplyContext;
  sharedHeading?: boolean;
}) {
  if (message.outside) return <OutsideMessage message={message} outside={message.outside} />;
  if (message.role === "user") {
    const { parts, rest } = splitQuoted(message.content);
    return (
      <div className="assistant-turn assistant-user-turn">
        {parts.map((part, index) => (
          <figure key={index} className="assistant-quote">
            {part.whole ? null : <blockquote>{part.text}</blockquote>}
            <figcaption>{part.whole ? "Attached" : "From"} “{part.from}”</figcaption>
          </figure>
        ))}
        {rest.trim() ? <div className="assistant-user-message"><ChatText text={rest} mentions={message.mentions} /></div> : null}
        {message.asks === "write" || message.asks === "draw" ? (
          // What the person picked for this message, kept with it.
          <span className="assistant-asks-chip">
            <PenLine size={12} aria-hidden />
            {LIKE_ME_LABEL[message.asks]}
          </span>
        ) : null}
        <MessageFiles content={message.content} mentions={message.mentions} />
      </div>
    );
  }
  if (message.role === "error" || /^The model runtime (?:is not running|could not be reached)/i.test(message.content)) return <AssistantFailure message={message.content} onRetry={onRetry} />;
  // Records show by title; the saved text keeps the model's words.
  const { refs, showIds } = context ?? replyContext([message], 0);
  const shown = formatEntityText(message.content, refs, { showIds });
  const plainText = formatEntityText(message.content, refs, { showIds, plain: true });
  const answer = splitCutOffReply(plainText);
  // Replies saved before 18 Oct 2026 named included credits as an API key.
  const included = message.credentialSource === INCLUDED_SOURCE || message.credentialSource === `API key · ${INCLUDED_PROVIDER}`;
  const source = included ? INCLUDED_SOURCE : message.credentialSource;
  const menu = (event: ReactMouseEvent<HTMLElement>) =>
    openContextMenu(event, () => {
      const picked = window.getSelection()?.toString().trim() ?? "";
      const inside = picked && event.currentTarget.contains(window.getSelection()?.anchorNode ?? null);
      const text = inside ? picked : plainText;
      const reply: AssistantAttachment = { text, source: { kind: "reply", id: message.id, title: "Ensemble's reply" } };
      return {
        title: inside ? "Selected text" : "Reply",
        sections: [
          {
            items: [
              { id: "reply-copy", label: inside ? "Copy" : "Copy reply", icon: Copy, run: () => copyText(text) },
              { id: "reply-quote", label: "Quote in my reply", icon: Quote, run: () => attachToAssistant({ attachment: reply }) },
            ],
          },
          ...(onRetry ? [{ items: [{ id: "reply-retry", label: "Ask again", icon: RotateCcw, run: onRetry }] }] : []),
        ],
      };
    });
  return (
    <article className={sharedHeading ? "assistant-answer-turn" : "assistant-turn assistant-answer-turn"} onContextMenu={menu}>
      {sharedHeading ? null : <div className="assistant-message-heading"><span className="assistant-message-avatar"><Mark size={18} /></span><span>Ensemble</span></div>}
      {message.toolCalls?.length ? <ToolSteps calls={message.toolCalls} conversationId={conversationId} refs={refs} /> : null}
      <div className="assistant-answer-body"><AssistantAnswer content={shown} /></div>
      {onChoose
        ? choiceLines(answer.body).map((choice) => (
            <button key={choice} type="button" className="btn mr-1 mt-1" onClick={() => onChoose(choice)}>
              {choice}
            </button>
          ))
        : null}
      <ToolProposals calls={message.toolCalls ?? []} conversationId={conversationId} refs={refs} />
      <div className="assistant-message-footer">
        {message.model ? <span className="inline-flex items-center gap-1.5"><ModelLogo model={message.model} provider={included ? INCLUDED_PROVIDER : undefined} size={11} />{included ? includedModelName(message.model) : message.model}</span> : null}
        {source ? <span className="min-w-0 break-words">{source}</span> : null}
        <CopyReply content={plainText} />
      </div>
    </article>
  );
}

/** A message said in the agent's own app, brought into the chat before Ensemble's next one (docs/41 §5): marked with where and when. */
function OutsideMessage({ message, outside }: { message: AssistantMessageRecord; outside: NonNullable<AssistantMessageRecord["outside"]> }) {
  const when = outside.at ? new Date(outside.at) : null;
  const time = when && !Number.isNaN(when.getTime()) ? when.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : null;
  const user = message.role === "user";
  return (
    <div className={`assistant-turn ${user ? "assistant-user-turn" : "assistant-answer-turn"}`} data-outside>
      {outside.earlier ? <p className="text-[12px] leading-[17px] text-muted">…and {outside.earlier} earlier message{outside.earlier === 1 ? "" : "s"} in {outside.app}</p> : null}
      <p className="text-[12px] leading-[17px] text-muted">{`In ${outside.app}${time ? ` · ${time}` : ""}`}</p>
      {user ? (
        <div className="assistant-user-message"><ChatText text={message.content} mentions={message.mentions} /></div>
      ) : (
        <div className="assistant-answer-body"><AssistantAnswer content={message.content} /></div>
      )}
    </div>
  );
}

function EmptyAssistant({ pathname, name, onPick }: { pathname: string; name: string | null; onPick: (text: string) => void }) {
  return (
    <div className="assistant-welcome" data-assistant-empty>
      <div className="assistant-welcome-head">
        <span className="assistant-welcome-mark" aria-hidden><Mark size={38} /></span>
        <div className="min-w-0">
          <p className="assistant-welcome-title display">{greeting(name)}</p>
          <p className="assistant-welcome-sub">Bring your thoughts, pages, and connected apps together.</p>
        </div>
      </div>
      <div className="assistant-starters">
        {starterPrompts(pathname).map((suggestion) => (
          <button key={suggestion} type="button" onClick={() => onPick(suggestion)} className="assistant-starter">
            <span className="min-w-0">{suggestion}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** A turn asked for from elsewhere in the app: its own tier, and a new chat instead of the open one. */
type TurnExtra = { tier?: Complexity; fresh?: boolean; asks?: LikeMePick };

/**
 * Recent chats, newest first. Picking one opens it in the dock. Each can be deleted after a
 * one-line confirm; the agent session behind it on the person's computers goes too (server side).
 */
function ChatHistory({
  chats,
  loading,
  current,
  onPick,
  onDelete,
  onClose,
}: {
  chats: ConversationRecord[];
  loading: boolean;
  current: string | null;
  onPick: (id: string) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  useEffect(() => {
    panel.current?.querySelector<HTMLElement>("[data-chat-current], button")?.focus();
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panel.current?.contains(target) || (target as HTMLElement).closest?.("[data-chat-history-toggle]")) return;
      onClose();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [onClose]);
  /** Focus goes back to the row (or the one after a deleted row), never to the page behind. */
  const focusRow = (id: string | null) => window.setTimeout(() => panel.current?.querySelector<HTMLElement>(id ? `[data-chat-row="${id}"] [data-chat-open]` : "[data-chat-open]")?.focus(), 0);
  return (
    <div
      ref={panel}
      role="dialog"
      aria-label="Recent chats"
      className="absolute right-2 top-12 z-10 flex max-h-[min(360px,60%)] w-[min(320px,calc(100%-16px))] flex-col overflow-hidden rounded-lg border border-line-strong bg-raised shadow-pop"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (confirming) {
          const id = confirming;
          setConfirming(null);
          focusRow(id);
          return;
        }
        onClose();
      }}
      data-chat-history
    >
      <div className="border-b border-line px-3 py-2 text-[12px] font-medium text-muted">Recent chats</div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1">
        {loading ? (
          <div className="px-2 py-3 text-[12.5px] text-muted">Loading…</div>
        ) : chats.length === 0 ? (
          <div className="px-2 py-3 text-[12.5px] text-muted">No earlier chats yet.</div>
        ) : (
          chats.map((chat, index) =>
            confirming === chat.id ? (
              <div key={chat.id} role="group" aria-label={`Delete ${chat.title || "New chat"}?`} className="chat-row-confirm flex items-center gap-2 rounded-md px-2 py-1 text-[13px]" data-chat-row={chat.id}>
                <span className="min-w-0 flex-1 truncate text-ink">Delete this chat?</span>
                <button type="button" className="btn-ghost h-7 px-2 text-[12.5px]" onClick={() => { setConfirming(null); focusRow(chat.id); }}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn h-7 border-danger/40 px-2 text-[12.5px] text-danger hover:bg-danger/10"
                  autoFocus
                  onClick={() => {
                    setConfirming(null);
                    focusRow(chats[index + 1]?.id ?? chats[index - 1]?.id ?? null);
                    onDelete(chat.id);
                  }}
                >
                  Delete
                </button>
              </div>
            ) : (
              <div key={chat.id} className="chat-row group relative flex items-center rounded-md" data-chat-row={chat.id}>
                <button
                  type="button"
                  onClick={() => onPick(chat.id)}
                  onKeyDown={(event) => {
                    if (event.key !== "Delete" && event.key !== "Backspace") return;
                    event.preventDefault();
                    setConfirming(chat.id);
                  }}
                  aria-current={chat.id === current ? "true" : undefined}
                  data-chat-current={chat.id === current ? "" : undefined}
                  data-chat-open
                  className={cx(
                    "flex min-w-0 flex-1 items-baseline gap-2 rounded-md py-1.5 pl-2 pr-9 text-left text-[13px] hover:bg-hover focus-visible:bg-hover focus-visible:outline-none",
                    chat.id === current && "bg-hover",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{chat.title || "New chat"}</span>
                  <span className="chat-row-time shrink-0 text-[11.5px] text-faint">{relative(chat.updatedAt)}</span>
                </button>
                <button
                  type="button"
                  className="chat-row-delete icon-btn absolute right-1 top-1/2 h-6 w-6 -translate-y-1/2"
                  aria-label={`Delete ${chat.title || "New chat"}`}
                  title="Delete chat"
                  onClick={() => setConfirming(chat.id)}
                >
                  <Trash2 size={13} aria-hidden />
                </button>
              </div>
            ),
          )
        )}
      </div>
    </div>
  );
}

export function AssistantDock() {
  const pathname = usePathname();
  const client = useQueryClient();
  const toast = useToast();
  const { peekId } = usePeek();
  const mod = useModKey();
  const { setWorking, working } = useLive();
  const [open, setOpen] = usePersistentState("ensemble.assistant.open", false);
  // The Code tab has its own agent, and the Nodes tab its nodes: the assistant steps aside there and is back as it was on any other tab.
  const onCode = pathname === "/code" || pathname.startsWith("/code/") || isNodesPath(pathname);
  // While the panel is open the page knows it (html[data-assistant-open]): on a phone, where the panel covers it, the page behind stays still.
  useEffect(() => {
    const root = document.documentElement;
    if (open && !onCode) root.dataset.assistantOpen = "true";
    else delete root.dataset.assistantOpen;
    return () => {
      delete root.dataset.assistantOpen;
    };
  }, [open, onCode]);
  // On a phone the panel covers the screen: going somewhere (a link in an answer, the navigation) closes it, so the page shows.
  const shownPath = useRef(pathname);
  useEffect(() => {
    if (shownPath.current === pathname) return;
    shownPath.current = pathname;
    if (window.matchMedia("(max-width: 640px)").matches) setOpen(false);
  }, [pathname, setOpen]);
  useTrackOpen("assistant.open", open);
  const [expanded, setExpanded] = usePersistentState("ensemble.assistant.expanded", false);
  const panel = useRef<HTMLDivElement>(null);
  const panelSize = usePanelSize(panel, !expanded);
  const [conversationId, setConversationId] = usePersistentState<string | null>("ensemble.assistant.conversation", null);
  const conversationRef = useRef(conversationId);
  useEffect(() => {
    conversationRef.current = conversationId;
  }, [conversationId]);
  const [tierOverride, setTierOverride] = useState<Complexity | null>(null);
  // Tools switched off for this chat (components/agent/tools-picker.tsx): a change made here, else what the chat keeps.
  const [toolsDraft, setToolsDraft] = useState<string[] | null>(null);
  const toolsDraftRef = useRef(toolsDraft);
  toolsDraftRef.current = toolsDraft;
  const shownChat = useRef(conversationId);
  useEffect(() => {
    // Another chat has its own; a new chat that just got its id keeps what was picked before it started.
    if (shownChat.current && shownChat.current !== conversationId) setToolsDraft(null);
    if (!conversationId) setToolsDraft(null);
    shownChat.current = conversationId;
  }, [conversationId]);
  /** An included model picked for this chat instead of a tier. */
  const [includedPick, setIncludedPick] = useState<string | null>(null);
  // "Write this like me" or "Draw this like me" for the next message only (like-me.tsx).
  const [likeMe, setLikeMe] = useState<LikeMePick | null>(null);
  const likeMeChoices = useLikeMeChoices();
  const likeMePick = likeMe && likeMeChoices[likeMe] ? likeMe : null;
  const [streaming, setStreaming] = useState("");
  const [liveTools, setLiveTools] = useState<AssistantToolCallRecord[]>([]);
  /** The step a live turn is on: the last status line, until a call's result arrives after it. */
  const [liveStep, setLiveStep] = useState<string | null>(null);
  /** Records the turn showed the model by id, sent before its text (the `refs` frame). */
  const [turnRefs, setTurnRefs] = useState<AssistantRef[]>([]);
  const [pending, setPending] = useState(false);
  const [streamComplete, setStreamComplete] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  // Set once Stop is pressed: the turn ends with the server's own saved reply, so nothing else says "Stopped".
  const stoppingRef = useRef(false);
  const [stopping, setStopping] = useState(false);
  const [draft, setDraft] = useState("");
  const [turnError, setTurnError] = useState<string | null>(null);
  const [optimistic, setOptimistic] = useState<AssistantMessageRecord[]>([]);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const mention = useMentionMenu({ value: draft, onValue: setDraft, inputRef: input, learnedSkillsOnly: true });
  const format = useChatFormat(draft, setDraft);
  const attachments = useChatAttachments();
  const [dropping, setDropping] = useState(false);
  const dragDepth = useRef(0);
  const uploadHint = useId();
  useAutoGrow(input, open ? draft : "", 8);
  const [history, setHistory] = useState(false);
  const closeHistory = useCallback(() => setHistory(false), []);
  /** Gone from the list at once; back with a notice if the server refuses. */
  const deleteChat = async (id: string) => {
    const previous = client.getQueryData<{ conversations: ConversationRecord[] }>(["assistant-chats"]);
    client.setQueryData<{ conversations: ConversationRecord[] }>(["assistant-chats"], (data) => (data ? { ...data, conversations: data.conversations.filter((chat) => chat.id !== id) } : data));
    if (conversationRef.current === id) {
      setTurnError(null);
      setOptimistic([]);
      setConversationId(null);
    }
    try {
      await api.deleteAssistantChat(id);
      client.removeQueries({ queryKey: ["assistant-messages", id] });
    } catch (error) {
      if (previous) client.setQueryData(["assistant-chats"], previous);
      toast(error instanceof Error && error.message ? `Couldn't delete the chat: ${error.message}` : "Couldn't delete the chat.", { tone: "error" });
    } finally {
      void client.invalidateQueries({ queryKey: ["assistant-chats"] });
    }
  };

  const quotas = useQuotaMarks();
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings, enabled: open });
  const catalog = useQuery({ queryKey: ["models"], queryFn: api.models, enabled: open, staleTime: 60_000 });
  const includedModels = catalog.data?.providers?.find((row) => row.provider === INCLUDED_PROVIDER && row.available)?.models ?? [];
  const localOnly = includedLocalOnly(catalog.data);
  const usage = useIncludedUsage(open && includedModels.length > 0);
  const picked = includedPick && includedModels.includes(includedPick) ? includedPick : null;
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000 });
  const { bindings } = useShortcuts();
  const assistantBinding = bindings.find((binding) => binding.id === "assistant");
  const assistantChord = assistantBinding ? formatChord(isApplePlatform() ? assistantBinding.mac : assistantBinding.other, isApplePlatform()) : "";
  const savedTier = settings.data?.settings.assistant.defaultTier ?? "medium";
  const tier = tierOverride ?? savedTier;
  const chats = useQuery({ queryKey: ["assistant-chats"], queryFn: api.assistantChats, enabled: open && history, staleTime: 10_000 });
  const messages = useQuery({
    queryKey: ["assistant-messages", conversationId],
    queryFn: () => api.conversationMessages(conversationId!),
    enabled: open && Boolean(conversationId),
    retry: false,
  });

  useEffect(() => {
    if (messages.error) setConversationId(null);
  }, [messages.error, setConversationId]);

  // A reply saved elsewhere (another tab or device, a scheduled run, a turn that ended after its stream dropped)
  // shows in the open chat at once. While this tab's own turn streams, its reply comes on the stream instead, and
  // the chat is read again when the turn ends.
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  useEffect(() => {
    const onChanged = () => {
      const id = conversationRef.current;
      if (!id || pendingRef.current) return;
      void client.invalidateQueries({ queryKey: ["assistant-messages", id] });
    };
    window.addEventListener(ASSISTANT_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(ASSISTANT_CHANGED_EVENT, onChanged);
  }, [client]);

  useEffect(() => {
    const onPrefill = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string; asks?: LikeMePick }>).detail;
      const text = detail?.text?.trim();
      if (!text) return;
      setOpen(true);
      setDraft(text);
      // "Draw this like me" from a diagram's own button: picked for this message, as if from the picker. Any other
      // prefill starts as usual, so a pick left from before never goes with it.
      setLikeMe(detail?.asks ?? null);
      window.setTimeout(() => input.current?.focus(), 30);
    };
    window.addEventListener("ensemble:assistant-prefill", onPrefill);
    return () => window.removeEventListener("ensemble:assistant-prefill", onPrefill);
  }, [setOpen]);

  const attachRef = useRef<(request: AttachRequest) => void>(() => undefined);
  attachRef.current = (request) => {
    setOpen(true);
    const next = request.attachment ? [...attached.filter((item) => !(item.text === request.attachment!.text && item.source.id === request.attachment!.source.id)), request.attachment].slice(-5) : attached;
    if (request.attachment) setAttached(next);
    const typed: PageMention[] = [];
    if (request.mention) {
      mention.remember(request.mention);
      typed.push(request.mention);
    }
    if (request.send && request.prompt && !abortRef.current) {
      const token = request.mention ? `${mentionToken(request.mention.kind, request.mention.label)} ` : "";
      // A help question from elsewhere in the app (Connect) starts its own chat, with its facts and tier.
      if (request.fresh) {
        setHistory(false);
        setTurnError(null);
        setOptimistic([]);
        setConversationId(null);
      }
      send(`${token}${request.prompt}`, typed, next, { context: request.context, tier: request.tier, fresh: request.fresh, ...(request.asks ? { asks: request.asks } : {}) });
      return;
    }
    if (request.mention) {
      const token = mentionToken(request.mention.kind, request.mention.label);
      setDraft((current) => (current.includes(token) ? current : `${current}${current && !/\s$/.test(current) ? " " : ""}${token} `));
    }
    if (request.prompt) setDraft((current) => current || request.prompt!);
    window.setTimeout(() => input.current?.focus(), 40);
  };
  useEffect(() => {
    const onAttach = (event: Event) => {
      const detail = (event as CustomEvent<AttachRequest>).detail;
      if (detail) attachRef.current(detail);
    };
    window.addEventListener(ATTACH_EVENT, onAttach);
    return () => window.removeEventListener(ATTACH_EVENT, onAttach);
  }, []);

  useEffect(() => {
    // A routine's conversation (Routines page) opens here, as one of the person's chats.
    const onOpenConversation = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (!id) return;
      setConversationId(id);
      setOpen(true);
    };
    window.addEventListener("ensemble:assistant-open-conversation", onOpenConversation);
    return () => window.removeEventListener("ensemble:assistant-open-conversation", onOpenConversation);
  }, [setOpen, setConversationId]);

  useEffect(() => {
    // The chord is configurable, so the shortcut host owns it and asks the dock to toggle.
    const onToggle = () => setOpen((value) => !value);
    window.addEventListener("ensemble:assistant-toggle", onToggle);
    return () => window.removeEventListener("ensemble:assistant-toggle", onToggle);
  }, [setOpen]);

  useEffect(() => {
    if (open) window.setTimeout(() => input.current?.focus(), 30);
  }, [open]);

  const lastRequest = useRef<{ text: string; mentions: PageMention[]; sent?: { draft: string; files: ChatAttachment[]; attached?: AssistantAttachment[] }; context?: string; extra?: TurnExtra } | null>(null);
  // What a right-click handed over (a part of a page, a block, a reply): sent quoted, with where it is from.
  const [attached, setAttached] = useState<AssistantAttachment[]>([]);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      setOpen(false);
      requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('button[aria-label="Ask Ensemble"]')?.focus());
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [open, setOpen]);
  /** `sent`: what the person had written and attached, put back when the turn never reached the assistant. */
  const sendText = async (text: string, mentions: PageMention[] = [], sent?: { draft: string; files: ChatAttachment[]; attached?: AssistantAttachment[] }, context?: string, extra?: TurnExtra) => {
    if (abortRef.current) return;
    lastRequest.current = { text, mentions, sent, context, extra };
    const chatId = extra?.fresh ? null : conversationId;
    const controller = new AbortController();
    abortRef.current = controller;
    stoppingRef.current = false;
    setStopping(false);
    setPending(true);
    setStreamComplete(false);
    setDraft("");
    setTurnError(null);
    setStreaming("");
    setLiveTools([]);
    setLiveStep(null);
    setTurnRefs([]);
    setWorking("Assistant is thinking…");
    setOptimistic([{ id: `local-${Date.now()}`, role: "user", content: text, mentions, toolCalls: [], model: null, createdAt: new Date().toISOString(), ...(extra?.asks ? { asks: extra.asks } : {}) }]);
    let nextId = chatId;
    const held: { reply: { messageId?: string; content: string; failed?: boolean; refs?: AssistantRef[] } | null } = { reply: null };
    try {
      const response = await fetch(`${API}/api/assistant/turn`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({
          conversationId: chatId ?? undefined,
          message: text,
          ...(mentions.length ? { mentions } : {}),
          ...(context ? { referenceContext: context } : {}),
          ...(toolsDraftRef.current !== null ? { toolsOff: toolsDraftRef.current } : {}),
          ...(extra?.asks ? { asks: extra.asks } : {}),
          // What the person typed, apart from what the message quotes: only their own words can ask for their handwriting.
          ...(sent && text.endsWith(sent.draft) ? { typed: sent.draft } : {}),
          ...(extra?.tier ? { tier: extra.tier } : picked ? { model: picked, provider: INCLUDED_PROVIDER, reasoningEffort: "default" } : tierOverride ? { tier: tierOverride } : {}),
          page: {
            path: pathname + (() => { const params = new URLSearchParams(); const current = new URLSearchParams(window.location.search); for (const key of ["q", "search", "who", "ids", "status", "owner", "project", "projectId", "view", "tab", "run", "session", "note", "skill", "item", "space", "provider", "days"]) { const value = current.get(key); if (value) params.set(key, value.slice(0, 200)); } return params.size ? `?${params}` : ""; })(),
            selection: window.getSelection()?.toString().slice(0, 2000) || undefined,
            surface: assistantSurface(pathname),
            taskId: peekId ?? undefined,
            meetingId: pathname === "/meetings" ? document.querySelector<HTMLElement>("[data-meeting-id]")?.dataset.meetingId : undefined,
            label: peekId ? "a task page" : pathname.startsWith("/pages/") ? "a note" : pathname.slice(1) || "Today",
          },
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const raw = await response.text();
        let parsed: { error?: string; message?: string; code?: string; model?: string; resetsAt?: string } = {};
        try {
          parsed = JSON.parse(raw) as typeof parsed;
        } catch {
          // not json
        }
        const refused = includedRefusal(parsed);
        if (refused) {
          refreshIncluded(client);
          throw new ApiError(refused, response.status, parsed.code ?? null);
        }
        const mark = quotaMessage(parsed);
        if (mark) {
          markModelOutOfQuota(mark);
          void client.invalidateQueries({ queryKey: ["models"] });
        }
        throw new ApiError(parsed.message || parsed.error || raw || "The assistant did not answer.", response.status);
      }
      await readSse(response, (event, data) => {
        const frame = data as {
          text?: string;
          content?: string;
          conversationId?: string;
          message?: string;
          messageId?: string;
          userMessageId?: string;
          type?: string;
          call?: AssistantToolCallRecord;
          preview?: string;
          code?: string;
          model?: string;
          resetsAt?: string;
          saveFailed?: boolean;
          failed?: boolean;
          refs?: AssistantRef[];
        };
        if (event === "status") {
          if (frame.userMessageId) setOptimistic((rows) => rows.map((row) => row.role === "user" ? { ...row, id: frame.userMessageId! } : row));
          if (frame.text && !stoppingRef.current) {
            setWorking(frame.text);
            setLiveStep(frame.text);
          }
          if (frame.conversationId) {
            nextId = frame.conversationId;
            conversationRef.current = frame.conversationId;
            setConversationId(frame.conversationId);
          }
        }
        if (event === "delta") setStreaming((value) => value + (frame.text ?? ""));
        if (event === "refs") setTurnRefs(savedRefs(frame.refs));
        if ((event === "tool" || event === "pending") && frame.call) {
          const call = frame.preview ? { ...frame.call, summary: frame.preview } : frame.call;
          setLiveTools((rows) => [...rows.filter((row) => row.id !== call.id), call]);
          setLiveStep(null);
          if (event === "tool" && call.state === "ok" && call.isWrite) refreshAfterAssistantWrite(client);
        }
        if (event === "error") {
          // Credits used, paused for everyone, or not set up: not a quota mark on the model.
          const refused = includedRefusal(frame);
          if (refused) {
            refreshIncluded(client);
            setTurnError(refused);
            return;
          }
          const mark = quotaMessage(frame);
          if (mark) {
            markModelOutOfQuota(mark);
            void client.invalidateQueries({ queryKey: ["models"] });
          }
          setTurnError(assistantErrorText(frame.message ?? ASSISTANT_UNAVAILABLE));
        }
        if (event === "done") setStreamComplete(true);
        if (event === "done" && frame.conversationId) {
          nextId = frame.conversationId;
          if (frame.saveFailed && frame.content) held.reply = { messageId: frame.messageId, content: frame.content, failed: frame.failed, refs: savedRefs(frame.refs) };
        }
      });
      setStreamComplete(true);
      if (nextId) setConversationId(nextId);
      await client.invalidateQueries({ queryKey: ["assistant-messages", nextId] });
      void client.invalidateQueries({ queryKey: ["assistant-chats"] });
      if (picked || settings.data?.settings.models[tier]?.provider === INCLUDED_PROVIDER) void client.invalidateQueries({ queryKey: INCLUDED_USAGE_KEY });
      const kept = held.reply;
      if (kept && nextId) {
        client.setQueryData(["assistant-messages", nextId], (current: { messages: AssistantMessageRecord[] } | undefined) => {
          if (!current) return current;
          if (kept.messageId && current.messages.some((row) => row.id === kept.messageId)) {
            return {
              ...current,
              messages: current.messages.map((row) => (row.id === kept.messageId ? { ...row, content: kept.content } : row)),
            };
          }
          return {
            ...current,
            messages: [
              ...current.messages,
              {
                id: kept.messageId || `unsaved-${Date.now()}`,
                role: kept.failed ? "error" : "assistant",
                content: kept.content,
                ...(kept.refs?.length ? { mentions: kept.refs as PageMention[] } : {}),
                toolCalls: [],
                model: null,
                createdAt: new Date().toISOString(),
              },
            ],
          };
        });
      }
      setOptimistic([]);
      setStreaming("");
      setLiveTools([]);
      setLiveStep(null);
      if (sent) attachments.release(sent.files);
      setTurnRefs([]);
    } catch (error) {
      if (isSilentCancellation(error, controller.signal)) {
        // The server saves its own reply for a stopped turn; it shows once it is saved.
        setTurnError(null);
        setStreaming("");
        setLiveTools([]);
        setLiveStep(null);
        if (sent) attachments.release(sent.files);
        if (nextId) {
          const chat = nextId;
          setConversationId(chat);
          setOptimistic((rows) => rows.filter((row) => row.role === "user" && !row.id.startsWith("local-")));
          for (const wait of [600, 3000]) window.setTimeout(() => void client.invalidateQueries({ queryKey: ["assistant-messages", chat] }), wait);
        } else {
          setOptimistic([]);
        }
      } else {
        setDraft((current) => current || (sent ? sent.draft : text));
        if (sent) attachments.restore(sent.files);
        if (sent?.attached?.length) setAttached((current) => (current.length ? current : sent.attached!));
        setTurnError((error as Error).message);
        setOptimistic([]);
      }
    } finally {
      setPending(false);
      setWorking(null);
      abortRef.current = null;
      stoppingRef.current = false;
      setStopping(false);
    }
  };

  /**
   * Asks the server to stop the turn and waits for it to end the stream with its saved reply. The request
   * is cut only when there is no chat to stop yet, the stop is refused, or the turn does not end soon.
   */
  const stop = () => {
    const controller = abortRef.current;
    if (!controller || stoppingRef.current) return;
    stoppingRef.current = true;
    setStopping(true);
    setWorking("Stopping…");
    const id = conversationRef.current;
    if (!id) {
      controller.abort();
      return;
    }
    api.stopAssistant(id).then(
      () => window.setTimeout(() => { if (abortRef.current === controller) controller.abort(); }, 20_000),
      () => controller.abort(),
    );
  };

  const saved = messages.data?.messages ?? [];
  const all = [...saved, ...optimistic.filter((row) => !saved.some((message) => message.id === row.id))];
  const lastMessage = all.at(-1);
  const tail = (!pending || streamComplete) && lastMessage?.role === "assistant" && !lastMessage.outside && !/^The model runtime (?:is not running|could not be reached)/i.test(lastMessage.content) ? lastMessage : null;
  const executing = pending && !streamComplete && !stopping && !turnError;
  const hasOutput = Boolean(streaming || liveTools.length);
  const waiting = executing && !hasOutput;
  // While a reply streams: the records its calls returned, the ones the turn showed the model, and the question's mentions.
  const liveRefs = [...callRefs(liveTools), ...turnRefs, ...(lastRequest.current?.mentions ?? [])];
  const liveShowIds = asksForIds(lastRequest.current?.text);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [all.length, pending, streaming]);

  /** Sends `text` with the files on the shelf. False when it could not go yet, with the reason on the shelf. */
  const send = (text: string, typed: PageMention[] = [], handed: AssistantAttachment[] = attached, extra?: TurnExtra & { context?: string }): boolean => {
    if (abortRef.current) return false;
    if (attachments.uploading) {
      attachments.setNotice("Wait for the uploads to finish, or cancel them, then send.");
      return false;
    }
    const files = attachments.take();
    const mentions = withAttachedFiles(typed, attachmentMentions(files));
    if (fileCount(mentions) > CHAT_FILES_MAX) {
      attachments.restore(files);
      attachments.setNotice(`A message can carry up to ${CHAT_FILES_MAX} files, counting @file mentions. Remove some, then send.`);
      return false;
    }
    const head = quoteAttachments(handed);
    const message = [head, text].filter(Boolean).join("\n\n") || (files.length ? attachmentsOnlyMessage(files.length) : "");
    if (!message) return false;
    const context = [attachmentContext(handed), extra?.context ?? ""].filter(Boolean).join("\n\n") || undefined;
    void sendText(message, mentions, { draft: text, files, attached: handed }, context, extra?.tier || extra?.fresh || extra?.asks ? { tier: extra.tier, fresh: extra.fresh, asks: extra.asks } : undefined);
    setAttached([]);
    return true;
  };

  /**
   * The failed turn again. Files that came back to the shelf after it failed leave it again; one the
   * person removed from the shelf meanwhile is not sent.
   */
  const retryLast = () => {
    const request = lastRequest.current;
    if (!request) return;
    const sent = request.sent;
    const again = request.extra?.tier || request.extra?.asks ? { tier: request.extra.tier, asks: request.extra.asks } : undefined;
    if (!sent) return void sendText(request.text, request.mentions, undefined, request.context, again);
    const attached = new Set(sent.files.flatMap((file) => (file.fileId ? [file.fileId] : [])));
    const typed = request.mentions.filter((mention) => !(mention.kind === "file" && attached.has(mention.id)));
    const taken = sent.files.length ? attachments.take(sent.files) : [];
    void sendText(request.text, withAttachedFiles(typed, attachmentMentions(taken)), { draft: sent.draft, files: taken, attached: sent.attached }, request.context, again);
  };

  const submit = () => {
    const text = toMarkdown(draft).trim();
    if ((!text && !attachments.ready.length && !attached.length) || pending) return;
    if (send(text, mention.takeMentions(text), attached, likeMePick ? { asks: likeMePick } : undefined)) {
      mention.clear();
      setLikeMe(null);
    }
  };

  const tiers = settings.data?.settings.models;

  const chord = assistantChord || (mod === "⌘" ? "⌘J" : "Ctrl+J");
  // Always mounted and only hidden: mounting again after a task closes would measure from the corner and slide back.
  const launcher = (
    <AskLauncher
      hidden={open || onCode || pathname.startsWith("/start")}
      working={executing}
      onOpen={() => setOpen(true)}
      title={`Ask Ensemble (${chord}). Drag to move it.`}
    />
  );
  if (!open || onCode) return launcher;

  const savedMessage = (message: AssistantMessageRecord, index: number, sharedHeading = false) => (
    <Message key={message.id} message={message} sharedHeading={sharedHeading} context={replyContext(all, index)} conversationId={conversationId} onChoose={(choice) => void send(choice)} onRetry={pending ? undefined : () => {
      const previous = all.slice(0, index).reverse().find(row => row.role === "user");
      if (previous) void sendText(previous.content, previous.mentions ?? []);
    }} />
  );

  const filesDragged = (event: DragEvent<HTMLDivElement>) => Array.from(event.dataTransfer?.types ?? []).includes("Files");

  return createPortal(
    <LayerFloor.Provider value={ASSISTANT_LAYER}>
    {launcher}
    <div
      ref={panel}
      data-assistant-surface
      style={{ zIndex: ASSISTANT_LAYER, ...panelSize.style }}
      onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); setOpen(false); requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('button[aria-label="Ask Ensemble"]')?.focus()); } }}
      // The whole window takes dropped files, so one dropped beside the box is attached, not opened by the browser.
      onDragEnter={(event) => {
        if (!filesDragged(event)) return;
        event.preventDefault();
        dragDepth.current += 1;
        setDropping(true);
      }}
      onDragOver={(event) => {
        if (!filesDragged(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(event) => {
        if (!filesDragged(event)) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setDropping(false);
      }}
      onDrop={(event) => {
        dragDepth.current = 0;
        setDropping(false);
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (!files.length) return;
        event.preventDefault();
        attachments.add(files);
        input.current?.focus();
      }}
      data-expanded={expanded || undefined}
      className={cx(
        "assistant-window pop-in fixed flex flex-col overflow-hidden border border-line-strong shadow-pop",
        expanded ? "inset-x-[5vw] bottom-6 top-[5vh]" : "bottom-5 right-5 h-[min(720px,85vh)] w-[min(660px,94vw)]",
      )}
    >
      {panelSize.enabled ? PANEL_EDGES.map((edge) => <div key={edge} {...panelSize.handleProps(edge)} />) : null}
      <div className="assistant-window-header flex shrink-0 items-center gap-2 px-4">
        <BrandMorph size={24} />
        <div className="min-w-0 flex-1"><span className="text-[14px] font-semibold">Ensemble assistant</span><span className="assistant-header-hint">Your workspace, in conversation</span></div>
        <button
          type="button"
          className="icon-btn"
          title={pending ? "Recent chats (after this answer)" : "Recent chats"}
          aria-label="Recent chats"
          aria-expanded={history}
          disabled={pending}
          onClick={() => setHistory((value) => !value)}
          data-chat-history-toggle
        >
          <History size={15} />
        </button>
        <button type="button" className="icon-btn" title="New chat" aria-label="New chat" onClick={() => { setHistory(false); setConversationId(null); setLikeMe(null); }}>
          <Plus size={15} />
        </button>
        {/* Not on a phone, where the panel always fills the screen (globals.css .assistant-expand). */}
        <button type="button" className="icon-btn assistant-expand" title={expanded ? "Shrink" : "Expand"} aria-label={expanded ? "Shrink" : "Expand"} onClick={() => setExpanded(!expanded)}>
          {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
        <button type="button" className="icon-btn" title={`Close (${mod === "⌘" ? "⌘J" : "Ctrl+J"})`} aria-label="Close" onClick={() => setOpen(false)}>
          <X size={15} />
        </button>
      </div>

      {history ? (
        <ChatHistory
          chats={chats.data?.conversations ?? []}
          loading={chats.isLoading}
          current={conversationId}
          onClose={closeHistory}
          onPick={(id) => {
            setHistory(false);
            setTurnError(null);
            setOptimistic([]);
            setConversationId(id);
            // A pick is for one message in one chat: another chat starts as usual.
            setLikeMe(null);
            window.setTimeout(() => input.current?.focus(), 30);
          }}
          onDelete={(id) => void deleteChat(id)}
        />
      ) : null}

      <div ref={scroller} className="assistant-conversation min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {all.length === 0 ? (
          <EmptyAssistant
            pathname={pathname}
            name={shell.data?.user?.name ?? null}
            onPick={(text) => {
              // On Connect a starter is a setup question: it goes with the same setup facts as Need a hand?.
              if (!pathname.startsWith("/connect")) return void send(text);
              void Promise.all([import("@/lib/connect/help"), import("@/lib/connect/configs")]).then(([help, configs]) => {
                send(text, [], attached, { context: help.helpContext({ hostedUrl: configs.hostedMcpUrl({ origin: window.location.origin }) }) });
              }, () => send(text));
            }}
          />
        ) : (
          all.map((message, index) => message === tail ? null : savedMessage(message, index))
        )}
        <div className={pending || tail ? "assistant-turn assistant-live-turn" : "contents"}>
          <div className="assistant-message-heading empty:hidden">
            <AgentActivityMark kind={!executing ? null : waiting ? "exchange" : "weave"} rest={Boolean(tail) || hasOutput} />
            {waiting ? <span role="status">{working && working !== "Working…" && working !== "Assistant is thinking…" ? working : "Waiting for a reply"}</span> : stopping ? <span role="status">Stopping…</span> : tail || hasOutput ? <span>Ensemble</span> : null}
            <WaitingTime waiting={waiting} />
          </div>
          {tail ? savedMessage(tail, all.length - 1, true) : pending ? <>
            {liveTools.length ? <ToolSteps live calls={liveTools} conversationId={conversationId} refs={liveRefs} running={!executing || streaming ? null : liveStep ?? "Thinking…"} /> : null}
            {streaming ? (
              <div className="assistant-answer-body">
                <MarkdownText text={formatEntityText(streaming, liveRefs, { streaming: true, showIds: liveShowIds })} streaming />
              </div>
            ) : null}
            <ToolProposals calls={liveTools} conversationId={conversationId} refs={liveRefs} />
          </> : null}
        </div>
      </div>

      <div className="assistant-composer-area relative shrink-0">
        <MentionPopover menu={mention} />
        {turnError && !all.some(message => message.role === "error" && assistantErrorText(message.content) === assistantErrorText(turnError)) ? <AssistantFailure message={turnError} onRetry={pending ? undefined : retryLast} /> : null}
        <div className="assistant-composer tile flex flex-col gap-2 p-2.5" data-dropping={dropping ? "" : undefined}>
          <AttachmentShelf attachments={attachments} hintId={uploadHint} />
          {attached.length ? (
            <ul className="assistant-handed" aria-label="Attached to this message">
              {attached.map((item, index) => (
                <li key={`${item.source.kind}-${item.source.id}-${index}`} className="assistant-handed-chip" title={item.text || item.source.title}>
                  <Quote size={12} className="shrink-0 text-accent" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{item.text ? `“${item.text.replace(/\s+/g, " ").slice(0, 80)}”` : item.source.title}</span>
                  <span className="max-w-[40%] shrink-0 truncate text-faint">{item.text ? item.source.title : "whole"}</span>
                  <button type="button" className="icon-btn h-5 w-5" aria-label="Remove" onClick={() => setAttached((current) => current.filter((_, at) => at !== index))}>
                    <X size={11} />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="assistant-composer-row flex items-end gap-1.5">
            <AttachMenu attachments={attachments} onAttached={() => window.setTimeout(() => input.current?.focus(), 30)} />
            <MentionTextarea
              menu={mention}
              rows={1}
              value={draft}
              onChange={format.onChange}
              onSelect={format.onSelect}
              onKeyDown={(event) => {
                if (mention.onKeyDown(event)) return;
                if (format.onKeyDown(event)) return;
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  submit();
                }
              }}
              onPaste={(event) => {
                const files = pastedFiles(event.clipboardData);
                if (!files.length) return;
                event.preventDefault();
                attachments.add(files);
              }}
              placeholder="Ask, or tell me what to change. @ to mention…"
              fieldClassName="flex-1"
              className="box-border min-h-8 resize-none overflow-hidden bg-transparent px-1 py-1 text-[13.5px] leading-6 outline-none placeholder:text-faint"
            />
            <button
              type="button"
              className="assistant-send icon-btn"
              onClick={pending ? stop : submit}
              disabled={pending ? stopping : attachments.uploading > 0 || (!draft.trim() && !attachments.ready.length)}
              aria-label={pending ? (stopping ? "Stopping" : "Stop") : "Send"}
              title={pending ? (stopping ? "Stopping" : "Stop") : attachments.uploading ? "Send is available when the files finish uploading" : "Send"}
              aria-describedby={!pending && attachments.uploading ? uploadHint : undefined}
            >
              {pending ? <span className="text-[11px] font-semibold">Stop</span> : <ArrowUp size={15} />}
            </button>
          </div>
          {dropping ? <div className="assistant-drop-target" aria-hidden="true">Drop files to attach them to this message</div> : null}
        </div>
        <div className="assistant-composer-options mt-2 flex flex-wrap items-center gap-3 text-[12px] text-faint">
          <Popover width={360} trigger={(open, toggle) => <button type="button" className="btn min-w-0 max-w-full" aria-label="Complexity" aria-haspopup="listbox" aria-expanded={open} onClick={toggle}><span className="truncate">{picked ? `${includedModelName(picked)} · Included` : `${TIER_LABEL[tier]} · ${tiers ? tierModelName(tiers[tier].provider, tiers[tier].model) : "Automatic"}`}</span><ChevronDown size={13} /></button>}>
            {close => <div role="listbox" aria-label="Response complexity" className="space-y-1" onKeyDown={event => {
              const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]')];
              const index = options.indexOf(document.activeElement as HTMLButtonElement);
              const next = event.key === "ArrowDown" ? (index + 1) % options.length : event.key === "ArrowUp" ? (index + options.length - 1) % options.length : event.key === "Home" ? 0 : event.key === "End" ? options.length - 1 : -1;
              if (next >= 0) { event.preventDefault(); options[next]?.focus(); }
            }}>{(Object.keys(TIER_LABEL) as Complexity[]).map(key => <button key={key} type="button" role="option" aria-selected={!picked && tier === key} className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-[13px] text-ink hover:bg-hover" onClick={() => { setIncludedPick(null); setTierOverride(key); close(); }}><span><strong className="font-medium">{TIER_LABEL[key]}</strong><small className="mt-1 block text-muted">{tierModelLabel(tiers?.[key]) ?? "Automatic"}{quotaSuffix(tiers?.[key].model, quotas)}</small></span>{!picked && tier === key ? <Check size={14} /> : null}</button>)}
              {!includedModels.length && localOnly ? <div className="mt-1 border-t border-line pt-2"><IncludedLocalOnly compact onNavigate={close} /></div> : null}
              {includedModels.length ? <div role="group" aria-label={INCLUDED_LABEL} className="mt-1 border-t border-line pt-2">
                <div className="px-3 pb-1 text-[11.5px] text-muted">{INCLUDED_LABEL}{usage.data?.available ? ` · ${includedNote(usage.data)}` : ""}</div>
                {includedModels.map(model => <button key={model} type="button" role="option" aria-selected={picked === model} className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-[13px] text-ink hover:bg-hover" onClick={() => { setIncludedPick(model); close(); }}><span className="inline-flex items-center gap-2"><ModelLogo model={model} provider={INCLUDED_PROVIDER} size={13} />{includedModelName(model)}</span>{picked === model ? <Check size={14} /> : null}</button>)}
              </div> : null}</div>}
          </Popover>
          <LikeMePicker value={likeMePick} onChange={setLikeMe} choices={likeMeChoices} />
          <ToolsPicker
            value={toolsDraft ?? messages.data?.conversation?.toolsOff ?? []}
            scope="chat"
            variant="button"
            onChange={(next) => {
              setToolsDraft(next);
              const id = conversationRef.current;
              if (id) void api.setConversationToolsOff(id, next).catch(() => undefined);
            }}
          />
          <span className="assistant-key-hint" aria-live="polite">{format.inList ? `Enter for the next item · ⇧ Enter for a line in it · ${mod === "⌘" ? "⌘" : "Ctrl+"}Enter to send` : "Enter to send · ⇧ Enter for a new line"}</span>
        </div>
      </div>
    </div>
    </LayerFloor.Provider>, document.body
  );
}
