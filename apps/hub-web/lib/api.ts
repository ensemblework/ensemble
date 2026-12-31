import { windowClient } from "./window-client";
import { browserTimeZone } from "./time-zones";
import type { SecretAnswer, SecretTarget } from "./node-secret";
import type { McpOAuthConnections, McpOAuthConsent, McpOAuthDecision, ProductLimits, SkillKind, SkillSource, SkillUpstream, ToolCatalog } from "@ensemble/shared-types";
import type { LoginAnswer, LoginTarget } from "./node-login";
import type { IdeTheme, ThemeDirectoryExtension } from "@ensemble/ide-theme";
import { emptyWorkspace, type AgentApp, type AssistantRef, type CodeEngine, type ContextTier, type IncludedUsage, type ModelMeta, type PageDocument, type PageMention, type Settings, type SubscriptionAgent, type SubscriptionProvider, type TaskPageContent, type UsageChange, type UsageKind, type UsageWindow } from "@ensemble/shared-types";
import type { LayoutDocument } from "@ensemble/shared-types/widgets";

import { bindClient, currentExternalSignal, isRequestCancelled, RequestCancelledError, trackRequest, isPageUnloading } from "./fetch-cancel";
import { liveClientId } from "./events";
import { resolveHubApi } from "./hub-origin";
import type { ApplyFailure } from "./assistant-apply";
import type { CollabBatch, CollabJoin, CollabSend } from "@/components/editor/collab";
import { MODULE_DENIED } from "@ensemble/shared-types/modules";
import type { BoardLabelList, BoardLabelRecord, BoardPage, CreatePageBoard, DirectoryPage, LabelColor, PageBoardRecord, PatchPageBoard } from "@ensemble/shared-types";
import type { AgentRoleInput, AgentRolePatch, AgentRoleRecord, TeamChoice, ThreadSkills } from "@ensemble/shared-types";
import { placeHeaders, PLACE_BLOCKED_EVENT } from "./active-place";
import { chooseSave } from "./save-conflict";
import { mergeSaveObject, saveObject, type SaveConflict, type SaveObject } from "@ensemble/shared-types/save-merge";

/** Direct hub-api origin. SSE uses this so the stream is not buffered by the Next rewrite. */
export const HUB_API = resolveHubApi({
  NEXT_PUBLIC_HUB_API: process.env.NEXT_PUBLIC_HUB_API,
  NODE_ENV: process.env.NODE_ENV,
});
/**
 * Browser calls are same-origin (`/api/...`). next.config rewrites them to hub-api,
 * which drops the CORS preflight on mutations. The server (there is almost no SSR
 * fetching) still talks to hub-api directly.
 */
export const API = typeof window === "undefined" ? HUB_API : "";
let knownSettings: Settings | null = null;
const knownRecords = new Map<string, SaveObject>();
const recordCollection = /^\/api\/(tasks|people|projects|repos|meetings\/sessions|deliverables|skills|roles|plots|routines|comments)(?:\/([a-zA-Z0-9-]+))?$/;
const preferencePath = (key: string) => `/api/preferences/${encodeURIComponent(key)}`;
/** The largest body sent with `keepalive`, under the browsers' 64 KB limit with room for another small one. */
export const KEEPALIVE_BYTES = 48_000;
/** Request order, so a list read that started before a save finished cannot put the older copy back as the save base. */
let requestClock = 0;
const writtenAt = new Map<string, number>();
/** One write per path at a time: the next one is sent with the version the last one saved. */
const writes = new Map<string, Promise<unknown>>();

function serialWrite<T>(path: string, send: () => Promise<T>): Promise<T> {
  const result = (writes.get(path) ?? Promise.resolve()).then(send, send);
  const settled = result.then(() => undefined, () => undefined);
  writes.set(path, settled);
  void settled.then(() => { if (writes.get(path) === settled) writes.delete(path); });
  return result;
}

function rememberRecords(path: string, answer: unknown, startedAt = Number.POSITIVE_INFINITY): void {
  if (typeof window === "undefined") return;
  if (path.startsWith("/api/plots/workspace") && saveObject(answer) && saveObject(answer.workspace) && typeof answer.workspace.id === "string") {
    knownRecords.set(`/api/plots/${answer.workspace.id}`, answer.workspace);
  }
  if (/^\/api\/pages\/[^/]+\/[^/]+\/comments$/.test(path) && saveObject(answer) && Array.isArray(answer.comments)) {
    for (const row of answer.comments) {
      if (saveObject(row) && typeof row.id === "string") knownRecords.set(`/api/comments/${row.id}`, row);
    }
  }
  if (path === "/api/preferences" && saveObject(answer) && Array.isArray(answer.preferences)) {
    for (const row of answer.preferences) {
      if (!saveObject(row) || typeof row.key !== "string") continue;
      const at = preferencePath(row.key);
      if ((writtenAt.get(at) ?? -1) < startedAt) knownRecords.set(at, { value: row.value });
    }
  }
  if (path.startsWith("/api/preferences/") && saveObject(answer) && saveObject(answer.preference) && typeof answer.preference.key === "string") {
    knownRecords.set(preferencePath(answer.preference.key), { value: answer.preference.value });
  }
  const match = recordCollection.exec(path.split("?")[0]!);
  if (!match || !saveObject(answer)) return;
  // A list without bodies (`/api/skills?view=list`) is no save base for a body.
  if (/[?&]view=list(?:&|$)/.test(path)) return;
  const root = `/api/${match[1]}`;
  const remember = (record: unknown) => {
    if (saveObject(record) && typeof record.id === "string") knownRecords.set(`${root}/${record.id}`, record);
  };
  remember(answer);
  for (const key of ["task", "person", "project", "repo", "session", "deliverable", "skill", "role", "plot", "routine", "comment"]) remember(answer[key]);
  for (const key of ["tasks", "people", "projects", "repos", "sessions", "deliverables", "skills", "roles", "plots", "routines", "comments"]) {
    const records = answer[key];
    if (Array.isArray(records)) records.forEach(remember);
  }
  if (knownRecords.size > 500) knownRecords.delete(knownRecords.keys().next().value!);
}

/** Shown instead of the API's bare refusal for a feature the space's template leaves out. */
export const MODULE_OFF_MESSAGE = "That feature is off in this space. Turn it on in Settings → Account → Features.";

export class ApiError extends Error {
  /** The request reached a feature that is off in this space (the API's 404 `MODULE_DENIED`). */
  readonly moduleOff: boolean;

  constructor(
    message: string,
    public readonly status: number,
    /** The API's machine-readable reason, when it gave one (`HOST_ACCESS_DENIED`, `EMAIL_UNVERIFIED`…). */
    public readonly code: string | null = null,
    /** The refusal's JSON body, for answers that carry more than a message (a live page's missed steps). */
    public readonly data: unknown = null,
  ) {
    const off = status === 404 && message === MODULE_DENIED;
    super(off ? MODULE_OFF_MESSAGE : readableApiError(message, status));
    this.moduleOff = off;
    if (!code && upstreamUnavailable(status, message)) this.code = "SERVICE_UNAVAILABLE";
  }
}

/** True when the API refused because the route needs this server's own folders (Ensemble on the web, not the operator). */
export const hostOnly = (error: unknown) => error instanceof ApiError && error.status === 403 && error.code === "HOST_ACCESS_DENIED";

function errorCode(text: string): string | null {
  try {
    const body = JSON.parse(text) as { code?: unknown };
    return typeof body.code === "string" ? body.code : null;
  } catch {
    return null;
  }
}

function errorBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const OFFLINE = "Ensemble can't reach its server right now.";

