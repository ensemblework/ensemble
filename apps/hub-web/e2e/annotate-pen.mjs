/**
 * Annotation on a file's own screen with synthesised pen input (Chrome DevTools Protocol
 * `Input.dispatchMouseEvent` with `pointerType: "pen"`), on the dev-only harness at /dev/annotate (sample files
 * made in the browser). The harness uses the real drawing client (`drawApi`); this script answers `/api/shell`
 * and `/api/drawings/**` from its own store with `page.route`, records the method and path of every call, and
 * refuses anything else. It checks:
 * - ink on a PDF page, a picture and a slide, in that page's own units, staying on its page through zoom and scroll;
 * - the file's drawing made with every page's size on the first stroke; Annotate letting a mouse draw; Esc;
 * - the same on-screen pen thickness on a PDF, a slide and a 4,000 px picture;
 * - a long PDF mounting only a few frames, and undo still working on a page scrolled away;
 * - a view-only viewer seeing marks and drawing nothing; the save status, a refusal, and the changed-file notice;
 * - no Files request and the original's bytes unchanged.
 * Safari and Apple Pencil need a device.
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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, label, timeout = 15_000) {
  const end = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out: ${label}`);
    await sleep(50);
  }
}

/** The drawing routes for one file target, in memory: the same answers as hub-api's `/api/drawings/file/:id`. */
function drawingStore() {
  const files = new Map();
  const calls = [];
  const state = { mode: "ok" };
  const stamp = new Date().toISOString();
  const live = (page) => [...page.rows.values()].filter((row) => !row.element.isDeleted);
  const summary = (doc, page) => ({
    id: page.id,
    documentId: doc.id,
    position: String(page.index).padStart(5, "0"),
    title: "",
    seq: page.seq,
    sourcePageIndex: page.index,
    pageWidth: page.width,
    pageHeight: page.height,
    elementCount: live(page).length,
    lastInput: null,
    thumbnailSeq: null,
    updatedAt: stamp,
    archivedAt: null,
  });
  const view = (doc) => ({ id: doc.id, kind: "file", targetId: doc.fileId, title: "", sourceSha256: "s", sourceChanged: doc.changed, createdAt: stamp, updatedAt: stamp, archivedAt: null, pages: doc.pages.map((page) => summary(doc, page)) });
  const pageView = (doc, page) => ({ ...summary(doc, page), settings: {}, approxBytes: 0, sweptThroughSeq: 0, budget: { elements: 2000, limit: 4000 } });
  const target = (fileId) => ({ kind: "file", id: fileId, taskId: null, title: "" });
  const wins = (a, b) => !b || a.version > b.version || (a.version === b.version && a.versionNonce < b.versionNonce);
  function make(fileId, sizes, changed = false) {
    const doc = { id: `doc-${fileId}`, fileId, changed, pages: [] };
    sizes.forEach((size, index) => doc.pages.push({ id: `${fileId}-page-${index}`, index, width: size.width, height: size.height, seq: 0, rows: new Map() }));
    files.set(fileId, doc);
    return doc;
  }
  /** A drawing that exists before the page opens: `marks` are freedraw elements by page index. */
  function seed(fileId, sizes, marks = {}, changed = false) {
    const doc = make(fileId, sizes, changed);
    for (const [index, elements] of Object.entries(marks)) {
      const page = doc.pages[Number(index)];
      page.seq += 1;
      for (const element of elements) page.rows.set(element.id, { element, seq: page.seq });
    }
  }
  const cors = (request) => ({
    "access-control-allow-origin": request.headers().origin ?? WEB,
    "access-control-allow-credentials": "true",
    "access-control-allow-methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
    "access-control-allow-headers": request.headers()["access-control-request-headers"] ?? "content-type",
    "content-type": "application/json",
  });
  async function handle(route) {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers: cors(request) });
    calls.push({ method, path: url.pathname, search: url.search });
    const reply = (status, body) => route.fulfill({ status, headers: cors(request), body: JSON.stringify(body) });
    if (url.pathname === "/api/shell") return reply(200, { user: { id: "harness", name: "Harness" }, space: { id: "harness" }, modules: "drawings" });
    const match = /^\/api\/drawings\/file\/([^/]+)(?:\/pages\/([^/]+)(\/elements)?)?$/.exec(url.pathname);
    if (!match) return reply(404, { error: `not routed: ${url.pathname}` });
    const [, fileId, pageId, elements] = match;
    const doc = files.get(fileId);
    if (!pageId && method === "GET") return reply(200, { document: doc ? view(doc) : null, target: target(fileId) });
    if (!pageId && method === "POST") {
      const body = request.postDataJSON() ?? {};
      if (!body.pages?.length) return reply(400, { error: "Send the size of each page of the file." });
      const made = doc ?? make(fileId, body.pages);
      return reply(doc ? 200 : 201, { document: view(made), target: target(fileId) });
    }
    const page = doc?.pages.find((each) => each.id === pageId);
    if (!page) return reply(404, { error: "That drawing is not in this space." });
    if (!elements && method === "GET") return reply(200, { document: view(doc), page: pageView(doc, page), seq: page.seq, elements: live(page).map((row) => row.element) });
    if (elements && method === "GET") {
      const since = Number(url.searchParams.get("since") ?? 0);
      return reply(200, { seq: page.seq, elements: [...page.rows.values()].filter((row) => row.seq > since).map((row) => row.element) });
    }
    if (elements && method === "POST") {
      // `down`: no connection; the write never reaches the server.
      if (state.mode === "down") return route.abort("internetdisconnected");
      // `off`: the module was switched off, as hub-api's module gate answers.
      if (state.mode === "off") return reply(404, { error: "Not part of this template." });
      const body = request.postDataJSON();
      if (state.mode === "refuse") {
        state.mode = "ok";
        return reply(200, { seq: page.seq, wrote: false, accepted: [], superseded: [], refused: body.elements.map((element) => ({ id: element.id, code: "budget", reason: "This page has as much ink as it can hold." })), kept: [] });
      }
      const accepted = [];
      const superseded = [];
      let wrote = false;
      for (const element of body.elements) {
        const current = page.rows.get(element.id)?.element;
        if (wins(element, current)) {
          if (!wrote) page.seq += 1;
          wrote = true;
          page.rows.set(element.id, { element, seq: page.seq });
          accepted.push(element.id);
        } else if (current) superseded.push(current);
      }
      return reply(200, { seq: page.seq, wrote, accepted, superseded, refused: [], kept: [] });
    }
    return reply(405, { error: "method" });
  }
  return {
    calls,
    state,
    seed,
    handle,
    document: (fileId) => files.get(fileId),
    elements: (fileId, index) => [...(files.get(fileId)?.pages[index]?.rows.values() ?? [])].map((row) => row.element),
    writes: () => calls.filter((call) => call.method === "POST" && call.path.endsWith("/elements")),
  };
}

