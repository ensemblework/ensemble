"use client";

import { Link } from "@node/lib/nav";
import { ArrowUpRight, FileCode2, Search, SquareTerminal, Trash2 } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useState } from "react";
import { useSessionList } from "@node/lib/hooks";
import { api } from "@node/lib/api";
import { toast } from "@node/lib/toast";
import { requestJump } from "@node/lib/jump";
import { fileName, originalKey } from "@node/lib/original-files";
import { cardLink, childrenLine, runsCount, sessionPlace, sessionStatus } from "@node/lib/session";
import { ago } from "@node/lib/text";
import type { SessionSummary } from "@node/lib/types";
import { useFileWorkspace } from "./files/workspace";
import { ModelLogo } from "./model-logo";
import { Button, Drawer, IconButton, Notice, Spinner } from "./ui";
import { SkeletonRows } from "./motion/skeletons";

function SessionRow({ row }: { row: SessionSummary }) {
  const titleId = useId();
  const workspace = useFileWorkspace();
  const [expanded, setExpanded] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const client = useQueryClient();
  const deletion = useMutation({
    mutationFn: () => api<{ deleted: true }>(`/api/node/sessions/${encodeURIComponent(row.id)}`, { method: "DELETE", body: { confirmed: true } }),
    onSuccess: () => {
      client.setQueriesData<SessionSummary[]>({ queryKey: ["sessions"] }, current => current?.filter(session => session.id !== row.id));
      void client.invalidateQueries({ queryKey: ["sessions"] });
      void client.invalidateQueries({ queryKey: ["session", row.id] });
      void client.invalidateQueries({ queryKey: ["messages"] });
      toast("Session deleted. Project files kept.", "ok");
    },
  });
  const badge = sessionStatus(row.status);
  const card = cardLink(row.card);
  const files = row.files ?? [];
  const shown = expanded ? files : files.slice(0, 2);
  return <li>
    <article aria-labelledby={titleId} className="session-card card-frame p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-raised"><ModelLogo provider={row.agent} size={22} /></span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <h2 id={titleId} className="min-w-0 break-words text-sm font-semibold">{row.title}</h2>
            <div className="-mr-1 -mt-2 flex shrink-0 items-center gap-1">
              <time dateTime={row.lastActiveAt} title={`Last interaction: ${new Date(row.lastActiveAt).toLocaleString()}`} aria-label={`Last interaction: ${new Date(row.lastActiveAt).toLocaleString()}`} className="text-xs tabular-nums text-muted">{ago(row.lastActiveAt)}</time>
              <IconButton label={`Delete session “${row.title}”`} className="hover:!text-danger" onClick={() => { deletion.reset(); setConfirm(true); }}><Trash2 size={14} aria-hidden /></IconButton>
            </div>
          </div>
          {row.deletion?.state === "pending" ? <p className="mt-3 text-xs leading-5 text-warn" role="status">{row.deletion.error ?? "Deletion is in progress. This session cannot be continued."}</p> : null}
          <p className="mt-1 break-words text-xs leading-5 text-muted">{[row.agentName, row.model, sessionPlace(row), runsCount(row.runs)].filter(Boolean).join(" · ")}</p>
          {row.usedBy?.length ? <ul aria-label="Used by" className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
            {row.usedBy.map(({ node, room }) => <li key={`${node.id}:${room?.id ?? ""}`}><span className="font-medium text-ink">@{node.slug}</span>{room ? <> <span className="px-0.5">in</span> <Link href={`/r/${room.id}`} className="hover:text-ink hover:underline">{room.title}</Link></> : null}</li>)}
          </ul> : null}
        </div>
      </div>
      {files.length ? <div className="mt-4">
        <ul aria-label={`Files from ${row.title}`} className="grid gap-2 sm:grid-cols-2">
          {shown.map(file => <li key={originalKey(file)} className="min-w-0">
            <button type="button" disabled={file.deleted} onClick={() => workspace.open(file)} aria-label={`Open ${file.source.path}`} title={file.deleted ? `${file.source.path} · deleted on computer` : file.source.path} className="group flex min-h-14 w-full min-w-0 items-center gap-2.5 rounded-xl border border-line px-3 py-2 text-left transition-colors hover:bg-ink/[.04] hover:bg-raised disabled:cursor-not-allowed disabled:opacity-50">
              <FileCode2 size={17} className="shrink-0 text-muted" aria-hidden />
              <span className="min-w-0 flex-1"><span className="block truncate text-xs font-medium">{fileName(file.source.path)}</span><span className="block truncate text-[11px] text-muted">{file.deleted ? "Deleted on computer" : file.source.path}</span></span>
              <ArrowUpRight size={13} className="shrink-0 text-muted group-hover:text-ink" aria-hidden />
            </button>
          </li>)}
        </ul>
        {files.length > 2 ? <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)} className="mt-1 min-h-9 rounded-lg px-1 text-xs text-muted hover:text-ink">{expanded ? "Show fewer files" : `Show ${files.length - 2} more ${files.length === 3 ? "file" : "files"}`}</button> : null}
      </div> : null}
      <div className="mt-3 flex items-center justify-between gap-3 text-xs">
        <span className={`inline-flex items-center gap-1.5 ${badge.tone === "warn" ? "text-warn" : badge.tone === "accent" ? "text-muted" : "text-muted"}`}><span aria-hidden className="size-1.5 rounded-full bg-current" />{badge.label}</span>
        {card ? <Link href={card.href} onClick={() => requestJump(card.roomId, card.messageId)} className="inline-flex min-h-8 items-center gap-1 rounded-lg px-1 text-muted hover:text-ink">Open in conversation <ArrowUpRight size={13} aria-hidden /></Link> : null}
      </div>
    </article>
    <Drawer open={confirm} onClose={() => { if (!deletion.isPending) setConfirm(false); }} title="Delete session?" side="center">
      <p className="break-words text-sm font-medium">{row.title}</p>
      <p className="mt-2 text-sm leading-6 text-muted">Stop active work, cancel queued messages and permanently delete this {row.agentName} session&apos;s saved history on {row.computer ?? "its computer"}.</p>
      {childrenLine(row.children) ? <p className="mt-2 text-sm leading-6 text-muted">{childrenLine(row.children)}</p> : null}
      <p className="mt-2 text-sm leading-6 text-muted">Project files and your chat messages stay. This cannot be undone. The computer must be online and running the latest Ensemble.</p>
      {deletion.error ? <div className="mt-3" role="alert"><Notice tone="error">{deletion.error.message}</Notice></div> : null}
      {deletion.isPending ? <p className="mt-3 text-xs text-muted" role="status">Stopping work and deleting saved agent history…</p> : null}
      <div className="mt-5 flex justify-end gap-2"><Button tone="quiet" disabled={deletion.isPending} onClick={() => setConfirm(false)}>Cancel</Button><Button tone="danger" busy={deletion.isPending} onClick={() => deletion.mutate()}>{deletion.error ? "Retry deletion" : "Delete session"}</Button></div>
    </Drawer>
  </li>;
}

