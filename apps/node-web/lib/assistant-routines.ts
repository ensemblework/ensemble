import { api } from "./api";
import { cronSchedule, newDraft, scheduleCron, type RoutineDraft } from "./routines";
import type { Routine } from "./types";

export const ASSISTANT = "assistant";
export const ASSISTANT_ROUTINES_KEY = ["assistant-routines"] as const;

export type AssistantRoutine = {
  id: string;
  builtInKey: string | null;
  title: string;
  instruction: string;
  cron: string;
  timezone: string;
  when: string;
  status: "active" | "paused";
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: "running" | "ok" | "failed" | null;
  lastSummary: string | null;
  conversationId: string | null;
};
export type AssistantRoutines = { routines: AssistantRoutine[]; enabled: boolean; timezone: string };
export type RoutineEntry = { kind: "assistant"; routine: AssistantRoutine } | { kind: "node"; routine: Routine };

export function combinedRoutines(nodes: Routine[], assistant: AssistantRoutine[]): RoutineEntry[] {
  return [
    ...nodes.map((routine): RoutineEntry => ({ kind: "node", routine })),
    ...assistant.map((routine): RoutineEntry => ({ kind: "assistant", routine })),
  ].sort((a, b) => a.routine.title.localeCompare(b.routine.title) || a.routine.id.localeCompare(b.routine.id));
}

export function assistantDraft(routine: AssistantRoutine): RoutineDraft {
  return { ...newDraft(ASSISTANT, routine.timezone), title: routine.title, instruction: routine.instruction, schedule: cronSchedule(routine.cron) };
}

export function assistantBody(draft: RoutineDraft) {
  const cron = scheduleCron(draft.schedule);
  if (!cron) throw new Error("Choose a valid schedule.");
  return { title: draft.title.trim(), instruction: draft.instruction.trim(), cadence: { cron } };
}

const path = (id: string) => `/api/routines/${encodeURIComponent(id)}`;
export const assistantRoutines = {
  list: () => api<AssistantRoutines>("/api/routines"),
  create: (draft: RoutineDraft) => api<{ routine: AssistantRoutine }>("/api/routines", { body: assistantBody(draft) }),
  update: (routine: AssistantRoutine, draft: RoutineDraft) => api<{ routine: AssistantRoutine }>(path(routine.id), { method: "PATCH", body: { ...assistantBody(draft), _base: routine } }),
  status: (routine: AssistantRoutine, status: AssistantRoutine["status"]) => api<{ routine: AssistantRoutine }>(path(routine.id), { method: "PATCH", body: { status, _base: routine } }),
  run: (id: string) => api<{ routine: AssistantRoutine }>(`${path(id)}/run`, { body: {} }),
  remove: (id: string) => api<void>(path(id), { method: "DELETE" }),
};