async function open(file, { width = 1280, height = 900, theme = "light", query = "", store = drawingStore() } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
  await context.route("**/api/**", (route) => store.handle(route));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${WEB}/dev/annotate?file=${file}&theme=${theme}${query}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__annotate, null, { timeout: 120_000 });
  const cdp = await context.newCDPSession(page);
  return { context, page, cdp, errors, store };
}

/** A pen stroke: hover in, press, move with changing force, lift. `steady` keeps the force constant. */
async function pen(cdp, points, { pointerType = "pen", steady = false } = {}) {
  const force = (i, n) => (steady ? 0.55 : 0.2 + 0.4 * Math.sin((Math.PI * i) / Math.max(1, n - 1)));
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

/** A pen pressed and moved but not lifted yet; call the result to lift it. */
async function penDown(cdp, points) {
  const [x0, y0] = points[0];
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y: y0, button: "none", buttons: 0, pointerType: "pen" });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: y0, button: "left", buttons: 1, clickCount: 1, pointerType: "pen", force: 0.4 });
  for (const [x, y] of points.slice(1)) await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1, pointerType: "pen", force: 0.4 });
  const [x1, y1] = points[points.length - 1];
  return () => cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x1, y: y1, button: "left", buttons: 0, clickCount: 1, pointerType: "pen", force: 0 });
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

/** The on-screen thickness of the last stroke in a frame: a horizontal line's height. */
async function thickness(page, frame) {
  return page.evaluate((frame) => {
    const paths = [...document.querySelectorAll(`[data-ink-frame="${frame}"] path`)].filter((path) => path.getAttribute("d"));
    const last = paths.at(-1);
    return last ? last.getBoundingClientRect().height : 0;
  }, frame);
}

const liveMarks = (store, fileId, index) => store.elements(fileId, index).filter((element) => !element.isDeleted);

async function waitWrites(store, count) {
  await until(() => store.writes().length >= count, `${count} writes`);
}

async function unchanged(page) {
  const { original, current } = await page.evaluate(async () => ({ original: window.__annotate.original, current: await window.__annotate.current() }));
  assert.equal(current, original, "the original's bytes are unchanged");
}

