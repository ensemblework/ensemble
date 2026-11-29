"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { dateOnlyDue, timedDue } from "@/lib/format";
import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { DateTimeInput } from "../date-time";
import { api, type Priority, type TaskRecord, type TaskStatus } from "@/lib/api";
import { Dialog, Spinner } from "../ui";

export function CreateTaskDialog({ status = "todo", title: dialogTitle = "New task", onCreated, onClose }: {
  status?: TaskStatus;
  title?: string;
  onCreated: (task: TaskRecord) => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<Priority>("p1");
  const [due, setDue] = useState("");
  // A time the person chose. Only a date picked: the due is that day, the same in every zone.
  const [timed, setTimed] = useState(false);
  const submitting = useRef(false);
  const save = useMutation({
    mutationFn: async () => {
      if (!title.trim()) throw new Error("Enter a task title.");
      const date = due ? new Date(due) : null;
      if (date && !Number.isFinite(date.getTime())) throw new Error("Choose a valid due date and time.");
      return api.createTask({
        title: title.trim(), description, priority, due: !date ? null : timed ? timedDue(date) : dateOnlyDue(due.slice(0, 10)),
        status, owner: status === "proposed" ? "unassigned" : "me",
      });
    },
    onSuccess: ({ task }) => { onCreated(task); onClose(); },
    onSettled: () => { submitting.current = false; },
  });
  const submit = () => {
    if (submitting.current) return;
    submitting.current = true;
    save.mutate();
  };
  const close = () => { if (!submitting.current) onClose(); };
  return (
    <Dialog open title={dialogTitle} onClose={close}>
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); submit(); }} onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); submit(); }
      }}>
        <label className="block text-[13px] font-medium">
          Title
          <input autoFocus required value={title} onChange={(event) => setTitle(event.target.value)} className="field mt-1 w-full" />
        </label>
        <label className="block text-[13px] font-medium">
          Description (optional)
          <textarea value={description} onChange={(event) => setDescription(event.target.value)} className="field mt-1 w-full" rows={3} />
        </label>
        <label className="block text-[13px] font-medium">
          Priority
          <select aria-label="Priority" value={priority} onChange={(event) => setPriority(event.target.value as Priority)} className="field mt-1 w-full">
            <option value="critical">Critical</option><option value="p0">High</option><option value="p1">Medium</option><option value="p2">Low</option>
          </select>
        </label>
        <div className="block text-[13px] font-medium">
          <span className="mb-1 block">Due (optional)</span>
          <DateTimeInput label="Due" value={due} defaultTime="17:00" onChange={(next) => {
            const [day, time] = next.split("T");
            const [was, wasTime] = due.split("T");
            setTimed(Boolean(next) && (timed || (day === was && time !== wasTime)));
            setDue(next);
          }} />
        </div>
        {save.error ? <p role="alert" className="text-[13px] text-danger">{save.error.message}</p> : null}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" disabled={save.isPending} onClick={close}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={!title.trim() || save.isPending}>
            <Spinner active={save.isPending} size={12} /> Create task
          </button>
        </div>
      </form>
    </Dialog>
  );
}
