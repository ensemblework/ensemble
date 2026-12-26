import { type Prisma, PrismaClient } from "@prisma/client";
import { closedDatabase, desktopAdapter } from "./desktop-db.js";
import { transactionWork, withLiveWrites } from "./live-writes.js";

type CommitWork = (db: PrismaClient) => Promise<void> | void;

/** Work for after a transaction commits, by the transaction's client (`afterCommit`). */
const committing = new WeakMap<object, CommitWork[]>();

const adapter = desktopAdapter();
/** Writes also tell open screens what changed (lib/live-writes.ts), after their transaction commits. */
export const prisma = withLiveWrites(withCommitWork(adapter ? new PrismaClient({ adapter }) : withoutAdapter()));

/** Hosted: Prisma's own Postgres driver. Only the Rust-free client (P2038) refuses to be built without an adapter. */
function withoutAdapter(): PrismaClient {
  try {
    return new PrismaClient();
  } catch (error) {
    if ((error as { errorCode?: string }).errorCode !== "P2038") throw error;
    return new PrismaClient({ adapter: closedDatabase });
  }
}

const failed = (error: unknown) => console.warn("After-commit work failed:", error);

/**
 * Runs `work` once the transaction that `db` belongs to has committed, and never when it rolls back: a notice to
 * readers that something changed (`drawing.changed`) goes out only when they can read the change. Outside a
 * transaction (`db` is the client itself) the work runs at once. Work that fails is logged and left at that: the
 * commit stands. A transaction the shared client did not open (another `new PrismaClient`, a client that does not
 * share this one's `$transaction`), or one already over, cannot hold the work: it runs now, possibly before a
 * commit, with a warning (an error in tests, where it means a write path is not covered).
 */
export function afterCommit(db: PrismaClient | Prisma.TransactionClient, work: CommitWork): void {
  const queue = committing.get(db);
  if (queue) {
    queue.push(work);
    return;
  }
  if (!isClient(db)) {
    const message = "afterCommit was given a transaction the shared client did not open, or one already over: its work runs now, before any commit.";
    if (process.env.NODE_ENV === "test") throw new Error(message);
    console.warn(message);
  }
  void Promise.resolve()
    .then(() => work(isClient(db) ? db : prisma))
    .catch(failed);
}

function isClient(db: unknown): db is PrismaClient {
  return Boolean(db) && typeof (db as { $transaction?: unknown }).$transaction === "function";
}

/**
 * Interactive transactions keep their `afterCommit` work and run it, in order, once they have committed. Prisma's
 * `$transaction` is one function for the client and every `$extends` of it, told apart by `this`: it is called
 * with the same `this`, so an extended client's transaction keeps its extensions, and the work gets that client.
 *
 * Order: the work runs before the transaction's promise settles for its caller, so the `drawing.changed` notices
 * a record's write queues (lost ink found again) go out before anything the caller does after its own
 * `await $transaction(...)` (an ink write's `after()`). Once the transaction is over its queue goes, so work
 * queued later warns rather than waits for a commit that has passed.
 */
function withCommitWork(client: PrismaClient): PrismaClient {
  const run = client.$transaction as (this: unknown, arg: unknown, options?: unknown) => Promise<unknown>;
  const transaction = function (this: unknown, arg: unknown, options?: unknown) {
    const self = (this ?? client) as PrismaClient;
    if (typeof arg !== "function") return run.call(self, arg, options);
    const queue: CommitWork[] = [];
    const live: Array<() => void> = [];
    let opened: object | null = null;
    const over = () => {
      if (opened) committing.delete(opened);
    };
    return run
      .call(self, (tx: object) => {
        opened = tx;
        committing.set(tx, queue);
        // Writes inside tell screens once this commits (lib/live-writes.ts); a rollback drops what they queued.
        return transactionWork.run(live, () => (arg as (tx: object) => unknown)(tx));
      }, options)
      .then(
        async (value) => {
          over();
          for (const work of queue) await Promise.resolve().then(() => work(self)).catch(failed);
          for (const work of live) work();
          return value;
        },
        (error: unknown) => {
          over();
          throw error;
        },
      );
  };
  client.$transaction = transaction as PrismaClient["$transaction"];
  return client;
}
