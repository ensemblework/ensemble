/**
 * How many assistant turns Ensemble on the web hands one paired computer at once (docs/25 §4.7). The computer answers
 * at most `COMPUTER_TURNS_AT_ONCE` and refuses more (remote/assistant.ts); the web keeps the rest waiting and hands each
 * over as one of that computer's turns ends (subscriptions/relay.ts `runOnComputer`), so the person never gets an error
 * asking them to send their message again. Conversation turns waiting for a computer go before work turns (a plan
 * step's, `TurnPriority`), first come first served within each. Pure.
 */

/** Which turns a computer takes first: a conversation's (someone waits for the reply) before a plan step's work. */
export type TurnPriority = "talk" | "work";

/** Turns one computer answers at once (remote/assistant.ts refuses one more). */
export const COMPUTER_TURNS_AT_ONCE = 3;

/** What a waiting turn's status line says (a node's step card and its chat show it too, node/brain.ts). */
export function waitingLine(computer: string): string {
  return `Waiting for ${computer} to finish another message; this one starts when it does.`;
}

/** Whether a status line is a turn's wait for its computer. */
export function isWaitingLine(text: string): boolean {
  return /^Waiting for .+ to finish another message; this one starts when it does\.$/.test(text);
}

/** A turn that waited its longest for its computer and never started. */
export class SlotTimeout extends Error {
  constructor() {
    super("No turn of this computer ended in time.");
  }
}

/** The computer's refusal of one turn too many: a newer computer says `busy`; an older one only says it in words. */
export function busyRefusal(problem: string | undefined, message: string | undefined): boolean {
  return problem === "busy" || /\bis already answering \d+ assistant messages\b/i.test(message ?? "");
}

type Waiting = { grant: () => void; priority: TurnPriority };

/** The turns each computer runs now, and those waiting for one to end: conversations first, then first come first served. */
export class TurnSlots {
  private readonly held = new Map<string, number>();
  private readonly queue = new Map<string, Waiting[]>();

  constructor(private readonly limit: number) {}

  /**
   * A slot on `key`'s computer: at once while it runs fewer than its limit and nobody waits, else when one frees
   * (`onWait` is called once, as it starts waiting), behind the turns of its `priority` and before work turns when it is
   * a conversation's. Resolves with its release (calling it twice frees one slot); rejects with an AbortError when
   * `signal` stops it, or `SlotTimeout` past `deadline`.
   */
  take(key: string, signal: AbortSignal | undefined, deadline: number, onWait?: () => void, priority: TurnPriority = "talk"): Promise<() => void> {
    return new Promise((resolve, reject) => {
      const grant = () => {
        this.held.set(key, (this.held.get(key) ?? 0) + 1);
        let released = false;
        resolve(() => {
          if (released) return;
          released = true;
          this.release(key);
        });
      };
      if ((this.held.get(key) ?? 0) < this.limit && !this.queue.get(key)?.length) return grant();
      if (signal?.aborted) return reject(new DOMException("Stopped", "AbortError"));
      const list = this.queue.get(key) ?? [];
      this.queue.set(key, list);
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        const at = list.indexOf(entry);
        if (at >= 0) list.splice(at, 1);
        if (!list.length) this.queue.delete(key);
      };
      const entry: Waiting = {
        priority,
        grant: () => {
          cleanup();
          grant();
        },
      };
      const onAbort = () => {
        cleanup();
        reject(new DOMException("Stopped", "AbortError"));
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new SlotTimeout());
      }, Math.max(0, deadline - Date.now()));
      timer.unref?.();
      signal?.addEventListener("abort", onAbort, { once: true });
      // A conversation's turn goes behind the conversations already waiting, before any work turn.
      const behind = priority === "talk" ? list.findIndex((row) => row.priority === "work") : -1;
      if (behind >= 0) list.splice(behind, 0, entry);
      else list.push(entry);
      onWait?.();
    });
  }

  /** Turns `key`'s computer runs now. */
  running(key: string): number {
    return this.held.get(key) ?? 0;
  }

  /** Turns waiting for one of them to end. */
  waiting(key: string): number {
    return this.queue.get(key)?.length ?? 0;
  }

  private release(key: string): void {
    const left = (this.held.get(key) ?? 1) - 1;
    if (left > 0) this.held.set(key, left);
    else this.held.delete(key);
    this.queue.get(key)?.[0]?.grant();
  }
}
