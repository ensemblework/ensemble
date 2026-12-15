"use client";

/**
 * The Agents tab's view of the sessions the person's Ensemble Node nodes manage (docs/16 §9, docs/35 §8.12, #493).
 * The Nodes group in the sessions list holds each node's own sessions with the node's face and name; a thread a node
 * manages carries the node's face. Opening a node's session shows it read-only: its state, its recent turns, Stop,
 * and "Continue in the Agents tab", which makes it a thread of the person's own (the node lets it go). Sending to it
 * otherwise goes through the node's chat, so the node and the person never write into one session at once. A thread
 * of the person's own can go the other way: "Hand to a node" has a node take its session over, or watch its turn at
 * work and report.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, ChevronRight, Hand, Square, X } from "lucide-react";
import { useState } from "react";
import { NodeFace } from "@/components/task/node-face";
import { NodeByline } from "@/components/nodes/node-byline";
import { useToast } from "@/components/toast";
import { Spinner, cx } from "@/components/ui";
import { api, type AgentsTabNode, type AgentsTabNodes, type NodeSessionRow } from "@/lib/api";
import { shortAgo } from "@/lib/code-agent";
import { usePersistentState } from "@/lib/prefs";

const NONE: AgentsTabNodes = { sessions: [], threads: {} };

/** The sessions the person's nodes manage. A Hub without nodes, or a space shared with you, has none. */
export function useAgentsTabNodes(enabled = true) {
  const query = useQuery({ queryKey: ["agents-tab-nodes"], queryFn: api.agentsTabNodes, enabled, staleTime: 10_000, refetchInterval: enabled ? 30_000 : false, retry: false });
  // An older server answers without one part or the other.
  const nodes: AgentsTabNodes = query.data ? { sessions: query.data.sessions ?? [], threads: query.data.threads ?? {} } : NONE;
  return { ...query, nodes };
}

function refreshNodes(client: ReturnType<typeof useQueryClient>) {
  void client.invalidateQueries({ queryKey: ["agents-tab-nodes"] });
}

/** As agent-actions.tsx `refreshThreads`, which imports this file. */
function refreshThreads(client: ReturnType<typeof useQueryClient>, threadId: string) {
  void client.invalidateQueries({ queryKey: ["code-threads"] });
  void client.invalidateQueries({ queryKey: ["code-thread", threadId] });
}

const STATUS_LABEL: Record<NodeSessionRow["status"], string> = { working: "Working", waiting: "Needs an answer", queued: "Queued", idle: "Idle" };

/** The node's face on a thread it manages, in the sessions list and the thread's head. */
export function NodeThreadMark({ entry }: { entry: AgentsTabNode }) {
  return (
    <span className="inline-flex shrink-0" title={`${entry.node.name} manages this session`} data-testid="node-thread-mark">
      <NodeFace look={entry.node.avatar} paused={entry.node.paused} size={13} />
      <span className="sr-only">, {entry.node.name} manages this session</span>
    </span>
  );
}

