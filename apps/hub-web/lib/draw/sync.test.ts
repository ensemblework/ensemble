import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { keysBetween, newFreedraw, orderElements, toTombstone, touch, validateBatch, wins, type StoredElement } from "@ensemble/drawing";
import { MODULE_DENIED } from "@ensemble/shared-types/modules";
import { ApiError } from "../api";
import type { DrawApi, DrawingChangedNotice, DrawingDocument, DrawingPageRead, DrawingTarget, DrawingWrite } from "../api-draw";
import { memoryOutbox, OUTBOX_MAX_AGE_MS, type Outbox } from "./outbox";
import { DrawingSync, SAVE_LABELS, canvasKey, storedCanvasKeys } from "./sync";

const TARGET: DrawingTarget = { kind: "page", id: "note-1" };
const KEY = canvasKey(TARGET);

/** A server with the store's rules: one page per target, made on first open, per-element merge, a seq per batch that wrote. */
class FakeServer {
  rows = new Map<string, { element: StoredElement; seq: number }>();
  seq = 0;
  made = false;
  opens = 0;
  writes: Array<{ clientId: string; ids: string[]; keepalive: boolean }> = [];
  fail: ApiError | null = null;
  /** Fails reads of the whole page only. */
  failPage: ApiError | null = null;
  /** Ids the write refuses for size, answering the stored copy when there is one. */
  refuse = new Set<string>();
  /** The stored target behind TARGET: a task's page. */
  info = { kind: "page" as const, id: TARGET.id, taskId: "task-1", title: "Notes" };
  swept = 0;
  background: DrawingDocument["background"] = "none";
  changesAsked = 0;

  doc(): DrawingDocument {
    return {
      id: "doc-1",
      kind: "page",
      targetId: TARGET.id,
      title: "Notes",
      sourceSha256: null,
      sourceChanged: false,
      background: this.background,
      createdAt: "",
      updatedAt: "",
      archivedAt: null,
      pages: [{ id: "page-1", documentId: "doc-1", position: "a0", title: "", seq: this.seq, sourcePageIndex: null, pageWidth: null, pageHeight: null, elementCount: 0, lastInput: null, thumbnailSeq: null, updatedAt: "", archivedAt: null }],
    };
  }

  notice(clientId: string | null = "elsewhere"): DrawingChangedNotice {
    return { kind: "page", id: TARGET.id, taskId: null, documentId: "doc-1", pageId: "page-1", seq: this.seq, clientId };
  }

  api(): DrawApi {
    const guard = () => {
      if (this.fail) throw this.fail;
    };
    return {
      document: async () => {
        guard();
        return { document: this.made ? this.doc() : null, target: this.info };
      },
      open: async () => {
        guard();
        this.opens += 1;
        this.made = true;
        return { document: this.doc(), target: this.info };
      },
      page: async () => {
        guard();
        if (this.failPage) throw this.failPage;
        const elements = orderElements([...this.rows.values()].map((row) => row.element).filter((element) => !element.isDeleted));
        return { document: this.doc(), page: { id: "page-1" }, seq: this.seq, elements } as unknown as DrawingPageRead;
      },
      setBackground: async (_target, background) => {
        guard();
        this.made = true;
        this.background = background;
        return { document: this.doc(), target: this.info };
      },
      changes: async (_target, _pageId, since) => {
        guard();
        this.changesAsked += 1;
        if (since < this.swept) throw new ApiError("Reload it.", 410, "reload");
        const elements = [...this.rows.values()].filter((row) => row.seq > since).sort((a, b) => a.seq - b.seq).map((row) => row.element);
        return { seq: this.seq, elements };
      },
      write: async (_target, _pageId, body, options = {}) => {
        guard();
        this.writes.push({ clientId: body.clientId, ids: body.elements.map((element) => element.id), keepalive: Boolean(options.keepalive) });
        const batch = validateBatch(body.elements);
        const result: DrawingWrite = { seq: this.seq, wrote: false, accepted: [], superseded: [], refused: batch.refused, kept: [] };
        const next = this.seq + 1;
        let wrote = false;
        for (const element of batch.elements) {
          const row = this.rows.get(element.id);
          if (this.refuse.has(element.id)) {
            result.refused.push({ id: element.id, code: "budget", reason: "This page holds as much ink as it can. Erase some to add more." });
            if (row) result.kept.push(row.element);
            continue;
          }
          if (row && row.element.version === element.version && row.element.versionNonce === element.versionNonce) result.accepted.push(element.id);
          else if (wins(element, row?.element)) {
            this.rows.set(element.id, { element, seq: next });
            result.accepted.push(element.id);
            wrote = true;
          } else result.superseded.push(row!.element);
        }
        if (wrote) this.seq = next;
        result.seq = this.seq;
        result.wrote = wrote;
        return result;
      },
    };
  }
}

