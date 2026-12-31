"use client";
/** @jsxRuntime automatic */

import { ArrowUpRight, FileMinus, FilePen, FilePlus } from "lucide-react";
import { useState } from "react";
import { fileLabel, folderOf, middleTruncate, nameOf, type FileChange } from "@node/lib/file-changes";

export type { FileChange } from "@node/lib/file-changes";

const ICON = { edited: FilePen, created: FilePlus, deleted: FileMinus } as const;
/** Files shown before "Show all". */
const FIRST = 6;
/** Characters of a folder shown, cut in the middle. */
const FOLDER_CHARS = 36;

/** `+12 −4`, green and red, in even figures; nothing when neither is known. */
export function LineCounts({ added, removed }: { added?: number; removed?: number }) {
  if (added === undefined && removed === undefined) return null;
  return (
    <span className="shrink-0 font-mono text-[11.5px] tabular-nums">
      <span className="text-ok">+{added ?? 0}</span> <span className="text-danger">−{removed ?? 0}</span>
    </span>
  );
}

/**
 * The files a turn or a run changed (spec §6.4): "3 files changed +12 −4 · on MacBook", then one row per file
 * (its kind's icon, name, folder, "New" or "Deleted", its own counts) that opens it beside the chat. The first
 * six show; "Show all" the rest.
 */
export function FileChangesCard({ files, where, title, onOpen }: { files: readonly FileChange[]; where?: string | null; title?: string; onOpen: (file: FileChange) => void }) {
  const [all, setAll] = useState(false);
  if (!files.length) return null;
  const shown = all ? files : files.slice(0, FIRST);
  const counted = files.some((file) => file.added !== undefined || file.removed !== undefined);
  const added = files.reduce((sum, file) => sum + (file.added ?? 0), 0);
  const removed = files.reduce((sum, file) => sum + (file.removed ?? 0), 0);
  return (
    <section className="card-frame mt-2 w-full max-w-[min(640px,100%)] overflow-hidden" aria-label="Changed files" data-file-changes>
      <header className="flex h-11 items-center gap-2 px-3.5 text-[13px]">
        <span className="font-medium">{title ?? `${files.length} ${files.length === 1 ? "file" : "files"} changed`}</span>
        {counted ? <LineCounts added={added} removed={removed} /> : null}
        {where ? <span className="ml-auto min-w-0 truncate text-[12px] text-faint">on {where}</span> : null}
      </header>
      <ul>
        {shown.map((file) => {
          const status = file.status ?? "edited";
          const Icon = ICON[status];
          const name = nameOf(file.path);
          const folder = folderOf(file);
          return (
            <li key={file.key} className="border-t border-line">
              <button type="button" onClick={() => onOpen(file)} className="group flex min-h-11 w-full items-center gap-2.5 px-3.5 py-1.5 text-left transition-colors duration-100 hover:bg-raised" title={file.path} aria-label={fileLabel(file)}>
                <Icon size={16} className="shrink-0 text-muted" aria-hidden />
                <span className="flex min-w-0 flex-1 items-baseline gap-2">
                  <span className={`shrink truncate text-[13.5px] font-medium ${status === "deleted" ? "text-muted line-through" : ""}`}>{name}</span>
                  {folder ? <span className="min-w-0 shrink-[2] truncate text-[12px] text-faint">{middleTruncate(folder, FOLDER_CHARS)}</span> : null}
                  {status !== "edited" ? <span className="shrink-0 text-[11px] text-faint">{status === "created" ? "New" : "Deleted"}</span> : null}
                </span>
                <LineCounts added={file.added} removed={file.removed} />
                <ArrowUpRight size={14} className="shrink-0 text-muted group-hover:text-ink" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
      {files.length > shown.length ? (
        <button type="button" className="w-full border-t border-line px-3.5 py-2.5 text-left text-[13px] text-muted hover:bg-raised hover:text-ink" onClick={() => setAll(true)}>
          Show all {files.length} files
        </button>
      ) : null}
    </section>
  );
}
