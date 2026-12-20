import assert from "node:assert/strict";
import test from "node:test";
import { parseDiagram } from "@ensemble/block-diagrams";
import { anchorElement, newFreedraw } from "@ensemble/drawing";
import { diagramSvg, exportScale } from "./export-image";

test("exports draw the diagram's ink over it: on its block's box as drawn, left out when the block is gone", () => {
  const { model } = parseDiagram(`node a "Alpha"
layout
  a 300 200 320 64
`);
  const stroke = newFreedraw({ x: 0, y: 0, points: [[0, 0], [30, 6]], pressures: [], strokeColor: "#1e1e1e", strokeWidth: 0.5 });
  // Drawn when block a was 160 wide at (40, 48); it has since moved and doubled in width.
  const onA = anchorElement({ ...stroke, id: "on-a" }, { kind: "node", id: "a", w: 160, h: 64 }, { x: 40, y: 48, w: 160, h: 64 }, { x: 50, y: 58 });
  const onGone = anchorElement({ ...stroke, id: "on-gone" }, { kind: "node", id: "gone", w: 160, h: 64 }, { x: 0, y: 0, w: 160, h: 64 }, { x: 5, y: 5 });
  const free = { ...stroke, id: "free", x: -200, y: -100 };

  const light = diagramSvg(model, "light", [onA, onGone, free]);
  const ink = /<g>(<path [^]*?)<\/g><\/svg>/.exec(light)?.[1] ?? "";
  assert.equal((ink.match(/<path /g) ?? []).length, 2);
  assert.ok(ink.includes('transform="translate(320 210) scale(2 1)"'), "ink follows its block and stretches with it");
  assert.ok(ink.includes('fill="#1e1e1e"'));
  const [x, y] = /viewBox="([^"]+)"/.exec(light)![1]!.split(" ").map(Number);
  assert.ok(x! < -200 && y! < -100, "the picture takes in ink beyond the blocks");
  assert.ok(diagramSvg(model, "dark", [onA]).includes('fill="#d3d3d3"'), "pens take the dark theme's colour");
  assert.equal(diagramSvg(model, "light", []), diagramSvg(model, "light"), "no ink, the same picture as before");
});

test("a picture widened by far-away ink stays inside the browser's canvas limits", () => {
  assert.equal(exportScale(800, 600), 2);
  const wide = exportScale(40_000, 600);
  assert.ok(wide * 40_000 <= 16_384 && wide > 0, "no side past 16,384 px");
  const big = exportScale(6_000, 6_000);
  assert.ok(big * big * 36_000_000 <= 16_000_001, "no more than about 16 M pixels");
});

test("every download leaves as a blob: address, never data: (the Linux app's window refuses data: addresses)", async () => {
  const saved: Array<{ href: string; name: string }> = [];
  const globals = globalThis as Record<string, unknown>;
  const before = { document: globals.document, Image: globals.Image, window: globals.window };
  globals.window = { setTimeout: () => 0 };
  globals.Image = class {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      queueMicrotask(() => this.onload?.());
    }
  };
  globals.document = {
    documentElement: { dataset: { theme: "light" } },
    body: { appendChild() {} },
    createElement(tag: string) {
      if (tag === "a") return { href: "", download: "", click() { saved.push({ href: this.href, name: this.download }); }, remove() {} };
      return {
        width: 0,
        height: 0,
        getContext: () => ({ fillStyle: "", fillRect() {}, drawImage() {} }),
        toDataURL: () => "data:image/png;base64,AAAA",
        toBlob(done: (blob: Blob | null) => void, type: string) {
          done(new Blob(["picture"], { type }));
        },
      };
    },
  };
  try {
    const { downloadDiagram } = await import("./export-image");
    const { model } = parseDiagram(`title Login flow\nnode a "Alpha"\nnode b "Beta"\nedge a > b`);
    for (const kind of ["svg", "png", "jpg"] as const) await downloadDiagram(model, kind);
    assert.deepEqual(saved.map((row) => row.name), ["login-flow.svg", "login-flow.png", "login-flow.jpg"]);
    for (const row of saved) assert.match(row.href, /^blob:/, `${row.name} is saved from a blob: address`);
  } finally {
    Object.assign(globals, before);
  }
});
