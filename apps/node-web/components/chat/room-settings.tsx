"use client";

import { useRouter } from "@node/lib/nav";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Crown, Download, Handshake, LogOut, MailPlus, Pencil, Pin, Plus, Repeat, Reply, ShieldCheck, Trash2, UserMinus, UserPlus, UsersRound, X } from "lucide-react";
import { Link } from "@node/lib/nav";
import { api, ApiError } from "@node/lib/api";
import { keys, limitsOf, putRoom, useBootstrap, useRoomRequests, useRoomStatus, useRoutines } from "@node/lib/hooks";
import { useSharedSurfaces } from "@node/lib/embed-client";
import { awayLine, presenceBadge, requestKind, requestState, requestUndecided } from "@node/lib/rooms";
import { ago } from "@node/lib/text";
import { grantLabel, helperThread } from "@node/lib/threads";
import { toast } from "@node/lib/toast";
import type { Bootstrap, GroupMode, Member, NodeFull, NodePublic, Room, RoomInvite } from "@node/lib/types";
import { NodeAvatar, PersonAvatar } from "../node-avatar";
import { NodeSettings } from "../node-settings";
import { RoomAvatar } from "../room-avatar";
import { RoutineRow } from "../routines";
import { Button, Drawer, DrawerGuard, Field, Input, Notice, Pill, Segmented, SettingRow, SettingsGroup, SettingsLink, SettingsSection, Spinner } from "../ui";
import { PinsList, pinAuthors } from "./pins";
import { useKeepHelper } from "./helper-thread";
import { PresenceDot } from "./room-cards";
import { MyStatus } from "./room-people";
import { SpaceSettings, StewardSettings, WorkPrefs } from "./room-space";

type NodeMember = Extract<Member, { kind: "node" }>;
type PersonMember = Extract<Member, { kind: "person" }>;

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

const GROUP_MODES: ReadonlyArray<{ id: GroupMode; label: string }> = [
  { id: "coordinated", label: "Coordinated" },
  { id: "independent", label: "Independent" },
];

/** What the two group modes mean (Ensemble docs/35 §4), for the row's ⓘ. */
function groupModeInfo(kind: Room["kind"], creator: boolean): string {
  const brings = kind === "room" ? "the room's steward, or your own lead," : "the lead";
  return `Coordinated: one node answers, and the lead hands parts to the others. Independent: each node you name answers on its own, without seeing the others' answers first; then ${brings} brings the answers together, once all have answered or after ten minutes.${creator ? "" : " Only the person who made it can change this."}`;
}

function KeepHelperButton({ helper }: { helper: NodePublic }) {
  const { keep, keeping } = useKeepHelper(helper);
  return (
    <Button tone="ghost" busy={keeping} onClick={() => void keep()}>
      <UserPlus size={15} /> Keep as a node
    </Button>
  );
}

