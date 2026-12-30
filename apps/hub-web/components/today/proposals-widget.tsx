"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AgentIcon as Orbit } from "@/components/agent-icon";
import { ArrowUpRight } from "lucide-react";
import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { api, type TaskRecord } from "@/lib/api";
import { useSpaceAccess } from "@/lib/access";
import { startOfDay } from "@/lib/format";
import { AssignDialog } from "../agent/assign-dialog";
import { useQuickAssign } from "../agent/use-quick-assign";
import { usePeek } from "../shell/peek";
import { useToast } from "../toast";
import { cx } from "../ui";
import { ChatAnchor, useNodeChats } from "../nodes/ask-node";

type Decision = "mine" | "drop" | "later";
/** A room request's task (Ensemble Node): the person asked answers it there, or here. */
type Answer = "private" | "shared" | "decline";

/** The real proposal inbox on persona Today desks; previews remain fictional and inert. */
export function ProposalsWidget() {
  const tasks = useQuery({ queryKey: ["tasks"], queryFn: api.tasks });
  const client = useQueryClient();
  const toast = useToast();
  const peek = usePeek();
  const [selected, setSelected] = useState(0);
  const [options, setOptions] = useState<string | null>(null);
  const quick = useQuickAssign(setOptions);
  const proposals = (tasks.data?.tasks ?? []).filter((task) => task.status === "proposed" && (!task.snoozedUntil || new Date(task.snoozedUntil).getTime() <= Date.now()));
  // A room request's task links to the Node room it was asked in, when that room is one of mine.
  const chats = useNodeChats(proposals.some((task) => task.peerRequestId));
  const roomOf = (requestId: string) => chats.data.requests.find((request) => request.id === requestId)?.roomId ?? null;
  const decide = useMutation({
    mutationFn: ({ task, action }: { task: TaskRecord; action: Decision }) => {
      if (action === "mine") return api.patchTask(task.id, { owner: "me", status: "todo" });
      if (action === "drop") return api.patchTask(task.id, { status: "dropped" });
      const tomorrow = startOfDay(); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(9);
      return api.patchTask(task.id, { snoozedUntil: tomorrow.toISOString() });
    },
    onSuccess: (result, { action }) => {
      void client.invalidateQueries();
      toast({ mine: "On your board.", drop: "Dropped.", later: "Back tomorrow morning." }[action], { action: { label: "Undo", run: () => { void api.undo(result?.undoEntryId ?? undefined).then(() => client.invalidateQueries()).catch((error: Error) => toast(error.message, { tone: "error" })); } } });
    },
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000 });
  const access = useSpaceAccess();
  // Null assignee: the space's owner.
  const askedOfMe = (task: TaskRecord) => (task.assigneeAccountId ? task.assigneeAccountId === shell.data?.user.id : !access.guest);
  const answer = useMutation({
    mutationFn: ({ task, action }: { task: TaskRecord; action: Answer }) => (action === "decline" ? api.declineRoomRequest(task.peerRequestId!) : api.acceptRoomRequest(task.peerRequestId!, action)),
    onSuccess: (_result, { action }) => {
      void client.invalidateQueries();
      toast(action === "decline" ? "Declined. The room sees it was declined." : "Accepted. Your lead plans it in My crew in Ensemble Node.", { tone: "ok" });
    },
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
  const busy = quick.isPending || decide.isPending || answer.isPending;
  const list = useRef<HTMLDivElement>(null);
  const select = (index: number) => {
    setSelected(index);
    list.current?.querySelectorAll<HTMLButtonElement>("[data-proposal-open]")[index]?.focus();
  };
  // Keys act only while focus is inside this tile (the tile itself included). Enter and Space on a button or link do what that control does;
  // the arrows (and J, K) move between proposals from any of the tile's buttons; nothing fires from a text field.
  const onKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || busy || options || peek.peekId) return;
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable=true]")) return;
    const key = event.key.toLowerCase();
    if (target.closest("button, a, [role=menuitem]") && ["enter", " "].includes(key)) return;
    const index = Math.min(selected, proposals.length - 1);
    const task = proposals[index];
    if (!task) return;
    // A room request is answered with its own buttons, never M, A, L or D.
    if (task.peerRequestId && ["m", "a", "d", "l"].includes(key)) return;
    switch (key) {
      case "j": case "arrowdown": select(Math.min(index + 1, proposals.length - 1)); break;
      case "k": case "arrowup": select(Math.max(index - 1, 0)); break;
      case "m": decide.mutate({ task, action: "mine" }); break;
      case "a": quick.mutate(task.id); break;
      case "d": decide.mutate({ task, action: "drop" }); break;
      case "l": decide.mutate({ task, action: "later" }); break;
      case "o": peek.open(task.id); break;
      default: return;
    }
    event.preventDefault();
  };
  // The tile itself takes focus (tabIndex -1: a click anywhere in it, never a Tab stop), and a pointer over it
  // focuses it when nothing else has focus, so M, A, L and D work on the proposal under the pointer.
  const onEnter = () => {
    const active = document.activeElement;
    if (!active || active === document.body) list.current?.focus({ preventScroll: true });
  };
  return <div ref={list} tabIndex={-1} className="proposal-inbox flex min-h-0 flex-1 flex-col overflow-y-auto outline-none" data-proposals-widget onKeyDown={onKey} onMouseEnter={onEnter}>
    {proposals.length ? <p className="key-hint mb-2 text-[11px] text-muted">M · me &nbsp; A · default agent &nbsp; L · later &nbsp; D · drop</p> : null}
    {!proposals.length ? <p className="py-2 text-[12px] text-muted">No proposals waiting. Snoozed work returns tomorrow.</p> : proposals.map((task, index) => <div key={task.id} className={cx("mb-2 rounded-lg border border-transparent p-2", selected === index && "border-line bg-raised")} onMouseEnter={() => setSelected(index)} onFocus={() => setSelected(index)}>
      <button type="button" data-proposal-open className="flex w-full items-start gap-2 text-left text-[13px] font-medium leading-5" onClick={() => peek.open(task.id)}><span className="min-w-0 flex-1">{task.title}</span><ArrowUpRight size={12} className="mt-1 shrink-0 text-faint" /></button>
      {task.rationale ? <p className="mt-1 line-clamp-2 text-[11.5px] leading-4 text-muted">{task.rationale}</p> : null}
      {task.peerRequestId ? <div className="mt-2 flex flex-wrap gap-1">
        {askedOfMe(task) ? <>
          <button type="button" className="btn-primary px-2 py-0.5 text-[11px]" disabled={busy} title="Your nodes work in your own space; the result comes back to this task." onClick={() => answer.mutate({ task, action: "private" })}>Accept · private work</button>
          <button type="button" className="btn px-2 py-0.5 text-[11px]" disabled={busy} title="The run happens in this shared space, where its members see it." onClick={() => answer.mutate({ task, action: "shared" })}>Accept · shared run</button>
          <button type="button" className="btn-ghost px-1.5 py-0.5 text-[11px]" disabled={busy} onClick={() => answer.mutate({ task, action: "decline" })}>Decline</button>
        </> : <span className="text-[11px] text-muted">Asked in an Ensemble Node room. Waiting for the person asked.</span>}
        {roomOf(task.peerRequestId) ? <ChatAnchor roomId={roomOf(task.peerRequestId)!} className="btn-ghost px-1.5 py-0.5 text-[11px]" title="Open the room the request was asked in">Open the room</ChatAnchor> : null}
      </div> : <div className="proposal-actions mt-2 flex flex-wrap gap-1">
        <button type="button" className="btn-primary" aria-keyshortcuts="M" disabled={busy} onClick={() => decide.mutate({ task, action: "mine" })}>
          Me <kbd className="kbd key-hint" aria-hidden="true">M</kbd>
        </button>
        <button type="button" className="btn" aria-keyshortcuts="A" disabled={busy} title="Use the default run profile" onClick={() => quick.mutate(task.id)}>
          <Orbit size={13} aria-hidden="true" /> Agent <kbd className="kbd key-hint" aria-hidden="true">A</kbd>
        </button>
        <button type="button" className="btn-ghost" aria-keyshortcuts="L" disabled={busy} onClick={() => decide.mutate({ task, action: "later" })}>
          Later <kbd className="kbd key-hint" aria-hidden="true">L</kbd>
        </button>
        <button type="button" className="btn-ghost" aria-keyshortcuts="D" disabled={busy} onClick={() => decide.mutate({ task, action: "drop" })}>
          Drop <kbd className="kbd key-hint" aria-hidden="true">D</kbd>
        </button>
      </div>}
    </div>)}
    <AssignDialog open={Boolean(options)} taskId={options ?? undefined} onClose={() => setOptions(null)} />
  </div>;
}
