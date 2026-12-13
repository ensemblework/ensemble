"use client";

import Link from "next/link";
import { useState } from "react";
import { LayoutGrid, Pin, PinOff, Search, type LucideIcon } from "lucide-react";
import { Popover } from "../ui";

/** `fixed`: listed here only, never pinned (the Whiteboard on a device with drawing tools hidden). */
export type ShelfTool = { href: string; label: string; icon: LucideIcon; badge?: number; dot?: boolean; hint?: string; link?: string; fixed?: boolean };

export function ShelfPin({ label, pinned, toggle }: { label: string; pinned: boolean; toggle: () => void }) {
  const Icon = pinned ? PinOff : Pin;
  const action = `${pinned ? "Unpin" : "Pin"} ${label}`;
  return <button type="button" className="shelf-pin icon-btn" aria-label={action} title={action} onClick={toggle}><Icon size={14} /></button>;
}

function ToolList({ tools, pins, toggle, close, active, onNavigate }: ToolListProps & { close: () => void }) {
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState(false);
  const rows = tools.filter(tool => tool.label.toLowerCase().includes(filter.trim().toLowerCase()));
  return <section role="dialog" aria-label="All tools" className="shelf-tools-panel" data-edit-pins={editing || undefined}>
    <header className="flex items-center justify-between px-1 pb-2"><strong className="text-sm font-semibold">All tools</strong>
      <button type="button" className="shelf-touch-edit btn-ghost" aria-pressed={editing} onClick={() => setEditing(!editing)}>{editing ? "Done" : "Edit pins"}</button></header>
    <label className="compound-field mb-1 flex items-center gap-2 rounded-md border border-line px-2 text-muted"><Search size={14} /><input className="min-w-0 flex-1 bg-transparent py-1.5 text-sm text-ink" aria-label="Find a tool" placeholder="Find a tool" value={filter} onChange={event => setFilter(event.target.value)} /></label>
    {rows.map(({ href, link, label, icon: Icon, badge, dot, hint, fixed }) => <div key={href} className="shelf-tool-row">
      <Link href={link ?? href} title={hint ? `${label}: ${hint}` : label} aria-current={active(href) ? "page" : undefined} onClick={() => { close(); onNavigate(href); }} className="shelf-tool-link row-tile"><Icon size={16} aria-hidden className={active(href) ? "text-accent" : "text-muted"} /><span className="flex-1 truncate">{label}</span>{hint ? <span className="sr-only">, {hint}</span> : null}{badge ? <small>{badge}</small> : dot ? <span className="mr-1 size-1.5 shrink-0 rounded-full bg-accent" data-unread-dot aria-hidden /> : null}</Link>
      {fixed ? null : <ShelfPin label={label} pinned={pins.includes(href)} toggle={() => toggle(href)} />}
    </div>)}
    {!rows.length ? <p className="p-2 text-sm text-muted">No matching tools.</p> : null}
  </section>;
}

type ToolListProps = { tools: ShelfTool[]; pins: readonly string[]; active: (href: string) => boolean; toggle: (href: string) => void; onNavigate: (href: string) => void };
export function ShelfTools(props: ToolListProps) {
  return <Popover fill width={248} maxHeight={410} trigger={(open, toggle) => <button type="button" className="nav-link shelf-link row-tile" title="All tools" aria-expanded={open} aria-haspopup="dialog" onClick={toggle}><LayoutGrid size={16} className="text-muted" /><span className="sidebar-label">All tools</span></button>}>
    {close => <ToolList {...props} close={close} />}
  </Popover>;
}