/** Timers the test runs by hand. */
function manualTimers() {
  let next = 0;
  const pending = new Map<number, { run: () => void; ms: number }>();
  return {
    timers: {
      set: (run: () => void, ms: number) => {
        next += 1;
        pending.set(next, { run, ms });
        return next;
      },
      clear: (handle: unknown) => void pending.delete(handle as number),
    },
    delays: () => [...pending.values()].map((entry) => entry.ms),
    async runAll() {
      for (let round = 0; round < 20 && pending.size; round += 1) {
        const due = [...pending];
        pending.clear();
        for (const [, entry] of due) entry.run();
        await settle();
      }
    },
  };
}

async function settle() {
  for (let i = 0; i < 20; i += 1) await new Promise((done) => setImmediate(done));
}

const stroke = (id: string, version = 1, nonce = 5, index = "a0") => newFreedraw({ id, version, versionNonce: nonce, index, points: [[0, 0], [3, 4]], pressures: [0.4, 0.6] });

function client(server: FakeServer, options: { outbox?: Outbox | null; clientId?: string; now?: () => number } = {}) {
  const clock = manualTimers();
  const remote: StoredElement[][] = [];
  const resets: StoredElement[][] = [];
  const refusals: string[] = [];
  const sync = new DrawingSync({
    target: TARGET,
    scope: "acct:space",
    api: server.api(),
    outbox: options.outbox === undefined ? memoryOutbox() : options.outbox,
    clientId: options.clientId ?? "tab-a",
    timers: clock.timers,
    now: options.now,
    onRemote: (elements) => remote.push(elements),
    onReset: (elements) => resets.push(elements),
    onRefused: (rows) => refusals.push(...rows.map((row) => row.id)),
  });
  return { sync, clock, remote, resets, refusals };
}

