"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Check, KeyRound, LogIn, Monitor, X } from "lucide-react";
import { NodeLink } from "@/components/nodes/node-link";
import { useToast } from "@/components/toast";
import { api, ApiError, type AgentDecisionRecord, type NodeApprovalCard } from "@/lib/api";
import { keptText, parseAllow, routeText, secretAnswer, targetFingerprint } from "@/lib/node-secret";
import { codeAnswer, loginFingerprint, loginRouteText, typedLoginAnswer } from "@/lib/node-login";
import { answeredInPlace, cardUrl, nodeCardWords, sessionCard } from "@/lib/node-asks";
import { relative } from "@/lib/format";
import { ComputerAskCard } from "./computer-ask";
import { SessionLine } from "./editor-decisions";
import { useKeepFocus } from "./keep-focus";

/** What a run's card wants, as its first line says it after the agent that asks. */
function wants(card: NodeApprovalCard): string {
  const count = Array.isArray(card.data.evidence) ? card.data.evidence.length : 0;
  if (card.data.type === "media_preview") return count > 1 ? `has ${count} captures for you to check first` : "has a capture for you to check first";
  if (card.data.purpose === "human_check") return "needs you to pass a human check on your computer";
  if (card.data.status === "needs_code") return "needs the code the site asks for";
  return "needs you to sign in on your computer";
}

/** Who asks a run's card, as its first line names it before what it wants: the session's agent. */
const asker = (card: NodeApprovalCard): string => card.origin?.agent ?? "The agent";

/**
 * The value is encrypted here for the computer on the card (lib/node-secret.ts) and sent once; it is
 * not kept in this page after sending. A computer too old for a key gets it over HTTPS, and the card
 * says so.
 */
function SecretForm({ card, onDone, onBusy }: { card: NodeApprovalCard; onDone: () => void; onBusy?: (busy: boolean) => void }) {
  const toast = useToast();
  const [value, setValue] = useState("");
  const [allowText, setAllowText] = useState((card.data.allow ?? []).join(", "));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => onBusy?.(busy), [busy, onBusy]);
  const name = card.data.name ?? "SECRET";
  const target = useQuery({ queryKey: ["node-secret", card.id], queryFn: () => api.nodeSecretTarget(card.id), retry: false, staleTime: 30_000 });
  const fingerprint = useQuery({ queryKey: ["node-secret-key", card.id, target.data?.route.mode === "sealed" ? target.data.route.sealKey.kid : null], queryFn: () => targetFingerprint(target.data!), enabled: Boolean(target.data) });
  const computer = target.data?.computer.name ?? card.data.computer ?? "your computer";
  const allow = parseAllow(allowText);
  const blocked = target.data?.route.mode === "pair_again";
  return (
    <form
      className="mt-3 space-y-2"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if (!value || !target.data) return;
        setBusy(true);
        setError(null);
        secretAnswer(target.data, card, value, allow, window.location.origin)
          .then((answer) => api.saveNodeSecret(card.id, answer))
          .then(() => {
            setValue("");
            onDone();
          })
          .catch((failure: Error) => setError(failure.message))
          .finally(() => setBusy(false));
      }}
    >
      <label className="field flex items-center gap-2">
        <KeyRound size={14} className="shrink-0 text-muted" />
        <input type="password" value={value} onChange={(event) => setValue(event.target.value)} autoComplete="new-password" spellCheck={false} aria-label={`Value for ${name}`} placeholder={`Paste ${name}`} className="min-w-0 flex-1 bg-transparent font-mono outline-none" disabled={busy || blocked} />
      </label>
      <label className="block text-[12px] text-muted">
        Only send it to (optional)
        <input value={allowText} onChange={(event) => setAllowText(event.target.value)} spellCheck={false} aria-label={`Where ${name} may be sent`} placeholder="https://api.example.com" className="field mt-1 w-full font-mono text-[12px]" disabled={busy || blocked} />
      </label>
      <div className="text-[12px] text-muted" data-secret-route={target.data?.route.mode ?? "loading"}>
        {target.data ? routeText(target.data, fingerprint.data ?? null) : target.error ? (target.error as Error).message : "Checking how this goes to the computer…"} {keptText(name, computer, allow)} The node and its models never see it.
      </div>
      {error ? <div className="text-[12px] text-danger" role="alert">{error}</div> : null}
      <button type="submit" className="btn-primary" disabled={!value || busy || !target.data || blocked}>
        <Check size={13} /> Save to {computer}
      </button>
    </form>
  );
}

