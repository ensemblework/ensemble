import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { newFreedraw, touch } from "@ensemble/drawing";
import { OUTBOX_DB, openOutbox } from "./outbox";

const stroke = (id: string, version = 1) => newFreedraw({ id, version, index: "a0", points: [[0, 0], [2, 3]] });

describe("the IndexedDB outbox", () => {
  it("keeps the winning copy per scope, canvas and element, and settles only the versions sent", async () => {
    const outbox = await openOutbox();
    assert.ok(outbox, "fake-indexeddb provides IndexedDB");
    assert.equal(await openOutbox(), outbox, "one outbox per page load");
    const first = stroke("s1");
    const newer = touch(first);
    const second = stroke("s2");
    await outbox.put("acct:space", "page:p1:0", [first, second], 1_000);
    await outbox.put("acct:space", "page:p1:0", [newer], 2_000);
    await outbox.put("acct:space", "page:p1:0", [first], 3_000);
    await outbox.put("acct:space", "page:p2:0", [stroke("other")]);
    await outbox.put("acct:other", "page:p1:0", [stroke("theirs")]);
    const listed = await outbox.list("acct:space", "page:p1:0");
    assert.deepEqual(listed.map((row) => [row.id, row.element.version]).sort(), [["s1", 2], ["s2", 1]]);
    assert.equal(listed.find((row) => row.id === "s1")?.savedAt, 2_000, "an older copy does not replace a newer one");

    // Settling the copy that was sent leaves an edit made since.
    await outbox.settle("acct:space", "page:p1:0", [first, second]);
    assert.deepEqual((await outbox.list("acct:space", "page:p1:0")).map((row) => row.id), ["s1"]);
    await outbox.settle("acct:space", "page:p1:0", [newer]);
    assert.deepEqual(await outbox.list("acct:space", "page:p1:0"), []);

    assert.deepEqual((await outbox.pages("acct:space")).sort((a, b) => a.pageId.localeCompare(b.pageId)), [{ pageId: "page:p2:0", count: 1 }]);
    await outbox.clear("acct:space", "page:p2:0");
    assert.deepEqual(await outbox.pages("acct:space"), []);
    assert.equal((await outbox.list("acct:other", "page:p1:0")).length, 1, "another scope's entries stay");
    await outbox.clear("acct:other");
    assert.deepEqual(await outbox.pages("acct:other"), []);
    assert.equal(OUTBOX_DB, "ensemble-draw");
  });
});
