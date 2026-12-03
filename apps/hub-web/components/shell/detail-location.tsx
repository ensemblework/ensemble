"use client";

import { useQuery } from "@tanstack/react-query";
import { ENSEMBLE_LABEL_BOARD } from "@ensemble/shared-types";
import { api } from "@/lib/api";
import { useLabelList } from "@/lib/labels";
import { boardHref } from "@/lib/page-boards";
import { PageCrumbs, pageCrumbs, type Crumb } from "../pages/page-crumbs";

function Trail({ parents, title }: { parents: Crumb[]; title?: string }) {
  return (
    <PageCrumbs crumbs={parents}>
      {title && <span aria-current="page" className="truncate font-medium text-ink" title={title}>{title}</span>}
    </PageCrumbs>
  );
}

// The open document and board already load these records. Subscribe to their titles as they change.
export function BoardLocation({ id }: { id: string }) {
  const board = useQuery({ queryKey: ["boards", id], queryFn: () => api.board(id), enabled: false });
  return <Trail parents={[{ href: "/board", label: "All boards" }]} title={board.data?.board.title} />;
}

export function TaskLocation({ id }: { id: string }) {
  const task = useQuery({ queryKey: ["task", id], queryFn: () => api.task(id), enabled: false });
  const labels = useLabelList(task.data ? { task: id } : null);
  const board = labels.data?.board;
  const parent = board && board.id !== ENSEMBLE_LABEL_BOARD
    ? { href: boardHref(board.id), label: board.title }
    : { href: "/board", label: "Task board" };
  return <Trail parents={[parent]} title={task.data?.task.title} />;
}

export function NoteLocation({ id }: { id: string }) {
  const page = useQuery({ queryKey: ["standalone-page", id], queryFn: () => api.standalonePage(id), enabled: false });
  const family = useQuery({ queryKey: ["pages"], queryFn: api.pages, enabled: false });
  const parents = page.data ? pageCrumbs(page.data, family.data?.pages) : [{ href: "/pages", label: "Pages" }];
  return <Trail parents={parents} title={page.data?.title} />;
}

/** The Nodes tab with a page open in it: "Nodes / Atlas", the name Node gave the page (lib/node-title.ts). */
export function NodesLocation({ title }: { title: string }) {
  return <Trail parents={[{ href: "/nodes", label: "Nodes" }]} title={title} />;
}