export function SessionsView() {
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [expandedQuery, setExpandedQuery] = useState<string | null>(null);
  const list = useSessionList(q);
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 250);
    return () => clearTimeout(timer);
  }, [typed]);
  const rows = useMemo(() => [...(list.data ?? [])].sort((a, b) => (Date.parse(b.lastActiveAt) || 0) - (Date.parse(a.lastActiveAt) || 0)), [list.data]);
  const expanded = expandedQuery === q;
  return <div className="scroll-thin h-full overflow-y-auto">
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-8 md:px-8 md:py-12">
      <header><h1 className="text-2xl font-semibold tracking-tight">Sessions</h1><p className="mt-2 text-sm text-muted">A place for every piece of work.</p></header>
      <label className="search-field flex items-center gap-2 rounded-xl border border-line bg-panel px-3 py-2.5 text-muted">
        <Search size={16} className="shrink-0" aria-hidden />
        <input name="session-search" autoComplete="off" spellCheck={false} aria-label="Search sessions" placeholder="Find a session, node, crew or file…" value={typed} onChange={event => setTyped(event.target.value)} className="min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted sm:text-sm" />
        {list.isFetching && !list.isLoading ? <Spinner size={14} /> : null}
      </label>
      {list.isLoading ? <SkeletonRows count={3} rowClassName="h-20 rounded-2xl" className="space-y-3" label="Loading sessions" />
        : list.error ? <Notice tone="error">{list.error.message}</Notice>
          : rows.length ? <div className="space-y-4">
            <ul className="space-y-3" aria-label="Sessions">{(expanded ? rows : rows.slice(0, 5)).map(row => <SessionRow key={row.id} row={row} />)}</ul>
            {rows.length > 5 ? <div className="flex items-center justify-between gap-3 text-xs text-muted"><span>{expanded ? rows.length : 5} of {rows.length} sessions</span><Button tone="quiet" size="sm" aria-expanded={expanded} onClick={() => setExpandedQuery(expanded ? null : q)}>{expanded ? "Show less" : `Show more (${rows.length - 5})`}</Button></div> : null}
          </div> : <div className="flex items-center gap-3 rounded-2xl border border-dashed border-line px-4 py-8 text-sm text-muted"><SquareTerminal size={22} className="shrink-0" aria-hidden />{q ? "No session matches that." : "Your coding sessions will appear here, together with the files they change."}</div>}
    </div>
  </div>;
}
