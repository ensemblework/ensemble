import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ALL_TYPES, arrow, freedraw, image, line, rectangle, text } from "./fixtures.js";
import { BATCH_MAX_ELEMENTS, BATCH_MAX_BYTES, COORD_LIMIT, POINTS_MAX, QUOTE_CONTEXT_MAX, QUOTE_MAX, TEXT_MAX, TOMBSTONE_VERSION_MAX, VERSION_MAX } from "./limits.js";
import { BatchError, isSafeLink, isStorableString, jsonBytes, sanitizeForSave, storableSlice, validateBatch, validateElement, type RefusalCode } from "./validate.js";

function refused(input: unknown, code: RefusalCode): void {
  const result = validateElement(input);
  assert.equal(result.ok, false, `expected a refusal (${code}) for ${JSON.stringify(input)?.slice(0, 200)}`);
  if (!result.ok) {
    assert.equal(result.code, code, result.reason);
    assert.ok(result.reason.length > 0);
    assert.doesNotMatch(result.reason, /—|--/);
  }
}

function accepted(input: unknown): void {
  const result = validateElement(input);
  assert.equal(result.ok, true, result.ok ? "" : result.reason);
}

describe("validateElement: types", () => {
  it("accepts every allowed type as Excalidraw 0.18.1 writes it", () => {
    for (const element of ALL_TYPES) accepted(element);
  });

  it("refuses embeddable, iframe, magicframe, unknown and missing types", () => {
    for (const type of ["embeddable", "iframe", "magicframe", "selection", "laser", "custom"]) refused({ ...rectangle(), type }, "type");
    const { type: _type, ...untyped } = rectangle();
    refused(untyped, "type");
    const embed = validateElement({ ...rectangle(), type: "embeddable", link: "https://example.com" });
    assert.equal(embed.ok, false);
    if (!embed.ok) assert.match(embed.reason, /web pages/);
  });

  it("refuses things that are not elements, and bad ids", () => {
    for (const input of [null, 3, "rect", [], undefined]) refused(input, "shape");
    refused({ ...rectangle(), id: "" }, "id");
    refused({ ...rectangle(), id: "a b" }, "id");
    refused({ ...rectangle(), id: "x".repeat(101) }, "id");
    refused({ ...rectangle(), id: 7 }, "id");
    refused({ ...rectangle(), groupIds: ["ok", "<script>"] }, "id");
    refused({ ...rectangle(), frameId: "../x" }, "id");
  });

  it("refuses fields drawings do not keep", () => {
    refused({ ...rectangle(), html: "<b>x</b>" }, "field");
    refused({ ...rectangle(), points: [[0, 0]] }, "field");
    refused({ ...text(), pressures: [] }, "field");
    refused({ ...arrow(), startBinding: { elementId: "rect1", focus: 0, gap: 0, extra: 1 } }, "field");
  });
});

describe("validateElement: versions", () => {
  it("needs a whole version from 1 to the cap and a 32-bit nonce", () => {
    for (const version of [0, -1, 1.5, VERSION_MAX + 1, "3", null, Number.NaN]) refused({ ...rectangle(), version }, "version");
    for (const versionNonce of [2 ** 31, -(2 ** 31) - 1, 0.5, "1"]) refused({ ...rectangle(), versionNonce }, "version");
    accepted({ ...rectangle(), version: VERSION_MAX, versionNonce: -(2 ** 31) });
    accepted({ ...rectangle(), version: 1, versionNonce: 2 ** 31 - 1 });
  });

  it("accepts a null or base-62 index and refuses anything else", () => {
    accepted({ ...rectangle(), index: null });
    accepted({ ...rectangle(), index: "Zz" });
    refused({ ...rectangle(), index: "a 0" }, "shape");
    refused({ ...rectangle(), index: "" }, "shape");
    refused({ ...rectangle(), index: "a".repeat(1_025) }, "shape");
  });
});

