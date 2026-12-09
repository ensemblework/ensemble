/**
 * Annotation on a file's own screen with synthesised pen input (Chrome DevTools Protocol
 * `Input.dispatchMouseEvent` with `pointerType: "pen"`), on the dev-only harness at /dev/annotate (sample
 * files made in the browser, the drawing routes in memory). It checks what W5 adds: ink on a PDF page, a
 * picture, and a slide, in that page's own units; the ink staying on its page through the viewer's zoom and
 * scroll; the file's drawing made with every page's size; Annotate letting a mouse draw; the changed-file
 * notice; no Files request; and the original's bytes unchanged. Safari and Apple Pencil need a device.
 *
 * Run against `next dev`: node apps/hub-web/e2e/annotate-pen.mjs
 * HUB_WEB=<origin> to point elsewhere; SHOTS=<dir> to also save screenshots, light and dark, desktop and iPad.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const WEB = process.env.HUB_WEB ?? "http://127.0.0.1:3000";
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const SHOTS = process.env.SHOTS ?? "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });

async function open(file, { width = 1280, height = 900, theme = "light", changed = false, touch = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: touch });
  const page = await context.newPage();
  const errors = [];
  const api = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) api.push(`${request.method()} ${url.pathname}`);
  });
  await page.goto(`${WEB}/dev/annotate?file=${file}&theme=${theme}${changed ? "&changed=1" : ""}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__annotate, null, { timeout: 120_000 });
  const cdp = await context.newCDPSession(page);
  return { context, page, cdp, errors, api };
}

/** A pen stroke: hover in, press, move with changing force, lift. */
async function pen(cdp, points, { pointerType = "pen" } = {}) {
  const force = (i, n) => 0.2 + 0.4 * Math.sin((Math.PI * i) / Math.max(1, n - 1));
  const [x0, y0] = points[0];
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y: y0, button: "none", buttons: 0, pointerType });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: y0, button: "left", buttons: 1, clickCount: 1, pointerType, force: force(0, points.length) });
  for (let i = 1; i < points.length; i += 1) {
    const [x, y] = points[i];
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1, pointerType, force: force(i, points.length) });
  }
  const [x1, y1] = points[points.length - 1];
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x1, y: y1, button: "left", buttons: 0, clickCount: 1, pointerType, force: 0 });
}

const line = (x0, y0, x1, y1, n = 18) => Array.from({ length: n }, (_, i) => [x0 + ((x1 - x0) * i) / (n - 1), y0 + ((y1 - y0) * i) / (n - 1)]);
const ellipse = (cx, cy, rx, ry, n = 40) => Array.from({ length: n }, (_, i) => [cx + rx * Math.cos((2 * Math.PI * 1.06 * i) / n), cy + ry * Math.sin((2 * Math.PI * 1.06 * i) / n)]);

/** The box of a frame's strokes relative to its page's box, as fractions: unchanged when the ink stays on its page. */
async function strokeOnPage(page, frame, pageSelector) {
  return page.evaluate(
    ({ frame, pageSelector }) => {
      const svg = document.querySelector(`[data-ink-frame="${frame}"]`);
      const host = document.querySelector(pageSelector);
      const paths = svg ? [...svg.querySelectorAll("path")] : [];
      if (!svg || !host || !paths.length) return null;
      const boxes = paths.map((path) => path.getBoundingClientRect()).filter((rect) => rect.width || rect.height);
      if (!boxes.length) return null;
      const left = Math.min(...boxes.map((b) => b.left));
      const top = Math.min(...boxes.map((b) => b.top));
      const right = Math.max(...boxes.map((b) => b.right));
      const bottom = Math.max(...boxes.map((b) => b.bottom));
      const p = host.getBoundingClientRect();
      return { x: (left - p.left) / p.width, y: (top - p.top) / p.height, w: (right - left) / p.width, h: (bottom - top) / p.height, pageWidth: p.width };
    },
    { frame, pageSelector },
  );
}

function sameSpot(a, b, label) {
  assert.ok(a && b, `${label}: strokes are drawn`);
  for (const key of ["x", "y", "w", "h"]) assert.ok(Math.abs(a[key] - b[key]) < 0.012, `${label}: ${key} ${a[key].toFixed(4)} vs ${b[key].toFixed(4)}`);
}