/** Every call was the shell or this file's drawing routes: no Files request, nothing uploaded. */
function onlyDrawingCalls(store, fileId) {
  const other = store.calls.filter((call) => call.path !== "/api/shell" && !call.path.startsWith(`/api/drawings/file/${fileId}`));
  assert.deepEqual(other, [], "annotation asks Files for nothing: no row is made, nothing uploaded");
  for (const call of store.calls.filter((each) => each.path.startsWith("/api/drawings"))) {
    const ok =
      (call.method === "GET" && /^\/api\/drawings\/file\/[^/]+$/.test(call.path)) ||
      (call.method === "POST" && /^\/api\/drawings\/file\/[^/]+$/.test(call.path)) ||
      (call.method === "GET" && /^\/api\/drawings\/file\/[^/]+\/pages\/[^/]+$/.test(call.path)) ||
      (call.method === "GET" && /^\/api\/drawings\/file\/[^/]+\/pages\/[^/]+\/elements$/.test(call.path) && /^\?since=\d+$/.test(call.search)) ||
      (call.method === "POST" && /^\/api\/drawings\/file\/[^/]+\/pages\/[^/]+\/elements$/.test(call.path));
    assert.ok(ok, `a drawing route: ${call.method} ${call.path}${call.search}`);
  }
}

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

const scroller = (page) => page.locator("[data-pdf-viewer] .overflow-auto");

