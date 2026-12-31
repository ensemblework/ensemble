"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { keepPreviousData, useMutation, useMutationState, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, ApiError, eventsUrl, evidence, liveFrame, messageById, ownerSettings, ownSpaces, peerRequests, peopleRooms, planById, roomWork, routines, sessions, shareToRoom } from "./api";
import { keepOlder, matchesAuthor, optimisticMessage, reactionsOf, sendBody, toggleReaction, type SendInput } from "./chat";
import { cardOpen, openCardIds, type LocalAnswer } from "./checkpoints";
import { expectSnapshot, live, type LiveCall } from "./live";
import { retryDelay, STREAM_CHECK_EVENT, streamHealth, streamStale } from "./stream";
import { HOST_SHOWN_EVENT } from "./embed-client";
import { waitingLoginCard } from "./login";
import type { OwnerSettings } from "./owner-settings";
import { refsOf } from "./entity-text";
import { joinedRefusal, readTab, tabMarker, tabUnreadOf, withTab, type RoomTab } from "./rooms";
import { moveQueued, withoutQueued } from "./session";
import { mergeMessage } from "./text";
import { toast, toastError } from "./toast";
import { runEnded } from "./work-log";
import { turnLive } from "./trace";
import { mergeConversationSnapshot, roomWithMessage } from "./conversations";
import type {
  Activity,
  AgentDecision,
  ApprovalRecord,
  AuthStatus,
  Bootstrap,
  ConnectorEntry,
  DecisionBody,
  Device,
  FileRecord,
  FileUsage,
  JobDetail,
  IncomingInvite,
  LiveFrame,
  Limits,
  McpConnection,
  Me,
  Message,
  ModelList,
  NodeMemory,
  NodePublic,
  PeerRequest,
  QueuedRun,
  Room,
  Routine,
  RoutineRun,
  RunStep,
  SearchResult,
  SessionAction,
  StatusCard,
  TrustView,
  TurnTraceView,
  WorkMode,
} from "./types";
import { here } from "./native";

export type Author = "all" | "people" | "nodes";

export const keys = {
  me: ["me"] as const,
  status: ["auth-status"] as const,
  bootstrap: ["bootstrap"] as const,
  activity: ["activity"] as const,
  /** Every loaded list of a room's messages (all, people only, nodes only). */
  roomMessages: (roomId: string) => ["messages", roomId] as const,
  messages: (roomId: string, author: Author = "all") => ["messages", roomId, author] as const,
  memory: (nodeId: string) => ["memory", nodeId] as const,
  models: ["models"] as const,
  invites: ["invites"] as const,
  pins: (roomId: string) => ["pins", roomId] as const,
  search: (q: string, roomId: string | null, author: Author) => ["search", q, roomId ?? "", author] as const,
  devices: ["devices"] as const,
  approvals: ["approvals"] as const,
  decisions: ["decisions"] as const,
  /** Agents' questions of the last week, answered or not: a run card's checkpoints. */
  recentDecisions: ["decisions", "recent"] as const,
  /** The owner's own Ensemble settings (run profiles, Node's browsing rule). */
  ownerSettings: ["owner-settings"] as const,
  connectors: ["connectors"] as const,
  mcp: ["mcp-connections"] as const,
  /** The person's Ensemble Files matching a name ("" for the newest). */
  files: (q: string) => ["files", q] as const,
  /** A run card's computer job, and its run's steps; both keyed by the job. */
  job: (jobId: string) => ["job", jobId] as const,
  runSteps: (jobId: string) => ["run-steps", jobId] as const,
  /** An agent session: what runs now and its queue. */
  session: (sessionId: string) => ["session", sessionId] as const,
  /** My sessions (`GET /api/node/sessions`), by what was searched. */
  sessions: (q: string) => ["sessions", q] as const,
  /** The owner's routines, and one routine's runs. */
  routines: ["routines"] as const,
  routineRuns: (routineId: string) => ["routine-runs", routineId] as const,
  /** A plan card with its steps' run cards (`GET /api/node/plans/:id`). */
  plan: (planId: string) => ["plan", planId] as const,
  /** A room with other people: status cards, my trust settings, my shareable items, its peer requests. */
  roomStatus: (roomId: string) => ["room-status", roomId] as const,
  trust: (roomId: string) => ["trust", roomId] as const,
  shareable: (roomId: string) => ["shareable", roomId] as const,
  requests: (roomId: string) => ["requests", roomId] as const,
  /** The space that holds a room's work, its board, the pages it follows, its decisions, its steward and my preferences there. */
  roomSpace: (roomId: string) => ["room-space", roomId] as const,
  board: (roomId: string) => ["room-board", roomId] as const,
  roomPages: (roomId: string) => ["room-pages", roomId] as const,
  roomDecisions: (roomId: string) => ["room-decisions", roomId] as const,
  steward: (roomId: string) => ["room-steward", roomId] as const,
  roomPrefs: (roomId: string) => ["room-prefs", roomId] as const,
  candidates: (roomId: string, q: string) => ["room-candidates", roomId, q] as const,
  ownSpaces: ["own-spaces"] as const,
  /** The latest picture of a run's browser tab (owner only). */
  live: (jobId: string) => ["live", jobId] as const,
  /** A node's own captures on my computers. */
  nodeCaptures: (nodeId: string) => ["node-captures", nodeId] as const,
  /** A node turn's trace (owner only). */
  turnTrace: (turnId: string) => ["turn-trace", turnId] as const,
};

/** How often an active run on screen is read again. */
export const RUN_POLL_MS = 2500;
const confirmedReads = new Map<string, number>();

/** Messages per page of a room. */
export const PAGE = 100;

export const DEFAULT_LIMITS: Limits = { roomPeople: 5, nodesPerPerson: 3, crewNodes: 24, pins: 25, reactions: ["👍", "❤️", "😂", "🎉", "👀", "✅", "🙏", "🔥"], declineBlockDays: 30 };

export const limitsOf = (boot: Bootstrap | undefined): Limits => ({ ...DEFAULT_LIMITS, ...(boot?.limits ?? {}) });

export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: () => api<Me>("/api/auth/me"),
    retry: (count, error) => !(error instanceof ApiError && error.status === 401) && count < 2,
    staleTime: 60_000,
  });
}

export function useAuthStatus() {
  return useQuery({ queryKey: keys.status, queryFn: () => api<AuthStatus>("/api/auth/status"), staleTime: 5 * 60_000 });
}

export function useBootstrap(enabled = true) {
  const client = useQueryClient();
  return useQuery({ queryKey: keys.bootstrap, queryFn: async () => {
    const fresh = await api<Bootstrap>("/api/node/bootstrap");
    for (const room of fresh.rooms) {
      const key = `${fresh.me.id}:${room.id}`;
      confirmedReads.set(key, Math.max(confirmedReads.get(key) ?? 0, room.readSeq ?? 0));
    }
    const current = client.getQueryData<Bootstrap>(keys.bootstrap);
    return current?.me.id === fresh.me.id ? { ...fresh, rooms: mergeConversationSnapshot(current.rooms, fresh.rooms) } : fresh;
  }, enabled });
}

export function useActivity(enabled = true) {
  return useQuery({ queryKey: keys.activity, queryFn: () => api<Activity>("/api/node/activity"), refetchInterval: 30_000, enabled });
}

/** A run's open sign-in card, from the cards waiting for me that the shell keeps fresh: no request of its own. */
export function useRunLoginCard(jobId: string | null): Message | undefined {
  const activity = useQuery({ queryKey: keys.activity, queryFn: () => api<Activity>("/api/node/activity"), enabled: false });
  return jobId ? waitingLoginCard(activity.data?.approvals ?? [], jobId) : undefined;
}

const messagesPath = (roomId: string, author: Author, extra = "") => `/api/node/rooms/${roomId}/messages?limit=${PAGE}${author === "all" ? "" : `&author=${author}`}${extra}`;

async function fetchMessages(client: QueryClient, roomId: string, author: Author): Promise<Message[]> {
  const fresh = (await api<{ messages: Message[] }>(messagesPath(roomId, author))).messages;
  return keepOlder(client.getQueryData<Message[]>(keys.messages(roomId, author)) ?? [], fresh, PAGE);
}

/** A room's newest messages; earlier pages loaded with `loadOlder` stay through refetches. */
export function useMessages(roomId: string, author: Author = "all", enabled = true) {
  const client = useQueryClient();
  return useQuery({ queryKey: keys.messages(roomId, author), queryFn: () => fetchMessages(client, roomId, author), enabled: enabled && Boolean(roomId) });
}

