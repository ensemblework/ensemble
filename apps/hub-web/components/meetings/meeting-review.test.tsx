import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import type { PageDocument } from "@ensemble/shared-types";
import { api, type MeetingCue, type MeetingSessionRecord } from "../../lib/api.js";
import type { ImportedMeetingNote } from "../../lib/api-connected.js";
import { MEETING_QUERY } from "../../lib/api-meetings.js";
import { textToDoc } from "../editor/doc.js";
import { ToastProvider } from "../toast.js";
import { MeetingNotesFields, type NotesEditor } from "./notes-fields.js";
import { MeetingNoteDetail } from "./imported-notes.js";
import { MeetingAiPanel } from "./meeting-ai.js";
import { FromMeeting } from "./from-meeting.js";
import { ImportMenu } from "./import-menu.js";
import { CalendarMeetings } from "./calendar-meetings.js";
import { TranscriptImportDialog } from "./import-dialog.js";
import { MeetingCues } from "../today/meeting-cues.js";
import { useImportedMeetings } from "./imported-pages.js";

(globalThis as { React?: typeof React }).React = React;
// next/link schedules its prefetch with self.requestIdleCallback.
Object.defineProperty(globalThis, "self", { configurable: true, value: window });
const router = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const wait = (ms = 30) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });

type Call = { method: string; path: string; body: unknown };
function stubFetch(answer: (call: Call) => Response | undefined) {
  const calls: Call[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", path: String(input).replace(/^.*\/api\//, "/api/"), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    return answer(call) ?? json({});
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

async function mount(node: React.ReactNode, seed: (client: QueryClient) => void = () => {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  client.setQueryData(["settings"], { settings: { timezone: "Asia/Kolkata" } });
  client.setQueryData(["me"], { user: { name: "Mira Chen" } });
  client.setQueryData(["projects"], { projects: [] });
  seed(client);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (next: React.ReactNode) => act(async () => root.render(<AppRouterContext.Provider value={router as never}><QueryClientProvider client={client}><ToastProvider>{next}</ToastProvider></QueryClientProvider></AppRouterContext.Provider>));
  await render(node);
  return { host, client, render, async done() { await act(async () => root.unmount()); host.remove(); client.clear(); } };
}

function note(over: Partial<ImportedMeetingNote> = {}): ImportedMeetingNote {
  return {
    id: "n1", title: "Replay review", source: "transcript", sourceLabel: "Pasted transcript", occurredAt: "2026-11-20T06:30:00.000Z", summary: "",
    decisions: [], waitingOn: [], suggested: true, speakers: ["Mira Chen", "Priya Raman"], lineCount: 2, durationMinutes: null, format: "speaker-lines", transcriptUrl: null,
    event: null, project: null, people: [{ id: "person-priya", name: "Priya Raman" }], inSeries: false, aiStatus: "done", aiError: null, ai: null,
    actionItems: [{ text: "I'll send the deck to Priya by Friday.", owner: null, mine: true, completed: false, due: "2026-12-04", url: null, at: null, taskId: "task-read" }],
    tasks: [{ id: "task-read", title: "Send the deck to Priya", status: "proposed", fromRead: true }, { id: "task-made", title: "Book the room", status: "todo", fromRead: false }],
    ...over,
  } as ImportedMeetingNote;
}

test("a task the read proposed is not repeated under Action items; its action item opens it instead of Make task", async () => {
  const fetch = stubFetch(() => undefined);
  const row = note();
  const view = await mount(<MeetingNoteDetail note={row} />, (client) => client.setQueryData(MEETING_QUERY.note(row.id), { note: { ...row, transcript: [] } }));
  try {
    const actions = [...view.host.querySelectorAll(".note-section")].find((section) => section.querySelector("h3")?.textContent?.startsWith("Action items"))!;
    assert.match(actions.textContent ?? "", /I'll send the deck to Priya by Friday\./);
    assert.match(actions.textContent ?? "", /Review/, "the action item shows the read's proposal");
    assert.doesNotMatch(actions.textContent ?? "", /Send the deck to Priya(?!.*by Friday)Review/, "the proposal itself is not listed again");
    assert.equal([...actions.querySelectorAll("li")].length, 2, "the action item and the task made otherwise, not the read's own");
    assert.equal([...actions.querySelectorAll("button")].filter((button) => /Make task/.test(button.textContent ?? "")).length, 0);
    assert.match(actions.textContent ?? "", /Due Dec 4|Due 4 Dec/, "a due day, not an ISO date");
    assert.equal(view.host.querySelector('a.note-person')?.getAttribute("href"), "/context?tab=people&person=person-priya", "the person, by id");
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("the recap sits inside Ensemble's read, and Also in the meeting adds the person to the meeting", async () => {
  const withRead = note({ ai: { summary: "", decisions: [], openQuestions: [], nextTime: [], newPeople: [{ name: "Jonah Adeyemi", role: "Engineer" }], project: null, items: [], model: "m", at: null } as never });
  const fetch = stubFetch((call) => (call.path === "/api/meetings/notes/n1/people" ? json({ person: { id: "p-jonah", name: "Jonah Adeyemi" }, note: { ...withRead, ai: { ...withRead.ai, newPeople: [] }, people: [...withRead.people, { id: "p-jonah", name: "Jonah Adeyemi" }] } }) : call.path.startsWith("/api/meetings/notes/n1") ? json({ note: { ...withRead, ai: { ...withRead.ai, newPeople: [] } } }) : undefined));
  const view = await mount(<MeetingAiPanel noteId="n1" sessionId="s1" recap={"With Priya.\nDecisions: Keep the window at 30 seconds"} />, (client) => client.setQueryData(MEETING_QUERY.note("n1"), { note: withRead }));
  try {
    const section = view.host.querySelector("[data-meeting-ai]")!;
    assert.match(section.querySelector("h3")?.textContent ?? "", /Ensemble's read/);
    assert.match(section.textContent ?? "", /Decisions: Keep the window at 30 seconds/, "one section holds the recap");
    const chip = [...section.querySelectorAll("button")].find((button) => /Jonah Adeyemi/.test(button.textContent ?? ""))!;
    await act(async () => chip.click());
    await wait(60);
    assert.deepEqual(fetch.calls.filter((call) => call.method === "POST").map((call) => [call.path, call.body]), [["/api/meetings/notes/n1/people", { name: "Jonah Adeyemi", role: "Engineer" }]]);
    assert.equal([...view.host.querySelectorAll("button")].some((button) => /Jonah Adeyemi/.test(button.textContent ?? "")), false, "the chip goes once the person is in the meeting");
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("From meeting opens that meeting, not the newest one", async () => {
  const fetch = stubFetch(() => undefined);
  const view = await mount(<FromMeeting meetingNoteId="n-old" />, (client) => client.setQueryData(["meeting-note", "n-old"], { note: note({ id: "n-old", title: "Old sync" }) }));
  try {
    assert.equal(view.host.querySelector('[data-testid="from-meeting"] a')?.getAttribute("href"), "/meetings?note=n-old");
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("a title changed elsewhere is kept by the next edit", async () => {
  const record: MeetingSessionRecord = { id: "s-title", artifactId: null, title: "Planning", notes: "Original", content: textToDoc("Original"), recap: "", status: "live", attachState: "none", personIds: [], startedAt: "2026-10-09T00:00:00Z", endedAt: null, href: "/meetings?session=s-title" } as MeetingSessionRecord;
  const writes: Array<{ title?: string; content?: PageDocument }> = [];
  const original = api.updateMeeting;
  api.updateMeeting = async (_id, data) => {
    writes.push(data);
    return { session: { ...record, ...data } };
  };
  const Editor: NotesEditor = ({ initial, onChange }) => <textarea aria-label="Notes" defaultValue={(initial?.content ?? []).map((node) => (node.content ?? []).map((part) => part.text ?? "").join("")).join("\n")} onChange={(event) => onChange(textToDoc(event.target.value))} />;
  const view = await mount(<MeetingNotesFields session={record} onRemoved={() => {}} editor={Editor} />);
  try {
    await view.render(<MeetingNotesFields session={{ ...record, title: "Renamed in another tab" }} onRemoved={() => {}} editor={Editor} />);
    const notes = view.host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Notes"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(notes, "Original and more");
      notes.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await wait(700);
    assert.ok(writes.length >= 1);
    assert.equal(writes.at(-1)!.title, "Renamed in another tab", "the next save keeps the new title");
    assert.ok(view.host.querySelector('button[aria-label="Delete notes"]'), "Delete is a quiet icon beside the title tools");
  } finally {
    api.updateMeeting = original;
    await view.done();
  }
});

test("Today's cue shows the notes formatted with Open notes, the day of a meeting that is not today, and no attach prompt", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-03-19T12:00:00Z") });
  const cue = {
    kind: "follow_up", artifactId: "evt-1", title: "Relay sync", start: new Date(Date.now() - 26 * 3_600_000).toISOString(), attendees: [], decisions: [], openTasks: [], prep: null, previous: null,
    session: { id: "s-cue", status: "live", notes: "## Agenda\n\nShip the [@Priya](ensemble://person/p1) fix", attachState: "pending" },
  } as unknown as MeetingCue;
  const fetch = stubFetch((call) => (call.path.startsWith("/api/meetings/cues") ? json({ cues: [cue], voice: "" }) : undefined));
  const view = await mount(<MeetingCues />, (client) => client.setQueryData(["meeting-cues"], { cues: [cue], voice: "" }));
  try {
    const text = view.host.textContent ?? "";
    assert.match(text, /Yesterday, /, "a follow-up from yesterday says so");
    assert.equal(view.host.querySelector("textarea"), null, "no raw Markdown box");
    assert.doesNotMatch(text, /##|ensemble:\/\//);
    assert.equal(view.host.querySelector('[data-meeting-notes] a')?.getAttribute("href"), "/meetings?session=s-cue");
    assert.doesNotMatch(text, /Attach these notes/);
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("the Import menu says when its apps did not load and offers Try again", async () => {
  let retried = 0;
  const view = await mount(<ImportMenu sources={undefined} failed onRetry={() => (retried += 1)} onUpload={() => {}} onPaste={() => {}} onRemote={() => {}} />);
  try {
    await act(async () => (view.host.querySelector('button[aria-haspopup="menu"]') as HTMLButtonElement).click());
    const menu = document.querySelector('[role="menu"]')!;
    assert.match(menu.textContent ?? "", /Couldn't load the meeting apps\./);
    assert.doesNotMatch(menu.textContent ?? "", /Loading…/);
    await act(async () => ([...menu.querySelectorAll("button")].find((button) => button.textContent === "Try again")!).click());
    assert.equal(retried, 1);
  } finally {
    await view.done();
  }
});

test("a meeting happening now offers Join in the calendar strip", async () => {
  const start = new Date(Date.now() - 10 * 60_000).toISOString();
  const end = new Date(Date.now() + 20 * 60_000).toISOString();
  const event = { id: "evt-live", title: "Standup", start, end, allDay: false, joinUrl: "https://meet.google.com/abc-defg-hij", location: null };
  const fetch = stubFetch((call) => (call.path.startsWith("/api/calendar") ? json({ events: [event], sync: [], timeZone: "Asia/Kolkata" }) : undefined));
  const view = await mount(
    <CalendarMeetings linked={() => ({ sessionId: null, noteId: null })} onTakeNotes={() => {}} onOpenSession={() => {}} onOpenNote={() => {}} onTranscript={() => {}} starting={null} fetching={null} />,
  );
  try {
    for (let i = 0; i < 20 && !view.host.querySelector(".calendar-meeting"); i++) await wait();
    const join = [...view.host.querySelectorAll("a")].find((link) => link.textContent === "Join");
    assert.equal(join?.getAttribute("href"), "https://meet.google.com/abc-defg-hij");
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("the import dialog ticks only people the transcript lists as attendees, and offers nothing for stand-ins", async () => {
  const preview = {
    format: "speaker-lines", formatLabel: "Speaker lines", title: "Replay review", startedAt: null, durationMinutes: null, attendees: ["Priya Raman"], lineCount: 4, sample: [], actionItems: 0, decisions: 0, suggested: false, hasSummary: false, warnings: [],
    speakers: [
      { name: "Mira Chen", turns: 2, me: true, person: null, listed: true, placeholder: false },
      { name: "Priya Raman", turns: 1, me: false, person: null, listed: true, placeholder: false },
      { name: "Dana Whitfield", turns: 1, me: false, person: null, listed: false, placeholder: false },
      { name: "Unknown Speaker", turns: 1, me: false, person: null, listed: false, placeholder: true },
      { name: "Guest 1", turns: 1, me: false, person: null, listed: true, placeholder: true },
    ],
  };
  const fetch = stubFetch((call) => (call.path === "/api/meetings/transcripts/preview" ? json({ preview }) : undefined));
  const view = await mount(<TranscriptImportDialog target={{ mode: "paste" }} fileLimit={10_000_000} onClose={() => {}} onImported={() => {}} />);
  try {
    const box = document.querySelector<HTMLTextAreaElement>("textarea.import-paste")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Mira Chen  0:03 Hello\nPriya Raman  0:09 Hi\n");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => ([...document.querySelectorAll("button")].find((button) => button.textContent === "Read transcript")!).click());
    await wait(60);
    const rows = [...document.querySelectorAll(".import-speakers li, li")].filter((row) => row.querySelector("span.truncate"));
    const state = Object.fromEntries(rows.map((row) => [row.querySelector("span.truncate")!.textContent, row.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked ?? null]));
    assert.equal(state["Priya Raman"], true, "listed as an attendee: ticked");
    assert.equal(state["Dana Whitfield"], false, "a speaker not listed: offered, not ticked");
    assert.equal(state["Unknown Speaker"], null, "a stand-in: nothing to add");
    assert.equal(state["Guest 1"], null);
  } finally {
    fetch.restore();
    await view.done();
  }
});

test("Show older meetings adds the next page to the list, and the button goes when there are no more", async () => {
  const fetch = stubFetch((call) => {
    if (call.path === "/api/meetings/imported") return json({ notes: [note({ id: "n1", title: "Replay review" })], more: true });
    if (call.path === "/api/meetings/imported?skip=50") return json({ notes: [note({ id: "n2", title: "Partner kickoff" })], more: false });
    return undefined;
  });
  function Shelf() {
    const imported = useImportedMeetings();
    return (
      <div>
        <ul>{imported.notes.map((row) => <li key={row.id}>{row.title}</li>)}</ul>
        {imported.more ? <button type="button" onClick={imported.showOlder}>Show older meetings</button> : null}
      </div>
    );
  }
  const view = await mount(<Shelf />);
  try {
    await wait();
    const titles = () => [...view.host.querySelectorAll("li")].map((row) => row.textContent);
    assert.deepEqual(titles(), ["Replay review"]);
    await act(async () => ([...view.host.querySelectorAll("button")].find((button) => button.textContent === "Show older meetings")!).click());
    await wait();
    assert.deepEqual(titles(), ["Replay review", "Partner kickoff"], "the older page is on the list");
    assert.equal([...view.host.querySelectorAll("button")].some((button) => button.textContent === "Show older meetings"), false);
  } finally {
    fetch.restore();
    await view.done();
  }
});