describe("validateElement: bounds", () => {
  it("refuses coordinates, sizes and angles that are not finite or are out of bounds", () => {
    for (const x of [Number.NaN, Number.POSITIVE_INFINITY, COORD_LIMIT + 1, "1", null]) refused({ ...rectangle(), x }, "bounds");
    refused({ ...rectangle(), y: -COORD_LIMIT - 1 }, "bounds");
    refused({ ...rectangle(), width: -1 }, "bounds");
    refused({ ...rectangle(), height: COORD_LIMIT * 2 }, "bounds");
    refused({ ...rectangle(), angle: 100 }, "bounds");
    refused({ ...rectangle(), opacity: 101 }, "bounds");
    refused({ ...rectangle(), strokeWidth: -2 }, "bounds");
    refused({ ...rectangle(), roundness: { type: 9 } }, "bounds");
    refused({ ...text(), fontSize: 0 }, "bounds");
    refused({ ...text(), fontFamily: 2.5 }, "bounds");
    refused({ ...image(), scale: [2, 1] }, "bounds");
    accepted({ ...rectangle(), x: -COORD_LIMIT, y: COORD_LIMIT, angle: 6.28 });
  });

  it("refuses colours that are not colours", () => {
    refused({ ...rectangle(), strokeColor: 'red" onload="alert(1)' }, "shape");
    refused({ ...rectangle(), backgroundColor: "url(javascript:alert(1))" }, "shape");
    accepted({ ...rectangle(), strokeColor: "#ffd43b", backgroundColor: "rgba(255, 212, 59, 0.4)" });
  });

  it("refuses values a field does not take", () => {
    refused({ ...rectangle(), fillStyle: "gradient" }, "shape");
    refused({ ...rectangle(), locked: "yes" }, "shape");
    refused({ ...text(), textAlign: "justify" }, "shape");
    refused({ ...arrow(), endArrowhead: "rocket" }, "shape");
    refused({ ...image(), status: "loading" }, "shape");
  });
});

describe("validateElement: points and pressures", () => {
  const many = (count: number) => Array.from({ length: count }, (_, i) => [i, i / 2] as [number, number]);

  it(`allows up to ${POINTS_MAX} points and refuses more`, () => {
    accepted(freedraw("ink", { points: many(POINTS_MAX), pressures: [] }));
    refused(freedraw("ink", { points: many(POINTS_MAX + 1), pressures: [] }), "points");
    refused(arrow("a", { points: many(POINTS_MAX + 1) }), "points");
  });

  it("refuses points that are not finite pairs", () => {
    refused(freedraw("ink", { points: [[0, 0, 0]] as never, pressures: [] }), "points");
    refused(freedraw("ink", { points: [[0, Number.NaN]], pressures: [] }), "points");
    refused(freedraw("ink", { points: [[COORD_LIMIT + 1, 0]], pressures: [] }), "points");
    refused(freedraw("ink", { points: "0,0" as never }), "points");
    refused({ ...freedraw(), points: undefined }, "field");
    refused(line("l", { points: [["0", 0]] as never }), "points");
  });

  it("needs one pressure per point, or none", () => {
    accepted(freedraw("ink", { pressures: [], simulatePressure: true }));
    const { pressures: _pressures, ...noPressures } = freedraw();
    refused(noPressures, "field");
    refused(freedraw("ink", { pressures: [0.5] }), "points");
    refused(freedraw("ink", { pressures: [0.2, 0.4, 1.5] }), "points");
    refused(freedraw("ink", { pressures: [0.2, 0.4, -0.1] }), "points");
  });
});

describe("validateElement: text", () => {
  it(`allows up to ${TEXT_MAX} characters`, () => {
    accepted(text("t", { text: "x".repeat(TEXT_MAX), originalText: "x".repeat(TEXT_MAX) }));
    refused(text("t", { text: "x".repeat(TEXT_MAX + 1) }), "text");
    refused(text("t", { originalText: "x".repeat(TEXT_MAX + 1) }), "text");
    refused({ ...text(), text: undefined }, "field");
    refused({ ...rectangle("f"), type: "frame", name: "x".repeat(1_001) }, "text");
  });
});