/** The room's loaded messages, fetching the newest page first when nothing is loaded yet. */
export function ensureMessages(client: QueryClient, roomId: string, author: Author): Promise<Message[]> {
  return client.ensureQueryData({ queryKey: keys.messages(roomId, author), queryFn: () => fetchMessages(client, roomId, author) });
}

/** Loads the page before the oldest loaded message; returns how many came back. */
export async function loadOlder(client: QueryClient, roomId: string, author: Author): Promise<number> {
  const list = client.getQueryData<Message[]>(keys.messages(roomId, author)) ?? [];
  const oldest = list.find((row) => !row.id.startsWith("local-"))?.seq;
  if (!oldest || oldest <= 1) return 0;
  const { messages } = await api<{ messages: Message[] }>(messagesPath(roomId, author, `&before=${oldest}`));
  client.setQueryData<Message[]>(keys.messages(roomId, author), (current) => messages.reduce((acc, row) => mergeMessage(acc, row), current ?? []));
  return messages.length;
}

/** Applies a change to every loaded list of a room's messages. */
export function updateMessages(client: QueryClient, roomId: string, change: (list: Message[], author: Author) => Message[]) {
  for (const [key, list] of client.getQueriesData<Message[]>({ queryKey: keys.roomMessages(roomId) })) {
    if (!list) continue;
    client.setQueryData<Message[]>(key, change(list, (key[2] as Author | undefined) ?? "all"));
  }
}

/** Puts a message (new or changed) into every loaded list it belongs in. */
export function putMessage(client: QueryClient, message: Message) {
  updateMessages(client, message.roomId, (list, author) => (matchesAuthor(message, author) ? mergeMessage(list, message) : list));
  client.setQueryData<Bootstrap>(keys.bootstrap, current => current ? {
    ...current, rooms: current.rooms.map(room => room.id === message.roomId ? roomWithMessage(room, message, current.me.id) : room),
  } : current);
}

export function useRoom(roomId: string): Room | undefined {
  const boot = useBootstrap();
  return boot.data?.rooms.find((room) => room.id === roomId);
}

/** Replaces a room in the bootstrap with a fresh room view, keeping its list fields (unread, last). */
export function putRoom(client: QueryClient, room: Room) {
  client.setQueryData<Bootstrap>(keys.bootstrap, (current) =>
    current
      ? {
          ...current,
          rooms: current.rooms.some((row) => row.id === room.id)
            ? current.rooms.map((row) => (row.id === room.id ? { ...row, ...room, unread: row.unread, readSeq: row.readSeq, last: row.last } : row))
            : [room, ...current.rooms],
        }
      : current,
  );
}

export function nodesById(boot: Bootstrap | undefined, room?: Room): Map<string, NodePublic> {
  const map = new Map<string, NodePublic>();
  for (const node of boot?.nodes ?? []) map.set(node.id, node);
  for (const source of [room, ...(boot?.rooms ?? [])]) {
    for (const member of source?.members ?? []) if (member.kind === "node" && !map.has(member.node.id)) map.set(member.node.id, member.node);
  }
  return map;
}

/** When a reply still shows no sign after a send, the room is read again and the stream checks itself. */
const REPLY_CHECKS_MS = [12_000, 40_000, 90_000];

/**
 * Sends a message: it shows at once, and stays with "Not sent" when the server refuses. `expect`: the node
 * that should answer, whose working row shows at once (lib/live.ts `expect`). Its files are
 * already in Files, so a retry (same clientId) only sends their ids again.
 */
export function useSend(roomId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: SendInput) => {
      if (input.fileTarget && (input.files?.length || input.replyTo)) throw new Error("Send attachments or message replies separately from a routed file question.");
      const body = sendBody(input);
      return api<{ message: Message }>(input.fileTarget ? "/api/node/files/query" : `/api/node/rooms/${roomId}/messages`, {
        body: input.fileTarget ? { body: body.body, clientId: body.clientId, fileQuotes: body.fileQuotes, target: input.fileTarget } : body,
      }).then(result => result.message);
    },
    onMutate: (input) => {
      const boot = client.getQueryData<Bootstrap>(keys.bootstrap);
      putMessage(client, optimisticMessage(roomId, boot?.me.id ?? "", input));
      // The node that should answer shows working at once, not when the stream first says so.
      if (input.expect) live.expect(roomId, { nodeId: input.expect.nodeId, clientId: input.clientId, private: input.expect.private });
    },
    onSuccess: (message, input) => {
      putMessage(client, message);
      live.sent(roomId, input.clientId, message.id);
      void client.invalidateQueries({ queryKey: keys.bootstrap });
      // Still no sign of the node a little later: read the room again (the stream may have missed it) and let the
      // stream check itself; the working row stays until the node starts or answers.
      if (input.expect) {
        for (const delay of REPLY_CHECKS_MS) {
          setTimeout(() => {
            if (expectSnapshot(roomId)?.clientId !== input.clientId) return;
            void client.invalidateQueries({ queryKey: keys.roomMessages(roomId) });
            window.dispatchEvent(new Event(STREAM_CHECK_EVENT));
          }, delay);
        }
      }
    },
    onError: (error, input) => {
      live.unexpect(roomId, input.clientId);
      const failed = { ...optimisticMessage(roomId, client.getQueryData<Bootstrap>(keys.bootstrap)?.me.id ?? "", input), sending: false, failed: error instanceof Error ? error.message : String(error) };
      putMessage(client, failed);
    },
  });
}

type FilesAnswer = { files: FileRecord[]; usage?: FileUsage };

const filesQuery = (q: string) => ({
  queryKey: keys.files(q),
  queryFn: () => api<FilesAnswer>(`/api/documents${q ? `?q=${encodeURIComponent(q.slice(0, 200))}` : ""}`),
  staleTime: 30_000,
});

/** The person's Ensemble Files, newest first; `q` matches names. */
export function useFiles(q: string, enabled: boolean) {
  return useQuery({ ...filesQuery(q), enabled, placeholderData: keepPreviousData });
}

let maxFileBytes: number | null = null;

/** The largest file this server keeps, from the Files list (read once); null when unknown. */
export async function fileLimit(client: QueryClient): Promise<number | null> {
  if (maxFileBytes) return maxFileBytes;
  const result = await client.fetchQuery({ ...filesQuery(""), staleTime: 5 * 60_000 }).catch(() => null);
  maxFileBytes = result?.usage?.maxFileBytes ?? null;
  return maxFileBytes;
}

/** Every answer to a card on its way (`useSettle`, `useDecide`): the strip above the composer drops its card at once. */
const ANSWER_KEY = ["answer"] as const;

export function useSettle() {
  const client = useQueryClient();
  return useMutation({
    mutationKey: ANSWER_KEY,
    mutationFn: (input: { messageId: string; decision: "approve" | "discard"; callIds?: string[]; body?: string }) =>
      api<{ message: Message }>(`/api/node/approvals/${input.messageId}`, { body: { decision: input.decision, callIds: input.callIds, body: input.body } }).then((result) => result.message),
    onSuccess: (message) => {
      putMessage(client, message);
      void client.invalidateQueries({ queryKey: keys.activity });
    },
    // Refused (answered elsewhere meanwhile, or no longer waiting): the card is read again, so it shows where it stands.
    onError: (_error, input) => rereadCards(client, [input.messageId]),
  });
}

/** Adds or takes back my reaction; the change shows at once and is undone if the server refuses. */
export function useReact() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { message: Message; emoji: string }) => api<{ message: Message }>(`/api/node/messages/${input.message.id}/reactions`, { body: { emoji: input.emoji } }).then((result) => result.message),
    onMutate: ({ message, emoji }) => {
      const meId = client.getQueryData<Bootstrap>(keys.bootstrap)?.me.id ?? "";
      putMessage(client, { ...message, data: { ...message.data, reactions: toggleReaction(reactionsOf(message), emoji, meId) } });
    },
    onSuccess: (message) => putMessage(client, message),
    onError: (error, { message }) => {
      putMessage(client, message);
      const kind = client.getQueryData<Bootstrap>(keys.bootstrap)?.rooms.find((room) => room.id === message.roomId)?.kind;
      toastError(joinedRefusal("react", error instanceof ApiError ? error.status : undefined, kind) ?? error);
    },
  });
}

export function useDeleteMessage() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (message: Message) => api<void>(`/api/node/messages/${message.id}`, { method: "DELETE" }),
    onMutate: (message) => putMessage(client, { ...message, body: "", mentions: [], data: { ...message.data, deleted: true, reactions: undefined } }),
    onError: (error, message) => {
      putMessage(client, message);
      toastError(error);
    },
  });
}

