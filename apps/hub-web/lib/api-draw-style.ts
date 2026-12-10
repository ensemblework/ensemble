import type { StyleProfile } from "@ensemble/drawing";
import { request } from "./api";

/** What learning from the person's notes last did (hub-api drawings/style-learning.ts). */
export type LearningSummary = { at: string; strokes: number; read: number; words: string[]; habits: string[] };
/** The last pass, whatever it came to: `retry` when no model could read the handwriting (`why`). */
export type LearningAttempt = { at: string; status: "learned" | "nothing" | "retry"; why?: string };
/** Learning's state: its last pass that learned, one announced for `after`, the glyph keys it added and the person has not taught since, the last attempt, and whether a pass is running. */
/** The last pass over the diagrams the person made: when, how many it read, and the habits it changed. */
export type DiagramLearning = { at: string; read: number; changed: string[] };
export type LearningView = {
  last: LearningSummary | null;
  after: string | null;
  learned: string[];
  attempt: LearningAttempt | null;
  running: boolean;
  diagrams?: DiagramLearning | null;
};

/** The account's drawing style profile (hub-api routes/drawing-style.ts): theirs in every space. */
export type DrawingStyleView = { profile: StyleProfile | null; version: number; glyphCount: number; updatedAt: string | null; learning?: LearningView };



export const DRAWING_STYLE_QUERY = ["drawing-style"] as const;

export const drawingStyleApi = {
  get: () => request<DrawingStyleView>("/api/drawings/style"),
  /** `version` is the one last read: a save over a newer copy is refused with 409. */
  save: (profile: StyleProfile, version: number) => request<DrawingStyleView>("/api/drawings/style", { method: "PUT", json: { profile, version } }),
  remove: () => request<void>("/api/drawings/style", { method: "DELETE" }),
  /** Learn now: a learning pass from whatever the person wrote since the last, in the background (`learning.running`). */
  learn: () => request<DrawingStyleView & { startedAt: string }>("/api/drawings/style/learn", { method: "POST" }),
};