async function requests(page) {
  return page.evaluate(() => window.__annotate.requests.map((r) => ({ method: r.method, pageId: r.pageId ?? null, pages: r.pages ?? null, sizes: r.sizes ?? null, elements: r.elements ?? null })));
}

async function elements(page, index) {
  return page.evaluate((i) => window.__annotate.elements(i).filter((e) => !e.isDeleted).map((e) => ({ x: e.x, y: e.y, width: e.width, height: e.height, points: e.points.length, pressures: e.pressures?.length ?? 0 })), index);
}

async function waitWrites(page, count) {
  await page.waitForFunction((n) => window.__annotate.requests.filter((r) => r.method === "write").length >= n, count, { timeout: 15_000 });
}

async function unchanged(page) {
  const { original, current } = await page.evaluate(async () => ({ original: window.__annotate.original, current: await window.__annotate.current() }));
  assert.equal(current, original, "the original's bytes are unchanged");
}

async function noFilesCalls(api) {
  assert.deepEqual(
    api.filter((call) => !call.startsWith("GET /api/shell")),
    [],
    "annotation asks Files for nothing: no row is made, nothing uploaded",
  );
}

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

// ── PDF ────────────────────────────────────────────────────────────
{
  const { context, page, cdp, errors, api } = await open("pdf");
  await page.locator('[data-pdf-page="1"] canvas').waitFor({ timeout: 60_000 });
  await page.waitForSelector('[data-ink-frame="file:harness-pdf:0"]', { state: "attached", timeout: 20_000 });
  assert.equal(await page.locator(".ink-row").count(), 0, "no tool row before a pen is seen");

  // A pen circles a clause on page 1 without pressing Annotate.
  const box = await page.locator('[data-pdf-page="1"]').boundingBox();
  await pen(cdp, ellipse(box.x + box.width * 0.42, box.y + box.height * 0.3, box.width * 0.2, box.height * 0.03));
  await waitWrites(page, 1);
  assert.ok(await page.locator(".ink-row").isVisible(), "the tool row shows once a pen is seen");
  const sent = await requests(page);
  const made = sent.find((r) => r.method === "open");
  assert.equal(made?.pages, 3, "the file's drawing is made with all three pages");
  assert.deepEqual(made.sizes, [{ width: 612, height: 792 }, { width: 612, height: 792 }, { width: 792, height: 612 }], "each page's size in PDF points");
  assert.ok(sent.some((r) => r.method === "write" && r.pageId === "harness-page-0"), "the stroke is written to page 1's drawing page");
  const [mark] = await elements(page, 0);
  assert.ok(mark && mark.points > 10 && mark.pressures === mark.points, "the stroke keeps its points and pressures");
  assert.ok(mark.x > 0 && mark.x < 612 && mark.y > 0 && mark.y < 792, `the stroke is in page points (${mark.x}, ${mark.y})`);
  await shot(page, "pdf-desktop-light-pen");

  // Zoom in twice and scroll: the circle stays on its words.
  const before = await strokeOnPage(page, "file:harness-pdf:0", '[data-pdf-page="1"]');
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.waitForTimeout(400);
  const zoomed = await strokeOnPage(page, "file:harness-pdf:0", '[data-pdf-page="1"]');
  assert.ok(zoomed.pageWidth > before.pageWidth * 1.1, "the page grew");
  sameSpot(before, zoomed, "after zoom");
  await page.evaluate(() => {
    const scroller = document.querySelector("[data-pdf-viewer] .overflow-auto");
    scroller.scrollTop += 250;
  });
  await page.waitForTimeout(200);
  sameSpot(before, await strokeOnPage(page, "file:harness-pdf:0", '[data-pdf-page="1"]'), "after scroll");
  await shot(page, "pdf-desktop-light-zoomed");

  // Without Annotate a mouse selects and scrolls; with it, a mouse draws.
  await page.getByRole("button", { name: "Fit width" }).click();
  await page.evaluate(() => {
    document.querySelector("[data-pdf-viewer] .overflow-auto").scrollTop = 0;
  });
  await page.waitForTimeout(300);
  const writes = (await requests(page)).filter((r) => r.method === "write").length;
  const p1 = await page.locator('[data-pdf-page="1"]').boundingBox();
  await pen(cdp, line(p1.x + p1.width * 0.2, p1.y + p1.height * 0.42, p1.x + p1.width * 0.6, p1.y + p1.height * 0.42), { pointerType: "mouse" });
  await page.waitForTimeout(600);
  assert.equal((await requests(page)).filter((r) => r.method === "write").length, writes, "a mouse does not draw before Annotate");
  await page.locator("[data-annotate]").click();
  assert.equal(await page.locator("[data-annotate]").getAttribute("aria-pressed"), "true");
  await pen(cdp, line(p1.x + p1.width * 0.2, p1.y + p1.height * 0.42, p1.x + p1.width * 0.6, p1.y + p1.height * 0.42), { pointerType: "mouse" });
  await waitWrites(page, writes + 1);
  assert.equal((await elements(page, 0)).length, 2, "with Annotate on, a mouse draws");
  await page.locator("[data-annotate]").click();
  assert.equal(await page.locator("[data-annotate]").getAttribute("aria-pressed"), "false");

  // The landscape last page gets its own drawing page.
  await page.locator('input[aria-label="Page number"]').fill("3");
  await page.locator('input[aria-label="Page number"]').press("Enter");
  await page.locator('[data-pdf-page="3"] canvas').waitFor();
  await page.waitForSelector('[data-ink-frame="file:harness-pdf:2"]', { state: "attached" });
  await page.waitForTimeout(400);
  const p3 = await page.locator('[data-pdf-page="3"]').boundingBox();
  await pen(cdp, line(p3.x + p3.width * 0.15, p3.y + p3.height * 0.3, p3.x + p3.width * 0.7, p3.y + p3.height * 0.32));
  await page.waitForFunction(() => window.__annotate.elements(2).length === 1, null, { timeout: 15_000 });
  const [last] = await elements(page, 2);
  assert.ok(last.x < 792 && last.y < 612, "page 3's stroke is in its own landscape points");

  // ⌘Z right after writing is the ink's (a pen stroke never moves focus); a press on a host control hands it back.
  const live = (index) => page.evaluate((i) => window.__annotate.elements(i).filter((e) => !e.isDeleted).length, index);
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("Control+z");
  await page.waitForFunction(() => window.__annotate.elements(2).every((e) => e.isDeleted), null, { timeout: 15_000 });
  await page.keyboard.press("Control+Shift+z");
  await page.waitForFunction(() => window.__annotate.elements(2).some((e) => !e.isDeleted), null, { timeout: 15_000 });
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(800);
  assert.equal(await live(2), 1, "after a press on Zoom in, ⌘Z is not the ink's");

  await unchanged(page);
  await noFilesCalls(api);
  assert.deepEqual(errors, [], "no page errors");
  await context.close();
  console.log("ok  PDF: pen draws on its page, ink stays through zoom and scroll, Annotate lets a mouse draw, page sizes sent, ⌘Z follows the undo rules");
}