/**
 * A tab on the person's computer waits for them to sign in (B11), or to pass a human check there. The
 * saved login there, signing in on the computer itself, a login typed here, or the code the site asks
 * for: encrypted in this browser for that computer (lib/node-login.ts), filled into the page by the
 * computer. Nothing typed is kept in this page after sending.
 */
function LoginForm({ card, nodeUrl, onDone }: { card: NodeApprovalCard; nodeUrl: string | null; onDone: () => void }) {
  const toast = useToast();
  const [typing, setTyping] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [save, setSave] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [shown, setShown] = useState(false);
  const target = useQuery({ queryKey: ["node-login", card.id], queryFn: () => api.nodeLoginTarget(card.id), retry: false, staleTime: 30_000 });
  const fingerprint = useQuery({ queryKey: ["node-login-key", card.id, target.data?.route.mode === "sealed" ? target.data.route.sealKey.kid : null], queryFn: () => loginFingerprint(target.data!), enabled: Boolean(target.data) });
  const computer = target.data?.computer.name ?? card.data.computer ?? "your computer";
  const site = card.data.origin ?? target.data?.origin ?? "the site";
  const check = card.data.purpose === "human_check";
  const asksCode = card.data.status === "needs_code";
  const send = (action: string, answer: Parameters<typeof api.answerNodeLogin>[1] | Promise<Parameters<typeof api.answerNodeLogin>[1]>) => {
    setBusy(action);
    setMessage(null);
    Promise.resolve(answer)
      .then((body) => api.answerNodeLogin(card.id, body))
      .then((done) => {
        if (done.result.status === "signed_in" || done.result.status === "passed") {
          setPassword("");
          setCode("");
          toast(`${done.result.status === "passed" ? `Passed the check on ${site}` : `Signed in to ${site}`} on ${computer}. @${card.node?.slug ?? "the node"} goes on.`);
          onDone();
        } else if (done.result.status === "needs_code") {
          // The card comes back asking for the code, with what the site asks.
          setPassword("");
          setCode("");
          setTyping(false);
          onDone();
        } else if (done.result.status === "declined") {
          onDone();
        } else if (done.result.status === "shown") {
          setShown(true);
          setMessage({ tone: "ok", text: `It is open on ${computer}. Sign in there, then press I'm done.` });
        } else {
          setPassword("");
          setCode("");
          setMessage({ tone: "error", text: done.message.data.error ?? done.result.message ?? "Still not signed in." });
        }
      })
      .catch((failure: Error) => setMessage({ tone: "error", text: failure.message }))
      .finally(() => setBusy(null));
  };
  const open = nodeUrl ? `${nodeUrl}/r/${card.roomId}#m-${card.id}` : null;
  return (
    <div className="mt-3 space-y-2">
      {asksCode ? (
        <form
          className="space-y-2"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            if (!target.data || !code) return;
            send("code", codeAnswer(target.data, card, code, window.location.origin));
          }}
        >
          <div className="text-[13px]">{card.data.codeHint ?? `${site} asks for a code.`}</div>
          <input value={code} onChange={(event) => setCode(event.target.value.replace(/\s/g, ""))} inputMode="numeric" autoComplete="one-time-code" aria-label={`Code for ${site}`} placeholder="Code" className="field w-full font-mono" disabled={Boolean(busy)} />
          <button type="submit" className="btn-primary" disabled={!code || Boolean(busy) || target.data?.route.mode !== "sealed"}>
            <Check size={13} /> Send the code to {computer}
          </button>
        </form>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {card.data.saved && !check && !asksCode ? (
          <button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={() => send("saved", { action: "saved" })}>
            <KeyRound size={13} /> Use saved login
          </button>
        ) : null}
        {card.data.display ? (
          <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => send("local", { action: "local" })}>
            <Monitor size={13} /> {check ? `Open it on ${computer}` : `Sign in on ${computer}`}
          </button>
        ) : null}
        {card.data.display || shown ? (
          <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => send("done", { action: "done" })}>
            <Check size={13} /> I&apos;m done
          </button>
        ) : null}
        {check || asksCode ? null : (
          <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => setTyping((value) => !value)} aria-expanded={typing}>
            <LogIn size={13} /> Type it here
          </button>
        )}
        {open && card.data.takeover ? (
          <NodeLink className="btn" url={open}>
            Open the browser in Node
          </NodeLink>
        ) : null}
      </div>
      {!card.data.display ? <div className="text-[12px] text-muted">{computer} has no screen to {check ? "show the check on" : "sign in on"}{card.data.takeover ? "; open the browser in Node to use it from here." : "."}</div> : null}
      {typing && !check && !asksCode ? (
        <form
          className="space-y-2"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            if (!target.data || !password) return;
            send("typed", typedLoginAnswer(target.data, card, { username, password, code, save }, window.location.origin));
          }}
        >
          <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="off" spellCheck={false} aria-label={`User name or email for ${site}`} placeholder="User name or email" className="field w-full" disabled={Boolean(busy)} />
          <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" spellCheck={false} aria-label={`Password for ${site}`} placeholder="Password" className="field w-full font-mono" disabled={Boolean(busy)} />
          <input value={code} onChange={(event) => setCode(event.target.value.replace(/\s/g, ""))} inputMode="numeric" autoComplete="one-time-code" aria-label="One-time code (optional)" placeholder="One-time code (optional)" className="field w-full font-mono" disabled={Boolean(busy)} />
          <label className="flex items-center gap-2 text-[12px]">
            <input type="checkbox" checked={save} onChange={(event) => setSave(event.target.checked)} disabled={Boolean(busy)} /> Save on {computer} for next time
          </label>
          <div className="text-[12px] text-muted" data-login-route={target.data?.route.mode ?? "loading"}>
            {target.data ? loginRouteText(target.data, fingerprint.data ?? null) : target.error ? (target.error as Error).message : "Checking how this goes to the computer…"} {computer} fills the page itself; the node and its models never see it.
          </div>
          <button type="submit" className="btn-primary" disabled={!password || Boolean(busy) || target.data?.route.mode !== "sealed"}>
            <LogIn size={13} /> Sign in on {computer}
          </button>
        </form>
      ) : null}
      {busy ? <div className="text-[12px] text-muted">Working on {computer}…</div> : null}
      {message ? <div className={`text-[12px] ${message.tone === "error" ? "text-danger" : "text-muted"}`}>{message.text}</div> : null}
    </div>
  );
}

