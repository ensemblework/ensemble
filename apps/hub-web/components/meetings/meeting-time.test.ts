import assert from "node:assert/strict";
import test from "node:test";
import { dueDayLabel, meetingWhen, newMeetingTitle, newestFirst } from "./meeting-time.js";

const zone = "Asia/Kolkata";
const at = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2026, 9, day, hour - 5, minute - 30));
const now = at(16, 15);
const india = { now, zone, locale: "en-IN" };

test("a meeting card says the day and the time the meeting started, in the zone Settings names", () => {
  assert.equal(meetingWhen(at(16, 14, 30), india), "Today, 2:30 pm");
  assert.equal(meetingWhen(at(15, 9, 5), india), "Yesterday, 9:05 am");
  assert.equal(meetingWhen(at(17, 9, 0), india), "Tomorrow, 9:00 am");
  assert.equal(meetingWhen(at(12, 16, 0), india), "Mon, 12 Oct, 4:00 pm");
  assert.equal(meetingWhen(new Date(Date.UTC(2026, 8, 3, 5, 30)), india), "3 Sept, 11:00 am");
  assert.equal(meetingWhen(new Date(Date.UTC(2025, 8, 3, 5, 30)), india), "3 Sept 2025, 11:00 am");
  assert.equal(meetingWhen("not a date", india), "No date");
});

test("the person's locale and zone decide the words and the day, not a fixed Indian English format", () => {
  assert.equal(meetingWhen(at(16, 14, 30), { now, zone, locale: "en-US" }), "Today, 2:30 PM");
  // 1:30 am in India on the 16th is still the 15th in Los Angeles.
  const late = new Date(Date.UTC(2026, 9, 15, 20, 0));
  assert.equal(meetingWhen(late, { now: new Date(Date.UTC(2026, 9, 16, 1, 0)), zone: "Asia/Kolkata", locale: "en-US" }), "Today, 1:30 AM");
  assert.equal(meetingWhen(late, { now: new Date(Date.UTC(2026, 9, 16, 1, 0)), zone: "America/Los_Angeles", locale: "en-US" }), "Today, 1:00 PM");
});

test("a due day is the same day everywhere", () => {
  assert.equal(dueDayLabel("2026-12-04", "en-US"), "Dec 4");
  assert.equal(dueDayLabel("2026-12-04T00:00:00.000Z", "en-GB"), "4 Dec");
});

test("new notes are titled with when they started, so two notes on one day differ", () => {
  assert.equal(newMeetingTitle(at(16, 14, 30), zone, "en-IN"), "Meeting notes · 16 Oct, 2:30 pm");
  assert.notEqual(newMeetingTitle(at(16, 9, 0), zone, "en-IN"), newMeetingTitle(at(16, 14, 30), zone, "en-IN"));
});

test("the library lists the newest meeting first", () => {
  const rows = [
    { id: "a", startedAt: "2026-10-14T09:00:00.000Z" },
    { id: "b", startedAt: "2026-10-16T08:30:00.000Z" },
    { id: "c", startedAt: "2026-10-16T08:00:00.000Z" },
  ];
  assert.deepEqual(newestFirst(rows).map((row) => row.id), ["b", "c", "a"]);
});
