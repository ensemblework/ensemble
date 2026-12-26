"use client";

import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState } from "react";
import { HUB_API, api } from "@/lib/api";
import { loadFailureKind } from "@/lib/load-failure";
import { isSilentCancellation } from "@/lib/fetch-cancel";
import { DRAWING_CHANGED_EVENT, LIVE_OPENED_EVENT, LIVE_REOPENED_EVENT, PAGE_STEPS_EVENT, WHITEBOARD_FRAME_EVENT, eventSourceInit, eventsStreamUrl } from "@/lib/events";
import { invalidateSoon, invalidateThrottled, invalidateWhereSoon } from "@/lib/invalidate";
import { fileListOrRecord } from "@/lib/api-files";
import { notify, notifyDecision } from "@/lib/notify";
import { presenceStore } from "@/lib/presence";
import { consumeFlash, flash } from "@/lib/flash";
import { AppearanceSettings } from "@ensemble/shared-types";
import { publishAppearance, readAppearance } from "@/lib/prefs";
import { NODE_SHELF_KEY } from "@/components/nodes/node-shelf";
import { ASSISTANT_CHANGED_EVENT, ASSISTANT_MODELS, changedModels, keysForModels } from "@/lib/live-models";

type LiveState = {
  connected: boolean;
  /** True after a live connection drops, until the next successful open. */
  dropped: boolean;
  /** The server answered the last connection attempt with an error: it is up but failing, not unreachable. */
  serverError: boolean;
  working: string | null;
  setWorking: (label: string | null) => void;
};

const LiveContext = createContext<LiveState>({ connected: false, dropped: false, serverError: false, working: null, setWorking: () => {} });

export const useLive = () => useContext(LiveContext);

/** Which cached queries each server event makes stale. */
/** What an assistant or editor change names. File tools name "files": refresh the file lists and records only,
 * never every original and thumbnail (those are cached by hash). */
export function refreshActedKey(client: QueryClient, key: string): void {
  if (key === "files" || key === "documents") invalidateWhereSoon(client, key, fileListOrRecord);
  else invalidateSoon(client, [key]);
}

/** The longest a turn's or run's start or end waits before the Nodes shelf is read again. */
export const SHELF_WAIT_MS = 1500;

/** An activity change that can move the Nodes shelf: a turn (`assistant:`) or a run (`job:`) starting or ending. */
export function shelfMoved(change: { id?: unknown; phase?: unknown }): boolean {
  return (change.phase === "started" || change.phase === "ended") && typeof change.id === "string" && /^(assistant|job):/.test(change.id);
}

