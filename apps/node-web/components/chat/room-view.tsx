"use client";

import { Link } from "@node/lib/nav";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, AtSign, Columns2, Download, Ellipsis, Files, Handshake, KanbanSquare, ListChecks, Lock, MessageSquareText, MessagesSquare, Network, Pause, Pin, Search, Settings2, ShieldCheck, Square, UserRound, Users, X } from "lucide-react";
import { api, download } from "@node/lib/api";
import { messageFiles, saveOnComputerAsk } from "@node/lib/attachments";
import { dayKey, dayLabel, firstUnread, inTimeline, matchesAuthor, mentionsMe, messagePreview, replyExpectedFrom, resendInput, retryAfterFailure, serverAuthor, wideReply, type ViewFilter } from "@node/lib/chat";
import { ensureMessages, keys, limitsOf, loadOlder, markRead, nodesById, PAGE, updateMessages, useBootstrap, useMessages, usePlan, useRoomRequests, useRoomSpace, useSend, useShareToRoom, type Author } from "@node/lib/hooks";
import { cardOpen } from "@node/lib/checkpoints";
import { clearJump, useJump } from "@node/lib/jump";
import { answeredIn, live as liveState, useBusyNodes, useExpecting, useLiveRoom, type LiveRow } from "@node/lib/live";
import { STREAM_CHECK_EVENT, useStreamDown, useStreamSignedOut } from "@node/lib/stream";
import { roomWork, workCounts } from "@node/lib/work-tree";
import { cardRunSettings, engineName } from "@node/lib/work-log";
import { isWorkCard, missionView } from "@node/lib/plan";
import { isPeopleRoom, liveTabOf, sharedCopy, tabMarker, tabOf, tabUnreadOf, type RoomTab } from "@node/lib/rooms";
import { newestSessionCards } from "@node/lib/session";
import { helperThread, helperThreads, looseThreads, placeThreads, threadLabel, type HelperThread } from "@node/lib/threads";
import { toast, toastError } from "@node/lib/toast";
import type { Bootstrap, Member, Message, MessageFile, NodeFull, NodePublic, PlanData, Room } from "@node/lib/types";
import { workingNodeIds } from "@node/lib/work";
import { NodeCompanion } from "../node-companion";
import { avatarTones, nodeTint } from "../node-avatar";
import { RoomAvatar } from "../room-avatar";
import { useAppearance } from "../appearance-provider";
import { Drawer, IconButton, MenuItem, Spinner, useDismiss } from "../ui";
import { ActivityView } from "../motion/activity-view";
import { SkeletonRows } from "../motion/skeletons";
import { Composer, type ComposerDraft, type MentionOption } from "./composer";
import { onCompose, takeCompose } from "@node/lib/compose";
import { HelperThreadView } from "./helper-thread";
import { authorLabel, MessageItem, NameLine, replyOf, type MessageContext } from "./message";
import { PinnedBar, PinsDrawer } from "./pins";
import { PlanCard } from "./plan-card";
import { MentionLooks, RichText } from "./rich-text";
import { readableBody } from "@node/lib/entity-text";
import { RoomBoardView } from "./room-board";
import { RequestForm, TrustSheet } from "./room-people";
import { RoomSettings } from "./room-settings";
import { SearchPanel } from "./search";
import { TraceView } from "./trace-view";
import { ApprovalCard } from "./approval-card";
import { AskTray } from "./ask-tray";
import { cardWaits, QuietAsks, usePermissionEpoch, useQuietEpoch } from "./quiet-permission";
import { RunCard } from "./run-card";
import { focusWork, publishWork, useWorkFocus, type PublishedWork } from "../work/work-store";
import { WORK_PANEL_WIDE, WorkPanel } from "../work/work-panel";
import { AgentMark, WorkTree } from "../work/work-tree";
import { useConversationShown, useFileWorkspace } from "../files/workspace";
import { ActivityLine } from "./activity-line";
import { StillMark } from "../motion/agent-activity-mark";
import { StepsRow } from "./steps-row";
import { embeddedNow, pageSeen, reportSignedOut, useHostVisible } from "@node/lib/embed-client";
import { loginPath } from "@node/lib/next-path";
import { conversationInView } from "@node/lib/room-presence";
import { useRoomPresence } from "@node/lib/use-room-presence";
import { usePlaceAccess } from "../active-place-gate";
import { here, replaceHere } from "@node/lib/native";

const SUGGESTIONS: Record<Room["kind"], string[]> = {
  dm: ["What's on my plate today?", "Add a task to review the onboarding flow next Monday", "Make a page with notes from what I tell you next", "Fix the failing tests in my repo on my laptop"],
  crew: ["Plan the login page and hand out the work", "@tester check the signup flow and file bugs", "@docs update the README for the new release"],
  room: ["Who can take the API changes this week?", "Here's what the client asked for: …"],
  task: [],
};

const FILTERS: Array<{ id: ViewFilter; label: string; icon: typeof Users; empty: string }> = [
  { id: "all", label: "Everything", icon: MessagesSquare, empty: "" },
  { id: "people", label: "People only", icon: UserRound, empty: "Nobody has written here yet." },
  { id: "nodes", label: "Nodes only", icon: Network, empty: "No node has written here yet." },
  { id: "mentions", label: "Mentions of me", icon: AtSign, empty: "Nobody has mentioned you in what is loaded." },
];

type NodeMember = Extract<Member, { kind: "node" }>;
type PersonMember = Extract<Member, { kind: "person" }>;

const TABS: ReadonlyArray<{ id: RoomTab | "board"; label: string; title: string }> = [
  { id: "room", label: "Room", title: "Everyone here reads the Room" },
  { id: "crew", label: "My crew", title: "Only you and your nodes read My crew" },
  { id: "board", label: "Board", title: "The room's space: its tasks, the pages it follows and its decisions" },
];