describe("validateElement: customData", () => {
  it("keeps only the ensemble key with its known fields", () => {
    accepted(freedraw("i", { customData: { ensemble: { anchor: { kind: "block", id: "blk_1" }, at: { x: 10, y: 20 }, role: "highlighter" } } }));
    accepted(freedraw("i", { customData: { ensemble: { anchor: { kind: "node", id: "n1", w: 120, h: 60 }, by: "agent" } } }));
    accepted(freedraw("i", { customData: { ensemble: { attached: true } } }));
    accepted(freedraw("i", { customData: {} }));
    refused(freedraw("i", { customData: { library: { name: "x" } } as never }), "custom_data");
    refused(freedraw("i", { customData: { ensemble: { anchor: { kind: "block", id: "b" }, extra: 1 } } as never }), "custom_data");
    refused(freedraw("i", { customData: { ensemble: { role: "background" } } as never }), "custom_data");
    refused(freedraw("i", { customData: { ensemble: { by: "person" } } as never }), "custom_data");
    refused(freedraw("i", { customData: { ensemble: { attached: false } } as never }), "custom_data");
    refused(freedraw("i", { customData: "x" as never }), "custom_data");
  });

  it("accepts text anchors, the column width and an agent change id", () => {
    const text = { kind: "text", block: "blk_1", quote: "revenue", prefix: "Q3 ", suffix: " grew", start: 3, end: 10, lines: 1, w: 70, h: 20 };
    accepted(freedraw("i", { customData: { ensemble: { anchor: text, at: { x: 1, y: 2 }, role: "highlighter" } } as never }));
    accepted(freedraw("i", { customData: { ensemble: { anchor: { ...text, prefix: undefined, suffix: undefined } } } as never }));
    accepted(freedraw("i", { customData: { ensemble: { anchor: { kind: "block", id: "b" }, w: 720, by: "agent", change: "chg_1" } } }));
    refused(freedraw("i", { customData: { ensemble: { anchor: { ...text, quote: "x".repeat(1_001) } } } as never }), "custom_data");
    refused(freedraw("i", { customData: { ensemble: { anchor: { ...text, prefix: "x".repeat(65) } } } as never }), "custom_data");
    refused(freedraw("i", { customData: { ensemble: { anchor: { ...text, suffix: "x".repeat(65) } } } as never }), "custom_data");
    refused(freedraw("i", { customData: { ensemble: { anchor: { ...text, end: 2 } } } as never }), "bounds");
    refused(freedraw("i", { customData: { ensemble: { anchor: { ...text, lines: 0 } } } as never }), "bounds");
    refused(freedraw("i", { customData: { ensemble: { anchor: { ...text, h: 0 } } } as never }), "bounds");
    refused(freedraw("i", { customData: { ensemble: { anchor: { ...text, block: "not an id" } } } as never }), "id");
    refused(freedraw("i", { customData: { ensemble: { anchor: { ...text, color: "red" } } } as never }), "custom_data");
    refused(freedraw("i", { customData: { ensemble: { w: 0 } } as never }), "bounds");
    refused(freedraw("i", { customData: { ensemble: { change: "a b" } } as never }), "id");
  });

  it("refuses bad anchors", () => {
    const anchored = (anchor: unknown) => freedraw("i", { customData: { ensemble: { anchor } } as never });
    refused(anchored({ kind: "file", id: "f" }), "custom_data");
    refused(anchored({ kind: "node", id: "n1", w: 0, h: 10 }), "bounds");
    refused(anchored({ kind: "node", id: "n1", w: 10 }), "bounds");
    refused(anchored({ kind: "block", id: "b", w: 3 }), "custom_data");
    refused(anchored({ kind: "block", id: "bad id" }), "id");
    refused(freedraw("i", { customData: { ensemble: { at: { x: Number.NaN, y: 0 } } } }), "bounds");
  });

  it("keeps a block anchor's line, bounded and checked as a text anchor's quote and context are", () => {
    const line = { quote: "Book the venue", prefix: "Send the invites", suffix: "Order food", start: 16, dy: 28 };
    const anchored = (anchor: unknown) => freedraw("i", { customData: { ensemble: { anchor, w: 720 } } as never });
    accepted(anchored({ kind: "block", id: "b", line }));
    // Prefix and suffix are optional, and so is the line: old clients send plain block anchors.
    accepted(anchored({ kind: "block", id: "b", line: { quote: "Only line", start: 0, dy: 0 } }));
    accepted(anchored({ kind: "block", id: "b", line: { ...line, prefix: "", dy: -4.5 } }));
    accepted(anchored({ kind: "block", id: "b" }));
    refused(anchored({ kind: "block", id: "b", line: "Book the venue" }), "custom_data");
    refused(anchored({ kind: "block", id: "b", line: { ...line, w: 3 } }), "custom_data");
    refused(anchored({ kind: "block", id: "b", line: { ...line, quote: "" } }), "custom_data");
    refused(anchored({ kind: "block", id: "b", line: { ...line, quote: "x".repeat(QUOTE_MAX + 1) } }), "custom_data");
    refused(anchored({ kind: "block", id: "b", line: { ...line, prefix: "x".repeat(QUOTE_CONTEXT_MAX + 1) } }), "custom_data");
    refused(anchored({ kind: "block", id: "b", line: { ...line, suffix: "\u0000" } }), "custom_data");
    // Half an emoji left by a cut is refused; `storableSlice` makes the cut whole.
    refused(anchored({ kind: "block", id: "b", line: { ...line, prefix: "\ud83c" } }), "custom_data");
    refused(anchored({ kind: "block", id: "b", line: { ...line, start: -1 } }), "bounds");
    refused(anchored({ kind: "block", id: "b", line: { quote: "Book", dy: 0 } }), "bounds");
    // `dy`: how far below the block's top the line was, a finite number in the coordinate range.
    refused(anchored({ kind: "block", id: "b", line: { quote: "Book", start: 0 } }), "bounds");
    refused(anchored({ kind: "block", id: "b", line: { ...line, dy: Number.NaN } }), "bounds");
    refused(anchored({ kind: "block", id: "b", line: { ...line, dy: COORD_LIMIT + 1 } }), "bounds");
    refused(anchored({ kind: "block", id: "b", line: { ...line, dy: "28" } }), "bounds");
  });

  it("fits a CJK line at its limits in 4 KB", () => {
    const cjk = (count: number) => "\u6587".repeat(count);
    const line = { quote: cjk(QUOTE_MAX), prefix: cjk(QUOTE_CONTEXT_MAX), suffix: cjk(QUOTE_CONTEXT_MAX), start: 123_456, dy: -98_765.4321 };
    accepted(freedraw("i", { customData: { ensemble: { anchor: { kind: "block", id: "b".repeat(64), line }, at: { x: -123_456.789, y: 98_765.4321 }, w: 720, role: "highlighter", by: "agent", change: "c".repeat(100) } } as never }));
  });

  it("cuts text without leaving half a character", () => {
    const party = "A\u{1F389}B";
    assert.equal(storableSlice(party, 0, 2), "A", "a cut after the first half drops it");
    assert.equal(storableSlice(party, 2), "B", "a cut before the second half drops it");
    assert.equal(storableSlice(party, 0, 3), party.slice(0, 3), "a whole pair stays");
    assert.equal(storableSlice(party, 1, 3), "\u{1F389}");
    for (let start = 0; start <= party.length; start += 1) for (let end = start; end <= party.length; end += 1) assert.ok(isStorableString(storableSlice(party, start, end)), `${start}-${end}`);
  });

  it("fits a full CJK text anchor in 4 KB, and refuses customData over it", () => {
    const cjk = (count: number) => "\u6587".repeat(count);
    const full = { kind: "text", block: "b", quote: cjk(1_000), prefix: cjk(64), suffix: cjk(64), start: 0, end: 1_000, lines: 9, w: 600, h: 200 };
    accepted(freedraw("i", { customData: { ensemble: { anchor: full, at: { x: -123_456.789, y: 98_765.4321 }, w: 720, role: "highlighter", by: "agent", change: "c".repeat(100) } } as never }));
    // A control character is six bytes of JSON, so 1,000 of them pass the character cap and not the byte cap.
    const result = validateElement(freedraw("i", { customData: { ensemble: { anchor: { ...full, quote: "\u0001".repeat(1_000) } } } as never }));
    assert.ok(!result.ok && result.code === "custom_data" && /4 KB/.test(result.reason), result.ok ? "" : result.reason);
  });
});