export const INVALIDATES: Record<string, string[][]> = {
  // Today reads tasks through its own payload (`desk-live`), so a change anywhere refreshes its tiles too.
  task: [["tasks"], ["task"], ["desk-live"], ["pages"], ["boards"], ["labels"], ["workspace"], ["graph"], ["entities"], ["task-jobs"], ["shell"], ["notifications"], ["code-threads"], ["code-thread"]],
  page: [["page"], ["pages"], ["boards"], ["labels"]],
  "settings.changed": [["settings"]],
  board: [["boards"], ["pages"], ["tasks"], ["labels"]],
  // A board's labels changed; a rename or a delete also changed the items that have the label.
  labels: [["labels"], ["tasks"], ["task"], ["pages"], ["boards"], ["deliverables"], ["standalone-page"], ["home"]],
  // A run moved on: the Code tab's threads show its turn's work at once (components/code/agent-view.tsx).
  workspace: [["workspace"], ["runs"], ["agent-state"], ["task-jobs"], ["job"], ["reviews"], ["notifications"], ["code-thread"], ["code-threads"], ["run"]],
  device: [["devices"], ["workspace"]],
  agent: [["agent-state"], ["workspace"]],
  "activity.changed": [["agent-state"]],
  deliverable: [["deliverables"], ["graph"], ["labels"]],
  // A meeting's AI read, project or prep brief changed (connectors/meetings/ai.ts, cowork/prep.ts).
  meetings: [["meeting-note"], ["meetings-imported"], ["meeting-sessions"], ["meeting-session"], ["meeting-cues"], ["meeting-calendar"], ["graph"]],
  // A request answered or closed anywhere also leaves the bell's Needs me (hub-api notifications/needs.ts).
  // Runs' Needs you lane lists the same requests (hub-api GET /api/workspace).
  approval: [["approvals"], ["node-approvals"], ["node-shelf"], ["shell"], ["notifications"], ["workspace"], ["runs"], ["run"]],
  decision: [["decisions"], ["shell"], ["notifications"], ["code-thread"], ["workspace"]],
  "sharing.changed": [["spaces"], ["sharing"], ["shared-with-me"], ["space-members"], ["item-shares"], ["notifications"]],
  notification: [["notifications"]],
  diagram: [["diagrams"]],
  // A whiteboard was made, renamed, archived, recoloured or given a new thumbnail (hub-api routes/whiteboards.ts).
  whiteboard: [["whiteboards"], ["whiteboard"]],
  // Who is on a whiteboard changed (hub-api drawings/whiteboard-live.ts): only the lists' cards show it.
  "whiteboard.live": [["whiteboards"]],
  // An agent role made, changed, reordered or deleted (hub-api routes/roles.ts).
  roles: [["roles"]],
  context: [["people"], ["projects"], ["project"], ["repos"], ["graph"], ["entities"], ["artifacts"], ["desk-live"], ["widget-feed"], ["context-item"]],
  sync: [["connections"], ["calendar"], ["artifacts"], ["shell"]],
  "assistant.acted": [["tasks"], ["desk-live"], ["labels"], ["projects"], ["deliverables"], ["reminders"], ["skills"], ["skill"], ["graph"], ["shell"]],
  "reminder.due": [["reminders"], ["shell"]],
  routine: [["routines"], ["morning-brief"], ["notifications"], ["assistant-messages"], ["assistant-chats"]],
  // An Undo can also bring back a person or project removed on Context, or a deleted role.
  "undo.changed": [["shell"], ["tasks"], ["desk-live"], ["preferences"], ["assistant-messages"], ["ensemble-replies"], ["people"], ["projects"], ["widget-feed"], ["graph"], ["context-item"], ["roles"]],
  // You did something that can be undone: the top bar's Undo label names it.
  "undo.recorded": [["shell"]],
};

/**
 * Browsers allow six HTTP/1.1 connections per host, and every tab's stream
 * holds one for as long as it is open. Local dev therefore uses the other
 * loopback name. A public NEXT_PUBLIC_HUB_API is used as-is: Vercel closes
 * a rewritten stream at about 120 seconds, so the EventSource must not go
 * through the Next rewrite. withCredentials sends the shared session cookie.
 */
const EVENTS_URL = eventsStreamUrl(HUB_API);

