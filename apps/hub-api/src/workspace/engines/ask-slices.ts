/**
 * `ask_person` for agents that stop waiting for an MCP tool call long before the person answers
 * (Cursor's agent and the ACP agents: their `session/new` mcpServers carries no timeout, so their own
 * short one applies, docs/30 §1 step 4). The call answers within the agent's time limit (`sliceMs`),
 * and while nobody has answered it tells the agent the question is still open and to call
 * `ask_person` again with `waiting_for`, which waits on the same card. The card stays on Needs me
 * across those calls, so the decide timer (workspace/ask-timers.ts) runs out as it does for Claude Code.
 * An agent that does not come back within `HOLD_MS` gets its card withdrawn, as one that hangs up does.
 */
import type { JobContext } from "../tools.js";
import { answerOf, placeQuestion, untilDecided, withdrawAsk, type AskAnswer, type AskInput } from "../tools.js";

/** How long a card stays open between two calls of the agent before it is withdrawn: the agent gave up on it. */
export const HOLD_MS = 3 * 60_000;
/** The hold in force (tests shorten it). */
export const hold = { ms: HOLD_MS };

/** The time limit Ensemble keeps under for each agent whose MCP calls have one of their own (`ENSEMBLE_ASK_SLICE_MS`). */
export const ASK_SLICE_MS: Readonly<Record<string, number>> = {
  // Gemini CLI's MCP request timeout is 10 minutes unless a server sets its own.
  "gemini-cli": 9 * 60_000,
  // The others document none for a server from ACP: under the 60 s request timeout of the MCP SDKs.
  cursor: 45_000,
  opencode: 45_000,
  "grok-cli": 45_000,
  antigravity: 45_000,
  "mistral-vibe": 45_000,
  "qwen-code": 45_000,
  "kimi-code": 45_000,
};

/** The shortest and longest slice a run's server may ask for (routes/engine.ts). */
export const SLICE_BOUNDS = { min: 5_000, max: 23 * 3600_000 } as const;

export type SlicedAnswer = AskAnswer | { decision: "waiting"; waitingFor: string };

type Held = {
  ctx: JobContext;
  title: string;
  options: string[];
  /** Aborts when the card is given up: the hold ran out, or the agent hung up mid-call. */
  gone: AbortController;
  /** The card as it stands once decided or given up; spans every call, so the run stays waiting for the person. */
  settled: Promise<Awaited<ReturnType<typeof untilDecided>>>;
  hold?: ReturnType<typeof setTimeout>;
  /** A call is waiting on it now. */
  busy: boolean;
};

const held = new Map<string, Held>();

/** Cards held for a later call, for tests. */
export function heldCount(): number {
  return held.size;
}

/** A new question: on Needs me now, answered within `sliceMs` or held for the agent's next call. */
export async function askInSlices(ctx: JobContext, input: AskInput, sliceMs: number, withdrawn?: AbortSignal): Promise<SlicedAnswer> {
  if (withdrawn?.aborted) return { decision: "expired", answer: null };
  const row = await placeQuestion(ctx, input);
  const gone = new AbortController();
  const entry: Held = { ctx, title: input.title, options: input.options ?? [], gone, busy: false, settled: Promise.resolve(null) };
  entry.settled = ctx.waitForPerson(() => untilDecided(ctx, row.id, gone.signal));
  held.set(row.id, entry);
  return slice(row.id, entry, sliceMs, withdrawn);
}

/** The agent's next call for a question it asked: the answer once there is one, or the same card still open. */
export async function resumeAsk(ctx: JobContext, id: string, sliceMs: number, withdrawn?: AbortSignal): Promise<SlicedAnswer | { decision: "unknown" }> {
  const entry = held.get(id);
  if (!entry || entry.ctx.job.id !== ctx.job.id || entry.busy) return { decision: "unknown" };
  if (entry.hold) clearTimeout(entry.hold);
  entry.hold = undefined;
  return slice(id, entry, sliceMs, withdrawn);
}

async function slice(id: string, entry: Held, sliceMs: number, withdrawn?: AbortSignal): Promise<SlicedAnswer> {
  const { ctx } = entry;
  entry.busy = true;
  const hangUp = () => entry.gone.abort();
  withdrawn?.addEventListener("abort", hangUp, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const decided = await Promise.race([entry.settled.then((row) => ({ row })), new Promise<null>((done) => (timer = setTimeout(() => done(null), sliceMs)))]);
    if (decided === null && !entry.gone.signal.aborted && !ctx.signal.aborted) {
      // Still open: kept for the agent's next call, withdrawn if it does not come back.
      entry.hold = setTimeout(() => {
        entry.gone.abort();
        void finish(id, entry);
      }, hold.ms);
      entry.hold.unref?.();
      void entry.settled.then(() => finish(id, entry));
      return { decision: "waiting", waitingFor: id };
    }
    const row = decided?.row ?? (await entry.settled);
    held.delete(id);
    if (entry.hold) clearTimeout(entry.hold);
    if (ctx.signal.aborted) {
      await withdrawAsk(ctx, id);
      throw new DOMException("Stopped", "AbortError");
    }
    if (entry.gone.signal.aborted && row?.status !== "decided") {
      await withdrawAsk(ctx, id);
      return { decision: "expired", answer: null };
    }
    return answerOf(ctx, { title: entry.title, options: entry.options }, row);
  } finally {
    if (timer) clearTimeout(timer);
    withdrawn?.removeEventListener("abort", hangUp);
    entry.busy = false;
  }
}

/** A held card that settles with no call waiting: given up (withdrawn), or decided with nobody to tell (the run's next call hears it). */
async function finish(id: string, entry: Held): Promise<void> {
  if (entry.busy || held.get(id) !== entry) return;
  if (entry.gone.signal.aborted || entry.ctx.signal.aborted) {
    held.delete(id);
    if (entry.hold) clearTimeout(entry.hold);
    await withdrawAsk(entry.ctx, id).catch(() => undefined);
  }
}