describe("links", () => {
  it("allows https, http, mailto and Hub paths", () => {
    for (const link of ["https://example.com/a?b=c", "http://example.com", "mailto:mira@fieldnote.example", "/pages/abc", "HTTPS://EXAMPLE.COM"]) {
      assert.ok(isSafeLink(link), link);
      accepted({ ...rectangle(), link });
    }
  });

  it("refuses every other scheme and lookalikes", () => {
    for (const link of [
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      " javascript:alert(1)",
      "java\nscript:alert(1)",
      "\u0000javascript:alert(1)",
      "data:text/html,<b>x</b>",
      "vbscript:x",
      "file:///etc/passwd",
      "//evil.example",
      "/\\evil.example",
      "pages/abc",
      "",
      `https://example.com/${"a".repeat(2_048)}`,
    ]) {
      assert.equal(isSafeLink(link), false, JSON.stringify(link));
      refused({ ...rectangle(), link }, "link");
    }
  });
});

describe("tombstones", () => {
  it("turns a deleted element into its tombstone", () => {
    const result = validateElement({ ...freedraw(), isDeleted: true, version: 9 });
    assert.ok(result.ok);
    if (result.ok) assert.deepEqual(result.element, { id: "ink1", type: "freedraw", version: 9, versionNonce: 987_654_321, index: "a0", isDeleted: true });
  });

  it("accepts the bare tombstone shape and ignores what a deleted element carried", () => {
    accepted({ id: "x1", type: "rectangle", version: 2, versionNonce: 5, index: null, isDeleted: true });
    accepted({ id: "x1", type: "freedraw", version: 2, versionNonce: 5, index: "a1", isDeleted: true, points: "garbage", link: "javascript:x" });
  });

  it("still checks a tombstone's id, type and version", () => {
    refused({ id: "x1", type: "embeddable", version: 2, versionNonce: 5, index: null, isDeleted: true }, "type");
    refused({ id: "x 1", type: "rectangle", version: 2, versionNonce: 5, index: null, isDeleted: true }, "id");
    refused({ id: "x1", type: "rectangle", version: 0, versionNonce: 5, index: null, isDeleted: true }, "version");
  });
});