/**
 * What waits for the person in their Ensemble Node chats, from the moment it is asked (`GET /api/node/approvals`). Ensemble on
 * a computer has no Node, so a refusal there is an empty list.
 */
export function useNodeApprovals() {
  // Cards answered or closed in the chat leave here too: the live stream's `approval` says so, and this poll is the fallback.
  return useQuery({ queryKey: ["node-approvals"], queryFn: api.nodeApprovals, retry: false, staleTime: 15_000, refetchInterval: 30_000, refetchOnWindowFocus: true });
}

type ApprovalList = { approvals: NodeApprovalCard[]; nodeUrl: string | null };

/** A secret's save older than this is stuck and can be answered again (hub-api node/node-secrets.ts `SAVE_STALE_MS`). */
const SAVE_STALE_MS = 30_000;

/**
 * Settles a card with one of its two answers. It leaves at once. Refused because it is no longer waiting (409: answered
 * elsewhere, or its asker left), it stays gone with the server's reason, and the list is read again. What it asked for
 * failed: the card comes back waiting, with its error, and a notice says so.
 */
function useSettle(card: NodeApprovalCard) {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (decision: "approve" | "discard") => api.settleNodeApproval(card.id, decision),
    onSuccess: (result) => {
      const data = result?.message?.data;
      if (data?.status === "pending") toast(data.error ? `That did not go through: ${data.error}` : "That did not go through. The card is back.", { tone: "error" });
    },
    onMutate: async () => {
      await client.cancelQueries({ queryKey: ["node-approvals"] });
      const previous = client.getQueryData<ApprovalList>(["node-approvals"]);
      if (previous) client.setQueryData(["node-approvals"], { ...previous, approvals: previous.approvals.filter((row) => row.id !== card.id) });
      return { previous };
    },
    onError: (error, _decision, context) => {
      if (error instanceof ApiError && error.status === 409) return toast(error.message || "This was already answered elsewhere.");
      if (context?.previous) client.setQueryData(["node-approvals"], context.previous);
      toast((error as Error).message, { tone: "error" });
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["node-approvals"] });
      void client.invalidateQueries({ queryKey: ["shell"] });
    },
  });
}

