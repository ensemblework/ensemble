import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import { fileFormat } from "@ensemble/shared-types";
import { annotatable } from "./annotate.js";

test("Annotate is offered on PDFs, raster pictures, and PowerPoint decks the preview shows", () => {
  for (const name of ["deck.pdf", "plan.png", "photo.jpg", "photo.jpeg", "loop.gif", "shot.webp", "shot.avif", "scan.bmp", "review.pptx"]) {
    assert.equal(annotatable(fileFormat(name)), true, name);
  }
});

test("Annotate is not offered on Word, spreadsheets, media, archives, code, text, SVG, icons, HEIC, TIFF, or old decks", () => {
  for (const name of ["notes.docx", "notes.doc", "budget.xlsx", "rows.csv", "talk.mp3", "demo.mp4", "bundle.zip", "app.ts", "readme.md", "logo.svg", "favicon.ico", "photo.heic", "scan.tif", "scan.tiff", "old.ppt", "talk.key", "unknown.bin"]) {
    assert.equal(annotatable(fileFormat(name)), false, name);
  }
});