describe("validateBatch", () => {
  it("refuses a batch that is not a list, too long, or too big", () => {
    assert.throws(() => validateBatch({}), (error: unknown) => error instanceof BatchError && error.code === "not_array");
    assert.throws(
      () => validateBatch(Array.from({ length: BATCH_MAX_ELEMENTS + 1 }, (_, i) => rectangle(`r${i}`))),
      (error: unknown) => error instanceof BatchError && error.code === "too_many",
    );
    assert.throws(() => validateBatch([rectangle()], { bytes: BATCH_MAX_BYTES + 1 }), (error: unknown) => error instanceof BatchError && error.code === "too_large");
    assert.equal(validateBatch(Array.from({ length: BATCH_MAX_ELEMENTS }, (_, i) => rectangle(`r${i}`))).elements.length, BATCH_MAX_ELEMENTS);
  });

  it("reports refused elements by id and lets the rest through", () => {
    const result = validateBatch([rectangle("ok1"), { ...rectangle("bad1"), type: "iframe" }, text("ok2"), "nonsense"]);
    assert.deepEqual(
      result.elements.map((element) => element.id),
      ["ok1", "ok2"],
    );
    assert.deepEqual(
      result.refused.map(({ id, code }) => ({ id, code })),
      [
        { id: "bad1", code: "type" },
        { id: "", code: "shape" },
      ],
    );
  });

  it("keeps one copy per id: the one that wins the merge", () => {
    const result = validateBatch([rectangle("r", { version: 4 }), rectangle("r", { version: 6 }), rectangle("r", { version: 5 })]);
    assert.equal(result.elements.length, 1);
    assert.equal(result.elements[0]?.version, 6);
  });
});

