import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createHttpHarness } from "../test/http.js";

const h = await createHttpHarness();
const user = await h.asUser();
const { IMPORTED_PAGE, readTaskFor } = await import("./meeting-notes.js");
const { matchPerson, placeholderName, speakerName } = await import("../connectors/meetings/transcript-import.js");
const { buildMeetingRecap, currentRecap } = await import("../cowork/meetings.js");
after(() => h.close());

type Note = { id: string; actionItems: Array<{ text: string; taskId: string | null }>; tasks: Array<{ id: string; fromRead: boolean }> };

async function importNote(title: string, text: string) {
  const response = await user.inject({ method: "POST", url: "/api/meetings/transcripts", payload: { text, title } });
  assert.equal(response.statusCode, 201, response.body);
  return response.json<{ note: Note }>().note;
}

test("an action item the read also proposed shows that task, and Make task returns it instead of a second one", async () => {
  const note = await importNote("Replay review", "Mira Chen  0:03 Yes. I'll send the deck with the replay timings to Priya by Friday.\nPriya Raman  0:09 Could you review the NTP note before Tuesday?\n");
  const proposal = await h.prisma.task.create({ data: { userId: user.id, title: "Send the deck with the replay timings to Priya", status: "proposed", createdBy: "agent", meetingNoteId: note.id, sourceRef: `meeting-ai:${note.id}:deck` } });
  const row = await h.prisma.meetingNote.findUniqueOrThrow({ where: { id: note.id } });
  await h.prisma.meetingNote.update({
    where: { id: note.id },
    data: { extraction: { ...(row.extraction as object), ai: { summary: "", decisions: [], items: [{ title: "Send the deck with the replay timings to Priya", kind: "task", quote: "I'll send the deck with the replay timings to Priya by Friday", grounded: true, mine: true, taskId: proposal.id }], openQuestions: [], nextTime: [], newPeople: [] } } },
  });
  const shown = (await user.inject({ method: "GET", url: `/api/meetings/notes/${note.id}` })).json<{ note: Note }>().note;
  const deck = shown.actionItems.find((item) => /deck/.test(item.text))!;
  assert.equal(deck.taskId, proposal.id, "the action item shows the read's task (Review), not Make task");
  assert.deepEqual(shown.tasks.map((task) => [task.id, task.fromRead]), [[proposal.id, true]], "the page can leave the read's tasks out of Action items");
  const made = await user.inject({ method: "POST", url: `/api/meetings/notes/${note.id}/tasks`, payload: { text: deck.text } });
  assert.equal(made.statusCode, 200, made.body);
  assert.deepEqual([made.json<{ task: { id: string } }>().task.id, made.json<{ created: boolean }>().created], [proposal.id, false]);
  assert.equal(await h.prisma.task.count({ where: { userId: user.id, meetingNoteId: note.id } }), 1, "one sentence, one task");
  const other = shown.actionItems.find((item) => /NTP/.test(item.text))!;
  assert.equal(other.taskId, null, "a different ask from the same meeting is not merged");
  const second = await user.inject({ method: "POST", url: `/api/meetings/notes/${note.id}/tasks`, payload: { text: other.text } });
  assert.equal(second.statusCode, 201, second.body);
});

