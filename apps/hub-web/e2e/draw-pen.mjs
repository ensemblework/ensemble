/**
 * The ink layer with synthesised pen input (Chrome DevTools Protocol `Input.dispatchMouseEvent` with
 * `pointerType: "pen"` and `force`), on the dev-only harness at /dev/ink. It checks what is ours: no stylus
 * chrome before a pen, the tool row after one, pressure stored per point, touch refused for drawing after a
 * pen, highlighter, eraser, lasso (recolour, move, delete), undo, ink following its block, ink on a diagram
 * node and on a document page. It does not prove Safari or Apple Pencil behaviour; that needs a device. CDP pen
 * input sends no touch events, so the layer's `touchstart`/`touchmove` handling of a Pencil (iPad Safari's
 * `touchType: "stylus"` touches) is only exercised on a device; finger and palm touches here are real
 * `Input.dispatchTouchEvent` touches.
 *
 * Run against `pnpm dev` (or `next dev`): node apps/hub-web/e2e/draw-pen.mjs
 * Set SHOTS=<dir> to also save screenshots of the tool row and strokes, light and dark, iPad and desktop.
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

async function open(view, { width = 1280, height = 900, theme = "light", touch = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: touch });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${WEB}/dev/ink?view=${view}&theme=${theme}`, { waitUntil: "domcontentloaded" });
  await page.locator(".ink-surface").waitFor({ timeout: 60_000 });
  await page.waitForFunction(() => !!window.__ink);
  const cdp = await context.newCDPSession(page);
  return { context, page, cdp, errors };
}

/** A pen stroke: hover in, press, move with changing force, lift. */
async function pen(cdp, points, { force = (i, n) => 0.2 + 0.4 * Math.sin((Math.PI * i) / Math.max(1, n - 1)), pointerType = "pen" } = {}) {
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

async function fingerDrag(cdp, points) {
  const [x0, y0] = points[0];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y: y0, id: 1 }] });
  for (const [x, y] of points.slice(1)) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y, id: 1 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

const line = (x0, y0, x1, y1, n = 16) => Array.from({ length: n }, (_, i) => [x0 + ((x1 - x0) * i) / (n - 1), y0 + ((y1 - y0) * i) / (n - 1)]);
const ellipse = (cx, cy, rx, ry, n = 40, turn = 1.08) =>
  Array.from({ length: n }, (_, i) => {
    const t = -Math.PI / 2 + (i / (n - 1)) * Math.PI * 2 * turn;
    return [cx + rx * Math.cos(t) + Math.sin(i / 3) * 1.2, cy + ry * Math.sin(t)];
  });
const tick = (x, y, s = 14) => [...line(x, y, x + s * 0.35, y + s * 0.45, 6), ...line(x + s * 0.35, y + s * 0.45, x + s, y - s * 0.55, 10).slice(1)];

async function wordBox(page, selector, word) {
  return page.evaluate(
    ({ selector, word }) => {
      const root = document.querySelector(selector);
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent.indexOf(word);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + word.length);
        const r = range.getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      }
      throw new Error(`no "${word}"`);
    },
    { selector, word },
  );
}

const elements = (page, frame) => page.evaluate((frame) => window.__ink.elements(frame), frame);
const live = (list) => list.filter((element) => !element.isDeleted);
const toolRow = (page) => page.locator('[role="toolbar"][aria-label="Drawing tools"]');
/** A colour or width in the row: inline where the row is wide enough, otherwise in its folded colour and width menu. */
async function pickStyle(page, name) {
  const inline = toolRow(page).locator(".ink-inline-style").getByRole("radio", { name, exact: true });
  if (await inline.isVisible()) return inline.click();
  await toolRow(page).locator(".ink-style-button").click();
  await toolRow(page).locator(".ink-popover").getByRole("radio", { name, exact: true }).click();
  if (await toolRow(page).locator(".ink-style-menu .ink-popover").isVisible()) await page.keyboard.press("Escape");
}

async function writeOnPage(page, cdp) {
  const north = await wordBox(page, '[data-block-id="b2"]', "the north");
  await pen(cdp, ellipse(north.x + north.w / 2, north.y + north.h / 2, north.w / 2 + 10, north.h / 2 + 6));
  const flat = await wordBox(page, '[data-block-id="b3"]', "Hiring stays flat");
  await pen(cdp, line(flat.x - 2, flat.y + flat.h + 3, flat.x + flat.w + 4, flat.y + flat.h + 1, 24), { force: (i, n) => 0.45 - (0.25 * i) / n });
  const items = await page.locator('[data-block-id="b4"] li').all();
  for (const item of items.slice(0, 2)) {
    const box = await item.boundingBox();
    await pen(cdp, tick(box.x - 30, box.y + box.height / 2));
  }
}