describe("sanitizeForSave", () => {
  it("drops unknown fields and unknown customData before validating", () => {
    const result = sanitizeForSave({
      ...freedraw(),
      somethingNew: 1,
      customData: { library: { x: 1 }, ensemble: { role: "highlighter", stale: true } },
    });
    assert.ok(result.ok, result.ok ? "" : result.reason);
    if (result.ok) {
      assert.equal("somethingNew" in result.element, false);
      assert.deepEqual((result.element as { customData?: unknown }).customData, { ensemble: { role: "highlighter" } });
    }
    const bare = sanitizeForSave({ ...rectangle(), customData: { library: 1 } });
    assert.ok(bare.ok && !("customData" in bare.element));
  });

  it("still refuses what can never be saved", () => {
    const result = sanitizeForSave({ ...rectangle(), type: "embeddable" });
    assert.equal(result.ok, false);
    assert.equal(sanitizeForSave({ ...rectangle(), points: "not a field" }).ok, true, "unknown fields are dropped");
    assert.equal(sanitizeForSave({ ...rectangle(), x: Number.NaN }).ok, false);
  });
});

describe("review fixes", () => {
  it("refuses malformed fractional keys that would break every other client's keyBetween", () => {
    for (const index of ["a", "a00", "0", "A", "Z", "b0", "A00000000000000000000000000"]) refused({ ...rectangle(), index }, "shape");
    for (const index of ["a0", "Zz", "a0V", "b00", null]) accepted({ ...rectangle(), index });
    refused({ ...rectangle(), index: undefined }, "field");
  });

  it("refuses strings the database cannot store: U+0000 and unpaired surrogates", () => {
    assert.equal(isStorableString("a\u0000b"), false);
    assert.equal(isStorableString("a\ud800b"), false);
    assert.equal(isStorableString("a\udc00b"), false);
    assert.equal(isStorableString("\ud83d\ude00 fine"), true);
    for (const bad of ["a\u0000b", "a\ud800b"]) {
      refused(text("t", { text: bad }), "text");
      refused(text("t", { originalText: bad }), "text");
      refused({ ...rectangle("f"), type: "frame", name: bad }, "text");
      refused({ ...rectangle(), link: `https://example.com/${bad}` }, "link");
      const quote = { kind: "text", block: "b", quote: "words", start: 0, end: 5, lines: 1, w: 10, h: 10 };
      refused(freedraw("i", { customData: { ensemble: { anchor: { ...quote, quote: bad } } } as never }), "custom_data");
      refused(freedraw("i", { customData: { ensemble: { anchor: { ...quote, prefix: bad } } } as never }), "custom_data");
      refused(freedraw("i", { customData: { ensemble: { anchor: { ...quote, suffix: bad } } } as never }), "custom_data");
    }
    refused(freedraw("i", { customData: { ensemble: { anchor: { kind: "text", block: "b", quote: "", start: 0, end: 0, lines: 1, w: 1, h: 1 } } } as never }), "custom_data");
  });

  it("lets an element stored at the version cap still be deleted", () => {
    refused({ ...rectangle(), version: VERSION_MAX + 1 }, "version");
    accepted({ ...rectangle(), version: VERSION_MAX + 1, isDeleted: true });
    accepted({ id: "x", type: "rectangle", version: TOMBSTONE_VERSION_MAX, versionNonce: 1, index: null, isDeleted: true });
    refused({ id: "x", type: "rectangle", version: TOMBSTONE_VERSION_MAX + 1, versionNonce: 1, index: null, isDeleted: true }, "version");
  });

  it("gives every refused type a readable reason, prototype names included", () => {
    for (const type of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
      const result = validateElement({ ...rectangle(), type });
      assert.ok(!result.ok && result.code === "type" && typeof result.reason === "string" && result.reason.includes("can't be saved"), type);
    }
  });

  it("needs every field Excalidraw 0.18.1 always writes", () => {
    for (const key of ["strokeWidth", "strokeColor", "opacity", "groupIds", "updated", "locked", "seed", "isDeleted", "width"]) {
      const element: Record<string, unknown> = { ...freedraw() };
      delete element[key];
      refused(element, key === "isDeleted" ? "field" : "field");
    }
    refused({ id: "f", type: "freedraw", version: 1, versionNonce: 0, index: null, x: 0, y: 0, points: [] }, "field");
    const elbow = { ...arrow(), elbowed: true, fixedSegments: null, startIsSpecial: null, endIsSpecial: null };
    accepted(elbow);
    const { fixedSegments: _segments, startIsSpecial: _start, endIsSpecial: _end, ...plainArrow } = elbow;
    accepted({ ...plainArrow, elbowed: false });
    const { customData: _none, ...noCustomData } = freedraw("c", { customData: { ensemble: { role: "highlighter" } } });
    accepted(noCustomData);
  });

  it("refuses control, invisible and reordering characters in links", () => {
    for (const link of ["https://example.com/\u0085x", "https://example.com/\u202egnp.exe", "https://exa\u200bmple.com", "https://example.com/\u2066x", "\ufeffhttps://example.com"]) {
      assert.equal(isSafeLink(link), false, JSON.stringify(link));
    }
    assert.equal(isSafeLink("https://example.com/caf\u00e9"), true);
  });

  it("returns a copy of a live element, not the caller's object", () => {
    const input = freedraw();
    const result = validateElement(input);
    assert.ok(result.ok);
    if (result.ok) {
      assert.notEqual(result.element, input);
      assert.deepEqual(result.element, input);
    }
  });

  it("caps a batch's bytes whether or not the caller measured them", () => {
    const heavy = Array.from({ length: 300 }, (_, i) => text(`t${i}`, { text: "\u6587".repeat(3_000), originalText: "\u6587".repeat(3_000) }));
    assert.ok(jsonBytes(heavy) > BATCH_MAX_BYTES);
    assert.throws(() => validateBatch(heavy), (error: unknown) => error instanceof BatchError && error.code === "too_large");
  });
});