describe("DrawingSync", () => {
  it("loads a target with no ink empty, and makes its drawing on the first stroke", async () => {
    const server = new FakeServer();
    const outbox = memoryOutbox();
    const { sync, clock } = client(server, { outbox });
    await sync.load();
    assert.equal(sync.getSnapshot().loaded, true);
    assert.equal(sync.getSnapshot().page, null);
    assert.equal(server.opens, 0, "opening a page does not make a drawing");
    sync.update([stroke("s1")]);
    await settle();
    assert.equal((await outbox.list("acct:space", KEY)).length, 1, "the stroke is on this device before it is sent");
    assert.equal(sync.getSnapshot().status, "saving");
    assert.equal(SAVE_LABELS[sync.getSnapshot().status], "Saving");
    assert.deepEqual(clock.delays(), [250]);
    assert.equal(server.writes.length, 0);
    await clock.runAll();
    assert.equal(server.opens, 1);
    assert.deepEqual(server.writes.map((write) => write.ids), [["s1"]]);
    assert.equal(sync.getSnapshot().status, "saved");
    assert.equal(sync.getSnapshot().seq, 1);
    assert.equal(sync.getSnapshot().document?.id, "doc-1");
    assert.deepEqual(await outbox.list("acct:space", KEY), []);
  });

  it("only sends elements whose version moved, and never echoes what it applied", async () => {
    const server = new FakeServer();
    const { sync, clock } = client(server);
    await sync.load();
    const first = stroke("s1");
    sync.update([first]);
    await clock.runAll();
    sync.update([first, stroke("s2", 1, 5, "a1")]);
    await clock.runAll();
    assert.deepEqual(server.writes.map((write) => write.ids), [["s1"], ["s2"]]);
    sync.update(sync.getSnapshot().elements);
    await clock.runAll();
    assert.equal(server.writes.length, 2);
  });

  it("refuses unsafe elements before they reach the outbox, once", async () => {
    const server = new FakeServer();
    const { sync, clock, refusals } = client(server);
    await sync.load();
    const embed = { ...stroke("e1"), type: "embeddable" } as unknown as StoredElement;
    sync.update([embed, stroke("ok")]);
    sync.update([embed]);
    await clock.runAll();
    assert.deepEqual(refusals, ["e1"]);
    assert.deepEqual(server.writes.map((write) => write.ids), [["ok"]]);
    assert.equal(sync.getSnapshot().refused[0]?.code, "type");
  });

  it("takes a background from a notice, this tab's own included, and fetches no rows for it", async () => {
    const server = new FakeServer();
    const left = client(server, { clientId: "left" });
    await left.sync.load();
    left.sync.update([stroke("s1")]);
    await left.clock.runAll();
    assert.equal(left.sync.getSnapshot().document?.background, "none");
    const asked = server.changesAsked;
    server.background = "graph";
    left.sync.notice({ ...server.notice("left"), background: "graph" });
    await settle();
    assert.equal(left.sync.getSnapshot().document?.background, "graph", "a background change carries no rows, so even this tab's own counts");
    assert.equal(server.changesAsked, asked, "and the page's own seq asks for nothing");
    left.sync.notice({ ...server.notice("elsewhere"), documentId: "doc-2", background: "dots" });
    await settle();
    assert.equal(left.sync.getSnapshot().document?.background, "graph", "another drawing's background is not this one's");
  });

  it("a background set before anything is drawn makes the drawing: the notice reads it", async () => {
    const server = new FakeServer();
    const right = client(server, { clientId: "right" });
    await right.sync.load();
    assert.equal(right.sync.getSnapshot().document, null);
    await server.api().setBackground(TARGET, "ruled-wide");
    right.sync.notice({ ...server.notice(null), background: "ruled-wide" });
    await settle();
    assert.equal(right.sync.getSnapshot().document?.background, "ruled-wide");
  });

  it("reads a drawing made in another tab when its notice arrives", async () => {
    const server = new FakeServer();
    const left = client(server, { clientId: "left" });
    const right = client(server, { clientId: "right" });
    await left.sync.load();
    await right.sync.load();
    left.sync.update([stroke("s1")]);
    await left.clock.runAll();
    right.sync.notice(server.notice("left"));
    await settle();
    assert.deepEqual(right.remote.flat().map((element) => element.id), ["s1"]);
    assert.equal(right.sync.getSnapshot().page?.id, "page-1");
  });

  it("applies the server's copy when this tab's lost, catches up on notices, and skips its own", async () => {
    const server = new FakeServer();
    const left = client(server, { clientId: "left" });
    const right = client(server, { clientId: "right" });
    await left.sync.load();
    const shared = stroke("shared", 1, 50);
    left.sync.update([shared]);
    await left.clock.runAll();
    await right.sync.load();
    left.sync.notice(server.notice("left"));
    await settle();
    assert.equal(left.remote.length, 0);

    // Both edit at once: the lower nonce wins on the server and on both clients.
    left.sync.update([{ ...touch(shared, { strokeColor: "#1971c2" }), versionNonce: 30 }]);
    right.sync.update([{ ...touch(shared, { strokeColor: "#e03131" }), versionNonce: 10 }]);
    await right.clock.runAll();
    await left.clock.runAll();
    left.sync.notice(server.notice("right"));
    right.sync.notice(server.notice("left"));
    await settle();
    const color = (sync: DrawingSync) => (sync.getSnapshot().elements.find((element) => element.id === "shared") as { strokeColor: string }).strokeColor;
    assert.equal(color(left.sync), "#e03131");
    assert.equal(color(right.sync), "#e03131");
    assert.equal(left.sync.getSnapshot().replaced, 1);
    assert.deepEqual(left.sync.getSnapshot().elements, right.sync.getSnapshot().elements);
    assert.equal(left.sync.getSnapshot().unsent, 0);

    // A notice about another page or another target is not this canvas's.
    const before = server.writes.length;
    right.sync.notice({ ...server.notice("left"), pageId: "page-2", seq: 99 });
    right.sync.notice({ ...server.notice("left"), documentId: "doc-2", seq: 99 });
    await settle();
    assert.equal(server.writes.length, before);
  });

  it("keeps changes on this device while the server cannot be reached, and sends them when it can", async () => {
    const server = new FakeServer();
    const { sync, clock } = client(server);
    await sync.load();
    server.fail = new ApiError("Ensemble could not be reached.", 0);
    sync.update([stroke("s1")]);
    await clock.runAll();
    assert.equal(sync.getSnapshot().status, "device");
    assert.equal(SAVE_LABELS.device, "Saved on this device");
    assert.equal(sync.getSnapshot().unsent, 1);
    server.fail = null;
    sync.resume();
    await clock.runAll();
    assert.equal(sync.getSnapshot().status, "saved");
    assert.equal(server.rows.has("s1"), true);
  });

  it("stops for good on a permanent refusal and says Couldn't save", async () => {
    const server = new FakeServer();
    const { sync, clock } = client(server);
    await sync.load();
    server.fail = new ApiError("This drawing was archived.", 404, "archived");
    sync.update([stroke("s1")]);
    await clock.runAll();
    const snapshot = sync.getSnapshot();
    assert.equal(snapshot.status, "failed");
    assert.equal(snapshot.stopped, true);
    assert.equal(snapshot.reason, "This drawing was archived.");
    assert.equal(sync.exportFile().elements.length, 1, "the person can still download their version");
  });

  it("keeps the outbox and says drawing is off when the module is turned off", async () => {
    const server = new FakeServer();
    const outbox = memoryOutbox();
    const { sync, clock } = client(server, { outbox });
    await sync.load();
    server.fail = new ApiError(MODULE_DENIED, 404);
    sync.update([stroke("s1")]);
    await clock.runAll();
    assert.equal(sync.getSnapshot().status, "off");
    assert.equal(SAVE_LABELS.off, "Drawing is turned off in this space");
    assert.equal((await outbox.list("acct:space", KEY)).length, 1, "nothing waiting is dropped");
  });

  it("says Couldn't save when there is no outbox and the server is away", async () => {
    const server = new FakeServer();
    const { sync, clock } = client(server, { outbox: null });
    await sync.load();
    server.fail = new ApiError("Ensemble could not be reached.", 0);
    sync.update([stroke("s1")]);
    await clock.runAll();
    assert.equal(sync.getSnapshot().status, "failed");
  });

  it("waits, saying why, while a task page has nothing to draw on yet", async () => {
    const server = new FakeServer();
    const { sync, clock } = client(server);
    await sync.load();
    server.fail = new ApiError("Write something on this page before drawing on it.", 409, "no_page");
    sync.update([stroke("s1")]);
    await clock.runAll();
    assert.equal(sync.getSnapshot().status, "device");
    assert.equal(sync.getSnapshot().reason, "Write something on this page before drawing on it.");
    server.fail = null;
    sync.resume();
    await clock.runAll();
    assert.equal(sync.getSnapshot().status, "saved");
  });

  it("replays the outbox over the server's page on open, and counts what lost to newer edits", async () => {
    const server = new FakeServer();
    server.made = true;
    const outbox = memoryOutbox();
    const old = stroke("edited-elsewhere", 1, 5);
    server.rows.set(old.id, { element: touch(old), seq: 1 });
    server.seq = 1;
    await outbox.put("acct:space", KEY, [old, stroke("offline", 1, 5, "a1")]);
    await outbox.put("acct:space", canvasKey({ kind: "page", id: "other" }), [stroke("elsewhere")]);
    const { sync, clock } = client(server, { outbox });
    await sync.load();
    assert.equal(sync.getSnapshot().replaced, 1);
    assert.equal(sync.getSnapshot().unsent, 1);
    await clock.runAll();
    assert.deepEqual(server.writes.map((write) => write.ids), [["offline"]]);
    assert.deepEqual(await outbox.list("acct:space", KEY), []);
    assert.equal((await outbox.list("acct:space", canvasKey({ kind: "page", id: "other" }))).length, 1);
  });

  it("does not replay outbox entries past 30 days: it offers them instead", async () => {
    const server = new FakeServer();
    const outbox = memoryOutbox();
    const now = Date.now();
    await outbox.put("acct:space", KEY, [stroke("ancient")], now - OUTBOX_MAX_AGE_MS - 1);
    const { sync, clock } = client(server, { outbox, now: () => now });
    await sync.load();
    await clock.runAll();
    assert.equal(server.writes.length, 0);
    assert.deepEqual(sync.getSnapshot().stale.map((element) => element.id), ["ancient"]);
    assert.equal(sync.exportFile().elements.some((element) => element.id === "ancient"), true);
    await sync.discardStale();
    assert.deepEqual(await outbox.list("acct:space", KEY), []);
  });

  it("reads the page again when catch-up gets 410, keeping unsent changes on top", async () => {
    const server = new FakeServer();
    server.made = true;
    const { sync, clock, resets } = client(server);
    await sync.load();
    server.rows.set("gone", { element: toTombstone(stroke("gone", 2)), seq: 3 });
    server.rows.set("kept", { element: stroke("kept", 1, 5, "a1"), seq: 3 });
    server.seq = 3;
    server.swept = 2;
    server.fail = new ApiError("x", 0);
    sync.update([stroke("mine", 1, 5, "a2")]);
    await clock.runAll();
    server.fail = null;
    await sync.catchUp();
    assert.deepEqual(resets.at(-1)?.map((element) => element.id), ["kept", "mine"]);
    sync.resume();
    await clock.runAll();
    assert.equal(server.rows.has("mine"), true);
  });

  it("sends the last small batch with keepalive when the tab is going away", async () => {
    const server = new FakeServer();
    server.made = true;
    const { sync } = client(server);
    await sync.load();
    sync.update([stroke("s1")]);
    await sync.flush({ keepalive: true });
    assert.deepEqual(server.writes.map((write) => [write.ids, write.keepalive]), [[["s1"], true]]);
  });

  it("splits a large set into batches the server accepts", async () => {
    const server = new FakeServer();
    const { sync, clock } = client(server);
    await sync.load();
    const keys = keysBetween(null, null, 2_500);
    sync.update(keys.map((key, i) => stroke(`s${i}`, 1, 5, key)));
    await clock.runAll();
    assert.deepEqual(server.writes.map((write) => write.ids.length), [1_000, 1_000, 500]);
    assert.equal(sync.getSnapshot().status, "saved");
  });
});

