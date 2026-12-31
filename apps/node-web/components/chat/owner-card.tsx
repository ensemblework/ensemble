"use client";

/**
 * The frame of every card only its owner sees, and its checkpoint (DESIGN_SPEC §5.2). While a card waits for its owner
 * its head says so ("Needs you", who asks, when); once answered it folds into a checkpoint chip in the chat, one line
 * saying what was decided, which opens back into the card, read only (lib/checkpoints.ts).
 */
import { AlertTriangle, Check, ChevronDown, Clock3, Lock, X } from "lucide-react";
import { createContext, useContext, useId, useState, type ReactNode } from "react";
import { cardCheckpoint, cardOpen, withLocalAnswer, type Checkpoint } from "@node/lib/checkpoints";
import { useLocalAnswer } from "@node/lib/hooks";
import type { Badge } from "@node/lib/plan";
import { clock } from "@node/lib/text";
import type { Message, NodePublic } from "@node/lib/types";
import { NodeGlyph } from "../node-avatar";
import { Pill } from "../ui";

/** Set around a settled card opened from its checkpoint: it shows as a record, not as a question. */
const Settled = createContext(false);
/** Set around a card shown in the strip above the composer: the strip is its frame and says who asks. */
export const InTray = createContext(false);
/** Who asks and when, for the card's head (set by approval-card.tsx around each owner card). */
export const AskMeta = createContext<{ node?: NodePublic; at?: string } | null>(null);

/** The frame of a card only its owner sees: who asks and where it stands, what it asks, that it is theirs alone. */
export function OwnerCard({ title, state, children }: { title: ReactNode; state: Badge; children: ReactNode }) {
  const settled = useContext(Settled);
  const tray = useContext(InTray);
  const meta = useContext(AskMeta);
  // An open card in the warning tone waits for its owner; one being carried out has its own tone.
  const waiting = !settled && state.tone === "warn";
  return (
    <div
      data-owner-card={waiting ? "waiting" : settled ? "settled" : "open"}
      className={tray ? "owner-card" : `owner-card mt-1 w-full max-w-[min(560px,94%)] rounded-[18px] p-3.5 ${settled ? "bg-transparent" : "bg-panel"} shadow-[inset_0_0_0_1px_rgb(var(--line))]`}
    >
      {tray ? null : (
        <div className="flex min-h-5 items-center gap-2 text-[12.5px]">
          {waiting ? (
            <>
              <span className="needs-you-dot" aria-hidden />
              <span className="shrink-0 font-medium text-warn">{state.label === "Waiting for you" ? "Needs you" : state.label}</span>
            </>
          ) : (
            <Pill tone={state.tone}>{state.label}</Pill>
          )}
          {meta?.node ? (
            <span className="flex min-w-0 items-center gap-1.5 text-muted">
              <span className="text-faint" aria-hidden>·</span>
              <NodeGlyph avatar={meta.node.avatar} size={16} />
              <span className="truncate">{meta.node.name}</span>
            </span>
          ) : null}
          <span className="ml-auto flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums text-faint">
            <span className="text-private" title="Only you see this card"><Lock size={10} aria-hidden /><span className="sr-only">Only you</span></span>
            {meta?.at ? <time dateTime={meta.at}>{clock(meta.at)}</time> : null}
          </span>
        </div>
      )}
      <div className={`${tray ? "" : "mt-2 "}break-words text-[14px] font-medium leading-5`}>{title}</div>
      <div className="owner-card-body mt-2">{children}</div>
    </div>
  );
}

const ICONS = { check: Check, x: X, alert: AlertTriangle, clock: Clock3 } as const;
const TONES: Record<Checkpoint["tone"], string> = { ok: "bg-ok/[.16] text-ok", muted: "bg-ink/[.08] text-muted", danger: "bg-danger/[.16] text-danger", warn: "bg-warn/[.16] text-warn" };

/** One checkpoint: a small round icon and one line; a button that opens what it stands for when there is more. */
export function CheckpointChip({ point, expanded, onToggle, controls, privateMark = false }: { point: Checkpoint; expanded?: boolean; onToggle?: () => void; controls?: string; privateMark?: boolean }) {
  const Icon = ICONS[point.icon];
  const content = (
    <>
      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${TONES[point.tone]}`}>
        <Icon size={12} strokeWidth={2.5} aria-hidden />
      </span>
      <span className="line-clamp-2 min-w-0 break-words text-left">{point.text}</span>
      {privateMark ? (
        <span className="shrink-0 text-private" title="Only you see this">
          <Lock size={11} aria-hidden />
          <span className="sr-only">(only you)</span>
        </span>
      ) : null}
      {onToggle ? <ChevronDown size={13} className={`shrink-0 text-muted transition-transform motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`} aria-hidden /> : null}
    </>
  );
  const style = "inline-flex min-h-8 max-w-full items-center gap-2 rounded-full bg-ink/[.05] py-1 pl-1.5 pr-3 text-[13px] leading-snug text-ink/85";
  if (!onToggle) return <span className={style} data-checkpoint-chip>{content}</span>;
  return (
    <button type="button" data-checkpoint-chip aria-expanded={expanded} aria-controls={controls} onClick={onToggle} className={`${style} transition-colors duration-100 hover:bg-ink/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/40`}>
      {content}
    </button>
  );
}

/**
 * A card in the chat: open while it waits for its owner (or its answer is being carried out), else its
 * checkpoint, which opens into the card read only. An answer given here shows at once, before Ensemble
 * updates the card (`useLocalAnswer`). The card stays mounted while folded, so what was answered on it
 * piece by piece is kept when it opens again.
 */
export function CardCheckpoint({ message, handle, roomTitle, children }: { message: Message; handle: string; roomTitle: string; children: (message: Message) => ReactNode }) {
  const local = useLocalAnswer(message.id);
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const data = withLocalAnswer(message.data, local);
  const shown = data === message.data ? message : { ...message, data };
  const settled = !cardOpen(data);
  return (
    <div className={settled ? "mt-0.5" : ""} data-checkpoint={settled ? message.id : undefined}>
      {settled ? <CheckpointChip point={cardCheckpoint(data, { handle, roomTitle })} expanded={expanded} onToggle={() => setExpanded(!expanded)} controls={id} privateMark /> : null}
      <div id={id} hidden={settled && !expanded}>
        <Settled.Provider value={settled}>{children(shown)}</Settled.Provider>
      </div>
    </div>
  );
}
