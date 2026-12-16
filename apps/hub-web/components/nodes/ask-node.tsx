"use client";

/**
 * Reaching Ensemble Node from the rest of the Hub (docs/35 §9): Ask a node on a record opens a chat the person picks
 * in the Nodes tab with a draft about that record; a node-owned task links to its node's or crew's chat. All of it
 * only where the Nodes tab is offered (hosted Ensemble, the person's own space).
 */
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { MessageSquareShare, Users } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { api, type NodeChat, type NodeChats, type TaskRecord } from "@/lib/api";
import { chatHref, composeText, requestCompose, type AskSubject } from "@/lib/node-compose";
import { Popover } from "../ui";
import { NodeFace } from "../task/node-face";
import { useNodesTab } from "./node-shelf";

export const NODE_CHATS_KEY = ["node-chats"] as const;
const NO_CHATS: NodeChats = { chats: [], requests: [] };

/** My conversations in Node (`GET /api/node/chats`), read only while the Nodes tab is offered and `enabled`. */
export function useNodeChats(enabled = true) {
  const { offered } = useNodesTab();
  const query = useQuery({ queryKey: NODE_CHATS_KEY, queryFn: api.nodeChats, staleTime: 30_000, retry: false, enabled: offered && enabled });
  return { offered, data: offered ? (query.data ?? NO_CHATS) : NO_CHATS, loading: offered && enabled && query.isPending };
}

/** Whom Ask a node offers: my nodes' direct chats, then my crews, each newest first. */
export function askTargets(chats: readonly NodeChat[]): { nodes: NodeChat[]; crews: NodeChat[] } {
  return { nodes: chats.filter((chat) => chat.kind === "dm" && chat.node), crews: chats.filter((chat) => chat.kind === "crew") };
}

/** The chat of a task's node or crew, when it is one of mine; null otherwise. */
export function ownerChat(task: Pick<TaskRecord, "owner" | "assigneeNodeId" | "assigneeRoomId">, chats: readonly NodeChat[]): NodeChat | null {
  if (task.owner !== "node") return null;
  if (task.assigneeRoomId) return chats.find((chat) => chat.roomId === task.assigneeRoomId) ?? null;
  if (task.assigneeNodeId) return chats.find((chat) => chat.kind === "dm" && chat.node?.id === task.assigneeNodeId) ?? null;
  return null;
}

/** Opens `roomId` in the Nodes tab with a draft about `subject`. */
export function useAskNode(): (roomId: string, subject: AskSubject) => void {
  const router = useRouter();
  return (roomId, subject) => {
    requestCompose(roomId, composeText(subject));
    router.push(chatHref(roomId));
  };
}

const GROUP = "px-2 pb-1 pt-1 text-2xs font-medium uppercase tracking-wide text-faint";
const ROW = "row-tile flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px]";

/** The picker's rows: my nodes and crews; a pick opens that chat with the draft. */
function AskNodeList({ subject, close }: { subject: AskSubject; close: () => void }) {
  const { data, loading } = useNodeChats();
  const ask = useAskNode();
  const { nodes, crews } = askTargets(data.chats);
  const pick = (roomId: string) => {
    close();
    ask(roomId, subject);
  };
  if (loading) return <p className="px-2 py-1.5 text-[12.5px] text-muted" role="status">Finding your nodes…</p>;
  if (!nodes.length && !crews.length) return <p className="px-2 py-1.5 text-[12.5px] text-muted">You have no nodes yet. Make one in the Nodes tab.</p>;
  return (
    <div role="menu" aria-label="Ask a node">
      <p className="px-2 pb-1 pt-0.5 text-[12px] leading-4 text-muted">Opens the chat with a draft about this. Nothing is sent until you send it.</p>
      {nodes.length ? (
        <div role="group" aria-label="Nodes">
          <div className={GROUP}>Nodes</div>
          {nodes.map((chat) => (
            <button key={chat.roomId} type="button" role="menuitem" className={ROW} title={`${chat.title} · @${chat.node!.slug}`} onClick={() => pick(chat.roomId)}>
              <NodeFace look={chat.node!.avatar} paused={chat.node!.paused} size={18} />
              <span className="min-w-0 flex-1 truncate">{chat.title}</span>
              <span className="shrink-0 text-2xs text-faint">@{chat.node!.slug}</span>
            </button>
          ))}
        </div>
      ) : null}
      {crews.length ? (
        <div role="group" aria-label="Crews">
          <div className={GROUP}>Crews</div>
          {crews.map((chat) => (
            <button key={chat.roomId} type="button" role="menuitem" className={ROW} title={chat.title} onClick={() => pick(chat.roomId)}>
              <span className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-ink/10 text-muted" aria-hidden>
                <Users size={11} />
              </span>
              <span className="min-w-0 flex-1 truncate">{chat.title}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** "Ask a node" on a task, page, file, meeting or the board: nothing where the Nodes tab is not offered. */
export function AskNodeButton({ subject, compact = true }: { subject: AskSubject; compact?: boolean }) {
  const { offered } = useNodesTab();
  if (!offered) return null;
  return (
    <Popover
      align="right"
      width={260}
      maxHeight={420}
      trigger={(open, toggle) => (
        <button
          type="button"
          className={compact ? "icon-btn" : "btn h-7 gap-1.5 px-2.5 text-[12.5px]"}
          aria-label="Ask a node"
          title="Ask a node about this"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={toggle}
        >
          <MessageSquareShare size={compact ? 15 : 13} aria-hidden />
          {compact ? null : "Ask a node"}
        </button>
      )}
    >
      {(close) => <AskNodeList subject={subject} close={close} />}
    </Popover>
  );
}

/**
 * A link to a node-owned task's chat, its node's or its crew's: `children` is what it shows. Clicks and keys stay in
 * the link (a board card drags and opens on its own). Without a chat of mine it shows `fallback`, by default `children`
 * alone.
 */
export function NodeChatLink({
  task,
  className,
  label,
  children,
  fallback = children,
}: {
  task: Pick<TaskRecord, "owner" | "assigneeNodeId" | "assigneeRoomId">;
  className?: string;
  label?: string;
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const { data } = useNodeChats(task.owner === "node");
  const chat = ownerChat(task, data.chats);
  if (!chat) return <>{fallback}</>;
  return (
    <ChatAnchor roomId={chat.roomId} className={className} label={label ?? `Open the chat with ${chat.title}`} title={`Open the chat with ${chat.title}`}>
      {children}
    </ChatAnchor>
  );
}

/** A link to a Node chat in the Nodes tab that keeps its clicks and keys to itself (it may sit on a card that opens). */
export function ChatAnchor({ roomId, className, label, title, children }: { roomId: string; className?: string; label?: string; title?: string; children: ReactNode }) {
  const router = useRouter();
  const href = chatHref(roomId);
  const stop = (event: { stopPropagation: () => void }) => event.stopPropagation();
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    event.stopPropagation();
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    router.push(href);
  };
  return (
    <a href={href} className={className} aria-label={label} title={title} onPointerDown={stop} onKeyDown={stop} onClick={open}>
      {children}
    </a>
  );
}