describe("DrawingSync: review repros", () => {
  it("a write that wrote nothing does not skip another tab's batch", async () => {
    const server = new FakeServer();
    const left = client(server, { clientId: "left" });
    const right = client(server, { clientId: "right" });
    await left.sync.load();
    left.sync.update([stroke("x", 1, 50)]);
    await left.clock.runAll();
    await right.sync.load();
    // Left writes x v2 and y in one batch (seq 2); right then sends a losing x v2.
    left.sync.update([{ ...touch(stroke("x", 1, 50)), versionNonce: 1 }, stroke("y", 1, 5, "a1")]);
    await left.clock.runAll();
    right.sync.update([{ ...touch(stroke("x", 1, 50)), versionNonce: 99 }]);
    await right.clock.runAll();
    right.sync.notice(server.notice("left"));
    await settle();
    assert.deepEqual(right.sync.getSnapshot().elements.map((element) => element.id), ["x", "y"]);
    assert.equal(right.sync.getSnapshot().seq, server.seq);
  });

  it("a failed read after a 410 does not stop catching up, and is retried", async () => {
    const server = new FakeServer();
    server.made = true;
    const { sync, clock, resets } = client(server);
    await sync.load();
    server.rows.set("a", { element: stroke("a"), seq: 3 });
    server.seq = 3;
    server.swept = 2;
    server.failPage = new ApiError("Server error", 503);
    await sync.catchUp();
    assert.equal(resets.length, 0);
    server.failPage = null;
    await clock.runAll();
    assert.deepEqual(resets.at(-1)?.map((element) => element.id), ["a"], "the retry read the page again");
    server.swept = 0;
    server.rows.set("b", { element: stroke("b", 1, 5, "a1"), seq: 4 });
    server.seq = 4;
    sync.notice(server.notice());
    await settle();
    assert.deepEqual(sync.getSnapshot().elements.map((element) => element.id), ["a", "b"], "later notices are fetched");
  });

  it("a host callback that throws does not break the store", async () => {
    const server = new FakeServer();
    server.made = true;
    const clock = manualTimers();
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void errors.push(args);
    try {
      const sync = new DrawingSync({ target: TARGET, scope: "acct:space", api: server.api(), outbox: memoryOutbox(), timers: clock.timers, onRemote: () => {
        throw new Error("host bug");
      } });
      await sync.load();
      server.rows.set("a", { element: stroke("a"), seq: 1 });
      server.seq = 1;
      sync.notice(server.notice());
      await settle();
      server.rows.set("b", { element: stroke("b", 1, 5, "a1"), seq: 2 });
      server.seq = 2;
      sync.notice(server.notice());
      await settle();
      assert.deepEqual(sync.getSnapshot().elements.map((element) => element.id), ["a", "b"]);
      assert.equal(errors.length, 2);
    } finally {
      console.error = original;
    }
  });

  it("ignores stale scene copies instead of sending them", async () => {
    const server = new FakeServer();
    const { sync, clock } = client(server);
    await sync.load();
    const first = stroke("s1");
    sync.update([first]);
    await clock.runAll();
    server.rows.set("s1", { element: touch(first), seq: 2 });
    server.seq = 2;
    sync.notice(server.notice());
    await settle();
    const writes = server.writes.length;
    sync.update([first]);
    await clock.runAll();
    assert.equal(server.writes.length, writes, "the older copy is not an edit");
    assert.equal(sync.getSnapshot().replaced, 0);
  });

  it("catches up on a notice that arrived while the page was being read", async () => {
    const server = new FakeServer();
    server.made = true;
    const { sync } = client(server);
    const loading = sync.load();
    server.rows.set("late", { element: stroke("late"), seq: 1 });
    server.seq = 1;
    sync.notice(server.notice());
    await loading;
    await settle();
    assert.deepEqual(sync.getSnapshot().elements.map((element) => element.id), ["late"]);
  });

  it("reports an outbox that cannot be written", async () => {
    const server = new FakeServer();
    const broken = { ...memoryOutbox(), put: async () => Promise.reject(new Error("QuotaExceededError")) };
    const { sync } = client(server, { outbox: broken });
    await sync.load();
    sync.update([stroke("s1")]);
    await settle();
    assert.equal(sync.getSnapshot().outboxFailed, true);
  });

  it("one task page shares its outbox whether opened as a task or as a page", async () => {
    const server = new FakeServer();
    server.made = true;
    const outbox = memoryOutbox();
    const asTask = new DrawingSync({ target: { kind: "task", id: "task-1" }, scope: "acct:space", api: server.api(), outbox, timers: manualTimers().timers });
    await asTask.load();
    server.fail = new ApiError("Ensemble could not be reached.", 0);
    asTask.update([stroke("offline")]);
    await settle();
    asTask.dispose();
    server.fail = null;
    assert.deepEqual(storedCanvasKeys({ kind: "page", id: TARGET.id, taskId: "task-1" }), [KEY, "task:task-1:0"], "the stored key is the page's, then its task's");
    const clock = manualTimers();
    const asPage = new DrawingSync({ target: TARGET, scope: "acct:space", api: server.api(), outbox, timers: clock.timers });
    await asPage.load();
    await clock.runAll();
    assert.deepEqual(server.writes.map((write) => write.ids), [["offline"]]);
  });
});

