import assert from "node:assert/strict";
import test from "node:test";
import { assistantBody, assistantDraft, combinedRoutines, type AssistantRoutine } from "./assistant-routines";
import { draftProblems, newDraft } from "./routines";
import type { Routine } from "./types";

const assistant: AssistantRoutine = {
  id: "a1", title: "Morning brief", builtInKey: "morning-brief", instruction: "Prepare my day",
  cron: "15 9 * * 1,3,5", timezone: "Europe/London", when: "Monday, Wednesday and Friday at 09:15",
  status: "active", nextRunAt: null, lastRunAt: null, lastStatus: null, lastSummary: null, conversationId: null,
};

test("one list keeps each routine's identity and execution kind, even when ids overlap", () => {
  const node: Routine = { ...assistant, id: "a1", title: "Check deploy", nodeId: "n1", roomId: "r1", action: "prompt", template: null, trigger: "schedule", event: null, webhook: null, notify: "always", runs: [] };
  assert.deepEqual(combinedRoutines([node], [assistant]).map((entry) => [entry.kind, entry.routine.id]), [["node", "a1"], ["assistant", "a1"]]);
});

test("assistant drafts keep arbitrary schedules and use only the assistant API's fields", () => {
  const draft = assistantDraft(assistant);
  assert.equal(draft.schedule.preset, "custom");
  assert.deepEqual(assistantBody(draft), { title: assistant.title, instruction: assistant.instruction, cadence: { cron: assistant.cron } });
  assert.equal(draft.timezone, "Europe/London");
  assert.throws(() => assistantBody({ ...draft, schedule: { ...draft.schedule, cron: "" } }), /valid schedule/);
});

test("switching assignee preserves the draft but applies that executor's instruction limit", () => {
  const draft = { ...newDraft("assistant", "UTC"), title: "Review", instruction: "x".repeat(4001) };
  assert.deepEqual(draftProblems(draft, 100_000), {});
  assert.match(draftProblems({ ...draft, nodeId: "node-1" }).instruction ?? "", /4,000/);
});