// ── PDF ────────────────────────────────────────────────────────────
{
  const { context, page, cdp, errors, store } = await open("pdf");
  await page.locator('[data-pdf-page="1"] canvas').waitFor({ timeout: 60_000 });
  await page.waitForSelector('[data-ink-frame="file:harness-pdf:0"]', { state: "attached", timeout: 20_000 });
  assert.equal(await page.locator(".ink-row").count(), 0, "no tool row before a pen is seen");

  // A pen that lands outside every page (the grey margin beside page 1) shows the tool row but takes no room for it.
  const margin = await page.locator('[data-pdf-page="1"]').boundingBox();
  await pen(cdp, line(margin.x - 14, margin.y + 40, margin.x - 12, margin.y + 60, 4));
  await page.waitForTimeout(400);
  assert.ok(await page.locator(".ink-row").isVisible(), "the tool row shows once a pen is seen");
  const still = await page.locator('[data-pdf-page="1"]').boundingBox();
  assert.ok(Math.abs(still.y - margin.y) < 0.5, `a pen outside the pages leaves the layout as it is (${margin.y} then ${still.y})`);
  assert.equal(store.writes().length, 0, "and draws nothing");

  // A pen circles a clause on page 1 without pressing Annotate. The tool row shows at the first contact, but the
  // page does not move under the pen until the stroke ends.
  const box = await page.locator('[data-pdf-page="1"]').boundingBox();
  const lift = await penDown(cdp, ellipse(box.x + box.width * 0.42, box.y + box.height * 0.3, box.width * 0.2, box.height * 0.03));
  await page.waitForTimeout(250);
  assert.ok(await page.locator(".ink-row").isVisible(), "the tool row shows at the first pen contact");
  const during = await page.locator('[data-pdf-page="1"]').boundingBox();
  assert.ok(Math.abs(during.y - box.y) < 0.5, `the page stays under the pen during the first stroke (${box.y} then ${during.y})`);
  await lift();
  await waitWrites(store, 1);
  assert.ok(await page.locator(".ink-row").isVisible(), "the tool row shows once a pen is seen");
  const made = store.calls.find((call) => call.method === "POST" && call.path === "/api/drawings/file/harness-pdf");
  assert.ok(made, "the file's drawing is made on the first stroke");
  assert.deepEqual(store.document("harness-pdf").pages.map((p) => [p.width, p.height]), [[612, 792], [612, 792], [792, 612]], "with every page's size, in PDF points");
  assert.ok(store.writes()[0].path.endsWith("/pages/harness-pdf-page-0/elements"), "the stroke is written to page 1's drawing page");
  const [mark] = liveMarks(store, "harness-pdf", 0);
  assert.ok(mark && mark.points.length > 10 && mark.pressures.length === mark.points.length, "the stroke keeps its points and pressures");
  assert.ok(mark.x > 0 && mark.x < 612 && mark.y > 0 && mark.y < 792, `the stroke is in page points (${mark.x}, ${mark.y})`);
  // The row floats over the pages, which start below it.
  const row = await page.locator(".ink-row").boundingBox();
  const first = await page.locator('[data-pdf-page="1"]').boundingBox();
  assert.ok(first.y >= row.y + row.height - 1, `page 1 starts below the tool row (${first.y} vs ${row.y + row.height})`);
  await shot(page, "pdf-desktop-light-pen");

  // Zoom in twice and scroll: the circle stays on its words; the row stays in view sideways too.
  const before = await strokeOnPage(page, "file:harness-pdf:0", '[data-pdf-page="1"]');
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.waitForTimeout(400);
  const zoomed = await strokeOnPage(page, "file:harness-pdf:0", '[data-pdf-page="1"]');
  assert.ok(zoomed.pageWidth > before.pageWidth * 1.1, "the page grew");
  sameSpot(before, zoomed, "after zoom");
  await scroller(page).evaluate((node) => {
    node.scrollTop += 250;
    node.scrollLeft = node.scrollWidth;
  });
  await page.waitForTimeout(200);
  sameSpot(before, await strokeOnPage(page, "file:harness-pdf:0", '[data-pdf-page="1"]'), "after scroll");
  const sideways = await page.locator(".ink-row").boundingBox();
  assert.ok(sideways.x >= 0 && sideways.x + sideways.width <= 1280, `the tool row stays in view at high zoom (x ${sideways.x})`);
  await shot(page, "pdf-desktop-light-zoomed");

  // Without Annotate a mouse selects and scrolls; with it, a mouse draws. Esc on the button stops it.
  await page.getByRole("button", { name: "Fit width" }).click();
  await scroller(page).evaluate((node) => {
    node.scrollTop = 0;
    node.scrollLeft = 0;
  });
  await page.waitForTimeout(300);
  const writes = store.writes().length;
  const p1 = await page.locator('[data-pdf-page="1"]').boundingBox();
  await pen(cdp, line(p1.x + p1.width * 0.2, p1.y + p1.height * 0.42, p1.x + p1.width * 0.6, p1.y + p1.height * 0.42), { pointerType: "mouse" });
  await page.waitForTimeout(600);
  assert.equal(store.writes().length, writes, "a mouse does not draw before Annotate");
  await page.locator("[data-annotate]").click();
  assert.equal(await page.locator("[data-annotate]").getAttribute("aria-pressed"), "true");
  await pen(cdp, line(p1.x + p1.width * 0.2, p1.y + p1.height * 0.42, p1.x + p1.width * 0.6, p1.y + p1.height * 0.42), { pointerType: "mouse" });
  await waitWrites(store, writes + 1);
  assert.equal(liveMarks(store, "harness-pdf", 0).length, 2, "with Annotate on, a mouse draws");
  await page.locator("[data-annotate]").focus();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("[data-annotate]").getAttribute("aria-pressed"), "false", "Esc with focus on Annotate turns it off");
  await page.locator("[data-annotate]").click();
  await scroller(page).focus();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("[data-annotate]").getAttribute("aria-pressed"), "false", "Esc with focus on the pages turns it off");

  // The landscape last page gets its own drawing page.
  await page.locator('input[aria-label="Page number"]').fill("3");
  await page.locator('input[aria-label="Page number"]').press("Enter");
  await page.locator('[data-pdf-page="3"] canvas').waitFor();
  await page.waitForSelector('[data-ink-frame="file:harness-pdf:2"]', { state: "attached" });
  await page.waitForTimeout(400);
  const p3 = await page.locator('[data-pdf-page="3"]').boundingBox();
  const row3 = await page.locator(".ink-row").boundingBox();
  assert.ok(p3.y >= row3.y + row3.height - 1, "a jump to a page lands it below the tool row");
  await pen(cdp, line(p3.x + p3.width * 0.15, p3.y + p3.height * 0.3, p3.x + p3.width * 0.7, p3.y + p3.height * 0.32));
  await until(() => liveMarks(store, "harness-pdf", 2).length === 1, "page 3's stroke");
  const [last] = liveMarks(store, "harness-pdf", 2);
  assert.ok(last.x < 792 && last.y < 612, "page 3's stroke is in its own landscape points");

  // ⌘Z right after writing is the ink's (a pen stroke never moves focus); a press on a host control hands it back.
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("Control+z");
  await until(() => store.elements("harness-pdf", 2).every((e) => e.isDeleted), "undo");
  await page.keyboard.press("Control+Shift+z");
  await until(() => store.elements("harness-pdf", 2).some((e) => !e.isDeleted), "redo");
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(800);
  assert.equal(liveMarks(store, "harness-pdf", 2).length, 1, "after a press on Zoom in, ⌘Z is not the ink's");

  // A refused stroke leaves the page and says why; drawing turned off in the space says so in the status line.
  await page.getByRole("button", { name: "Fit width" }).click();
  await page.waitForTimeout(300);
  store.state.mode = "refuse";
  const p3b = await page.locator('[data-pdf-page="3"]').boundingBox();
  await pen(cdp, line(p3b.x + p3b.width * 0.15, p3b.y + p3b.height * 0.5, p3b.x + p3b.width * 0.6, p3b.y + p3b.height * 0.5));
  await page.getByText("Couldn't keep that ink: This page has as much ink as it can hold.").waitFor({ timeout: 10_000 });
  await until(async () => (await page.locator('[data-ink-frame="file:harness-pdf:2"] path[d]').count()) === 1, "the refused stroke leaves the page");
  store.state.mode = "off";
  await pen(cdp, line(p3b.x + p3b.width * 0.15, p3b.y + p3b.height * 0.6, p3b.x + p3b.width * 0.6, p3b.y + p3b.height * 0.6));
  await page.locator('[data-file-ink-status="off"]').waitFor({ timeout: 10_000 });
  assert.match(await page.locator("[data-file-ink-status]").innerText(), /Drawing is turned off in this space/);
  assert.equal(await page.locator('p[role="status"][aria-live="polite"]').count(), 1, "one live status line");
  store.state.mode = "ok";

  await unchanged(page);
  onlyDrawingCalls(store, "harness-pdf");
  assert.deepEqual(errors, [], "no page errors");
  await context.close();
  console.log("ok  PDF: pen draws on its page, ink stays through zoom and scroll, Annotate lets a mouse draw, Esc stops it, ⌘Z follows the undo rules, refusals and module-off are shown");
}