describe("DrawingSync: refused and cleaned elements", () => {
  it("puts a refused edit of a stored mark back as the stored copy, never removing it", async () => {
    const server = new FakeServer();
    const { sync, clock, remote, refusals } = client(server);
    await sync.load();
    const mark = stroke("mark");
    sync.update([mark]);
    await clock.runAll();
    server.refuse.add("mark");
    const grown = touch(mark, { strokeWidth: 8 });
    sync.update([grown]);
    await clock.runAll();
    assert.deepEqual(refusals, [], "a stored mark is not handed to onRefused");
    assert.deepEqual(remote.at(-1)?.map((element) => [element.id, element.version]), [["mark", 1]], "the host gets the stored copy back");
    const snapshot = sync.getSnapshot();
    assert.deepEqual(snapshot.elements.map((element) => [element.id, element.version]), [["mark", 1]]);
    assert.equal(snapshot.unsent, 0);
    assert.equal(snapshot.refused.at(-1)?.code, "budget");
    // A later edit from the stored copy goes through once there is room.
    server.refuse.clear();
    sync.update([touch(mark, { strokeWidth: 3 })]);
    await clock.runAll();
    assert.equal(server.rows.get("mark")?.element.version, 2);
  });

  it("removes a refused element that was never stored", async () => {
    const server = new FakeServer();
    const { sync, clock, refusals } = client(server);
    await sync.load();
    server.refuse.add("new");
    sync.update([stroke("new")]);
    await clock.runAll();
    assert.deepEqual(refusals, ["new"]);
    assert.deepEqual(sync.getSnapshot().elements, []);
  });

  it("puts back the known copy when an edit can never be saved", async () => {
    const server = new FakeServer();
    const { sync, clock, remote, refusals } = client(server);
    await sync.load();
    const mark = stroke("mark");
    sync.update([mark]);
    await clock.runAll();
    sync.update([{ ...touch(mark), x: Number.NaN }]);
    assert.deepEqual(refusals, []);
    assert.deepEqual(remote.at(-1), [mark]);
  });

  it("hands the host the cleaned copy when saving dropped a link", async () => {
    const server = new FakeServer();
    const { sync, clock, remote } = client(server);
    await sync.load();
    sync.update([{ ...stroke("linked"), link: "about:blank" } as StoredElement]);
    await clock.runAll();
    assert.equal((remote.at(0)?.[0] as { link: string | null }).link, null);
    assert.equal((server.rows.get("linked")?.element as { link: string | null }).link, null);
  });

  it("replays a task page's first strokes made offline from the page's own host", async () => {
    const server = new FakeServer();
    const outbox = memoryOutbox();
    const asTask = new DrawingSync({ target: { kind: "task", id: "task-1" }, scope: "acct:space", api: server.api(), outbox, timers: manualTimers().timers });
    // Offline from the start: the page cannot be read, the drawing does not exist yet, and the strokes wait under the task's key.
    server.fail = new ApiError("Ensemble could not be reached.", 0);
    await asTask.load();
    asTask.update([stroke("early")]);
    await settle();
    asTask.dispose();
    server.fail = null;
    assert.equal((await outbox.list("acct:space", "task:task-1:0")).length, 1);
    const clock = manualTimers();
    const asPage = new DrawingSync({ target: TARGET, scope: "acct:space", api: server.api(), outbox, timers: clock.timers });
    await asPage.load();
    await clock.runAll();
    assert.deepEqual(server.writes.map((write) => write.ids), [["early"]]);
    assert.deepEqual(await outbox.list("acct:space", "task:task-1:0"), []);
  });
});

