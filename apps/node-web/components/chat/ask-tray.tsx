"use client";

/**
 * Questions for me (DESIGN_SPEC §5): every question a node or its run asks shows in full in the chat, where it was
 * asked, and stays there until it is answered, then folds into its checkpoint. While any wait, a strip is pinned above
 * the composer: "Needs you", who asks and what, "1 of 3", and Answer, which opens the same card inside the strip so the
 * chat keeps its place. Answered here, in Ensemble's Needs me or on the phone, it leaves the strip at once.
 */
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { cardWords } from "@node/lib/cards";
import { useActivity, useAnswerStates, useDecisions } from "@node/lib/hooks";
import type { AgentDecision, Message, NodePublic } from "@node/lib/types";
import { isAsk } from "@node/lib/work-tree";
import { DecisionActions } from "../decision-answer";
import { NodeGlyph } from "../node-avatar";
import { ApprovalCard } from "./approval-card";
import type { MessageContext } from "./message";
import { InTray } from "./owner-card";
import { cardWaits, usePermissionEpoch, useQuietEpoch } from "./quiet-permission";

/**
 * One entry of the strip: a question's card, or a run's question that Ensemble's Needs me lists with no card of its own
 * here (answered in the strip). `sending`: its answer is on its way, so it stays put until Ensemble settles it.
 */
type Item = { key: string; sending: boolean } & ({ message: Message; decision?: undefined } | { decision: AgentDecision; message?: undefined });

/** A question's line in the strip: who asks, and what. */
export function askTitle(message: Message, node: NodePublic | undefined, roomTitle: string): string {
  const words = cardWords(message.data, node?.slug ?? "node", roomTitle);
  const detail = typeof message.data?.title === "string" && message.data.title.trim() && !words.title.includes(message.data.title.trim()) ? ` · ${message.data.title.trim()}` : "";
  return `${(message.body?.split("\n")[0]?.trim() || words.title).replace(/\.$/, "")}${detail}`;
}

/**
 * A card in the chat: while it waits (`asking`), a question answered right there. The same element either way, so a card
 * that settles keeps what was answered on it piece by piece (React would mount a new card for a different element).
 */
export function AskLine({ message, ctx, node, asking = true }: { message: Message; ctx: MessageContext; node?: NodePublic; asking?: boolean }) {
  return (
    <div data-ask-line={asking ? message.id : undefined} data-ask-current={(asking && ctx.askOpen === message.id) || undefined}>
      <ApprovalCard message={message} ctx={ctx} node={node} />
    </div>
  );
}

/**
 * The strip pinned above the composer while questions wait: folded to one line by default; Answer opens the card
 * inside it, the chevron folds it again. `current` is the one it names; each `request` (a question chosen in the chat,
 * "Go to the question" or the work tree) opens it here. It cannot be dismissed while a question waits.
 *
 * What it lists, as Ensemble's Needs me does: this chat's waiting cards loaded here, those the activity feed lists that
 * are not loaded (a loaded copy, settled or not, is the truth over the feed), and a run's question Needs me lists with no
 * card here (not one held for a plan's lead). An answer on its way keeps the card it was given in, sending, until
 * Ensemble settles it (a failed answer shows its error there, a risky allow asks to confirm there); then the strip goes
 * on to the next. A card answered in the chat leaves the strip at once.
 */
