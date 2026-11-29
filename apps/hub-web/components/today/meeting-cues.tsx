"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type MeetingCue } from "@/lib/api";
import { meetingsApi } from "@/lib/api-meetings";
import { MarkdownText } from "@/components/markdown-text";
import { useToast } from "../toast";
import { ThinkingStatus } from "../motion/slot";
import { markdownPlainText } from "@ensemble/shared-types";
import { meetingWhen, useMeetingZone } from "../meetings/meeting-time";

export function MeetingCues() {
  const client = useQueryClient();
  const toast = useToast();
  const cues = useQuery({ queryKey: ["meeting-cues"], queryFn: api.meetingCues, refetchInterval: 60_000 });
  const rows = cues.data?.cues ?? [];
  if (!rows.length) return null;
  return (
    <section aria-label="Meetings" className="mb-6 space-y-2">
      {rows.map((cue) => (
        <CueCard
          key={cue.artifactId ?? cue.session?.id ?? cue.start}
          cue={cue}
          onChange={() => {
            void client.invalidateQueries({ queryKey: ["meeting-cues"] });
            void client.invalidateQueries({ queryKey: ["meeting-sessions"] });
          }}
          onError={(message) => toast(message, { tone: "error" })}
        />
      ))}
    </section>
  );
}

function CueCard({
  cue,
  onChange,
  onError,
}: {
  cue: MeetingCue;
  onChange: () => void;
  onError: (message: string) => void;
}) {
  const [open, setOpen] = useState(cue.kind !== "prep");
  const zone = useMeetingZone();
  const [sessionId, setSessionId] = useState(cue.session?.id ?? "");
  useEffect(() => {
    setSessionId(cue.session?.id ?? "");
  }, [cue.session?.id]);
  const notes = cue.session?.notes ?? "";

  const start = useMutation({
    mutationFn: () => api.startMeeting(cue.artifactId, cue.title),
    onSuccess: (result) => {
      setSessionId(result.session.id);
      setOpen(true);
      onChange();
    },
    onError: (error) => onError((error as Error).message),
  });
  const end = useMutation({
    mutationFn: () => api.endMeeting(sessionId),
    onSuccess: () => onChange(),
    onError: (error) => onError((error as Error).message),
  });

  const prepare = useMutation({
    mutationFn: () => meetingsApi.prepEvent(cue.artifactId!),
    onSuccess: () => onChange(),
    onError: (error) => onError((error as Error).message),
  });
  const previous = cue.previous ?? null;
  const previousHref = previous ? `/meetings?${previous.kind === "session" ? "session" : "note"}=${previous.id}` : null;

  const label = cue.kind === "follow_up" ? "Follow-up" : cue.kind === "live" ? "Happening now" : "Coming up";

  return (
    <article className="pop-in rounded-xl border border-line bg-panel/80 px-3 py-2.5">
      <button type="button" className="flex w-full items-center gap-2 text-left" onClick={() => setOpen((value) => !value)}>
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden />
        <span className="text-[12px] font-medium uppercase tracking-[0.12em] text-faint">{label}</span>
        <span className="min-w-0 flex-1 truncate text-[13.5px]">
          {meetingWhen(cue.start, { zone })} · {cue.title}
        </span>
      </button>
      {open ? (
        <div className="mt-2 space-y-3 pl-3.5 text-[13px]">
          {cue.attendees.length ? (
            <p>
              <span className="text-muted">With </span>
              {cue.attendees.map((person) => person.name).join(", ")}
            </p>
          ) : null}
          {cue.prep ? (
            <div className="rounded-lg border border-line bg-bg px-3 py-2" data-meeting-prep>
              <div className="text-[12px] font-medium text-muted">Prep</div>
              <div className="mt-1 text-[13px] leading-5"><MarkdownText text={cue.prep.text} /></div>
            </div>
          ) : null}
          {previous ? (
            <div data-meeting-previous={previous.id}>
              <div className="flex items-center gap-2 text-[12px] font-medium text-muted">
                <span>Last time</span>
                {previousHref ? <Link href={previousHref} className="font-normal hover:underline">{previous.title} · {meetingWhen(previous.at, { zone })}</Link> : null}
                {!cue.prep && cue.artifactId && cue.kind !== "follow_up" ? (
                  <button type="button" className="btn-ghost ml-auto h-6 px-2 text-[12px]" disabled={prepare.isPending} aria-busy={prepare.isPending || undefined} onClick={() => prepare.mutate()}>
                    {prepare.isPending ? "Preparing…" : "Prepare"}
                  </button>
                ) : null}
              </div>
              <ThinkingStatus real="Preparing your meeting brief…" active={prepare.isPending} />
              {previous.summary ? <p className="mt-1 text-muted">{markdownPlainText(previous.summary)}</p> : null}
              {previous.openTasks.length ? (
                <ul className="mt-1 space-y-1">
                  {previous.openTasks.map((task) => (
                    <li key={task.id}><Link href={`/tasks/${task.id}`} className="hover:underline">{task.title}</Link></li>
                  ))}
                </ul>
              ) : null}
              {previous.waitingOn.length ? <p className="mt-1 text-muted">Waiting on: {previous.waitingOn.join("; ")}</p> : null}
              {previous.nextTime.length ? <p className="mt-1 text-muted">Raise: {previous.nextTime.join("; ")}</p> : null}
            </div>
          ) : null}
          <div>
            <div className="text-[12px] font-medium text-muted">Past decisions</div>
            {cue.decisions.length ? (
              <ul className="mt-1 space-y-1">
                {cue.decisions.map((row) => (
                  <li key={row.text}>{row.text}</li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">No saved decisions with them yet.</p>
            )}
          </div>
          <div>
            <div className="text-[12px] font-medium text-muted">Open tasks</div>
            {cue.openTasks.length ? (
              <ul className="mt-1 space-y-1">
                {cue.openTasks.map((task) => (
                  <li key={task.id}>
                    <Link href={task.href} className="hover:underline">
                      {task.title}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">Nothing open with them.</p>
            )}
          </div>
          {sessionId ? (
            // The notes are a page: read them here, write them on the meeting's page.
            <div data-meeting-notes>
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-medium text-muted">Notes</span>
                <Link href={`/meetings?session=${encodeURIComponent(sessionId)}`} className="ml-auto text-[12px] text-accent hover:underline">Open notes</Link>
              </div>
              {notes.trim() ? <div className="mt-1 line-clamp-4 text-[13px] leading-5"><MarkdownText text={notes} /></div> : <p className="mt-1 text-muted">Nothing written yet.</p>}
            </div>
          ) : (
            <button type="button" className="btn" onClick={() => start.mutate()}>
              Take notes
            </button>
          )}
          {sessionId && cue.session?.status !== "ended" ? (
            <button type="button" className="btn-ghost" onClick={() => end.mutate()}>
              End meeting
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
