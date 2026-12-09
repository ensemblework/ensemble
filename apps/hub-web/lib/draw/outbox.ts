import { wins, type StoredElement, type Versioned } from "@ensemble/drawing";

/**
 * Drawing changes not yet confirmed by the server, kept on this device so a closed or discarded tab
 * (iPad Safari drops background tabs) loses nothing. One entry per scope (account and space), page and
 * element, holding the newest copy. IndexedDB, because a page's unsent strokes outgrow sessionStorage
 * and must outlive the tab.
 */

export const OUTBOX_DB = "ensemble-draw";
const STORE = "elements";
/** An entry older than this is no longer replayed: it is offered as a download, then dropped. */
export const OUTBOX_MAX_AGE_MS = 30 * 86_400_000;

export type OutboxEntry = { scope: string; pageId: string; id: string; element: StoredElement; savedAt: number };

export interface Outbox {
  /** Adds elements, keeping per id the copy that wins the merge. */
  put(scope: string, pageId: string, elements: readonly StoredElement[], now?: number): Promise<void>;
  list(scope: string, pageId: string): Promise<OutboxEntry[]>;
  /** Removes entries that still hold exactly these versions; an edit made since stays. */
  settle(scope: string, pageId: string, done: readonly Versioned[]): Promise<void>;
  /** Pages of a scope with entries waiting, for signing out. */
  pages(scope: string): Promise<Array<{ pageId: string; count: number }>>;
  clear(scope: string, pageId?: string): Promise<void>;
}

function same(a: Versioned, b: Versioned): boolean {
  return a.version === b.version && a.versionNonce === b.versionNonce;
}

/** The outbox in memory: tests, and the fallback when IndexedDB is missing (then nothing outlives the tab). */
export function memoryOutbox(): Outbox {
  const rows = new Map<string, OutboxEntry>();
  const key = (scope: string, pageId: string, id: string) => JSON.stringify([scope, pageId, id]);
  return {
    async put(scope, pageId, elements, now = Date.now()) {
      for (const element of elements) {
        const at = key(scope, pageId, element.id);
        const current = rows.get(at);
        if (!current || wins(element, current.element)) rows.set(at, { scope, pageId, id: element.id, element, savedAt: now });
      }
    },
    async list(scope, pageId) {
      return [...rows.values()].filter((row) => row.scope === scope && row.pageId === pageId);
    },
    async settle(scope, pageId, done) {
      for (const item of done) {
        const at = key(scope, pageId, item.id);
        const current = rows.get(at);
        if (current && same(current.element, item)) rows.delete(at);
      }
    },
    async pages(scope) {
      const counts = new Map<string, number>();
      for (const row of rows.values()) if (row.scope === scope) counts.set(row.pageId, (counts.get(row.pageId) ?? 0) + 1);
      return [...counts].map(([pageId, count]) => ({ pageId, count }));
    },
    async clear(scope, pageId) {
      for (const [at, row] of rows) if (row.scope === scope && (!pageId || row.pageId === pageId)) rows.delete(at);
    },
  };
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function finished(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new Error("The drawing outbox write was stopped."));
  });
}

function indexedDbOutbox(db: IDBDatabase): Outbox {
  const tx = (mode: IDBTransactionMode) => db.transaction(STORE, mode);
  return {
    async put(scope, pageId, elements, now = Date.now()) {
      const transaction = tx("readwrite");
      const store = transaction.objectStore(STORE);
      for (const element of elements) {
        const request = store.get([scope, pageId, element.id]);
        request.onsuccess = () => {
          const current = request.result as OutboxEntry | undefined;
          if (!current || wins(element, current.element)) store.put({ scope, pageId, id: element.id, element, savedAt: now } satisfies OutboxEntry);
        };
      }
      await finished(transaction);
    },
    async list(scope, pageId) {
      return (await done(tx("readonly").objectStore(STORE).index("page").getAll([scope, pageId]))) as OutboxEntry[];
    },
    async settle(scope, pageId, items) {
      const transaction = tx("readwrite");
      const store = transaction.objectStore(STORE);
      for (const item of items) {
        const request = store.get([scope, pageId, item.id]);
        request.onsuccess = () => {
          const current = request.result as OutboxEntry | undefined;
          if (current && same(current.element, item)) store.delete([scope, pageId, item.id]);
        };
      }
      await finished(transaction);
    },
    async pages(scope) {
      const rows = (await done(tx("readonly").objectStore(STORE).index("scope").getAll(scope))) as OutboxEntry[];
      const counts = new Map<string, number>();
      for (const row of rows) counts.set(row.pageId, (counts.get(row.pageId) ?? 0) + 1);
      return [...counts].map(([pageId, count]) => ({ pageId, count }));
    },
    async clear(scope, pageId) {
      const transaction = tx("readwrite");
      const store = transaction.objectStore(STORE);
      const request = pageId ? store.index("page").getAllKeys([scope, pageId]) : store.index("scope").getAllKeys(scope);
      request.onsuccess = () => {
        for (const key of request.result) store.delete(key);
      };
      await finished(transaction);
    },
  };
}

let opening: Promise<Outbox | null> | null = null;

/** This browser's outbox, or null when IndexedDB cannot be opened (private modes, storage full or blocked). */
export function openOutbox(): Promise<Outbox | null> {
  if (opening) return opening;
  opening = new Promise<Outbox | null>((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(OUTBOX_DB, 1);
    } catch {
      return resolve(null);
    }
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: ["scope", "pageId", "id"] });
      store.createIndex("page", ["scope", "pageId"]);
      store.createIndex("scope", "scope");
    };
    request.onsuccess = () => resolve(indexedDbOutbox(request.result));
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return opening;
}
