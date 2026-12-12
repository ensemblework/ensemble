import {
  BATCH_MAX_ELEMENTS,
  dedupeById,
  orderElements,
  sanitizeForSave,
  toExcalidrawFile,
  wins,
  type ExcalidrawFile,
  type Refusal,
  type StoredElement,
  type Versioned,
} from "@ensemble/drawing";
import { ApiError, KEEPALIVE_BYTES } from "../api";
import { noticeIsFor, type DrawApi, type DrawingChangedNotice, type DrawingDocument, type DrawingPageView, type DrawingTarget, type DrawingTargetInfo } from "../api-draw";
import { OUTBOX_MAX_AGE_MS, type Outbox } from "./outbox";

/**
 * The sync of one canvas of ink on a target (a page, project, meeting, diagram, one page of a file, or a
 * whiteboard), shared by the ink layer and the whiteboard: the elements, what this tab changed and has not
 * had confirmed, and the save status. It finds the target's drawing document itself and makes it on the
 * first stroke. Changes go to the outbox first, then to the server about a quarter second later, one request
 * at a time. Other tabs' and people's changes arrive as `drawing.changed` notices and are fetched with
 * `?since=`. Contract: docs/stylus-drawing-feature-plan.md, "Drawings API and sync".
 */

export type SaveStatus = "saving" | "saved" | "device" | "failed" | "off";

export const SAVE_LABELS: Readonly<Record<SaveStatus, string>> = {
  saving: "Saving",
  saved: "Saved",
  device: "Saved on this device",
  failed: "Couldn't save",
  off: "Drawing is turned off in this space",
};

export type SyncSnapshot = {
  loaded: boolean;
  status: SaveStatus;
  /** Why saving stopped or waits, in the server's words. */
  reason: string | null;
  /** Every element known here, tombstones included, in z-order. Lost ink is included: the host hides it. */
  elements: readonly StoredElement[];
  /** The page seq this tab has applied. */
  seq: number;
  document: DrawingDocument | null;
  page: DrawingPageView | null;
  /** The latest refusals, with why: each refused edit of a stored element was reverted, each never-stored element removed. */
  refused: readonly Refusal[];
  /** This device's changes that lost to newer edits made elsewhere. */
  replaced: number;
  /** Changes not confirmed by the server yet. */
  unsent: number;
  /** Changes kept on this device past the outbox's 30 days: offered as a download, no longer sent. */
  stale: readonly StoredElement[];
  /** Saving stopped for good (no access any more, or the drawing was archived or removed). */
  stopped: boolean;
  /** This browser's outbox could not be written: unsent marks would be lost with the tab. */
  outboxFailed: boolean;
};