// ── Picture ────────────────────────────────────────────────────────
{
  const { context, page, cdp, errors, store } = await open("image");
  const picture = page.locator(".image-stage-picture");
  await picture.waitFor({ timeout: 60_000 });
  await page.waitForSelector('[data-ink-frame="file:harness-image:0"]', { state: "attached", timeout: 20_000 });
  const box = await picture.boundingBox();
  await pen(cdp, ellipse(box.x + box.width * 0.3, box.y + box.height * 0.44, box.width * 0.13, box.height * 0.06));
  await waitWrites(store, 1);
  assert.deepEqual(store.document("harness-image").pages.map((p) => [p.width, p.height]), [[1200, 800]], "one page, in the picture's pixels");
  const [mark] = liveMarks(store, "harness-image", 0);
  assert.ok(mark.x > 0 && mark.x < 1200 && mark.y > 0 && mark.y < 800, "the stroke is in picture pixels");
  await page.waitForTimeout(300);
  const row = await page.locator(".ink-row").boundingBox();
  const fitted = await picture.boundingBox();
  assert.ok(fitted.y >= row.y + row.height - 1, "the picture is laid out below the tool row");
  const fit = await strokeOnPage(page, "file:harness-image:0", ".image-stage-picture");
  await shot(page, "image-desktop-light-pen");
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.waitForTimeout(400);
  const full = await strokeOnPage(page, "file:harness-image:0", ".image-stage-picture");
  assert.ok(full.pageWidth > fit.pageWidth * 1.1, "the picture grew");
  sameSpot(fit, full, "picture zoomed in");
  await page.evaluate(() => {
    const node = document.querySelector(".image-stage-scroll");
    node.scrollTop += 120;
    node.scrollLeft += 80;
  });
  await page.waitForTimeout(200);
  sameSpot(fit, await strokeOnPage(page, "file:harness-image:0", ".image-stage-picture"), "picture scrolled");
  await unchanged(page);
  onlyDrawingCalls(store, "harness-image");
  assert.deepEqual(errors, [], "no page errors");
  await context.close();
  console.log("ok  Picture: pen draws in picture pixels, ink stays through zoom and scroll");
}

