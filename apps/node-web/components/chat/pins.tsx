"use client";

import { Pin, PinOff } from "lucide-react";
import { useEffect, useState } from "react";
import { messagePreview, plainPreview } from "@node/lib/chat";
import { usePin, usePins } from "@node/lib/hooks";
import { ago } from "@node/lib/text";
import type { Member, Message, NodePublic, Room } from "@node/lib/types";
import { Drawer, Spinner } from "../ui";
import { authorLabel, type MessageContext } from "./message";

const excerpt = (message: Message) => (message.kind === "run" ? plainPreview(`Run: ${message.body}`) : messagePreview(message)).slice(0, 140);

/** The newest pin under the header; each click goes to the next one, like a chat app's pinned bar. */
export function PinnedBar({ room, ctx, onAll }: { room: Room; ctx: MessageContext; onAll: () => void }) {
  const pins = usePins(room.id, room.pinned.length > 0);
  const [at, setAt] = useState(0);
  const list = pins.data ?? [];
  useEffect(() => setAt(0), [room.pinned.length]);
  if (!room.pinned.length || !list.length) return null;
  const current = list[at % list.length]!;
  return (
    <div className="flex items-center gap-2 border-b border-line bg-panel/70 px-3 py-1.5 md:px-5">
      <button
        type="button"
        onClick={() => {
          ctx.onJump(current.id);
          setAt((at + 1) % list.length);
        }}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1 py-0.5 text-left hover:bg-raised"
        title="Go to the pinned message"
      >
        <span className="flex shrink-0 flex-col gap-0.5" aria-hidden>
          {list.slice(0, 4).map((row, index) => (
            <span key={row.id} className={`h-2 w-[3px] rounded-full ${index === at % Math.min(4, list.length) ? "bg-accent" : "bg-line"}`} />
          ))}
        </span>
        <span className="min-w-0">
          <span className="block text-[11px] font-medium text-muted">
            Pinned{list.length > 1 ? ` · ${(at % list.length) + 1} of ${list.length}` : ""}
          </span>
          <span className="block truncate text-sm">
            <span className="text-muted">{authorLabel(current, ctx)}: </span>
            {excerpt(current)}
          </span>
        </span>
      </button>
      <button type="button" onClick={onAll} className="shrink-0 rounded-lg px-2 py-1 text-xs text-muted hover:bg-raised hover:text-ink" aria-label="All pinned messages">
        <Pin size={14} />
      </button>
    </div>
  );
}

/**
 * Who wrote a pinned message (settings have no chat context): the room's members, then my other nodes, so a
 * pin by one of my nodes that has left the room still reads by its name.
 */
export function pinAuthors(room: Room, meId: string, mine: readonly NodePublic[] = []): Pick<MessageContext, "meId" | "nodes" | "people"> {
  const nodes = new Map<string, NodePublic>(mine.map((node) => [node.id, node]));
  const people = new Map<string, Extract<Member, { kind: "person" }>>();
  for (const member of room.members) {
    if (member.kind === "node") nodes.set(member.node.id, member.node);
    else people.set(member.accountId, member);
  }
  return { meId, nodes, people };
}

/** The pinned messages, newest first: each goes to its message; Unpin takes it off. In the drawer and in settings. */
export function PinsList({ room, who, onJump }: { room: Room; who: Pick<MessageContext, "meId" | "nodes" | "people">; onJump: (messageId: string) => void }) {
  const pins = usePins(room.id, true);
  const pin = usePin(room.id);
  if (pins.isLoading) return <div className="flex justify-center py-6 text-muted"><Spinner /></div>;
  if (pins.error) return <p className="text-sm text-danger">{pins.error.message}</p>;
  const list = pins.data ?? [];
  if (!list.length) return <p className="text-sm text-muted">Nothing is pinned. Pin a message from its menu (hover it, or press and hold on a phone).</p>;
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-xl bg-panel shadow-[inset_0_0_0_1px_rgb(var(--line))]" data-pins>
      {list.map((message) => (
        <li key={message.id} className="flex items-start gap-1 py-1 pl-1 pr-1.5">
          <button type="button" className="min-w-0 flex-1 rounded-lg px-2.5 py-1.5 text-left transition-colors duration-100 hover:bg-ink/[.04]" onClick={() => onJump(message.id)} title="Go to the message">
            <span className="flex items-baseline justify-between gap-2 text-[12.5px]">
              <span className="truncate font-medium">{authorLabel(message, who)}</span>
              <span className="shrink-0 text-[11px] tabular-nums text-faint">{ago(message.createdAt)}</span>
            </span>
            <span className="mt-0.5 line-clamp-2 block text-[13.5px] leading-5 text-ink/80">{excerpt(message)}</span>
          </button>
          <button type="button" aria-label="Unpin" title="Unpin" disabled={pin.isPending} className="mt-1 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted transition-colors duration-100 hover:bg-raised hover:text-ink disabled:opacity-40" onClick={() => pin.mutate({ messageId: message.id, pinned: false })}>
            <PinOff size={16} aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

export function PinsDrawer({ room, ctx, open, onClose, max }: { room: Room; ctx: MessageContext; open: boolean; onClose: () => void; max: number }) {
  return (
    <Drawer open={open} onClose={onClose} title="Pinned messages">
      <p className="mb-3 text-[13px] text-muted">Everyone in this conversation sees these. Up to {max}; only messages everyone here can read.</p>
      <PinsList room={room} who={ctx} onJump={(messageId) => { onClose(); ctx.onJump(messageId); }} />
    </Drawer>
  );
}
