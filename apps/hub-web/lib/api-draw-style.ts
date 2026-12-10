import type { StyleProfile } from "@ensemble/drawing";
import { request } from "./api";

/** What learning from the person's notes last did (hub-api drawings/style-learning.ts). */
export type LearningSummary = { at: string; strokes: number; read: number; words: string[]; habits: string[] };
/** Learning's state: its last pass, a pass announced for `after`, and the glyph keys it added. */
export type LearningView = { last: LearningSummary | null; after: string | null; learned: string[] };

/** The account's drawing style profile (hub-api routes/drawing-style.ts): theirs in every space. */
export type DrawingStyleView = { profile: StyleProfile | null; version: number; glyphCount: number; updatedAt: string | null; learning?: LearningView };

export type LearnResult = { status: "off" | "nothing" | "noticed" | "waiting" | "stale" | "learned" };

export const DRAWING_STYLE_QUERY = ["drawing-style"] as const;

export const drawingStyleApi = {
  get: () => request<DrawingStyleView>("/api/drawings/style"),
  /** `version` is the one last read: a save over a newer copy is refused with 409. */
  save: (profile: StyleProfile, version: number) => request<DrawingStyleView>("/api/drawings/style", { method: "PUT", json: { profile, version } }),
  remove: () => request<void>("/api/drawings/style", { method: "DELETE" }),
  /** Learn now: a learning pass at once, from whatever the person wrote since the last. */
  learn: () => request<DrawingStyleView & { result: LearnResult }>("/api/drawings/style/learn", { method: "POST" }),
};