// ── Slides ─────────────────────────────────────────────────────────
{
  const { context, page, cdp, errors, store } = await open("pptx");
  const slide = page.locator('[data-slide="1"]:has([data-ink-frame])');
  await slide.waitFor({ timeout: 60_000 });
  await page.waitForSelector('[data-ink-frame="file:harness-pptx:0"]', { state: "attached", timeout: 20_000 });
  const box = await slide.boundingBox();
  await pen(cdp, line(box.x + box.width * 0.08, box.y + box.height * 0.42, box.x + box.width * 0.55, box.y + box.height * 0.43));
  await waitWrites(store, 1);
  assert.deepEqual(store.document("harness-pptx").pages.map((p) => [p.width, p.height]), [[1280, 720], [1280, 720]], "one page per slide, in slide units");
  const [mark] = liveMarks(store, "harness-pptx", 0);
  assert.ok(mark.x > 0 && mark.x < 1280 && mark.y > 0 && mark.y < 720, "the stroke is in slide units");
  await page.waitForTimeout(300);
  const row = await page.locator(".ink-row").boundingBox();
  const shown = await slide.boundingBox();
  assert.ok(shown.y >= row.y + row.height - 1, "the slide is laid out below the tool row");
  await shot(page, "pptx-desktop-light-pen");
  const onFirst = await strokeOnPage(page, "file:harness-pptx:0", '[data-slide="1"]:has([data-ink-frame])');
  await page.getByRole("button", { name: "Next slide" }).click();
  await page.waitForSelector('[data-ink-frame="file:harness-pptx:1"]', { state: "attached" });
  assert.equal(await page.locator('[data-ink-frame="file:harness-pptx:1"] path[d]').count(), 0, "slide 2 has none of slide 1's ink");
  await page.getByRole("button", { name: "Previous slide" }).click();
  await page.waitForSelector('[data-ink-frame="file:harness-pptx:0"] path[d]');
  sameSpot(onFirst, await strokeOnPage(page, "file:harness-pptx:0", '[data-slide="1"]:has([data-ink-frame])'), "slide 1 again");

  // A narrower window draws the slide smaller: the ink shrinks with it.
  await page.setViewportSize({ width: 900, height: 700 });
  await page.waitForTimeout(500);
  sameSpot(onFirst, await strokeOnPage(page, "file:harness-pptx:0", '[data-slide="1"]:has([data-ink-frame])'), "slide resized");

  // A stroke, then Next slide, then Undo: the slide left behind keeps its frame, so the stroke is undone and saved.
  const s1 = await slide.boundingBox();
  const before = liveMarks(store, "harness-pptx", 0).length;
  await pen(cdp, line(s1.x + s1.width * 0.2, s1.y + s1.height * 0.75, s1.x + s1.width * 0.6, s1.y + s1.height * 0.75));
  await until(() => liveMarks(store, "harness-pptx", 0).length === before + 1, "the second stroke on slide 1");
  await page.getByRole("button", { name: "Next slide" }).click();
  await page.waitForSelector('[data-slide="2"]:has([data-ink-frame="file:harness-pptx:1"])');
  assert.equal(await page.locator('[data-ink-frame="file:harness-pptx:0"]').count(), 1, "slide 1's frame stays mounted while slide 2 shows");
  await page.locator('.ink-row button[aria-label^="Undo"]').click();
  await until(() => liveMarks(store, "harness-pptx", 0).length === before, "Undo on slide 2 undoes slide 1's last stroke, and it is saved");
  await page.getByRole("status").filter({ hasText: "Undid a mark on slide 1." }).waitFor({ timeout: 5_000 });
  // A pen on slide 2 draws on slide 2, never on the hidden slide 1.
  const s2 = await page.locator('[data-slide="2"]:has([data-ink-frame])').boundingBox();
  await pen(cdp, line(s2.x + s2.width * 0.3, s2.y + s2.height * 0.5, s2.x + s2.width * 0.7, s2.y + s2.height * 0.5));
  await until(() => liveMarks(store, "harness-pptx", 1).length === 1, "slide 2's stroke");
  assert.equal(liveMarks(store, "harness-pptx", 0).length, before, "nothing landed on slide 1");
  await page.getByRole("button", { name: "Previous slide" }).click();
  await page.waitForSelector('[data-slide="1"]:has([data-ink-frame="file:harness-pptx:0"])');

  // Offline: a stroke on slide 1 waits on this device; after Next slide it is sent once the connection is back.
  store.state.mode = "down";
  const offline = await slide.boundingBox();
  await pen(cdp, line(offline.x + offline.width * 0.25, offline.y + offline.height * 0.6, offline.x + offline.width * 0.55, offline.y + offline.height * 0.65));
  await page.waitForSelector('[data-file-ink-status="device"]', { timeout: 15_000 });
  await page.getByRole("button", { name: "Next slide" }).click();
  await page.waitForSelector('[data-slide="2"]:has([data-ink-frame="file:harness-pptx:1"])');
  store.state.mode = "ok";
  await until(() => liveMarks(store, "harness-pptx", 0).length === before + 1, "the offline stroke on slide 1 is sent while slide 2 shows", 40_000);
  await page.getByRole("button", { name: "Previous slide" }).click();
  await page.waitForSelector('[data-slide="1"]:has([data-ink-frame="file:harness-pptx:0"])');
  await unchanged(page);
  onlyDrawingCalls(store, "harness-pptx");
  assert.deepEqual(errors, [], "no page errors");
  await context.close();
  console.log("ok  Slides: pen draws on the slide in slide units, each slide keeps its own ink; Undo and an offline stroke reach a slide left behind");
}