/** Proxy documents and runtime stacks belong in diagnostics, not visible error copy. */
function errorDocument(text: string): boolean {
  return /<\/?(?:html|head|body|script|style|title|meta|!doctype)(?:\s|>)/i.test(text)
    || /<(?:div|section|span|link)\b[^>]*(?:class|id|href)=/i.test(text)
    || /^\s*Traceback \(most recent call last\)/.test(text)
    || /\n\s+at (?:async |new )?[\w.$]+.*\(?[^\n]*:\d+:\d+/.test(text);
}

function upstreamUnavailable(status: number, text: string): boolean {
  return [502, 503, 504].includes(status) || (status >= 520 && status <= 530)
    || /cloudflare[\s\S]{0,80}(?:tunnel|gateway)|error code:\s*1033/i.test(text);
}

/** A short fallback for an HTTP refusal whose body is not safe to display. */
export function readableApiError(message: string, status = 500): string {
  if ((status >= 520 && status <= 530) || /cloudflare[\s\S]{0,80}(?:tunnel|gateway)|error code:\s*1033/i.test(message)) return OFFLINE;
  if (!errorDocument(message) && !/^\s*[\[{]/.test(message)) return message.replace(/\bGitHub Copilot\b/g, "Copilot");
  if (upstreamUnavailable(status, message)) return OFFLINE;
  if (status === 401) return "Your session has expired. Sign in again.";
  if (status === 403) return "You don’t have access to this item.";
  if (status === 404) return "This item could not be found.";
  if (status === 408) return "The request took too long. Try again.";
  if (status === 413) return "This file is too large to upload.";
  if (status === 429) return "Too many requests. Wait a moment, then try again.";
  return "Ensemble couldn’t complete the request. Try again.";
}

/** Reads an API or upstream error body without exposing a proxy’s HTML. */
export function responseErrorMessage(text: string, status: number, fallback?: string): string {
  const message = serverErrorMessage(text) ?? text.trim();
  return readableApiError(message || fallback || "Ensemble couldn’t complete the request. Try again.", status);
}

/** The request never got an answer from hub-api (no network, or the proxy could not connect). A 500 is not this. */
export function isUnreachable(error: unknown): boolean {
  return error instanceof ApiError && error.message === OFFLINE;
}

/** A JSON error body the server meant the person to read. */
function serverErrorMessage(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const body = JSON.parse(trimmed) as { error?: unknown; message?: unknown; detail?: unknown };
    for (const candidate of [body.error, body.message, body.detail]) {
      if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * The rewrite proxy answers `500 Internal Server Error` when hub-api refuses
 * the connection. That is offline, same as a thrown fetch or a bare 502–504.
 */
function unreachable(status: number, text: string): boolean {
  if (status === 502 || status === 503 || status === 504) return true;
  const trimmed = text.trim();
  return trimmed === "Internal Server Error" || /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up/i.test(trimmed);
}

/**
 * While a single shared item is open (/shared/[id]), every request names that share. The
 * server then answers as if you were in the owner's space, limited to that item.
 */
let openShare: string | null = null;
export const SHARE_HEADER = "x-ensemble-share";
/** A public link (/p/[token]): every request names it, with this tab's visitor id. */
let openLink: string | null = null;
export const LINK_HEADER = "x-ensemble-link";
export const VISITOR_HEADER = "x-ensemble-visitor";
export function setOpenLink(token: string | null): void {
  openLink = token;
}
export function currentLink(): string | null {
  return openLink;
}
/** On one shared item or a public link: nothing else of the owner's space is reachable. */
export function inItemView(): boolean {
  return Boolean(openShare || openLink);
}
/** Like withShare, for a public link. */
export function withLink<T>(token: string | null, fn: () => T): T {
  const before = openLink;
  openLink = token;
  try {
    return fn();
  } finally {
    openLink = before;
  }
}
let visitor: string | null = null;
/** A random id this browser keeps, so a visitor keeps the same creature name across reloads. */
function visitorId(): string {
  if (visitor) return visitor;
  try {
    visitor = localStorage.getItem("ensemble.visitor");
    if (!visitor || !/^[A-Za-z0-9-]{8,64}$/.test(visitor)) {
      visitor = crypto.randomUUID();
      localStorage.setItem("ensemble.visitor", visitor);
    }
  } catch {
    visitor = Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
  return visitor;
}
/** Dispatched on `window` when the open share or public link turns out to be gone (a save or a ticket refused). */
export const SHARE_GONE_EVENT = "ensemble:share-gone";
/** Dispatched on `window` just before a refused session sends the tab to sign in, so open pages can keep unsent typing. */
export const SIGNED_OUT_EVENT = "ensemble:signed-out";
export const SAVE_CHOSEN_EVENT = "ensemble:save-chosen";
export function setOpenShare(id: string | null): void {
  openShare = id;
}
export function currentShare(): string | null {
  return openShare;
}

/** The share or public-link headers for requests made outside `request`, such as raw byte downloads. */
export function itemViewHeaders(): Record<string, string> {
  return {
    ...placeHeaders(),
    ...(openShare ? { [SHARE_HEADER]: openShare } : {}),
    ...(openLink ? { [LINK_HEADER]: openLink, [VISITOR_HEADER]: visitorId() } : {}),
  };
}

/**
 * Runs `fn` with the share header fixed to `share`. Requests read the header synchronously,
 * so a save made while a page unmounts goes where the page was opened, whichever page is
 * mounting at the same moment.
 */
export function withShare<T>(share: string | null, fn: () => T): T {
  const before = openShare;
  openShare = share;
  try {
    return fn();
  } finally {
    openShare = before;
  }
}

/** The browser's zone on every request (`X-Time-Zone`): the API does that request's day maths in it. */
function zoneHeader(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const zone = browserTimeZone();
  return zone ? { "X-Time-Zone": zone } : {};
}

export async function request<T>(
  path: string,
  init?: RequestInit & {
    json?: unknown;
    surviveNavigation?: boolean;
    direct?: boolean;
    base?: SaveObject;
    /** A fire-and-forget request (a whiteboard's pointer and stroke frames): a 401 is only an error, never a trip to sign in. */
    noSignInRedirect?: boolean;
  },
): Promise<T> {
  const { json, base, signal: explicit, surviveNavigation, direct, noSignInRedirect, ...rest } = init ?? {};
  const startedAt = ++requestClock;
  const external = explicit ?? currentExternalSignal();
  const tracked = trackRequest(external, path, surviveNavigation);
  let response: Response;
  const body = json === undefined ? rest.body : JSON.stringify(base && saveObject(json) ? { ...json, _base: base } : json);
  // Browsers refuse a keepalive body over 64 KB (all such requests in flight together): a bigger one goes as a normal request.
  const keepalive = Boolean(rest.keepalive) && typeof body === "string" && new Blob([body]).size <= KEEPALIVE_BYTES;
  try {
    response = await fetch(`${direct ? HUB_API : API}${path}`, {
      ...rest,
      keepalive,
      signal: tracked.signal,
      body,
      headers: {
        ...placeHeaders(),
        ...zoneHeader(),
        ...(json !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(openShare ? { [SHARE_HEADER]: openShare } : {}),
        ...(openLink ? { [LINK_HEADER]: openLink, [VISITOR_HEADER]: visitorId() } : {}),
        ...(rest.headers ?? {}),
      },
      credentials: "include",
      cache: "no-store",
    });
  } catch (error) {
    if (isRequestCancelled(error, { signal: tracked.signal, unloading: isPageUnloading() })) {
      throw new RequestCancelledError();
    }
    throw new ApiError(OFFLINE, 0);
  } finally {
    tracked.close();
  }
  // On a public link there is no account to sign in to: a 401 means the link stopped working.
  if (response.status === 401 && typeof window !== "undefined" && !path.startsWith("/api/auth/") && !openLink && !noSignInRedirect) {
    const here = window.location.pathname;
    if (!["/login", "/signup"].includes(here)) {
      window.dispatchEvent(new CustomEvent(SIGNED_OUT_EVENT));
      window.location.href = `/login?next=${encodeURIComponent(here + window.location.search)}`;
    }
  }
  if (!response.ok) {
    const text = await response.text();
    const data = errorBody(text);
    const code = errorCode(text);
    if (response.status === 409 && code === "SAVE_CONFLICT" && base && saveObject(data) && Array.isArray(data.conflicts)) {
      const choice = await chooseSave(data as SaveConflict);
      if (choice) {
        const fields = saveObject(json) ? Object.keys(json) : Object.keys(choice.patch);
        const payload = Object.fromEntries(fields.map((key) => {
          const saved = choice.base[key];
          const changed = choice.patch[key];
          return [key, Object.hasOwn(choice.patch, key)
            ? saveObject(saved) && saveObject(changed) ? mergeSaveObject(saved, changed) : changed
            : Object.hasOwn(choice.base, key) ? saved : saveObject(json) ? json[key] : undefined];
        }));
        const result = await request<T>(path, { ...init, json: payload, base: choice.base });
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(SAVE_CHOSEN_EVENT, { detail: { path } }));
        return result;
      }
      throw new ApiError("Your changes are still unsaved. Retry when you are ready to choose.", 409, code, data);
    }
    if (typeof window !== "undefined" && code?.startsWith("PLACE_") && !path.startsWith("/api/auth/places")) {
      window.dispatchEvent(new CustomEvent(PLACE_BLOCKED_EVENT, { detail: data }));
    }
    const message = serverErrorMessage(text);
    if (message) throw new ApiError(message, response.status, code, data);
    if (unreachable(response.status, text)) throw new ApiError(OFFLINE, response.status);
    throw new ApiError(responseErrorMessage(text, response.status, response.statusText), response.status, code, data);
  }
  const method = (rest.method ?? "GET").toUpperCase();
  if (method !== "GET" && path.startsWith("/api/preferences/")) writtenAt.set(path, ++requestClock);
  if (method === "DELETE") knownRecords.delete(path);
  if (response.status === 204) return undefined as T;
  let result: unknown;
  try {
    result = await response.json();
  } catch (error) {
    if (isRequestCancelled(error)) throw new RequestCancelledError();
    throw new ApiError("Ensemble received an unreadable response. Try again.", response.status, "INVALID_RESPONSE");
  }
  rememberRecords(path, result, startedAt);
  return result as T;
}

export const get = <T>(path: string) => request<T>(path);
export const post = <T>(path: string, json?: unknown) => request<T>(path, { method: "POST", json: json ?? {} });
export const patch = <T>(path: string, json: unknown, base?: SaveObject) => request<T>(path, { method: "PATCH", json, base: base ?? knownRecords.get(path) });
export const put = <T>(path: string, json: unknown, base?: SaveObject) => serialWrite(path, () => request<T>(path, { method: "PUT", json, base: base ?? knownRecords.get(path) }));
export const del = <T>(path: string, json?: unknown) => request<T>(path, json === undefined ? { method: "DELETE" } : { method: "DELETE", json });

const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
};

// ── records ─────────────────────────────────────────────────────────────────

export type Priority = "critical" | "p0" | "p1" | "p2";
export type TaskStatus = "proposed" | "todo" | "in_progress" | "waiting_approval" | "blocked" | "done" | "dropped";
export type Owner = "me" | "agent" | "unassigned" | "node";

/** The node or crew a task with owner "node" is with, by its public fields (a crew's title only for its own person). */
export type NodeAssignee = { kind: "node" | "crew"; id: string; name: string; handle: string | null; accountId: string };

/** The person's own Ensemble Node nodes and crews a task's owner field offers (GET /api/node/assignable). */
/** A node's face as Ensemble Node draws it. Any part may be missing on an older node: the face falls back to the default. */
export type NodeLook = { shape?: string; color?: string; eyes?: string };
/** A node's work on a task under way (hub-api node/task-assignment.ts `taskNodeWork`). */
export type NodeTaskWork = { node: { id: string; name: string; slug: string }; doing: "thinking" | "plan" | "session" };
/** The Hub's Nodes shelf item (hub-api node/shelf.ts): the account's top three nodes, Node's website, what waits and who works. */
export type NodeShelf = {
  nodeUrl: string | null;
  nodes: Array<{ id: string; name: string; avatar?: NodeLook | null; paused: boolean }>;
  total: number;
  needsYou: number;
  working: number;
};
/** The node behind a row of the top bar's activity, and the chat it opens in the Nodes tab. */
/** One of my conversations in Ensemble Node (`GET /api/node/chats`): a node's direct chat carries its face. */
export type NodeChat = { roomId: string; kind: "dm" | "crew" | "room"; title: string; lastMessageAt: string | null; node: { id: string; slug: string; name: string; avatar?: NodeLook | null; paused: boolean } | null };
/** `requests`: the rooms of room requests to or from me still open, by request id. */
export type NodeChats = { chats: NodeChat[]; requests: Array<{ id: string; roomId: string }> };
export type ActivityNode = { id: string; name: string; avatar?: NodeLook | null; paused?: boolean };
/** The node behind a run in Runs (hub-api node/shelf.ts `nodeJobs`), and its chat in the Nodes tab (`/nodes/r/<room>`). */
export type RunNode = { node: ActivityNode; href: string };
/** A node that manages an agent session, as the Agents tab shows it (hub-api node/agents-tab.ts). */
export type AgentsTabNode = {
  node: ActivityNode & { slug: string };
  /** The chat in the Nodes tab: the room of the node's latest run in the session, else the node's own chat. */
  href: string;
  /** The node's own chat ("dm"), or the crew ("crew") whose plan step the session works on. */
  room: { id: string; kind: string; title: string } | null;
};
/** A session a node manages that is not an Agents-tab thread: a row of the Agents tab's Nodes group. */
export type NodeSessionRow = AgentsTabNode & {
  id: string;
  title: string;
  agent: string;
  agentName: string;
  model: string | null;
  status: "working" | "waiting" | "queued" | "idle";
  lastStatus: string;
  computer: string | null;
  deviceId: string | null;
  folder: string;
  summary: string;
  runs: number;
  lastActiveAt: string;
};
/** `GET /api/node/agents-tab`: the nodes' own sessions, and the Agents-tab threads (by id) a node manages. */
export type AgentsTabNodes = { sessions: NodeSessionRow[]; threads: Record<string, AgentsTabNode & { sessionId: string }> };
/** A turn of a node's session (`GET /api/node/sessions/:id`), newest first. */
export type NodeSessionRun = { jobId: string; title: string; prompt: string | null; status: string; summary: string | null; error: string | null; createdAt: string; finishedAt: string | null };
export type NodeAssignable = {
  nodes: Array<{ id: string; slug: string; name: string; role: string; avatar?: NodeLook | null; paused?: boolean }>;
  crews: Array<{ roomId: string; title: string; lead: { id: string; slug: string; name: string } | null; members: number }>;
};
export type Complexity = "easy" | "medium" | "high" | "max";

/** An earlier code run Assign can continue: `folder` is its path here, or its shared folder's label on a computer. */
export type EarlierRun = { jobId: string; taskId?: string; title: string; status: string; folder: string; repoUrl?: string | null; branch: string; createdAt: string; sessionDeleted?: boolean };

export type TaskRecord = {
  id: string;
  title: string;
  description: string;
  notes: string;
  owner: Owner;
  status: TaskStatus;
  priority: Priority;
  complexity: Complexity;
  due: string | null;
  boardOrder: number;
  todayFocus: "auto" | "keep" | "hidden";
  sourceKind: string;
  sourceRef: string;
  sourceUrl: string | null;
  excerpt: string | null;
  projectId: string | null;
  repoId: string | null;
  deliverableId: string | null;
  people: string[];
  /** In a shared space: which person a "me" task is with. Null: the space's owner. */
  assigneeAccountId?: string | null;
  /** Owner "node": the node, or the crew (its room), the task is with, and its name. */
  assigneeNodeId?: string | null;
  assigneeRoomId?: string | null;
  nodeAssignee?: NodeAssignee | null;
  /** Free-form tags; imports bring labels, tags and multi-selects here. */
  labels?: string[];
  /** Set on action items a meeting-notes connector proposed. */
  meetingNoteId?: string | null;
  skillIds: string[];
  snoozedUntil: string | null;
  rationale: string | null;
  taskType: string | null;
  measure?: number | null;
  createdBy: "agent" | "me" | "system";
  /** "@node for person": who a node made this for, and which node (null when a person made it themselves). */
  createdByAccountId?: string | null;
  createdByNodeId?: string | null;
  /** A work request from someone in an Ensemble Node room, proposed to the assignee (docs/35 §12.11). */
  peerRequestId?: string | null;
  requestedByAccountId?: string | null;
  requestedByNodeId?: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** The file a page was converted from. */
export type PageSourceFile = NonNullable<TaskPageContent["sourceFile"]>;

export type ProjectDetail = {
  id: string;
  name: string;
  summary: string;
  notes: string;
  status: "active" | "done";
  /** `role`: their role on this project. */
  people: Array<{ person: { id: string; name: string; email: string | null }; role?: string | null; addedBy?: string }>;
  repoLinks: Array<{ repo: { id: string; fullName: string; url: string | null } }>;
  deliverables: Array<{ id: string; title: string; status: string; due: string | null }>;
  tasks: Array<{ id: string; title: string; status: TaskStatus; priority: Priority }>;
  meetingNotes: Array<{ id: string; title: string; askedAt: string }>;
  /** Meeting notes written in Ensemble and linked to this project. */
  meetingSessions?: Array<{ id: string; title: string; startedAt: string; status: string }>;
  /** The project page body; null until it is first edited (then `notes` seeds it). */
  content?: PageDocument | null;
};

const collabPath = (kind: "page" | "task", id: string) => (kind === "page" ? `/api/pages/${id}/collab` : `/api/tasks/${id}/page/collab`);

export type PageRecord = {
  taskId: string;
  revision: number;
  content: PageDocument | null;
  notes: string;
  notesChangedExternally: boolean;
  updatedAt: string | null;
  sourceFile?: PageSourceFile | null;
};

export type StandalonePageSummary = {
  parentId?: string | null;
  /** Set when the page nests inside a task's page. */
  parentTaskId?: string | null;
  id: string;
  title: string;
  updatedAt: string;
  createdAt?: string;
  /** Set on search results: the page's words around the match. */
  snippet?: string;
};

export type StandalonePageRecord = {
  parentId?: string | null;
  parentTaskId?: string | null;
  /** The pages it sits inside, from the top down (a task's page goes by the task's title). */
  ancestors?: Array<{ id: string; title: string; taskId: string | null }>;
  id: string;
  title: string;
  taskId: null;
  revision: number;
  content: PageDocument | null;
  notes: string;
  updatedAt: string | null;
  sourceFile?: PageSourceFile | null;
  /** Names from its board's labels (the Ensemble board's when it is on no board). */
  labels?: string[];
};

/**
 * The session a Needs me request comes from (hub-api `node/needs-me.ts`): its agent, folder and computer,
 * its task, and the Ensemble Node node that follows it, if one does (with where its run card is on Node).
 * A node's own question about the computer has the node (`url` opens its card), the computer and, about a
 * folder, that folder.
 */
export type SessionOrigin = {
  agent: string | null;
  folder: string | null;
  computer: string | null;
  task: { id: string; title: string } | null;
  node: { slug: string; name: string; roomId: string; room: string | null; url: string | null } | null;
  /** A role's thread of a team: the role, and its lead's thread, where the team's asks are answered. */
  role?: string | null;
  lead?: { id: string; title: string } | null;
};

/**
 * A card waiting for the person in one of their Ensemble Node chats (GET /api/node/approvals): a node's own request
 * (held writes, a draft, work on the computer, a new node or crew, a plan's decision, a secret, a command as
 * administrator…) or one its run raised for its agent (a sign-in, captures to check). Owner only.
 */
export type NodeApprovalCard = {
  id: string;
  roomId: string;
  body: string;
  createdAt: string;
  /** Opens the card in its Node chat. */
  url?: string | null;
  data: {
    type?: "tools" | "post" | "session" | "secret" | "login" | "sudo" | "node_proposal" | "crew_add" | "plan_decision" | "disclosure" | "peer_request" | "media_preview" | (string & {});
    /** Session cards: start, send, hand_over (hand a session to another node) or delete; proposals: crew. */
    action?: string;
    /** Hand-over cards: the node it goes to (`to`). */
    input?: { to?: string | null } | null;
    /** A post's result its work delivers to the room, or the disclosure or peer request it answers. */
    result?: unknown;
    disclosure?: unknown;
    peerRequest?: unknown;
    /** Disclosure cards: `answer` (the node drafted an answer) or sharing. */
    mode?: string;
    asker?: { name?: string | null } | null;
    /** Peer requests: who asks, and for what (`review` or work). */
    from?: { name?: string | null } | null;
    kind?: string;
    /** A plan's decision: its two answers' own words. */
    approveLabel?: string | null;
    discardLabel?: string | null;
    /** Crew cards: the node to add and the crew. */
    nodeSlug?: string | null;
    nodeName?: string | null;
    crewTitle?: string | null;
    /** Administrator commands: the computer. */
    deviceName?: string | null;
    /** A command's sign-in (`source: "cli"`) and its command. */
    source?: string;
    command?: string;
    status?: string;
    error?: string | null;
    name?: string;
    computer?: string | null;
    /** Secret cards: the destinations the secret may be sent to (secret_http). */
    allow?: string[];
    /** Secret cards being saved (`status: "saving"`): since when. Listed here only once that save is stuck. */
    savingAt?: string | null;
    /** Held captures: the files waiting for a check (previewed in Node). */
    evidence?: Array<{ id: string; name: string }>;
    /** A request to someone in a room, drafted by the node for the person to send (`type: "post"`). */
    request?: { kind: string; to: { accountId: string; name: string; handle?: string | null } };
    /** Sign-in cards (B11): the site, and what the computer offers (a saved login, a screen to sign in on). */
    origin?: string;
    saved?: boolean;
    display?: boolean;
    takeover?: boolean;
    note?: string | null;
    /** A sign-in, or a human check the person passes on the page. */
    purpose?: "sign_in" | "human_check";
    /** With status `needs_code`: what the site asks for ("Enter the 6-digit code from your authenticator app"). */
    codeHint?: string | null;
    calls?: Array<{ callId: string; name: string; summary: string }>;
    /** The run the card is for. */
    jobId?: string;
  };
  node: { id: string; slug: string; name: string; role: string } | null;
  room: { id: string; title: string; kind: string } | null;
  origin?: SessionOrigin | null;
};

/** Whose labels to list: a board's (`ensemble` or a custom board's id), or the list an item picks from. */
export type LabelListOf = { board: string } | { task: string } | { page: string } | { deliverable: string };

export type DeliverableRecord = {
  id: string;
  title: string;
  status: "upcoming" | "completed";
  due: string | null;
  projectId: string;
  project: { id: string; name: string };
  /** Names from the Ensemble board's labels. */
  labels?: string[];
};

export type ReminderRecord = { id: string; title: string; dueDate: string; dueTime: string | null };

export type CalendarEventSource = {
  connector: string;
  /** "Google", "Outlook", or a calendar link's name. */
  label: string;
  calendar: string | null;
  url: string | null;
};

/** One event on the merged Today calendar (hub-api calendar/read.ts). The same event from several calendars comes once, with every source. */
export type CalendarEvent = {
  id: string;
  title: string;
  start: string;
  end: string | null;
  allDay: boolean;
  /** The online meeting link, else the event's own page. */
  joinUrl: string | null;
  location: string | null;
  /** All-day span as calendar dates, end exclusive. */
  startDate?: string | null;
  endDate?: string | null;
  /** The online meeting link only. */
  meetingUrl?: string | null;
  url?: string | null;
  organizer?: string | null;
  attendees?: Array<{ email: string | null; name: string | null }>;
  hasDescription?: boolean;
  memberIds?: string[];
  sources?: CalendarEventSource[];
};

/** A calendar that feeds Today: Google, Outlook, or one calendar link. */
export type CalendarSourceState = { connector: string; id: string | null; label: string; lastSyncAt: string | null; lastError: string | null };

export type CalendarPayload = {
  events: CalendarEvent[];
  sync: Array<{ connector: string; lastSyncAt: string | null; lastError: string | null }>;
  sources?: CalendarSourceState[];
  timeZone?: string;
};

/** A calendar subscription by link (ICS). The link itself is never sent back. */
export type CalendarFeed = { id: string; name: string; host: string; lastSyncAt: string | null; lastError: string | null; itemCount: number; createdAt: string };

export type CalendarSyncResult = {
  outcomes: Array<{ connector: string; id?: string; label: string; ok: boolean; items: number; message: string }>;
  merged: number;
  message?: string;
};

export type PersonRecord = {
  id: string;
  name: string;
  email: string | null;
  role: string | null;
  team: string | null;
  /** How they relate to you: "my manager", "client"… */
  relationship?: string | null;
  lastInteraction: string | null;
  confidence: number;
  /** `role`: their role on that project. */
  projects: Array<{ id: string; name: string; role?: string | null }>;
  openTasks: number;
  recentTitle: string | null;
  recentAt: string | null;
  derived: boolean;
};

export type ProjectRecord = {
  id: string;
  name: string;
  summary: string;
  status: "active" | "done";
  aliases: string[];
  repos: Array<{ id: string; fullName: string }>;
  people: Array<{ id: string; name: string; role?: string | null }>;
  deliverableCount: number;
  taskCount: number;
};

export type RepoRecord = {
  id: string;
  fullName: string;
  provider: string;
  url: string | null;
  description: string | null;
  defaultBranch: string | null;
  tracked: boolean;
  myRole: string;
  languages: string[];
  lastSyncedAt: string | null;
  projects: Array<{ id: string; name: string }>;
};

export type PreferenceRecord = { id: string; key: string; value: unknown; source: string; confidence: number; evidence: string[] };

/** Which app an item came from. `app` is a BrandLogo key; null when only a label is known. */
export type ArtifactOrigin = { app: string | null; label: string };

export type ArtifactRecord = {
  id: string;
  kind: string;
  title: string;
  url: string | null;
  ts: string;
  projectId: string | null;
  repoId: string | null;
  taskId: string | null;
  metadata: Record<string, unknown>;
  origin?: ArtifactOrigin | null;
};

export type Entity = { kind: string; id: string; label: string; detail: string; parentId?: string; parentLabel?: string; tileId?: string; isSpace?: boolean };

/** `path`: where a meeting or page node opens, when its kind alone does not say. */
export type GraphNode = { id: string; kind: string; label: string; sub: string; path?: string };
/** `label`: a person's role on a project, on `member` links. */
export type GraphEdge = { source: string; target: string; kind: string; label?: string };

/** One record in the context graph (`GET /api/context/item`), as a row. `ref` is `ensemble://<kind>/<id>`. */
export type ContextItemCard = {
  ref: string | null;
  kind: string;
  id: string;
  title: string;
  status?: string | null;
  due?: string | null;
  when?: string | null;
  /** A person's role on a project, or a project's role for a person. */
  role?: string | null;
  detail?: string | null;
  /** Where it opens in the Hub. */
  path: string | null;
};

export type ContextRelationGroup = { rel: string; label: string; items: ContextItemCard[]; more: boolean };

export type ContextItemResponse = {
  item: ContextItemCard & { summary: string; facts: Record<string, unknown> };
  groups: ContextRelationGroup[];
  relations: Array<{ rel: string; label: string }>;
};

/** Uses summed over the computers that reported them, the latest, and how many computers. */
export type SkillComputerUses = { count: number; lastAt: string; computers: number };

export type SkillRecord = {
  id: string;
  slug: string;
  name: string;
  description: string;
  version: number;
  body: string;
  enabled: boolean;
  provenance: string;
  /** `library`: added from a source (docs/04 §9); `learned`: every other skill. */
  kind: SkillKind;
  minedFrom: number;
  /** When a run was last given this skill (hub-api `keepRunContext`); null: never. */
  lastUsedAt?: string | null;
  /**
   * How often find-skill and runs used it on the owner's computers, as they reported (hub-api skills/uses.ts):
   * null when none did; absent from an answer to a change, and always for a guest.
   */
  computerUses?: SkillComputerUses | null;
  /** A library skill's source (repository, commit, folder and files); null for learned skills. */
  source: SkillSource | null;
  /** SPDX id, or the source's own words; null: none found. */
  license: string | null;
  fetchedAt: string | null;
  /** The newest commit seen at the source (`updateAvailable` in @ensemble/skill-library tells whether it is newer). */
  upstream: SkillUpstream | null;
  /** A person changed the body since it was last fetched. */
  edited: boolean;
  versions: Array<{ id: string; version: number; note: string | null; createdAt: string; body: string; source?: SkillSource | null }>;
  createdAt?: string;
  /** Any change (a toggle too): orders two answers about one version. */
  updatedAt?: string;
};

/** A skill in `GET /api/skills?view=list`: no body or versions. */
/** One of Ensemble's own skills for agents (GET /api/skills/ensemble): the repository's `skills/<name>/SKILL.md`. */
export type EnsembleSkill = { name: string; description: string; license: string; body: string; references: string[]; sha256: string };

export type SkillSummary = Pick<SkillRecord, "id" | "slug" | "name" | "description" | "version" | "enabled" | "provenance" | "kind" | "minedFrom" | "license" | "fetchedAt" | "upstream" | "edited" | "computerUses"> & {
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** A GitHub source lists only the skill's own file (SKILL.md, or the one file it was read from). */
  source: SkillSource | null;
  /** Files listed in a GitHub source. */
  fileCount: number;
  /** The catalog's name for a skill added from the catalog; null otherwise. */
  catalogName: string | null;
};

/** One skill to add to the library: what @ensemble/skill-library's readSkillSource gives (a candidate's body, source and licence). */
export type LibrarySkillInput = { body: string; source: SkillSource; license?: string | null; name?: string };

export type AddLibrarySkillsResult = {
  added: SkillSummary[];
  /** Already in the library from the same source: the input's index and the skill there. */
  already: Array<{ index: number; id: string; name: string }>;
  errors: Array<{ index: number; error: string }>;
};

/** Where a task's team stands (hub-api roles/team-assign.ts): at work, waiting for the person, paused, or settled. */
export type TaskTeamState = "queued" | "working" | "needs_you" | "paused" | "done" | "failed" | "stopped";

/** The newest team working on a task: its lead's Agents thread, how it stands, the lead's latest turn and the links its runs made. */
export type TaskTeam = {
  threadId: string;
  title: string;
  deviceId: string | null;
  deviceName: string | null;
  folder: string | null;
  state: TaskTeamState;
  roles: { total: number; working: number; needsYou: number; names: string[] };
  lead: AgentJob & { reviewId: string | null };
  results: Array<{ kind: string; url: string }>;
  createdAt: string;
};

export type RunSummary = {
  sourceRunId?: string | null;
  /** A role's step: the run of the lead's turn that handed it out, which Runs nests it under. */
  parentRunId?: string | null;
  /** That run with its title, so a row whose parent is not on the page still links to it. */
  parent?: RunLink | null;
  /** How many runs this run started (a lead's turn: the roles' steps it handed out). */
  childCount?: number;
  /** The task's Ensemble project, for Runs' groups; null when it has none. */
  project?: { id: string; name: string } | null;
  /** The repository it worked in, as a short name (`owner/name` or the folder's name); null when none is known. */
  repo?: string | null;
  /** The role a team's step ran as. */
  role?: string | null;
  /** A lead's turn of a team. */
  team?: boolean;
  id: string;
  taskId: string;
  title: string;
  worker: string;
  outcome: string | null;
  error: string | null;
  /** The model that answered when the run reported it, else the one asked for. */
  model: string | null;
  /** Credits, only for a provider that counts them (Metrics' rule, hub-api `shownCost`). */
  credits: number | null;
  /** Dollars, only for a provider billed per token: the harness's own figure, else an estimate. */
  costUsd?: number | null;
  /** Ensemble agent, Claude Code, Codex, Cursor or GitHub Copilot, for agent runs. */
  engineName?: string | null;
  where?: RunJob["where"] | null;
  deviceName?: string | null;
  jobId?: string | null;
  jobStatus?: AgentJob["status"] | null;
  /** The task's newest job stopped and is the caller's to run: Run again. */
  canRetry?: boolean;
  /** False while the run is going or waits for an approval: Delete is refused. */
  deletable?: boolean;
  /** What Ensemble's own runs of the run's checks showed; null when none ran. */
  verified?: RunVerified | null;
  toolCalls?: number | null;
  tokens?: number | null;
  startedAt: string;
  endedAt: string | null;
  stepCount: number;
  /** The node that started the run's agent session, and its chat in the Nodes tab; null for the person's own runs. */
  node?: RunNode | null;
};

/** One tool call inside a run step, as harnesses record them (older rows may carry args as an object). */
export type RunToolCall = {
  id?: string;
  name?: string;
  args?: unknown;
  output?: unknown;
  ok?: boolean;
  ms?: number;
  engine?: string;
  summary?: string;
};

export type RunStep = {
  id: string;
  index: number;
  title: string;
  status: string;
  output: string | null;
  error: string | null;
  reasoning?: string | null;
  reasoningSource?: string | null;
  model: string | null;
  tokensIn?: number | null;
  tokensOut?: number | null;
  credits: number | null;
  startedAt?: string | null;
  endedAt?: string | null;
  toolCalls: unknown;
};

export type RunDetail = {
  sourceRunId?: string | null;
  feedback?: Array<{ id: string; text: string; at: string; authorId: string; jobId: string | null }>;
  id: string;
  taskId?: string;
  worker?: string;
  outcome: string | null;
  result: string | null;
  error: string | null;
  startedAt: string;
  endedAt: string | null;
  plannerModel: string | null;
  requestedModel?: string | null;
  assignmentInstructions?: string | null;
  task: { id: string; title: string };
  steps: RunStep[];
  /** The same cost as the run's history row. */
  cost?: { costUsd: number | null; credits: number | null };
  canRetry?: boolean;
  approvals?: Array<{ id: string; title: string; kind: string; decision: string | null; requestedAt: string; decidedAt: string | null; stepIndex: number | null }>;
  /** How it ended, each state apart (hub-api workspace/completion.ts); null for runs without a record. */
  /** The skills the run was given (`keepRunContext`); empty when none. */
  skillIds?: string[];
  completion?: TurnCompletion | null;
  verified?: RunVerified | null;
  /** The node that started the run's agent session; null for the person's own runs. */
  node?: RunNode | null;
  /** The run that started this one (a role's step: the lead's turn). */
  parent?: RunLink | null;
  /** The runs it started, oldest first (at most 50; `childCount` says how many there are). */
  children?: Array<RunLink & { role: string | null; outcome: string | null; startedAt: string; endedAt: string | null }>;
  childCount?: number;
};

/** A run named by its task's title, to open its sheet. */
export type RunLink = { id: string; title: string };

/** What Ensemble's own runs of a run's checks showed (hub-api workspace/completion.ts `verifiedOf`). */
export type RunVerified = "passed" | "failed" | "not_verified";

/** The agent job behind a run: harness, models, where it ran, its limits and what it cost. */
export type RunJob = {
  id: string;
  kind: "research" | "code";
  status: AgentJob["status"];
  engine: "ensemble" | CodeEngine;
  engineName: string;
  provider: string | null;
  model: string;
  /** The model the agent reported; null when it reported none. */
  modelUsed: string | null;
  reasoningEffort: string | null;
  /** Older servers leave these out. */
  requested?: RunRequested;
  reported?: RunReported;
  cloud?: RunCloud | null;
  usage?: RunUsageFacts;
  where: "device" | "server" | "local";
  deviceName: string | null;
  runnerAccountId: string | null;
  sandbox: boolean;
  networkAccess: boolean;
  delivery: AgentJob["delivery"];
  accessMode: string;
  unattended: boolean;
  folder: string | null;
  repoUrl: string | null;
  branch: string | null;
  turns: number;
  toolCalls: number;
  tokensIn: number;
  tokensOut: number;
  /** The owner's limits for the run; null: none. */
  limits: { turns: number | null; toolCalls: number; minutes: number | null };
  costUsd: number | null;
  files: Array<{ path: string; added: number; removed: number }>;
  results: Array<{ kind: "pr" | "commit" | "branch"; url: string; sha?: string }>;
  /** What the run used of the person's plan; null when the agent gave no readings. Older servers leave it out. */
  planUsage?: RunPlanUsage | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

export type AgentJob = {
  id: string;
  taskId: string;
  title: string;
  priority: Priority;
  kind: "research" | "code";
  status: "queued" | "claimed" | "running" | "stopping" | "waiting_approval" | "blocked" | "succeeded" | "failed" | "cancelled" | "interrupted";
  position: number | null;
  /** A run one of my nodes started (the top bar's agent state only): the node, and its chat in the Nodes tab. */
  node?: ActivityNode;
  href?: string;
  /** A queued job only: why it has not started (the pause, a task it waits for, every slot in use). */
  waitingFor?: string | null;
  /** The same, in a few words for the queue card ("After: <task>"). */
  waitingBrief?: string | null;
  /** A waiting job only: what it asks the person, answered in Needs me. */
  request?: { kind: "question"; id: string; text: string } | null;
  executionMode: "sandbox" | "native";
  delivery: "local" | "commit" | "push";
  useCredentials: boolean;
  askBeforePublish: boolean;
  unattended?: boolean;
  accessMode?: "review" | "read-write" | "auto";
  markDone?: boolean;
  instructions?: string;
  branchMode?: "as-is" | "existing" | "new";
  reasoningEffort?: string | null;
  networkAccess?: boolean;
  /** The owner's turn limit for the run; null: none. */
  maxTurns?: number | null;
  folder: string;
  repoUrl: string | null;
  branch: string;
  provider: string | null;
  model: string;
  progress: string | null;
  summary: string | null;
  error: string | null;
  turns: number;
  toolCalls: number;
  tokensIn: number;
  tokensOut: number;
  maxToolCalls: number;
  /** The owner's minutes limit for the run; null: none. */
  maxMinutes: number | null;
  continueFromJobId: string | null;
  /** The lead's turn that handed this step to a role (a team's child run); Runs nests it there. */
  parentJobId?: string | null;
  /** On the board (`/api/workspace`): that lead's turn, so the lanes nest the step under its lead. */
  parent?: { jobId: string; taskId: string; title: string; status: string; runId: string | null } | null;
  /** Carrying on a run cut off when its computer restarted: why, and which carry-on of how many. */
  resume?: { reason: string; attempt: number; of: number } | null;
  /** The agent session the computer chose to continue because it fit the task, and why. */
  sessionChoice?: { title: string | null; why: string | null } | null;
  /**
   * A run continuing an earlier one that could not continue its agent session: `gone` (the agent no longer
   * had it: deleted in its own app), `deleted` (deleted in Ensemble). It started a new one with the earlier summary.
   */
  sessionRestart?: "gone" | "deleted" | "busy" | null;
  deviceId?: string | null;
  deviceName?: string | null;
  /** In a shared space: whose computer runs it (null: the space's owner). */
  runnerAccountId?: string | null;
  /** True when it runs on your own computer (only then is the computer named). */
  yours?: boolean;
  deviceOnline?: boolean | null;
  deviceRevoked?: boolean;
  /** When its computer was last seen: a cloud run says how long ago its computer last synced it. */
  deviceLastSeenAt?: string | null;
  /** A cloud run (docs/43): the agent whose cloud it runs in, and its state as its computer last read it. */
  cloudAgent?: import("@ensemble/shared-types").CloudAgent | null;
  cloud?: import("@ensemble/shared-types").CloudRunState | null;
  folderLabel?: string | null;
  results?: Array<{ kind: "pr" | "commit" | "branch"; url: string; sha?: string }>;
  cancelRequestedAt?: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  reviewId?: string | null;
  /** The run's review on the paired computer that ran it: the Code tab opens it through that computer (protocol 4). */
  deviceReviewId?: string | null;
  /** The run this job recorded (its trace on the Runs page). */
  runId?: string | null;
  /** When it finished: the model that answered, the harness's cost estimate, files changed (names and line counts). */
  modelUsed?: string | null;
  costUsd?: number | null;
  files?: Array<{ path: string; added: number; removed: number }>;
  /** Set when the job was claimed from Ensemble on the web. */
  origin?: "local" | "web";
  /** The run ends in a pull request into `base` (when the API sends it). */
  pullRequest?: { base: string; merge: "ask" | "auto" | "never" } | null;
};

/** A file a job's run changed (`GET /api/agent/jobs/:id/files`); `stored`: its text was sent when the run ended. */
export type JobFileEntry = {
  path: string;
  status: "added" | "modified" | "deleted";
  added: number;
  removed: number;
  binary: boolean;
  stored: boolean;
  truncated: boolean;
  skipped: string | null;
};
export type JobFiles = {
  files: JobFileEntry[];
  /** Whether you may see the files' text (a device job's runner, with sharing on there). */
  text?: { available: boolean; reason: string | null };
  live: { available: boolean; reason: string | null };
  where: "device" | "server";
};
export type FolderEntry = { name: string; kind: "dir" | "file" | "link"; size: number | null };
export type FolderListing = { path: string; entries: FolderEntry[]; truncated: boolean; hidden: number };
export type FolderFile = { path: string; size: number; content: string | null; binary: boolean; truncated: boolean };

export type WorkspaceBoard = {
  /** This server's own workspace folder; null on Ensemble on the web, where the work runs on your computers. */
  root: string | null;
  maxConcurrent: number;
  paused: boolean;
  sandboxAvailable: boolean;
  serverRunner?: boolean;
  queued: AgentJob[];
  running: AgentJob[];
  waiting: AgentJob[];
};

/** What the agent's commands run inside on this computer. */
export type SandboxCaps = {
  os: string;
  strength: "strong" | "reduced" | "advisory" | "ask";
  osSandbox: boolean;
  /** seatbelt (macOS), bubblewrap or landlock (Linux), windows (sandbox account), none. */
  mechanism: string;
  reason: string;
  /** What this computer's sandbox cannot enforce. */
  limits?: string[];
  networkOff?: boolean;
  /** Windows: one admin prompt turns it on. */
  setup?: { needed: boolean; how: string };
};

export type AgentCall = { id: string; kind: string; label: string; detail?: string; model?: string; startedAt: string; href?: string; node?: ActivityNode };
export type AgentState = { paused: boolean; calls: AgentCall[]; running: AgentJob[]; waiting: AgentJob[]; queued: AgentJob[] };

export type RemoteMac = {
  apiBase: string | null;
  deviceName: string;
  deviceId: string | null;
  paired: boolean;
  enabled: boolean;
  /** Approvals and run settings from the web and phone apply on this computer. */
  acceptWebApprovals: boolean;
  /** Ensemble on the web may show the files of tasks run here (on by default). */
  browseFiles?: boolean;
  /** The web's Code tab may change code here: accept/reject, edit, commit, push (on by default). */
  webEdit?: boolean;
  /** The terminal may open from the web, for the person signed in there (on by default). */
  webTerminal?: boolean;
  online: boolean;
  lastHeartbeatAt: number | null;
  disconnected: { at: string; reason: string } | null;
  unreachable: string | null;
  platform: string;
};

/** An agent's app or command line found on this computer. */
export type AgentPresence = { id: "claude" | "codex" | "cursor" | "vscode" | "copilot"; name: string; app: boolean; cli: string | null };
export type HandoffApp = "claude" | "codex" | "cursor" | "vscode" | "claude-cli" | "codex-cli" | "cursor-cli" | "copilot-cli";
/** Where a task can be opened on this computer: an app, or a command-line tool in a terminal. */
export type HandoffTarget = { id: HandoffApp; name: string; terminal: boolean };
export type HandoffInput = { taskId: string; app: HandoffApp; folder?: string; continueFromJobId?: string; instructions?: string };
/** A task Ensemble opened in an agent's own app; its prompts reach Needs me. */
export type HandoffRecord = {
  id: string;
  taskId: string;
  taskTitle: string;
  app: HandoffApp;
  appName: string;
  folder: string;
  status: "open" | "finished" | "closed";
  linked: boolean;
  summary: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Folder trust shared with the person's other AI tools on this computer (desktop and CLI only). */
export type TrustSharing = { available: boolean; enabled: boolean; tools: Array<{ id: string; name: string; found: boolean; marked: number }> };

export type AssignInput = {
  taskId: string;
  /** Unset: the server decides from the agent and where it runs. */
  kind?: "research" | "code";
  /** Ensemble's own agent, or the person's own coding agent on their computer (Claude Code, Codex, Cursor, GitHub Copilot). */
  engine?: "ensemble" | CodeEngine;
  provider?: string;
  model?: string;
  reasoningEffort?: string;
  /** GitHub Copilot: the model's context window, where it offers more than one. */
  contextTier?: ContextTier;
  /** The model's fast mode (Claude Code, Codex). */
  fast?: boolean;
  instructions?: string;
  repoUrl?: string;
  folder?: string;
  continueFromJobId?: string;
  /** A new agent session even when one on the computer fits the task (the computer would continue it). */
  newSession?: boolean;
  branchMode?: "as-is" | "existing" | "new";
  branch?: string;
  delivery?: "local" | "commit" | "push";
  askBeforePublish?: boolean;
  useCredentials?: boolean;
  sandbox?: boolean;
  network?: boolean;
  /** The saved secrets the run may have on the computer, by name (from its run profile). */
  secrets?: string[];
  /** Connected-app tools the run may not use: its profile's, a one-off choice or its Code thread's. */
  toolsOff?: string[];
  /** A Code thread's skills choice: Ensemble's switched off, the owner's added, suggestions off (thread-skills.ts). Kept on its job like `toolsOff`. */
  threadSkills?: ThreadSkills;
  /** The agent roles the run works with as a team (`/api/roles`), kept on its job: a Code thread's next turn and a reopened thread take the latest. */
  team?: TeamChoice;
  /** In a sandboxed run, outside the work folder. Default: Settings. */
  outsideAccess?: "none" | "read" | "read-write";
  markDone?: boolean;
  unattended?: boolean;
  /** Ask, Review only or Run unattended. Wins over `unattended`. */
  mode?: "ask" | "review" | "unattended";
  /** `review` is the read-only grant, for a folder shared read-only. */
  accessMode?: "review" | "read-write";
  trust?: "always" | "task" | "none";
  maxMinutes?: number;
  maxToolCalls?: number;
  maxTurns?: number;
  deviceId?: string;
  folderLabel?: string;
  place?: import("@ensemble/shared-types").RunPlace;
  /** `cloud`: in the coding agent's own cloud on the person's plan, started from `deviceId` (docs/43). */
  target?: "computer" | "cloud";
  /** A cloud run's Codex environment, starting branch and pull request choice. */
  cloud?: import("@ensemble/shared-types").CloudPlace;
  /**
   * End the run in a pull request into `base` that Ensemble pushes, opens and merges as `merge` says.
   * The server then allows commits, turns the internet on, and uses `branch` (or a name it picks).
   */
  pullRequest?: { base: string; merge: "ask" | "auto" | "never" };
  /** One message to the person's own coding agent: with `continueFromJobId` its own session continues. */
  chat?: boolean;
  /** `code`: a turn of the Code tab's agent, with Ensemble's actions as well (docs/16 §9). */
  surface?: "code";
  /** A Code tab turn: the run profile's instructions, sent to the agent with the turn's packet. */
  profileInstructions?: string;
};

/**
 * Where a thread of the Code tab's agent works: a paired computer (null: this one), the folder it was
 * started in (null: a new folder in Ensemble's workspace), and the folder the agent works in when known.
 */
export type CodeThreadPlace = { deviceId: string | null; deviceName: string | null; folder: string | null; workdir: string | null };

/** The folder picker's view of a computer (`GET /api/code/browse`). */
export type CodeBrowsePlace = { kind: "home" | "desktop" | "documents" | "projects" | "workspace" | "code"; name: string; path: string };
export type CodeBrowse = {
  places: CodeBrowsePlace[];
  folder: { path: string; name: string; parent: string | null; entries: Array<{ name: string; path: string; repo: boolean; trusted: boolean }>; more: number; repo: boolean; trusted: boolean; why: string | null };
};
/** A repository's local branches (`GET /api/code/branches`). */
export type CodeBranches = { current: string; branches: Array<{ name: string; current: boolean; at: string | null; upstream: string | null }> };

/** A thread of the Code tab's agent (`GET /api/agent/threads`). */
export type CodeThread = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  turns: number;
  last: { id: string; status: AgentJob["status"]; engine: string | null; model: string } | null;
  place: CodeThreadPlace;
  /** The Ensemble project the thread is in (Agents projects, hub-api routes/code-projects.ts). */
  project?: { id: string; name: string } | null;
  /** In the Bin: when it was deleted and when it goes for good. */
  deletedAt?: string;
  purgeAt?: string;
  /** A role's child thread: its lead's thread, to nest it under, and the role it works as (null for any other thread). */
  parentId?: string | null;
  role?: { id: string; name: string } | null;
  /** A fork: the thread it was forked from, to nest it under. */
  forkOf?: string | null;
  /** The sub-agents its turns started, newest first (hub-api `threadSubAgents`). */
  subAgents?: CodeSubAgent[];
  /** The Ensemble records it works from, for Group by (hub-api `threadSources`): a board task, a meeting's notes, a deliverable. */
  from?: CodeThreadFrom;
};

/** A record a thread works from; `note` marks a meeting's notes (rather than the meeting itself). */
export type CodeThreadSource = { id: string; title: string; note?: true };
export type CodeThreadFrom = { task?: CodeThreadSource; meeting?: CodeThreadSource; deliverable?: CodeThreadSource };

/**
 * A sub-agent a thread's turn started: inside the session's own files (`inside`: Claude Code, Copilot), or a session
 * of its own (`thread`: a Codex thread; `chat`: a Cursor chat). Its title is what it was started for.
 */
export type CodeSubAgent = { id: string; kind: "inside" | "thread" | "chat"; engine: string; title: string | null; model: string | null; jobId: string; at: string };

/** A role's child thread as its lead's thread lists it (the team strip and Team panel): its state now. */
export type TeamChildState = "queued" | "running" | "needs_you" | "done" | "failed" | "stopped";
export type TeamChild = {
  /** The child thread's id. */
  id: string;
  /** Its title without the role ("Retry wrapper"); the thread's own title is "Builder · Retry wrapper". */
  title: string;
  role: { id: string; name: string };
  agent: string | null;
  model: string | null;
  /** Why this step ran on the role's backup (its own agent was out of usage on that computer); absent: it did not. */
  backup?: string | null;
  state: TeamChildState;
  /** Its latest step while it works, its first reply line when done, the question when it needs you. */
  lastLine: string | null;
  needsYou: boolean;
  question: string | null;
  /** Its turns so far: the first step is round 1, each follow-up from the lead one more. */
  round: number;
  isolation: "shared" | "worktree";
  /** Its own branch, for a role in its own worktree. */
  branch: string | null;
  /**
   * Its worktree, for a role in one: `active` while it is there, `removed` once its branch was merged into the folder
   * (the branch stays), `kept` with the reason (its branch not merged yet, changes not committed).
   */
  worktree: { name: string; branch: string; state: "active" | "kept" | "removed"; reason: string | null } | null;
  /** Its last finished turn's report. */
  report: string | null;
  jobId: string | null;
  updatedAt: string;
};
export type TeamSeverity = "critical" | "important" | "minor";
export type TeamFinding = { severity: TeamSeverity; text: string; file?: string; line?: number };
/** One finished turn of a role's thread: its report and the findings it lists, ranked. */
export type TeamReport = { childId: string; jobId: string; role: string; agent: string | null; model: string | null; round: number; outcome: string; text: string; findings: TeamFinding[]; at: string };
/** A role's question or permission request waiting for the person, answered in the lead's thread as in its own: the role and its thread. */
export type TeamAsk = AgentDecisionRecord & { role: { id: string; name: string }; thread: { id: string; title: string } };
/** One step of the lead's plan, as it last kept it (`ensemble_team {plan}`). */
export type TeamPlanStep = { title: string; roles: string[]; status: "todo" | "doing" | "done" };

/**
 * A project of the Agents sidebar (`GET /api/agent/projects`): an Ensemble project made, picked or used
 * there, the folder its new threads start in (null: a new folder in Ensemble's workspace), the team they
 * start with (null: none) and its threads.
 */
export type AgentsProject = { id: string; name: string; folder: string | null; deviceId: string | null; team: TeamChoice | null; threads: number; at: string };

/** Where a turn's reply was kept (`POST /api/agent/threads/:id/save`): a page, a task's page, meeting notes or a deliverable. */
export type KeptPage = { kind: "page" | "task" | "meeting" | "deliverable"; id: string; pageId: string | null; taskId: string | null; title: string; href: string };

/** Where to keep a reply: one of these. */
export type KeepTarget =
  | { pageId: string }
  | { taskId: string }
  | { newPage: { title: string } }
  | { newTask: { title: string; projectId?: string | null } }
  | { meetingId: string }
  | { newMeeting: { title: string } }
  | { deliverableId: string };

/**
 * One turn of a thread: the run of one message. `steer`: a message sent while the turn before worked,
 * which carries on that turn's work; `steeredBy`: the turn that stopped this one to carry it on.
 */
/** How a Code tab turn ended, each state apart (hub-api workspace/completion.ts). */
export type TurnCompletion = {
  conversation: { state: "finished" | "failed" | "stopped" | "interrupted" };
  files: { state: "none" | "changed"; count: number; added: number; removed: number };
  checks: {
    state: "none" | "passed" | "failed" | "uncertain" | "unverified";
    passed: number;
    failed: number;
    notRun: number;
    /** Exited 0 but did not show what the agent said it would; missing from records made before. */
    uncertain?: number;
    claimed: number;
    runs: Array<{ name: string; id: string | null; command: string; claimed: "pass" | "fail" | "blocked" | "skipped"; verdict: "pass" | "fail" | "not_run" | "uncertain"; reason: string | null; exitCode: number | null; ms: number; output: string }>;
  };
  accepted: { state: "pending" | "accepted" | "rejected"; by: "owner" | "reviewer" | null; at: string | null };
  pr: { state: "none" | "opened" | "merged"; url: string | null; source: "ensemble" | "observed" | null };
  claim: { outcome: "done" | "pass" | "fail" | "blocked" | "partial" | "stopped" | "uncertain" | null };
};

/** What a Code tab turn's packet carried and how its agent session started (hub-api workspace/turn-packet.ts). */
export type TurnPacket = {
  mode: "full" | "delta" | "none";
  operation: "fresh" | "resume" | "handoff" | "fork" | null;
  version: string;
  base: string;
  chars: number;
  sections: number;
  items: { sent: number; changed: number; added: number; removed: number };
  skills: string[];
  criteria: Array<{ id: string; text: string }>;
  /** The thread's Ensemble project and how many of its records the agent was told of, by kind (hub-api workspace/project-context.ts). */
  project?: ProjectContextCounts | null;
};

export type ProjectContextCounts = { name: string; tasks: number; meetings: number; pages: number; done: number };

export type CodeTurn = AgentJob & {
  reviewId: string | null;
  saved?: KeptPage[];
  steer?: boolean;
  steeredBy?: string | null;
  /** The first turn of a forked thread. */
  fork?: boolean;
  completion?: TurnCompletion | null;
  packet?: TurnPacket | null;
  /** The handoff record a new session got: why, and the agent and model it took over from. */
  handoff?: { id: string; reason: "agent" | "subscription" | "fork" | "session_gone"; from: string; model: string; chars: number } | null;
  /** A lead's turn Ensemble started with its roles' reports (its message is Ensemble's, not the person's). */
  wake?: boolean;
};

export type JobEvent = { id: string; kind: string; data: Record<string, unknown>; at: string };

export type TerminalStatus = {
  enabled: boolean;
  roots: string[];
  home: string;
};

/** The versions of one file the Code tab's editor works from (`/api/code/versions`, docs/16 §1). LF text. */
export type CodeVersions = {
  path: string;
  kind: "review" | "repo";
  /** Before the run (for a checkout: the index). */
  start: string | null;
  /** As the run left it. */
  agent: string | null;
  /** What the file is compared against: before the run plus the changes accepted so far. */
  original: string | null;
  /** On disk now. */
  current: string | null;
  exists: { start: boolean; agent: boolean; current: boolean };
  binary: boolean;
  tooLarge: boolean;
  eol: "lf" | "crlf";
  bom: boolean;
  hash: string | null;
  /** From a paired computer: why it cannot be edited from the web. */
  readOnly?: string;
};
/** What a commit from the Code tab would hold, and what a pull request starts from (`/api/code/commit-plan`). */
export type CommitPlan = {
  branch: string;
  defaultBranch: string | null;
  github: { owner: string; repo: string } | null;
  /** Files this run changed: ticked. */
  run: string[];
  /** Your own changes (from before the run, or a checkout's): not ticked. */
  before: string[];
  model: string | null;
  template: string | null;
  proposal: string | null;
};
export type CodeProgress = { files: Array<{ path: string; total: number; pending: number; yours: number }>; total: number; pending: number; filesLeft: number };
export type CodeTreeEntry = { name: string; kind: "dir" | "file" | "link"; size: number | null; secret?: boolean };
export type CodeTree = { path: string; entries: CodeTreeEntry[]; truncated: boolean; hidden?: number };
export type CodeSearch = { results: Array<{ path: string; line: number; text: string }>; truncated: boolean };
/** A new file or folder from the explorer: `path` from the repository's top, or `outside` (`~/…`) when typed elsewhere. */
/** A file, or a folder as a zip, from Code (up to 20 MB); `data` is base64. */
export type CodeDownload = { name: string; kind: "file" | "zip"; size: number; files: number; data: string };
export type CodeCreated = { ok: boolean; kind: "file" | "folder"; path: string | null; outside: string | null };

/** A file as the Code tab opens it. From a paired computer: `readOnly` says why it cannot be edited from the web. */
export type CodeFile = { path: string; content: string; readOnly?: string; binary?: boolean; truncated?: boolean };

export type ReviewSummary = {
  id: string;
  title: string;
  taskId: string;
  repoPath: string;
  branch: string;
  delivery: string;
  model: string;
  createdAt: string;
  completedAt: string | null;
  expiresAt: string;
  decisions: number;
  files: number;
  added: number;
  removed: number;
  reachable: boolean;
};

/** How the Code tab names a checkout (`GET /api/code/repos`'s `details`; older computers send only `repos`). */
export type CodeRepoDetail = { path: string; name: string; kind: "folder" | "workspace" | "run"; remote?: string | null; branch?: string | null; taskTitle?: string | null; at?: string | null };
export type CodeRepos = { repos: string[]; roots: string[]; details?: CodeRepoDetail[] };

export type ChangedFile = { path: string; status: "A" | "M" | "D" | "R" | "U"; added: number; removed: number; binary: boolean };

export type CodeSource = {
  kind: "review" | "repo";
  review?: { id: string; completedAt: string | null; outside: boolean; runBranch: boolean; canPush: boolean } | null;
  repo: string;
  branch: string;
  title: string;
  taskId: string | null;
  model: string | null;
  createdAt: string | null;
  files: ChangedFile[];
  unreviewable: ChangedFile[];
  planted?: Array<{ path: string; kind: string; reason: string }>;
  decisions: Array<{ path: string; chunkKey: string; decision: string }>;
};

export type DiffLine = { type: "context" | "add" | "del"; text: string; oldNo: number | null; newNo: number | null };
export type Hunk = { key: string; header: string; added: number; removed: number; lines: DiffLine[] };
export type FileDiff = { path: string; hunks: Hunk[]; isNew: boolean; binary: boolean };

export type ScmStatus = {
  repo: string;
  name: string;
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  staged: Array<{ path: string; index: string; worktree: string }>;
  unstaged: Array<{ path: string; index: string; worktree: string }>;
  untracked: Array<{ path: string; index: string; worktree: string }>;
  log: Array<{ sha: string; author: string; when: string; subject: string }>;
  remote: string;
  github: string | null;
  /** origin's default branch; pushing straight to it asks first. */
  defaultBranch?: string | null;
};

export type ActionsResult =
  | { available: false; reason: string }
  | {
      available: true;
      runs: Array<{
        id: number;
        workflow: string;
        title: string;
        status: string;
        conclusion: string | null;
        branch: string;
        url: string;
        createdAt: string;
        event: string;
      }>;
    };

export type Connection = {
  id: string;
  label: string;
  group: string;
  description: string;
  setupHint: string;
  provider: "google" | "github" | "slack" | "linear" | "microsoft" | null;
  connect: "oauth" | "token" | "oauth_or_token" | "builtin" | "later";
  account: string | null;
  accountSource: "you" | "env" | "cli" | null;
  appReady: boolean;
  scope: string;
  configured: boolean;
  enabled: boolean;
  itemCount: number;
  lastSyncAt: string | null;
  lastError: string | null;
  needsAttention: boolean;
};

export type UsageCall = {
  title: string;
  purpose: string;
  provider: string;
  model: string;
  tokensIn: number | null;
  tokensOut: number | null;
  estimatedUsd: number | null;
  /** Credits, for providers that count them (`countsCredits`); their estimatedUsd is null. */
  credits: number | null;
  /** 1 when the call has no dollar figure on a priced provider: no list price (`unpriced`) or no token counts (`unreported`). */
  unpriced?: number;
  unreported?: number;
  at: string;
};

export type MetricsSummary = {
  windowDays?: number;
  truncated?: boolean;
  reporting?: { calls: number; withInput: number; withOutput: number };
  /**
   * Calls on a priced provider left out of `estimatedUsd`: `unpriced`, its model has no list price;
   * `unreported`, it has one but the provider sent no token counts.
   */
  days: Array<{ day: string; calls: number; tokensIn: number; tokensOut: number; estimatedUsd: number | null; credits: number | null; unpriced: number; unreported?: number }>;
  byModel: Array<{ model: string; provider: string; calls: number; tokensIn: number; tokensOut: number; estimatedUsd: number | null; credits: number | null; unpriced: number; unreported?: number }>;
  byPurpose: Array<{ purpose: string; calls: number; tokensIn: number; tokensOut: number; estimatedUsd: number | null; credits: number | null; unpriced: number; unreported?: number }>;
  /** The latest calls of the period; `recentTotal` counts them all. */
  recent: UsageCall[];
  recentTotal?: number;
  providers: string[];
  baselines: Array<{
    kind: string;
    baselineSeconds: number;
    sampleSize: number;
    note: string | null;
    currentSeconds: number | null;
    observations: number;
  }>;
  events: Array<{ kind: string; count: number; avgSeconds: number | null }>;
  throughput: { completed: number; failed: number; medianMinutes: number | null; waitingOnYou: number };
  trust: { approved: number; edited: number; rejected: number };
  governance: { ledgerEntries: number };
};

export type ConversationRecord = { id: string; title: string; updatedAt: string; createdAt: string; toolsOff?: string[] };

export type AssistantToolCallRecord = {
  id: string;
  name: string;
  area?: string;
  summary?: string;
  state?: "ok" | "failed" | "awaiting_approval" | "undone";
  isWrite?: boolean;
  href?: string;
  error?: string;
  input?: Record<string, unknown>;
  undoEntryId?: string | null;
  /** Records the result names: ids for links, titles to show instead. */
  refs?: AssistantRef[];
  /** A held write's picture of what it will do (SVG Ensemble drew), shown beside `summary`, its alt text. */
  picture?: string;
};

export type AssistantMessageRecord = {
  id: string;
  role: "user" | "assistant" | string;
  content: string;
  /** On the person's own messages: what they picked for it ("Write this like me", "Draw this like me"). */
  asks?: "write" | "draw" | null;
  /**
   * On the person's own messages: the mentions it named, with their exact labels. On replies: the
   * records the reply names by id (`AssistantRef`s, read with `savedRefs`). Older messages have none.
   */
  mentions?: PageMention[];
  toolCalls: AssistantToolCallRecord[];
  model: string | null;
  createdAt: string;
  credentialSource?: string | null;
  /**
   * Said in the agent's own app in the chat's session and brought into the chat before Ensemble's next message
   * (docs/41 §5): where ("the Claude app"), when, and on the first one how many earlier exchanges were left out.
   */
  outside?: { app: string; at?: string; earlier?: number } | null;
};

/** A computer the person's AI subscriptions run on, and the agents it found. */
export type SubscriptionComputer = {
  id: string;
  name: string;
  platform: string | null;
  local: boolean;
  online: boolean;
  lastSeenAt: string | null;
  appVersion: string | null;
  /** New enough to run assistant turns. */
  ready: boolean;
  agents: SubscriptionAgent[];
  /** Agents' apps there that come without the agent (the Cursor app, VS Code with Copilot). */
  apps?: AgentApp[];
  /** It starts runs in the agents' own clouds (docs/43), and which clouds it can start one in now. */
  startsCloudRuns?: boolean;
  cloud?: import("@ensemble/shared-types").CloudAgentState[];
};

export type SubscriptionsView = {
  computers: SubscriptionComputer[];
  preferred: string | null;
  /** Cloud runs started from Ensemble in each agent's cloud in the last 24 hours. */
  cloudStarted?: Partial<Record<import("@ensemble/shared-types").CloudAgent, number>>;
};

/** One window of a plan, with what Ensemble's runs used of its current period (docs/30 §8.1). */
export type PlanUsageWindow = UsageWindow & {
  kind: UsageKind;
  /** Percentage points (and counts, where the vendor counts) Ensemble's runs used; null when the period cannot be told. */
  ensemble: { points: number; used?: number; runs: number } | null;
};

/** One of the person's AI plans: the latest reading of its usage windows on one of their computers. */
export type PlanUsage = {
  agent: SubscriptionProvider;
  label: string;
  plan: string | null;
  account: string | null;
  computer: { id: string; name: string };
  checkedAt: string | null;
  windows: PlanUsageWindow[];
  /** Why there are no windows. */
  note: string | null;
  usagePage: string | null;
};

export type PlanUsageView = { plans: PlanUsage[]; computers: Array<{ id: string; name: string; refresh: boolean }> };

/** What a coding agent's run used of the plan, window by window. */
export type RunPlanUsage = {
  agent: SubscriptionProvider;
  changes: UsageChange[];
  startedAt: string;
  endedAt: string;
  /** The run sheet only: the space's other runs of the same agent between the two readings, which the change includes. */
  otherRuns?: number;
};

/** What a run asked its agent for; null where it left the choice to the agent. */
export type RunRequested = { model: string | null; effort: string | null; context: "long_context" | null; fast: boolean };

/** What the agent itself reported it ran with; null for anything it did not report. */
export type RunReported = { model: string | null; effort: string | null; context: "default" | "long_context" | null; contextTokens: number | null; fast: boolean | null };

/** A run in an agent's own cloud (hub-api routes/runs.ts `RunCloud`). */
export type RunCloud = {
  agent: "codex" | "copilot-cli" | "cursor-agent" | "claude-code";
  name: string;
  status: "starting" | "running" | "waiting" | "finished" | "failed" | "stopped" | "handed_off" | null;
  url: string | null;
  repo: string | null;
  branch: string | null;
  pullRequest: string | null;
  model: string | null;
  modelSkipped: string | null;
};

/** Who pays for a run's usage (hub-api lib/pricing.ts `billingOf`). */
export type RunBilling = "plan" | "api" | "ensemble" | "local" | "unknown";

/** Where a run's usage figures come from: tokens are null when nothing reported them. */
export type RunUsageFacts = { tokensIn: number | null; tokensOut: number | null; tokensFrom: "agent" | "model" | null; billing: RunBilling; costFrom: "agent" | "estimate" | null };

export type ModelCatalog = {
  providers: Array<{
    provider: string;
    available: boolean;
    models: string[];
    notes?: Record<string, { available: boolean; reason: string | null }>;
    /** What the provider's own model list said about each model: its thinking levels. */
    meta?: Record<string, ModelMeta>;
    /** included: the operator's own models, metered in Ensemble credits (provider "ensemble"). */
    source: "you" | "account" | "env" | "cli" | "none" | "local" | "included";
    chat: boolean;
    cheapest: string | null;
    error: string | null;
    /** Why an unavailable row cannot be used, as an included code: "included_local_only" in a desktop app or CLI with no account. */
    code?: string | null;
    /** When this provider's list was fetched; lists are kept a week. */
    fetchedAt?: string | null;
  }>;
  runtime: boolean;
  error?: string;
  updatedAt: string;
  /** The oldest list among the providers with a key. */
  fetchedAt?: string | null;
};

/** you: saved here. account: on a paired computer, a key saved on the Ensemble account. */
export type ModelKey = { provider: string; source: "you" | "account" | "env" | "none"; hint: string | null; updatedAt: string | null };

export type Profile = { gender: string | null; profession: string | null; organization: string | null; heardFrom: string | null };

export type ProfileInput = {
  name: string;
  gender?: string | null;
  profession?: string | null;
  organization?: string | null;
  heardFrom?: string | null;
};

export type Me = {
  user: { id: string; email: string; name: string; avatar?: string | null; emailVerified?: boolean; hasPassword?: boolean; profile: Profile; handwritingAi?: boolean };
  via: "session" | "token" | "internal" | "bypass" | "desktop";
  modules?: string | null;
  verificationRequired?: boolean;
  onboardingComplete?: boolean;
  profileComplete?: boolean;
  /** The desktop app kept local only: no account, no Ensemble servers (docs/DESKTOP.md §1). */
  localOnly?: boolean;
};

export type ApiTokenRecord = {
  id: string;
  name: string;
  prefix: string;
  scope?: "full" | "mobile" | "bridge" | "device" | "hooks";
  canUseApps?: boolean;
  /** Connected-app tools this key's app may not use. */
  toolsOff?: string[];
  lastUsedAt: string | null;
  createdAt: string;
};

export type ConnectBridge = {
  repoRoot: string;
  bridgeScript: string;
  node: string;
  hubApiUrl: string;
  publicApiUrl: string;
  httpUrl: string;
  platform: string;
  built: boolean;
  httpUp: boolean;
  state: "connected" | "running" | "not_running";
  tokens: Array<{ id: string; name: string; prefix: string; canWrite?: boolean; canUseApps?: boolean; lastUsedAt: string | null; createdAt: string }>;
};

export type CliAuthScope = "mcp" | "runner" | "web" | "transfer" | "mobile";

export type CliAuthRequest = {
  clientName: string;
  platform: string;
  version: string;
  scopes: CliAuthScope[];
  createdAt: string;
  expiresAt: string;
  status: string;
  requestedFrom?: string | null;
  sameNetwork?: boolean | null;
};

export type CliAuthDecision = "approve" | "deny";

export type ConnectorApp = {
  provider: "google" | "github";
  configured: boolean;
  source: "env" | "settings" | null;
  clientIdHint: string | null;
  redirectUri: string;
  console: string | null;
  steps: string[];
};

export type AgentDecisionRecord = {
  id: string;
  source: "cursor" | "claude" | "copilot" | "codex" | "ensemble" | "other";
  event: string;
  toolName: string;
  title: string;
  detail: {
    command?: string | null;
    input?: Record<string, unknown>;
    server?: string | null;
    model?: string | null;
    options?: string[];
    allowCustom?: boolean;
    taskId?: string;
    taskTitle?: string;
    jobId?: string;
    deviceId?: string;
    deviceName?: string;
    tier?: "ordinary" | "run_branch_push" | "high_risk";
    /** A risky allow (push, outside path, trust): the person confirms first. */
    confirm?: boolean;
    /** The option the agent recommends, one of `options`. */
    recommended?: string | null;
    /** A question from another tool (Claude Code's AskUserQuestion): each option's description. */
    optionDetails?: Array<{ label: string; description: string }>;
    /** More than one option may be picked. */
    multiSelect?: boolean;
    /** Short label the tool gave the question. */
    header?: string | null;
    /** A field of an agent's form: nobody answering cancels the form (hub-api workspace/ask-timers.ts). */
    form?: boolean;
    /** A node's question about its owner's computer (tool name `Computer tools`, hub-api node/device-tool-decisions.ts). */
    nodeTool?: {
      nodeSlug?: string;
      roomId?: string;
      planId?: string | null;
      deviceName?: string;
      capability?: string;
      label?: string;
      scope?: "folder" | "origin" | "app";
      screen?: "agent" | "owner";
      /** About one of the agent's own calls on the owner's AI plan, and what an answer covers. */
      own?: { what?: string; kind?: string | null } | null;
    };
  };
  sessionId: string | null;
  cwd: string | null;
  /** settled: answered in the tool's own window before anyone answered here. */
  status: "pending" | "decided" | "expired" | "settled";
  decision: "allow" | "deny" | null;
  /** `auto`: Ensemble answered because nobody did (Needs me's Decided for you). */
  scope: "once" | "session" | "always" | "auto" | null;
  reason: string | null;
  requestedAt: string;
  decidedAt: string | null;
  expiresAt: string;
  /** While ahead, its alert waits as the person is in its chat; it is in Needs me all the same (hub-api workspace/ask-timers.ts). */
  holdUntil?: string | null;
  /** When it alerted the person (at once, or when its hold ended): its deadline counts from then. */
  surfacedAt?: string | null;
  /** When Ensemble answers it if nobody has. Null: it waits for you. */
  decideAt?: string | null;
  /** The recommended option is the agent's own (Ensemble picks it at `decideAt`); false: only Ensemble's fallback; null: not known (an older computer). */
  recommendedByAgent?: boolean | null;
  /** Ensemble answered it: when, and the option it picked (null: it asked the agent to choose). */
  autoDecidedAt?: string | null;
  autoChoice?: string | null;
  /** Decided for you: its Code tab thread, else its run, else its task. */
  link?: string | null;
  /** In a shared space: false when only someone else (the runner, or the owner) may answer. */
  canAnswer?: boolean;
  runnerAccountId?: string | null;
  /** A run's request, for the space's owner: the session that asks. */
  origin?: SessionOrigin | null;
};

export type DecisionRuleRecord = {
  id: string;
  source: string;
  toolName: string;
  pattern: string;
  decision: "allow" | "deny";
  sessionId: string | null;
  createdAt: string;
};

// ── client ─────────────────────────────────────────────────────────────────

export const api = bindClient({
  version: (updates = false) => get<{ version: string; commit: string | null; mode: "local" | "web"; checked: boolean; releases: { desktop: { version: string; assets: Array<{ name: string; url: string }> } | null; cli: { version: string; assets: Array<{ name: string; url: string }> } | null } | null }>(`/api/version${updates ? "?updates=1" : ""}`),
  health: () => get<{ ok: boolean }>("/health"),
  shell: () =>
    get<{
      user: Me["user"];
      via: Me["via"];
      localOnly?: boolean;
      decisions: number;
      /** Ensemble Node approval cards waiting for the signed-in person. */
      nodeApprovals?: number;
      /** Everything Needs me holds (requests you can answer, waiting tasks, Node cards): read it with `needsMeCount` (lib/needs-me.ts). */
      needsMe?: number;
      /** When Needs me's Decided for you last got a question, null when it holds none: the sidebar's unread dot (lib/needs-me.ts `decidedUnread`). */
      decidedForYouAt?: string | null;
      attention: number;
      canUndo: boolean;
      canRedo: boolean;
      /** The action the top bar's Undo would reverse: the latest from the last few minutes. */
      undoLabel?: string | null;
      redoLabel?: string | null;
      onboardingComplete: boolean;
      verificationRequired?: boolean;
      highlights: string[];
      modules?: string | null;
      labels?: Record<string, string>;
      activeTemplateId?: string | null;
      onboardingTemplateId?: string | null;
      /** The Ensemble space this request ran in. */
      space?: {
        id: string;
        name: string;
        icon: string | null;
        primary: boolean;
        members?: number;
        /** Members and people with a shared item. Above zero, presence is sent. */
        collaborators?: number;
        /** Items in this space open to anyone with the link. */
        publicLinks?: number;
        /** Set when this is someone else's space, shared with you. */
        shared?: { owner: SharingPerson; role: "viewer" | "editor" } | null;
      };
      templateName?: string | null;
      seasonEnded?: { id: string; name: string } | null;
      devTools?: boolean;
      pageWidth?: number;
      /** May use this server's own Code folders (`/api/code/*`). False on Ensemble on the web except for its operator. */
      hostCode?: boolean;
    }>("/api/shell"),
  todayHome: (from: string, to: string) =>
    get<{
      tasks: TaskRecord[];
      deliverables: DeliverableRecord[];
      reminders: ReminderRecord[];
      events: CalendarEvent[];
      sync: Array<{ connector: string; lastSyncAt: string | null; lastError: string | null }>;
      calendarSources?: CalendarSourceState[];
      timezone: string;
    }>(`/api/today/home${qs({ from, to })}`),

  // tasks & board
  tasks: () => get<{ tasks: TaskRecord[] }>("/api/tasks"),
  boardTasks: () => get<{ tasks: TaskRecord[] }>("/api/tasks?board=default"),
  boards: () => get<{ boards: PageBoardRecord[] }>("/api/boards"),
  board: (id: string) => get<{ board: PageBoardRecord; pages: BoardPage[] }>(`/api/boards/${id}`),
  createBoard: (data: CreatePageBoard) => post<{ board: PageBoardRecord }>("/api/boards", data),
  patchBoard: (id: string, data: PatchPageBoard) => patch<{ board: PageBoardRecord }>(`/api/boards/${id}`, data),
  deleteBoard: (id: string) => del<void>(`/api/boards/${id}`),
  /** `task`: a task page in that column; `page` (default): a standalone page. */
  createBoardPage: (id: string, columnId: string, kind: "page" | "task" = "page") => post<{ page: BoardPage }>(`/api/boards/${id}/pages`, { columnId, kind }),
  assignPageBoard: (kind: "page" | "task", id: string, data: { boardId: string | null; columnId: string | null; beforeId?: string | null; afterId?: string | null }) =>
    put<{ page: BoardPage }>(`/api/pages/${kind}/${id}/board`, data),
  pageDirectory: () => get<{ pages: DirectoryPage[] }>("/api/pages?all=true"),
  searchPageDirectory: (q: string) => get<{ pages: DirectoryPage[] }>(`/api/pages${qs({ all: "true", q })}`),
  task: (id: string) => get<{ task: TaskRecord }>(`/api/tasks/${id}`),
  createTask: (data: Partial<TaskRecord> & { title: string }) =>
    post<{ task: TaskRecord; undoEntryId?: string | null }>("/api/tasks", { sourceKind: "manual", ...data }),
  patchTask: (id: string, data: Record<string, unknown>) => patch<{ task: TaskRecord; undoEntryId?: string | null }>(`/api/tasks/${id}`, data),
  /** `answered`: moving a task someone asked for in an Ensemble Node room out of Proposed answered that request. */
  moveTask: (id: string, data: { status: TaskStatus; beforeId?: string | null; afterId?: string | null }) =>
    post<{ task: { id: string }; undoEntryId?: string | null; answered?: string }>(`/api/tasks/${id}/move`, data),
  deleteTask: (id: string) => del<{ undoEntryId?: string | null }>(`/api/tasks/${id}`),
  taskRuns: (id: string) =>
    get<{ runs: Array<{ id: string; outcome: string | null; result: string | null; requestedModel: string | null; startedAt: string }> }>(
      `/api/tasks/${id}/runs`,
    ),
  page: (id: string) => get<PageRecord>(`/api/tasks/${id}/page`),
  savePage: (id: string, data: { revision: number; content: unknown; notes?: string }) =>
    put<PageRecord>(`/api/tasks/${id}/page`, data),
  pages: () => get<{ pages: StandalonePageSummary[] }>("/api/pages"),
  /** Pages whose title or text contains `query`, each with a snippet. */
  searchPages: (query: string) => get<{ pages: StandalonePageSummary[] }>(`/api/pages${qs({ q: query })}`),
  deletePages: (pageIds: string[]) => post<{ deleted: number; undoEntryId: string | null }>("/api/pages/delete-many", { pageIds }),
  /** A new page; with a parent page or task it nests inside it (`/page`). */
  createPage: (body: { parentId?: string; parentTaskId?: string; title?: string } = {}) => post<{ page: StandalonePageSummary }>("/api/pages", body),
  convertPage: (kind: "page" | "task", id: string, revision: number) =>
    post<{ kind: "page" | "task"; id: string; pageId: string }>(`/api/pages/${kind}/${id}/convert`, { revision }),
  renamePage: (id: string, title: string) => patch<{ page: StandalonePageSummary }>(`/api/pages/${id}`, { title }),
  /** A note's labels: names from its board's list; a new name is added to it. */
  setPageLabels: (id: string, labels: string[]) => patch<{ labels: string[] }>(`/api/pages/${id}`, { labels }),
  deletePage: (id: string) => del<void>(`/api/pages/${id}`),
  standalonePage: (id: string) => get<StandalonePageRecord>(`/api/pages/${id}`),
  /** A page in Trash, to read before restoring it. The owner only. */
  trashedPage: (id: string) => get<StandalonePageRecord & { deletedAt: string }>(`/api/pages/${id}?trashed=1`),
  /** Live co-editing (`components/editor/collab.ts`): join, the steps since a version, and sending steps. */
  collabJoin: (kind: "page" | "task", id: string, options: { stored?: boolean; start?: boolean } = {}) => get<CollabJoin>(`${collabPath(kind, id)}${qs({ stored: options.stored ? 1 : undefined, start: options.start ? 1 : undefined })}`),
  collabSince: (kind: "page" | "task", id: string, epoch: string, version: number) => get<CollabBatch>(`${collabPath(kind, id)}${qs({ epoch, version })}`),
  collabSend: (kind: "page" | "task", id: string, body: CollabSend) => request<CollabBatch>(collabPath(kind, id), { method: "POST", json: body, surviveNavigation: true }),
  saveStandalonePage: (id: string, data: { revision: number; content: unknown; notes?: string }) =>
    put<StandalonePageRecord>(`/api/pages/${id}`, data),
  undo: (entryId?: string) => post<{ label: string; entryId: string } | undefined>("/api/undo", entryId ? { entryId } : {}),
  redo: (entryId?: string) => post<{ label: string; entryId: string } | undefined>("/api/redo", entryId ? { entryId } : {}),

  // today
  deliverables: (includeCompleted = false) =>
    get<{ deliverables: DeliverableRecord[] }>(`/api/deliverables${qs({ includeCompleted })}`),
  createDeliverable: (data: { title: string; projectId: string; due?: string | null }) =>
    post<{ deliverable: DeliverableRecord }>("/api/deliverables", data),
  patchDeliverable: (id: string, data: Record<string, unknown>) => patch(`/api/deliverables/${id}`, data),
  reminders: () => get<{ reminders: ReminderRecord[] }>("/api/reminders"),
  createReminder: (data: { title: string; dueDate: string; dueTime?: string | null; timeZone?: string }) =>
    post("/api/reminders", data),
  dismissReminder: (id: string) => post(`/api/reminders/${id}/dismiss`),
  calendar: (from: string, to: string, tz?: string) => get<CalendarPayload>(`/api/calendar${qs({ from, to, tz })}`),
  syncCalendars: () => post<CalendarSyncResult>("/api/calendar/sync"),
  calendarFeeds: () => get<{ feeds: CalendarFeed[] }>("/api/calendar/feeds"),
  addCalendarFeed: (data: { url: string; name?: string }) => post<{ feed: CalendarFeed; events: number; warning?: string }>("/api/calendar/feeds", data),
  renameCalendarFeed: (id: string, name: string) => patch<{ feed: CalendarFeed }>(`/api/calendar/feeds/${encodeURIComponent(id)}`, { name }),
  removeCalendarFeed: (id: string) => del<void>(`/api/calendar/feeds/${encodeURIComponent(id)}`),

  // account
  authStatus: () => get<{
    hasAccounts: boolean; bypass: boolean; signup: "open" | "closed" | "allowlist";
    providers: Array<"google" | "github" | "microsoft">; emailConfigured: boolean; emailSignupAvailable?: boolean; turnstileSiteKey: string | null;
  }>("/api/auth/status"),
  me: () => get<Me>("/api/auth/me"),
  signup: (data: { email: string; password: string; name: string; turnstileToken?: string }) =>
    post<{ user: Me["user"]; firstAccount: boolean; verificationSent: boolean; verificationRequired: boolean }>("/api/auth/signup", data),
  login: (data: { email: string; password: string }) => post<{ user: Me["user"] }>("/api/auth/login", data),
  logout: () => post<void>("/api/auth/logout"),
  updateMe: (data: { name?: string; password?: string; current?: string; avatar?: string | null; handwritingAi?: boolean }) => patch<{ user: Me["user"] }>("/api/auth/me", data),
  updateProfile: (data: ProfileInput) => put<{ user: Me["user"]; profile: Profile }>("/api/auth/profile", data),
  verifyEmail: (code: string) => post<{ verified: boolean }>("/api/auth/verify-email", { code }),
  resendVerification: () => post<{ sent: boolean }>("/api/auth/resend-verification"),
  forgotPassword: (email: string) => post<{ message: string }>("/api/auth/forgot", { email }),
  resetPassword: (token: string, password: string) => post<{ reset: boolean }>("/api/auth/reset", { token, password }),
  identities: () => get<{
    identities: Array<{ provider: "google" | "github" | "microsoft"; email: string | null; createdAt: string }>;
    providers: Array<"google" | "github" | "microsoft">;
  }>("/api/auth/identities"),
  unlinkIdentity: (provider: string, current?: string) => request<void>(`/api/auth/identities/${encodeURIComponent(provider)}`, { method: "DELETE", json: { current } }),
  exportAccount: () => get<Record<string, unknown>>("/api/auth/export"),
  deleteAccount: (current?: string) => request<void>("/api/auth/account", { method: "DELETE", json: { confirmation: "DELETE", current } }),
  eventsTicket: () => post<{ ticket: string }>("/api/events/ticket", { client: liveClientId() }),
  tokens: () => get<{ tokens: ApiTokenRecord[] }>("/api/tokens"),
  createToken: (name: string) => post<{ id: string; token: string }>("/api/tokens", { name }),
  revokeToken: (id: string) => del<void>(`/api/tokens/${id}`),
  setTokenToolsOff: (id: string, toolsOff: string[]) => patch<{ toolsOff: string[] }>(`/api/tokens/${id}`, { toolsOff }),
  /** Connected apps and servers with their tools, for the Tools picker (assistant/tool-catalog.ts). */
  toolCatalog: () => get<ToolCatalog>("/api/tools"),
  connectBridge: () => get<ConnectBridge>("/api/connect/bridge"),
  mcpOAuthConsent: (id: string) => get<McpOAuthConsent>(`/api/mcp-oauth/consent${qs({ request: id })}`),
  decideMcpOAuth: (body: McpOAuthDecision) => post<{ redirect: string }>("/api/mcp-oauth/consent", body),
  mcpOAuthConnections: () => get<McpOAuthConnections>("/api/mcp-oauth/connections"),
  disconnectMcpOAuth: (id: string, csrf: string) => del<{ ok: true }>(`/api/mcp-oauth/connections/${id}`, { csrf }),
  setMcpOAuthToolsOff: (id: string, csrf: string, toolsOff: string[]) => patch<{ toolsOff: string[] }>(`/api/mcp-oauth/connections/${id}`, { csrf, toolsOff }),
  /** The desktop app's own MCP command for editors on this computer (local runtime only). */
  desktopMcp: () => get<{ command: string; args: string[] }>("/api/desktop/mcp"),
  createBridgeToken: (name?: string, canWrite = true, canUseApps = true) =>
    post<{ id: string; token: string; prefix: string; canWrite: boolean; canUseApps: boolean }>("/api/connect/token", { ...(name ? { name } : {}), canWrite, canUseApps }),
  cliAuthRequest: (code: string) => get<CliAuthRequest>(`/api/cli/auth/request${qs({ code })}`),
  approveCliAuth: (body: { userCode: string; scopes: CliAuthScope[]; decision: CliAuthDecision; canWrite?: boolean; canUseApps?: boolean }) =>
    post<{ ok: true; scopes: CliAuthScope[] }>("/api/cli/auth/approve", body),

  // editor decisions (Needs me router). The Hub's list: a node's own requests stay on Node (hub-api node/needs-me.ts).
  decisions: (status: "pending" | "recent" = "pending") =>
    get<{ decisions: AgentDecisionRecord[] }>(`/api/decisions${qs({ status, surface: "hub" })}`),
  decideAgent: (id: string, data: { decision: "allow" | "deny"; scope: "once" | "session" | "always"; reason?: string; confirmed?: boolean }) =>
    post<{ decision: AgentDecisionRecord }>(`/api/decisions/${id}/decide`, data),
  /** Needs me's Decided for you: questions Ensemble answered because nobody did, newest first. */
  decidedForYou: () => get<{ decisions: AgentDecisionRecord[] }>(`/api/decisions${qs({ status: "auto", surface: "hub" })}`),
  dismissDecided: (id: string) => post<void>(`/api/decisions/${id}/dismiss`, {}),
  decisionRules: () => get<{ rules: DecisionRuleRecord[] }>("/api/decision-rules"),
  deleteDecisionRule: (id: string) => del<void>(`/api/decision-rules/${id}`),
  editorSetup: () => get<{ node: string; script: string; apiUrl: string; local?: boolean; connected?: string[] }>("/api/editors/setup"),
  connectEditor: (target: string, remove = false) => post<{ ok: boolean; message: string; connected: string[] }>("/api/editors/connect", { target, remove }),
  agentApps: () => get<{ available: boolean; agents: AgentPresence[]; targets: HandoffTarget[] }>("/api/agent/apps"),
  handoff: (data: HandoffInput) => post<{ id: string; marker: string; folder: string; opened: boolean; url: string | null; prompt: string }>("/api/agent/handoff", data),
  handoffs: (taskId?: string) => get<{ handoffs: HandoffRecord[] }>(`/api/agent/handoffs${taskId ? qs({ taskId }) : ""}`),
  closeHandoff: (id: string) => post<void>(`/api/agent/handoffs/${id}/close`, {}),

  // connectors
  connectorApps: () => get<{ apps: ConnectorApp[]; canEdit: boolean; mcpRedirectUri?: string }>("/api/connectors/apps"),
  saveConnectorApp: (provider: string, data: { clientId: string; clientSecret: string }) =>
    put(`/api/connectors/apps/${provider}`, data),
  startConnect: (provider: string, returnTo?: string) =>
    get<{ url: string }>(`/api/connectors/${provider}/start${qs({ returnTo })}`),
  connectToken: (provider: string, token: string) => post<{ ok: boolean; account: string }>(`/api/connectors/${provider}/token`, { token }),
  disconnect: (provider: string) => del<void>(`/api/connectors/${provider}`),

  // model keys
  modelKeys: () => get<{ credentials: ModelKey[] }>("/api/model-keys"),
  saveModelKey: (provider: string, apiKey: string) => put<{ ok: boolean; models: number }>(`/api/model-keys/${provider}`, { apiKey }),
  removeModelKey: (provider: string) => del<void>(`/api/model-keys/${provider}`),
  testModel: (tier: Complexity) =>
    post<{ ok: boolean; model: string; text: string; tokensIn: number | null; tokensOut: number | null; ms: number }>("/api/models/test", { tier }),

  // needs me
  waitingTasks: () => get<{ tasks: TaskRecord[] }>("/api/tasks?needsMe=true"),
  /** My Ensemble Node nodes and crews a task can be given to (hosted Ensemble only). */
  nodeAssignable: () => get<NodeAssignable>("/api/node/assignable"),
  /** The Nodes shelf item: top three faces, Node's website, what waits and who works (hosted Ensemble only). */
  nodeShelf: () => get<NodeShelf>("/api/node/shelf"),
  /** My conversations in Ensemble Node, newest first: Ask a node, Search and jump, chat links (hosted Ensemble only). */
  nodeChats: () => get<NodeChats>("/api/node/chats"),
  /** What a node does for this task that a change of owner would stop; null when it has not started. */
  nodeTaskWork: (taskId: string) => get<{ work: NodeTaskWork | null }>(`/api/node/tasks/${encodeURIComponent(taskId)}/work`),
  /** Ensemble Node's approval cards: the same Needs me as on Node (hosted Ensemble only). */
  nodeApprovals: () => get<{ approvals: NodeApprovalCard[]; nodeUrl: string | null }>("/api/node/approvals"),
  /** The card afterwards: back at `pending` with its `error` when what it asked for failed. */
  settleNodeApproval: (id: string, decision: "approve" | "discard") => post<{ message: Pick<NodeApprovalCard, "id" | "body" | "data"> }>(`/api/node/approvals/${id}`, { decision }),
  /** One Node message the person may see (a computer question's card: its latest call and every node that asked). */
  nodeMessage: (id: string) => get<{ message: { id: string; roomId: string; body: string; data: Record<string, unknown> } }>(`/api/node/messages/${encodeURIComponent(id)}`),
  /** Where a node's secret request goes: the computer and its key, for a box sealed in this browser (docs/35 §8.7). */
  nodeSecretTarget: (id: string) => get<SecretTarget>(`/api/node/secrets/${id}`),
  /** The answer to a node's secret request: sealed for the computer (or, for an older one, the value over HTTPS); never stored by Ensemble on the web. */
  saveNodeSecret: (id: string, answer: SecretAnswer) => post(`/api/node/secrets/${id}`, answer),
  /** A sign-in card's computer, its key for a login typed here, and what it offers (B11). */
  nodeLoginTarget: (id: string) => get<LoginTarget>(`/api/node/logins/${id}`),
  /** The answer to a sign-in card: a button, or a login sealed in this browser for the computer. */
  answerNodeLogin: (id: string, answer: LoginAnswer) => post<{ message: { data: NodeApprovalCard["data"] }; result: { status: string; message?: string } }>(`/api/node/logins/${id}`, answer),

  // context
  entities: () => get<{ entities: Entity[] }>("/api/entities"),
  people: () => get<{ people: PersonRecord[] }>("/api/people"),
  createPerson: (data: { name: string; email?: string; role?: string; relationship?: string }) => post("/api/people", data),
  patchPerson: (id: string, data: Record<string, unknown>) => patch(`/api/people/${id}`, data),
  deletePerson: (id: string) => del<{ undoEntryId?: string | null }>(`/api/people/${id}`),
  projects: () => get<{ projects: ProjectRecord[] }>("/api/projects"),
  project: (id: string) => get<{ project: ProjectDetail }>(`/api/projects/${id}`),
  createProject: (data: { name?: string; summary?: string } = {}) => post<{ project: { id: string; name: string } }>("/api/projects", data),
  patchProject: (id: string, data: Record<string, unknown>, base?: SaveObject) => patch<{ ok: boolean; project: { content: PageDocument | null; notes: string } }>(`/api/projects/${id}`, data, base),
  deleteProject: (id: string) => del<{ undoEntryId?: string | null; threads?: number }>(`/api/projects/${id}`),
  repos: () => get<{ repos: RepoRecord[] }>("/api/repos"),
  addRepo: (fullName: string) => post("/api/repos", { fullName }),
  patchRepo: (id: string, data: Record<string, unknown>) => patch(`/api/repos/${id}`, data),
  deleteRepo: (id: string) => del<void>(`/api/repos/${id}`),
  preferences: () => get<{ preferences: PreferenceRecord[] }>("/api/preferences"),
  /** `undo`: a label for the undo history (a tile layout change); the answer then names the entry. */
  putPreference: (key: string, value: unknown, undo?: string, base?: SaveObject) =>
    put<{ preference: PreferenceRecord; undoEntryId?: string | null }>(preferencePath(key), undo ? { value, undo } : { value }, base),
  setModules: (id: string, on: boolean) => put<{ modules: string }>("/api/settings/modules", { id, on }),
  deletePreference: (key: string) => serialWrite(preferencePath(key), () => del(preferencePath(key))),
  /** `exclude: "uploads"` leaves out uploaded files; `before` is the previous page's `nextCursor`. */
  artifacts: (params: { kind?: string; q?: string; take?: number; exclude?: "uploads"; before?: string } = {}) =>
    get<{
      artifacts: ArtifactRecord[];
      counts: Array<{ kind: string; count: number }>;
      sync: Array<{ connector: string; lastSyncAt: string | null; itemCount: number; lastError: string | null }>;
      nextCursor: string | null;
    }>(`/api/artifacts${qs(params)}`),
  graph: (includeCompleted = false, around?: { focus: string; depth?: 1 | 2 }) =>
    get<{ nodes: GraphNode[]; edges: GraphEdge[]; focus?: { id: string; depth: number } }>(
      `/api/context/graph${qs({ includeCompleted, focus: around?.focus, depth: around?.depth })}`,
    ),
  /** One record and what links to it. `rel` with `offset` pages one relation. */
  contextItem: (ref: string, page: { rel?: string; limit?: number; offset?: number } = {}) =>
    get<ContextItemResponse>(`/api/context/item${qs({ ref, ...page })}`),

  // skills
  skills: () => get<{ skills: SkillRecord[] }>("/api/skills"),
  /** Every skill without bodies or versions: the Library's list. */
  skillList: () => get<{ skills: SkillSummary[] }>("/api/skills?view=list"),
  /** Ensemble's own skills for agents, read-only: what each says, for the Agents tab (docs/04 §2.3). */
  ensembleSkills: () => get<{ skills: EnsembleSkill[] }>("/api/skills/ensemble"),
  /** Adds skills fetched from their sources, turned on; one already there from the same source comes back in `already`. */
  addLibrarySkills: (items: LibrarySkillInput[]) => request<AddLibrarySkillsResult>("/api/skills/library", { method: "POST", json: { items }, surviveNavigation: true }),
  /** A library skill's newer text from its source; `expectedVersion` is the version on screen (409 when it changed since). */
  updateLibrarySkill: (id: string, input: { body: string; source: SkillSource; license?: string | null; expectedVersion: number }) => request<{ skill: SkillRecord }>(`/api/skills/${id}/update`, { method: "POST", json: input, surviveNavigation: true }),
  /**
   * "Replace yours" (a name in use): the library skill takes another source's text and source. 409 with
   * `id` (ApiError `data`) when another skill in the library already comes from that source.
   */
  replaceLibrarySkill: (id: string, input: { body: string; source: SkillSource; license?: string | null; expectedVersion: number }) => request<{ skill: SkillRecord }>(`/api/skills/${id}/replace`, { method: "POST", json: input, surviveNavigation: true }),
  /**
   * The newest commit seen at a library skill's source: send `upstream` for the rows `checkUpstream` marks
   * `record`. The daily check runs while the person opens skills (links): the save is not cancelled by that.
   */
  recordSkillUpstream: (id: string, upstream: SkillUpstream) => request<{ skill: SkillSummary }>(`/api/skills/${id}/upstream`, { method: "PATCH", json: { upstream }, surviveNavigation: true }),
  skill: (id: string) => get<{ skill: SkillRecord }>(`/api/skills/${encodeURIComponent(id)}`),
  /** Skills whose name, description or text has the words (`/api/context/search`: enabled skills, ranked, at most 30). */
  searchSkills: (q: string, signal?: AbortSignal) => request<{ terms: string[]; hits: Array<{ kind: string; id: string; why: string[] }> }>(`/api/context/search?${new URLSearchParams({ q, kinds: "skill", limit: "50" })}`, { signal }),
  morningBrief: () => get<{ routine: Routine | null; enabled: boolean; brief: string | null }>("/api/brief/today"),
  createSkill: (name: string) => post<{ skill: SkillRecord }>("/api/skills", { name }),
  patchSkill: (id: string, data: Record<string, unknown>) => patch<{ skill: SkillRecord }>(`/api/skills/${id}`, data),
  /**
   * The instructions typed, compared with `base`: the copy the editor started from, not the skill as last
   * read (409 `SAVE_CONFLICT`, for the person to choose, when its text changed elsewhere since). Still sent
   * when the person opens another skill or page while it is on its way.
   */
  saveSkillBody: (id: string, body: string, base: Pick<SkillRecord, "body">) => request<{ skill: SkillRecord }>(`/api/skills/${id}`, { method: "PATCH", json: { body }, base: { body: base.body }, surviveNavigation: true }),
  /** To Trash; `undoEntryId` undoes it (`POST /api/undo`), and Trash restores it. */
  deleteSkill: (id: string) => del<{ undoEntryId?: string | null } | undefined>(`/api/skills/${id}`),
  /** `expectedVersion`: the version on screen; the API refuses (409) when the skill changed since. */
  restoreSkill: (id: string, version: number, expectedVersion?: number) => post<{ skill: SkillRecord }>(`/api/skills/${id}/restore`, { version, ...(expectedVersion ? { expectedVersion } : {}) }),
  /**
   * The body typed last, as the tab closes: a raw keepalive request, outside `request`, so the guard
   * that aborts in-flight requests on `pagehide` (fetch-cancel.ts) cannot cancel it.
   */
  saveSkillOnLeave: (id: string, body: string) => {
    try {
      void fetch(`${API}/api/skills/${id}`, {
        method: "PATCH",
        keepalive: true,
        credentials: "include",
        headers: { "Content-Type": "application/json", ...itemViewHeaders() },
        body: JSON.stringify({ body }),
      }).catch(() => undefined);
    } catch {
      // No fetch while the document is torn down.
    }
  },
  /** The space's agent roles, the lead's first, then in the person's order, each with its skills that still exist. */
  roles: () => get<{ roles: AgentRoleRecord[] }>("/api/roles"),
  /**
   * A new role. With `templateId` (a catalog role, @ensemble/skill-library) the template's fields fill what is
   * not given and its name gets a number when taken; add the template's skills to the Library first and pass
   * their ids as `skillIds`. 409 at 100 roles, or for a second lead.
   */
  createRole: (data: Partial<AgentRoleInput> & { templateId?: string }) => post<{ role: AgentRoleRecord }>("/api/roles", data),
  /**
   * Only the fields given change; the role as last read goes as `_base` (409 `SAVE_CONFLICT` on a clash). No agent
   * clears model and effort. One at a time per role, each against the role as the last answer left it, so typing
   * never clashes with its own save; a save on its way survives opening another page.
   */
  patchRole: (id: string, data: AgentRolePatch) => serialWrite(`/api/roles/${id}`, () => request<{ role: AgentRoleRecord }>(`/api/roles/${id}`, { method: "PATCH", json: data, base: knownRecords.get(`/api/roles/${id}`), surviveNavigation: true })),
  /** To Trash; `undoEntryId` undoes it (`POST /api/undo`), and Trash restores it. After the role's saves on their way. */
  deleteRole: (id: string) => serialWrite(`/api/roles/${id}`, () => del<{ undoEntryId: string }>(`/api/roles/${id}`)),
  /** The roles in `ids` first, in that order; the rest after them as they were. */
  reorderRoles: (ids: string[]) => post<{ roles: AgentRoleRecord[] }>("/api/roles/reorder", { ids }),
  /** The instructions typed last, as the tab closes (see `saveSkillOnLeave`). */
  saveRoleOnLeave: (id: string, instructions: string) => {
    try {
      void fetch(`${API}/api/roles/${id}`, {
        method: "PATCH",
        keepalive: true,
        credentials: "include",
        headers: { "Content-Type": "application/json", ...itemViewHeaders() },
        body: JSON.stringify({ instructions }),
      }).catch(() => undefined);
    } catch {
      // No fetch while the document is torn down.
    }
  },

  // runs & workspace
  /** Recent runs: a page of the runs nothing listed started (`tops` of them, of `total`), each with the runs it started. */
  runs: (take = 20, skip = 0) => get<{ runs: RunSummary[]; total: number; tops: number }>(`/api/runs${qs({ take, ...(skip ? { skip } : {}), tree: 1 })}`),
  run: (id: string) => get<{ run: RunDetail; job: RunJob | null }>(`/api/runs/${id}`),
  runFeedback: (id: string, text: string, start: boolean) => post<{ jobId: string | null }>(`/api/runs/${id}/feedback`, { id: crypto.randomUUID(), text, start }),
  deleteRun: (id: string) => del(`/api/runs/${id}`),
  /** Undoes deleteRun. */
  restoreRun: (id: string) => post<void>(`/api/runs/${id}/restore`),
  /** Live jobs only: Runs shows stopped and finished work in its history. */
  workspace: () => get<WorkspaceBoard>("/api/workspace?live=1"),
  /** `threadId`: the task went to a team, whose lead works in that Agents thread (`jobId` is the lead's first turn). */
  assign: (data: AssignInput) => post<{ jobId: string; threadId?: string }>("/api/agent/assign", data),
  /** Every thread of the Code tab's agent, newest first (each with its place). */
  codeThreads: () => get<{ threads: CodeThread[] }>("/api/agent/threads"),
  /** The sessions the person's nodes manage, for the Agents tab (#493). */
  agentsTabNodes: () => get<AgentsTabNodes>("/api/node/agents-tab"),
  /** One of those sessions, with its recent turns. */
  nodeSession: (id: string) => get<{ session: { id: string; runs: NodeSessionRun[] } }>(`/api/node/sessions/${encodeURIComponent(id)}`),
  /** Stops a node's session from the Agents tab: its node hears it on its work board. */
  stopNodeSession: (id: string) => post<{ ok: true }>(`/api/node/sessions/${encodeURIComponent(id)}/control`, { action: "stop", from: "agents" }),
  /** Takes a node's session back as a new Agents-tab thread, with this message as its next turn; the node lets it go. */
  continueNodeSession: (id: string, message: string) => post<{ thread: { id: string; title: string; createdAt: string; updatedAt: string }; jobId: string }>(`/api/node/sessions/${encodeURIComponent(id)}/continue`, { message }),
  /** Hands an Agents-tab thread to a node: it takes the session over, or watches the turn at work and reports. */
  handThreadToNode: (threadId: string, data: { nodeId: string; mode: "take_over" | "watch"; note?: string }) =>
    post<{ nodeId: string; roomId: string; href: string; sessionId: string; watching: string | null }>(`/api/node/agent-threads/${encodeURIComponent(threadId)}/hand-over`, data),
  /** The threads deleted in the last 7 days, the Bin. */
  codeThreadBin: () => get<{ threads: CodeThread[] }>("/api/agent/threads?bin=1"),
  restoreCodeThread: (id: string) => post<{ ok: true }>(`/api/agent/threads/${id}/restore`),
  purgeCodeThread: (id: string) => del<void>(`/api/agent/threads/${id}`),
  /** A thread with no folder works in a new folder in that computer's Ensemble workspace. */
  createCodeThread: (data: { folder: string | null; deviceId?: string; title: string; message?: string; projectId?: string | null }) => post<{ thread: CodeThread }>("/api/agent/threads", data),
  codeProjects: () => get<{ projects: AgentsProject[] }>("/api/agent/projects"),
  /** A new Ensemble project by its name, or one that exists by its id, into the Agents sidebar. */
  addCodeProject: (data: ({ name: string } | { id: string }) & { folder?: string | null; deviceId?: string | null }) => post<{ project: AgentsProject }>("/api/agent/projects", data),
  setCodeProjectFolder: (id: string, data: { folder: string | null; deviceId?: string | null }) => serialWrite(`/api/agent/projects/${id}`, () => patch<{ project: AgentsProject }>(`/api/agent/projects/${id}`, data)),
  /**
   * The team a project's new threads start with; null for none. Its roles must be this space's. One write at a
   * time per project. A project off the sidebar with no threads stays off it (project null).
   */
  setCodeProjectTeam: (id: string, team: TeamChoice | null) =>
    serialWrite(`/api/agent/projects/${id}`, () => request<{ project: AgentsProject | null }>(`/api/agent/projects/${id}`, { method: "PATCH", json: { team }, surviveNavigation: true })),
  removeCodeProject: (id: string) => serialWrite(`/api/agent/projects/${id}`, () => del<{ ok: true }>(`/api/agent/projects/${id}`)),
  /**
   * `toolsOff` and `team` are the latest turn's: the next turn carries them on (null team: no turn chose one). A lead's
   * thread also has its team (`children`, the lead's `plan`, the roles' `reports` newest first, their asks waiting for the
   * person, `teamAsks`, and Ensemble's `wakes` of the lead since the person's last message); a role's child thread has its
   * lead (`parent`), its `role` and its title without the role (`roleTitle`).
   */
  codeThread: (id: string) =>
    get<{
      thread: { id: string; title: string; place: CodeThreadPlace; toolsOff?: string[]; skills?: ThreadSkills | null; team?: TeamChoice | null; parent?: { id: string; title: string } | null; forkedFrom?: { id: string; title: string } | null; role?: { id: string; name: string } | null; roleTitle?: string };
      turns: CodeTurn[];
      asks?: AgentDecisionRecord[];
      children?: TeamChild[];
      plan?: TeamPlanStep[] | null;
      reports?: TeamReport[];
      teamAsks?: TeamAsk[];
      wakes?: { count: number; max: number };
    }>(`/api/agent/threads/${id}`),
  /** Stops a lead thread's roles at work (its children), not the lead: the team strip's "Stop team". */
  stopCodeTeam: (id: string) => post<{ stopped: number }>(`/api/agent/threads/${id}/team/stop`),
  /**
   * The thread is open on screen (`open`) or closed: what its agent asks while it is open waits in it first, then goes to
   * Needs me. `client` is this window's id (lib/window-client.ts): closing it here leaves another window's mark alone.
   */
  watchCodeThread: (id: string, open = true) => post<void>(`/api/agent/threads/${id}/watch`, { open, client: windowClient() }),
  /**
   * One browser tab of Code is in front of the person, or no longer, by its own `tab` id: a thread's finished turn notifies
   * only while no tab is; on the Agents tab (`surface: "agents"`) a thread's ask also holds its alert in the thread.
   */
  codePresence: (present: boolean, tab: string, surface: "agents" | "editor") => post<void>("/api/agent/code-presence", { present, tab, surface }),
  /** A message while a turn works: taken into a turn not started yet, else it steers the one at work. */
  steerCodeThread: (id: string, data: { jobId: string; turn: Omit<AssignInput, "taskId"> }) => post<{ jobId: string; delivery: "amended" | "steered" | "queued" }>(`/api/agent/threads/${id}/steer`, data),
  /** A new thread from one of a thread's turns: its first message starts a new session with a handoff record of the thread so far. */
  forkCodeThread: (id: string, data: { jobId: string; turn: Omit<AssignInput, "taskId"> }) => post<{ thread: Pick<CodeThread, "id" | "title" | "createdAt" | "updatedAt">; jobId: string }>(`/api/agent/threads/${id}/fork`, data),
  /** Keeps a finished turn's reply in Ensemble (a page, a task, meeting notes or a deliverable), marked as the agent's. */
  keepCodeTurn: (threadId: string, data: { jobId: string } & KeepTarget) => post<{ page: KeptPage }>(`/api/agent/threads/${threadId}/save`, data),
  taskJobs: (taskId: string) => get<{ jobs: AgentJob[]; team?: TaskTeam | null }>(`/api/agent/jobs${qs({ taskId })}`),
  job: (id: string) =>
    get<{ job: AgentJob & { instructions: string; networkAccess: boolean; sandbox?: Partial<SandboxCaps> & { effective: boolean; where?: "device" | "server" } }; events: JobEvent[]; log?: string }>(`/api/agent/jobs/${id}`),
  jobFiles: (id: string) => get<JobFiles>(`/api/agent/jobs/${id}/files`),
  /** A changed file's copy from when the run ended, or (live) read now from the task's folder. */
  jobFile: (id: string, path: string, live = false) =>
    get<{ source: "stored" | "live"; file: FolderFile; status?: string; at?: string }>(`/api/agent/jobs/${id}/file${qs({ path, live: live ? 1 : undefined })}`),
  /** One folder of the task's folder, read now (from the computer that ran it). */
  jobTree: (id: string, path = "") => get<{ listing: FolderListing }>(`/api/agent/jobs/${id}/tree${qs({ path })}`),
  jobLogs: (id: string, after?: number) => get<{ chunks: Array<{ seqFrom: number; seqTo: number; text: string; bytes: number; at: string }> }>(`/api/agent/jobs/${id}/logs${qs({ after })}`),
  devices: () =>
    get<{
      serverRunner: boolean;
      devices: Array<{
        id: string;
        name: string;
        platform: string;
        appVersion: string | null;
        capabilities: unknown;
        folders: string[];
        lastSeenAt: string | null;
        createdAt: string;
        online: boolean;
        /** The key the web encrypts secrets for, pinned at pairing, and whether the computer now reports another (docs/35 §8.7). */
        sealKey?: { kid: string; fingerprint: string } | null;
        sealKeyMismatch?: boolean;
      }>;
      /** On the desktop app's own Hub: the agents' clouds this computer can start runs in (docs/43). Null elsewhere. */
      localCloud?: { cloudAgents: import("@ensemble/shared-types").CloudAgentState[] } | null;
    }>("/api/devices"),
  /** The person's AI subscriptions on their computers (docs/30 §8). */
  subscriptions: () => get<SubscriptionsView>("/api/subscriptions"),
  shelfAgents: () => get<{ providers: SubscriptionProvider[] }>("/api/subscriptions?view=shelf"),
  checkSubscriptions: (deviceId: string) => post<{ sent?: boolean; agents?: SubscriptionAgent[] }>("/api/subscriptions/check", { deviceId }),
  /** The plans' usage on the person's computers, or on one of them. */
  planUsage: (deviceId?: string | null) => get<PlanUsageView>(`/api/subscriptions/usage${deviceId ? `?deviceId=${encodeURIComponent(deviceId)}` : ""}`),
  refreshPlanUsage: (deviceId: string) => post<{ sent: boolean }>("/api/subscriptions/usage/refresh", { deviceId }),
  signInSubscription: (deviceId: string, agent: SubscriptionProvider) => post<{ message: string }>("/api/subscriptions/sign-in", { deviceId, agent }),
  /** Installs the agent with the vendor's installer on a computer that has only its app, then signs in. */
  setUpSubscription: (deviceId: string, agent: SubscriptionProvider) => post<{ message: string }>("/api/subscriptions/set-up", { deviceId, agent }),
  pairDevice: () => post<{ code: string; expiresAt: string }>("/api/devices/pair", {}),
  renameDevice: (id: string, name: string) => patch(`/api/devices/${id}`, { name }),
  revokeDevice: (id: string) => del<void>(`/api/devices/${id}`),
  /** `team: false` stops the turn and leaves a team it leads at work ("Stop and send"); left out, its team stops too. */
  stopJob: (id: string, options: { team?: boolean } = {}) => post(`/api/agent/jobs/${id}/stop`, options.team === undefined ? undefined : { team: options.team }),
  retryJob: (id: string) => post<{ jobId: string }>(`/api/agent/jobs/${id}/retry`),
  workspaceGuard: () => get<{ root: string; sandboxAvailable: boolean; sandbox: SandboxCaps }>("/api/workspace/guard"),
  sandboxStatus: (refresh = false) => get<{ sandbox: SandboxCaps }>(`/api/sandbox${refresh ? "?refresh=1" : ""}`),
  /** Windows asks for permission once; elsewhere it re-checks. Only the computer itself can do this. */
  setupSandbox: () => post<{ ok: boolean; message: string; sandbox: SandboxCaps }>("/api/sandbox/setup", {}),
  /** Earlier code runs on this server that a new run can continue in the same folder; the task's own first. */
  checkouts: (taskId?: string) => get<{ checkouts: EarlierRun[] }>(`/api/workspace/checkouts${taskId ? `?taskId=${encodeURIComponent(taskId)}` : ""}`),
  /** The same for a paired computer: runs that ran (or will run) there, under any pairing of it. */
  earlierRuns: (deviceId: string, taskId?: string) =>
    get<{ checkouts: EarlierRun[] }>(`/api/agent/earlier-runs?deviceId=${encodeURIComponent(deviceId)}${taskId ? `&taskId=${encodeURIComponent(taskId)}` : ""}`),
  resolveFolder: (path: string) => post<{ path: string; git: boolean; branch: string | null }>("/api/workspace/resolve-folder", { path }),
  trustedFolders: () => get<{ folders: Array<{ id: string; path: string; createdAt: string }> }>("/api/workspace/trust"),
  trustSharing: () => get<TrustSharing>("/api/workspace/trust/sharing"),
  setTrustSharing: (enabled: boolean) => put<TrustSharing>("/api/workspace/trust/sharing", { enabled }),
  pickFolder: () => post<{ path: string; git: boolean } | undefined>("/api/workspace/pick-folder"),
  branches: (path: string) => get<{ branches: string[] }>(`/api/workspace/branches${qs({ path })}`),
  agentState: () => get<AgentState>("/api/agent/state"),
  remote: () => get<RemoteMac>("/api/remote"),
  saveRemote: (body: { enabled?: boolean; acceptWebApprovals?: boolean; browseFiles?: boolean; webEdit?: boolean; webTerminal?: boolean; apiBase?: string | null; deviceName?: string }) => put<RemoteMac>("/api/remote", body),
  pairRemote: (body: { apiBase: string; code: string; name?: string }) => post<RemoteMac>("/api/remote/pair", body),
  unpairRemote: () => post<RemoteMac>("/api/remote/unpair"),
  pauseAgent: () => post<{ stopped: number; cancelled: number }>("/api/agent/pause"),
  resumeAgent: () => post("/api/agent/resume"),
  /** Up next's Cancel queued: the queued jobs only. */
  cancelQueued: () => post<{ cancelled: number }>("/api/agent/cancel-queued"),
  stopActivity: (id: string) => post(`/api/activity/${encodeURIComponent(id)}/stop`),

  // terminal
  terminalStatus: () => get<TerminalStatus>("/api/terminal/status"),
  terminalKill: () => post("/api/terminal/kill"),
  terminalCd: (cwd: string, path: string) => post<{ cwd: string; scope: string }>("/api/terminal/cd", { cwd, path }),

  /** One call to a paired computer's own Code API, passed through Ensemble on the web (protocol 4). */
  deviceCode: <T>(deviceId: string, method: "GET" | "POST" | "PUT", path: string, query: Record<string, string> = {}, body?: unknown) =>
    post<T>(`/api/devices/${encodeURIComponent(deviceId)}/code`, { method, path, query, ...(body === undefined ? {} : { body }) }),
  deviceTerminal: <T>(deviceId: string, body: { op: "status" | "cd" | "kill"; cwd?: string; path?: string; runId?: string }) =>
    post<T>(`/api/devices/${encodeURIComponent(deviceId)}/terminal`, body),
  deviceTerminalOutput: (deviceId: string, run: string, after: number) =>
    get<{ chunks: Array<{ seq: number; text: string }>; done: boolean; exitCode: number | null }>(`/api/devices/${encodeURIComponent(deviceId)}/terminal/output${qs({ run, after })}`),

  // code
  codeRepos: () => get<CodeRepos>("/api/code/repos"),
  /** Checks a folder for "Folders Code can use" and returns its real path. Saving goes through saveSettings. */
  resolveCodeFolder: (path: string) => post<{ path: string }>("/api/code/folders/resolve", { path }),
  reviews: (filter: "needs" | "reviewed" | "all", expired: boolean) =>
    get<{ reviews: ReviewSummary[]; ttlDays: number }>(`/api/code/reviews${qs({ filter, expired })}`),
  codeSource: (source: { review?: string; repo?: string }) => get<CodeSource>(`/api/code/source${qs(source)}`),
  codeDiff: (source: { review?: string; repo?: string }, path: string, untracked: boolean) =>
    get<{ diff: FileDiff; decisions: Array<{ chunkKey: string; decision: string }> }>(
      `/api/code/diff${qs({ ...source, path, untracked })}`,
    ),
  decideHunk: (data: {
    review?: string;
    repo?: string;
    path: string;
    key: string;
    untracked: boolean;
    decision: "accepted" | "rejected";
  }) => post("/api/code/decide", data),
  completeReview: (id: string) => post(`/api/code/reviews/${id}/complete`),
  acceptReview: (id: string) => post<{ commit: string | null; branch: string; pushable: boolean }>(`/api/code/reviews/${id}/accept`),
  discardReview: (id: string) => post<{ restored: number; keptCommits: boolean }>(`/api/code/reviews/${id}/discard`),
  pushReview: (id: string) => post<{ branch: string; remote: string }>(`/api/code/reviews/${id}/push`),
  codeFile: (source: { review?: string; repo?: string }, path: string) =>
    get<CodeFile>(`/api/code/file${qs({ ...source, path })}`),
  saveCodeFile: (source: { review?: string; repo?: string }, path: string, content: string, expectedHash?: string | null) =>
    put<{ ok: boolean; hash?: string | null }>("/api/code/file", { ...source, path, content, ...(expectedHash === undefined ? {} : { expectedHash }) }),
  codeVersions: (source: { review?: string; repo?: string }, path: string) => get<CodeVersions>(`/api/code/versions${qs({ ...source, path })}`),
  codeAcceptContent: (source: { review?: string; repo?: string }, path: string, content: string) => post("/api/code/accept-content", { ...source, path, content }),
  codeRestore: (review: string, path: string) => post("/api/code/restore", { review, path }),
  codeProgress: (source: { review?: string; repo?: string }) => get<CodeProgress>(`/api/code/progress${qs(source)}`),
  codeTree: (source: { review?: string; repo?: string }, path: string) => get<CodeTree>(`/api/code/tree${qs({ ...source, path })}`),
  codeCreate: (source: { review?: string; repo?: string }, path: string, kind: "file" | "folder") => post<CodeCreated>("/api/code/create", { ...source, path, kind }),
  codeMove: (source: { review?: string; repo?: string }, from: string, to: string) => post<{ ok: boolean; path: string }>("/api/code/move", { ...source, from, to }),
  codeDelete: (source: { review?: string; repo?: string }, path: string) => post<{ ok: boolean }>("/api/code/delete", { ...source, path }),
  codeDownload: (source: { review?: string; repo?: string }, path: string) => get<CodeDownload>(`/api/code/download${qs({ ...source, path })}`),
  codeFiles: (source: { review?: string; repo?: string }) => get<{ files: string[]; truncated: boolean }>(`/api/code/files${qs(source)}`),
  codeCommitPlan: (source: { review?: string; repo?: string }) => get<CommitPlan>(`/api/code/commit-plan${qs(source)}`),
  codeCommitPaths: (source: { review?: string; repo?: string }, paths: string[], message: string) => post<{ ok: boolean; commit: string; branch: string }>("/api/code/commit-paths", { ...source, paths, message }),
  codePullRequest: (source: { review?: string; repo?: string }, pr: { title: string; body: string; base: string; draft: boolean }) => post<{ ok: boolean; url: string; number: number }>("/api/code/pull-request", { ...source, ...pr }),
  codeSearch: (source: { review?: string; repo?: string }, q: string, matchCase: boolean) => get<CodeSearch>(`/api/code/search${qs({ ...source, q, case: matchCase ? "1" : "0" })}`),
  searchThemes: (q: string) => get<{ extensions: ThemeDirectoryExtension[] }>(`/api/themes/search${qs({ q })}`),
  currentIdeTheme: () => get<{ theme: IdeTheme }>("/api/settings/editor-theme/current"),
  saveIdeTheme: (theme: IdeTheme) => put<{ theme: IdeTheme }>("/api/settings/editor-theme/current", { theme }),
  loadOpenVsxTheme: (query: { namespace: string; name: string; version: string; label: string }) =>
    get<{ theme: IdeTheme | null; reason?: string }>(`/api/themes/openvsx${qs(query)}`),
  scm: (repo: string) => get<ScmStatus>(`/api/code/scm${qs({ repo })}`),
  stage: (repo: string, paths: string[]) => post("/api/code/scm/stage", { repo, paths }),
  unstage: (repo: string, paths: string[]) => post("/api/code/scm/unstage", { repo, paths }),
  discard: (repo: string, paths: string[]) => post("/api/code/scm/discard", { repo, paths }),
  commit: (repo: string, message: string, all = false) => post("/api/code/scm/commit", { repo, message, all }),
  push: (repo: string) => post<{ output: string }>("/api/code/scm/push", { repo }),
  pull: (repo: string) => post<{ output: string }>("/api/code/scm/pull", { repo }),
  actions: (repo: string) => get<ActionsResult>(`/api/code/actions${qs({ repo })}`),
  /** The folder picker: the places to start from and one folder's folders (hub-api lib/code-browse.ts). */
  codeBrowse: (path?: string | null) => get<CodeBrowse>(`/api/code/browse${qs({ path: path || undefined })}`),
  codeMakeFolder: (parent: string, name: string, repo = true) => post<{ path: string }>("/api/code/browse/folder", { parent, name, repo }),
  codeTrustFolder: (path: string, repo = false, share = false) => post<{ path: string; added: boolean; label?: string }>("/api/code/folders/trust", { path, repo, ...(share ? { share } : {}) }),
  codeBranches: (repo: string) => get<CodeBranches>(`/api/code/branches${qs({ repo })}`),
  codeCreateBranch: (repo: string, name: string) => post<{ current: string }>("/api/code/branches", { repo, name }),
  codeSwitchBranch: (repo: string, branch: string) => post<{ current: string }>("/api/code/branches/switch", { repo, branch }),

  // metrics
  /** Days are counted in `tz`, this computer's zone by default. */
  metrics: (provider = "all", days = 14, tz = Intl.DateTimeFormat().resolvedOptions().timeZone) => get<MetricsSummary>(`/api/metrics/summary${qs({ provider, days, tz })}`),
  /** This account's included credits this month. `available` is false when the server has no included models. */
  includedUsage: () => get<IncludedUsage>("/api/metrics/credits"),
  verifyLedger: () => post<{ ok: boolean; checked: number; brokenAt?: string }>("/api/ledger/verify"),

  // settings & system
  settings: async () => {
    const result = await get<{ settings: Settings; scope?: string }>("/api/settings");
    if (typeof window !== "undefined") knownSettings = result.settings;
    return result;
  },
  saveSettings: async (data: unknown, base?: SaveObject) => {
    const before = base ?? knownSettings ?? (await get<{ settings: Settings }>("/api/settings")).settings;
    const result = await request<{ settings: Settings }>("/api/settings", { method: "PATCH", json: data, base: before, surviveNavigation: true });
    if (typeof window !== "undefined") knownSettings = result.settings;
    return result;
  },
  connections: () => get<{ connections: Connection[]; attention: number; lastFetch: string | null }>("/api/connections"),
  syncConnection: (id: string) => post<{ ok: boolean; message: string; proposed?: number }>(`/api/connections/${id}/sync`),
  fetchNow: () => post<{ results: Array<{ id: string; ok: boolean; message: string }>; message?: string }>("/api/fetch"),
  models: () => get<ModelCatalog>("/api/models"),
  /** Asks each provider with a key (or only those named) for its model list now. */
  refreshModels: (providers?: string[]) => post<ModelCatalog>("/api/models/refresh", providers?.length ? { providers } : {}),
  prompts: () => get<{ prompts: Array<{ id: string; title: string; when: string; purpose: string; body?: string }> }>("/api/prompts"),
  deleted: () =>
    get<{
      /** `detail`: for a comment, the page it was on. `href`: where the item opens once restored. */
      items: Array<{ kind: string; id: string; label: string; detail?: string | null; href?: string | null; deletedAt: string }>;
    }>("/api/deleted"),
  /** `rolesLeft`: restoring all of Trash brings back the roles that fit the space's limit and leaves these. */
  restoreDeleted: (data: { kind?: string; id?: string } = {}) => post<{ restored: number; rolesLeft?: number }>("/api/deleted/restore", data),
  emptyDeleted: () => post<{ removed: number }>("/api/deleted/empty"),
  deleteMyData: (scope: "context" | "everything", confirm: string) => request("/api/data/delete", { method: "POST", json: { scope, confirm }, direct: true, surviveNavigation: true }),
  activity: () => get<{ activities: Array<{ id: string; kind: string; label: string; detail?: string }> }>("/api/activity"),

  // assistant
  conversations: () => get<{ conversations: ConversationRecord[] }>("/api/assistant/conversations"),
  /** The assistant dock's own chats, newest first: conversations that have messages. */
  assistantChats: () => get<{ conversations: ConversationRecord[] }>("/api/assistant/conversations?chats=1"),
  conversationMessages: (id: string) => get<{ messages: AssistantMessageRecord[]; conversation?: { id: string; toolsOff?: string[] } }>(`/api/assistant/conversations/${id}/messages`),
  setConversationToolsOff: (id: string, toolsOff: string[]) => patch<{ conversation: { id: string; toolsOff: string[] } }>(`/api/assistant/conversations/${id}`, { toolsOff }),
  assistantTurn: (body: {
    conversationId?: string;
    message: string;
    tier?: Complexity;
    page?: { path: string; label?: string; taskId?: string };
  }) =>
    post<{ conversationId: string; content: string; toolCalls: AssistantToolCallRecord[]; model: string }>(
      "/api/assistant/turn",
      body,
    ),
  applyAssistant: (data: {
    name?: string;
    input?: Record<string, unknown>;
    conversationId?: string;
    callId?: string;
    calls?: Array<{ name: string; input: Record<string, unknown>; callId?: string }>;
  }) =>
    post<{
      summary: string;
      href: string | null;
      undoEntryId?: string | null;
      already?: boolean;
      replies?: Array<{ id: string; content: string; toolCalls: AssistantToolCallRecord[] }>;
      /** Some of a batch landed and some did not; `failed` names the rest. Landed calls are never re-run. */
      partial?: boolean;
      failed?: ApplyFailure[];
    }>("/api/assistant/apply", data),
  stopAssistant: (id: string) => post<void>(`/api/assistant/conversations/${id}/stop`),
  /** Deletes a chat; its agent session on the person's computers goes too. */
  deleteAssistantChat: (id: string) => del<void>(`/api/assistant/conversations/${encodeURIComponent(id)}`),
  ensembleReplies: (surface: string, anchorKey: string) =>
    get<{
      replies: Array<{
        id: string;
        content: string;
        prompt: string;
        toolCalls: AssistantToolCallRecord[];
        citations: Array<{ kind: string; id?: string; url?: string; label: string }>;
      }>;
    }>(`/api/ensemble/replies${qs({ surface, anchorKey })}`),
  markEnsembleApplied: (id: string, callId: string, undoEntryId?: string | null) =>
    post(`/api/ensemble/replies/${id}/applied`, { callId, ...(undoEntryId ? { undoEntryId } : {}) }),
  watchers: () =>
    get<{
      watchers: Array<{
        id: string;
        message: string;
        status: string;
        condition: string;
        scopeKind: string;
        daysBefore: number | null;
        createdAt: string;
      }>;
    }>("/api/watchers"),
  cancelWatcher: (id: string) => post(`/api/watchers/${id}/cancel`),

  comments: (kind: string, id: string) =>
    get<{ comments: PageComment[] }>(`/api/pages/${kind}/${id}/comments`),
  createComment: (kind: string, id: string, body: { markId?: string; quote?: string; body: { text: string }; mentions?: unknown[] }) =>
    post<{ comment: PageComment }>(`/api/pages/${kind}/${id}/comments`, body),
  patchComment: (id: string, body: { body?: { text: string }; status?: "open" | "resolved" }) =>
    patch<{ comment: PageComment }>(`/api/comments/${id}`, body),
  deleteComment: (id: string) => del<void>(`/api/comments/${id}`),

  completed: (query: { q?: string; kind?: string; projectId?: string } = {}) =>
    get<{ items: CompletedItem[] }>(`/api/completed${qs(query)}`),
  reopenTask: (id: string) => post(`/api/tasks/${id}/reopen`),
  reopenDeliverable: (id: string) => post(`/api/deliverables/${id}/reopen`),
  pinTask: (id: string, pinned: boolean) => post(`/api/tasks/${id}/pin`, { pinned }),
  pinDeliverable: (id: string, pinned: boolean) => post(`/api/deliverables/${id}/pin`, { pinned }),
  deleteDeliverable: (id: string) => del<void>(`/api/deliverables/${id}`),

  // board labels: each board's list its pages, tasks and deliverables pick from (`ensemble` is the Ensemble board)
  labels: (of: LabelListOf) => get<BoardLabelList>(`/api/labels${qs(of)}`),
  createLabel: (body: { board: string; name: string; color?: LabelColor }) => post<{ label: BoardLabelRecord }>("/api/labels", body),
  patchLabel: (id: string, body: { name?: string; color?: LabelColor }) => patch<{ label: BoardLabelRecord; changed: number }>(`/api/labels/${id}`, body),
  deleteLabel: (id: string) => del<{ changed: number }>(`/api/labels/${id}`),
  deleteReminder: (id: string) => del<void>(`/api/reminders/${id}`),
  githubGit: () => get<{ hint: string | null }>(`/api/secrets/github`),
  saveGithubGit: (token: string) => put<{ hint: string }>(`/api/secrets/github`, { token }),
  deleteGithubGit: () => del<void>(`/api/secrets/github`),

  notifications: () => get<{ notifications: HubNotification[] }>("/api/notifications"),
  routines: () => get<{ routines: Routine[]; enabled: boolean; timezone: string }>("/api/routines"),
  createRoutine: (body: { title: string; instruction: string; cadence: RoutineCadence; paused?: boolean }) => post<{ routine: Routine }>("/api/routines", body),
  updateRoutine: (id: string, body: { title?: string; instruction?: string; cadence?: RoutineCadence; status?: "active" | "paused" }) => patch<{ routine: Routine }>(`/api/routines/${id}`, body),
  deleteRoutine: (id: string) => del<void>(`/api/routines/${id}`),
  runRoutine: (id: string) => post<{ routine: Routine }>(`/api/routines/${id}/run`),
  readNotification: (id: string) => post<{ updated: number }>(`/api/notifications/${id}/read`),
  readNotifications: (ids?: string[]) => post<{ updated: number }>("/api/notifications/read", ids ? { ids } : undefined),
  capture: (text: string) =>
    post<{
      task: TaskRecord;
      undoEntryId: string | null;
      parsed: { title: string; due: string | null; dueLabel: string | null; matched: Array<{ id: string; name: string }>; unmatched: string[] };
    }>("/api/capture", { text }),
  searchWorkspace: (query: string, signal?: AbortSignal) => request<{ query: string; results: WorkspaceSearchHit[] }>(`/api/context/search?q=${encodeURIComponent(query)}`, { signal }),
  ask: (question: string) =>
    post<{ question: string; answer: string; sources: AskSource[]; undoEntryId?: string | null }>("/api/ask", { question }),
  meetingCues: () => get<{ cues: MeetingCue[]; voice: string }>("/api/meetings/cues"),
  meetingSessions: () => get<{ sessions: MeetingSessionRecord[]; voice: string }>("/api/meetings/sessions"),
  importedMeetings: () =>
    get<{
      notes: Array<{
        id: string;
        title: string;
        sourceLabel: string;
        occurredAt: string;
        summary: string;
        decisions: string[];
        actionItems: Array<{ text: string; owner: { name: string | null } | null; completed: boolean }>;
        people: Array<{ id: string; name: string | null }>;
      }>;
    }>("/api/meetings/imported"),
  importedMeetingNote: (id: string) =>
    get<{
      note: {
        id: string;
        title: string;
        occurredAt: string;
        summary: string;
        decisions: string[];
        actionItems: Array<{ text: string; owner: { name: string | null } | null; completed: boolean }>;
      };
    }>(`/api/meetings/notes/${id}`),
  meetingSession: (id: string) =>
    get<{
      session: MeetingSessionRecord;
      attendees?: Array<{ id: string; name: string }>;
      /** The calendar event these notes are for, and an imported transcript of it, however long ago. */
      event?: { id: string; title: string; start: string; joinUrl: string | null } | null;
      transcriptNoteId?: string | null;
      openTasks: Array<{ id: string; title: string; href: string }>;
      voice: string;
    }>(`/api/meetings/sessions/${id}`),
  startMeeting: (artifactId: string | null, title?: string, projectId?: string) =>
    post<{ session: MeetingSessionRecord }>("/api/meetings/sessions", { artifactId, title, ...(projectId ? { projectId } : {}) }),
  /** Links meeting notes to a project; null unlinks them. */
  setMeetingProject: (id: string, projectId: string | null) => patch<{ session: MeetingSessionRecord }>(`/api/meetings/sessions/${id}`, { projectId }),
  updateMeeting: (id: string, data: { notes?: string; content?: PageDocument; title?: string }, base?: SaveObject) => request<{ session: MeetingSessionRecord }>(`/api/meetings/sessions/${id}`, { method: "PATCH", json: data, base: base ?? knownRecords.get(`/api/meetings/sessions/${id}`), surviveNavigation: true }),
  deleteMeeting: (id: string) => del<{ deleted: boolean }>(`/api/meetings/sessions/${id}`),
  saveMeetingNotes: (id: string, notes: string) => request<{ session: MeetingSessionRecord }>(`/api/meetings/sessions/${id}`, { method: "PATCH", json: { notes }, base: knownRecords.get(`/api/meetings/sessions/${id}`), surviveNavigation: true }),
  endMeeting: (id: string) => post<{ session: MeetingSessionRecord }>(`/api/meetings/sessions/${id}/end`),
  meetingRecap: (id: string) => post<{ session: MeetingSessionRecord }>(`/api/meetings/sessions/${id}/recap`),
  summarizeMeetings: (question: string) =>
    post<{ answer: string; quotes: Array<{ text: string; title: string; href: string }> }>("/api/meetings/summarize", { question }),
  weeklyRecap: (date?: string) =>
    get<{
      label: string;
      start: string;
      end: string;
      markdown: string;
      done: Array<{ title: string; href: string; detail?: string }>;
      decided: Array<{ title: string; href: string; detail?: string }>;
      slipped: Array<{ title: string; href: string; detail?: string }>;
      meetings: Array<{ title: string; when: string; summary: string; href: string }>;
      today: string;
      timeZone: string;
      current: boolean;
      compare: "to_date" | "full";
      narrative: string;
      stats: RecapStats;
      previous: RecapStats;
      days: Array<{ date: string; completedByYou: number; completedByAgents: number; created: number; activeMinutes: number; future: boolean }>;
      rhythm: number[][];
      surfaces: Array<{ surface: string; minutes: number }>;
      projects: Array<{ id: string; name: string; href: string; completed: number; created: number; open: number }>;
      highlights: Array<{ kind: string; title: string; detail: string; href?: string }>;
      ahead: {
        dueNextWeek: Array<{ title: string; href: string; due: string; detail?: string }>;
        dueRange: { from: string; until: string };
        overdue: Array<{ title: string; href: string; detail?: string }>;
        overdueTotal: number;
        waiting: { count: number; href: string };
      };
      agents: { runs: number; succeeded: number; failed: number; byAgent: Array<{ name: string; runs: number; succeeded: number }> };
    }>(`/api/recap/week${qs({ date })}`),
  nudges: () => get<{ days: number; nudges: Array<{ id: string; title: string; question: string; reasons: string[] }> }>("/api/nudges"),
  nudge: (taskId: string, action: "keep" | "snooze" | "done" | "trash") =>
    post<{ action: string; undoEntryId?: string | null }>(`/api/nudges/${taskId}`, { action }),

  diagramLinks: (query?: { targetKind?: string; targetId?: string }) =>
    get<{
      links: Array<{
        id: string;
        targetKind: string;
        targetId: string;
        diagram: { id: string; title: string; updatedAt: string; source: string; model: unknown };
      }>;
    }>(`/api/diagrams/links${qs(query ?? {})}`),
  syncDiagramLinks: (body: { targetKind: string; targetId: string; diagramIds: string[] }) =>
    put<{ ok: boolean }>("/api/diagrams/links", body),
  diagrams: () => get<{ diagrams: DiagramSummary[] }>("/api/diagrams"),
  diagram: (id: string) => get<{ diagram: DiagramDetail }>(`/api/diagrams/${encodeURIComponent(id)}`),
  createDiagram: (source?: string) => post<{ diagram: DiagramDetail }>("/api/diagrams", source ? { source } : {}),
  updateDiagram: (id: string, body: { source?: string; title?: string; version: number; imported?: "mermaid" }) =>
    patch<{ diagram: DiagramDetail }>(`/api/diagrams/${id}`, body),
  deleteDiagram: (id: string) => del<void>(`/api/diagrams/${id}`),
  pageVersions: (kind: "page" | "task", id: string) => get<{ revision: number; updatedAt: string | null; title?: string; versions: Array<{ id: string; revision: number; title: string; createdAt: string; author: string }> }>(`/api/page-versions?kind=${kind}&id=${encodeURIComponent(id)}`),
  pageVersion: (id: string) => get<{ version: { id: string; title: string; content: PageDocument; markdown: string } }>(`/api/page-versions/${id}`),
  restorePageVersion: (id: string, revision: number, updatedAt: string) => post<{ restored: { id: string } }>(`/api/page-versions/${id}/restore`, { revision, updatedAt }),
  /** `inkLeftBehind`: the copy was made without the page's ink, which would pass the space's drawing total. */
  duplicatePage: (id: string) => post<{ page: { id: string; title: string }; inkLeftBehind?: boolean }>(`/api/pages/${id}/duplicate`, {}),
  savePageTemplate: (id: string, title: string) => post<{ template: { id: string; title: string }; inkLeftBehind?: boolean }>(`/api/pages/${id}/template`, { title }),
  pageTemplates: () => get<{ profile: string; templates: Array<{ id: string; title: string; createdAt: string }> }>("/api/page-templates"),
  pageFromTemplate: (id: string) => post<{ page: { id: string; title: string }; inkLeftBehind?: boolean }>(`/api/page-templates/${id}/create`, {}),
  deletePageTemplate: (id: string) => del<void>(`/api/page-templates/${id}`),
  diagramRevisions: (id: string) =>
    get<{ current: { version: number; title: string; updatedAt: string }; revisions: Array<{ version: number; title: string; createdAt: string }> }>(
      `/api/diagrams/${id}/revisions`,
    ),
  restoreDiagram: (id: string, version: number) => post<{ diagram: DiagramDetail }>(`/api/diagrams/${id}/restore`, { version }),
  /** `inkLeftBehind`: the copy was made without the diagram's ink, which would pass the space's ink total. */
  duplicateDiagram: (id: string) => post<{ diagram: DiagramDetail; inkLeftBehind?: boolean }>(`/api/diagrams/${id}/duplicate`),
  plots: () => get<{ plots: Array<{ id: string; title: string; datasetId: string | null; datasetName: string | null; config: unknown; updatedAt: string }> }>("/api/plots"),
  plot: (id: string) => get<{ plot: { id: string; title: string; datasetId: string | null; config: unknown; code: string }; spark: number[] }>(`/api/plots/${encodeURIComponent(id)}`),
  createPlot: (body?: { title?: string; datasetId?: string }) => post<{ plot: { id: string; title: string } }>("/api/plots", body ?? {}),
  createPlotSpace: () => post<{ plot: { id: string; title: string } }>("/api/plots", { title: "Untitled space", config: emptyWorkspace() }),
  updatePlot: (id: string, body: { title?: string; datasetId?: string | null; config?: unknown; code?: string }, options: { keepalive?: boolean } = {}) =>
    request<{ plot: { id: string } }>(`/api/plots/${id}`, { method: "PATCH", json: body, base: knownRecords.get(`/api/plots/${id}`), surviveNavigation: true, ...(options.keepalive ? { keepalive: true } : {}) }),
  duplicatePlot: (id: string) => post<{ plot: { id: string; title: string } }>(`/api/plots/${id}/duplicate`),
  deletePlot: (id: string) => del<void>(`/api/plots/${id}`),
  createPlotDataset: (body: Record<string, unknown>) =>
    post<{ dataset: { id: string; name: string; columns: Array<{ name: string; type: "number" | "date" | "category" | "text" }>; rowCount: number; warnings: string[]; sheets: string[]; sheet: string } }>("/api/plots/datasets", body),
  plotDataset: (id: string, rows = false) =>
    get<{ dataset: { id: string; name: string; format: string; columns: Array<{ name: string; type: "number" | "date" | "category" | "text" }>; rowCount: number; sheet: string; sheets: string[]; rows: Array<Array<string | number | null>> } }>(`/api/plots/datasets/${id}?rows=${rows ? "1" : "0"}`),
  updatePlotDataset: (id: string, body: { columns: Array<{ name: string; type: string }> }) => patch(`/api/plots/datasets/${id}`, body),
  plotSheet: (id: string, sheet: string) => post(`/api/plots/datasets/${id}/sheet`, { sheet }),
  /** Use `renderPlot` from lib/plots/render.ts: it runs the script in the browser where the server does not. */
  renderPlotOnServer: (id: string, body: { format: "png" | "svg" | "pdf" | "eps"; code?: string; dpi?: number }) =>
    post<{ format: string; data: string; stdout: string; stderr: string }>(`/api/plots/${id}/render`, body),
  /** Whether this server runs plot Python for this account. */
  plotRuntime: () => get<{ serverPython: boolean }>("/api/plots/runtime"),
  /** The datasets and code a render runs, for running it in the browser. */
  plotRenderInput: (id: string, accent?: string) =>
    get<{ code: string; datasets: Array<{ name: string; columns: string[]; rows: Array<Array<string | number | null>> }> }>(`/api/plots/${id}/render-input${qs({ accent })}`),
  plotWorkspace: (id?: string) =>
    get<{ workspace: { id: string; title: string; config: unknown; code: string; updatedAt: string } }>(`/api/plots/workspace${qs({ id })}`),
  /**
   * Survives leaving the page it was made on; `keepalive` also survives closing the tab. `base`: the copy the
   * edit was made on. Without it, the last copy this tab read, which a later read may have moved on.
   */
  savePlotWorkspace: (body: { id?: string; config: unknown; code?: string; title?: string }, options: { keepalive?: boolean; base?: SaveObject | null } = {}) =>
    request<{ workspace: { id: string; title: string; config: unknown; code: string; updatedAt: string } }>("/api/plots/workspace", { method: "PUT", json: body, base: options.base ?? (body.id ? knownRecords.get(`/api/plots/${body.id}`) : undefined), surviveNavigation: true, ...(options.keepalive ? { keepalive: true } : {}) }),
  deletePlotDataset: (id: string) => del<void>(`/api/plots/datasets/${id}`),
  diagramFreshness: (id: string) => get<{ stale: boolean; reasons: string[] }>(`/api/diagrams/${id}/freshness`),
  layout: (surface: "today" | "context" | "board") =>
    get<{
      surface: string;
      document: LayoutDocument;
      templateId: string | null;
      source: string;
      ignored: string[];
    }>(`/api/layouts/${surface}`),
  saveLayout: (surface: "today" | "context" | "board", document: LayoutDocument) =>
    put<{ surface: string; document: LayoutDocument }>(`/api/layouts/${surface}`, document),
  resetLayout: (surface: "today" | "context" | "board") =>
    post<{ surface: string; document: LayoutDocument }>(`/api/layouts/${surface}/reset`),
  onboardingTemplates: (role: string) =>
    get<{ templates: OnboardingTemplateCard[] }>(
      `/api/onboarding/templates${qs({ role })}`,
    ),
  spaces: () => get<SpacesPayload>("/api/spaces"),
  createSpace: (data: { name: string; icon: string | null; templateId: string; settings: { mode: SpaceSettingsMode; from?: string } }) =>
    post<{ space: SpaceSummary; activeId: string }>("/api/spaces", data),
  switchSpace: (id: string) => post<{ activeId: string }>(`/api/spaces/${id}/switch`, {}),
  updateSpace: (id: string, data: { name?: string; icon?: string | null }) => patch<{ space: SpaceSummary }>(`/api/spaces/${id}`, data),
  deleteSpace: (id: string, confirmation: string) => del<void>(`/api/spaces/${id}`, { confirmation }),
  copySpaceSettings: (from: string) => post<{ copied: boolean }>("/api/spaces/settings/copy", { from }),
  syncSpaceSettings: (on: boolean, from?: string) => put<{ sync: boolean }>("/api/spaces/settings/sync", { on, from }),

  // sharing
  searchPeople: (q: string) => get<{ people: SharingPerson[] }>(`/api/sharing/people${qs({ q })}`),
  sharingOverview: () => get<SharingOverview>("/api/sharing/overview"),
  /** A room request's proposed task (Ensemble Node): the person asked accepts (private work, or a shared run) or declines. */
  acceptRoomRequest: (requestId: string, mode: "private" | "shared") => post<{ request: { id: string; status: string } }>(`/api/node/requests/${requestId}/accept`, { mode }),
  declineRoomRequest: (requestId: string, note?: string) => post<{ request: { id: string; status: string } }>(`/api/node/requests/${requestId}/decline`, note ? { note } : {}),
  contacts: () => get<{ limit: number; contacts: SharingContact[] }>("/api/sharing/contacts"),
  addContact: (personId: string) => post<{ limit: number; contacts: SharingContact[] }>("/api/sharing/contacts", { personId }),
  removeContact: (personId: string) =>
    del<{ removed: { spaces: number; items: number }; limit: number; contacts: SharingContact[] }>(`/api/sharing/contacts/${personId}`),
  sharedWithMe: () => get<SharedWithMe>("/api/sharing/with-me"),
  spaceMembers: (spaceId: string) => get<SpaceMembers>(`/api/sharing/spaces/${spaceId}/members`),
  addMember: (spaceId: string, personId: string, role: MemberRole) =>
    post<{ limit: number; members: SpaceMember[] }>(`/api/sharing/spaces/${spaceId}/members`, { personId, role }),
  setMemberRole: (spaceId: string, personId: string, role: MemberRole) =>
    patch<{ limit: number; members: SpaceMember[] }>(`/api/sharing/spaces/${spaceId}/members/${personId}`, { role }),
  removeMember: (spaceId: string, personId: string) => del<void>(`/api/sharing/spaces/${spaceId}/members/${personId}`),
  transferSpace: (spaceId: string, toId: string, confirmation: string) =>
    post<{ transferred: boolean }>(`/api/sharing/spaces/${spaceId}/transfer`, { toId, confirmation }),
  itemShares: (kind: ShareKind, resourceId: string) =>
    get<{ viewOnly: boolean; shares: ItemShare[] }>(`/api/sharing/items${qs({ kind, resourceId })}`),
  shareItem: (data: { kind: ShareKind; resourceId: string; personId: string; role: ItemRole }) =>
    post<{ viewOnly: boolean; shares: ItemShare[] }>("/api/sharing/items", data),
  setShareRole: (id: string, role: ItemRole) => patch<{ updated: boolean }>(`/api/sharing/items/${id}`, { role }),
  removeShare: (id: string) => del<void>(`/api/sharing/items/${id}`),
  /** Sent without the share header, so a wrong or removed share gets its own answer rather than the header's 404. */
  openShare: (id: string) => withShare(null, () => get<OpenedShare>(`/api/sharing/open/${id}`)),
  presence: () => get<{ you: string; now?: number; people: PresenceEntry[] }>("/api/presence"),
  // After a leave nothing more is said (a blur or the hidden tab as it closes) until the tab joins again.
  sendPresence: (data: PresenceUpdate, keepalive = false) => (presenceLeft ? Promise.resolve() : request<void>("/api/presence", { method: "POST", json: { ...data, seq: presenceSeq() }, keepalive })),
  /**
   * Leaving as the tab closes or the view unmounts. A raw keepalive request, outside `request`,
   * so the guard that aborts in-flight requests on `pagehide` (fetch-cancel.ts) cannot cancel it.
   */
  leavePresence: (tabId: string) => {
    presenceLeft = true;
    try {
      void fetch(`${API}/api/presence`, {
        method: "POST",
        keepalive: true,
        credentials: "include",
        headers: { "Content-Type": "application/json", ...itemViewHeaders() },
        body: JSON.stringify({ tabId, leave: true, seq: presenceSeq() }),
      }).catch(() => undefined);
    } catch {
      // No fetch while the document is torn down: the server's sweep drops the tab instead.
    }
  },
  publicLinks: () => get<{ limit: number; links: PublicLink[] }>("/api/links"),
  publicLinkFor: (kind: ShareKind, resourceId: string) =>
    get<{ limit: number; used: number; allowed: boolean; link: PublicLink | null }>(`/api/links/item${qs({ kind, resourceId })}`),
  setPublicLink: (data: { kind: ShareKind; resourceId: string; role: ItemRole }) => post<{ link: PublicLink; limit: number }>("/api/links", data),
  removePublicLink: (id: string) => del<void>(`/api/links/${id}`),
  rotatePublicLink: (id: string) => post<{ link: PublicLink }>(`/api/links/${id}/rotate`, {}),
  openPublicLink: () => get<OpenedLink>("/api/links/open"),
  completeOnboarding: (role: string, templateId: string) =>
    post<{ role: string; templateId: string; onboardingComplete: boolean }>("/api/onboarding", { role, templateId }),
  widgetFeed: () =>
    get<{
      tasks: Array<{
        id: string;
        title: string;
        taskType: string | null;
        due: string | null;
        status: string;
        measure: number | null;
        projectId: string | null;
        completedAt: string | null;
        updatedAt: string;
        people: string[];
      }>;
      deliverables: Array<{ id: string; title: string; due: string | null; projectId: string; projectName: string }>;
      reminders: Array<{ id: string; title: string; dueDate: string }>;
      people: Array<{ id: string; name: string }>;
      artifacts: Array<{ id: string; title: string; projectId: string | null; ts: string }>;
      meetings: Array<{ id: string; title: string; personIds: string[]; projectId: string | null; updatedAt: string }>;
      projects: Array<{ id: string; name: string; done: number; total: number }>;
      projectTotal?: number;
      events: Array<{ id: string; title: string; start: string }>;
      pages: Array<{ taskId: string; title: string; projectId: string | null; lines: string[] }>;
    }>("/api/widgets/feed"),
  applyTemplate: (id: string) => post<{ id: string; modules: string }>("/api/marketplace/apply", { id }),
  templateHistory: () =>
    get<{
      activeTemplateId: string;
      activeName: string;
      history: Array<{ id: string; templateId: string; name: string; at: string }>;
    }>("/api/marketplace/history"),
  clearSamples: () => post<{ cleared: number }>("/api/marketplace/samples/clear", {}),
  revertTemplate: () => post<{ id: string; modules: string }>("/api/marketplace/revert", {}),
  deskLive: () => get<DeskLive>("/api/desk/live"),
  deskAdd: (kind: string, fields: Record<string, string>) =>
    post<{ id: string; kind: string; title: string; undoEntryId: string | null }>("/api/desk/entries", { kind, fields }),
  deskRemove: (kind: string, id: string) => del<{ ok: boolean }>(`/api/desk/entries/${kind}/${id}`),
});

export type SpaceSummary = { id: string; name: string; icon: string | null; primary: boolean; role: string | null; templateId: string | null; createdAt: string };
export type SpacesPayload = { activeId: string; account: { sync: boolean; role: string | null }; spaces: SpaceSummary[]; shared?: SharedSpace[] };

// ── sharing ────────────────────────────────────────────────────────────────

export type ShareKind = "page" | "task" | "board" | "diagram" | "plot_space" | "plot" | "meeting" | "skill" | "workspace" | "code";
export type MemberRole = "viewer" | "editor";
export type ItemRole = "view" | "edit";
export type SharingPerson = { id: string; name: string; initials: string; avatar?: string | null; email?: string; exact?: boolean; contact?: boolean };
export type SharingContact = { id: string; name: string; initials: string; avatar?: string | null; email: string; spaces: number; items: number; addedAt: string };
export type SpaceMember = { id: string; name: string; initials: string; avatar?: string | null; email: string; role: MemberRole; addedAt: string };
export type SpaceMembers = {
  owner: SharingPerson;
  you: "owner" | MemberRole;
  limit: number;
  members: SpaceMember[];
  canTransfer: boolean;
  transferredAt: string | null;
};
export type ItemShare = { id: string; person: SharingPerson & { email: string }; role: ItemRole; createdAt: string };
export type SharedSpace = { id: string; name: string; icon: string | null; owner: SharingPerson; role: MemberRole; since: string };
export type SharedItem = { id: string; kind: ShareKind; title: string; excerpt?: string; role: ItemRole; owner: SharingPerson; spaceName: string; since: string; openedAt: string | null };
export type SharedWithMe = { spaces: SharedSpace[]; items: SharedItem[] };
export type SharingOverview = {
  /** The fixed product limits (`PRODUCT_LIMITS` in shared-types), the same for everyone. */
  limits: ProductLimits;
  contacts: SharingContact[];
  spaces: Array<{ id: string; name: string; icon: string | null; primary: boolean; members: SpaceMember[]; transferredAt: string | null }>;
  items: Array<{ id: string; kind: ShareKind; title: string; excerpt?: string; role: ItemRole; spaceId: string; resourceId: string; createdAt: string; person: SharingPerson }>;
  withMe: SharedWithMe;
};
export type OpenedShare = { id: string; kind: ShareKind; resourceId: string; title: string; role: ItemRole; spaceId: string; owner: SharingPerson; drawings?: boolean };
export type PresenceEntry = {
  accountId: string;
  tabId: string;
  name: string;
  initials: string;
  color: string;
  avatar?: string | null;
  emoji?: string | null;
  signedIn?: boolean;
  route: string | null;
  resource: { kind: ShareKind; id: string } | null;
  cursor: { x: number; y: number } | null;
  viewport: { x: number; y: number; zoom: number } | null;
  /** Their text cursor on a page: positions in the live document at `version`. */
  caret?: { anchor: number; head: number; version?: number } | null;
  /** The first position in view on their page, at `version`: what a follower scrolls to. */
  scroll?: { pos: number; version?: number } | null;
  /** The account id of the person this tab follows. */
  follows?: string | null;
  /** The space's owner, or what their access lets them do there. */
  role?: "owner" | "edit" | "view";
  /** Their tab is in the background. */
  away?: boolean;
  typing: boolean;
  at: number;
  gone?: boolean;
};
export type PublicLink = { id: string; token: string; kind: ShareKind; resourceId: string; title: string; role: ItemRole; spaceId: string; createdAt: string; openedAt: string | null; opens: number };
export type OpenedLink = {
  kind: "page" | "task" | "diagram" | "meeting";
  resourceId: string;
  title: string;
  role: ItemRole;
  owner: { name: string; initials: string; avatar: string | null };
  you: { id: string; name: string; emoji: string | null; color: string; signedIn: boolean };
  /** Whether the owner's space has drawings, so the item's ink shows. */
  drawings?: boolean;
};
/** The address someone opens: /p/<token>. */
export function publicLinkUrl(token: string): string {
  return `${typeof window === "undefined" ? "" : window.location.origin}/p/${token}`;
}

let lastSeq = 0;
let presenceLeft = false;
/** This tab is in a room again after leaving one (a new view, or back from the back-forward cache). */
export function presenceJoined(): void {
  presenceLeft = false;
}
/**
 * Orders this browser's presence posts, across reloads too (it starts from the clock), so the
 * server ignores one that arrives after a newer one: a leave overtaken by the next join, say.
 */
export function presenceSeq(): number {
  lastSeq = Math.max(lastSeq + 1, Date.now() * 1000);
  return lastSeq;
}

export type PresenceUpdate = {
  tabId: string;
  route?: string | null;
  resource?: { kind: ShareKind; id: string } | null;
  cursor?: { x: number; y: number } | null;
  viewport?: { x: number; y: number; zoom: number } | null;
  caret?: { anchor: number; head: number; version?: number } | null;
  scroll?: { pos: number; version?: number } | null;
  follows?: string | null;
  away?: boolean;
  typing?: boolean;
  leave?: boolean;
};
export type SpaceSettingsMode = "fresh" | "copy" | "sync";

export type OnboardingTemplateCard = {
  id: string;
  role: string;
  name: string;
  blurb: string;
  desk: "semester" | "exam" | "literature" | "chambers" | "classes" | "staff" | "branch" | "bench";
  tiles: Array<[string, number, number]>;
  features: [string, string, string];
  preview: {
    project: string;
    tasks: Array<{ title: string; people: string[] }>;
    people: Array<{ name: string; role: string | null }>;
    deliverables: Array<{ title: string; dueInDays: number | null }>;
  };
};

export type DeskLive = {
  today: string;
  /** Today's header counts over every open task (absent from sample rows). */
  counts?: { open: number; dueToday: number; overdue: number };
  pinnedTasks?: Array<{ id: string; title: string }>;
  tasks: Array<{
    id: string;
    title: string;
    status: string;
    /** Absent from sample rows and older servers. */
    priority?: Priority | null;
    taskType: string | null;
    due: string | null;
    startsAt: string | null;
    court: string | null;
    matterStage: string | null;
    orderDate: string | null;
    subject: string | null;
    weight: number | null;
    wordCount: number | null;
    pipelineStage: string | null;
    measure: number | null;
    rule: string | null;
    projectId: string | null;
    starter?: boolean;
    /** A proposal put off with Later, until it returns. */
    snoozed?: boolean;
  }>;
  deliverables: Array<{ id: string; title: string; due: string | null; status: string }>;
  people: Array<{ id: string; name: string; role: string | null; capacityHours: number | null; oneOnOneDays: number | null; lastInteraction: string | null }>;
  meetings: Array<{ id: string; title: string }>;
  /** `format` and `fileType` say what a file is: an uploaded file's extension, or the media type or type name its app gave. */
  artifacts: Array<{ id: string; title: string; kind: string; url: string | null; ts: string; source: string; format?: string | null; fileType?: string | null }>;
  reminders: Array<{ id: string; title: string; dueDate: string }>;
  slots: Array<{ id: string; title: string; weekday: number; startMin: number; endMin: number; course: string }>;
  holidays: Array<{ id: string; day: string; name: string }>;
  attendance: { present: number; absent: number };
  objectives: Array<{ id: string; title: string; progress: number }>;
  deploys: Array<{ id: string; name: string; env: string; at: string }>;
  parts: Array<{ id: string; name: string; status: string; qty: number }>;
  tests: Array<{ id: string; name: string; build: string; status: string }>;
  citations: Array<{ id: string; fromTitle: string; toTitle: string }>;
  grading: Array<{ id: string; className: string; expected: number; marked: number }>;
  repos: Array<{ id: string; fullName: string }>;
  projects: Array<{ id: string; name: string }>;
  limitation: Array<{ id: string; title: string; court: string | null; due: string; days: number; shifted: boolean; note: string | null }>;
  countdowns: Array<{ id: string; title: string; due: string; days: number }>;
};

export type AskSource = { id: string; kind: string; label: string; excerpt: string; url: string; path: string };
/** A schedule in words (hub-api routines/service.ts `Cadence`); `cron` wins when set. */
export type RoutineCadence = { every?: "hour" | "day" | "weekday" | "week" | "month"; time?: string; days?: Array<"sun" | "mon" | "tue" | "wed" | "thu" | "fri" | "sat">; dayOfMonth?: number; cron?: string };
/** Work the assistant does on a schedule (docs/02 §3.10). */
export type Routine = {
  id: string;
  builtInKey: string | null;
  title: string;
  instruction: string;
  cron: string;
  timezone: string;
  /** "Weekdays at 09:00". */
  when: string;
  status: "active" | "paused";
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: "running" | "ok" | "failed" | null;
  lastSummary: string | null;
  conversationId: string | null;
  runCount: number;
  createdAt: string;
};

export type HubNotification = {
  id: string;
  kind: string;
  title: string;
  body: string;
  url: string | null;
  urgent?: boolean;
  readAt: string | null;
  createdAt: string;
};
export type MeetingSessionRecord = {
  id: string;
  artifactId: string | null;
  title: string;
  /** Markdown of `content`. */
  notes: string;
  /** The notes as a page. Only on one meeting (not the list); null when nothing is written yet. */
  content?: PageDocument | null;
  recap: string;
  status: string;
  attachState: string;
  personIds: string[];
  projectId?: string | null;
  /** The meeting note these notes are kept as once the meeting ends: its AI read and tasks hang off it. */
  meetingNoteId?: string | null;
  /** Another meeting of the same series (a weekly sync) can be found. */
  inSeries?: boolean;
  startedAt: string;
  endedAt: string | null;
  href: string;
};
/** GET /api/recap/week numbers. `activeMinutes` is screen time in Ensemble, not hours worked. */
export type RecapStats = {
  completed: number;
  completedByAgents: number;
  created: number;
  agentRuns: number;
  agentSucceeded: number;
  activeMinutes: number;
  meetings: number;
  decisions: number;
  pagesEdited: number;
};
export type WeeklyRecap = Awaited<ReturnType<typeof api.weeklyRecap>>;
export type MeetingCue = {
  kind: "prep" | "live" | "follow_up" | string;
  artifactId: string | null;
  session: MeetingSessionRecord | null;
  title: string;
  start: string;
  end: string | null;
  attendees: Array<{ id: string | null; name: string }>;
  decisions: Array<{ text: string }>;
  openTasks: Array<{ id: string; title: string; status: string; due: string | null; href: string }>;
  attachState: string;
  /** The last meeting of this one's series, with what it decided and left open. */
  previous?: PreviousMeeting | null;
  /** A prep brief written before this meeting (Settings › Automations, or Prepare). */
  prep?: MeetingPrep | null;
};

export type PreviousMeeting = {
  ref: string;
  id: string;
  kind: "note" | "session";
  title: string;
  at: string;
  summary: string;
  decisions: string[];
  openTasks: Array<{ id: string; title: string; status: string }>;
  waitingOn: string[];
  nextTime: string[];
};

export type MeetingPrep = { text: string; at: string; model: string | null; previousId: string };

export type PageComment = {
  id: string;
  parentId: string | null;
  authorKind: string;
  kind: string;
  markId: string | null;
  quote: string;
  body: { text?: string; content?: unknown[] };
  status: string;
  resolved: boolean;
  model: string | null;
  tier: string | null;
  toolCalls: AssistantToolCallRecord[];
  conversationId: string | null;
  error: string | null;
  anchor: { orphaned?: boolean; quote?: string } | null;
  /** The mentions the comment was written with. */
  mentions?: PageMention[];
  createdAt: string;
};

export type DiagramSummary = {
  id: string;
  title: string;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type DiagramDetail = DiagramSummary & {
  source: string;
  model: unknown;
};

export type CompletedItem = {
  kind: "task" | "deliverable";
  id: string;
  title: string;
  status: string;
  priority: string | null;
  projectId: string | null;
  projectName: string | null;
  completedAt: string | null;
  pinned: boolean;
};

export type WorkspaceSearchHit = { id: string; kind: string; label: string; excerpt: string; path: string };