test("an action item matches the read's task only for the same ask, and the closest one wins", async () => {
  const read = (items: Array<{ title: string; quote: string; taskId: string }>) => ({ items });
  const contract = { title: "Send the contract to Acme", quote: "I'll send the contract to Acme by Friday", taskId: "contract" };
  assert.equal(readTaskFor("Send the invoice to Acme", read([contract])), null, "sharing 'send', 'the' and 'Acme' is not the same ask");
  const invoice = { title: "Send the invoice to Acme", quote: "And I'll send the invoice to Acme today", taskId: "invoice" };
  assert.equal(readTaskFor("I'll send the invoice to Acme today", read([contract, invoice])), "invoice", "the closest one, not the first");
  assert.equal(readTaskFor("I'll send the contract to Acme by Friday", read([invoice, contract])), "contract");

  const note = await importNote("Acme billing", "Mira Chen  0:03 Send the invoice to Acme.\nPriya Raman  0:09 I'll send the contract to Acme by Friday.\n");
  const proposal = await h.prisma.task.create({ data: { userId: user.id, title: contract.title, status: "proposed", createdBy: "agent", meetingNoteId: note.id, sourceRef: `meeting-ai:${note.id}:contract` } });
  const row = await h.prisma.meetingNote.findUniqueOrThrow({ where: { id: note.id } });
  await h.prisma.meetingNote.update({ where: { id: note.id }, data: { extraction: { ...(row.extraction as object), ai: { summary: "", decisions: [], items: [{ ...contract, kind: "task", grounded: true, mine: true, taskId: proposal.id }], openQuestions: [], nextTime: [], newPeople: [] } } } });
  const made = await user.inject({ method: "POST", url: `/api/meetings/notes/${note.id}/tasks`, payload: { text: "Send the invoice to Acme" } });
  assert.equal(made.statusCode, 201, made.body);
  assert.notEqual(made.json<{ task: { id: string } }>().task.id, proposal.id, "the invoice gets its own task, not the contract one");
});

test("the imported list pages, and a note past the first page is still read by id", async () => {
  const at = Date.UTC(2026, 0, 1);
  for (let index = 0; index < IMPORTED_PAGE + 2; index += 1) {
    await h.prisma.meetingNote.create({ data: { userId: user.id, title: `Old meeting ${index}`, answer: "", prompt: "", source: "connector", externalSource: "fathom", externalId: `old-${index}`, occurredAt: new Date(at - index * 86_400_000), status: "ready" } });
  }
  const first = (await user.inject({ method: "GET", url: "/api/meetings/imported" })).json<{ notes: Array<{ id: string; title: string }>; more: boolean }>();
  assert.equal(first.notes.length, IMPORTED_PAGE);
  assert.equal(first.more, true);
  const rest = (await user.inject({ method: "GET", url: `/api/meetings/imported?skip=${IMPORTED_PAGE}` })).json<{ notes: Array<{ id: string; title: string }>; more: boolean }>();
  assert.ok(rest.notes.length > 0);
  assert.equal(rest.more, false);
  assert.ok(rest.notes.every((note) => !first.notes.some((seen) => seen.id === note.id)), "pages do not overlap");
  const oldest = rest.notes.at(-1)!;
  assert.equal((await user.inject({ method: "GET", url: `/api/meetings/notes/${oldest.id}` })).statusCode, 200);
});

test("deleting typed notes takes their unaccepted proposals off Today; restoring brings them back", async () => {
  const started = (await user.inject({ method: "POST", url: "/api/meetings/sessions", payload: { title: "Planning" } })).json<{ session: { id: string } }>().session;
  await user.inject({ method: "PATCH", url: `/api/meetings/sessions/${started.id}`, payload: { notes: "We will draft the plan." } });
  assert.equal((await user.inject({ method: "POST", url: `/api/meetings/sessions/${started.id}/end` })).statusCode, 200);
  const noteId = (await h.prisma.meetingSession.findUniqueOrThrow({ where: { id: started.id } })).meetingNoteId!;
  assert.ok(noteId, "ending the notes keeps them as a meeting note");
  const proposal = await h.prisma.task.create({ data: { userId: user.id, title: "Draft the plan", status: "proposed", createdBy: "agent", meetingNoteId: noteId } });
  const accepted = await h.prisma.task.create({ data: { userId: user.id, title: "Book the room", status: "todo", createdBy: "me", meetingNoteId: noteId } });
  assert.equal((await user.inject({ method: "DELETE", url: `/api/meetings/sessions/${started.id}` })).statusCode, 200);
  assert.ok((await h.prisma.task.findUniqueOrThrow({ where: { id: proposal.id } })).deletedAt);
  assert.equal((await h.prisma.task.findUniqueOrThrow({ where: { id: accepted.id } })).deletedAt, null);
  const restored = await user.inject({ method: "POST", url: "/api/deleted/restore", payload: { kind: "meeting", id: started.id } });
  assert.ok([200, 204].includes(restored.statusCode), restored.body);
  assert.equal((await h.prisma.task.findUniqueOrThrow({ where: { id: proposal.id } })).deletedAt, null);
});