// ── The pen's thickness is the same on a PDF, a slide and a 4,000 px picture ──
{
  const widths = {};
  for (const [file, query, target, frame] of [
    ["pdf", "", '[data-pdf-page="1"]', "file:harness-pdf:0"],
    ["pptx", "", '[data-slide="1"]:has([data-ink-frame])', "file:harness-pptx:0"],
    ["image", "&size=4000", ".image-stage-picture", "file:harness-image:0"],
  ]) {
    const { context, page, cdp, store } = await open(file, { query });
    await page.locator(target).waitFor({ timeout: 60_000 });
    await page.waitForSelector(`[data-ink-frame="${frame}"]`, { state: "attached", timeout: 20_000 });
    await page.waitForTimeout(500);
    const b = await page.locator(target).boundingBox();
    await pen(cdp, line(b.x + b.width * 0.2, b.y + b.height * 0.5, b.x + b.width * 0.6, b.y + b.height * 0.5, 30), { steady: true });
    await waitWrites(store, 1);
    await page.waitForTimeout(300);
    widths[file] = await thickness(page, frame);
    await context.close();
  }
  const values = Object.values(widths);
  assert.ok(values.every((value) => value > 1), `strokes are drawn: ${JSON.stringify(widths)}`);
  assert.ok(Math.max(...values) / Math.min(...values) <= 1.2, `medium pen within 20% at fit: ${JSON.stringify(widths)}`);
  console.log(`ok  Pen width: the same on screen at fit (${Object.entries(widths).map(([k, v]) => `${k} ${v.toFixed(1)} px`).join(", ")})`);
}

// ── A long PDF: few frames mounted, one drawing read; undo on a page scrolled away ──
{
  const { context, page, store } = await open("pdf", { query: "&pages=300" });
  await page.locator('[data-pdf-page="1"] canvas').waitFor({ timeout: 90_000 });
  await page.waitForSelector('[data-ink-frame="file:harness-pdf:0"]', { state: "attached", timeout: 20_000 });
  let most = 0;
  const height = await scroller(page).evaluate((node) => node.scrollHeight);
  for (let top = 0; top < Math.min(height, 150 * 1050); top += 4000) {
    await scroller(page).evaluate((node, y) => (node.scrollTop = y), top);
    await page.waitForTimeout(120);
    most = Math.max(most, await page.locator("[data-ink-frame]").count());
  }
  assert.ok(most <= 8, `only nearby pages mount frames (at most ${most})`);
  const documentReads = store.calls.filter((call) => call.method === "GET" && call.path === "/api/drawings/file/harness-pdf").length;
  const pageReads = store.calls.filter((call) => call.method === "GET" && /\/pages\/[^/]+$/.test(call.path)).length;
  assert.ok(documentReads <= 6, `one shared read of the file's drawing, not one per page (${documentReads})`);
  assert.equal(pageReads, 0, "no page reads for a file with no drawing");
  await context.close();
  console.log(`ok  Long PDF: at most ${most} frames mounted over 150 pages, ${documentReads} drawing reads`);
}
{
  const { context, page, cdp, store } = await open("pdf", { query: "&pages=30" });
  await page.locator('[data-pdf-page="1"] canvas').waitFor({ timeout: 60_000 });
  await page.waitForSelector('[data-ink-frame="file:harness-pdf:0"]', { state: "attached", timeout: 20_000 });
  const b = await page.locator('[data-pdf-page="1"]').boundingBox();
  await pen(cdp, line(b.x + b.width * 0.2, b.y + b.height * 0.3, b.x + b.width * 0.6, b.y + b.height * 0.3));
  await waitWrites(store, 1);
  await page.locator('input[aria-label="Page number"]').fill("20");
  await page.locator('input[aria-label="Page number"]').press("Enter");
  await page.locator('[data-pdf-page="20"] canvas').waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('[data-ink-frame="file:harness-pdf:0"]').count(), 1, "the page drawn on keeps its frame while far away");
  await page.locator('.ink-row button[aria-label^="Undo"]').click();
  await until(() => store.elements("harness-pdf", 0).every((e) => e.isDeleted), "undo of the far page's stroke is saved");
  // Back online with pages kept (page 1 far away, page 20 here): one read of the drawing, and no page's own catch-up
  // when nothing moved, however many pages are kept.
  await page.waitForTimeout(500);
  const callsBefore = store.calls.length;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForTimeout(1500);
  const resumed = store.calls.slice(callsBefore).filter((call) => call.path.startsWith("/api/drawings/file/harness-pdf"));
  const kept = await page.locator("[data-ink-frame]").count();
  assert.ok(resumed.length <= 2, `a resume over ${kept} frames reads the drawing once (${resumed.map((call) => call.method + " " + call.path.replace("/api/drawings/file/harness-pdf", "") + call.search).join(", ")})`);
  await page.locator('input[aria-label="Page number"]').fill("1");
  await page.locator('input[aria-label="Page number"]').press("Enter");
  await page.waitForTimeout(500);
  assert.equal(await page.locator('[data-ink-frame="file:harness-pdf:0"] path[d]').count(), 0, "and it is gone when scrolled back");
  await context.close();
  console.log("ok  Undo: a stroke on a page scrolled far away is undone and saved; coming back online reads the drawing once");
}

