/**
 * The error the HTTP layer shows to the engineer.
 * Kept in its own module so model errors can extend it without importing the runtime client
 * (that client loads the in-process model adapters, which load these errors).
 */
export class RuntimeError extends Error {
  /** The message is written for the engineer, so the error handler shows it. */
  readonly expose = true;
  constructor(
    message: string,
    public readonly statusCode = 502,
    /** True when hosted hub-api could not reach the Python runtime at all. */
    public readonly unreachable = false,
    /** What failed, for code that decides whether to retry: rate_limit, unavailable, auth, quota… */
    public readonly kind: string | null = null,
  ) {
    super(message);
  }
}

/** `kind` of a turn whose agent on the owner's computer exited with nothing said, or was killed (subscriptions/agents.ts `exited`). */
export const AGENT_EXIT = "agent_exit";

/** `kind` of a turn whose agent runs on the person's paired computer while none is online, or one that never picked the turn up. */
export const COMPUTER_OFFLINE = "computer_offline";

/** The person's agent runs on their computer, and that computer cannot take the turn now (`computer`: its name). */
export class ComputerOffline extends RuntimeError {
  constructor(
    message: string,
    readonly computer: string,
  ) {
    super(message, 503, false, COMPUTER_OFFLINE);
  }
}
