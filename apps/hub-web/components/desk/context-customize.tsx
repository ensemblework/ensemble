"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { Check, Plus, X } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type Ref } from "react";
import { dueDateProblem } from "@/lib/due-date";
import { dateOnlyDue } from "@/lib/format";
import Link from "next/link";
import { Dialog } from "../ui";
import { DateInput } from "../date-time";
import { api, type DeskLive } from "@/lib/api";
import { CONTEXT_DESCRIPTIONS, PROFILE_CONTEXT } from "./context-tabs";
import type { Role } from "../onboarding/roles";
export function CustomizeContext({ role, tabs, ready, triggerRef, onRestoreGetStarted }: {
  role: Role; tabs: string[]; ready: boolean; triggerRef: Ref<HTMLButtonElement>; onRestoreGetStarted?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const save = useMutation({ mutationFn: (next: string[]) => api.putPreference(`context.tabs.${role}`, next), onSuccess: () => client.invalidateQueries({ queryKey: ["preferences"] }) });
  return <>
    <button
      type="button"
      ref={triggerRef}
      className="btn shrink-0 max-sm:h-10 max-sm:w-10 max-sm:justify-center max-sm:px-0"
      title="Add a tab"
      aria-haspopup="dialog"
      aria-description={onRestoreGetStarted ? "You can also restore Get started here." : undefined}
      disabled={!ready}
      onClick={() => setOpen(true)}
    >
      <Plus size={14} aria-hidden /><span className="max-sm:sr-only">Add a tab</span>
    </button>
    <Dialog open={open} onClose={() => setOpen(false)} title="Make Context yours" width={620}>
      <p className="mb-4 text-[13px] text-muted">Choose what belongs in your work. Removing a tab keeps its data. Your choices follow you across Ensemble.</p>
      <div className="space-y-2">{PROFILE_CONTEXT[role].optional.map(label => { const active = tabs.includes(label); return <button type="button" key={label} aria-pressed={active} disabled={save.isPending} className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left ${active ? "border-accent bg-accent-soft" : "border-line hover:bg-hover"}`} onClick={() => save.mutate(active ? tabs.filter(tab => tab !== label) : [...tabs, label])}><span className="min-w-0 flex-1"><strong className="block text-[14px]">{label}</strong><span className="mt-1 block text-[12px] text-muted">{CONTEXT_DESCRIPTIONS[label]}</span></span>{active ? <Check size={18} className="text-accent" /> : <Plus size={18} className="text-muted" />}</button>; })}</div>
      <p className="mt-4 text-[12px] text-muted">Always included: {PROFILE_CONTEXT[role].fixed.join(", ")}.</p>
      {onRestoreGetStarted && (
        <button type="button" className="btn mt-4" onClick={() => { setOpen(false); onRestoreGetStarted(); }}>
          Show Get started on Overview
        </button>
      )}
      {save.error && <p role="alert" className="mt-2 text-danger">Could not save your tabs. Try again.</p>}
    </Dialog></>;
}
export type MockService = { id: string; name: string; detail: string; projectId?: string };
export function mockServices(value: unknown): MockService[] { return Array.isArray(value) ? value.filter((row): row is MockService => Boolean(row && typeof row.id === "string" && typeof row.name === "string" && typeof row.detail === "string")).slice(0,100) : []; }
export function MockServices({ rows }: { rows: MockService[] }) {
  const client = useQueryClient(); const [open,setOpen]=useState(false); const [name,setName]=useState(""); const [detail,setDetail]=useState("");
  const save = useMutation({ mutationFn: (next: MockService[]) => api.putPreference("context.mock-services",next), onSuccess: () => { void client.invalidateQueries({queryKey:["preferences"]}); setOpen(false);setName("");setDetail(""); } });
  return <div className="col-span-full space-y-3"><button type="button" className="btn" disabled={rows.length>=100} onClick={()=>setOpen(true)}><Plus size={14}/>Add a mock service</button>{!rows.length&&<p className="rounded-xl border border-dashed border-line p-6 text-[13px] text-muted">Keep the endpoints, fixtures and test doubles your team relies on. Add your first mock service above.</p>}{rows.map(row=><article key={row.id} className="flex gap-3 rounded-xl border border-line p-4"><div className="min-w-0 flex-1"><h3 className="font-medium">{row.name}</h3><p className="mt-1 whitespace-pre-wrap break-words text-[13px] text-muted">{row.detail}</p></div><button className="icon-btn" aria-label={`Remove ${row.name}`} disabled={save.isPending} onClick={()=>save.mutate(rows.filter(item=>item.id!==row.id))}><X size={14}/></button></article>)}<Dialog open={open} onClose={()=>setOpen(false)} title="Add a mock service" width={520}><form className="space-y-3" onSubmit={event=>{event.preventDefault();save.mutate([...rows,{id:crypto.randomUUID(),name:name.trim(),detail:detail.trim()}]);}}><label className="block text-[13px]">Name<input className="field mt-1 w-full" required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/></label><label className="block text-[13px]">Endpoint or notes<textarea className="field mt-1 min-h-28 w-full" maxLength={2000} value={detail} onChange={e=>setDetail(e.target.value)}/></label>{save.error&&<p role="alert" className="text-[13px] text-danger">Could not save the mock service. Try again.</p>}<button className="btn-primary" disabled={!name.trim()||save.isPending}>Save mock service</button></form></Dialog>{save.error&&<p role="alert" className="text-danger">Could not save the mock service. Try again.</p>}</div>;
}

export function AssignmentsPanel({ rows }: { rows: DeskLive["tasks"] }) {
  const [open,setOpen]=useState(false), [title,setTitle]=useState(""), [due,setDue]=useState("");
  const client=useQueryClient();
  const save=useMutation({mutationFn:()=>{const problem=dueDateProblem(due);if(problem)throw new Error(problem);return api.createTask({title:title.trim(),due:due?dateOnlyDue(due):null,taskType:"assignment",owner:"me",status:"todo"});},onSuccess:()=>{void client.invalidateQueries({queryKey:["desk-live"]});void client.invalidateQueries({queryKey:["tasks"]});void client.invalidateQueries({queryKey:["board"]});setOpen(false);setTitle("");setDue("");}});
  const assignments=rows.filter(row=>row.taskType==="assignment");
  return <section className="col-span-full space-y-3"><button type="button" className="btn" onClick={()=>setOpen(true)}><Plus size={14}/>Add an assignment</button>{!assignments.length?<p className="rounded-xl border border-dashed border-line p-6 text-[13px] text-muted">Add coursework here. It also appears as a task on your board, where you can keep notes and track progress.</p>:<div className="divide-y divide-line rounded-xl border border-line">{assignments.map(row=><Link key={row.id} className="block px-4 py-3 hover:bg-hover" href={`/tasks/${row.id}`}><strong className="block text-[14px]">{row.title}</strong><span className="mt-1 block text-[12px] text-muted">{row.status.replaceAll("_"," ")}</span></Link>)}</div>}<Dialog open={open} onClose={()=>setOpen(false)} title="Add an assignment" width={520}><form className="space-y-3" onSubmit={event=>{event.preventDefault();if(title.trim())save.mutate();}}><label className="block text-[13px]">Assignment<input className="field mt-1 w-full" required maxLength={200} value={title} onChange={e=>setTitle(e.target.value)}/></label><div className="block text-[13px]"><span className="mb-1 block">Due date (optional)</span><DateInput label="Due date" min="1900-01-01" max="2200-12-31" value={due} onChange={setDue} placeholder="No due date"/></div>{save.error&&<p role="alert" className="text-[13px] text-danger">{save.error.message}</p>}<button className="btn-primary" disabled={!title.trim()||save.isPending}>{save.isPending?"Adding…":"Add assignment"}</button></form></Dialog></section>;
}

const REPO_NAME = /^[\w.-]+\/[\w.-]+$/;

/**
 * Add a repository by its GitHub name (owner/name). It joins the Repos tab, projects can link it, and agents can use it.
 * Opened from the Repos tile's + or its empty state.
 */
export function AddRepositoryDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const client = useQueryClient();
  const [name, setName] = useState("");
  const value = name.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/\/+$/, "");
  const valid = REPO_NAME.test(value);
  const save = useMutation({
    mutationFn: () => api.addRepo(value),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["desk-live"] });
      void client.invalidateQueries({ queryKey: ["repos"] });
      onClose();
      setName("");
    },
  });
  return (
    <Dialog open={open} onClose={onClose} title="Add a repository" width={480}>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) save.mutate();
          }}
        >
          <label className="block text-[13px]">
            GitHub repository
            <input className="field mt-1 w-full" autoFocus required maxLength={200} placeholder="owner/name" value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          {name.trim() && !valid ? <p className="text-[12.5px] text-muted">Use the owner and the name, like fieldnote/relay.</p> : null}
          {save.error ? <p role="alert" className="text-[13px] text-danger">Could not add the repository. Try again.</p> : null}
          <button className="btn-primary" disabled={!valid || save.isPending}>
            {save.isPending ? "Adding…" : "Add repository"}
          </button>
        </form>
    </Dialog>
  );
}