// ── Picture ────────────────────────────────────────────────────────
{
  const { context, page, cdp, errors, api } = await open("image");
  const picture = page.locator(".image-stage-picture");
  await picture.waitFor({ timeout: 60_000 });
  await page.waitForSelector('[data-ink-frame="file:harness-image:0"]', { state: "attached", timeout: 20_000 });
  const box = await picture.boundingBox();
  await pen(cdp, ellipse(box.x + box.width * 0.3, box.y + box.height * 0.44, box.width * 0.13, box.height * 0.06));
  await waitWrites(page, 1);
  const made = (await requests(page)).find((r) => r.method === "open");
  assert.deepEqual(made.sizes, [{ width: 1200, height: 800 }], "one page, in the picture's pixels");
  const [mark] = await elements(page, 0);
  assert.ok(mark.x > 0 && mark.x < 1200 && mark.y > 0 && mark.y < 800, "the stroke is in picture pixels");
  const fit = await strokeOnPage(page, "file:harness-image:0", ".image-stage-picture");
  await shot(page, "image-desktop-light-pen");
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.waitForTimeout(400);
  const full = await strokeOnPage(page, "file:harness-image:0", ".image-stage-picture");
  assert.ok(full.pageWidth > fit.pageWidth * 1.1, "the picture grew");
  sameSpot(fit, full, "picture zoomed in");
  await page.evaluate(() => {
    const scroller = document.querySelector(".image-stage-scroll");
    scroller.scrollTop += 120;
    scroller.scrollLeft += 80;
  });
  await page.waitForTimeout(200);
  sameSpot(fit, await strokeOnPage(page, "file:harness-image:0", ".image-stage-picture"), "picture scrolled");
  await unchanged(page);
  await noFilesCalls(api);
  assert.deepEqual(errors, [], "no page errors");
  await context.close();
  console.log("ok  Picture: pen draws in picture pixels, ink stays through zoom and scroll");
}