describe("re-review fixes", () => {
  it("gives an older arrow without elbowed a straight arrow's false", () => {
    const { elbowed: _elbowed, ...legacy } = arrow();
    refused(legacy, "field");
    const saved = sanitizeForSave(legacy);
    assert.ok(saved.ok);
    if (saved.ok) assert.equal((saved.element as { elbowed: boolean }).elbowed, false);
    const elbow = sanitizeForSave({ ...arrow(), elbowed: true });
    assert.ok(elbow.ok && (elbow.element as { elbowed: boolean }).elbowed === true);
  });

  it("cleans links before saving instead of losing the element; the server stays strict", () => {
    const marked = { ...rectangle(), link: "\u200ehttps://example.com/a\u202c" };
    refused(marked, "link");
    const cleaned = sanitizeForSave(marked);
    assert.ok(cleaned.ok && (cleaned.element as { link: string }).link === "https://example.com/a");
    for (const link of ["about:blank", "javascript:alert(1)", "\u061c"]) {
      const result = sanitizeForSave({ ...rectangle(), link });
      assert.ok(result.ok && (result.element as { link: null }).link === null, link);
    }
    assert.equal(isSafeLink("https://example.com/\u061cx"), false);
  });

  it("repeats only printable ASCII of the input in a refusal", () => {
    const badKey = validateElement({ ...rectangle(), ["\u0000x\ud800"]: 1 });
    assert.ok(!badKey.ok && badKey.reason.startsWith("?x? is not a field"), badKey.ok ? "" : badKey.reason);
    const badType = validateElement({ ...rectangle(), type: "w\u0000t" });
    assert.ok(!badType.ok && badType.reason.includes("w?t"));
    const batch = validateBatch([{ ...rectangle(), id: "bad\u0000id", type: "iframe" }]);
    assert.deepEqual(batch.refused.map((row) => row.id), [""], "an id that is not well formed is not repeated");
    for (const row of [badKey, badType]) if (!row.ok) assert.ok(isStorableString(row.reason));
  });
});