export function usePin(roomId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { messageId: string; pinned: boolean }) => api<{ room: Room }>(`/api/node/rooms/${roomId}/pins`, { body: input }).then((result) => result.room),
    onSuccess: (room) => {
      putRoom(client, room);
      void client.invalidateQueries({ queryKey: keys.pins(roomId) });
    },
    onError: (error) => {
      const kind = client.getQueryData<Bootstrap>(keys.bootstrap)?.rooms.find((room) => room.id === roomId)?.kind;
      toastError(joinedRefusal("pin", error instanceof ApiError ? error.status : undefined, kind) ?? error);
    },
  });
}

export function usePins(roomId: string, enabled: boolean) {
  return useQuery({ queryKey: keys.pins(roomId), queryFn: () => api<{ messages: Message[] }>(`/api/node/rooms/${roomId}/pins`).then((result) => result.messages), enabled });
}

/** Every model a node can use. Own keys and AI plans take a moment, so this is asked for only when a picker opens. */
export function useModels(enabled: boolean) {
  return useQuery({ queryKey: keys.models, queryFn: () => api<ModelList>("/api/node/models"), enabled, staleTime: 60_000 });
}

export function useInvites() {
  return useQuery({ queryKey: keys.invites, queryFn: () => api<{ invites: IncomingInvite[] }>("/api/node/invites").then((result) => result.invites) });
}

export function useSearch(q: string, roomId: string | null, author: Author) {
  const query = q.trim();
  return useQuery({
    queryKey: keys.search(query, roomId, author),
    queryFn: () => {
      const params = new URLSearchParams({ q: query, author });
      if (roomId) params.set("roomId", roomId);
      return api<{ results: SearchResult[] }>(`/api/node/search?${params}`).then((result) => result.results);
    },
    enabled: query.length >= 2,
    placeholderData: keepPreviousData,
    staleTime: 10_000,
  });
}

/** Ensemble's paired computers, with the folders each shares. */
export function useDevices(enabled = true) {
  return useQuery({ queryKey: keys.devices, queryFn: () => api<{ devices: Device[] }>("/api/devices").then((result) => result.devices), enabled, refetchInterval: enabled ? 30_000 : false });
}

/** Run approvals waiting for me. The stream's `node.needs` re-reads them at once; the poll is the fallback. */
export function useApprovals() {
  return useQuery({ queryKey: keys.approvals, queryFn: () => api<{ approvals: ApprovalRecord[] }>("/api/approvals").then((result) => result.approvals), refetchInterval: 60_000 });
}

/** Agents' questions waiting for me (a run card answers its own). */
export function useDecisions() {
  return useQuery({ queryKey: keys.decisions, queryFn: () => api<{ decisions: AgentDecision[] }>("/api/decisions?status=pending").then((result) => result.decisions), refetchInterval: 60_000 });
}

/** Agents' questions of the last week with their answers: a run card's checkpoints. Read while a run card that asked is on screen. */
export function useRecentDecisions(enabled: boolean) {
  return useQuery({ queryKey: keys.recentDecisions, queryFn: () => api<{ decisions: AgentDecision[] }>("/api/decisions?status=recent").then((result) => result.decisions), enabled, staleTime: 15_000 });
}

/** The owner's own Ensemble settings (run profiles, Node's browsing rule). */
export function useOwnerSettings(enabled = true) {
  return useQuery({ queryKey: keys.ownerSettings, queryFn: ownerSettings.get, enabled, staleTime: 60_000, retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2 });
}

/** Changes the owner's Ensemble settings: only what changed is sent; Ensemble merges it and answers with the whole. */
export function useSaveOwnerSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: Record<string, unknown>) => ownerSettings.save(patch),
    onSuccess: (settings) => client.setQueryData<OwnerSettings>(keys.ownerSettings, settings),
  });
}

type Listener = () => void;

/** Answers given here that their card does not show yet, by card: the card reads as answered until Ensemble updates it. */
const localAnswers = new Map<string, LocalAnswer>();
const answerListeners = new Set<Listener>();
const onAnswers = (listener: Listener) => (answerListeners.add(listener), () => void answerListeners.delete(listener));

/** Kept for the page's life: Ensemble's own state wins as soon as the card is no longer pending (`withLocalAnswer`). */
export function answerLocally(messageId: string, answer: LocalAnswer) {
  localAnswers.set(messageId, answer);
  for (const listener of answerListeners) listener();
}

/** The answer given here to this card, while its card may still say pending. */
export function useLocalAnswer(messageId: string): LocalAnswer | undefined {
  return useSyncExternalStore(onAnswers, () => localAnswers.get(messageId), () => undefined);
}

/** Where an answer given here stands: on its way to Ensemble, or answered (the card may still say pending). */
export type AnswerState = "sending" | "answered";

/**
 * Answers given here, by card id and by decision id (`useSettle`, `useDecide`): on their way, or answered here (a local
 * answer). A failed answer is neither: its card asks again, with its error.
 */
export function useAnswerStates(): ReadonlyMap<string, AnswerState> {
  const sending = useMutationState({
    filters: { mutationKey: ANSWER_KEY, status: "pending" },
    select: (mutation) => {
      const input = mutation.state.variables as { cardId?: string; messageId?: string; id?: string } | undefined;
      return [input?.cardId, input?.messageId, input?.id].filter(Boolean).join(" ");
    },
  }).join(" ");
  const answered = useSyncExternalStore(onAnswers, () => [...localAnswers.keys()].join(" "), () => "");
  return useMemo(() => {
    const states = new Map<string, AnswerState>();
    for (const id of answered ? answered.split(" ") : []) states.set(id, "answered");
    for (const id of sending ? sending.split(" ") : []) if (!states.has(id)) states.set(id, "sending");
    return states;
  }, [sending, answered]);
}

/** A run approval answered in this tab: Ensemble's list drops it, so its run card keeps the checkpoint from here. */
export type AnsweredApproval = { id: string; runId: string; jobId: string | null; title: string; decision: "approved" | "rejected"; at: string };
let answeredApprovals: readonly AnsweredApproval[] = [];
const approvalListeners = new Set<Listener>();
const onApprovals = (listener: Listener) => (approvalListeners.add(listener), () => void approvalListeners.delete(listener));

function rememberApproval(row: AnsweredApproval) {
  answeredApprovals = [...answeredApprovals.filter((item) => item.id !== row.id), row].slice(-100);
  for (const listener of approvalListeners) listener();
}

/** Every run approval answered in this tab; a run card picks its own. */
export function useAnsweredApprovals(): readonly AnsweredApproval[] {
  return useSyncExternalStore(onApprovals, () => answeredApprovals, () => answeredApprovals);
}

/** A run card's computer job: status, engine, model, progress, summary, events. Read again every few seconds while `poll` and the job has not ended; an ended job does not change. */
export function useJob(jobId: string, options: { enabled: boolean; poll: boolean }) {
  return useQuery({
    queryKey: keys.job(jobId),
    queryFn: () => api<JobDetail>(`/api/agent/jobs/${jobId}`),
    enabled: options.enabled,
    staleTime: (query) => (runEnded(query.state.data?.job.status) ? Number.POSITIVE_INFINITY : 0),
    refetchInterval: (query) => (options.poll && !runEnded(query.state.data?.job.status) ? RUN_POLL_MS : false),
    retry: (count, error) => !(error instanceof ApiError && (error.status === 404 || error.status === 403)) && count < 2,
  });
}

/** What the stream last said about each run's live view (`node.live`): when, and why it is paused. */
const liveHeard = new Map<string, { when: number; at: string | null; paused: string | null }>();

/**
 * A working run's live view, while its card is on screen: read again when the stream says it changed,
 * with a gentle poll as the fallback (every 3 s once the computer sends pictures; rarely before, or
 * while the stream keeps up). Paused, the stream's reason shows when the API's headers cannot be read.
 */
export function useLiveView(jobId: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.live(jobId),
    queryFn: async ({ signal }): Promise<LiveFrame | null> => {
      const frame = await liveFrame(jobId, signal);
      const heard = liveHeard.get(jobId);
      // Where the API's headers cannot be read, the stream's reason keeps a paused view paused.
      if (!frame && heard?.paused && Date.now() - heard.when < 15_000) return { image: null, at: heard.at, tab: null, url: null, title: null, width: null, height: null, paused: heard.paused };
      return frame;
    },
    enabled: Boolean(jobId) && enabled,
    staleTime: 0,
    gcTime: 60_000,
    retry: false,
    refetchInterval: (query) => {
      const heard = liveHeard.get(jobId);
      if (heard && Date.now() - heard.when < 10_000) return 12_000;
      return query.state.data ? 3_000 : 15_000;
    },
  });
}

