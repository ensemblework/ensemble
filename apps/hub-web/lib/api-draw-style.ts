import type { StyleProfile } from "@ensemble/drawing";
import { request } from "./api";

/** The account's drawing style profile (hub-api routes/drawing-style.ts): theirs in every space. */
export type DrawingStyleView = { profile: StyleProfile | null; version: number; glyphCount: number; updatedAt: string | null };

export const DRAWING_STYLE_QUERY = ["drawing-style"] as const;

export const drawingStyleApi = {
  get: () => request<DrawingStyleView>("/api/drawings/style"),
  /** `version` is the one last read: a save over a newer copy is refused with 409. */
  save: (profile: StyleProfile, version: number) => request<DrawingStyleView>("/api/drawings/style", { method: "PUT", json: { profile, version } }),
  remove: () => request<void>("/api/drawings/style", { method: "DELETE" }),
};