/** A room's empty tab: who reads it and who answers there, with a few ways to start. */
function PeopleEmpty({ tab, title, onSuggest, disabled }: { tab: RoomTab; title: string; onSuggest: (text: string) => void; disabled: boolean }) {
  const room = tab === "room";
  const suggestions = room ? ["@leads status", "Who can take the API changes this week?"] : ["What did I miss here?", "Draft a short update on my work for the room"];
  return (
    <div className="flex flex-col items-center py-14 text-center">
      <span className={`flex h-14 w-14 items-center justify-center rounded-2xl ${room ? "bg-raised text-muted" : "bg-private/10 text-private"}`}>{room ? <Users size={26} /> : <Lock size={24} />}</span>
      <h2 className="mt-4 text-xl font-semibold">{room ? `Welcome to ${title}` : "Your crew, here"}</h2>
      <p className="mt-2 max-w-md text-sm text-muted">
        {room
          ? "Everyone here reads the Room. Only a lead you name answers here, and a message that names no node wakes nobody. Your own nodes answer you privately, in My crew."
          : "Only you and your nodes read this. Your lead answers what you ask here, or the node you name. Nothing reaches the Room unless you share it."}
      </p>
      <div className="mt-5 flex max-w-xl flex-wrap justify-center gap-2">
        {suggestions.map((text) => (
          <button key={text} onClick={() => onSuggest(text)} disabled={disabled} className="rounded-full bg-raised px-3 py-1.5 text-[13px] text-muted transition-[transform,color,background-color] duration-150 ease-out hover:bg-line/70 hover:text-ink active:scale-[.96] disabled:opacity-50">
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

export function RoomView({ roomId }: { roomId: string }) {
  const workspace = useFileWorkspace();
  const { motion } = useAppearance();
  const client = useQueryClient();
  const boot = useBootstrap();
  const room = boot.data?.rooms.find((row) => row.id === roomId);
  const [filter, setFilter] = useState<ViewFilter>("all");
  const author: Author = serverAuthor(filter);
  const messages = useMessages(roomId, author);
  // The whole conversation, whatever the filter shows: what runs here and which message brought in a helper.
  const everything = useMessages(roomId, "all");
  const send = useSend(roomId);
  const sendMessage = send.mutate;
  const live = useLiveRoom(roomId);
  // The reply I wait for here (lib/live.ts `expect`): its node shows working from the moment I send.
  const expecting = useExpecting(roomId);
  const streamDown = useStreamDown();
  const streamSignedOut = useStreamSignedOut();
  const [panel, setPanel] = useState<null | "settings" | "pins" | "trust" | "request">(null);
  // A room with other people has two tabs: the shared Room and my own My crew (rooms v2).
  const isPeople = Boolean(room && isPeopleRoom(room));
  const [tab, setTab] = useState<RoomTab>("room");
  // The room's Board: its space's tasks, pages and decisions, in place of the conversation.
  const [boardOpen, setBoardOpen] = useState(false);
  // While this conversation is in front of you, a node's question here holds its urgent alert a minute (it is in Needs me at once).
  const editorHidesChat = !useConversationShown();
  useRoomPresence(room ? roomId : null, conversationInView({ board: isPeople && boardOpen, editorHidesChat }), usePlaceAccess());
  const meId = boot.data?.me.id ?? "";
  const quoteKey = `${meId}:${roomId}${isPeople ? `:${tab}` : ""}`;
  useEffect(() => {
    workspace.setQuoteTarget(meId && !boardOpen ? quoteKey : null);
    return () => workspace.setQuoteTarget(null);
  }, [workspace.setQuoteTarget, meId, quoteKey, boardOpen]);
  const requests = useRoomRequests(roomId, isPeople);
  const space = useRoomSpace(roomId, isPeople && Boolean(room?.spaceId));
  const { mutate: shareMessage } = useShareToRoom();
  const [menu, setMenu] = useState(false);
  const [searching, setSearching] = useState(false);
  const [helper, setHelper] = useState<HelperThread | null>(null);
  // A routine run's card, opened from the strip: it is not in the timeline.
  const [cardId, setCardId] = useState<string | null>(null);
  // The turn whose trace is open (a message's Trace action, my own nodes only).
  const [traceId, setTraceId] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [reply, setReply] = useState<Message | null>(null);
  const [draft, setDraft] = useState<ComposerDraft | null>(null);
  // A draft Ensemble started here (Ask a node on a record): into the composer, for me to finish and send.
  useEffect(() => {
    const take = () => {
      const text = takeCompose(roomId);
      if (text) setDraft({ nonce: Date.now(), body: text, private: false, files: [] });
    };
    take();
    return onCompose(take);
  }, [roomId]);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [olderDone, setOlderDone] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const positioned = useRef(false);
  const anchor = useRef<number | null>(null);
  const pendingJump = useRef<string | null>(null);
  const seenSeq = useRef(0);
  const missingChecked = useRef(false);
  const opened = useRef<{ read: number; last: number } | null>(null);
  if (room && !opened.current) {
    opened.current = { read: isPeople ? tabMarker(room, tab) : (room.readSeq ?? room.lastSeq), last: room.lastSeq };
    seenSeq.current = opened.current.read;
  }
  const hashUsed = useRef(false);
  const jump = useJump(roomId);
  const handledJump = useRef<number | null>(null);
  const lastFilter = useRef(filter);
  const closeMenu = useCallback(() => setMenu(false), []);
  useDismiss(menu, closeMenu, menuBox);

  // `?settings=1` (a node's settings address, /n/:id) opens the settings here once.
  useEffect(() => {
    const params = new URLSearchParams(here().search);
    if (params.get("settings") !== "1") return;
    setPanel("settings");
    params.delete("settings");
    const rest = params.toString();
    replaceHere(`${here().pathname}${rest ? `?${rest}` : ""}${here().hash}`);
  }, [roomId]);

  useEffect(() => {
    if (boot.data && !room && !missingChecked.current) {
      missingChecked.current = true;
      void client.invalidateQueries({ queryKey: keys.bootstrap });
    }
  }, [boot.data, room, client]);

  const all = messages.data ?? [];
  // A plan shows here as one line (its receipt), so a step's run card stays in it, but a step's question to me stays in
  // the timeline where it was asked: an ask always shows in the chat. A room with other people shows one tab at a time.
  const loaded = useMemo(() => all.filter((row) => inTimeline(row) && (!isPeople || tabOf(row) === tab)), [all, isPeople, tab]);
  const inPlan = useMemo(() => {
    const byPlan = new Map<string, Message[]>();
    for (const row of all) if (row.planId) byPlan.set(row.planId, [...(byPlan.get(row.planId) ?? []), row]);
    return byPlan;
  }, [all]);
  const list = filter === "mentions" ? loaded.filter((row) => mentionsMe(row, meId)) : loaded;
  const nodes = useMemo(() => nodesById(boot.data, room), [boot.data, room]);
  const whole = everything.data ?? all;
  const timeline = useMemo(() => whole.filter((row) => inTimeline(row)), [whole]);
  // Each session's newest card here (step runs inside plan cards too): it keeps the session's line once its run ended.
  const sessionCards = useMemo(() => newestSessionCards(whole), [whole]);
  // Runs' cards by job, and the cards of their questions by decision: a question with its own card is answered there.
  const runLinks = useMemo(() => {
    const runs = new Map<string, Message>();
    const questions = new Map<string, string>();
    for (const row of whole) {
      if (row.kind === "run" && typeof row.data?.jobId === "string") runs.set(row.data.jobId, row);
      else if (row.kind === "approval" && row.data?.type === "run_decision" && typeof row.data.decisionId === "string") questions.set(row.data.decisionId, row.id);
    }
    return { runs, questions };
  }, [whole]);
  // Each tab's unread as Ensemble counts it, and the newest message the shown tab has.
  const tabCounts = isPeople && room ? tabUnreadOf(room) : { room: 0, crew: 0 };
  const tabNewest = useMemo(() => timeline.reduce((max, row) => (row.sending || row.id.startsWith("local-") || (isPeople && tabOf(row) !== tab) ? max : Math.max(max, row.seq)), 0), [timeline, isPeople, tab]);
  // Helpers' rooms show as threads under the message that brought them in, or in the strip.
  const rooms = boot.data?.rooms;
  const threads = useMemo(() => helperThreads(rooms ?? []), [rooms]);
  const attached = useMemo(() => placeThreads(timeline, threads), [timeline, threads]);
  const helperRows = useMemo(() => {
    if (!room) return [];
    const under = new Map<string, string>();
    for (const [messageId, found] of attached) for (const thread of found) under.set(thread.roomId, messageId);
    return [
      ...threads.filter((thread) => under.has(thread.roomId)).map((thread) => ({ thread, messageId: under.get(thread.roomId) ?? null })),
      ...looseThreads(threads, new Set(under.keys()), room).map((thread) => ({ thread, messageId: null })),
    ];
  }, [attached, threads, room]);
  // Stop pressed while the message is still on its way would find nothing running (it is not stored yet):
  // it waits for the send to land, then stops.
  const sendPending = send.isPending;
  const stopAfterSend = useRef(false);
  const stopRoom = useCallback(async () => {
    setStopping(true);
    if (sendPending) {
      stopAfterSend.current = true;
      return;
    }
    try {
      const result = await api<{ stopped?: number } | undefined>(`/api/node/rooms/${roomId}/stop`, { body: {} });
      liveState.unexpect(roomId);
      toast(result?.stopped ? "Stopped. What was changed so far stays." : "Nothing was running here.", result?.stopped ? "ok" : "info");
    } catch (error) {
      toastError(error);
    } finally {
      setStopping(false);
    }
  }, [roomId, sendPending]);
  useEffect(() => {
    if (sendPending || !stopAfterSend.current) return;
    stopAfterSend.current = false;
    void stopRoom();
  }, [sendPending, stopRoom]);
  // Paging counts every message loaded, the ones shown inside plan cards too.
  const lastSeq = all.reduce((max, row) => (row.sending || row.id.startsWith("local-") ? max : Math.max(max, row.seq)), 0);
  const firstReal = all.find((row) => !row.id.startsWith("local-"));
  const hasOlder = !olderDone && all.length >= PAGE && (firstReal?.seq ?? 0) > 1;
  // Opening a tab sets where its divider goes (`opened`), and its list changes with it.
  const unreadId = useMemo(
    () => (filter === "all" && opened.current ? firstUnread(loaded.filter((row) => row.seq <= opened.current!.last), opened.current.read, meId) : null),
    [filter, loaded, meId],
  );
  /** What is shown is read: the room's marker moves (in a room with other people, the shown tab's own). */
  const markSeen = useCallback(() => {
    if (!scroller.current?.getClientRects().length || scroller.current.closest("[inert]")) return;
    if (!isPeople) {
      if (lastSeq) markRead(client, roomId, lastSeq);
      return;
    }
    if (tabNewest && !boardOpen) markRead(client, roomId, tabNewest, 0, tab);
  }, [isPeople, lastSeq, client, roomId, tabNewest, tab, boardOpen]);
  /** Shows a tab: at its first unread (or the newest), at the newest when `bottom`, or where a jump goes. */
  const showTab = (next: RoomTab, how: "open" | "bottom" | "jump" = "open") => {
    setBoardOpen(false);
    if (next === tab) return;
    const read = room ? tabMarker(room, next) : 0;
    opened.current = { read, last: lastSeq };
    seenSeq.current = read;
    setReply(null);
    setTab(next);
    if (how === "jump") return;
    positioned.current = how === "bottom";
    stuck.current = true;
    setAtBottom(true);
  };
  /** Shows the room's Board; coming back, the conversation finds its place again. */
  const openBoard = () => {
    positioned.current = false;
    setReply(null);
    setBoardOpen(true);
  };
  const showTabRef = useRef(showTab);
  showTabRef.current = showTab;
  const tabRef = useRef(tab);
  tabRef.current = tab;
  if (atBottom && lastSeq > seenSeq.current) seenSeq.current = lastSeq;
  const newBelow = atBottom ? 0 : loaded.filter((row) => row.seq > seenSeq.current && !row.sending && row.kind !== "status" && !(row.authorKind === "human" && row.authorAccountId === meId)).length;
  const liveKey = `${live.map((row) => row.text.length + row.tools.length).join(",")}${expecting ? `:${expecting.nodeId}` : ""}`;
  const days = useMemo(() => {
    const out: Array<{ key: string; label: string; items: Message[] }> = [];
    for (const message of list) {
      const key = dayKey(message.createdAt);
      if (out[out.length - 1]?.key !== key) out.push({ key, label: dayLabel(message.createdAt), items: [] });
      out[out.length - 1]!.items.push(message);
    }
    return out;
  }, [list]);

  const reveal = useCallback((messageId: string) => {
    const element = document.getElementById(`m-${messageId}`);
    if (!element) return false;
    element.scrollIntoView({ block: "center", behavior: motion ? "smooth" : "auto" });
    stuck.current = false;
    setAtBottom(false);
    setHighlight(messageId);
    setTimeout(() => setHighlight((current) => (current === messageId ? null : current)), 2600);
    return true;
  }, [motion]);

  /** Scrolls to a message, loading earlier pages first when it is not loaded yet. */
  const jumpTo = useCallback(
    async (messageId: string) => {
      setBoardOpen(false);
      if (reveal(messageId)) return;
      pendingJump.current = messageId;
      try {
        const { message } = await api<{ message: Message }>(`/api/node/messages/${messageId}`);
        if (message.roomId !== roomId) return;
        if (isPeople && tabOf(message) !== tabRef.current) showTabRef.current(tabOf(message), "jump");
        let target: Author = author;
        if (!(filter === "mentions" ? mentionsMe(message, meId) : matchesAuthor(message, author))) {
          target = "all";
          setFilter("all");
        }
        let current = await ensureMessages(client, roomId, target);
        for (let page = 0; page < 40 && !current.some((row) => row.id === messageId); page += 1) {
          const oldest = current.find((row) => !row.id.startsWith("local-"))?.seq ?? 0;
          if (oldest <= message.seq || !(await loadOlder(client, roomId, target))) break;
          current = client.getQueryData<Message[]>(keys.messages(roomId, target)) ?? [];
        }
        if (!current.some((row) => row.id === messageId)) {
          pendingJump.current = null;
          toast("That message is not in this conversation any more.");
        }
      } catch (error) {
        pendingJump.current = null;
        toastError(error);
      }
    },
    [author, client, filter, meId, reveal, roomId, isPeople],
  );

  // Once a pending jump's message is on screen, go to it.
  useEffect(() => {
    if (pendingJump.current && reveal(pendingJump.current)) pendingJump.current = null;
  });

  /** The message a search result, pin or link asked for, once. */
  const takeJump = useCallback((): string | null => {
    if (!jump || handledJump.current === jump.nonce) return null;
    handledJump.current = jump.nonce;
    clearJump(jump.nonce);
    return jump.messageId;
  }, [jump]);

  useEffect(() => {
    if (!positioned.current || messages.isLoading || !room) return;
    const target = takeJump();
    if (target) void jumpTo(target);
  }, [takeJump, messages.isLoading, room, jumpTo]);

  // First view (and back from the Board): a linked message, else the first unread one, else the newest.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (boardOpen || positioned.current || messages.isLoading || !element || !room) return;
    positioned.current = true;
    const hash = hashUsed.current ? "" : here().hash;
    hashUsed.current = true;
    const target = takeJump() ?? (hash.startsWith("#m-") ? hash.slice(3) : null);
    if (target) {
      void jumpTo(target);
      return;
    }
    const divider = unreadId ? document.getElementById("unread-divider") : null;
    if (divider) {
      divider.scrollIntoView({ block: "start" });
      stuck.current = element.scrollHeight - element.scrollTop - element.clientHeight < 160;
      setAtBottom(stuck.current);
    } else {
      element.scrollTop = element.scrollHeight;
    }
  }, [messages.isLoading, room, unreadId, jumpTo, takeJump, tab, boardOpen]);

  // Keep the place when earlier messages are added above.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (anchor.current !== null && element) {
      element.scrollTop = element.scrollHeight - anchor.current;
      anchor.current = null;
    }
  }, [firstReal?.id]);

  useEffect(() => {
    const element = scroller.current;
    if (!element || !positioned.current) return;
    if (stuck.current) element.scrollTop = element.scrollHeight;
  }, [list.length, liveKey, filter, tab]);

  useEffect(() => {
    const viewport = scroller.current;
    const body = content.current;
    if (!viewport || !body || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (positioned.current && stuck.current) viewport.scrollTop = viewport.scrollHeight;
    });
    observer.observe(viewport);
    observer.observe(body);
    return () => observer.disconnect();
  }, [messages.isLoading, roomId, Boolean(room), boardOpen]);

  // Read only when someone can see it: inside Ensemble, not while the Hub hides the Nodes tab.
  const hostVisible = useHostVisible();
  useEffect(() => {
    if (lastSeq && stuck.current && hostVisible && pageSeen()) markSeen();
  }, [lastSeq, tabNewest, markSeen, workspace.mode, workspace.filesOpen, hostVisible]);
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting && stuck.current && pageSeen()) markSeen();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [markSeen, messages.isLoading, boardOpen, Boolean(room)]);

  useEffect(() => {
    if (lastFilter.current === filter) return;
    lastFilter.current = filter;
    setOlderDone(false);
    if (!pendingJump.current) {
      stuck.current = true;
      setAtBottom(true);
    }
  }, [filter]);

  const older = useCallback(async () => {
    if (loadingOlder) return;
    setLoadingOlder(true);
    const element = scroller.current;
    anchor.current = element ? element.scrollHeight - element.scrollTop : null;
    try {
      if ((await loadOlder(client, roomId, author)) < PAGE) setOlderDone(true);
    } catch (error) {
      anchor.current = null;
      toastError(error);
    } finally {
      setLoadingOlder(false);
    }
  }, [author, client, loadingOlder, roomId]);

  // The conversation's work as a tree: the chat list nests it under this chat, the work panel opens it.
  // A card the node's permission mode already answered is not waiting.
  const quietEpoch = useQuietEpoch();
  const modeEpoch = usePermissionEpoch();
  const work = useMemo(
    () => roomWork(whole, meId, (id) => (id ? (nodes.get(id)?.ownerId ?? null) : null), (message) => cardWaits(message.authorNodeId ? nodes.get(message.authorNodeId) : undefined, message.data)),
    [whole, meId, nodes, quietEpoch, modeEpoch],
  );
  const busyNodes = useBusyNodes();
  const workHelpers = useMemo(() => helperRows.map((row) => ({ ...row, working: Boolean(row.thread.helper && busyNodes.has(row.thread.helper.id)) })), [helperRows, busyNodes]);
  const focus = useWorkFocus(roomId);
  // The questions waiting for me, oldest first, and the one shown in the tray above the composer.
  const asks = useMemo(() => work.asks.map((id) => whole.find((row) => row.id === id)).filter((row): row is Message => Boolean(row)), [work.asks, whole]);
  const [askId, setAskId] = useState<string | null>(null);
  // Each request to show a question opens the strip on it, the same one again too.
  const [askRequest, setAskRequest] = useState(0);
  const showAsk = useCallback((messageId: string) => {
    setAskId(messageId);
    setAskRequest((count) => count + 1);
    // As a sheet (phones) the work panel covers the strip it just opened: close it so the question shows.
    if (!window.matchMedia(WORK_PANEL_WIDE).matches) focusWork(null);
  }, []);
  const openWork = useCallback((messageId: string | null) => focusWork({ roomId, messageId }), [roomId]);
  const published: PublishedWork = useMemo(() => ({ roomId, work, helpers: workHelpers, actions: { open: openWork, ask: showAsk, helper: (thread: HelperThread) => setHelper(thread) } }), [roomId, work, workHelpers, openWork, showAsk]);
  useEffect(() => publishWork(published, roomId), [published, roomId]);
  useEffect(() => () => { publishWork(null, roomId); focusWork(null); }, [roomId]);
  const asking = useMemo(() => {
    const ids = new Set<string>();
    for (const plan of work.plans) if (plan.state === "needs-you") ids.add(plan.messageId);
    for (const session of work.sessions) if (session.state === "needs-you") ids.add(session.messageId);
    return ids;
  }, [work]);

  // The node of mine that will answer what I send now, if any (lib/chat.ts `replyExpectedFrom`).
  const expectFor = useCallback(
    (body: string, isPrivate: boolean, fileTarget = false) => (room && meId ? (replyExpectedFrom({ kind: room.kind, meId, members: room.members, body, private: isPrivate, fileTarget, mode: room.mode }) ?? undefined) : undefined),
    [room, meId],
  );
  const retry = useMemo(
    () => (room ? retryAfterFailure(whole, meId, (message) => replyExpectedFrom({ kind: room.kind, meId, members: room.members, body: message.body, private: message.private, mode: room.mode })?.nodeId ?? null) : null),
    [whole, meId, room],
  );
  // The reply came in while the stream missed it (read again with the room): the wait ends.
  const waitAnswered = expecting ? answeredIn(expecting, whole) : false;
  useEffect(() => {
    if (expecting && waitAnswered) liveState.unexpect(roomId, expecting.clientId);
  }, [expecting, waitAnswered, roomId]);

  const ctx: MessageContext | null = useMemo(() => {
    if (!boot.data || !room) return null;
    const people = new Map(room.members.flatMap((row) => (row.kind === "person" ? [[row.accountId, row] as const] : [])));
    return {
      meId: boot.data.me.id,
      roomId: room.id,
      roomTitle: room.title,
      roomKind: room.kind,
      handles: new Set(room.members.map((row) => row.handle)),
      nodes,
      people,
      reactions: limitsOf(boot.data).reactions,
      pinned: new Set(room.pinned ?? []),
      onReply: (message: Message) => setReply(message),
      onJump: (messageId: string) => void jumpTo(messageId),
      // Sent while its node was working: it reads this next, until its next turn starts (lib/live.ts `busyAtSend`).
      readsNext: (message: Message) => (expecting?.busyAtSend && (message.clientId === expecting.clientId || message.id === expecting.messageId) ? (nodes.get(expecting.nodeId)?.name ?? null) : null),
      // The newest failed turn my own message started: that message again, as it was (files, reply, quotes), as a new message.
      retryAfter: (failed: Message) => (retry?.errorId === failed.id ? () => {
        const input = { ...resendInput(retry.message), clientId: crypto.randomUUID() };
        sendMessage({ ...input, expect: expectFor(input.body, input.private, Boolean(input.fileTarget)) });
      } : null),
      onRetry: (message: Message) => {
        const input = resendInput(message);
        sendMessage({ ...input, expect: expectFor(input.body, input.private, Boolean(input.fileTarget)) });
      },
      onEdit: (message: Message) => {
        updateMessages(client, roomId, (list) => list.filter((row) => row.id !== message.id));
        setDraft({ nonce: Date.now(), body: message.body, private: message.private, files: messageFiles(message), fileQuotes: message.data.fileQuotes?.map(quote => ({ ...quote, ...(message.data.fileTarget ? { target: message.data.fileTarget } : {}) })) });
        const quoted = message.data?.replyTo?.id;
        const target = quoted ? client.getQueryData<Message[]>(keys.messages(roomId, "all"))?.find((row) => row.id === quoted) : undefined;
        if (target) setReply(target);
      },
      inPlan,
      onOpenWork: openWork,
      workOpen: focus?.messageId ?? null,
      askingOf: (message: Message) => asking.has(message.id),
      onAsk: showAsk,
      askOpen: askId ?? asks[0]?.id ?? null,
      ...(room.kind === "dm" || room.kind === "crew"
        ? {
            onAskSave: (message: Message, file: MessageFile) => {
              setReply(message);
              setDraft({ nonce: Date.now(), body: saveOnComputerAsk(file.name), private: message.private, files: [] });
            },
          }
        : {}),
      threadsOf: (message: Message) => attached.get(message.id) ?? [],
      helperOf: (nodeId: string) => threads.find((thread) => thread.helper?.id === nodeId),
      onHelper: (thread: HelperThread) => setHelper(thread),
      onTrace: (turnId: string) => setTraceId(turnId),
      sessionCardOf: (sessionId: string) => sessionCards.get(sessionId),
      runCardOf: (jobId: string) => runLinks.runs.get(jobId),
      decisionCardOf: (decisionId: string) => runLinks.questions.get(decisionId),
      ...(isPeopleRoom(room)
        ? {
            tab,
            onView: (view: "board") => {
              if (view !== "board") return;
              positioned.current = false;
              setBoardOpen(true);
            },
            spaceId: room.spaceId ?? null,
            requestOf: (requestId: string) => requests.data?.find((row) => row.id === requestId),
            onShare: (message: Message, as: "me" | "lead") =>
              shareMessage(
                { messageId: message.id, as },
                {
                  onSuccess: () => toast(as === "lead" ? "Shared to the room through your lead." : "Shared to the room.", "ok"),
                  onError: toastError,
                },
              ),
            myLead: room.members.find((row): row is NodeMember => row.kind === "node" && row.accountId === boot.data!.me.id && row.lead)?.node ?? null,
            sharedCopyOf: (messageId: string) => sharedCopy(whole, messageId),
          }
        : {}),
    };
  }, [boot.data, room, jumpTo, sendMessage, expectFor, expecting, retry, client, roomId, inPlan, nodes, attached, threads, tab, requests.data, shareMessage, whole, sessionCards, runLinks, openWork, focus, asking, showAsk, askId, asks]);

  if (!boot.data || !ctx || !room) {
    return (
      <div className="flex h-full items-center justify-center text-muted">
        {boot.data && missingChecked.current && !boot.isFetching ? (
          <div className="text-center text-sm">
            This conversation is not available. <Link href="/chat" className="link-quiet">Go back</Link>
          </div>
        ) : (
          <Spinner />
        )}
      </div>
    );
  }
  const me = boot.data.me;
  const limits = limitsOf(boot.data);
  const nodeMembers = room.members.filter((row): row is NodeMember => row.kind === "node");
  const people = room.members.filter((row): row is PersonMember => row.kind === "person");
  const others = people.filter((row) => row.accountId !== me.id);
  const dmNode: NodeFull | undefined = room.kind === "dm" ? boot.data.nodes.find((node) => node.id === nodeMembers[0]?.node.id) : undefined;
  const lead = nodeMembers.find((row) => row.lead)?.node;
  // The reply I wait for shows as its node's working row until the stream says the node started (same row, same place).
  const waiting = expecting && !waitAnswered && !live.some((row) => row.nodeId === expecting.nodeId) ? expecting : null;
  const rows: LiveRow[] = waiting ? [...live, { nodeId: waiting.nodeId, thinking: true, text: "", tools: [], private: waiting.private }] : live;
  const myBusy = rows.some((row) => ctx.nodes.get(row.nodeId)?.ownerId === me.id);
  const showLive = filter === "all" || filter === "nodes";
  // In a room with other people, a live reply shows in the tab it is written for (the stream says: My crew, or the Room).
  // Once a reply is posted (with its own steps), its node's row waits for something new from it before it shows again.
  const shown = rows.filter((row) => !row.posted || row.text || row.waiting);
  const liveHere = isPeople ? shown.filter((row) => liveTabOf(row) === tab) : shown;
  const spaceName = isPeople && room.spaceId ? (space.data?.space?.name ?? null) : null;
  const whose = (accountId: string) => people.find((person) => person.accountId === accountId)?.name ?? "someone";
  // Who answers where, in a room with other people: said beside each node as it is mentioned.
  const nodeDetail = (row: NodeMember) =>
    !isPeople
      ? `${row.node.role}${row.accountId === me.id ? "" : ` · ${whose(row.accountId)}'s node`}`
      : row.accountId === me.id
        ? `${row.node.role} · ${row.lead ? "your lead: answers in the Room" : "yours: answers you in My crew"}`
        : `${row.node.role} · ${row.lead ? `${whose(row.accountId)}'s lead` : `${whose(row.accountId)}'s node: their lead answers`}`;
  const options: MentionOption[] = [
    ...nodeMembers
      .filter((row) => !isPeople || tab === "room" || row.accountId === me.id)
      .map((row) => ({ handle: row.handle, label: row.node.name, detail: nodeDetail(row), avatar: row.node.avatar, node: row.node })),
    ...(isPeople && tab === "crew" ? [] : others.map((row) => ({ handle: row.handle, label: row.name, detail: row.responsibility ?? "person", person: true }))),
    ...(isPeople ? (tab === "room" ? [{ handle: "leads", label: "Leads", detail: "@leads status: everyone's status card" }] : []) : nodeMembers.length > 1 ? [{ handle: "everyone", label: "Everyone", detail: "Every node in this conversation" }] : []),
  ];
  const attachHint =
    others.length > 0
      ? "Nodes read files only from their owner's messages. Others here see a file's name but cannot open it."
      : `${dmNode ? dmNode.name : "Your nodes"} read${dmNode ? "s" : ""} what you attach: the text of documents and code, and pictures when ${dmNode ? "its" : "their"} model can see images. Ask ${dmNode ? "it" : "one"} to save a file on your computer.`;
  const placeholder = dmNode ? `Message ${dmNode.name}` : room.kind === "crew" ? "Message your crew" : `Message ${room.title}`;
  const suggest = (text: string) => send.mutate({ body: text, private: isPeople && tab === "crew", clientId: crypto.randomUUID(), expect: expectFor(text, isPeople && tab === "crew") });
  const filterInfo = FILTERS.find((row) => row.id === filter)!;
  const workingNodes = workingNodeIds(whole);
  for (const row of rows) if (row.thinking) workingNodes.add(row.nodeId);

  // A checkpoint (a card that was answered) sits under the node's previous message like a reply of its own.
  const grouped = (message: Message, previous: Message | undefined) =>
    Boolean(
      previous &&
        previous.kind !== "status" &&
        (message.kind === "text" || (message.kind === "approval" && !cardOpen(message.data))) &&
        !message.data?.replyTo &&
        previous.authorKind === message.authorKind &&
        previous.authorNodeId === message.authorNodeId &&
        previous.authorAccountId === message.authorAccountId &&
        Date.parse(message.createdAt) - Date.parse(previous.createdAt) < 5 * 60_000,
    );

  const resume = async () => {
    if (!dmNode) return;
    try {
      await api(`/api/node/nodes/${dmNode.id}`, { method: "PATCH", body: { status: "active" } });
      await client.invalidateQueries({ queryKey: keys.bootstrap });
      toast(`${dmNode.name} is back.`, "ok");
    } catch (error) {
      toastError(error);
    }
  };

  const focused = focus?.messageId ? (whole.find((row) => row.id === focus.messageId) ?? null) : null;
  const mentionLooks = new Map(room.members.map((row) => [row.handle.toLowerCase(), row.kind === "node" ? { avatar: row.node.avatar } : { person: true }] as const));

  const exportRoom = () => {
    setMenu(false);
    void download(`/api/node/rooms/${room.id}/export`, `${room.title.replace(/[^\w.-]+/g, "-") || "conversation"}.md`).then(() => toast("Exported as Markdown.", "ok"), toastError);
  };

  return (
    <MentionLooks value={mentionLooks}>
    <div className="flex h-full min-w-0" style={dmNode ? ({ "--chat-tint": dmNode.avatar.color, "--chat-tint-ink": avatarTones(dmNode.avatar.color).eyes } as React.CSSProperties) : undefined}>
    <div className="chat-conversation chat-wallpaper relative isolate flex h-full min-w-0 flex-1 flex-col">
      <header className="chat-header flex h-14 shrink-0 items-center gap-1.5 border-b border-line bg-bg px-2 md:gap-2 md:px-4">
        <IconButton label="Open conversations" className="chat-open-conversations relative md:hidden" onClick={() => window.dispatchEvent(new Event("node:open-chats"))}><ArrowLeft /></IconButton>
        {dmNode ? (
          <NodeCompanion key={dmNode.id} node={dmNode} size={40} thinking={workingNodes.has(dmNode.id)} workingMotion={false} lastActivity={room.lastMessageAt} visit onActivate={() => setPanel("settings")} />
        ) : (
          <button type="button" className="flex size-11 shrink-0 items-center justify-center rounded-lg transition-colors duration-100 hover:bg-raised" aria-label={`${room.title} settings`} onClick={() => setPanel("settings")}><RoomAvatar room={room} size={38} busy={workingNodes} rotate /></button>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="min-w-0 truncate text-[15px] font-semibold leading-5 tracking-[-0.01em]"><button type="button" className="block max-w-full truncate text-left transition-colors duration-100 hover:text-ink/75" title={dmNode ? `${dmNode.name}'s settings` : "Conversation details"} onClick={() => setPanel("settings")}>{room.title}</button></h1>
          </div>
          <div className="flex min-w-0 items-center gap-1 text-xs leading-4 text-faint">
            {dmNode ? (
              <button type="button" className="flex min-w-0 items-center gap-1 truncate text-left hover:text-ink" onClick={() => setPanel("settings")}>
                <span className="truncate">@{dmNode.slug} · {dmNode.role}</span>
                {dmNode.status === "paused" ? <span className="shrink-0 text-warn">· Paused</span> : null}
              </button>
            ) : (
              <>
                <button type="button" className="truncate text-left hover:text-ink" onClick={() => setPanel("settings")}>
                  {room.kind === "task"
                    ? "Helper room · read only"
                    : room.kind === "room"
                    ? `${people.length} ${people.length === 1 ? "person" : "people"} · ${nodeMembers.length} ${nodeMembers.length === 1 ? "node" : "nodes"}${spaceName ? ` · ${spaceName}` : ""}`
                    : `${nodeMembers.length} ${nodeMembers.length === 1 ? "node" : "nodes"}${lead ? ` · ${lead.name} leads` : ""}`}
                </button>
              </>
            )}
          </div>
        </div>
        {work.plans.length || work.sessions.length || work.asks.length || workHelpers.some((row) => row.working || row.messageId === null) ? (
          <IconButton label={focus ? "Close the work panel" : `Work here${workCounts(work).asks ? `, ${workCounts(work).asks} waiting for you` : ""}`} aria-pressed={Boolean(focus)} onClick={() => (focus ? focusWork(null) : openWork(null))} className={`relative ${focus ? "bg-raised text-ink" : ""}`}>
            <ListChecks />
            {workCounts(work).asks ? <span className="absolute right-1 top-1 size-2 rounded-full bg-warn ring-2 ring-bg" aria-hidden /> : workCounts(work).live ? <span className="absolute right-1 top-1 size-2 rounded-full bg-accent ring-2 ring-bg" aria-hidden /> : null}
          </IconButton>
        ) : null}
        <IconButton label="Search this conversation" onClick={() => setSearching(!searching)} className={`max-sm:!hidden ${searching ? "bg-raised text-ink" : ""}`}>
          <Search />
        </IconButton>
        {(workspace.active || workspace.shared) && workspace.mode === "chat" ? <IconButton label="Open editor" onClick={workspace.restore}><Columns2 /></IconButton> : null}
        <IconButton label={workspace.filesOpen ? "Hide changed files" : "Show changed files"} aria-pressed={workspace.filesOpen} onClick={workspace.toggleFiles} className={`max-sm:!hidden ${workspace.filesOpen ? "bg-raised text-ink" : ""}`}><Files /></IconButton>
        <div ref={menuBox} className="relative">
          <IconButton label="More" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)} className={`relative ${menu ? "bg-raised text-ink" : ""}`}>
            <Ellipsis />
            {filter !== "all" ? <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-accent" /> : null}
          </IconButton>
          {menu ? (
            <div role="menu" className="popover-in absolute right-0 z-40 mt-1.5 w-60 rounded-xl bg-panel p-1 shadow-pop">
              {/* On a phone the header keeps only what matters most; search and files live here. */}
              <div className="sm:hidden">
                <MenuItem onClick={() => (setSearching(true), setMenu(false))}>
                  <Search size={14} /> Search this conversation
                </MenuItem>
                <MenuItem onClick={() => (workspace.toggleFiles(), setMenu(false))}>
                  <Files size={14} /> {workspace.filesOpen ? "Hide changed files" : "Changed files"}
                </MenuItem>
                <div className="mx-1 my-1 border-t border-line" />
              </div>
              <div className="px-2 pb-1 pt-1.5 text-[11px] text-faint">Show</div>
              {FILTERS.map((row) => (
                <MenuItem key={row.id} checked={filter === row.id} onClick={() => (setFilter(row.id), setMenu(false))}>
                  <row.icon size={14} /> {row.label}
                </MenuItem>
              ))}
              <div className="my-1 border-t border-line" />
              <MenuItem onClick={() => (setPanel("pins"), setMenu(false))}>
                <Pin size={15} /> Pinned messages{room.pinned.length ? ` (${room.pinned.length})` : ""}
              </MenuItem>
              {isPeople ? (
                <>
                  <MenuItem onClick={() => (setPanel("request"), setMenu(false))}>
                    <Handshake size={15} /> Ask someone here…
                  </MenuItem>
                  <MenuItem onClick={() => (setPanel("trust"), setMenu(false))}>
                    <ShieldCheck size={15} /> What your lead may share
                  </MenuItem>
                </>
              ) : null}
              <MenuItem onClick={exportRoom}>
                <Download size={15} /> Export as Markdown
              </MenuItem>
              <MenuItem onClick={() => (setPanel("settings"), setMenu(false))}>
                <Settings2 size={15} /> {room.kind === "dm" ? "Node settings" : room.kind === "crew" ? "Crew settings" : room.kind === "task" ? "About this helper" : "Room settings"}
              </MenuItem>
              <div className="my-1 border-t border-line" />
              {/* Always here, even when this page does not know of work running (spec §4.5). It and the composer's Stop both stop everything of mine here: replies, plans and their runs. */}
              <MenuItem tone="danger" onClick={() => (setMenu(false), void stopRoom())}>
                <Square size={14} /> Stop all work here
              </MenuItem>
            </div>
          ) : null}
        </div>
      </header>
      {isPeople ? (
        <div role="tablist" aria-label="Room, My crew or Board" className="flex h-11 shrink-0 items-center gap-1 border-b border-line bg-bg px-2 md:px-4">
          {TABS.map((row) => {
            const selected = row.id === "board" ? boardOpen : !boardOpen && tab === row.id;
            const count = row.id === "board" || selected ? 0 : tabCounts[row.id];
            return (
              <button
                key={row.id}
                id={`tab-${row.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={row.id === "board" ? "room-board" : "room-timeline"}
                title={row.title}
                onClick={() => (row.id === "board" ? openBoard() : showTab(row.id))}
                className={`relative inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] transition-colors duration-100 ${selected ? row.id === "crew" ? "bg-private/[.16] font-medium text-ink" : "bg-raised font-medium text-ink" : "text-muted hover:bg-raised/60 hover:text-ink"}`}
              >
                {row.id === "room" ? <Users size={14} aria-hidden /> : row.id === "crew" ? <Lock size={14} className={selected ? "text-private" : ""} aria-hidden /> : <KanbanSquare size={14} aria-hidden />}
                {row.label}
                {count ? (
                  <span className="min-w-[18px] rounded-full bg-accent px-1.5 text-center text-[10.5px] font-semibold leading-[18px] text-accent-ink" aria-label={`${count} unread`}>
                    {count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}

      {searching ? (
        <div className="scroll-thin max-h-[55vh] overflow-y-auto border-b border-line bg-panel/80 px-3 py-3 md:px-5">
          <SearchPanel
            roomId={room.id}
            onClose={() => setSearching(false)}
            onPick={(result) => {
              setSearching(false);
              void jumpTo(result.message.id);
            }}
          />
        </div>
      ) : null}
      <PinnedBar room={room} ctx={ctx} onAll={() => setPanel("pins")} />
      {filter !== "all" ? (
        <div className="flex items-center justify-center gap-2 border-b border-line bg-accent/10 px-3 py-1.5 text-xs">
          <filterInfo.icon size={13} className="text-muted" /> Showing {filterInfo.label.toLowerCase()}
          <button type="button" className="inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-muted hover:bg-raised hover:text-ink" onClick={() => setFilter("all")}>
            <X size={12} /> Show everything
          </button>
        </div>
      ) : null}

      {isPeople && boardOpen ? (
        <div id="room-board" role="tabpanel" aria-labelledby="tab-board" className="scroll-thin min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-y-contain">
          <RoomBoardView
            room={room}
            meId={me.id}
            requestOf={(id) => requests.data?.find((row) => row.id === id)}
            onJump={(messageId) => void jumpTo(messageId)}
            onSettings={() => setPanel("settings")}
          />
        </div>
      ) : (
      <div
        ref={scroller}
        onScroll={(event) => {
          const element = event.currentTarget;
          const near = element.scrollHeight - element.scrollTop - element.clientHeight < 160;
          stuck.current = near;
          if (near !== atBottom) setAtBottom(near);
          if (near && lastSeq) markSeen();
          if (element.scrollTop < 40 && hasOlder && positioned.current && !pendingJump.current) void older();
        }}
        className="chat-timeline scroll-thin min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-y-contain"
        aria-live="polite"
        aria-relevant="additions"
        {...(isPeople ? { id: "room-timeline", role: "tabpanel", "aria-labelledby": `tab-${tab}` } : {})}
      >
        <div ref={content} className="mx-auto w-full max-w-[800px] px-3 pb-6 pt-4 md:px-6">
          <ActivityView>
          {hasOlder ? (
            <div className="flex justify-center pb-2">
              <button type="button" onClick={() => void older()} disabled={loadingOlder} className="inline-flex h-7 items-center gap-2 rounded-full bg-raised px-3 text-xs text-muted transition-colors duration-100 hover:text-ink disabled:opacity-60">
                {loadingOlder ? <Spinner size={14} /> : null} Load earlier messages
              </button>
            </div>
          ) : null}
          {messages.isLoading ? (
            <SkeletonRows count={4} rowClassName="h-14" className="space-y-3 py-4" label="Loading messages" />
          ) : messages.error && !loaded.length ? (
            <div className="py-10 text-center text-sm text-muted">
              {messages.error.message}{" "}
              <button className="link-quiet" onClick={() => void messages.refetch()}>
                Try again
              </button>
            </div>
          ) : !list.length && filter !== "all" ? (
            <p className="py-16 text-center text-sm text-muted">{filterInfo.empty}</p>
          ) : !list.length && isPeople ? (
            <PeopleEmpty tab={tab} title={room.title} onSuggest={suggest} disabled={!me.verified} />
          ) : !list.length ? (
            <div className="flex flex-col items-center py-16 text-center">
              {dmNode ? (
                <NodeCompanion node={dmNode} size={64} />
              ) : (
                <span className="flex -space-x-3">
                  {nodeMembers.slice(0, 5).map((row) => (
                    <NodeCompanion key={row.id} node={row.node} size={48} compact />
                  ))}
                </span>
              )}
              <h2 className="mt-4 text-xl font-semibold">{dmNode ? `Say hi to ${dmNode.name}` : `Welcome to ${room.title}`}</h2>
              <p className="mt-2 max-w-md text-sm text-muted">
                {dmNode
                  ? dmNode.role
                  : room.kind === "crew"
                    ? "Your team, in one conversation."
                    : room.kind === "task"
                      ? "A node and the helper it brought in for one task."
                      : "People and their nodes, together."}
              </p>
              <div className="mt-5 flex max-w-xl flex-wrap justify-center gap-2">
                {SUGGESTIONS[room.kind].map((text) => (
                  <button key={text} onClick={() => send.mutate({ body: text, private: false, clientId: crypto.randomUUID(), expect: expectFor(text, false) })} disabled={!me.verified} className="rounded-full bg-raised px-3 py-1.5 text-[13px] text-muted transition-[transform,color,background-color] duration-150 ease-out hover:bg-line/70 hover:text-ink active:scale-[.96] disabled:opacity-50">
                    {text}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            days.map((day) => (
              <section key={day.key} aria-label={day.label}>
                <DayPill label={day.label} />
                {day.items.map((message, index) => {
                  const previous = day.items[index - 1];
                  const next = day.items[index + 1];
                  const divider = message.id === unreadId;
                  // The last bubble of a sender's run carries their face (GrokBot).
                  const tail = !(next && next.id !== unreadId && grouped(next, message));
                  return (
                    <Fragment key={message.clientId ?? message.id}>
                      {divider ? (
                        <div id="unread-divider" className="my-4 flex items-center gap-3 text-[11px] font-medium text-accent" role="separator">
                          <span className="h-px flex-1 bg-line" /> New <span className="h-px flex-1 bg-line" />
                        </div>
                      ) : null}
                      <MessageItem message={message} ctx={ctx} grouped={!divider && grouped(message, previous)} tail={tail} highlighted={highlight === message.id} fresh={message.sending || message.seq > (opened.current?.last ?? lastSeq)} />
                    </Fragment>
                  );
                })}
              </section>
            ))
          )}

          {showLive
            ? liveHere.map((row) => {
                const node = ctx.nodes.get(row.nodeId);
                // In a crew or a room several work at once: each line and reply says who.
                const crowd = room.kind !== "dm";
                const cardId = row.waiting?.cardId ?? null;
                const question = cardId ? () => (asks.some((ask) => ask.id === cardId) ? showAsk(cardId) : void jumpTo(cardId)) : undefined;
                return (
                  <div key={row.nodeId} className="mt-5 flex flex-col items-start gap-1" data-live-row={row.waiting ? "waiting" : "thinking"} style={node ? nodeTint(node.avatar) : undefined}>
                    {row.steps ? <StepsRow steps={row.tools} count={row.steps} /> : null}
                    {row.text ? (
                      <div className={`min-w-0 ${wideReply(row.text) ? "max-w-[94%] md:max-w-[86%]" : "max-w-[86%] md:max-w-[78%]"}`}>
                        {crowd ? <NameLine node={node} name={node?.name ?? "A node"} /> : null}
                        <div data-message-surface className="chat-bubble w-fit max-w-full rounded-[18px] bg-bubble px-3.5 py-2">
                          <RichText text={row.text} handles={ctx.handles} refs={row.refs ?? []} showIds={row.showIds === true} streaming kindLinks />
                        </div>
                      </div>
                    ) : null}
                    {/* Waiting on my answer keeps what it wrote so far, with the amber line under it. */}
                    {!row.text || row.waiting ? (
                      <ActivityLine node={node} tools={row.tools} note={row.note} since={row.since} waiting={Boolean(row.waiting)} reconnecting={streamDown} name={crowd && !row.text ? (node?.name ?? "A node") : null} onQuestion={question} />
                    ) : null}
                  </div>
                );
              })
            : null}
          </ActivityView>
        </div>
      </div>
      )}

      {isPeople && boardOpen ? null : (
      <div className="relative">
      <QuietAsks messages={whole} nodes={nodes} />
      <AskTray asks={asks} ctx={ctx} nodes={nodes} current={askId} onCurrent={setAskId} request={askRequest} />
      {streamSignedOut ? (
        <div className="mx-auto flex w-full max-w-[840px] items-center gap-2 px-4 pb-1 text-xs text-muted md:px-8" role="status" data-stream-down>
          <span className="min-w-0 flex-1">You&apos;re signed out, so new replies can&apos;t arrive.</span>
          <button type="button" className="shrink-0 rounded-lg px-2 py-1 text-ink hover:bg-raised" onClick={() => (embeddedNow() ? reportSignedOut() : window.location.assign(loginPath(`${here().pathname}${here().search}`)))}>
            Sign in
          </button>
        </div>
      ) : streamDown ? (
        <div className="mx-auto flex w-full max-w-[840px] items-center gap-2 px-4 pb-1 text-xs text-muted md:px-8" role="status" data-stream-down>
          <Spinner size={12} />
          <span className="min-w-0 flex-1">Connection lost. Reconnecting…</span>
          <button type="button" className="shrink-0 rounded-lg px-2 py-1 text-ink hover:bg-raised" onClick={() => window.dispatchEvent(new CustomEvent(STREAM_CHECK_EVENT, { detail: { force: true } }))}>
            Try now
          </button>
        </div>
      ) : null}
      {dmNode?.status === "paused" ? (
        <div className="mx-auto flex w-full max-w-[840px] items-center gap-2 px-4 pb-1 text-xs text-muted md:px-8" role="status">
          <Pause size={13} className="shrink-0 text-warn" />
          <span className="min-w-0 flex-1">{dmNode.name} is paused. Your next message wakes it.</span>
          <button type="button" className="shrink-0 rounded-lg px-2 py-1 text-ink hover:bg-raised" onClick={() => void resume()}>
            Resume
          </button>
        </div>
      ) : null}
      {!atBottom ? (
        <button
          type="button"
          onClick={() => {
            stuck.current = true;
            setAtBottom(true);
            scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: motion ? "smooth" : "auto" });
          }}
          className="absolute -top-12 left-1/2 z-20 inline-flex h-9 min-w-9 -translate-x-1/2 items-center justify-center gap-1.5 rounded-full bg-panel px-2.5 text-sm shadow-pop transition-colors duration-100 hover:bg-raised"
          aria-label={newBelow ? `Jump to the latest: ${newBelow} new` : "Jump to the latest"}
        >
          <ArrowDown size={16} />
          {newBelow ? <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold text-accent-ink">{newBelow}</span> : null}
        </button>
      ) : null}

      {room.kind === "task" ? (
        <HelperRoomNote room={room} boot={boot.data} />
      ) : (
      <Composer
        key={`${me.id}:${roomId}${isPeople ? `:${tab}` : ""}`}
        draftKey={`${me.id}:${roomId}${isPeople ? `:${tab}` : ""}`}
        options={options}
        placeholder={placeholder}
        privatePlaceholder={isPeople ? (tab === "crew" ? "Ask your nodes" : "Ask your nodes privately") : undefined}
        privacy={isPeople ? (tab === "crew" ? "private" : "choice") : "none"}
        extra={
          isPeople && tab === "room" && others.length ? (
            <button type="button" aria-label="Ask someone here…" title="Ask someone here: a question, a share, a review or work, through their lead" onClick={() => setPanel("request")} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-raised hover:text-ink">
              <Handshake size={17} />
            </button>
          ) : null
        }
        busy={myBusy}
        disabled={!me.verified}
        disabledReason={
          <span>
            <Lock size={12} className="mr-1 inline" />
            Verify your email to talk to nodes. <Link href="/welcome" className="link-quiet">Verify now</Link>
          </span>
        }
        reply={reply ? { id: reply.id, author: authorLabel(reply, ctx), excerpt: messagePreview(reply).slice(0, 160), private: reply.private } : null}
        onCancelReply={() => setReply(null)}
        attachHint={attachHint}
        draft={draft}
        onSend={(body, isPrivate, files, fileQuotes) => {
          stuck.current = true;
          setAtBottom(true);
          if (filter !== "all" && filter !== "people") setFilter("all");
          const privately = isPrivate || (isPeople && tab === "crew");
          const fileTarget = fileQuotes[0]?.target;
          send.mutate({ body, private: privately, clientId: crypto.randomUUID(), expect: expectFor(body, privately, Boolean(fileTarget)), ...(reply ? { replyTo: replyOf(reply, ctx) } : {}), ...(files.length ? { files } : {}), ...(fileQuotes.length ? { fileQuotes } : {}), ...(fileTarget ? { fileTarget } : {}) });
          setReply(null);
          // Asking my nodes from the Room: the question and its answer are in My crew.
          if (isPeople && tab === "room" && privately) showTab("crew", "bottom");
        }}
        onStop={() => void stopRoom()}
        modelNode={dmNode ?? (room.kind === "crew" && lead ? boot.data.nodes.find((node) => node.id === lead.id && node.ownerId === me.id) : null)}
      />
      )}
      </div>
      )}
      </div>
      <RoomSettings
        key={room.id}
        room={room}
        boot={boot.data}
        open={panel === "settings"}
        onClose={() => setPanel(null)}
        onExport={exportRoom}
        onPanel={(next) => setPanel(next)}
        onJump={(messageId) => {
          setPanel(null);
          void jumpTo(messageId);
        }}
      />
      {isPeople ? (
        <>
          <TrustSheet room={room} meId={me.id} open={panel === "trust"} onClose={() => setPanel(null)} />
          <RequestForm key={room.id} room={room} meId={me.id} open={panel === "request"} onClose={() => setPanel(null)} onMade={(request) => (request.cardId ? setTimeout(() => void jumpTo(request.cardId!), 300) : undefined)} />
        </>
      ) : null}
      <PinsDrawer room={room} ctx={ctx} open={panel === "pins"} onClose={() => setPanel(null)} max={limits.pins} />
      <Drawer open={Boolean(helper)} onClose={() => setHelper(null)} title={helper ? threadLabel(helper, false).split(" · ")[0]! : "Helper"}>
        {helper ? <HelperThreadView thread={helper} /> : null}
      </Drawer>
      <Drawer open={Boolean(cardId)} onClose={() => setCardId(null)} title="Routine run">
        {cardId ? <DetachedCard planId={cardId} ctx={ctx} /> : null}
      </Drawer>
      <Drawer open={Boolean(traceId)} onClose={() => setTraceId(null)} title="Trace">
        {traceId ? <TraceView turnId={traceId} /> : null}
      </Drawer>
      <WorkPanel
        open={Boolean(focus)}
        title={focused ? workTitle(focused) : "Work here"}
        subtitle={focused ? workSubtitle(focused, nodes) : `${room.title}${work.asks.length ? ` · ${work.asks.length} waiting for you` : ""}`}
        icon={focused ? workIcon(focused) : <ListChecks size={16} className="text-muted" aria-hidden />}
        onClose={() => focusWork(null)}
        onBack={focus?.messageId ? () => openWork(null) : undefined}
        actions={focused && timeline.some((row) => row.id === focused.id) ? <IconButton label="Show it in the chat" onClick={() => void jumpTo(focused.id)}><MessageSquareText /></IconButton> : null}
      >
        {focused ? (
          <div className="work-panel-card">
            {focused.kind === "plan" ? <PlanCard message={focused} ctx={{ ...ctx, onOpenWork: undefined }} /> : focused.kind === "run" ? <RunCard message={focused} ctx={ctx} node={focused.authorNodeId ? nodes.get(focused.authorNodeId) : undefined} /> : focused.kind === "approval" ? <ApprovalCard message={focused} ctx={ctx} node={focused.authorNodeId ? nodes.get(focused.authorNodeId) : undefined} /> : <MessageItem message={focused} ctx={ctx} grouped={false} />}
          </div>
        ) : focus?.messageId ? (
          <DetachedCard planId={focus.messageId} ctx={ctx} />
        ) : (
          <>
            <WorkTree published={published} boot={boot.data} selected={null} variant="panel" />
            {!work.plans.length && !work.sessions.length && !work.asks.length ? <p className="px-2 py-10 text-center text-[13px] text-faint">Nothing is going on here right now.</p> : null}
          </>
        )}
      </WorkPanel>
    </div>
    </MentionLooks>
  );
}

/** A card that is not in the timeline (a routine run's), read with its step cards and shown on its own. */
function DetachedCard({ planId, ctx }: { planId: string; ctx: MessageContext }) {
  const plan = usePlan(planId);
  if (plan.isLoading) {
    return (
      <div className="flex justify-center py-6 text-muted">
        <Spinner />
      </div>
    );
  }
  if (!plan.data) return <p className="text-sm text-muted">{plan.error?.message ?? "This run's card is not available."} Its routine lists it under Routines.</p>;
  return <PlanCard message={plan.data.message} ctx={{ ...ctx, inPlan: new Map([[planId, plan.data.runs]]) }} detached />;
}

/** A helper's room is read-only: the owner talks to the node that made the helper, in its chat (or to the helper's own chat once kept). */
function HelperRoomNote({ room, boot }: { room: Room; boot: Bootstrap }) {
  const thread = helperThread(room);
  const helper = thread?.helper;
  const parent = boot.nodes.find((node) => node.id === thread?.parent?.id);
  const keptNode = helper ? boot.nodes.find((node) => node.id === helper.id) : undefined;
  const dmOf = (nodeId: string) => boot.rooms.find((row) => row.kind === "dm" && row.members.some((member) => member.kind === "node" && member.node.id === nodeId));
  if (keptNode) {
    const chat = dmOf(keptNode.id);
    return (
      <div className="border-t border-line bg-panel/80 px-4 py-3 text-sm text-muted md:px-6">
        <Lock size={13} className="mr-1.5 inline" />
        You kept @{keptNode.slug} as a node; this room is its history.{" "}
        {chat ? <Link href={`/r/${chat.id}`} className="link-quiet">Talk to {keptNode.name}</Link> : null}
      </div>
    );
  }
  const dm = parent ? dmOf(parent.id) : undefined;
  return (
    <div className="border-t border-line bg-panel/80 px-4 py-3 text-sm text-muted md:px-6">
      <Lock size={13} className="mr-1.5 inline" />
      {parent ? <>@{parent.slug} brought in {helper ? `@${helper.slug}` : "a helper"} for one task and tells you what it finds. You read along here; to steer it, </> : "You read along here. "}
      {dm ? <Link href={`/r/${dm.id}`} className="link-quiet">talk to {parent!.name}</Link> : "talk to its node"}.
      {" "}It goes after 3 quiet days.
    </div>
  );
}

/** A day's date, between two days, in the flow: it never floats over a message (spec §4.1, flat in the flow). */
function DayPill({ label }: { label: string }) {
  return (
    <div className="day-pill my-4 flex justify-center" role="separator">
      <span className="rounded-full px-3 py-0.5 text-[11px] font-medium text-faint shadow-[inset_0_0_0_1px_rgb(var(--line))]">{label}</span>
    </div>
  );
}

/** What the work panel's header says about the card it shows. */
function workTitle(message: Message): string {
  if (message.kind === "plan") return isWorkCard(message.data as PlanData) ? "Work" : "Plan";
  if (message.kind === "run") return message.body.trim() || "Agent run";
  return message.data?.title ?? (message.body.split("\n")[0] || "Question");
}

function workSubtitle(message: Message, nodes: Map<string, NodePublic>): string {
  const who = message.authorNodeId ? nodes.get(message.authorNodeId)?.name : null;
  if (message.kind === "plan") return [who ? `By ${who}` : null, missionView((message.data as PlanData)?.status).label].filter(Boolean).join(" · ");
  if (message.kind === "run") return [engineName(cardRunSettings(message.data).engine) ?? "Agent", "session", who ? `· ${who}` : null].filter(Boolean).join(" ");
  return who ? `For you · from ${who}` : "For you";
}

function workIcon(message: Message) {
  if (message.kind === "run") return <AgentMark agent={cardRunSettings(message.data).engine} size={16} />;
  if (message.kind === "plan") return isWorkCard(message.data as PlanData) ? <span className="inline-flex text-muted" aria-hidden><StillMark /></span> : <ListChecks size={16} className="text-muted" aria-hidden />;
  return null;
}