/** A node's own captures on my computers, newest first. */
export function useNodeCaptures(nodeId: string, enabled = true) {
  return useQuery({ queryKey: keys.nodeCaptures(nodeId), queryFn: () => evidence.ofNode(nodeId).then((rows) => [...rows].reverse()), enabled: Boolean(nodeId) && enabled, staleTime: 30_000 });
}

/** A node turn's trace, read while its drawer is open, and again every few seconds while the turn still runs (its trace is kept when it ends). */
export function useTurnTrace(turnId: string | null) {
  return useQuery({
    queryKey: keys.turnTrace(turnId ?? ""),
    queryFn: () => api<TurnTraceView>(`/api/node/turns/${encodeURIComponent(turnId!)}/trace`),
    enabled: Boolean(turnId),
    retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    refetchInterval: (query) => (query.state.data && !query.state.data.trace && turnLive(query.state.data.turn) ? 4000 : false),
  });
}

/** A node's memories and my own memories about me, live ones first (`GET /api/node/nodes/:id/memory`). */
export function useMemories(nodeId: string) {
  return useQuery({ queryKey: keys.memory(nodeId), queryFn: () => api<{ memories: NodeMemory[] }>(`/api/node/nodes/${nodeId}/memory`).then((result) => result.memories) });
}

/**
 * Changes one memory (`PATCH …/memory/:memoryId`): new words make a revision that replaces it (a new id), a
 * pin or an archive applies in place; or deletes it with its earlier revisions. The list is read again after.
 * One per memory row, so a row stays busy until its own request ends. A failure is a notice from here, not
 * from `mutate`, so it shows even when its row is gone by then (the drawer closed, or the memory was
 * replaced meanwhile).
 */
export function useMemoryActions(nodeId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { memoryId: string; change: { content?: string; pinned?: boolean; archived?: boolean } | "delete" }): Promise<NodeMemory | null> =>
      input.change === "delete"
        ? api<void>(`/api/node/nodes/${nodeId}/memory/${input.memoryId}`, { method: "DELETE" }).then(() => null)
        : api<{ memory: NodeMemory }>(`/api/node/nodes/${nodeId}/memory/${input.memoryId}`, { method: "PATCH", body: input.change }).then((result) => result.memory),
    onError: toastError,
    onSettled: () => client.invalidateQueries({ queryKey: keys.memory(nodeId) }),
  });
}

/** Sends or discards one held capture; its card settles when all of its files are answered. */
export function useReleaseHeld() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; decision: "approve" | "discard" }) => evidence.release(input.id, input.decision),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["node-captures"] }),
  });
}

/** The engine trace of a job's run: every tool call, thinking, message and the result. Read only while the work log is open. */
export function useRunSteps(jobId: string, runId: string | null | undefined, enabled: boolean, poll: boolean) {
  return useQuery({
    queryKey: keys.runSteps(jobId),
    queryFn: () => api<{ run: { steps: RunStep[] } }>(`/api/runs/${runId}`).then((result) => result.run.steps ?? []),
    enabled: enabled && Boolean(runId),
    refetchInterval: poll ? RUN_POLL_MS : false,
    placeholderData: keepPreviousData,
    retry: (count, error) => !(error instanceof ApiError && (error.status === 404 || error.status === 403)) && count < 2,
  });
}

/** Stops a computer job (only the person whose computer runs it may). */
export function useStopJob() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => api<void>(`/api/agent/jobs/${jobId}/stop`, { method: "POST" }),
    onSettled: (_data, _error, jobId) => void client.invalidateQueries({ queryKey: keys.job(jobId) }),
  });
}

/** An agent session: its status, what runs now and its queue. Read again every few seconds while `poll`. */
export function useSession(sessionId: string | null | undefined, options: { enabled: boolean; poll: boolean }) {
  return useQuery({
    queryKey: keys.session(sessionId ?? ""),
    queryFn: () => sessions.get(sessionId!),
    enabled: Boolean(sessionId) && options.enabled,
    refetchInterval: options.poll ? RUN_POLL_MS : false,
    retry: (count, error) => !(error instanceof ApiError && (error.status === 404 || error.status === 403)) && count < 2,
  });
}

/** My sessions, most recently active first: read again on a session card's change and, gently, every 20 seconds while shown. */
export function useSessionList(q: string) {
  return useQuery({ queryKey: keys.sessions(q), queryFn: () => sessions.list(q), refetchInterval: 20_000, placeholderData: keepPreviousData });
}

/** Tells an agent session to queue, steer, replace or stop; the session and the run are read again after. */
export function useSessionControl(sessionId: string, jobId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: SessionAction) => sessions.control(sessionId, body),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.session(sessionId) });
      void client.invalidateQueries({ queryKey: ["sessions"] });
      if (jobId) void client.invalidateQueries({ queryKey: keys.job(jobId) });
    },
  });
}

/** Hands a session to another node: the session and its card are read again, so the card says who manages it now. */
export function useHandOver(sessionId: string, cardId?: string | null) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (nodeId: string) => sessions.handOver(sessionId, nodeId),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.session(sessionId) });
      void client.invalidateQueries({ queryKey: ["sessions"] });
      rereadCards(client, [cardId]);
    },
  });
}

const sameOrder = (a: readonly QueuedRun[], b: readonly QueuedRun[]) => a.length === b.length && a.every((row, at) => row.jobId === b[at]!.jobId);

/**
 * A session's queue with its edits: a move or a cancel shows at once, goes back with the server's
 * words when Ensemble refuses it, and gives way to Ensemble's queue once that shows the change (or
 * after a few seconds). One edit at a time.
 */
export function useSessionQueue(sessionId: string, base: QueuedRun[]) {
  const client = useQueryClient();
  const [pending, setPending] = useState<{ queue: QueuedRun[]; settled: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const baseKey = base.map((row) => row.jobId).join(",");
  const baseRef = useRef(base);
  baseRef.current = base;
  useEffect(() => {
    if (!pending?.settled) return;
    if (sameOrder(baseRef.current, pending.queue)) {
      setPending(null);
      return;
    }
    const timer = setTimeout(() => setPending(null), 8000);
    return () => clearTimeout(timer);
  }, [baseKey, pending]);
  const queue = pending?.queue ?? base;
  const busy = Boolean(pending && !pending.settled);
  const apply = async (next: QueuedRun[], call: () => Promise<unknown>) => {
    setError(null);
    setPending({ queue: next, settled: false });
    try {
      await call();
      setPending({ queue: next, settled: true });
      void client.invalidateQueries({ queryKey: keys.session(sessionId) });
    } catch (failure) {
      setPending(null);
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  return {
    queue,
    busy,
    error,
    move(jobId: string, delta: -1 | 1) {
      const next = busy ? null : moveQueued(queue, jobId, delta);
      if (next) void apply(next, () => sessions.reorder(sessionId, next.map((row) => row.jobId)));
    },
    cancel(jobId: string) {
      if (busy) return;
      void apply(withoutQueued(queue, jobId), () => sessions.cancel(sessionId, jobId));
    },
  };
}

/** After an answer: the questions and approvals waiting, and the run that waited on it. */
function refreshAnswered(client: QueryClient, jobId: string | undefined) {
  void client.invalidateQueries({ queryKey: keys.decisions });
  void client.invalidateQueries({ queryKey: keys.approvals });
  if (jobId) void client.invalidateQueries({ queryKey: keys.job(jobId) });
}

/**
 * Answers a question from an agent or from the owner's computer. Once answered it leaves the pending
 * list, and `note` (when given) is shown. `cardId`: the card in the chat that asked, read again after.
 */
export function useDecide() {
  const client = useQueryClient();
  return useMutation({
    mutationKey: ANSWER_KEY,
    mutationFn: (input: { id: string; body: DecisionBody; jobId?: string; note?: string; cardId?: string }) => api<unknown>(`/api/decisions/${input.id}/decide`, { body: input.body }),
    onSuccess: (_data, input) => {
      client.setQueryData<AgentDecision[]>(keys.decisions, (rows) => rows?.filter((row) => row.id !== input.id));
      if (input.note) toast(input.note, "ok");
    },
    onSettled: (_data, _error, input) => {
      refreshAnswered(client, input.jobId);
      if (input.cardId) rereadCards(client, [input.cardId]);
    },
  });
}

/** Approves or rejects a run approval; its run card keeps a checkpoint of the answer. */
export function useDecideApproval() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; decision: "approved" | "rejected"; jobId?: string; runId?: string; title?: string }) => api<unknown>(`/api/approvals/${input.id}/decide`, { body: { decision: input.decision } }),
    onSuccess: (_data, input) => {
      const row = client.getQueryData<ApprovalRecord[]>(keys.approvals)?.find((item) => item.id === input.id);
      rememberApproval({ id: input.id, runId: input.runId ?? row?.runId ?? "", jobId: input.jobId ?? row?.jobId ?? null, title: input.title ?? row?.title ?? "Approval", decision: input.decision, at: new Date().toISOString() });
      client.setQueryData<ApprovalRecord[]>(keys.approvals, (rows) => rows?.filter((item) => item.id !== input.id));
      toast(input.decision === "approved" ? "Approved." : "Rejected.", "ok");
    },
    onSettled: (_data, _error, input) => refreshAnswered(client, input.jobId),
  });
}