export type SyncOptions = {
  target: DrawingTarget;
  /** Which page of a file (its source page); 0 for every other target. */
  pageIndex?: number;
  /** A file's page sizes, read when its drawing document is made on the first stroke. */
  pageSizes?: () => Array<{ width: number; height: number }> | undefined;
  /** Account and space: `${accountId}:${spaceId}`. Outbox entries never cross scopes. */
  scope: string;
  api: DrawApi;
  /** Null when this browser cannot keep an outbox; leaving the page then asks first. */
  outbox: Outbox | null;
  clientId?: string;
  /**
   * Elements the canvas must show as given, replacing its copies by id without an undo step: another tab's or
   * person's changes, the server's copy that won, a refused edit's stored copy (older than the canvas's: the edit
   * is reverted), and this tab's own elements after saving cleaned them (a dropped unsafe link). The store has
   * already merged them; the host does not merge again.
   */
  onRemote?: (elements: StoredElement[]) => void;
  /** The page had to be read again whole: replace what is shown with these. */
  onReset?: (elements: StoredElement[]) => void;
  /**
   * Elements that were never stored and can never be: take them off the canvas and say why. A refused change to
   * an element the page already has is not here: it comes back through `onRemote` as the stored copy.
   */
  onRefused?: (refusals: Refusal[]) => void;
  /** Wait after a change before sending, so a stroke's end and the next one go together. */
  sendDelayMs?: number;
  lastInput?: () => "pen" | "pointer" | undefined;
  timers?: { set: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
  now?: () => number;
};

/** Bytes of one write's elements, under the server's 2 MiB with room for the envelope. */
const BATCH_BYTES = 1_900_000;
const RETRY_MS = [1_000, 3_000, 10_000, 30_000];
const PERMANENT = new Set([401, 403, 404, 410]);

function newClientId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sameVersion(a: Versioned | undefined, b: Versioned): boolean {
  return Boolean(a && a.version === b.version && a.versionNonce === b.versionNonce);
}

/** The outbox key of a target's canvas as its screen names it: known before its drawing document exists. */
export function canvasKey(target: DrawingTarget, pageIndex = 0): string {
  return `${target.kind}:${target.id}:${pageIndex}`;
}

/**
 * The outbox keys of a canvas once its stored target is known: the stored kind and id first (where new entries
 * go), then its task's key for a task page. One task page reached as `task` or as `page` finds both.
 */
export function storedCanvasKeys(target: Pick<DrawingTargetInfo, "kind" | "id" | "taskId">, pageIndex = 0): string[] {
  const keys = target.id ? [`${target.kind}:${target.id}:${pageIndex}`] : [];
  if (target.taskId) keys.push(`task:${target.taskId}:${pageIndex}`);
  return keys;
}

export class DrawingSync {
  readonly clientId: string;
  /** The outbox key as the screen names the canvas; `storedKeys` once the target is known. Entries under any are replayed. */
  readonly key: string;
  private storedKeys: string[] = [];
  private readonly elements = new Map<string, StoredElement>();
  /** What this tab changed that the server has not confirmed, newest copy per id. */
  private readonly unsent = new Map<string, StoredElement>();
  /** Versions refused before sending, so a scene passed again does not refuse them twice. */
  private readonly rejected = new Map<string, Versioned>();
  private readonly listeners = new Set<() => void>();
  private readonly options: Required<Pick<SyncOptions, "sendDelayMs" | "timers" | "now">> & SyncOptions;
  private snapshot: SyncSnapshot;
  private known = 0;
  private loaded = false;
  private document: DrawingDocument | null = null;
  private page: DrawingPageView | null = null;
  private refused: Refusal[] = [];
  private replaced = 0;
  private stale: StoredElement[] = [];
  private inFlight = false;
  private loading: Promise<void> | null = null;
  private catching: Promise<void> | null = null;
  private catchAgain = false;
  /** A notice arrived while the page was being read: catch up once it is. */
  private missed = false;
  /** A catch-up failed: the next retry fetches what was missed. */
  private behind = false;
  private timer: unknown = null;
  private retry = 0;
  private error: string | null = null;
  private stopped = false;
  private off = false;
  private outboxFailed = false;
  private disposed = false;

  constructor(options: SyncOptions) {
    this.options = {
      ...options,
      sendDelayMs: options.sendDelayMs ?? 250,
      timers: options.timers ?? { set: (run, ms) => setTimeout(run, ms), clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) },
      now: options.now ?? Date.now,
    };
    this.clientId = options.clientId ?? newClientId();
    this.key = canvasKey(options.target, options.pageIndex);
    this.snapshot = this.build();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): SyncSnapshot => this.snapshot;

  private build(): SyncSnapshot {
    return {
      loaded: this.loaded,
      status: this.status(),
      reason: this.stopped || this.off || this.error ? this.error : this.outboxFailed ? "This browser cannot keep unsent changes." : null,
      elements: orderElements([...this.elements.values()]),
      seq: this.known,
      document: this.document,
      page: this.page,
      refused: this.refused,
      replaced: this.replaced,
      unsent: this.unsent.size,
      stale: this.stale,
      stopped: this.stopped,
      outboxFailed: this.outboxFailed,
    };
  }

  /** Where new outbox entries go, and the keys whose entries belong to this canvas. */
  private get outboxKey(): string {
    return this.storedKeys[0] ?? this.key;
  }

  private get outboxKeys(): string[] {
    return [...new Set([...this.storedKeys, this.key])];
  }

  private know(document: DrawingDocument | null, target?: DrawingTargetInfo): void {
    this.document = document;
    if (target) this.storedKeys = storedCanvasKeys(target, this.options.pageIndex);
  }

  /** Runs a host callback; a host that throws must not break saving or catching up. */
  private tell<T>(callback: ((value: T) => void) | undefined, value: T): void {
    try {
      callback?.(value);
    } catch (error) {
      console.error("A drawing host callback failed.", error);
    }
  }

  private status(): SaveStatus {
    if (this.off) return "off";
    if (this.stopped) return "failed";
    const waiting = this.unsent.size > 0 || this.inFlight;
    // An error while nothing of this tab's waits (a failed catch-up) leaves its own changes saved; `reason` says why.
    if (this.error && waiting) return this.outboxFailed || !this.options.outbox ? "failed" : "device";
    if (waiting) return "saving";
    return "saved";
  }

  private emit(): void {
    if (this.disposed) return;
    this.snapshot = this.build();
    for (const listener of this.listeners) listener();
  }

  private pageOf(document: DrawingDocument) {
    const index = this.options.pageIndex ?? 0;
    return document.kind === "file" ? document.pages.find((page) => page.sourcePageIndex === index) : document.pages[index];
  }

  /** Reads the target's ink (if it has any yet), replays this device's outbox over it with the merge rule, and sends what is left. */
  load(): Promise<void> {
    this.loading ??= this.read().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async read(): Promise<void> {
    const { api, target, outbox, scope } = this.options;
    try {
      const { document, target: stored } = await api.document(target);
      const page = document ? this.pageOf(document) : undefined;
      this.know(document, stored);
      if (page) {
        const read = await api.page(target, page.id);
        this.document = read.document;
        this.page = read.page;
        this.known = Math.max(this.known, read.seq);
        // Read again after the drawing was made elsewhere: what arrived is applied like any remote change.
        if (this.loaded) this.applyRemote(read.elements);
        else for (const element of read.elements) this.elements.set(element.id, element);
      }
    } catch (error) {
      this.fail(error);
      this.emit();
      return;
    }
    this.error = null;
    this.retry = 0;
    if (outbox && !this.loaded) {
      try {
        const entries = (await Promise.all(this.outboxKeys.map((key) => outbox.list(scope, key)))).flat();
        const cutoff = this.options.now() - OUTBOX_MAX_AGE_MS;
        const lost: Versioned[] = [];
        for (const entry of entries) {
          if (entry.savedAt < cutoff) {
            this.stale.push(entry.element);
            continue;
          }
          const server = this.elements.get(entry.id);
          if (server && !wins(entry.element, server)) {
            if (!sameVersion(server, entry.element)) this.replaced += 1;
            lost.push(entry.element);
            continue;
          }
          this.elements.set(entry.id, entry.element);
          this.unsent.set(entry.id, entry.element);
        }
        if (lost.length) for (const key of this.outboxKeys) await outbox.settle(scope, key, lost);
      } catch {
        this.outboxFailed = true;
      }
    }
    this.loaded = true;
    this.emit();
    if (this.unsent.size) this.schedule(0);
    if (this.missed) {
      this.missed = false;
      if (this.page) void this.catchUp();
      else void this.load();
    }
  }

  /**
   * Elements from the canvas. Any whose version differs from the one known here is a change of this tab's:
   * it is checked, written to the outbox and sent shortly. Pass the changed elements, or the whole scene with
   * deleted elements (`getSceneElementsIncludingDeleted`): unchanged ones cost a map lookup.
   */
  update(elements: readonly StoredElement[]): void {
    const changed: StoredElement[] = [];
    const refused: Refusal[] = [];
    const tidied: StoredElement[] = [];
    for (const element of elements) {
      const current = this.elements.get(element.id);
      if (sameVersion(current, element) || sameVersion(this.rejected.get(element.id), element)) continue;
      // An older copy than the one known here (a scene passed before it applied a remote change) is not an edit.
      if (current && !wins(element, current)) continue;
      const checked = sanitizeForSave(element);
      if (!checked.ok) {
        this.rejected.set(element.id, element);
        refused.push({ id: element.id, code: checked.code, reason: checked.reason });
        continue;
      }
      changed.push(checked.element);
      // Saving cleaned it (a dropped unsafe link, an older arrow's `elbowed`): the canvas shows what is stored.
      const cleaned = checked.element as Partial<Record<"link" | "elbowed", unknown>>;
      const given = element as Partial<Record<"link" | "elbowed", unknown>>;
      if (!checked.element.isDeleted && (cleaned.link !== given.link || cleaned.elbowed !== given.elbowed)) tidied.push(checked.element);
    }
    if (refused.length) this.refuse(refused, "local");
    if (tidied.length) this.tell(this.options.onRemote, tidied);
    if (!changed.length) {
      if (refused.length) this.emit();
      return;
    }
    for (const element of changed) {
      this.elements.set(element.id, element);
      this.unsent.set(element.id, element);
    }
    this.emit();
    void this.keep(changed);
    this.schedule(this.options.sendDelayMs);
  }

  private async keep(elements: StoredElement[]): Promise<void> {
    const { outbox, scope } = this.options;
    if (!outbox) return;
    try {
      await outbox.put(scope, this.outboxKey, elements, this.options.now());
    } catch {
      if (!this.outboxFailed) {
        this.outboxFailed = true;
        this.emit();
      }
    }
  }

  /**
   * Refusals are kept for the page to show. A refused copy is remembered, so a canvas passing it again does not
   * resend it. An element the page already has is put back as its stored copy: from the server, its `kept` copy,
   * but only while the copy known here is still the refused one or older than `kept` (a newer copy from elsewhere,
   * or a newer edit waiting to be sent, stays); before sending, the copy known here. An element that was never
   * stored goes to `onRefused` and leaves this store, unless a newer edit of it is waiting.
   */
  private refuse(refusals: Refusal[], from: { kept: StoredElement[]; sent: Map<string, StoredElement> } | "local"): void {
    this.refused = [...this.refused, ...refusals].slice(-50);
    const back = new Map<string, StoredElement>();
    const gone: Refusal[] = [];
    for (const refusal of refusals) {
      if (from === "local") {
        const known = this.elements.get(refusal.id);
        if (known) back.set(refusal.id, known);
        else gone.push(refusal);
        continue;
      }
      const mine = from.sent.get(refusal.id);
      if (mine) this.rejected.set(refusal.id, mine);
      const local = this.elements.get(refusal.id);
      const stillMine = !local || (mine !== undefined && sameVersion(local, mine));
      const kept = from.kept.find((element) => element.id === refusal.id);
      if (kept) {
        if (stillMine || (local && wins(kept, local))) back.set(refusal.id, kept);
        continue;
      }
      if (!stillMine) continue;
      this.elements.delete(refusal.id);
      gone.push(refusal);
    }
    if (back.size) {
      for (const element of back.values()) this.elements.set(element.id, element);
      this.tell(this.options.onRemote, [...back.values()]);
    }
    if (gone.length) this.tell(this.options.onRefused, gone);
  }

  private schedule(ms: number): void {
    if (this.disposed || this.stopped || this.off) return;
    if (this.timer !== null) this.options.timers.clear(this.timer);
    this.timer = this.options.timers.set(() => {
      this.timer = null;
      if (!this.loaded) {
        void this.load();
        return;
      }
      if (this.behind) {
        this.behind = false;
        void this.catchUp();
      }
      void this.send();
    }, ms);
  }

  private nextBatch(limitBytes: number): StoredElement[] {
    const batch: StoredElement[] = [];
    let bytes = 0;
    for (const element of this.unsent.values()) {
      const size = JSON.stringify(element).length;
      if (batch.length && (batch.length >= BATCH_MAX_ELEMENTS || bytes + size > limitBytes)) break;
      batch.push(element);
      bytes += size;
    }
    return batch;
  }

  /** Sends what waits now. With `keepalive` (the tab is going away), only when it fits the browser's limit and the page exists. */
  async flush(options: { keepalive?: boolean } = {}): Promise<void> {
    if (this.timer !== null) {
      this.options.timers.clear(this.timer);
      this.timer = null;
    }
    if (options.keepalive) {
      if (this.inFlight || !this.unsent.size || this.stopped || this.off || !this.page) return;
      if (this.nextBatch(KEEPALIVE_BYTES - 2_000).length !== this.unsent.size) return;
      await this.send({ keepalive: true });
      return;
    }
    await this.send();
  }

  /** The canvas's page, made with the target's drawing document on the first stroke. */
  private async ensurePage(): Promise<string> {
    if (this.page) return this.page.id;
    const { document, target } = await this.options.api.open(this.options.target, this.options.pageSizes?.());
    this.know(document, target);
    const page = this.pageOf(document);
    if (!page) throw new ApiError("This page of the file has no drawing page.", 404);
    const read = await this.options.api.page(this.options.target, page.id);
    this.document = read.document;
    this.page = read.page;
    this.applyRemote(read.elements);
    if (read.seq > this.known) this.known = read.seq;
    return page.id;
  }

  private async send(options: { keepalive?: boolean } = {}): Promise<void> {
    if (!this.loaded || this.inFlight || this.stopped || this.off || this.disposed || !this.unsent.size) return;
    this.inFlight = true;
    this.emit();
    const { api, target, scope, outbox } = this.options;
    try {
      const pageId = await this.ensurePage();
      const batch = this.nextBatch(BATCH_BYTES);
      const result = await api.write(target, pageId, { clientId: this.clientId, elements: batch, lastInput: this.options.lastInput?.() }, options);
      const sent = new Map(batch.map((element) => [element.id, element]));
      const settled: Versioned[] = [];
      for (const id of result.accepted) {
        const element = sent.get(id);
        if (!element) continue;
        settled.push(element);
        if (sameVersion(this.unsent.get(id), element)) this.unsent.delete(id);
      }
      if (result.superseded.length) {
        for (const element of result.superseded) {
          const mine = sent.get(element.id);
          if (mine) settled.push(mine);
          if (mine && sameVersion(this.unsent.get(element.id), mine)) this.unsent.delete(element.id);
        }
        this.replaced += result.superseded.length;
        this.applyRemote(result.superseded);
      }
      if (result.refused.length) {
        for (const refusal of result.refused) {
          const mine = sent.get(refusal.id);
          if (!mine) continue;
          settled.push(mine);
          if (sameVersion(this.unsent.get(refusal.id), mine)) this.unsent.delete(refusal.id);
        }
        this.refuse(result.refused, { kept: result.kept ?? [], sent });
      }
      if (outbox && settled.length) for (const key of this.outboxKeys) await outbox.settle(scope, key, settled).catch(() => undefined);
      this.error = null;
      this.retry = 0;
      // Only a batch that wrote owns its seq: a write that wrote nothing answers the page's current seq,
      // which may be another tab's batch this one has not fetched yet.
      if (result.wrote && result.seq === this.known + 1) this.known = result.seq;
      else if (result.seq > this.known) void this.catchUp();
    } catch (error) {
      this.fail(error);
    } finally {
      this.inFlight = false;
      this.emit();
    }
    if (this.unsent.size && !this.stopped && !this.off && !this.error) this.schedule(0);
  }

  private fail(error: unknown): void {
    this.error = error instanceof Error ? error.message : "Ensemble could not be reached.";
    // With the module off nothing is deleted: the outbox keeps the changes for when it is on again.
    if (error instanceof ApiError && error.moduleOff) {
      this.off = true;
      return;
    }
    const status = error instanceof ApiError ? error.status : 0;
    if (PERMANENT.has(status)) {
      this.stopped = true;
      return;
    }
    const wait = RETRY_MS[Math.min(this.retry, RETRY_MS.length - 1)]!;
    this.retry += 1;
    this.schedule(wait);
  }

  /** Applies elements from elsewhere with the merge rule; ones this tab changed since keep the newer copy. */
  private applyRemote(elements: StoredElement[]): void {
    const applied: StoredElement[] = [];
    for (const element of dedupeById(elements)) {
      if (!wins(element, this.elements.get(element.id))) continue;
      applied.push(element);
      this.elements.set(element.id, element);
      // A newer copy from elsewhere also wins on the server, so this tab's older edit is not sent.
      const mine = this.unsent.get(element.id);
      if (mine && !wins(mine, element)) this.unsent.delete(element.id);
    }
    if (applied.length) this.tell(this.options.onRemote, applied);
  }

  /**
   * A `drawing.changed` notice from the live stream. This tab's own notices, and other pages of a file, are skipped.
   * A background change (`background`) is taken whoever sent it: it carries no rows.
   */
  notice(notice: DrawingChangedNotice): void {
    if (!noticeIsFor(notice, this.options.target, this.document?.id ?? null)) return;
    if (notice.background !== undefined && this.document?.id === notice.documentId && this.document.background !== notice.background) {
      this.document = { ...this.document, background: notice.background };
      this.emit();
    }
    if (notice.clientId === this.clientId) return;
    if (!this.loaded || this.loading) {
      this.missed = true;
      return;
    }
    if (!this.page) {
      // The target's drawing was just made elsewhere: read it.
      void this.load();
      return;
    }
    if (notice.pageId !== this.page.id) return;
    if (notice.seq > this.known) void this.catchUp();
  }

  /** The stream came back or the browser went online: send what waits and fetch what was missed. */
  resume(): void {
    if (!this.loaded || this.stopped || this.off) return;
    this.retry = 0;
    this.error = null;
    if (this.unsent.size) this.schedule(0);
    if (this.page) void this.catchUp();
    else void this.load();
  }

  /** Fetches rows written after the seq this tab has applied. One at a time; a notice meanwhile runs it again. */
  catchUp(): Promise<void> {
    if (!this.page) return Promise.resolve();
    if (this.catching) {
      this.catchAgain = true;
      return this.catching;
    }
    const pageId = this.page.id;
    this.catching = (async () => {
      try {
        do {
          this.catchAgain = false;
          try {
            const changes = await this.options.api.changes(this.options.target, pageId, this.known);
            this.applyRemote(changes.elements);
            if (changes.seq > this.known) this.known = changes.seq;
          } catch (error) {
            if (error instanceof ApiError && error.status === 410) await this.reload(pageId);
            else throw error;
          }
        } while (this.catchAgain && !this.disposed);
      } catch (error) {
        // Offline, a server error, or a failed read after a 410: retried with the usual backoff.
        this.behind = true;
        this.fail(error);
      } finally {
        this.catching = null;
        this.emit();
      }
    })();
    return this.catching;
  }

  /** Reads the page whole again (its tombstones were swept past this tab's seq) and keeps this tab's unsent changes on top. */
  private async reload(pageId: string): Promise<void> {
    const read = await this.options.api.page(this.options.target, pageId);
    this.elements.clear();
    for (const element of read.elements) this.elements.set(element.id, element);
    for (const [id, element] of this.unsent) {
      if (wins(element, this.elements.get(id))) this.elements.set(id, element);
      else this.unsent.delete(id);
    }
    this.known = read.seq;
    this.page = read.page;
    this.document = read.document;
    this.tell(this.options.onReset, orderElements([...this.elements.values()]));
  }

  /** The canvas as this tab has it, as an `.excalidraw` file: "Download my version". */
  exportFile(): ExcalidrawFile {
    return toExcalidrawFile([...this.elements.values(), ...this.stale], { settings: this.page?.settings });
  }

  /** Drops the stale entries once they were offered. */
  async discardStale(): Promise<void> {
    const { outbox, scope } = this.options;
    if (outbox && this.stale.length) for (const key of this.outboxKeys) await outbox.settle(scope, key, this.stale).catch(() => undefined);
    this.stale = [];
    this.emit();
  }

  dispose(): void {
    if (this.timer !== null) this.options.timers.clear(this.timer);
    this.timer = null;
    this.disposed = true;
    this.listeners.clear();
  }
}