test("a recap saved in the old form reads without the title and the notes", async () => {
  const old = "Partner sync\nWith Priya Raman.\nShip the replay fix.\nDecisions: ship Friday\nStill open: Send the deck";
  assert.equal(currentRecap(old), "With Priya Raman.\nDecisions: ship Friday\nStill open: Send the deck");
  assert.equal(currentRecap("Partner sync\nNo notes were typed."), "", "nothing left to add");
  assert.equal(currentRecap("Decisions: ship Friday"), "Decisions: ship Friday", "a new recap is left as it is");
  const session = await h.prisma.meetingSession.create({ data: { userId: user.id, title: "Partner sync", notes: "Ship the replay fix.", recap: old, status: "ended", startedAt: new Date(), endedAt: new Date() } });
  const read = (await user.inject({ method: "GET", url: `/api/meetings/sessions/${session.id}` })).json<{ session: { recap: string } }>().session.recap;
  assert.equal(read, "With Priya Raman.\nDecisions: ship Friday\nStill open: Send the deck");
});

test("importing a deleted meeting again brings back its proposed tasks", async () => {
  const transcript = "Mira Chen  0:03 The release slips a week.\nArjun Rao  0:08 Then the partner note goes out Monday.\n";
  const note = await importNote("Release slip", transcript);
  const proposal = await h.prisma.task.create({ data: { userId: user.id, title: "Send the partner note", status: "proposed", createdBy: "agent", meetingNoteId: note.id, sourceRef: `meeting-ai:${note.id}:partner` } });
  assert.equal((await user.inject({ method: "DELETE", url: `/api/meetings/notes/${note.id}` })).statusCode, 200);
  assert.ok((await h.prisma.task.findUniqueOrThrow({ where: { id: proposal.id } })).deletedAt, "deleted with the meeting");
  const again = await importNote("Release slip", transcript);
  assert.equal(again.id, note.id, "the same meeting comes back");
  assert.equal((await h.prisma.task.findUniqueOrThrow({ where: { id: proposal.id } })).deletedAt, null, "with its proposed task");
});

test("a session returns its calendar event and imported transcript, however long ago the meeting was", async () => {
  const event = await h.prisma.artifact.create({ data: { userId: user.id, kind: "event", externalId: "evt-northwind-sync", title: "Northwind sync", ts: new Date(Date.now() - 20 * 86_400_000), metadata: { joinUrl: "https://meet.google.com/abc-defg-hij" } } });
  const transcript = await h.prisma.meetingNote.create({ data: { userId: user.id, title: "Northwind sync", answer: "", prompt: "", source: "connector", externalSource: "google-meet", externalId: "sync-1", eventArtifactId: event.id, occurredAt: event.ts, status: "ready" } });
  const session = await h.prisma.meetingSession.create({ data: { userId: user.id, title: "Northwind sync", artifactId: event.id, status: "ended", startedAt: event.ts } });
  const detail = (await user.inject({ method: "GET", url: `/api/meetings/sessions/${session.id}` })).json<{ event: { id: string; title: string; joinUrl: string | null } | null; transcriptNoteId: string | null }>();
  assert.deepEqual(detail.event && [detail.event.id, detail.event.title, detail.event.joinUrl], [event.id, "Northwind sync", "https://meet.google.com/abc-defg-hij"]);
  assert.equal(detail.transcriptNoteId, transcript.id);
  assert.equal((await user.inject({ method: "POST", url: `/api/meetings/sessions/${session.id}/end` })).json<{ session: { attachState: string } }>().session.attachState, "none", "no attach prompt");

  // Someone with a link to the notes never sees the owner's calendar event or its join link.
  const link = await user.inject({ method: "POST", url: "/api/links", payload: { kind: "meeting", resourceId: session.id, role: "view" } });
  assert.equal(link.statusCode, 201, link.body);
  const shared = await h.app.inject({ method: "GET", url: `/api/meetings/sessions/${session.id}`, headers: { "x-ensemble-link": link.json<{ link: { token: string } }>().link.token, "x-ensemble-visitor": "visitor-meeting-123" } });
  assert.equal(shared.statusCode, 200, shared.body);
  assert.deepEqual([shared.json<{ event: unknown }>().event, shared.json<{ transcriptNoteId: unknown }>().transcriptNoteId], [null, null]);
  assert.doesNotMatch(shared.body, /meet\.google\.com/);
});