export function useConnectors() {
  return useQuery({ queryKey: keys.connectors, queryFn: () => api<{ entries: ConnectorEntry[] }>("/api/connectors/catalog").then((result) => result.entries), staleTime: 60_000 });
}

/** The owner's routines, with when each runs next and its newest runs. The event stream (`node.routine`) reads them again when one changes or starts a run; the slow poll only catches up. */
export function useRoutines(enabled = true) {
  return useQuery({ queryKey: keys.routines, queryFn: routines.list, enabled, refetchInterval: 5 * 60_000 });
}

/** A routine's runs, newest first, while its history is open. */
export function useRoutineRuns(routineId: string, enabled: boolean) {
  return useQuery({ queryKey: keys.routineRuns(routineId), queryFn: () => routines.runs(routineId), enabled, refetchInterval: enabled ? 5 * 60_000 : false });
}

/** A plan card with its steps' run cards, which are not in the timeline; the event stream keeps both current once read. */
export function usePlan(planId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: keys.plan(planId ?? ""),
    queryFn: () => planById(planId!),
    enabled: Boolean(planId) && enabled,
    retry: (count, error) => !(error instanceof ApiError && (error.status === 404 || error.status === 403)) && count < 2,
  });
}

/** Every person's status card in a room with other people (presence, away, their work at the detail they chose). Read again each minute while shown. */
/** Everyone's status card here; `node.presence` and `node.cards` read them again when someone's changes. */
export function useRoomStatus(roomId: string, enabled: boolean) {
  return useQuery({ queryKey: keys.roomStatus(roomId), queryFn: () => peopleRooms.status(roomId), enabled });
}

/** The room's space as I see it, with my offer to join it; `node.room` reads it again when it is linked or unlinked. */
export function useRoomSpace(roomId: string, enabled: boolean) {
  return useQuery({ queryKey: keys.roomSpace(roomId), queryFn: () => roomWork.space(roomId), enabled, staleTime: 30_000 });
}

/** The room's board, for people in its space; read again on `node.room`, and now and then while it is shown. */
export function useRoomBoard(roomId: string, enabled: boolean) {
  return useQuery({ queryKey: keys.board(roomId), queryFn: () => roomWork.board(roomId), enabled, refetchInterval: enabled ? 60_000 : false });
}

export function useRoomPages(roomId: string, enabled: boolean) {
  return useQuery({ queryKey: keys.roomPages(roomId), queryFn: () => roomWork.pages(roomId), enabled });
}

export function useRoomDecisions(roomId: string, enabled: boolean) {
  return useQuery({ queryKey: keys.roomDecisions(roomId), queryFn: () => roomWork.decisions(roomId), enabled });
}

export function useSteward(roomId: string, enabled: boolean) {
  return useQuery({ queryKey: keys.steward(roomId), queryFn: () => roomWork.steward(roomId), enabled });
}

export function useRoomPrefs(roomId: string, enabled: boolean) {
  return useQuery({ queryKey: keys.roomPrefs(roomId), queryFn: () => roomWork.prefs(roomId), enabled });
}

/** The spaces I own: any of them can hold a room's work. */
export function useOwnSpaces(enabled: boolean) {
  return useQuery({ queryKey: keys.ownSpaces, queryFn: ownSpaces, enabled, staleTime: 60_000 });
}

/** Pages, tasks and files of mine and of the room's space, to mark shareable or to give a role. */
export function useShareCandidates(roomId: string, q: string, enabled: boolean) {
  return useQuery({ queryKey: keys.candidates(roomId, q), queryFn: () => peopleRooms.candidates(roomId, q), enabled, staleTime: 30_000, placeholderData: keepPreviousData });
}

/** Everything the room's space shows, read again (a link changed, a page's role, a decision). */
export function refreshRoomWork(client: QueryClient, roomId: string) {
  for (const key of [keys.roomSpace(roomId), keys.board(roomId), keys.roomPages(roomId), keys.roomDecisions(roomId), keys.steward(roomId)]) void client.invalidateQueries({ queryKey: key });
}

/** Linking the room's space (its creator), unlinking it, and my answer to the offer to join it. */
export function useSpaceActions(roomId: string) {
  const client = useQueryClient();
  const settle = (view?: unknown) => {
    if (view && typeof view === "object" && "space" in view) client.setQueryData(keys.roomSpace(roomId), view);
    refreshRoomWork(client, roomId);
    void client.invalidateQueries({ queryKey: keys.bootstrap });
  };
  return {
    link: useMutation({ mutationFn: (body: Parameters<typeof roomWork.link>[1]) => roomWork.link(roomId, body), onSuccess: settle }),
    unlink: useMutation({ mutationFn: () => roomWork.unlink(roomId), onSuccess: () => settle() }),
    join: useMutation({
      mutationFn: (input: { join: boolean; cardId?: string | null }) => roomWork.join(roomId, input.join),
      onSuccess: (view, input) => {
        settle(view);
        rereadCards(client, [input.cardId]);
      },
    }),
  };
}

/** A page's role (contract, decisions log, watched) and whether I watch it. */
export function usePageActions(roomId: string) {
  const client = useQueryClient();
  const put = (pages: Awaited<ReturnType<typeof roomWork.pages>>) => client.setQueryData(keys.roomPages(roomId), pages);
  return {
    role: useMutation({ mutationFn: (input: { pageId: string; role: Parameters<typeof roomWork.setPageRole>[2] }) => roomWork.setPageRole(roomId, input.pageId, input.role), onSuccess: put }),
    watch: useMutation({ mutationFn: (input: { pageId: string; watching: boolean }) => roomWork.watchPage(roomId, input.pageId, input.watching), onSuccess: put }),
  };
}

/** One of my nodes as the room's steward, or none. */
export function useStewardActions(roomId: string) {
  const client = useQueryClient();
  const done = () => {
    void client.invalidateQueries({ queryKey: keys.steward(roomId) });
    void client.invalidateQueries({ queryKey: keys.bootstrap });
  };
  return {
    set: useMutation({ mutationFn: (nodeId: string) => roomWork.setSteward(roomId, nodeId), onSuccess: (steward) => (client.setQueryData(keys.steward(roomId), steward), done()) }),
    end: useMutation({ mutationFn: () => roomWork.endSteward(roomId), onSuccess: () => (client.setQueryData(keys.steward(roomId), null), done()) }),
  };
}

export function useSetRoomPrefs(roomId: string) {
  const client = useQueryClient();
  return useMutation({ mutationFn: (body: Parameters<typeof roomWork.setPrefs>[1]) => roomWork.setPrefs(roomId, body), onSuccess: (prefs) => client.setQueryData(keys.roomPrefs(roomId), prefs) });
}

/** Starts one of my tasks on the room's board; my lead plans it in My crew (409 while my lead here is paused). */
export function useStartTask(roomId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { taskId: string; mode: Parameters<typeof roomWork.startTask>[2] }) => roomWork.startTask(roomId, input.taskId, input.mode),
    onSuccess: () => void client.invalidateQueries({ queryKey: keys.board(roomId) }),
  });
}

/** Says no to a task proposed to me on the room's board; whoever asked hears so privately, with my note. */
export function useDeclineTask(roomId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { taskId: string; note?: string }) => roomWork.declineTask(roomId, input.taskId, input.note),
    onSuccess: () => void client.invalidateQueries({ queryKey: keys.board(roomId) }),
  });
}

export function useTrust(roomId: string, enabled: boolean) {
  return useQuery({ queryKey: keys.trust(roomId), queryFn: () => peopleRooms.trust(roomId), enabled });
}

export function useShareable(roomId: string, enabled: boolean) {
  return useQuery({ queryKey: keys.shareable(roomId), queryFn: () => peopleRooms.shareable(roomId), enabled });
}