/** The routines that report in this crew, as on the Routines page; new ones are made there. */
function CrewRoutines({ room }: { room: Room }) {
  const boot = useBootstrap();
  const list = useRoutines();
  if (!boot.data || list.isLoading) return <div className="flex justify-center py-2 text-muted"><Spinner /></div>;
  if (list.error) return <p className="text-sm text-danger">{list.error.message}</p>;
  const here = (list.data ?? []).filter((row) => row.roomId === room.id);
  return (
    <div className="space-y-2.5">
      {here.length ? (
        <ul className="space-y-2">
          {here.map((routine) => (
            <li key={routine.id}>
              <RoutineRow routine={routine} boot={boot.data!} compact />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">None yet. A routine of one of its nodes can report here.</p>
      )}
      <Link href="/routines" className="inline-block text-sm link-quiet">
        All routines
      </Link>
    </div>
  );
}

type CrewSection = "name" | "members" | "mode" | "routines" | "pins";

function Section({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
      {children}
    </section>
  );
}

function SmallButton({ children, onClick, disabled, title, tone }: { children: ReactNode; onClick: () => void; disabled?: boolean; title?: string; tone?: "danger" | "accent" }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs transition disabled:cursor-not-allowed disabled:opacity-40 ${tone === "danger" ? "text-muted hover:bg-danger/10 hover:text-danger" : "text-muted hover:bg-raised hover:text-ink"}`}
    >
      {children}
    </button>
  );
}

function InviteRow({ invite, onWithdraw, busy }: { invite: RoomInvite; onWithdraw: () => void; busy: boolean }) {
  const tone = invite.status === "accepted" ? "ok" : invite.status === "declined" ? "danger" : "warn";
  return (
    <li className="flex items-start gap-2.5 rounded-xl border border-line bg-bg px-2.5 py-2">
      <PersonAvatar name={invite.name} size={28} />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
          <span className="truncate">{invite.name}</span>
          <Pill tone={tone}>{invite.status}</Pill>
        </span>
        <span className="block break-words text-xs text-muted">
          {invite.email ? `${invite.email} · ` : ""}
          {invite.status === "pending"
            ? `asked ${ago(invite.createdAt)} ago`
            : invite.status === "accepted"
              ? `joined ${invite.respondedAt ? day(invite.respondedAt) : ""}`
              : `declined ${invite.respondedAt ? day(invite.respondedAt) : ""}${invite.askAgainAfter ? ` · ask again after ${day(invite.askAgainAfter)}` : ""}`}
        </span>
      </span>
      {invite.status === "pending" ? (
        <SmallButton tone="danger" onClick={onWithdraw} disabled={busy} title="Withdraw the request">
          <X size={13} /> Withdraw
        </SmallButton>
      ) : null}
    </li>
  );
}

/**
 * Settings for a conversation: a DM's node, a crew's nodes and lead, a room's people (here or away), their
 * nodes, my status, my lead's rules, open requests and requests to join. `onPanel` opens a room's own
 * sheets (what my lead may share, a new request) in its place; `onJump` goes to a card.
 */
export function RoomSettings({
  room,
  boot,
  open,
  onClose,
  onExport,
  onPanel,
  onJump,
}: {
  room: Room;
  boot: Bootstrap;
  open: boolean;
  onClose: () => void;
  onExport: () => void;
  onPanel?: (panel: "trust" | "request") => void;
  onJump?: (messageId: string) => void;
}) {
  const client = useQueryClient();
  const people = room.kind === "room";
  const status = useRoomStatus(room.id, open && people);
  const requests = useRoomRequests(room.id, open && people);
  const router = useRouter();
  const me = boot.me.id;
  const limits = limitsOf(boot);
  const creator = room.createdBy === me;
  const meMember = room.members.find((row): row is PersonMember => row.kind === "person" && row.accountId === me);
  const nodeMembers = room.members.filter((row): row is NodeMember => row.kind === "node");
  const peopleMembers = room.members.filter((row): row is PersonMember => row.kind === "person");
  const myNodes = nodeMembers.filter((row) => row.accountId === me);
  const inRoom = new Set(nodeMembers.map((row) => row.node.id));
  const [title, setTitle] = useState(room.title);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [inviteNote, setInviteNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [duty, setDuty] = useState(meMember?.responsibility ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState<GroupMode | undefined>(room.mode);
  useEffect(() => setMode(room.mode), [room.mode]);
  // A crew's settings are a list of rows, each opening its section (the phone app shows the same).
  const embedded = useSharedSurfaces();
  const crewRoutines = useRoutines(open && room.kind === "crew" && !embedded);
  const [crewSection, setCrewSection] = useState<CrewSection | null>(null);
  const crewOpener = useRef<CrewSection | null>(null);
  const crewList = useRef<HTMLDivElement>(null);
  // Closing the panel drops a typed name (closing asked first) and goes back to the list.
  useEffect(() => {
    if (open) return;
    setCrewSection(null);
    setTitle(room.title);
    setTitleError(null);
  }, [open, room.title]);
  // A rename saved here or elsewhere replaces a name that was not being edited.
  const savedTitle = useRef(room.title);
  useEffect(() => {
    const before = savedTitle.current;
    savedTitle.current = room.title;
    setTitle((value) => (value === before ? room.title : value));
  }, [room.title]);
  useEffect(() => {
    if (crewSection || !crewOpener.current) return;
    crewList.current?.querySelector<HTMLElement>(`[data-settings-row="${crewOpener.current}"]`)?.focus();
    crewOpener.current = null;
  }, [crewSection]);
  const openCrew = (id: CrewSection) => {
    crewOpener.current = id;
    setError(null);
    setCrewSection(id);
  };

  const act = async (name: string, work: () => Promise<unknown>, done?: string): Promise<boolean> => {
    setError(null);
    setBusy(name);
    try {
      const result = (await work()) as { room?: Room } | undefined;
      if (result?.room) putRoom(client, result.room);
      await client.invalidateQueries({ queryKey: keys.bootstrap });
      if (done) toast(done, "ok");
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const rename = async () => {
    setTitleError(null);
    setBusy("title");
    try {
      const result = await api<{ room: Room }>(`/api/node/rooms/${room.id}`, { method: "PATCH", body: { title: title.trim() } });
      putRoom(client, result.room);
      await client.invalidateQueries({ queryKey: keys.bootstrap });
      toast("Renamed.", "ok");
    } catch (failure) {
      setTitleError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(null);
    }
  };

  const makeLead = (member: NodeMember) =>
    act("lead", () => api(`/api/node/rooms/${room.id}/members/${member.id}`, { method: "PATCH", body: { lead: true } }), `@${member.handle} leads${room.kind === "room" ? " for you" : ""} now.`);

  const removeNode = (member: NodeMember) =>
    act("remove", async () => {
      await api(`/api/node/rooms/${room.id}/members/${member.id}`, { method: "DELETE" });
      // A crew whose lead left gets the first node left as its lead.
      const rest = nodeMembers.filter((row) => row.id !== member.id && row.accountId === me);
      if (room.kind === "crew" && member.lead && rest[0]) await api(`/api/node/rooms/${room.id}`, { method: "PATCH", body: { leadNodeIds: [rest[0].node.id] } });
    }, `@${member.handle} left.`);

  const addNode = (node: NodeFull, lead = false) => act("add", () => api(`/api/node/rooms/${room.id}/nodes`, { body: { nodeId: node.id, ...(lead ? { lead: true } : {}) } }), `@${node.slug} joined.`);

  const leave = () => {
    if (!meMember || !confirm(`Leave “${room.title}”? Your nodes leave with you.`)) return;
    void act("leave", async () => {
      await api(`/api/node/rooms/${room.id}/members/${meMember.id}`, { method: "DELETE" });
      router.replace("/chat");
    });
  };

  const invite = async () => {
    setInviteNote(null);
    setBusy("invite");
    try {
      const result = await api<{ room: Room }>(`/api/node/rooms/${room.id}/invites`, { body: { email: email.trim() } });
      putRoom(client, result.room);
      setInviteNote({ tone: "ok", text: `Asked ${email.trim()} to join. They answer in Node's Requests.` });
      setEmail("");
    } catch (failure) {
      setInviteNote({ tone: "error", text: failure instanceof ApiError || failure instanceof Error ? failure.message : String(failure) });
    } finally {
      setBusy(null);
    }
  };

  const nodeRow = (member: NodeMember, controls: ReactNode) => (
    <li key={member.id} className="flex items-center gap-2.5 rounded-xl border border-line bg-bg px-2.5 py-2">
      <NodeAvatar node={member.node} size={28} dim={member.node.status === "paused"} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 truncate text-sm font-medium">
          {member.node.name}
          {member.lead ? (
            <Pill tone="accent">
              <Crown size={10} /> Lead
            </Pill>
          ) : null}
        </span>
        <span className="block truncate text-xs text-muted">
          @{member.handle} · {member.node.role}
        </span>
      </span>
      {controls}
    </li>
  );

  const titleField =
    creator && room.kind !== "dm" ? (
      <div className="flex items-start gap-2">
        <div className="flex-1">
          <Field label="Name" error={titleError}>
            <Input value={title} onChange={(event) => (setTitle(event.target.value), setTitleError(null))} maxLength={80} />
          </Field>
        </div>
        <Button tone="ghost" className="mt-7" busy={busy === "title"} disabled={!title.trim() || title.trim() === room.title} onClick={() => void rename()}>
          Save
        </Button>
      </div>
    ) : null;

  // How a crew or a room answers a message that names several nodes; only from a server with group modes.
  const changeMode = (next: GroupMode) => {
    const before = mode;
    setMode(next);
    void act("mode", () => api<{ room: Room }>(`/api/node/rooms/${room.id}`, { method: "PATCH", body: { mode: next } })).then((ok) => (ok ? undefined : setMode(before)));
  };
  const modeRow =
    mode && (room.kind === "crew" || room.kind === "room") ? (
      <SettingRow title="Group answers" hint="When a message names several nodes." info={groupModeInfo(room.kind, creator)}>
        {creator ? (
          <Segmented label="Group answers" size="sm" value={mode} onChange={changeMode} options={GROUP_MODES} />
        ) : (
          <span className="text-sm text-muted">{GROUP_MODES.find((row) => row.id === mode)?.label}</span>
        )}
      </SettingRow>
    ) : null;

  const footer = (
    <section className="flex flex-wrap gap-2 border-t border-line pt-4">
      <Button tone="ghost" onClick={onExport}>
        <Download size={16} aria-hidden /> Export chat
      </Button>
      {room.kind === "room" && !creator ? (
        <Button tone="danger" busy={busy === "leave"} onClick={leave}>
          <LogOut size={15} /> Leave room
        </Button>
      ) : null}
      {creator && room.kind !== "dm" ? (
        <Button
          tone="danger"
          busy={busy === "delete"}
          onClick={() => {
            if (!confirm(room.kind === "room" ? `Delete “${room.title}” for everyone in it? Open requests are withdrawn.` : `Delete the crew “${room.title}”? Its nodes stay.`)) return;
            void act("delete", async () => {
              await api(`/api/node/rooms/${room.id}`, { method: "DELETE" });
              router.replace("/chat");
            });
          }}
        >
          <Trash2 size={15} /> Delete {room.kind === "room" ? "room" : "crew"}
        </Button>
      ) : null}
    </section>
  );

  if (room.kind === "dm") {
    // A direct chat's settings are its node's: one place for all of them.
    const node = boot.nodes.find((row) => row.id === nodeMembers[0]?.node.id);
    return (
      <Drawer open={open} onClose={onClose} title="Node settings">
        {node ? <NodeSettings key={node.id} node={node} room={room} onExport={onExport} onJump={onJump} /> : <Notice tone="error">This node is not available.</Notice>}
      </Drawer>
    );
  }

  if (room.kind === "task") {
    const thread = helperThread(room);
    const helper = nodeMembers.find((row) => row.node.id === thread?.helper?.id) ?? nodeMembers.find((row) => Boolean(row.node.parentNodeId));
    const kept = Boolean(thread?.kept || (helper && boot.nodes.some((node) => node.id === helper.node.id)));
    const can = thread?.grant === "sessions" ? "It reads (your workspace, the web, connected apps) and may run its own coding-agent session on your computer." : thread?.grant === "computer" ? "It reads (your workspace, the web, connected apps) and may use your computer's tools." : "It only reads (your workspace, the web, connected apps) and changes nothing.";
    return (
      <Drawer open={open} onClose={onClose} title="About this helper">
        <div className="space-y-6">
          <Section title="A helper's room" hint={kept ? "A node brought in a helper for one task, and you kept it as a lasting node with its own chat. This room stays as its history." : `A node brought in a temporary helper for one task. ${can} It reports to the node, which tells you. You read along here.`}>
            <ul className="space-y-1.5">{nodeMembers.map((member) => nodeRow(member, member === helper ? <span className="px-2 text-xs text-muted">{kept ? "kept" : `helper · ${grantLabel(thread?.grant ?? "read")}`}</span> : null))}</ul>
          </Section>
          {kept ? null : <p className="text-sm text-muted">The helper and this room go after 3 quiet days, or when you delete them. Keep it as a node to have it for good.</p>}
          <section className="flex flex-wrap gap-2 border-t border-line pt-4">
            {!kept && helper ? <KeepHelperButton helper={helper.node} /> : null}
            <Button tone="ghost" onClick={onExport}>
              <Download size={16} aria-hidden /> Export chat
            </Button>
            <Button
              tone="danger"
              busy={busy === "delete"}
              onClick={() => {
                // A kept helper is a lasting node now: deleting its old room leaves the node.
                if (!confirm(kept ? `Delete this room? ${helper ? `@${helper.handle} stays as your node.` : ""}`.trim() : "Delete this helper and its room now?")) return;
                void act("delete", async () => {
                  await api(`/api/node/rooms/${room.id}`, { method: "DELETE" });
                  router.replace("/chat");
                });
              }}
            >
              <Trash2 size={15} /> {kept ? "Delete this room" : "Delete helper"}
            </Button>
          </section>
        </div>
      </Drawer>
    );
  }

  if (room.kind === "crew") {
    const back = () => setCrewSection(null);
    const members = [...nodeMembers].sort((a, b) => Number(b.lead) - Number(a.lead));
    const outside = boot.nodes.filter((node) => !inRoom.has(node.id));
    const modeLabel = GROUP_MODES.find((row) => row.id === mode)?.label;
    const routineCount = crewRoutines.data?.filter((row) => row.roomId === room.id).length;
    const shown = (n: number | undefined) => (n === undefined ? null : n === 0 ? "None" : String(n));
    // A typed name stays across Back, marked on its row; closing asks before dropping it.
    const nameDirty = creator && title.trim() !== room.title;
    const discardName = () => !nameDirty || confirm(`Discard the unsaved name “${title.trim()}”?`);
    const body =
      crewSection === "name" ? (
        <SettingsSection title="Name" onBack={back}>
          {titleField ?? <p className="text-sm">{room.title}</p>}
        </SettingsSection>
      ) : crewSection === "members" ? (
        <SettingsSection title="Members" hint="The lead takes every message nobody is @mentioned in, plans, and hands out work." onBack={back}>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <ul className="divide-y divide-line overflow-hidden rounded-xl bg-panel shadow-[inset_0_0_0_1px_rgb(var(--line))]" aria-label="Members">
            {members.map((member) => (
              <li key={member.id} className="flex min-h-14 items-center gap-2.5 px-3 py-2">
                <NodeAvatar node={member.node} size={28} dim={member.node.status === "paused"} />
                <span className="min-w-0 flex-1" title={`${member.node.name} · @${member.handle}${member.node.role ? ` · ${member.node.role}` : ""}`}>
                  <span className="flex items-center gap-1.5 truncate text-[14px] font-medium">
                    {member.node.name}
                    {member.lead ? (
                      <span className="inline-flex items-center gap-1 text-[12px] font-normal text-muted">
                        <Crown size={14} aria-hidden /> Lead
                      </span>
                    ) : null}
                  </span>
                  <span className="block truncate text-[12.5px] text-muted">@{member.handle}{member.node.role ? ` · ${member.node.role}` : ""}</span>
                </span>
                {!member.lead ? (
                  <SmallButton onClick={() => void makeLead(member)} disabled={Boolean(busy)} title="Make this node the crew's lead">
                    <Crown size={14} aria-hidden /> Make lead
                  </SmallButton>
                ) : null}
                <SmallButton tone="danger" onClick={() => void removeNode(member)} disabled={Boolean(busy) || nodeMembers.length <= 1} title={nodeMembers.length <= 1 ? "A crew keeps at least one node" : "Remove from the crew (the node itself stays)"}>
                  <UserMinus size={14} aria-hidden /> Remove
                </SmallButton>
              </li>
            ))}
          </ul>
          {outside.length ? (
            <div className="space-y-2">
              <h4 className="text-[13px] font-medium">Add</h4>
              <ul className="divide-y divide-line overflow-hidden rounded-xl bg-panel shadow-[inset_0_0_0_1px_rgb(var(--line))]" aria-label="Your other nodes">
                {outside.map((node) => (
                  <li key={node.id} className="flex min-h-12 items-center gap-2.5 px-3 py-1.5">
                    <NodeAvatar node={node} size={24} dim={node.status === "paused"} />
                    <span className="min-w-0 flex-1 truncate text-[13.5px]" title={`${node.name} · @${node.slug}${node.role ? ` · ${node.role}` : ""}`}>
                      {node.name} <span className="text-[12.5px] text-muted">@{node.slug}</span>
                    </span>
                    <SmallButton onClick={() => void addNode(node)} disabled={Boolean(busy) || nodeMembers.length >= limits.crewNodes} title={nodeMembers.length >= limits.crewNodes ? `A crew holds up to ${limits.crewNodes} nodes` : `Add @${node.slug} to the crew`}>
                      <Plus size={14} aria-hidden /> Add
                    </SmallButton>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="text-xs text-muted">A crew holds up to {limits.crewNodes} nodes. Make a new node from New.</p>
        </SettingsSection>
      ) : crewSection === "mode" && mode ? (
        <SettingsSection title="Group answers" hint="When a message names several nodes." onBack={back}>
          {error ? <Notice tone="error">{error}</Notice> : null}
          {creator ? <Segmented label="Group answers" value={mode} onChange={changeMode} options={GROUP_MODES} /> : <p className="text-sm">{modeLabel}</p>}
          <p className="text-[13px] leading-5 text-muted">{groupModeInfo(room.kind, creator)}</p>
        </SettingsSection>
      ) : crewSection === "routines" ? (
        <SettingsSection title="Routines" hint="Routines of this crew's nodes that report here." onBack={back}>
          <CrewRoutines room={room} />
        </SettingsSection>
      ) : crewSection === "pins" ? (
        <SettingsSection title="Pinned messages" hint={`Everyone in this crew sees these. Up to ${limits.pins}. Choose one to go to it in the chat.`} onBack={back}>
          <PinsList room={room} who={pinAuthors(room, me, boot.nodes)} onJump={(messageId) => { if (discardName()) onJump?.(messageId); }} />
        </SettingsSection>
      ) : (
        <div ref={crewList} className="space-y-4">
          <div className="flex flex-col items-center gap-2 pb-1 pt-2 text-center">
            <RoomAvatar room={room} size={64} />
            <div className="min-w-0 max-w-full">
              <div className="truncate text-[17px] font-semibold tracking-[-0.01em]">{room.title}</div>
              <div className="truncate text-[13px] text-faint">{nodeMembers.length} {nodeMembers.length === 1 ? "node" : "nodes"}</div>
            </div>
          </div>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <SettingsGroup>
            <SettingsLink section="name" icon={<Pencil size={16} />} label="Name" value={nameDirty ? <span className="text-warn">Unsaved</span> : room.title} onClick={() => openCrew("name")} />
            <SettingsLink section="members" icon={<UsersRound size={16} />} label="Members" value={`${nodeMembers.length} ${nodeMembers.length === 1 ? "node" : "nodes"}`} onClick={() => openCrew("members")} />
            {mode ? <SettingsLink section="mode" icon={<Reply size={16} />} label="Group answers" value={modeLabel} onClick={() => openCrew("mode")} /> : null}
          </SettingsGroup>
          <SettingsGroup>
            {embedded ? null : <SettingsLink section="routines" icon={<Repeat size={16} />} label="Routines" value={shown(routineCount)} onClick={() => openCrew("routines")} />}
            <SettingsLink section="pins" icon={<Pin size={16} />} label="Pinned messages" value={shown(room.pinned.length)} onClick={() => openCrew("pins")} />
          </SettingsGroup>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button tone="ghost" onClick={onExport}>
              <Download size={16} aria-hidden /> Export chat
            </Button>
            {creator ? (
              <Button
                tone="danger"
                busy={busy === "delete"}
                onClick={() => {
                  if (!confirm(`Delete the crew “${room.title}”? Its nodes stay.`)) return;
                  void act("delete", async () => {
                    await api(`/api/node/rooms/${room.id}`, { method: "DELETE" });
                    router.replace("/chat");
                  });
                }}
              >
                <Trash2 size={16} aria-hidden /> Delete crew
              </Button>
            ) : null}
          </div>
        </div>
      );
    return (
      <Drawer open={open} onClose={onClose} title="Crew settings">
        <DrawerGuard ask={nameDirty ? discardName : null} />
        {body}
      </Drawer>
    );
  }

  const addable = boot.nodes.filter((node) => !inRoom.has(node.id));
  const pending = room.invites.filter((row) => row.status === "pending").length;
  const seats = limits.roomPeople - peopleMembers.length - pending;
  return (
    <Drawer open={open} onClose={onClose} title="Room settings">
      <div className="space-y-6">
        {titleField}
        {error ? <Notice tone="error">{error}</Notice> : null}
        {modeRow}

        <MyStatus roomId={room.id} meId={me} open={open} />

        <Section title="Your lead here" hint="Only a lead answers in the Room, and only when someone names it. Your other nodes answer you in My crew. A message that names no node wakes nobody.">
          <div className="flex flex-wrap gap-2">
            <Button tone="ghost" onClick={() => onPanel?.("trust")}>
              <ShieldCheck size={15} /> What your lead may share
            </Button>
            {peopleMembers.length > 1 ? (
              <Button tone="ghost" onClick={() => onPanel?.("request")}>
                <Handshake size={15} /> Ask someone here…
              </Button>
            ) : null}
          </div>
        </Section>

        <SpaceSettings room={room} meId={me} open={open} />
        {room.spaceId ? <WorkPrefs roomId={room.id} open={open} /> : null}
        <StewardSettings room={room} meId={me} open={open} />

        {(requests.data ?? []).some((row) => requestUndecided(row.status) && (row.from.accountId === me || row.to.accountId === me)) ? (
          <Section title="Open requests" hint="Asked through a lead, waiting for an answer or a yes.">
            <ul className="space-y-1.5">
              {(requests.data ?? [])
                .filter((row) => requestUndecided(row.status) && (row.from.accountId === me || row.to.accountId === me))
                .map((row) => {
                  const state = requestState(row.status, row.to.accountId === me ? "you" : row.to.name);
                  const target = row.to.accountId === me && row.status === "awaiting_owner" && row.ownerCardId ? row.ownerCardId : row.cardId;
                  return (
                    <li key={row.id}>
                      <button type="button" disabled={!target} onClick={() => target && onJump?.(target)} className="flex w-full items-start gap-2 rounded-xl border border-line bg-bg px-2.5 py-2 text-left text-sm hover:bg-ink/[.04] disabled:hover:border-line">
                        <Handshake size={14} className="mt-0.5 shrink-0 text-muted" aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                            <span className="font-medium text-ink">{requestKind(row.kind)}</span>
                            {row.from.accountId === me ? `to ${row.to.name}` : `from ${row.from.name}`}
                            <Pill tone={state.tone}>{state.label}</Pill>
                          </span>
                          <span className="mt-0.5 block truncate">{row.text}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
            </ul>
          </Section>
        ) : null}

        <Section title="People and their nodes" hint={`Each person brings 1–${limits.nodesPerPerson} of their own nodes; their lead answers for them. You only see other people's nodes by name and role.`}>
          <ul className="space-y-3">
            {peopleMembers.map((person) => {
              const theirs = nodeMembers.filter((row) => row.accountId === person.accountId);
              const mineNow = person.accountId === me;
              const card = status.data?.find((row) => row.accountId === person.accountId);
              const away = card?.away ? awayLine(card.away) : null;
              return (
                <li key={person.id} className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <PersonAvatar name={person.name} size={26} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-sm font-medium">
                        {person.name}
                        {card ? (
                          <span title={presenceBadge(card.presence).label} className="inline-flex">
                            <PresenceDot presence={card.presence} />
                            <span className="sr-only">{presenceBadge(card.presence).label}</span>
                          </span>
                        ) : null}
                        {mineNow ? <Pill>you</Pill> : null}
                        {person.accountId === room.createdBy ? <Pill>made this room</Pill> : null}
                      </span>
                      {away ? <span className="block truncate text-xs text-warn">{away}</span> : null}
                      {person.responsibility ? <span className="block truncate text-xs text-muted">Handles: {person.responsibility}</span> : null}
                    </span>
                    {creator && !mineNow ? (
                      <SmallButton
                        tone="danger"
                        disabled={Boolean(busy)}
                        onClick={() => {
                          if (confirm(`Remove ${person.name} and their nodes from “${room.title}”?`)) void act("remove", () => api(`/api/node/rooms/${room.id}/members/${person.id}`, { method: "DELETE" }), `${person.name} was removed.`);
                        }}
                      >
                        <UserMinus size={13} /> Remove
                      </SmallButton>
                    ) : null}
                  </div>
                  <ul className="space-y-1.5 pl-8">
                    {theirs.map((member) =>
                      nodeRow(
                        member,
                        mineNow ? (
                          <>
                            {!member.lead ? (
                              <SmallButton onClick={() => void makeLead(member)} disabled={Boolean(busy)} title="Make this node your lead here">
                                <Crown size={13} /> Make lead
                              </SmallButton>
                            ) : null}
                            <SmallButton
                              tone="danger"
                              onClick={() => void removeNode(member)}
                              disabled={Boolean(busy) || myNodes.length <= 1}
                              title={myNodes.length <= 1 ? "Keep at least one of your nodes here, or leave the room" : "Take this node out of the room"}
                            >
                              <UserMinus size={13} /> Remove
                            </SmallButton>
                          </>
                        ) : null,
                      ),
                    )}
                  </ul>
                  {mineNow && myNodes.length <= 1 && !creator ? <p className="pl-8 text-xs text-muted">Your last node here stays while you are in the room. To take it out, leave the room.</p> : null}
                </li>
              );
            })}
          </ul>
        </Section>

        {myNodes.length < limits.nodesPerPerson && addable.length ? (
          <Section title="Bring another of your nodes" hint={`You have ${myNodes.length} of ${limits.nodesPerPerson} here.`}>
            <ul className="space-y-1.5">
              {addable.map((node) => (
                <li key={node.id} className="flex items-center gap-2.5 rounded-xl border border-line bg-bg px-2.5 py-2">
                  <NodeAvatar node={node} size={24} dim={node.status === "paused"} />
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {node.name} <span className="font-mono text-xs text-muted">@{node.slug}</span>
                  </span>
                  <SmallButton onClick={() => void addNode(node)} disabled={Boolean(busy)}>
                    <Plus size={13} /> Add
                  </SmallButton>
                  <SmallButton onClick={() => void addNode(node, true)} disabled={Boolean(busy)} title="Add it as your lead here">
                    <Crown size={13} /> As lead
                  </SmallButton>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}

        <Section title="What you handle here" hint="Helps the room send the right questions to your lead node, for example “backend and the database”.">
          <div className="flex gap-2">
            <Input value={duty} onChange={(event) => setDuty(event.target.value)} maxLength={300} placeholder="backend" aria-label="What you handle here" />
            <Button tone="ghost" busy={busy === "duty"} onClick={() => void act("duty", () => api(`/api/node/rooms/${room.id}`, { method: "PATCH", body: { responsibility: duty.trim() || null } }), "Saved.")}>
              Save
            </Button>
          </div>
        </Section>

        {creator ? (
          <Section
            title="Requests to join"
            hint={`Up to ${limits.roomPeople} people, you and open requests included (${Math.max(0, seats)} left). Someone who declines can be asked again after ${limits.declineBlockDays} days. Only you see this list.`}
          >
            <div className="flex gap-2">
              <Input
                type="email"
                value={email}
                onChange={(event) => (setEmail(event.target.value), setInviteNote(null))}
                onKeyDown={(event) => event.key === "Enter" && email.includes("@") && void invite()}
                placeholder="their Ensemble email"
                aria-label="Invite by email"
              />
              <Button busy={busy === "invite"} disabled={!email.includes("@") || seats <= 0} onClick={() => void invite()}>
                <MailPlus size={15} /> Invite
              </Button>
            </div>
            {inviteNote ? <Notice tone={inviteNote.tone}>{inviteNote.text}</Notice> : null}
            {seats <= 0 ? (
              <p className="text-xs text-muted">
                This room is full: a room can have up to {limits.roomPeople} people, you and open requests to join included. Withdraw a request or remove someone to invite another.
              </p>
            ) : null}
            {room.invites.length ? (
              <ul className="space-y-1.5">
                {room.invites.map((row) => (
                  <InviteRow key={row.id} invite={row} busy={Boolean(busy)} onWithdraw={() => void act("withdraw", () => api(`/api/node/rooms/${room.id}/invites/${row.id}`, { method: "DELETE" }), `Withdrew the request to ${row.name}.`)} />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">No requests yet. They need an Ensemble account; signing up on Node makes one.</p>
            )}
          </Section>
        ) : null}

        {footer}
      </div>
    </Drawer>
  );
}