test("speakers: stand-ins are never people, a guest mark is dropped, and a full name finds someone saved by first name", () => {
  for (const name of ["Unknown Speaker", "Guest 1", "Speaker 2", "Conference Room A", "Guest"]) assert.equal(placeholderName(name), true, name);
  for (const name of ["Mira Chen", "Priya Raman (Guest)", "Jonah"]) assert.equal(placeholderName(name), false, name);
  assert.equal(speakerName("Mira Chen (Guest)"), "Mira Chen");
  const people = [{ id: "p1", name: "Mira", email: null }, { id: "p2", name: "Jonah Adeyemi", email: null }];
  assert.equal(matchPerson("Mira Chen", people)?.id, "p1", "Mira Chen is the Mira already in People");
  assert.equal(matchPerson("Mira Chen (Guest)", people)?.id, "p1");
  assert.equal(matchPerson("Jonah", people)?.id, "p2");
  assert.equal(matchPerson("Mira Chen", [...people, { id: "p3", name: "Mira", email: "m@x.example" }]), null, "two people named Mira: no guess");
  assert.equal(matchPerson("Guest 1", [{ id: "junk", name: "Guest 1", email: null }]), null, "a stand-in an older import saved to People is still no one");
});

test("the recap adds what the notes do not say and never repeats them", () => {
  const recap = buildMeetingRecap({ title: "Planning", notes: "We decided to wait for the NTP note.", attendees: ["Priya"], decisions: ["Keep the window at 30 seconds"], openTasks: ["Send the deck"] });
  assert.equal(recap, "With Priya.\nDecisions: Keep the window at 30 seconds\nStill open: Send the deck");
  assert.equal(buildMeetingRecap({ title: "Planning", notes: "Notes only.", attendees: ["Priya"], decisions: [], openTasks: [] }), "", "nothing to add: no recap");
});

test("an editor of the space can add someone from the read to the meeting; a viewer cannot", async () => {
  const verified = async (name: string) => {
    const account = await h.asUser();
    await h.prisma.user.update({ where: { id: account.id }, data: { name, onboardingRole: "student", onboardingCompletedAt: new Date(), emailVerifiedAt: new Date() } });
    return account;
  };
  const owner = await verified("Mira Chen");
  const editor = await verified("Ben Ortiz");
  const viewer = await verified("Cara Diaz");
  for (const [member, role] of [[editor, "editor"], [viewer, "viewer"]] as const) {
    const added = await owner.inject({ method: "POST", url: `/api/sharing/spaces/${owner.id}/members`, payload: { personId: member.id, role } });
    assert.equal(added.statusCode, 201, added.body);
  }
  const note = await h.prisma.meetingNote.create({ data: { userId: owner.id, title: "Partner sync", answer: "", prompt: "", source: "connector", externalSource: "fathom", externalId: "partner-sync-1", occurredAt: new Date(), status: "ready" } });
  const inSpace = (member: typeof owner, name: string) =>
    h.app.inject({ method: "POST", url: `/api/meetings/notes/${note.id}/people`, payload: { name }, headers: { cookie: `${member.cookie}; ensemble_space=${owner.id}` } });
  assert.equal((await inSpace(viewer, "Dana Whitfield")).statusCode, 403, "a viewer only reads");
  const byEditor = await inSpace(editor, "Dana Whitfield");
  assert.equal(byEditor.statusCode, 200, byEditor.body);
  const person = byEditor.json<{ person: { id: string; name: string } }>().person;
  assert.equal(person.name, "Dana Whitfield");
  assert.ok((await h.prisma.meetingNote.findUniqueOrThrow({ where: { id: note.id } })).personIds.includes(person.id), "added to the owner's meeting");
});