/** A room's peer requests as I may see them; `node.request` reads them again when one changes. */
export function useRoomRequests(roomId: string, enabled: boolean) {
  return useQuery({ queryKey: keys.requests(roomId), queryFn: () => peopleRooms.requests(roomId), enabled });
}

/** Cards that changed after a decision: read again at once, so the page does not wait for the event stream. */
function rereadCards(client: QueryClient, ids: ReadonlyArray<string | null | undefined>) {
  for (const id of new Set(ids.filter((row): row is string => Boolean(row)))) void messageById(id).then((message) => putMessage(client, message), () => undefined);
}

let needsTimer: ReturnType<typeof setTimeout> | null = null;
let needsIds: Set<string> | "all" = new Set();

/** The open cards loaded here that `id` is about (the card, or the card of that decision): all in the chat on screen, then others; every open one without an id. */
function openCardsAbout(client: QueryClient, ids: Set<string> | "all", limit = 12): Message[] {
  const onScreen = /^\/r\/([^/]+)/.exec(here().pathname)?.[1] ?? null;
  const open = new Map<string, Message>();
  for (const [, list] of client.getQueriesData<Message[]>({ queryKey: ["messages"] })) {
    for (const row of list ?? []) {
      if (row.kind !== "approval" || row.id.startsWith("local-") || !cardOpen(row.data)) continue;
      if (ids === "all" || ids.has(row.id) || (typeof row.data?.decisionId === "string" && ids.has(row.data.decisionId))) open.set(row.id, row);
    }
  }
  // Every one in the chat on screen; at most `limit` from the others.
  const newest = (a: Message, b: Message) => Date.parse(b.createdAt) - Date.parse(a.createdAt);
  const all = [...open.values()];
  return [...all.filter((row) => row.roomId === onScreen).sort(newest), ...all.filter((row) => row.roomId !== onScreen).sort(newest).slice(0, limit)];
}

/**
 * Needs me changed somewhere (an ask answered in the Hub, on the phone, by a computer; `id`: the decision or card it
 * is about): the matching open cards loaded here are read again, the chat on screen's first, once per burst. Their own
 * update on the stream usually came first; this settles a card whose update this page missed, so an answered ask
 * never stays open here. A copy read while it was still open never undoes an answer that arrived meanwhile.
 */
export function rereadOpenCards(client: QueryClient, id: string | null = null) {
  if (needsIds !== "all") {
    if (id) needsIds.add(id);
    else needsIds = "all";
  }
  if (needsTimer) return;
  needsTimer = setTimeout(() => {
    needsTimer = null;
    const ids = needsIds;
    needsIds = new Set();
    for (const card of openCardsAbout(client, ids)) {
      void messageById(card.id).then((message) => {
        const now = client.getQueriesData<Message[]>({ queryKey: ["messages"] }).flatMap(([, list]) => list ?? []).find((row) => row.id === message.id);
        if (now && !cardOpen(now.data) && cardOpen(message.data)) return;
        putMessage(client, message);
      }, () => undefined);
    }
  }, 400);
}

/** Accepts (optionally edited, optionally always), declines (with a note) or cancels a peer request. */
export function usePeerDecision(roomId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { requestId: string; action: "accept" | "decline" | "cancel"; text?: string; always?: boolean; note?: string; cardId?: string; mode?: WorkMode }) =>
      input.action === "accept"
        ? peerRequests.accept(input.requestId, { ...(input.text ? { text: input.text } : {}), ...(input.always ? { always: true } : {}), ...(input.mode ? { mode: input.mode } : {}) })
        : input.action === "decline"
          ? peerRequests.decline(input.requestId, input.note ? { note: input.note } : {})
          : peerRequests.cancel(input.requestId),
    onSuccess: (request, input) => {
      client.setQueryData<PeerRequest[]>(keys.requests(roomId), (current) => current?.map((row) => (row.id === request.id ? { ...row, ...request } : row)));
      void client.invalidateQueries({ queryKey: keys.requests(roomId) });
      // Its proposed task follows the request on the room's board; the cards waiting for me lose it.
      if (request.taskId) void client.invalidateQueries({ queryKey: keys.board(roomId) });
      void client.invalidateQueries({ queryKey: keys.activity });
      rereadCards(client, [request.cardId, request.ownerCardId, input.cardId]);
    },
  });
}

/** Asks another person here something, through their lead: its public card comes back at once. */
export function useCreateRequest(roomId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Parameters<typeof peopleRooms.request>[1]) => peopleRooms.request(roomId, body),
    onSuccess: (request) => {
      client.setQueryData<PeerRequest[]>(keys.requests(roomId), (current) => (current ? [request, ...current.filter((row) => row.id !== request.id)] : current));
      void client.invalidateQueries({ queryKey: keys.requests(roomId) });
      rereadCards(client, [request.cardId]);
    },
  });
}

/** Share to room: the copy lands in the Room at once. */
export function useShareToRoom() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { messageId: string; as: "me" | "lead" }) => shareToRoom(input.messageId, input.as),
    onSuccess: (message) => putMessage(client, message),
  });
}

/** I am away (until a time, with a note) or back: my card changes at once. */
export function useSetAway(roomId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Parameters<typeof peopleRooms.setAway>[1]) => peopleRooms.setAway(roomId, body),
    onSuccess: (card) => client.setQueryData<StatusCard[]>(keys.roomStatus(roomId), (current) => (current ? current.map((row) => (row.accountId === card.accountId ? card : row)) : [card])),
  });
}

export function useSetTrust(roomId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Parameters<typeof peopleRooms.setTrust>[1]) => peopleRooms.setTrust(roomId, body),
    onSuccess: (trust) => client.setQueryData<TrustView>(keys.trust(roomId), trust),
  });
}

export function useSetShareable(roomId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Parameters<typeof peopleRooms.setShareable>[1]) => peopleRooms.setShareable(roomId, body),
    onSuccess: (items) => client.setQueryData(keys.shareable(roomId), items),
  });
}

function putRoutine(client: QueryClient, routine: Routine) {
  client.setQueryData<Routine[]>(keys.routines, (list) => (list ? (list.some((row) => row.id === routine.id) ? list.map((row) => (row.id === routine.id ? routine : row)) : [...list, routine]) : list));
}

/**
 * What the routines list does to a routine: pause or resume it (at once, put back when Ensemble
 * refuses), run it now, delete it and give its webhook a new token. Each reads the list again after.
 */
export function useRoutineActions() {
  const client = useQueryClient();
  const refresh = (id: string) => {
    void client.invalidateQueries({ queryKey: keys.routines });
    void client.invalidateQueries({ queryKey: keys.routineRuns(id) });
  };
  return {
    /** The saved routine, in the list at once; for a form that made or changed it. */
    saved(routine: Routine) {
      putRoutine(client, routine);
      refresh(routine.id);
    },
    async setStatus(routine: Routine, status: Routine["status"]) {
      const before = client.getQueryData<Routine[]>(keys.routines);
      putRoutine(client, { ...routine, status, ...(status === "paused" ? { nextRunAt: null } : {}) });
      try {
        putRoutine(client, await routines.update(routine.id, { status }));
      } catch (error) {
        if (before) client.setQueryData(keys.routines, before);
        throw error;
      } finally {
        refresh(routine.id);
      }
    },
    async runNow(routine: Routine): Promise<RoutineRun> {
      const run = await routines.run(routine.id);
      client.setQueryData<RoutineRun[]>(keys.routineRuns(routine.id), (list) => (list ? [run, ...list.filter((row) => row.id !== run.id)] : list));
      putRoutine(client, { ...routine, runs: [run, ...routine.runs.filter((row) => row.id !== run.id)].slice(0, 5) });
      refresh(routine.id);
      return run;
    },
    async remove(routine: Routine) {
      await routines.remove(routine.id);
      client.setQueryData<Routine[]>(keys.routines, (list) => list?.filter((row) => row.id !== routine.id));
      client.removeQueries({ queryKey: keys.routineRuns(routine.id) });
    },
    async newToken(routine: Routine): Promise<string> {
      const token = await routines.token(routine.id);
      putRoutine(client, { ...routine, webhook: routine.webhook ? { ...routine.webhook, hasToken: true } : routine.webhook });
      refresh(routine.id);
      return token;
    },
  };
}

export function useMcpConnections() {
  return useQuery({ queryKey: keys.mcp, queryFn: () => api<{ connections: McpConnection[] }>("/api/mcp-connections").then((result) => result.connections), staleTime: 60_000 });
}

const readTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Marks a room read up to seq, at most once a second. In a room with other people a tab is read on its
 * own (`tab`: the Room, or My crew), with what stays unread there (`left`).
 */
export function markRead(client: QueryClient, roomId: string, seq: number, left = 0, tab?: RoomTab) {
  const boot = client.getQueryData<Bootstrap>(keys.bootstrap);
  const room = boot?.rooms.find((row) => row.id === roomId);
  if (!room) return;
  const marker = tab ? tabMarker(room, tab) : (room.readSeq ?? 0);
  if (marker >= seq) return;
  const key = `${boot?.me.id}:${roomId}${tab ? `:${tab}` : ""}`;
  if (!confirmedReads.has(key)) confirmedReads.set(key, marker);
  const before = tab ? tabUnreadOf(room)[tab] : (room.unread ?? 0);
  client.setQueryData<Bootstrap>(keys.bootstrap, (current) =>
    current ? { ...current, rooms: current.rooms.map((row) => (row.id === roomId ? (tab ? readTab(row, tab, seq, left) : { ...row, readSeq: seq, unread: left }) : row)) } : current,
  );
  clearTimeout(readTimers.get(key));
  readTimers.set(key, setTimeout(() => {
    readTimers.delete(key);
    void api(`/api/node/rooms/${roomId}/read`, { body: tab ? { tab, upTo: seq } : { seq } }).then(() => {
      confirmedReads.set(key, Math.max(confirmedReads.get(key) ?? 0, seq));
    }).catch(error => {
      const confirmed = confirmedReads.get(key) ?? 0;
      client.setQueryData<Bootstrap>(keys.bootstrap, current => current ? {
        ...current,
        rooms: current.rooms.map(row => {
          if (row.id !== roomId) return row;
          if (tab) return tabMarker(row, tab) === seq ? withTab(row, tab, confirmed, before) : row;
          return row.readSeq === seq ? { ...row, readSeq: confirmed, unread: room.unread } : row;
        }),
      } : current);
      void client.invalidateQueries({ queryKey: keys.bootstrap });
      toastError(error);
    });
  }, 800));
}

/** `node.statuses` rows as sent; anything malformed is left out. */
export function statusRows(value: unknown): Array<{ roomId: string; nodeId: string; state: string; private?: boolean; cardId?: string | null }> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row) => {
    const data = row as { roomId?: unknown; nodeId?: unknown; state?: unknown; private?: unknown; cardId?: unknown } | null;
    if (!data || typeof data.roomId !== "string" || typeof data.nodeId !== "string" || (data.state !== "thinking" && data.state !== "waiting")) return [];
    return [{ roomId: data.roomId, nodeId: data.nodeId, state: data.state, ...(typeof data.private === "boolean" ? { private: data.private } : {}), cardId: typeof data.cardId === "string" ? data.cardId : null }];
  });
}