export function AskTray({ asks: loaded, ctx, nodes, current, onCurrent, request = 0 }: { asks: Message[]; ctx: MessageContext; nodes: Map<string, NodePublic>; current: string | null; onCurrent: (id: string | null) => void; request?: number }) {
  const client = useQueryClient();
  const activity = useActivity();
  const decisions = useDecisions();
  const states = useAnswerStates();
  useQuietEpoch();
  usePermissionEpoch();
  const [open, setOpen] = useState(false);
  // The entry the open strip shows: an answer given in it keeps it there while it is on its way.
  const shownKey = useRef<string | null>(null);
  const mountedKey = useRef<string | null>(null);
  const { cards, orphans, runs } = useMemo(() => {
    const loadedById = new Map<string, Message>();
    for (const [, list] of client.getQueriesData<Message[]>({ queryKey: ["messages"] })) for (const row of list ?? []) loadedById.set(row.id, row);
    const extra = (activity.data?.approvals ?? []).filter((row) => row.roomId === ctx.roomId && !loadedById.has(row.id) && isAsk(row) && cardWaits(row.authorNodeId ? nodes.get(row.authorNodeId) : undefined, row.data));
    const cards = [...loaded, ...extra].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const carded = new Set([...loadedById.values(), ...(activity.data?.approvals ?? [])].map((row) => (typeof row.data?.decisionId === "string" ? row.data.decisionId : null)).filter(Boolean));
    const runs = new Map((activity.data?.runs ?? []).filter((run) => run.roomId === ctx.roomId).map((run) => [run.jobId, run]));
    const now = Date.now();
    const orphans = (decisions.data ?? []).filter((row) => {
      const jobId = row.detail?.jobId ?? row.sessionId ?? "";
      const held = Boolean((row.detail as { heldForLead?: unknown } | null)?.heldForLead);
      return row.status === "pending" && row.canAnswer !== false && !held && runs.has(jobId) && !carded.has(row.id) && !(Date.parse(row.expiresAt ?? "") <= now);
    });
    return { cards, orphans, runs };
  }, [loaded, activity.data, decisions.data, ctx.roomId, nodes, client]);
  const keep = (key: string, id: string) => {
    const state = states.get(id);
    if (state === "answered") return null;
    if (state === "sending" && !(open && key === shownKey.current)) return null;
    return { key, sending: state === "sending" };
  };
  const items: Item[] = [
    ...cards.flatMap((message) => { const kept = keep(message.id, message.id); return kept ? [{ ...kept, message }] : []; }),
    ...orphans.flatMap((decision) => { const kept = keep(`decision:${decision.id}`, decision.id); return kept ? [{ ...kept, decision }] : []; }),
  ];
  const body = useRef<HTMLDivElement>(null);
  const found = items.findIndex((row) => row.key === current);
  const index = found >= 0 ? found : Math.max(0, items.findIndex((row) => row.key === shownKey.current));
  const item = items[index];
  // Asked to show one from the chat ("Go to the question", the work tree): the strip opens on it, each time.
  useEffect(() => {
    if (request > 0) setOpen(true);
  }, [request]);
  useEffect(() => {
    body.current?.scrollTo({ top: 0 });
  }, [current]);
  // Once nothing waits it folds again, so the next question arrives folded.
  useEffect(() => {
    if (!items.length) setOpen(false);
  }, [items.length]);
  shownKey.current = open && item ? item.key : null;
  // The card last opened here stays mounted while folded (its reason or confirmation is kept).
  if (open && item) mountedKey.current = item.key;
  if (!item) return null;
  const shown = item.message ?? null;
  const decision = item.decision ?? null;
  const authorId = shown ? shown.authorNodeId : (runs.get(decision?.detail?.jobId ?? decision?.sessionId ?? "")?.nodeId ?? null);
  const node = authorId ? nodes.get(authorId) : undefined;
  const asks = items;
  const go = (step: number) => onCurrent(items[(index + step + items.length) % items.length]!.key);
  const title = shown ? askTitle(shown, node, ctx.roomTitle) : `The run asks · ${decision!.title}`;
  const answer = () => {
    onCurrent(item.key);
    setOpen(true);
  };
  return (
    <section aria-label="Questions for you" data-ask-tray data-ask-count={asks.length} data-open={open || undefined} className="ask-tray mx-auto mb-2 w-full max-w-[800px] px-3 md:px-6">
      <div className="overflow-hidden rounded-[20px] bg-panel shadow-[inset_0_0_0_1px_rgb(var(--line))]">
        <div className="flex h-10 items-center gap-1.5 pl-3.5 pr-1.5">
          <span className="needs-you-dot" aria-hidden />
          <button type="button" onClick={() => (open ? setOpen(false) : answer())} disabled={item.sending} aria-expanded={open} title={title} className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch pl-0.5 text-left text-[12.5px] font-medium">
            <span className="shrink-0 text-warn">{item.sending ? "Sending…" : "Needs you"}</span>
            {node ? (
              <span className="hidden min-w-0 shrink-0 items-center gap-1.5 text-muted sm:flex">
                <span className="text-faint" aria-hidden>·</span>
                <NodeGlyph avatar={node.avatar} size={16} />
                <span className="max-w-[10rem] truncate">{node.name}</span>
              </span>
            ) : null}
            <span className="min-w-0 truncate text-muted"><span className="text-faint" aria-hidden>· </span>{title}</span>
          </button>
          {asks.length > 1 ? (
            <span className="flex shrink-0 items-center">
              <button type="button" onClick={() => go(-1)} disabled={item.sending} aria-label="Previous question" className="inline-flex size-7 items-center justify-center rounded-md text-muted transition-colors duration-100 hover:bg-raised hover:text-ink disabled:opacity-40"><ChevronLeft size={15} /></button>
              <span className="min-w-[2.75rem] text-center text-[11px] tabular-nums text-faint" aria-live="polite">{index + 1} of {asks.length}</span>
              <button type="button" onClick={() => go(1)} disabled={item.sending} aria-label="Next question" className="inline-flex size-7 items-center justify-center rounded-md text-muted transition-colors duration-100 hover:bg-raised hover:text-ink disabled:opacity-40"><ChevronRight size={15} /></button>
            </span>
          ) : null}
          {open ? (
            <button type="button" onClick={() => setOpen(false)} disabled={item.sending} aria-label="Fold the question" className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors duration-100 hover:bg-raised hover:text-ink disabled:opacity-40"><ChevronDown size={15} /></button>
          ) : (
            <button type="button" onClick={answer} aria-label={`Answer: ${title}`} className="inline-flex h-7 shrink-0 items-center rounded-full bg-warn/[.12] px-3 text-[12.5px] font-medium text-warn transition-colors duration-100 hover:bg-warn/[.2]">
              Answer
            </button>
          )}
        </div>
        {/* Kept mounted while folded, so a reason or a confirmation shown after an answer is still there when it opens again.
            While an answer is on its way (from here or from the chat) the copy here takes no press: one answer at a time. */}
        {open || mountedKey.current === item.key ? (
          <div ref={body} key={item.key} hidden={!open} inert={item.sending || undefined} className={`ask-tray-body scroll-thin max-h-[min(46dvh,440px)] overflow-y-auto overscroll-contain px-3.5 pb-3.5 ${item.sending ? "opacity-70" : ""}`} aria-busy={item.sending || undefined}>
            {shown ? (
              <InTray.Provider value>
                <ApprovalCard message={shown} ctx={ctx} node={node} />
              </InTray.Provider>
            ) : (
              <div className="space-y-2.5">
                <p className="break-words text-[14px] font-medium leading-5">{decision!.title}</p>
                {decision!.detail?.command ? (
                  <pre className="scroll-thin max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-ink/[.045] px-3 py-2 font-mono text-[12.5px] leading-[1.6]" tabIndex={0} aria-label="Command">
                    {decision!.detail.command}
                  </pre>
                ) : null}
                <DecisionActions key={decision!.id} decision={decision!} size="sm" denyLabel="Don't allow" />
              </div>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}
