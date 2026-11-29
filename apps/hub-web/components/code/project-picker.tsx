"use client";

/**
 * Picks an Ensemble project for the Agents sidebar (docs/16 §9): type a name to make a new project (it is
 * an Ensemble project, on the Projects page too), or pick one that exists. Used by the sidebar's New
 * project button and a thread's Move to project.
 */
import { useQuery } from "@tanstack/react-query";
import { Check, FolderKanban, Plus, X } from "lucide-react";
import { useMemo, useState } from "react";
import { cx } from "@/components/ui";
import { api } from "@/lib/api";
import { rankByLabel } from "@/lib/code-quick-open";

export type ProjectChoice = { name: string } | { id: string; name: string };

const SHOWN = 8;

export function ProjectPicker({
  onPick,
  current = null,
  none = null,
  busy = false,
}: {
  onPick: (choice: ProjectChoice | null) => void;
  /** The project already chosen: marked, and not picked again. */
  current?: string | null;
  /** A row that takes the thread out of its project. */
  none?: string | null;
  busy?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects, staleTime: 30_000 });
  const needle = query.trim();
  const rows = useMemo(() => {
    const all = (projects.data?.projects ?? []).filter((row) => row.status !== "done").map((row) => ({ id: row.id, label: row.name }));
    const ranked = needle ? rankByLabel(needle, all).map(({ id, label }) => ({ id, label })) : all;
    const exact = ranked.some((row) => row.label.toLowerCase() === needle.toLowerCase());
    return [
      ...(needle && !exact ? [{ id: null as string | null, label: needle, create: true }] : []),
      ...ranked.slice(0, SHOWN).map((row) => ({ ...row, create: false })),
    ];
  }, [projects.data, needle]);
  const at = Math.min(index, Math.max(0, rows.length - 1));
  const choose = (row: (typeof rows)[number] | undefined) => {
    if (!row || busy) return;
    if (row.create) onPick({ name: row.label });
    else if (row.id && row.id !== current) onPick({ id: row.id, name: row.label });
  };
  return (
    <div className="code-project-picker" data-testid="code-project-picker">
      <input
        autoFocus
        value={query}
        maxLength={200}
        placeholder="Name a new project, or find one"
        aria-label="Project name"
        className="field h-8 w-full text-[13px]"
        onChange={(event) => {
          setQuery(event.target.value);
          setIndex(0);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setIndex((at + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % Math.max(1, rows.length));
          } else if (event.key === "Enter") {
            event.preventDefault();
            choose(rows[at]);
          }
        }}
      />
      <div className="mt-1 max-h-64 overflow-y-auto" role="listbox" aria-label="Projects">
        {rows.map((row, rowIndex) => (
          <button
            key={row.create ? "create" : row.id}
            type="button"
            role="option"
            aria-selected={rowIndex === at}
            disabled={busy}
            className={cx("code-project-option", rowIndex === at && "is-active")}
            onMouseEnter={() => setIndex(rowIndex)}
            onClick={() => choose(row)}
          >
            {row.create ? <Plus size={13} className="shrink-0 text-accent" aria-hidden /> : <FolderKanban size={13} className="shrink-0 text-muted" aria-hidden />}
            <span className="min-w-0 flex-1 truncate">{row.create ? <>New project <span className="font-medium text-ink">{row.label}</span></> : row.label}</span>
            {row.id && row.id === current ? <Check size={13} className="shrink-0 text-accent" aria-hidden /> : null}
          </button>
        ))}
        {!rows.length ? <p className="px-2 py-1.5 text-[12px] text-faint">{projects.isLoading ? "Reading your projects…" : "Type a name for a new project."}</p> : null}
        {none ? (
          <button type="button" className="code-project-option" disabled={busy} onClick={() => onPick(null)}>
            <X size={13} className="shrink-0 text-muted" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{none}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
