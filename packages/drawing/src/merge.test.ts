import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { freedraw, rectangle } from "./fixtures.js";
import { dedupeById, liveElements, reconcile, toTombstone, wins } from "./merge.js";
import type { StoredElement } from "./types.js";
import { validateElement } from "./validate.js";

const v = (version: number, versionNonce: number) => ({ id: "e", version, versionNonce });

describe("wins", () => {
  it("keeps the higher version", () => {
    assert.equal(wins(v(5, 900), v(4, 1)), true);
    assert.equal(wins(v(4, 1), v(5, 900)), false);
  });

  it("gives a version tie to the lower nonce", () => {
    assert.equal(wins(v(5, 10), v(5, 20)), true);
    assert.equal(wins(v(5, 20), v(5, 10)), false);
    assert.equal(wins(v(5, -3), v(5, 0)), true);
  });

  it("treats the same version and nonce as the same edit", () => {
    assert.equal(wins(v(5, 10), v(5, 10)), false);
  });

  it("always wins over nothing", () => {
    assert.equal(wins(v(1, 0), undefined), true);
    assert.equal(wins(v(1, 0), null), true);
  });

  it("agrees whichever side asks: exactly one of two different copies wins", () => {
    const copies = [v(3, 1), v(3, 2), v(4, 0), v(2, 99)];
    for (const a of copies) {
      for (const b of copies) {
        if (a === b) continue;
        assert.notEqual(wins(a, b), wins(b, a), `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
      }
    }
  });
});

describe("tombstones", () => {
  it("keep only what the merge needs", () => {
    const stone = toTombstone({ ...freedraw("ink", { version: 8 }), isDeleted: true } as never);
    assert.deepEqual(stone, { id: "ink", type: "freedraw", version: 8, versionNonce: 987_654_321, index: "a0", isDeleted: true });
    assert.ok(validateElement(stone).ok);
  });

  it("are not undone by an older write", () => {
    const deleted = toTombstone(rectangle("r", { version: 5 }));
    const stale = rectangle("r", { version: 4 });
    const { elements, applied } = reconcile<StoredElement>([deleted], [stale]);
    assert.equal(applied.length, 0);
    assert.equal(elements[0]?.isDeleted, true);
  });

  it("at the same version, the lower nonce wins between a tombstone and an edit (Excalidraw's rule)", () => {
    const stone = { ...toTombstone(rectangle("r", { version: 5 })), versionNonce: 100 };
    const edit = rectangle("r", { version: 5, versionNonce: 50 });
    assert.equal(reconcile<StoredElement>([stone], [edit]).elements[0]?.isDeleted, false, "the edit's lower nonce resurrects it");
    assert.equal(reconcile<StoredElement>([edit], [stone]).elements[0]?.isDeleted, false);
    const lowStone = { ...stone, versionNonce: 10 };
    assert.equal(reconcile<StoredElement>([edit], [lowStone]).elements[0]?.isDeleted, true);
  });

  it("lose to a newer edit made after the delete (Excalidraw's rule, accepted by the plan)", () => {
    const deleted = toTombstone(rectangle("r", { version: 5 }));
    const editedOffline = rectangle("r", { version: 6 });
    const { elements } = reconcile<StoredElement>([deleted], [editedOffline]);
    assert.equal(elements[0]?.isDeleted, false);
  });

  it("are left out of live elements", () => {
    assert.deepEqual(
      liveElements([rectangle("a"), toTombstone(rectangle("b"))]).map((element) => element.id),
      ["a"],
    );
  });
});

describe("reconcile", () => {
  it("applies remote copies that win and keeps local ones that win", () => {
    const local: StoredElement[] = [rectangle("a", { version: 3 }), rectangle("b", { version: 7 }), freedraw("c", { index: "a2" })];
    const remote: StoredElement[] = [rectangle("a", { version: 4, index: "a1" }), rectangle("b", { version: 6 }), freedraw("d", { index: "a3" })];
    const { elements, applied } = reconcile(local, remote);
    assert.deepEqual(
      applied.map((element) => element.id),
      ["a", "d"],
    );
    assert.equal(elements.find((element) => element.id === "a")?.version, 4);
    assert.equal(elements.find((element) => element.id === "b")?.version, 7);
    assert.deepEqual(
      elements.map((element) => element.id),
      ["b", "a", "c", "d"],
    );
  });

  it("accepts a map as the local side", () => {
    const local = new Map<string, StoredElement>([["a", rectangle("a", { version: 1 })]]);
    const { elements } = reconcile(local, [rectangle("a", { version: 2 })]);
    assert.equal(elements[0]?.version, 2);
  });

  it("keeps elements the person is changing", () => {
    const { elements, applied } = reconcile([shape(3)], [shape(9)], { keepLocal: (id) => id === "t" });
    assert.equal(applied.length, 0);
    assert.equal(elements[0]?.version, 3);
  });

  it("converges: two clients applying each other's edits in any order end up equal", () => {
    const a: StoredElement[] = [rectangle("x", { version: 2, versionNonce: 50 }), freedraw("y", { version: 1 })];
    const b: StoredElement[] = [rectangle("x", { version: 2, versionNonce: 10 }), toTombstone(freedraw("y", { version: 2 })), rectangle("z", { index: "a5" })];
    const left = reconcile(a, b).elements;
    const right = reconcile(b, a).elements;
    assert.deepEqual(left, right);
    assert.equal(left.find((element) => element.id === "x")?.versionNonce, 10);
    assert.equal(left.find((element) => element.id === "y")?.isDeleted, true);
  });
});

function shape(version: number): StoredElement {
  return rectangle("t", { version });
}

describe("dedupeById", () => {
  it("keeps the winning copy of each id", () => {
    const out = dedupeById([v(2, 5), v(3, 9), v(3, 4), { id: "f", version: 1, versionNonce: 1 }]);
    assert.deepEqual(out, [v(3, 4), { id: "f", version: 1, versionNonce: 1 }]);
  });
});

describe("convergence", () => {
  /** A small deterministic generator, so a failure names its seed. */
  function random(seed: number) {
    let state = seed >>> 0;
    return () => {
      state = (state * 1_664_525 + 1_013_904_223) >>> 0;
      return state / 2 ** 32;
    };
  }

  function permutations<T>(items: T[]): T[][] {
    if (items.length <= 1) return [items];
    return items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));
  }

  it("three replicas reach the same state in every order, and the server's dedupe-then-wins agrees", () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const next = random(seed);
      const ids = ["a", "b", "c"];
      const replicas = [0, 1, 2].map(() =>
        ids.flatMap((id): StoredElement[] => {
          if (next() < 0.25) return [];
          // Same version and nonce means the same edit, as with Excalidraw's random 31-bit nonces; versions still tie often.
          const element = rectangle(id, { version: 1 + Math.floor(next() * 3), versionNonce: Math.floor(next() * 2 ** 31), index: `a${ids.indexOf(id)}` });
          return [next() < 0.3 ? toTombstone(element) : element];
        }),
      );
      const results = permutations(replicas).map((order) => order.reduce<StoredElement[]>((state, batch) => reconcile(state, batch).elements, []));
      for (const result of results) assert.deepEqual(result, results[0], `seed ${seed}`);
      const server = dedupeById(replicas.flat());
      const sorted = (list: StoredElement[]) => [...list].sort((x, y) => x.id.localeCompare(y.id));
      assert.deepEqual(sorted(server), sorted(results[0]!), `seed ${seed}: server`);
    }
  });
});