// ── View-only: the marks show, nothing draws ───────────────────────
{
  const store = drawingStore();
  const mark = { id: "seeded", type: "freedraw", x: 120, y: 200, width: 200, height: 4, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 0.5, strokeStyle: "solid", roundness: null, roughness: 0, opacity: 100, seed: 1, version: 1, versionNonce: 1, index: "a0", isDeleted: false, groupIds: [], frameId: null, boundElements: null, updated: 1, link: null, locked: false, points: [[0, 0], [100, 2], [200, 0]], pressures: [0.5, 0.5, 0.5], simulatePressure: false, lastCommittedPoint: null };
  store.seed("harness-pdf", [{ width: 612, height: 792 }, { width: 612, height: 792 }, { width: 792, height: 612 }], { 0: [mark] });
  const { context, page, cdp } = await open("pdf", { query: "&view=1", store });
  await page.locator('[data-pdf-page="1"] canvas').waitFor({ timeout: 60_000 });
  await page.waitForSelector('[data-ink-frame="file:harness-pdf:0"] path[d]', { timeout: 20_000 });
  assert.equal(await page.locator("[data-annotate]").count(), 0, "no Annotate for a viewer");
  const b = await page.locator('[data-pdf-page="1"]').boundingBox();
  await pen(cdp, line(b.x + b.width * 0.2, b.y + b.height * 0.5, b.x + b.width * 0.6, b.y + b.height * 0.5));
  await page.waitForTimeout(800);
  assert.equal(store.writes().length, 0, "a pen draws nothing for a viewer");
  assert.equal(await page.locator(".ink-row").count(), 0, "and no tool row shows");
  assert.equal(await page.locator('[data-ink-frame="file:harness-pdf:1"]').count(), 0, "pages without marks mount no frame for a viewer");
  await context.close();
  console.log("ok  View-only: marks show, a pen draws nothing");
}

// ── The original changed after the marks were made ─────────────────
{
  const sizes = [{ width: 612, height: 792 }, { width: 612, height: 792 }, { width: 792, height: 612 }];
  const mark = { id: "old", type: "freedraw", x: 100, y: 100, width: 50, height: 2, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 0.5, strokeStyle: "solid", roundness: null, roughness: 0, opacity: 100, seed: 1, version: 1, versionNonce: 1, index: "a0", isDeleted: false, groupIds: [], frameId: null, boundElements: null, updated: 1, link: null, locked: false, points: [[0, 0], [50, 2]], pressures: [0.5, 0.5], simulatePressure: false, lastCommittedPoint: null };
  const marked = drawingStore();
  marked.seed("harness-pdf", sizes, { 0: [mark] }, true);
  let { context, page, errors } = await open("pdf", { store: marked });
  await page.locator("[data-file-ink-changed]").waitFor({ timeout: 30_000 });
  assert.match(await page.locator("[data-file-ink-changed]").innerText(), /This file changed after these marks were made/);
  assert.deepEqual(errors, [], "no page errors");
  await context.close();
  const empty = drawingStore();
  empty.seed("harness-pdf", sizes, {}, true);
  ({ context, page } = await open("pdf", { store: empty }));
  await page.locator('[data-pdf-page="1"] canvas').waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  assert.equal(await page.locator("[data-file-ink-changed]").count(), 0, "no notice when there are no marks");
  await context.close();
  console.log("ok  Changed original: the notice shows only with marks");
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
        let b = await page.locator(target).boundingBox();
        await pen(cdp, ellipse(b.x + b.width * 0.4, b.y + b.height * (file === "pdf" ? 0.3 : 0.44), b.width * 0.18, b.height * (file === "pdf" ? 0.03 : 0.07)));
        await page.waitForTimeout(600);
        b = await page.locator(target).boundingBox();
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