/** A card a node's run raised for its agent: a sign-in (answered here) or captures to check (sent or discarded here). */
function SessionCard({ card, nodeUrl }: { card: NodeApprovalCard; nodeUrl: string | null }) {
  const client = useQueryClient();
  const settle = useSettle(card);
  const open = cardUrl(card, nodeUrl);
  const login = card.data.type === "login";
  return (
    <div className="review-card items-start" data-testid="node-session-card" data-motion-slot="needs.waiting" data-state="waiting">
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="block text-[12px] uppercase tracking-[0.04em] text-muted">{card.origin?.task?.title ?? "Agent session"}</span>
            <span className="block text-[15px] font-medium">
              {asker(card)} {wants(card)}
            </span>
            {card.origin ? (
              <SessionLine origin={{ ...card.origin, node: card.origin.node ? { ...card.origin.node, url: null } : null }} />
            ) : (
              <span className="mt-0.5 block text-[12px] text-muted">via @{card.node?.slug ?? "node"}{card.room ? ` in ${card.room.title}` : ""}</span>
            )}
            <span className="mt-0.5 block text-[12px] text-muted">{relative(card.createdAt)}</span>
          </span>
          {open ? (
            <NodeLink className="btn shrink-0" url={open} label={`Open in Node: ${asker(card)} ${wants(card)}`}>
              Open in Node
            </NodeLink>
          ) : null}
        </div>
        <pre className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap rounded-md border border-line bg-raised p-3 text-[13px] leading-5">{card.body}</pre>
        {card.data.error ? <div className="mt-2 text-[12px] text-danger">{card.data.error}</div> : null}
        {login ? (
          <LoginForm
            card={card}
            nodeUrl={nodeUrl}
            onDone={() => {
              void client.invalidateQueries({ queryKey: ["node-approvals"] });
              void client.invalidateQueries({ queryKey: ["shell"] });
            }}
          />
        ) : null}
        <div className="mt-3 flex items-center gap-2">
          {login ? null : (
            <button type="button" className="btn-primary" onClick={() => settle.mutate("approve")} disabled={settle.isPending}>
              <Check size={13} /> Send
            </button>
          )}
          <button type="button" className="btn-ghost" onClick={() => settle.mutate("discard")} disabled={settle.isPending}>
            <X size={13} /> {login ? "Not now" : "Discard"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** A tool's name as a label: `hub_create_tasks` reads "Create tasks". */
const toolLabel = (name: string): string => {
  const words = name.replace(/^(hub|node)_/, "").replace(/[_-]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : name;
};

/** What a card asks for, under its title: the calls it holds, or its text (a draft, a proposal, a session's work). */
function CardBody({ card }: { card: NodeApprovalCard }) {
  const calls = Array.isArray(card.data.calls) ? card.data.calls : [];
  if (card.data.type === "tools" && calls.length) {
    return (
      <ul className="mt-3 space-y-1.5" data-testid="held-calls">
        {calls.map((call) => (
          <li key={call.callId} className="rounded-md border border-line bg-raised px-3 py-2 text-[13px] leading-5">
            <span className="block text-[12px] font-medium text-muted">{toolLabel(call.name)}</span>
            <span className="whitespace-pre-wrap break-words">{call.summary}</span>
          </li>
        ))}
      </ul>
    );
  }
  const body = card.data.type === "session" ? card.body.replace(/^@\S+ wants to /, "") : card.data.type === "secret" ? `${card.data.name ?? "Secret"}: ${card.body}` : card.body;
  return body.trim() ? <pre className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap rounded-md border border-line bg-raised p-3 text-[13px] leading-5">{body}</pre> : null;
}

/**
 * A node's own card, in Ensemble Node's words: one with two answers (held writes, a post, work on the computer, a new
 * node or crew, a crew member, a plan's decision, sharing with a room) is answered here in one press with
 * `POST /api/node/approvals/:id`; a secret with its value, sealed in this browser for the computer (`SecretForm`), or
 * declined; any other (a sign-in, a command as administrator, captures, a request from a room, a drafted request)
 * opens its chat, where it is answered.
 */
function OwnCard({ card, nodeUrl }: { card: NodeApprovalCard; nodeUrl: string | null }) {
  const client = useQueryClient();
  const settle = useSettle(card);
  const handle = card.node?.slug ?? "node";
  const words = nodeCardWords(card.data, handle, card.room?.title ?? "this chat");
  const secret = card.data.type === "secret";
  // Saved from the chat or a phone, its computer is saving it: nothing to answer. A save older than half a minute is
  // stuck (the server lost it) and is offered again, as in Ensemble Node (its components/secret-box.tsx); the server
  // lists a saving secret only then.
  const saving = secret && card.data.status === "saving" && !(card.data.savingAt && Date.now() - Date.parse(card.data.savingAt) > SAVE_STALE_MS);
  const [sending, setSending] = useState(false);
  const inPlace = answeredInPlace(card.data);
  const open = cardUrl(card, nodeUrl);
  const label = `Open in chat: ${words.title}`;
  return (
    <div className="review-card items-start" data-testid={secret ? "node-card-secret" : inPlace ? "node-card" : "node-card-chat"} data-motion-slot="needs.waiting" data-state="waiting">
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-[12px] uppercase tracking-[0.04em] text-muted">
            {card.node?.name ?? `@${handle}`}
            {card.room ? ` · ${card.room.title}` : ""}
          </span>
          <span className="block text-[15px] font-medium">{words.title}</span>
          <span className="mt-0.5 block text-[12px] text-muted">{relative(card.createdAt)}</span>
        </span>
        {inPlace || secret ? (
          <NodeLink className="btn shrink-0" url={open} label={label}>
            Open in chat
          </NodeLink>
        ) : null}
      </div>
      <CardBody card={card} />
      {card.data.error ? <div className="mt-2 text-[12px] text-danger">{card.data.error}</div> : null}
      {saving ? (
        <div className="mt-3 text-[12px] text-muted" role="status" data-testid="secret-saving">
          Saving on {card.data.computer ?? "your computer"}…
        </div>
      ) : secret ? (
        <>
          <SecretForm
            card={card}
            onBusy={setSending}
            onDone={() => {
              void client.invalidateQueries({ queryKey: ["node-approvals"] });
              void client.invalidateQueries({ queryKey: ["shell"] });
            }}
          />
          <div className="mt-2 flex items-center gap-2">
            <button type="button" className="btn-ghost" onClick={() => settle.mutate("discard")} disabled={settle.isPending || sending}>
              <X size={13} aria-hidden /> {words.discard}
            </button>
          </div>
        </>
      ) : inPlace ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className="btn-primary" onClick={() => settle.mutate("approve")} disabled={settle.isPending}>
            <Check size={13} aria-hidden /> {words.approve}
          </button>
          <button type="button" className="btn-ghost" onClick={() => settle.mutate("discard")} disabled={settle.isPending}>
            <X size={13} aria-hidden /> {words.discard}
          </button>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <NodeLink className="btn-primary" url={open} label={label}>
            Open in chat
          </NodeLink>
          <span className="text-[12px] text-muted">Answer it in its chat.</span>
        </div>
      )}
    </div>
  );
}

function NodeCard({ card, nodeUrl }: { card: NodeApprovalCard; nodeUrl: string | null }) {
  return sessionCard(card) ? <SessionCard card={card} nodeUrl={nodeUrl} /> : <OwnCard card={card} nodeUrl={nodeUrl} />;
}

/**
 * Everything a node waits on the person for, oldest first: its questions about the computer (requests from
 * `GET /api/decisions?surface=hub`) and its cards (`GET /api/node/approvals`).
 */
export function NodeRequests({ asks = [], cards, nodeUrl }: { asks?: AgentDecisionRecord[]; cards: NodeApprovalCard[]; nodeUrl: string | null }) {
  const rows = [
    ...asks.map((decision) => ({ key: `ask:${decision.id}`, at: Date.parse(decision.requestedAt), view: <ComputerAskCard decision={decision} /> })),
    ...cards.map((card) => ({ key: `card:${card.id}`, at: Date.parse(card.createdAt), view: <NodeCard card={card} nodeUrl={nodeUrl} /> })),
  ].sort((a, b) => (a.at || 0) - (b.at || 0));
  const focus = useKeepFocus(rows.map((row) => row.key).join(" "));
  return (
    <div className="space-y-3" ref={focus.ref} onFocusCapture={focus.onFocusCapture}>
      {rows.map((row) => (
        <div key={row.key} data-focus-row tabIndex={-1} className="rounded-[11px]">
          {row.view}
        </div>
      ))}
    </div>
  );
}