// ── Slides ─────────────────────────────────────────────────────────
{
  const { context, page, cdp, errors, api } = await open("pptx");
  const slide = page.locator('[data-slide="1"]:has([data-ink-frame])');
  await slide.waitFor({ timeout: 60_000 });
  await page.waitForSelector('[data-ink-frame="file:harness-pptx:0"]', { state: "attached", timeout: 20_000 });
  const box = await slide.boundingBox();
  await pen(cdp, line(box.x + box.width * 0.08, box.y + box.height * 0.42, box.x + box.width * 0.55, box.y + box.height * 0.43));
  await waitWrites(page, 1);
  const made = (await requests(page)).find((r) => r.method === "open");
  assert.deepEqual(made.sizes, [{ width: 1280, height: 720 }, { width: 1280, height: 720 }], "one page per slide, in slide units");
  const [mark] = await elements(page, 0);
  assert.ok(mark.x > 0 && mark.x < 1280 && mark.y > 0 && mark.y < 720, "the stroke is in slide units");
  await shot(page, "pptx-desktop-light-pen");
  const onFirst = await strokeOnPage(page, "file:harness-pptx:0", '[data-slide="1"]:has([data-ink-frame])');
  await page.getByRole("button", { name: "Next slide" }).click();
  await page.waitForSelector('[data-ink-frame="file:harness-pptx:1"]', { state: "attached" });
  assert.equal(await page.locator('[data-ink-frame="file:harness-pptx:1"] path').count(), 0, "slide 2 has none of slide 1's ink");
  await page.getByRole("button", { name: "Previous slide" }).click();
  await page.waitForSelector('[data-ink-frame="file:harness-pptx:0"] path');
  sameSpot(onFirst, await strokeOnPage(page, "file:harness-pptx:0", '[data-slide="1"]:has([data-ink-frame])'), "slide 1 again");
  // A narrower window draws the slide smaller: the ink shrinks with it.
  await page.setViewportSize({ width: 900, height: 700 });
  await page.waitForTimeout(500);
  sameSpot(onFirst, await strokeOnPage(page, "file:harness-pptx:0", '[data-slide="1"]:has([data-ink-frame])'), "slide resized");
  await unchanged(page);
  await noFilesCalls(api);
  assert.deepEqual(errors, [], "no page errors");
  await context.close();
  console.log("ok  Slides: pen draws on the slide in slide units, each slide keeps its own ink");
}

// ── The original changed ───────────────────────────────────────────
{
  const { context, page, errors } = await open("pdf", { changed: true });
  await page.locator("[data-file-ink-changed]").waitFor({ timeout: 30_000 });
  assert.match(await page.locator("[data-file-ink-changed]").innerText(), /This file changed after these marks were made/);
  assert.deepEqual(errors, [], "no page errors");
  await context.close();
  console.log("ok  Changed original: the notice shows");
}

// ── Screenshots: light and dark, desktop and iPad ──────────────────
if (SHOTS) {
  for (const theme of ["light", "dark"]) {
    for (const [device, width, height] of [
      ["desktop", 1280, 900],
      ["ipad", 1024, 1366],
    ]) {
      for (const file of ["pdf", "image", "pptx"]) {
        const { context, page, cdp } = await open(file, { width, height, theme });
        const target = file === "pdf" ? '[data-pdf-page="1"]' : file === "image" ? ".image-stage-picture" : '[data-slide="1"]:has([data-ink-frame])';
        await page.locator(target).waitFor({ timeout: 60_000 });
        await page.waitForTimeout(1500);
        const b = await page.locator(target).boundingBox();
        await pen(cdp, ellipse(b.x + b.width * 0.4, b.y + b.height * (file === "pdf" ? 0.3 : 0.44), b.width * 0.18, b.height * (file === "pdf" ? 0.03 : 0.07)));
        await pen(cdp, line(b.x + b.width * 0.2, b.y + b.height * (file === "pdf" ? 0.375 : 0.6), b.x + b.width * 0.62, b.y + b.height * (file === "pdf" ? 0.375 : 0.6)));
        await page.waitForTimeout(500);
        await shot(page, `${file}-${device}-${theme}`);
        await context.close();
      }
    }
  }
  console.log(`ok  Screenshots in ${SHOTS}`);
}

await browser.close();
