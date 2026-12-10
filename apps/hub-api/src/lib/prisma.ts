import { PrismaClient } from "@prisma/client";
import { closedDatabase, desktopAdapter } from "./desktop-db.js";

type CommitWork = (db: PrismaClient) => Promise<void> | void;

/** Work for after a transaction commits, by the transaction's client (`afterCommit`). */
const committing = new WeakMap<object, CommitWork[]>();

const adapter = desktopAdapter();
export const prisma = withCommitWork(adapter ? new PrismaClient({ adapter }) : withoutAdapter());

/** Hosted: Prisma's own Postgres driver. Only the Rust-free client (P2038) refuses to be built without an adapter. */
function withoutAdapter(): PrismaClient {
  try {
    return new PrismaClient();
  } catch (error) {
    if ((error as { errorCode?: string }).errorCode !== "P2038") throw error;
    return new PrismaClient({ adapter: closedDatabase });
  }
}

/**
 * Runs `work` once the transaction that `db` belongs to has committed, and never when it rolls back: a notice to
 * readers that something changed (`drawing.changed`) goes out only when they can read the change. Outside a
 * transaction (`db` is the client itself) the work runs at once. Work that fails is left at that: the commit stands.
 */
export function afterCommit(db: unknown, work: CommitWork): void {
  const queue = committing.get(db as object);
  if (queue) queue.push(work);
  else void Promise.resolve(work(isClient(db) ? db : prisma)).catch(() => undefined);
}

function isClient(db: unknown): db is PrismaClient {
  return Boolean(db) && typeof (db as { $transaction?: unknown }).$transaction === "function";
}

/**
 * Interactive transactions keep their `afterCommit` work and run it, in order, once they have committed. Prisma's
 * `$transaction` is one function for the client and every `$extends` of it, told apart by `this`: it is called
 * with the same `this`, so an extended client's transaction keeps its extensions.
 */
function withCommitWork(client: PrismaClient): PrismaClient {
  const run = client.$transaction as (this: unknown, arg: unknown, options?: unknown) => Promise<unknown>;
  const transaction = function (this: unknown, arg: unknown, options?: unknown) {
    const self = this ?? client;
    if (typeof arg !== "function") return run.call(self, arg, options);
    const queue: CommitWork[] = [];
    return run.call(self, (tx: object) => {
      committing.set(tx, queue);
      return (arg as (tx: object) => unknown)(tx);
    }, options).then(async (value) => {
      for (const work of queue) await Promise.resolve().then(() => work(client)).catch(() => undefined);
      return value;
    });
  };
  client.$transaction = transaction as PrismaClient["$transaction"];
  return client;
}