try {
  // ── Page: chrome, pen, palm, highlighter, eraser, undo, lasso, anchors ──
  {
    const { context, page, cdp, errors } = await open("page", { touch: true });
    assert.equal(await toolRow(page).count(), 0, "no stylus chrome before a pen");

    const paragraph = await page.locator('[data-block-id="b2"]').boundingBox();
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: paragraph.x + 40, y: paragraph.y + 10, button: "none", buttons: 0, pointerType: "pen" });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: paragraph.x + 140, y: paragraph.y + 14, button: "none", buttons: 0, pointerType: "pen" });
    assert.equal(live(await elements(page, "page")).length, 0, "pen hover draws nothing");

    await writeOnPage(page, cdp);
    await toolRow(page).waitFor();
    let list = live(await elements(page, "page"));
    assert.equal(list.length, 4, "a circle, an underline, two ticks");
    const anchorOf = (element) => element.customData?.ensemble?.anchor;
    const circle = list.find((element) => anchorOf(element)?.kind === "text" && anchorOf(element).block === "b2");
    assert.ok(circle, "the circle is a text mark on the words it rings");
    assert.equal(anchorOf(circle).quote, "the north,");
    const ticks = list.filter((element) => anchorOf(element)?.kind === "block");
    assert.deepEqual(ticks.map((element) => anchorOf(element).id), ["b4", "b4"], "ticks beside the list are block ink");
    assert.ok(ticks.every((element) => element.customData.ensemble.w > 0), "block ink records the column width it was drawn at");
    assert.equal(circle.type, "freedraw");
    assert.equal(circle.simulatePressure, false);
    assert.equal(circle.pressures.length, circle.points.length, "a pressure per point");
    assert.ok(Math.max(...circle.pressures) - Math.min(...circle.pressures.slice(0, -1)) > 0.2, "real pressure varies along the stroke");
    const logged = await page.evaluate(() => window.__ink.log.map((entry) => entry.meta.input));
    assert.ok(logged.every((input) => input === "pen"));
    console.log("pen draws, pressure kept, chrome after a pen ok");

    await page.waitForTimeout(400);
    await fingerDrag(cdp, line(paragraph.x + 60, paragraph.y + 200, paragraph.x + 90, paragraph.y + 60, 10));
    assert.equal(live(await elements(page, "page")).length, 4, "a finger after a pen does not draw");
    console.log("touch refused for drawing after a pen ok");

    await page.getByRole("radio", { name: "Highlighter" }).click();
    const question = await wordBox(page, '[data-block-id="b5"]', "does the onboarding checklist move");
    await pen(cdp, line(question.x, question.y + question.h / 2, question.x + question.w, question.y + question.h / 2 + 1, 30));
    list = live(await elements(page, "page"));
    const highlight = list.find((element) => element.customData?.ensemble?.role === "highlighter");
    assert.ok(highlight, "highlighter stroke");
    assert.equal(highlight.opacity, 40);
    assert.ok(highlight.pressures.every((pressure) => pressure === 0.5), "highlighter pressure is constant");
    console.log("highlighter ok");

    if (SHOTS) {
      await page.getByRole("radio", { name: "Pen", exact: true }).click();
      await page.screenshot({ path: join(SHOTS, "page-desktop-light.png") });
    }

    const underline = list.find((element) => anchorOf(element)?.kind === "text" && anchorOf(element).block === "b3");
    assert.equal(anchorOf(underline).quote, "Hiring stays flat.", "the underline marks the words above it");
    const flat = await wordBox(page, '[data-block-id="b3"]', "Hiring stays flat");
    await page.getByRole("radio", { name: "Eraser" }).click();
    await pen(cdp, line(flat.x + 30, flat.y + flat.h - 8, flat.x + 34, flat.y + flat.h + 14, 8));
    assert.equal((await elements(page, "page")).find((element) => element.id === underline.id).isDeleted, true, "eraser removes the whole stroke");
    console.log("eraser ok");
    await page.getByRole("button", { name: "Undo" }).click();
    assert.equal((await elements(page, "page")).find((element) => element.id === underline.id).isDeleted, false, "undo brings it back");
    console.log("undo ok");

    const path = page.locator(`[data-ink-id="${circle.id}"]`);
    const y0 = (await path.boundingBox()).y;
    await page.getByRole("button", { name: "Add a paragraph above" }).click();
    await page.waitForFunction(({ id, y0 }) => document.querySelector(`[data-ink-id="${id}"]`).getBoundingClientRect().y > y0 + 20, { id: circle.id, y0 });
    const y1 = (await path.boundingBox()).y;
    const block = await page.locator('[data-block-id="b2"]').boundingBox();
    assert.ok(y1 > y0 + 20, "ink follows its block down");
    assert.ok(y1 > block.y - 20 && y1 < block.y + block.height, "and stays on its words");
    console.log("ink follows its block ok");

    const ringed = async () => {
      const words = await wordBox(page, '[data-block-id="b2"]', "the north");
      const ring = await page.locator(`[data-ink-id="${circle.id}"]`).boundingBox();
      return ring.x <= words.x + 2 && ring.x + ring.width >= words.x + words.w - 2 && ring.y <= words.y + 2 && ring.y + ring.height >= words.y + words.h - 2;
    };
    const tickBefore = await page.locator(`[data-ink-id="${ticks[0].id}"]`).boundingBox();
    await page.getByRole("button", { name: "Narrow column" }).click();
    await page.waitForTimeout(150);
    assert.ok(await ringed(), "the circle stays around its words when the text reflows");
    const tickAfter = await page.locator(`[data-ink-id="${ticks[0].id}"]`).boundingBox();
    assert.ok(tickAfter.width < tickBefore.width * 0.85, "block ink scales with the column");
    await page.getByRole("button", { name: "Narrow column" }).click();
    await page.waitForTimeout(150);
    assert.ok(await ringed());
    console.log("marks stay on their words and block ink scales with the column ok");

    await page.getByRole("radio", { name: "Lasso" }).click();
    const marked = await page.locator(`[data-ink-id="${highlight.id}"]`).boundingBox();
    await pen(cdp, ellipse(marked.x + marked.width / 2, marked.y + marked.height / 2, marked.width / 2 + 24, marked.height / 2 + 18, 36, 1.02), { force: () => 0.4 });
    const bar = page.locator('[role="toolbar"].ink-selection-bar');
    await bar.waitFor();
    // One palette: with a selection, the tool row's colours restyle the selected strokes.
    await toolRow(page).getByRole("radiogroup", { name: "Selected stroke colour" }).waitFor();
    if (SHOTS) {
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(SHOTS, "lasso-desktop-light.png") });
    }
    await pickStyle(page, "Pink");
    let moved = (await elements(page, "page")).find((element) => element.id === highlight.id);
    assert.equal(moved.strokeColor, "#f783ac", "lasso recolours");
    const cx = marked.x + marked.width / 2;
    const cy = marked.y + marked.height / 2;
    await pen(cdp, line(cx, cy, cx + 40, cy + 30, 10), { force: () => 0.4 });
    moved = (await elements(page, "page")).find((element) => element.id === highlight.id);
    const after = await page.locator(`[data-ink-id="${highlight.id}"]`).boundingBox();
    assert.ok(Math.abs(after.x - marked.x - 40) < 3 && Math.abs(after.y - marked.y - 30) < 3, "lasso moves the selection");
    await bar.getByRole("button", { name: "Delete" }).click();
    assert.equal((await elements(page, "page")).find((element) => element.id === highlight.id).isDeleted, true, "lasso deletes");
    console.log("lasso select, recolour, move, delete ok");

    await page.getByRole("radio", { name: "Pen", exact: true }).click();
    await page.getByRole("button", { name: "Delete the third block" }).click();
    await page.getByRole("status").filter({ hasText: "1 mark lost its place" }).waitFor();
    assert.equal(await page.locator(`[data-ink-id="${underline.id}"]`).count(), 0, "ink whose words are gone is hidden");
    assert.equal((await elements(page, "page")).find((element) => element.id === underline.id).isDeleted, false, "not deleted");
    await page.getByRole("button", { name: "Show", exact: true }).click();
    await page.locator(`[data-ink-id="${underline.id}"]`).waitFor();
    assert.equal(anchorOf((await elements(page, "page")).find((element) => element.id === underline.id)), undefined, "Show makes it free ink");
    console.log("lost ink hidden, then shown ok");

    const count = live(await elements(page, "page")).length;
    const box = await page.locator('[data-block-id="b4"] input[type="checkbox"]').first().boundingBox();
    await pen(cdp, [[box.x + box.width / 2, box.y + box.height / 2]]);
    assert.equal(await page.locator('[data-block-id="b4"] input[type="checkbox"]').first().isChecked(), true, "a pen tap ticks a checkbox");
    const link = await page.getByRole("link", { name: "the launch notes" }).boundingBox();
    await pen(cdp, [[link.x + 10, link.y + link.height / 2]]);
    assert.equal(await page.evaluate(() => location.hash), "#launch-notes", "a pen tap follows a link");
    assert.equal(live(await elements(page, "page")).length, count, "taps on controls leave no dots");
    const mention = await page.locator('[data-block-id="b7"] .mention').boundingBox();
    await pen(cdp, [[mention.x + mention.width / 2, mention.y + mention.height / 2]]);
    await page.getByRole("status").filter({ hasText: "Opened @Mira" }).waitFor();
    assert.equal(live(await elements(page, "page")).length, count, "a pen tap on a mention in editable text goes to the host's onTap");
    const plain = await wordBox(page, '[data-block-id="b2"]', "Revenue");
    await pen(cdp, [[plain.x + 20, plain.y + plain.h / 2]]);
    assert.equal(live(await elements(page, "page")).length, count + 1, "a pen tap on text is a dot");
    console.log("pen taps ok");

    assert.deepEqual(errors, []);
    await context.close();
  }

  // ── Diagram: ink inside a node moves with it; the mouse still drags nodes ──
  {
    const { context, page, cdp, errors } = await open("diagram");
    const node = page.locator('[data-node-id="n2"]');
    const box = await node.boundingBox();
    await pen(cdp, ellipse(box.x + box.width / 2, box.y + box.height / 2 + 14, 28, 9, 30, 1.03));
    const [ink] = live(await elements(page, "diagram"));
    assert.equal(ink.customData?.ensemble?.anchor?.id, "n2", "ink inside a block anchors to it");
    const inkBox = await page.locator(`[data-ink-id="${ink.id}"]`).boundingBox();
    await page.mouse.move(box.x + 12, box.y + 12);
    await page.mouse.down();
    await page.mouse.move(box.x + 72, box.y + 92, { steps: 6 });
    await page.mouse.up();
    const draggedBox = await page.locator(`[data-ink-id="${ink.id}"]`).boundingBox();
    assert.ok(Math.abs(draggedBox.x - inkBox.x - 60) < 3 && Math.abs(draggedBox.y - inkBox.y - 80) < 3, "a mouse drag moves the block and its ink");
    assert.equal(live(await elements(page, "diagram")).length, 1, "the mouse drag drew nothing");
    await page.getByRole("button", { name: "Zoom in" }).click();
    const zoomed = await page.locator(`[data-ink-id="${ink.id}"]`).boundingBox();
    assert.ok(zoomed.width > draggedBox.width * 1.2, "ink zooms with the canvas");
    console.log("diagram node ink ok");
    assert.deepEqual(errors, []);
    await context.close();
  }

  // ── Document: a fixed-size page in page coordinates ──
  {
    const { context, page, cdp, errors } = await open("document");
    const second = page.locator('[data-page="2"]');
    await second.scrollIntoViewIfNeeded();
    const box = await second.boundingBox();
    const scale = box.width / 612;
    await pen(cdp, line(box.x + 64 * scale, box.y + 140 * scale, box.x + 400 * scale, box.y + 140 * scale, 20));
    const [mark] = live(await elements(page, "doc-2"));
    assert.ok(mark, "the stroke lands on page 2");
    assert.equal(live(await elements(page, "doc-1")).length, 0);
    assert.ok(Math.abs(mark.x - 64) < 1 && Math.abs(mark.y - 140) < 1, `page coordinates, got ${mark.x},${mark.y}`);
    console.log("document page coordinates ok");
    assert.deepEqual(errors, []);
    await context.close();
  }

  // ── Fingers scroll before and after a pen; a palm dragging during a stroke does nothing ──
  {
    const { context, page, cdp, errors } = await open("all", { width: 1280, height: 900, touch: true });
    const scrollY = () => page.evaluate(() => Math.round(window.scrollY));
    await fingerDrag(cdp, line(1180, 760, 1180, 360, 12));
    await page.waitForTimeout(400);
    const first = await scrollY();
    assert.ok(first > 100, `a finger scrolls the page before any pen (${first}px)`);
    await page.evaluate(() => window.scrollTo(0, 0));
    // Let the finger's fling settle before measuring.
    await page.waitForTimeout(1500);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
    const settled = await scrollY();
    const para = await page.locator('[data-block-id="b3"]').boundingBox();
    const stroke = line(para.x + 20, para.y + para.height / 2, para.x + 260, para.y + para.height / 2 + 6, 24);
    const [x0, y0] = stroke[0];
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: y0, button: "left", buttons: 1, clickCount: 1, pointerType: "pen", force: 0.4 });
    for (const [x, y] of stroke.slice(1, 12)) await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1, pointerType: "pen", force: 0.4 });
    await fingerDrag(cdp, line(1100, 700, 1060, 300, 10));
    for (const [x, y] of stroke.slice(12)) await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1, pointerType: "pen", force: 0.4 });
    const [x1, y1] = stroke[stroke.length - 1];
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x1, y: y1, button: "left", buttons: 0, clickCount: 1, pointerType: "pen", force: 0 });
    assert.equal(await scrollY(), settled, "a palm dragging during a pen stroke does not scroll the page");
    assert.equal(live(await elements(page, "page")).length, 1, "one stroke, and no palm ink");
    await page.waitForTimeout(400);
    await fingerDrag(cdp, line(1180, 760, 1180, 360, 12));
    await page.waitForTimeout(400);
    const after = await scrollY();
    assert.ok(after > 100, `after the pen, a finger still scrolls (${after}px)`);
    assert.equal(live(await elements(page, "page")).length, 1, "and does not draw");
    console.log(`finger scroll before and after a pen, palm during a stroke ok (${first}px, ${after}px)`);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // ── Every frame on one surface: a stroke goes to the frame under the pen ──
  {
    const { context, page, cdp, errors } = await open("all", { width: 1280, height: 2600 });
    const node = await page.locator('[data-node-id="n1"]').boundingBox();
    await pen(cdp, line(node.x + 20, node.y + node.height - 16, node.x + node.width - 20, node.y + node.height - 14, 12));
    const paper = await page.locator('[data-page="1"]').boundingBox();
    await pen(cdp, line(paper.x + 80, paper.y + 200, paper.x + 300, paper.y + 205, 12));
    const column = await page.locator('[data-block-id="b2"]').boundingBox();
    await pen(cdp, line(column.x + 10, column.y + column.height, column.x + 200, column.y + column.height + 2, 12));
    assert.equal(live(await elements(page, "diagram")).length, 1, "the diagram stroke is the diagram's");
    assert.equal(live(await elements(page, "doc-1")).length, 1, "the page stroke is the page's");
    assert.equal(live(await elements(page, "page")).length, 1, "the column stroke is the column's");
    console.log("frame under the pen ok");
    assert.deepEqual(errors, []);
    await context.close();
  }

  // ── Screenshots: iPad and desktop, light and dark ──
  if (SHOTS) {
    for (const theme of ["light", "dark"]) {
      for (const [name, width, height] of [
        ["ipad", 820, 1180],
        ["desktop", 1440, 900],
      ]) {
        const { context, page, cdp } = await open("page", { width, height, theme });
        await writeOnPage(page, cdp);
        await page.getByRole("radio", { name: "Highlighter" }).click();
        const question = await wordBox(page, '[data-block-id="b5"]', "does the onboarding checklist move");
        await pen(cdp, line(question.x, question.y + question.h / 2, question.x + question.w, question.y + question.h / 2 + 1, 30));
        await page.getByRole("radio", { name: "Pen", exact: true }).click();
        await pickStyle(page, "Blue");
        const end = await wordBox(page, '[data-block-id="b5"]', "send?");
        await pen(cdp, [...line(end.x + end.w + 14, end.y + end.h, end.x + end.w + 70, end.y - 10, 12), ...line(end.x + end.w + 70, end.y - 10, end.x + end.w + 60, end.y + 4, 5).slice(1)]);
        await page.waitForTimeout(250);
        await page.screenshot({ path: join(SHOTS, `page-${name}-${theme}.png`) });
        await toolRow(page).screenshot({ path: join(SHOTS, `toolrow-${name}-${theme}.png`) });
        await context.close();
      }
    }
    const phone = await open("page", { width: 390, height: 844, theme: "light", touch: true });
    await phone.page.getByRole("button", { name: "Draw", exact: true }).click();
    await phone.page.getByRole("button", { name: "Pen colour and width" }).click();
    await phone.page.screenshot({ path: join(SHOTS, "phone-draw-light.png") });
    await phone.context.close();
    const all = await open("all", { width: 1280, height: 2400, theme: "dark" });
    const node = await all.page.locator('[data-node-id="n2"]').boundingBox();
    await pen(all.cdp, ellipse(node.x + node.width / 2, node.y + node.height / 2 + 14, 28, 9, 30, 1.03));
    const paper = await all.page.locator('[data-page="1"]').boundingBox();
    await pen(all.cdp, ellipse(paper.x + 200, paper.y + paper.height * 0.165, 120, 14));
    await all.page.screenshot({ path: join(SHOTS, "all-frames-dark.png"), fullPage: true });
    await all.context.close();
    console.log(`screenshots in ${SHOTS}`);
  }
} finally {
  await browser.close();
}