export function LiveProvider({ children }: { children: React.ReactNode }) {
  const client = useQueryClient();
  const [connected, setConnected] = useState(false);
  const [dropped, setDropped] = useState(false);
  const [serverError, setServerError] = useState(false);
  const [working, setWorking] = useState<string | null>(null);

  useEffect(() => {
    let source: EventSource | null = null;
    let retry: number | undefined;
    let opened = false;
    let sawError = false;

    const close = () => {
      window.clearTimeout(retry);
      source?.close();
      source = null;
      setConnected(false);
    };

    let connecting = false;
    const connect = async () => {
      if (source || connecting || document.visibilityState === "hidden") return;
      connecting = true;
      let ticket: string;
      try {
        ticket = (await api.eventsTicket()).ticket;
      } catch (error) {
        connecting = false;
        if (isSilentCancellation(error)) {
          retry = window.setTimeout(() => void connect(), 500);
          return;
        }
        sawError = true;
        setDropped(true);
        setServerError(loadFailureKind(error) === "server");
        retry = window.setTimeout(() => void connect(), 8000);
        return;
      }
      connecting = false;
      if (source) return;
      source = new EventSource(`${EVENTS_URL}?ticket=${encodeURIComponent(ticket)}`, eventSourceInit());
      source.onopen = () => {
        setConnected(true);
        setDropped(false);
        setServerError(false);
        // A call may start or end between the initial query and opening the stream.
        invalidateSoon(client, ["agent-state"]);
        if (opened || sawError) {
          void client.invalidateQueries();
          // Live pages fetch the steps they missed while the stream was down.
          window.dispatchEvent(new CustomEvent(LIVE_REOPENED_EVENT));
        }
        opened = true;
        sawError = false;
        window.dispatchEvent(new CustomEvent(LIVE_OPENED_EVENT));
      };
      source.onerror = () => {
        sawError = true;
        setDropped(true);
        void client.invalidateQueries({ queryKey: ["shell"] });
        close();
        retry = window.setTimeout(() => void connect(), 4000);
      };
      source.addEventListener("decision", (event) => {
        invalidateSoon(client, ["decisions"]);
        try {
          const data = JSON.parse((event as MessageEvent<string>).data) as { status?: string; title?: string; source?: string; runnerAccountId?: string | null };
          // In a shared space only the person who can answer is alerted.
          const shell = client.getQueryData<Awaited<ReturnType<typeof api.shell>>>(["shell"]);
          const mine = data.runnerAccountId ? data.runnerAccountId === shell?.user.id : !shell?.space?.shared;
          if (data.status === "pending" && mine) notifyDecision(data.title ?? "An agent is waiting", data.source ?? "agent");
        } catch {
          // ignore malformed frames
        }
      });
      for (const [event, keys] of Object.entries(INVALIDATES)) {
        source.addEventListener(event, () => {
          for (const queryKey of keys) invalidateSoon(client, queryKey);
        });
      }
      // A turn or a run started or ended: the Nodes shelf item's faces and counts may have moved. Its steps in between
      // change neither; a burst is read 1.5 s after its first event, then again after its last.
      source.addEventListener("activity.changed", (event) => {
        try {
          if (shelfMoved(JSON.parse((event as MessageEvent<string>).data))) invalidateThrottled(client, NODE_SHELF_KEY, SHELF_WAIT_MS);
        } catch {
          // ignore malformed frames
        }
      });
      // Any write a screen shows, told by the API once it commits, even where its writer sent no event of its own
      // (hub-api lib/live-writes.ts): the screens that read those rows refresh without a reload.
      source.addEventListener("changed", (event) => {
        try {
          const { models, ids } = changedModels(JSON.parse((event as MessageEvent<string>).data));
          for (const queryKey of keysForModels(models)) invalidateSoon(client, queryKey);
          if (models.includes("document")) invalidateWhereSoon(client, "documents", fileListOrRecord);
          if (models.some((model) => ASSISTANT_MODELS.has(model))) window.dispatchEvent(new CustomEvent(ASSISTANT_CHANGED_EVENT, { detail: { ids } }));
        } catch {
          // ignore malformed frames
        }
      });
      // A file added, edited or moved to Trash anywhere (Files, the assistant, an editor key): the lists and
      // records refresh; an open file loads new bytes only when its record has a new hash.
      source.addEventListener("documents", () => invalidateWhereSoon(client, "documents", fileListOrRecord));
      // A tool also names what it changed (pages, diagrams, plots, meetings…); the list above covers the usual ones.
      source.addEventListener("assistant.acted", (event) => {
        try {
          const data = JSON.parse((event as MessageEvent<string>).data) as { keys?: unknown; appearance?: unknown };
          for (const key of Array.isArray(data.keys) ? data.keys : []) if (typeof key === "string") refreshActedKey(client, key);
          if (data.appearance) { const patch = AppearanceSettings.partial().strict().safeParse(data.appearance); if (patch.success) publishAppearance({ ...readAppearance(), ...patch.data }); }
        } catch {
          // ignore malformed frames
        }
      });
      // Pages and tasks listen for saves made elsewhere (another tab, or someone in a shared space).
      source.addEventListener("page", (event) => {
        try {
          window.dispatchEvent(new CustomEvent("ensemble:page", { detail: JSON.parse((event as MessageEvent<string>).data) }));
        } catch {
          // ignore malformed frames
        }
      });
      // Live co-editing steps on a page or task page (components/pages/use-collab.ts).
      source.addEventListener("page.steps", (event) => {
        try {
          window.dispatchEvent(new CustomEvent(PAGE_STEPS_EVENT, { detail: JSON.parse((event as MessageEvent<string>).data) }));
        } catch {
          // ignore malformed frames
        }
      });
      source.addEventListener("diagram", (event) => {
        try {
          window.dispatchEvent(new CustomEvent("ensemble:diagram", { detail: JSON.parse((event as MessageEvent<string>).data) }));
        } catch {
          // ignore malformed frames
        }
      });
      // Drawing notices carry no elements: an open page fetches what changed (lib/draw/sync.ts).
      source.addEventListener("drawing.changed", (event) => {
        try {
          window.dispatchEvent(new CustomEvent(DRAWING_CHANGED_EVENT, { detail: JSON.parse((event as MessageEvent<string>).data) }));
        } catch {
          // ignore malformed frames
        }
      });
      // Frames only an open whiteboard's screens hear (their ticket names this tab): cursors, strokes in progress, who is on it.
      for (const name of ["drawing.pointer", "drawing.live", "drawing.watchers"]) {
        source.addEventListener(name, (event) => {
          try {
            window.dispatchEvent(new CustomEvent(WHITEBOARD_FRAME_EVENT, { detail: { event: name, data: JSON.parse((event as MessageEvent<string>).data) } }));
          } catch {
            // ignore malformed frames
          }
        });
      }
      source.addEventListener("presence", (event) => {
        try {
          presenceStore.apply(JSON.parse((event as MessageEvent<string>).data));
        } catch {
          // ignore malformed frames
        }
      });
      source.addEventListener("sharing.changed", () => {
        // Removed from the space you are in: the next request falls back to your own space.
        const before = client.getQueryData<Awaited<ReturnType<typeof api.shell>>>(["shell"])?.space;
        if (!before?.shared) return void client.invalidateQueries({ queryKey: ["shell"] });
        void api
          .shell()
          .then((after) => {
            if (after.space?.id !== before.id) {
              flash(`You no longer have access to ${before.name}. You're back in your own space.`);
              window.location.assign("/");
            } else client.setQueryData(["shell"], after);
          })
          .catch(() => undefined);
      });
      source.addEventListener("reminder.due", (event) => {
        try {
          const data = JSON.parse((event as MessageEvent<string>).data) as { title?: string; id?: string };
          notify("Reminder", data.title ?? "A reminder is due.", { tag: data.id, href: "/today" });
        } catch {
          // ignore malformed frames
        }
      });
      source.addEventListener("undo.changed", (event) => {
        try {
          const data = JSON.parse((event as MessageEvent<string>).data) as { entryId?: string; direction?: string; label?: string };
          window.dispatchEvent(new CustomEvent("ensemble:undo", { detail: data }));
        } catch {
          window.dispatchEvent(new CustomEvent("ensemble:undo"));
        }
      });
    };

    // Background tabs give their connection back; coming back refreshes what was missed.
    const onVisibility = () => {
      if (document.visibilityState === "hidden") close();
      else {
        void connect();
        void client.invalidateQueries();
      }
    };
    const reconnect = () => void connect();
    const onOnline = () => {
      close();
      void client.invalidateQueries();
      void connect();
    };

    consumeFlash();
    void connect();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", close);
    window.addEventListener("pageshow", reconnect);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", close);
      window.removeEventListener("pageshow", reconnect);
      window.removeEventListener("online", onOnline);
      close();
    };
  }, [client]);

  return <LiveContext.Provider value={{ connected, dropped, serverError, working, setWorking }}>{children}</LiveContext.Provider>;
}
