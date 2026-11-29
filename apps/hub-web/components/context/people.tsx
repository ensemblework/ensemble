"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock3, Plus, Search, Users } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ApiError, api, type PersonRecord } from "@/lib/api";
import { plural, shortDate } from "@/lib/format";
import { useToast } from "../toast";
import { Dialog, Empty, Field, InlineEdit, Spinner } from "../ui";
import { AddPeopleFromApps } from "../app-items/people-from-apps";
import { LoadError } from "../load-error";
import { emailProblem, findSamePerson } from "./person-match";
import { usePeek } from "../shell/peek";
import { FilterChip, namesLabel } from "./filter-chip";
import { CardMenu } from "./card-menu";

function PersonCard({ person, focused = false }: { person: PersonRecord; focused?: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const peek = usePeek();
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focused) card.current?.scrollIntoView?.({ block: "nearest" });
  }, [focused]);
  const save = useMutation({
    mutationFn: (data: Record<string, unknown>) => api.patchPerson(person.id, data),
    onSuccess: () => client.invalidateQueries({ queryKey: ["people"] }),
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["people"] });
    void client.invalidateQueries({ queryKey: ["widget-feed"] });
    void client.invalidateQueries({ queryKey: ["graph"] });
  };
  const remove = useMutation({
    mutationFn: () => api.deletePerson(person.id),
    onSuccess: (result) => {
      const entry = result?.undoEntryId;
      toast(`Removed ${person.name}. Sync will not add them back.`, entry ? { action: { label: "Undo", run: () => void api.undo(entry).then(refresh, (error: Error) => toast(error.message, { tone: "error" })) } } : undefined);
      refresh();
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  return (
    <div
      ref={card}
      data-person-card={person.id}
      className={`tile lift group relative flex flex-col rounded-xl bg-panel p-4 text-[13px]${focused ? " ring-2 ring-accent" : ""}`}
    >
      {person.derived ? null : <CardMenu name={person.name} removeLabel="Remove person" disabled={remove.isPending} onRemove={() => remove.mutate()} />}
      <div className="flex items-start gap-2.5 pr-6">
        <div className="min-w-0">
          <div className="truncate text-[15px] font-semibold leading-5" title={person.name}>{person.name}</div>
          <div className="truncate text-[12.5px] text-muted">{person.email ?? "No email"}</div>
        </div>
      </div>
      <div className="mt-3 flex min-w-0 items-center gap-1 text-[13px]">
        {person.derived ? (
          <span className="truncate text-muted">{person.role ?? "Assignee"}</span>
        ) : (
          <>
            <InlineEdit className="min-w-0 truncate" value={person.role ?? ""} placeholder="Add a role" onSave={(role) => save.mutate({ role: role || null })} />
            <span className="shrink-0 text-faint" aria-hidden>·</span>
            <InlineEdit className="min-w-0 truncate" value={person.team ?? ""} placeholder="Add a team" onSave={(team) => save.mutate({ team: team || null })} />
          </>
        )}
      </div>
      {person.derived ? null : (
        // Empty, it is an invitation, not a value: shown on hover or focus (always on a touch screen).
        <div
          className={`mt-1 flex min-w-0 items-center gap-1 text-[12.5px] text-muted${person.relationship ? "" : " opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100"}`}
          title="How they relate to you. Agents read this when they work on tasks with them."
        >
          {person.relationship ? <span className="shrink-0 text-faint">To you:</span> : null}
          <InlineEdit className="min-w-0 truncate" value={person.relationship ?? ""} placeholder="Add how they relate to you" onSave={(relationship) => save.mutate({ relationship: relationship || null })} />
        </div>
      )}
      <div className="mt-2 truncate text-[12px] text-muted">
        {person.openTasks ? `${person.openTasks} open` : "No open tasks"}
        {person.recentTitle ? ` · ${person.recentTitle}` : ""}
      </div>
      <div className="mt-3 min-w-0 space-y-1.5">
        {person.projects.length ? (
          person.projects.map((project) => (
            <div key={project.id} className="min-w-0 rounded-md border border-line px-2.5 py-1.5" data-person-project={project.id}>
              <span className="block break-words text-[12.5px] font-medium">{project.name}</span>
              {project.role ? <span className="mt-0.5 block break-words text-[12px] text-muted">{project.role}</span> : null}
            </div>
          ))
        ) : (
          <span className="text-[12px] text-faint">No project yet</span>
        )}
      </div>
      <div className="mt-3 flex items-center gap-1 text-[11.5px] text-faint">
        <Clock3 size={12} />
        {person.lastInteraction ? shortDate(person.lastInteraction) : "No interaction yet"}
        {person.derived ? null : (
          <button type="button" className="linked-action ml-auto" onClick={() => peek.open(person.id, "person")} aria-label={`Open ${person.name}: projects, tasks and meetings`}>
            Open
          </button>
        )}
      </div>
    </div>
  );
}

export function PeopleTab({ initialSearch, who = "", onClearWho }: { initialSearch: string; who?: string; onClearWho?: () => void }) {
  const client = useQueryClient();
  const people = useQuery({ queryKey: ["people"], queryFn: api.people });
  const [search, setSearch] = useState(initialSearch);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<{ message: string; person: PersonRecord | null } | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const formId = useId();
  const toast = useToast();
  const all = people.data?.people ?? [];
  const reset = () => {
    setName("");
    setEmail("");
    setRole("");
    setEmailError(null);
    setDuplicate(null);
  };
  const close = () => {
    setAdding(false);
    reset();
  };
  const create = useMutation({
    mutationFn: () => api.createPerson({ name: name.trim(), email: email.trim() || undefined, role: role.trim() || undefined }),
    onSuccess: () => {
      close();
      void client.invalidateQueries({ queryKey: ["people"] });
      void client.invalidateQueries({ queryKey: ["entities"] });
      void client.invalidateQueries({ queryKey: ["desk-live"] });
    },
    onError: async (error: Error) => {
      if (error instanceof ApiError && error.code === "person_exists") {
        const fresh = await client.fetchQuery({ queryKey: ["people"], queryFn: api.people, staleTime: 0 }).catch(() => null);
        setDuplicate({ message: error.message, person: fresh ? findSamePerson(fresh.people, { name, email }) : null });
        return;
      }
      if (error instanceof ApiError && error.status === 400 && /email/i.test(error.message)) {
        setEmailError(emailProblem(email) ?? "That email address is not valid.");
        emailRef.current?.focus();
        return;
      }
      toast(error.message, { tone: "error" });
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || create.isPending) return;
    const problem = emailProblem(email);
    setEmailError(problem);
    if (problem) {
      emailRef.current?.focus();
      return;
    }
    const same = findSamePerson(all, { name, email });
    if (same) {
      setDuplicate({ message: `${same.name} is already in your people.`, person: same });
      return;
    }
    create.mutate();
  };
  const showPerson = (person: PersonRecord) => {
    close();
    setSearch(person.email ?? person.name);
    setFocusId(person.id);
  };
  // `who` (today's people, or one person from a link): ids, or names in any case.
  const wanted = who ? new Set(who.split(",").map((value) => value.trim().toLowerCase()).filter(Boolean)) : null;
  const onLink = (person: PersonRecord) => Boolean(wanted && (wanted.has(person.id.toLowerCase()) || wanted.has(person.name.toLowerCase())));
  const list = all.filter((person) => {
    if (wanted && !onLink(person)) return false;
    return `${person.name} ${person.email ?? ""} ${person.team ?? ""}`.toLowerCase().includes(search.toLowerCase());
  });
  const linked = wanted ? all.filter(onLink).map((person) => person.name) : [];
  const emailErrorId = `${formId}-email-error`;
  return (
    <div>
      {wanted && onClearWho ? <FilterChip label={linked.length ? `Showing ${namesLabel(linked)}` : "Showing people from a link"} onClear={onClearWho} /> : null}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <span className="text-[13px] font-semibold">{plural(list.length, "person", "people")}</span>
        <div className="flex items-center gap-1.5 rounded-md border border-line bg-panel px-2 py-1">
          <Search size={13} className="text-faint" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Filter people…"
            aria-label="Filter people"
            className="search-line w-48 bg-transparent text-[13px] outline-none placeholder:text-faint"
          />
        </div>
        <div className="flex-1" />
        <AddPeopleFromApps />
        <button type="button" className="btn" onClick={() => setAdding(true)}>
          <Plus size={13} /> Add person
        </button>
      </div>
      {people.isPending ? (
        <Spinner />
      ) : people.isError && !people.data ? (
        <LoadError error={people.error} onRetry={() => void people.refetch()} retrying={people.isFetching} what="your people" />
      ) : list.length === 0 ? (
        wanted && !search.trim() ? (
          <Empty>No one on today's work.</Empty>
        ) : all.length > 0 ? (
          <div className="empty-state flex flex-col items-start gap-3" data-people-no-match>
            <span className="text-[14px] font-medium text-ink">No people match “{search.trim()}”</span>
            <span>{plural(all.length, "person", "people")} saved. Clear the filter to see everyone.</span>
            <button type="button" className="btn" onClick={() => setSearch("")}>Clear filter</button>
          </div>
        ) : (
          <div className="empty-state flex flex-col items-start gap-3" data-people-empty>
            <span className="flex items-center gap-2 text-[14px] font-medium text-ink"><Users size={15} /> Add the people you work with</span>
            <span>Teammates, clients, advisors, or classmates. Mention them on pages and tasks, and they appear on the graph. Connected mail, chat, and reviews add more as they sync.</span>
            <button type="button" className="btn-primary" onClick={() => setAdding(true)}>Add a person</button>
          </div>
        )
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,270px),1fr))] gap-3">
          {list.map((person) => (
            <PersonCard key={person.id} person={person} focused={person.id === focusId} />
          ))}
        </div>
      )}
      <Dialog open={adding} onClose={close} title="Add a person">
        <form className="space-y-3" noValidate onSubmit={submit}>
          <Field label="Name">
            <input
              autoFocus
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setDuplicate(null);
              }}
              className="field w-full"
            />
          </Field>
          <Field label="Email (optional)">
            <input
              ref={emailRef}
              type="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setEmailError(null);
                setDuplicate(null);
              }}
              aria-invalid={emailError ? true : undefined}
              aria-describedby={emailError ? emailErrorId : undefined}
              className="field w-full"
            />
            {emailError ? (
              <span id={emailErrorId} role="alert" className="mt-1 block text-[12px] font-normal text-danger">
                {emailError}
              </span>
            ) : null}
          </Field>
          <Field label="Role (optional)">
            <input value={role} onChange={(event) => setRole(event.target.value)} placeholder="e.g. Advisor, client, teammate" className="field w-full" />
          </Field>
          {duplicate ? (
            <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-panel px-3 py-2 text-[13px]" data-person-duplicate>
              <span className="min-w-0 flex-1 text-ink">{duplicate.message}</span>
              {duplicate.person ? (
                <button type="button" className="btn" onClick={() => showPerson(duplicate.person!)}>
                  Show {duplicate.person.name}
                </button>
              ) : null}
            </div>
          ) : null}
          <div className="flex justify-end">
            <button type="submit" className="btn-primary" disabled={!name.trim() || create.isPending || Boolean(duplicate)}>
              {create.isPending ? "Adding…" : "Add person"}
            </button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
