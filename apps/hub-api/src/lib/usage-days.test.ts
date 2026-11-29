import assert from "node:assert/strict";
import test from "node:test";
import { calendarDays, usageDays } from "./usage-days.js";

test("a call is counted on the person's own day, not the UTC one", () => {
  const at = new Date("2026-11-27T19:30:00Z");
  assert.equal(usageDays("Asia/Kolkata")(at), "2026-11-28", "01:00 in India is the next day");
  assert.equal(usageDays("America/Los_Angeles")(at), "2026-11-27");
  assert.equal(usageDays(undefined)(at), "2026-11-27");
  assert.equal(usageDays("Not/AZone")(at), "2026-11-27", "an unknown zone falls back to UTC");
});

test("the window is calendar days, across a month end and a clock change", () => {
  assert.deepEqual(calendarDays("2026-12-02", 4), ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
  assert.deepEqual(calendarDays("2026-03-09", 3), ["2026-03-07", "2026-03-08", "2026-03-09"]);
  assert.equal(calendarDays("2026-11-28", 90).length, 90);
});