describe("DrawingSync: refusals racing other changes", () => {
  it("keeps a newer copy that arrived while a refused write was answered late (R2)", async () => {
    const server = new FakeServer();
    const api = server.api();
    let release: () => void = () => {};
    const gate = new Promise<void>((done) => (release = done));
    let hold = false;
    const slow: typeof api = {
      ...api,
      write: async (...args) => {
        const answer = await api.write(...args);
        if (hold) await gate;
        return answer;
      },
    };
    const clock = manualTimers();
    const remote: StoredElement[][] = [];
    const sync = new DrawingSync({ target: TARGET, scope: "acct:space", api: slow, outbox: memoryOutbox(), clientId: "tab-a", timers: clock.timers, onRemote: (elements) => remote.push(elements) });
    await sync.load();
    const mark = stroke("mark");
    sync.update([mark]);
    await clock.runAll();
    // This tab's edit is refused, and its answer is held back.
    server.refuse.add("mark");
    hold = true;
    sync.update([touch(mark, { strokeWidth: 9 })]);
    clock.timers.set(() => {}, 0);
    const sending = clock.runAll();
    await settle();
    // Meanwhile another tab's v5 lands and this tab catches up to it.
    server.refuse.clear();
    server.rows.set("mark", { element: { ...stroke("mark", 5, 7), strokeWidth: 4 }, seq: 2 });
    server.seq = 2;
    sync.notice(server.notice("tab-b"));
    await settle();
    release();
    await sending;
    await settle();
    const shown = sync.getSnapshot().elements.find((element) => element.id === "mark")!;
    assert.equal(shown.version, 5, "the late refusal does not put v1 back over v5");
    assert.equal(remote.flat().at(-1)?.version, 5);
  });

  it("does not resend a refused copy the canvas passes back (R3)", async () => {
    const server = new FakeServer();
    const { sync, clock } = client(server);
    await sync.load();
    const mark = stroke("mark");
    sync.update([mark]);
    await clock.runAll();
    server.refuse.add("mark");
    const refused = touch(mark, { strokeWidth: 9 });
    sync.update([refused]);
    await clock.runAll();
    const writes = server.writes.length;
    sync.update([refused]);
    sync.update([refused]);
    await clock.runAll();
    assert.equal(server.writes.length, writes);
    server.refuse.clear();
    sync.update([touch(refused)]);
    await clock.runAll();
    assert.equal(server.writes.length, writes + 1, "a new edit still goes");
  });

  it("does not remove a never-stored mark while a newer edit of it waits", async () => {
    const server = new FakeServer();
    const api = server.api();
    let edited = false;
    const clock = manualTimers();
    const refusals: string[] = [];
    let sync: DrawingSync;
    const racing: typeof api = {
      ...api,
      write: async (...args) => {
        const answer = await api.write(...args);
        if (!edited) {
          edited = true;
          server.refuse.clear();
          sync.update([touch(stroke("new"), { strokeColor: "#e03131" })]);
        }
        return answer;
      },
    };
    sync = new DrawingSync({ target: TARGET, scope: "acct:space", api: racing, outbox: memoryOutbox(), timers: clock.timers, onRefused: (rows) => refusals.push(...rows.map((row) => row.id)) });
    await sync.load();
    server.refuse.add("new");
    sync.update([stroke("new")]);
    await clock.runAll();
    assert.deepEqual(refusals, [], "the waiting edit decides");
    assert.equal(server.rows.get("new")?.element.version, 2, "and it is saved");
  });

  it("hands back cleaned copies of live elements only", async () => {
    const server = new FakeServer();
    const { sync, clock, remote } = client(server);
    await sync.load();
    const linked = { ...stroke("linked"), link: "https://example.com" } as StoredElement;
    sync.update([linked]);
    await clock.runAll();
    sync.update([{ ...touch(linked), isDeleted: true } as StoredElement]);
    await clock.runAll();
    assert.deepEqual(remote, [], "erasing a linked mark hands nothing back");
  });
});