/** The Nodes group of the sessions list: each node's own sessions, newest first, folded until opened (remembered). */
export function NodeSessionsGroup({ rows, selected, onOpen }: { rows: NodeSessionRow[]; selected: string | null; onOpen: (row: NodeSessionRow) => void }) {
  const [open, setOpen] = usePersistentState("ensemble.code.nodesOpen", true);
  if (!rows.length) return null;
  const working = rows.filter((row) => row.status === "working" || row.status === "waiting").length;
  return (
    <section className="code-project-group" aria-label="Nodes" data-testid="code-node-sessions">
      <div className="code-project">
        <button type="button" className="code-project-fold" aria-label={open ? "Collapse Nodes" : "Expand Nodes"} onClick={() => setOpen(!open)}>
          <ChevronRight size={12} className={cx("shrink-0 transition-transform", open && "rotate-90")} aria-hidden />
        </button>
        <button type="button" className="code-project-name" onClick={() => setOpen(!open)} title="Agent sessions your nodes started and manage">
          <NodeFace size={14} />
          <span className="min-w-0 flex-1 truncate text-left">Nodes</span>
          <span className="text-[11px] font-normal tabular-nums text-faint">{working ? `${working} working` : rows.length}</span>
        </button>
      </div>
      {open ? (
        <ul role="group">
          {rows.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                className={cx("code-session", selected === row.id && "is-selected")}
                aria-current={selected === row.id ? "true" : undefined}
                title={`${row.title} · ${row.node.name}`}
                onClick={() => onOpen(row)}
                data-testid="node-session"
                data-state={row.status}
              >
                <span className="agent-thread-mark" title={`${row.node.name} · ${STATUS_LABEL[row.status]}`}>
                  <NodeFace look={row.node.avatar} paused={row.node.paused} size={13} />
                </span>
                <span className={cx("min-w-0 flex-1 truncate", row.status === "working" && "text-ink", row.status === "waiting" && "font-medium text-warn")}>
                  {row.title}
                  <span className="sr-only">, {row.node.name}, {STATUS_LABEL[row.status]}</span>
                </span>
                <time className="code-session-time" dateTime={row.lastActiveAt} title={row.lastActiveAt}>{shortAgo(row.lastActiveAt)}</time>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/**
 * A node's session, read-only: its state and recent turns, Stop while it works, "Continue in the Agents tab", and the
 * node's chat for anything else. `onThread` opens the thread "Continue" makes.
 */
export function NodeSessionView({ row, onThread, onClose }: { row: NodeSessionRow; onThread: (id: string) => void; onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [message, setMessage] = useState("");
  const detail = useQuery({ queryKey: ["node-session", row.id], queryFn: () => api.nodeSession(row.id), refetchInterval: row.status === "working" ? 5_000 : false });
  const going = row.status === "working" || row.status === "queued" || row.status === "waiting";
  const stop = useMutation({
    mutationFn: () => api.stopNodeSession(row.id),
    onSuccess: () => {
      toast(`Stopped. ${row.node.name} sees that you stopped it.`);
      refreshNodes(client);
      void client.invalidateQueries({ queryKey: ["node-session", row.id] });
    },
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
  const carryOn = useMutation({
    mutationFn: () => api.continueNodeSession(row.id, message.trim()),
    onSuccess: ({ thread }) => {
      setMessage("");
      refreshNodes(client);
      refreshThreads(client, thread.id);
      onThread(thread.id);
    },
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
  const runs = detail.data?.session.runs ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="node-session-view">
      <div className="mx-auto w-full max-w-[760px] space-y-4 px-5 py-5">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-semibold [overflow-wrap:anywhere]">{row.title}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted">
              <NodeByline entry={row} className="font-medium text-ink">{row.node.name}</NodeByline>
              <span>·</span>
              <span>{STATUS_LABEL[row.status]}</span>
              <span>·</span>
              <span>{row.agentName}{row.model ? ` · ${row.model}` : ""}</span>
              {row.computer ? (<><span>·</span><span>{row.computer}</span></>) : null}
              {row.room?.kind === "crew" ? (<><span>·</span><span>A step of {row.room.title}</span></>) : null}
            </div>
          </div>
          <button type="button" className="icon-btn h-7 w-7 shrink-0" aria-label="Close" title="Close" onClick={onClose}>
            <X size={14} />
          </button>
        </div>
        <p className="rounded-md border border-line bg-panel px-3 py-2 text-[13px] text-muted">
          {row.node.name} manages this session, so you can read it here and stop it. To send it something, use {row.node.name}&apos;s chat, or continue it here as a thread of your own.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {going ? (
            <button type="button" className="btn-ghost gap-1.5 border border-line" disabled={stop.isPending} onClick={() => stop.mutate()} data-testid="node-session-stop">
              <Square size={13} /> {stop.isPending ? "Stopping" : "Stop"}
            </button>
          ) : null}
          <NodeByline entry={row} linkOnly className="btn-ghost gap-1.5 text-[13px]">
            <span className="inline-flex items-center gap-1">Open {row.node.name}&apos;s chat <ArrowUpRight size={12} aria-hidden /></span>
          </NodeByline>
        </div>
        {row.summary ? <p className="whitespace-pre-wrap text-[13.5px] [overflow-wrap:anywhere]">{row.summary}</p> : null}
        <section aria-label="Recent turns" className="space-y-2">
          <h3 className="text-[12px] font-semibold uppercase tracking-wide text-faint">Recent turns</h3>
          {detail.isLoading ? <Spinner /> : null}
          {detail.error ? <p className="text-[12.5px] text-muted">{(detail.error as Error).message}</p> : null}
          {runs.map((run) => (
            <div key={run.jobId} className="rounded-md border border-line px-3 py-2" data-testid="node-session-run">
              <div className="flex items-center gap-2 text-[12.5px] text-muted">
                <span className="min-w-0 flex-1 truncate font-medium text-ink">{run.title}</span>
                <span>{run.status}</span>
                <time dateTime={run.createdAt}>{shortAgo(run.createdAt)}</time>
              </div>
              {run.prompt ? <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-[13px] [overflow-wrap:anywhere]">{run.prompt}</p> : null}
              {run.summary ? <p className="mt-1 whitespace-pre-wrap text-[13px] text-muted [overflow-wrap:anywhere]">{run.summary}</p> : null}
              {run.error ? <p className="mt-1 text-[12.5px] text-danger [overflow-wrap:anywhere]">{run.error}</p> : null}
            </div>
          ))}
        </section>
        <form
          className="space-y-2 border-t border-line pt-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (message.trim() && !going) carryOn.mutate();
          }}
        >
          <label className="block text-[13px] font-medium" htmlFor={`continue-${row.id}`}>Continue in the Agents tab</label>
          <p className="text-[12.5px] text-muted">
            {going ? `Once the session stops, you can take it on here: ${row.node.name} lets it go and it becomes a thread of yours.` : `It becomes a thread of yours with this as its next turn, and ${row.node.name} lets the session go.`}
          </p>
          <textarea
            id={`continue-${row.id}`}
            className="field min-h-[72px] w-full"
            value={message}
            disabled={going}
            maxLength={8000}
            placeholder="What should the agent do next?"
            onChange={(event) => setMessage(event.target.value)}
          />
          <button type="submit" className="btn-primary" disabled={going || !message.trim() || carryOn.isPending} data-testid="node-session-continue">
            {carryOn.isPending ? "Starting" : "Continue here"}
          </button>
        </form>
      </div>
    </div>
  );
}

/** "Hand to a node" on a thread's menu: which node, take it over or watch, and a note for the node. */
export function HandToNodePicker({ threadId, onDone }: { threadId: string; onDone: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const nodes = useQuery({ queryKey: ["node-assignable"], queryFn: api.nodeAssignable, staleTime: 30_000, retry: false });
  const [nodeId, setNodeId] = useState<string | null>(null);
  const [mode, setMode] = useState<"take_over" | "watch">("take_over");
  const [note, setNote] = useState("");
  const hand = useMutation({
    mutationFn: () => api.handThreadToNode(threadId, { nodeId: nodeId!, mode, ...(note.trim() ? { note: note.trim() } : {}) }),
    onSuccess: () => {
      const name = nodes.data?.nodes.find((row) => row.id === nodeId)?.name ?? "The node";
      toast(mode === "watch" ? `${name} reports when this turn ends.` : `${name} manages this session now.`);
      refreshNodes(client);
      refreshThreads(client, threadId);
      onDone();
    },
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
  const list = (nodes.data?.nodes ?? []).filter((row) => !row.paused);
  return (
    <form
      className="space-y-2 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (nodeId) hand.mutate();
      }}
      data-testid="hand-to-node"
    >
      <div className="flex items-center gap-1.5 text-[13px] font-medium"><Hand size={13} aria-hidden /> Hand to a node</div>
      {nodes.isLoading ? <Spinner /> : null}
      {nodes.error || (nodes.data && !list.length) ? <p className="text-[12.5px] text-muted">No node of yours can take it. Make or resume one in the Nodes tab.</p> : null}
      {list.length ? (
        <div role="radiogroup" aria-label="Node" className="max-h-40 space-y-0.5 overflow-y-auto">
          {list.map((row) => (
            <label key={row.id} className={cx("flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[13px] hover:bg-panel", nodeId === row.id && "bg-panel")}>
              <input type="radio" name="hand-node" className="sr-only" checked={nodeId === row.id} onChange={() => setNodeId(row.id)} />
              <NodeFace look={row.avatar} size={14} />
              <span className="min-w-0 flex-1 truncate">{row.name}</span>
              {row.role ? <span className="truncate text-[11.5px] text-faint">{row.role}</span> : null}
            </label>
          ))}
        </div>
      ) : null}
      <div role="radiogroup" aria-label="What the node does" className="space-y-1 text-[12.5px]">
        <label className="flex items-start gap-2">
          <input type="radio" name="hand-mode" checked={mode === "take_over"} onChange={() => setMode("take_over")} />
          <span>Take it over: the node manages the session from now on.</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="radio" name="hand-mode" checked={mode === "watch"} onChange={() => setMode("watch")} />
          <span>Watch the turn at work and tell me when it ends. The session stays yours.</span>
        </label>
      </div>
      <textarea className="field min-h-[56px] w-full text-[13px]" value={note} maxLength={2000} placeholder="A note for the node (optional)" onChange={(event) => setNote(event.target.value)} aria-label="A note for the node" />
      <button type="submit" className="btn-primary w-full" disabled={!nodeId || hand.isPending}>
        {hand.isPending ? "Handing over" : mode === "watch" ? "Ask it to watch" : "Hand it over"}
      </button>
    </form>
  );
}
