import { API, ApiError, get, patch, post, request } from "./api";
import { toBase64 } from "./api-files";
import type { LiveApi, LivePerson, WatchAnswer } from "@/components/whiteboard/live";

/** Whiteboards (hub-api routes/whiteboards.ts). Their elements go through lib/api-draw.ts as kind `whiteboard`. */

export type WhiteboardPerson = { id: string; name: string };

export type Whiteboard = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  createdBy: WhiteboardPerson | null;
  updatedBy: WhiteboardPerson | null;
  pageId: string | null;
  seq: number;
  elementCount: number;
  /** The page seq the stored thumbnail shows, or null when there is none yet. */
  thumbnailSeq: number | null;
  /** The shared background colour, or null for white. */
  background: string | null;
  /** Who is on the board now (the list's answer only). */
  live?: LivePerson[];
};

export const WHITEBOARD_QUERY = {
  list: (archived: boolean) => ["whiteboards", archived ? "archived" : "active"] as const,
  one: (id: string) => ["whiteboard", id] as const,
  thumbnail: (id: string, seq: number | null) => ["whiteboard-thumbnail", id, seq] as const,
  image: (id: string, fileId: string) => ["whiteboard-image", id, fileId] as const,
};

const encode = encodeURIComponent;
const base = (id: string) => `/api/whiteboards/${encode(id)}`;

async function bytes(path: string): Promise<Blob> {
  const response = await fetch(`${API}${path}`, { credentials: "include" });
  if (!response.ok) {
    let message = `Could not load the picture (${response.status}).`;
    try {
      message = ((await response.json()) as { error?: string }).error ?? message;
    } catch {
      // Not JSON; keep the status message.
    }
    throw new ApiError(message, response.status);
  }
  return response.blob();
}

export const whiteboardsApi = {
  list: (archived = false) => get<{ whiteboards: Whiteboard[] }>(`/api/whiteboards${archived ? "?archived=1" : ""}`),
  one: (id: string) => get<{ whiteboard: Whiteboard }>(base(id)),
  create: (title?: string) => post<{ whiteboard: Whiteboard }>("/api/whiteboards", title ? { title } : {}),
  update: (id: string, change: { title?: string; archived?: boolean; background?: string | null }) => patch<{ whiteboard: Whiteboard }>(base(id), change),
  thumbnail: (id: string) => bytes(`${base(id)}/thumbnail`),
  saveThumbnail: async (id: string, seq: number, picture: Blob) =>
    request<{ thumbnailSeq: number; stored: boolean }>(`${base(id)}/thumbnail`, { method: "PUT", json: { seq, data: toBase64(new Uint8Array(await picture.arrayBuffer())) } }),
  /** Stores an inserted picture under its id, the SHA-256 of its bytes. */
  saveImage: (id: string, fileId: string, data: Uint8Array) =>
    request<{ fileId: string; mimeType: string }>(`${base(id)}/files/${encode(fileId)}`, { method: "PUT", json: { data: toBase64(data) }, surviveNavigation: true }),
  image: (id: string, fileId: string) => bytes(`${base(id)}/files/${encode(fileId)}`),
  /**
   * Live collaboration for one board, all through the Hub's origin (it carries the session cookie wherever the
   * API runs). Pointer and stroke frames are fire-and-forget: a 401 stops them (`BoardLive`), never sends the
   * person to sign in.
   */
  live: (id: string): LiveApi => ({
    watch: (body, options = {}) => request<WatchAnswer>(`${base(id)}/watch`, { method: "POST", json: body, keepalive: options.keepalive, surviveNavigation: true }),
    pointer: (body) => request(`${base(id)}/pointer`, { method: "POST", json: body, noSignInRedirect: true }),
    live: (body) => request(`${base(id)}/live`, { method: "POST", json: body, noSignInRedirect: true }),
  }),
};