/** The account's live stream: messages, card updates, who is thinking, room changes, requests to join. Opens itself again (lib/stream.ts). */
export function useNodeEvents(enabled: boolean) {
  const client = useQueryClient();
  const refresh = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Whether this window had a stream before: one opened again (after the window waited for Node's place) catches up like a reconnect.
  const streamed = useRef(false);
  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    const later = () => {
      if (refresh.current) return;
      refresh.current = setTimeout(() => {
        refresh.current = null;
        void client.invalidateQueries({ queryKey: keys.bootstrap });
      }, 600);
    };
    // A routine run's card changed: its routine's next and last runs, and its history, read again (once per burst).
    const changedRoutines = new Set<string>();
    let routineTimer: ReturnType<typeof setTimeout> | null = null;
    const laterRoutine = (routineId: string) => {
      changedRoutines.add(routineId);
      if (routineTimer) return;
      routineTimer = setTimeout(() => {
        routineTimer = null;
        void client.invalidateQueries({ queryKey: keys.routines });
        for (const id of changedRoutines) void client.invalidateQueries({ queryKey: keys.routineRuns(id) });
        changedRoutines.clear();
      }, 800);
    };
    // A session's card changed: the session list is read again (once per burst; only while it is shown).
    let sessionsTimer: ReturnType<typeof setTimeout> | null = null;
    const laterSessions = () => {
      if (sessionsTimer) return;
      sessionsTimer = setTimeout(() => {
        sessionsTimer = null;
        void client.invalidateQueries({ queryKey: ["sessions"] });
      }, 800);
    };
    // Every handler, attached to each stream this page opens (it opens a new one after the old one closed or went quiet).
    const handlers: Array<[string, (event: MessageEvent<string>) => void]> = [];
    const on = (type: string, handler: (event: MessageEvent<string>) => void) => void handlers.push([type, handler]);
    const onMessage = (event: MessageEvent<string>, fresh: boolean) => {
      const message = JSON.parse(event.data) as Message;
      putMessage(client, message);
      // A plan read with its run cards follows their changes too.
      if (message.kind === "plan") client.setQueryData<{ message: Message; runs: Message[] }>(keys.plan(message.id), (current) => (current ? { ...current, message } : current));
      if (message.planId) client.setQueryData<{ message: Message; runs: Message[] }>(keys.plan(message.planId), (current) => (current ? { ...current, runs: mergeMessage(current.runs, message) } : current));
      if (message.kind === "plan" && typeof message.data?.routine?.id === "string") laterRoutine(message.data.routine.id);
      // A plan for a task of a room's board shows on its row (`plan`, mine only): the board reads it again.
      if (message.kind === "plan" && message.private) void client.invalidateQueries({ queryKey: keys.board(message.roomId) });
      // A new message of the node's ends the text it was writing; an update of an older one (a card's state) does not.
      if (fresh && message.authorNodeId && message.kind !== "files" && message.data?.type !== "file_tracking") live.posted(message.roomId, message.authorNodeId);
      if (message.kind === "approval" || message.kind === "run") void client.invalidateQueries({ queryKey: keys.activity });
      // A run card changed: its open view reads the job (and the work log, when open) again.
      if (message.kind === "run" && typeof message.data?.jobId === "string") {
        void client.invalidateQueries({ queryKey: keys.job(message.data.jobId) });
        void client.invalidateQueries({ queryKey: keys.runSteps(message.data.jobId) });
        if (["succeeded", "failed", "cancelled", "interrupted", "stopped"].includes(message.data.status)) {
          void client.invalidateQueries({ queryKey: ["node-originals"] });
          window.dispatchEvent(new Event("node:originals-changed"));
        }
      }
      if (message.kind === "run" && typeof message.data?.session?.id === "string") {
        void client.invalidateQueries({ queryKey: keys.session(message.data.session.id) });
        laterSessions();
      }
      later();
      return message;
    };
    // A node's reply, or Ensemble's line about the room: a reply this window waits for may be in.
    on("node.message", (event) => live.arrived(onMessage(event, true)));
    on("node.message.updated", (event) => onMessage(event, false));
    on("node.sessions", () => { void client.invalidateQueries({ queryKey: ["sessions"] }); void client.invalidateQueries({ queryKey: ["session"] }); });
    on("node.editor-theme", () => { void client.invalidateQueries({ queryKey: ["node-editor-theme"] }); });
    on("node.files", (event: MessageEvent<string>) => { void client.invalidateQueries({ queryKey: ["node-originals"] }); window.dispatchEvent(new CustomEvent("node:originals-changed", { detail: JSON.parse(event.data) })); });
    on("node.status", (event: MessageEvent<string>) => {
      const data = JSON.parse(event.data) as { roomId: string; nodeId: string; state: string; private?: boolean; cardId?: unknown };
      // `private`: the reply is for its owner's My crew in a room with other people. `waiting`: the node waits for its owner's answer on a card.
      live.status(data.roomId, data.nodeId, data.state === "thinking", typeof data.private === "boolean" ? data.private : undefined, data.state === "waiting" ? { cardId: typeof data.cardId === "string" ? data.cardId : null } : null);
      if (data.state !== "thinking") void client.invalidateQueries({ queryKey: keys.activity });
    });
    on("node.frame", (event: MessageEvent<string>) => {
      const data = JSON.parse(event.data) as { roomId: string; nodeId: string; showIds?: boolean; private?: boolean; frame: { type: string; text?: string; refs?: unknown; call?: LiveCall } };
      if (typeof data.private === "boolean") live.place(data.roomId, data.nodeId, data.private);
      if (data.frame.type === "delta" && data.frame.text) live.delta(data.roomId, data.nodeId, data.frame.text);
      else if (data.frame.type === "refs") live.refs(data.roomId, data.nodeId, refsOf(data.frame.refs), data.showIds === true);
      else if (data.frame.type === "status" && data.frame.text) live.note(data.roomId, data.nodeId, data.frame.text);
      else if (data.frame.call) live.tool(data.roomId, data.nodeId, data.frame.call);
    });
    // Who is thinking or waiting now, sent as a stream opens: what this window missed while it had no stream.
    on("node.statuses", (event) => {
      const data = JSON.parse(event.data || "{}") as { statuses?: unknown };
      live.replace(statusRows(data.statuses));
    });
    on("node.room", (event: MessageEvent<string>) => {
      const data = JSON.parse(event.data || "{}") as { roomId?: string };
      if (data.roomId) {
        void client.invalidateQueries({ queryKey: keys.pins(data.roomId) });
        // Its space was linked or unlinked, a page given a role, a steward set: what the room's work shows is read again.
        refreshRoomWork(client, data.roomId);
      }
      later();
    });
    // Someone's presence or status card changed in a room with other people: its cards are read again (no content in the event).
    const cardsChanged = (event: MessageEvent<string>) => {
      const data = JSON.parse(event.data || "{}") as { roomId?: string };
      if (typeof data.roomId === "string") void client.invalidateQueries({ queryKey: keys.roomStatus(data.roomId) });
    };
    on("node.presence", cardsChanged);
    on("node.cards", cardsChanged);
    // A routine changed or started a run: its list and history are read again (no content in the event).
    on("node.routine", (event: MessageEvent<string>) => {
      const data = JSON.parse(event.data || "{}") as { id?: string };
      if (typeof data.id === "string") laterRoutine(data.id);
      else void client.invalidateQueries({ queryKey: keys.routines });
    });
    // A peer request changed in a room: its list is read again; its card comes as a message update.
    on("node.request", (event: MessageEvent<string>) => {
      const data = JSON.parse(event.data || "{}") as { roomId?: string };
      if (typeof data.roomId === "string") void client.invalidateQueries({ queryKey: keys.requests(data.roomId) });
    });
    // A run's live view changed (owner only): its picture is read again, or it shows why it paused.
    on("node.live", (event: MessageEvent<string>) => {
      const data = JSON.parse(event.data || "{}") as { jobId?: unknown; at?: unknown; paused?: unknown };
      if (typeof data.jobId !== "string") return;
      const paused = typeof data.paused === "string" && data.paused ? data.paused : null;
      const at = typeof data.at === "string" ? data.at : null;
      liveHeard.set(data.jobId, { when: Date.now(), at, paused });
      if (paused) client.setQueryData<LiveFrame | null>(keys.live(data.jobId), (current) => ({ image: null, at, tab: current?.tab ?? null, url: current?.url ?? null, title: current?.title ?? null, width: null, height: null, paused }));
      else void client.invalidateQueries({ queryKey: keys.live(data.jobId) });
    });
    // A question or approval changed (a run asks, or one was answered anywhere): re-read them now, not at the next poll.
    // `keys.decisions` covers the recent answers too, which a run card on screen shows as its checkpoints.
    on("node.needs", (event) => {
      void client.invalidateQueries({ queryKey: keys.approvals });
      void client.invalidateQueries({ queryKey: keys.decisions });
      // The chat list's "Needs you" and the strip's questions not loaded here come from the activity feed.
      void client.invalidateQueries({ queryKey: keys.activity });
      let id: unknown = null;
      try {
        id = (JSON.parse(event.data || "{}") as { id?: unknown }).id;
      } catch {
        id = null;
      }
      rereadOpenCards(client, typeof id === "string" ? id : null);
    });
    on("node.invite", () => {
      void client.invalidateQueries({ queryKey: keys.invites });
      later();
    });
    // After a reconnect, fetch what was said while the stream was down: also when this window's stream opens again after
    // it waited for Node's place, so a card answered meanwhile (in Needs me, on a phone) does not stay pending here.
    let opened = streamed.current;
    const catchUp = () => {
      // The chat on screen's open cards first, so the cap never drops them.
      const onScreen = /^\/r\/([^/]+)/.exec(here().pathname)?.[1] ?? null;
      rereadCards(client, openCardIds(client.getQueriesData<Message[]>({ queryKey: ["messages"] }).map(([, list]) => list), onScreen));
      void client.invalidateQueries({ queryKey: ["messages"] });
      void client.invalidateQueries({ queryKey: ["plan"] });
      void client.invalidateQueries({ queryKey: ["requests"] });
      void client.invalidateQueries({ queryKey: ["sessions"] });
      void client.invalidateQueries({ queryKey: ["live"] });
      void client.invalidateQueries({ queryKey: ["room-status"] });
      void client.invalidateQueries({ queryKey: ["room-space"] });
      void client.invalidateQueries({ queryKey: ["room-board"] });
      void client.invalidateQueries({ queryKey: keys.routines });
      void client.invalidateQueries({ queryKey: keys.invites });
      void client.invalidateQueries({ queryKey: keys.approvals });
      void client.invalidateQueries({ queryKey: keys.decisions });
      void client.invalidateQueries({ queryKey: keys.activity });
      later();
    };

    // The stream itself (lib/stream.ts): opened again after an error answer the browser gives up on, after a
    // silence longer than the API's pings allow (a socket that died while a laptop slept), and at once when the
    // page is shown again or a reply is late and it has been quiet for a while.
    let source: EventSource | null = null;
    let heard = Date.now();
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let ended = false;
    let signedOut = false;
    const open = () => {
      if (ended || signedOut) return;
      if (retry) clearTimeout(retry);
      retry = null;
      source?.close();
      const next = new EventSource(eventsUrl(), { withCredentials: true });
      source = next;
      heard = Date.now();
      const current = () => source === next;
      for (const [type, handler] of handlers) {
        next.addEventListener(type, ((event: MessageEvent<string>) => {
          if (!current()) return;
          heard = Date.now();
          handler(event);
        }) as EventListener);
      }
      next.addEventListener("ping", () => {
        if (current()) heard = Date.now();
      });
      next.onopen = () => {
        if (!current()) return;
        heard = Date.now();
        attempt = 0;
        streamHealth.up();
        if (opened) catchUp();
        opened = true;
        streamed.current = true;
      };
      next.onerror = () => {
        if (!current()) return;
        // Events may have been missed (even before a first open: a 502 on load during a deploy): the next open catches up.
        opened = true;
        streamHealth.down();
        // Closed for good (an error answer): this page opens it again; otherwise the browser is already trying.
        if (next.readyState === 2 && !retry) {
          // Signed out: say so once, and stop trying. Another window holding Node's place is the place gate's to say.
          void api("/api/auth/me").then(
            () => undefined,
            (error: unknown) => {
              if (!current() || !(error instanceof ApiError) || error.status !== 401) return;
              if (retry) clearTimeout(retry);
              retry = null;
              signedOut = true;
              streamHealth.signedOut();
            },
          );
          retry = setTimeout(open, retryDelay(attempt));
          attempt += 1;
        }
      };
    };
    const check = (resumed: boolean, force = false) => {
      if (ended || !source) return;
      // Someone asked to try now ("Try now" while it reconnects, or after signing in again).
      if (force) {
        signedOut = false;
        open();
        return;
      }
      if (signedOut) return;
      if (source.readyState === 2) {
        if (resumed || !retry) open();
        return;
      }
      if (streamStale(heard, Date.now(), resumed)) {
        streamHealth.down();
        open();
      }
    };
    const watchdog = setInterval(() => check(false), 10_000);
    const resumed = (event?: Event) => check(true, Boolean((event as CustomEvent<{ force?: boolean }> | undefined)?.detail?.force));
    const shown = () => {
      if (document.visibilityState === "visible") check(true);
    };
    document.addEventListener("visibilitychange", shown);
    // Ensemble's Nodes tab was shown again (Node inside Ensemble: lib/embed-client.ts).
    window.addEventListener(HOST_SHOWN_EVENT, resumed);
    window.addEventListener("online", resumed);
    window.addEventListener("pageshow", resumed);
    window.addEventListener(STREAM_CHECK_EVENT, resumed);
    open();
    return () => {
      ended = true;
      source?.close();
      if (retry) clearTimeout(retry);
      clearInterval(watchdog);
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener(HOST_SHOWN_EVENT, resumed);
      window.removeEventListener("online", resumed);
      window.removeEventListener("pageshow", resumed);
      window.removeEventListener(STREAM_CHECK_EVENT, resumed);
      streamHealth.reset();
      if (refresh.current) clearTimeout(refresh.current);
      if (routineTimer) clearTimeout(routineTimer);
      if (sessionsTimer) clearTimeout(sessionsTimer);
    };
  }, [client, enabled]);
}
