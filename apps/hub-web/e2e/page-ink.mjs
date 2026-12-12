/**
 * Ink on a page in the real editor (components/editor/page-ink), with synthesised pen input through the
 * DevTools protocol, as e2e/draw-pen.mjs does on the harness:
 * - a page without ink is unchanged: the editor body's pixels are the same with drawings on and off;
 * - no stylus chrome until a pen is seen; a pen writes with no mode switch;
 * - a loop around words is a mark that stays on them at every width and through a paragraph split;
 * - a project page and meeting notes take a pen the same way;
 * - handwriting beside a paragraph hangs on it; writing below the last block grows a writing space;
 * - a second tab gets the ink live; ids and ink survive a save from a writer without ids (the assistant,
 *   the phone); a removed block's ink is listed as lost, Show brings it back as free ink;
 * - the Draw control lets a mouse draw, and Done ends it; a pen tap on a mention or a link opens it;
 * - with drawings off no ink code downloads; the first stroke moves nothing; ⌘Z after a stroke takes the stroke
 *   back first; margin ink stays on screen in a narrower window;
 * - a task's page and a task peek take a pen; a mark in a closed toggle is hidden, never moved onto the same word
 *   outside it; typing beside 2,500 strokes at 4× slower CPU costs at most twice a page without ink;
 * - marks settle on their words while another tab types before them, at 4× slower CPU, with no resize;
 * - a loop whose words wrap is drawn on each line; marks follow their words when type settings or fonts change;
 * - ink beside a list item follows it, and stays at the list's top, not lost, when its words are edited away;
 *   a margin note beside a toggle's body line hides with it;
 * - every window closed gives its place back (an account has three open places).
 * Screenshots in light and dark at desktop, iPad and phone widths go to SHOTS.
 *
 *   HUB_API=… HUB_WEB=… SHOTS=… ENABLE_DRAWINGS="<command taking an email>" node apps/hub-web/e2e/page-ink.mjs
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const API = process.env.HUB_API ?? "http://127.0.0.1:4000";
const WEB = process.env.HUB_WEB ?? "http://127.0.0.1:3000";
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const SHOTS = process.env.SHOTS ?? "/tmp/page-ink-shots";
mkdirSync(SHOTS, { recursive: true });

function sessionOf(response) {
  const list = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [response.headers.get("set-cookie") ?? ""];
  const pair = list.join(",").match(/ensemble_session=([^;]+)/);
  if (!pair) throw new Error("no session");
  return pair[1];
}
async function call(session, path, method = "GET", body) {
  const response = await fetch(`${API}${path}`, { method, headers: { cookie: `ensemble_session=${session}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await response.text();
  return { status: response.status, text, body: text ? JSON.parse(text) : null };
}

const email = `page-ink-${Date.now().toString(36)}@ensemble.test`;
const signup = await fetch(`${API}/api/auth/signup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "page-ink-pass-1", name: "Mira Chen" }) });
if (!signup.ok) throw new Error(await signup.text());
const session = sessionOf(signup);
assert.equal((await call(session, "/api/onboarding", "POST", { role: "engineer", templateId: "branch-desk" })).status, 200);
// The guided tour opens over every window once it has started (on Today, which a pen tap below opens): this
// person has seen it, as color-themes.mjs does.
assert.equal((await call(session, "/api/preferences/ui.onboarding-tour", "PUT", { value: { v: 1, status: "completed", step: "finish", updatedAt: Date.now() } })).status, 200);

const text = (value) => [{ type: "text", text: value }];
const created = await call(session, "/api/pages", "POST", { title: "Launch notes" });
assert.equal(created.status, 201, created.text);
const pageId = created.body.page.id;
const other = await call(session, "/api/pages", "POST", { title: "Venue list" });
assert.equal(other.status, 201, other.text);
const otherId = other.body.page.id;
const content = {
  type: "doc",
  content: [
    { type: "paragraph", content: text("Revenue grew in every region except the north, where two accounts paused renewals until the new pricing lands.") },
    { type: "paragraph", content: [...text("Ask "), { type: "mention", attrs: { kind: "page", id: otherId, label: "Venue list", height: null } }, ...text(" about the venue before Friday. Dates are on "), { type: "text", text: "Today", marks: [{ type: "link", attrs: { href: "/today" } }] }, ...text(".")] },
    { type: "paragraph", content: text("Hiring stays flat. The support team covers weekends from March.") },
  ],
};
assert.equal((await call(session, `/api/pages/${pageId}`, "PUT", { revision: 1, content })).status, 200);
const stored = async () => (await call(session, `/api/pages/${pageId}`)).body;

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
async function open({ width = 1440, height = 900, theme = "light", touch = false, scale = 1, penSeen = false, path = `/pages/${pageId}`, userAgent = undefined } = {}) {
  assert.equal((await call(session, "/api/settings", "PATCH", { appearance: { theme } })).status, 200);
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, hasTouch: touch, ...(userAgent ? { userAgent } : {}) });
  await context.addCookies([{ name: "ensemble_session", value: session, url: WEB }]);
  // The shell warms every route in development (lib/dev-warm.ts, the sidebar's prefetches). Each compile grows the
  // dev server past the memory gate's limit, so prefetches get an empty answer and only visited routes compile.
  await context.route("**/*", (route) => {
    const headers = route.request().headers();
    if (headers["next-router-prefetch"] || headers.purpose === "prefetch") return route.fulfill({ status: 204 });
    return route.continue();
  });
  // The Hub keeps its theme on the device (lib/prefs.ts, `ensemble.appearance`).
  await context.addInitScript((mode) => localStorage.setItem("ensemble.appearance", JSON.stringify({ theme: mode })), theme);
  // A tab that has seen a pen keeps the tool row (components/ink/input.ts, `ensemble.ink.penSeen`).
  if (penSeen) await context.addInitScript(() => sessionStorage.setItem("ensemble.ink.penSeen", "1"));
  const page = await context.newPage();
  // A dev server compiles a page on its first visit (about 30 s for a page).
  page.setDefaultNavigationTimeout(240_000);
  page.setDefaultTimeout(120_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // Which loaded scripts hold the ink layer (its pen key is in no other chunk).
  const scripts = [];
  page.on("response", (response) => {
    if (!/\.js(\?|$)/.test(response.url())) return;
    scripts.push(response.text().then((text) => text.includes("ensemble.ink.penSeen"), () => false));
  });
  await page.goto(`${WEB}${path}`, { waitUntil: "domcontentloaded" });
  await page.locator(".ProseMirror").waitFor({ timeout: 120_000 });
  await page.waitForFunction((mode) => document.documentElement.dataset.theme === mode, theme);
  await page.waitForTimeout(800);
  const cdp = await context.newCDPSession(page);
  const inkLoaded = async () => (await Promise.all(scripts)).some(Boolean);
  return { context, page, cdp, errors, inkLoaded };
}

async function pen(cdp, points, pointerType = "pen") {
  const [x0, y0] = points[0];
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y: y0, button: "none", buttons: 0, pointerType });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: y0, button: "left", buttons: 1, clickCount: 1, pointerType, force: 0.3 });
  for (let i = 1; i < points.length; i += 1) await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: points[i][0], y: points[i][1], button: "left", buttons: 1, pointerType, force: 0.3 + 0.3 * Math.sin((Math.PI * i) / points.length) });
  const [x1, y1] = points[points.length - 1];
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x1, y: y1, button: "left", buttons: 0, clickCount: 1, pointerType, force: 0 });
}
const line = (x0, y0, x1, y1, n = 16) => Array.from({ length: n }, (_, i) => [x0 + ((x1 - x0) * i) / (n - 1), y0 + ((y1 - y0) * i) / (n - 1)]);
const ellipse = (cx, cy, rx, ry, n = 40) => Array.from({ length: n }, (_, i) => {
  const t = -Math.PI / 2 + (i / (n - 1)) * Math.PI * 2 * 1.08;
  return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
});
/** Handwriting-like ink: a run of tall loops, not a line along words. */
const scribble = (x, y, w = 120, a = 9) => Array.from({ length: 30 }, (_, i) => [x + (w * i) / 29, y + Math.sin(i / 2) * a]);

/**
 * The words' box in any editor on screen, or with `firstLine` the box of their first line only (a mark fits that
 * when the words wrap otherwise than when drawn); `nth` picks a later time the words appear.
 */
async function wordBox(page, word, firstLine = false, nth = 0) {
  return page.evaluate(({ word, firstLine, nth }) => {
    let seen = 0;
    const nodes = [...document.querySelectorAll(".ProseMirror")].flatMap((root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const list = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) list.push(node);
      return list;
    });
    for (const node of nodes) {
      const at = node.textContent.indexOf(word);
      if (at < 0 || seen++ < nth) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + word.length);
      const all = range.getBoundingClientRect();
      const lines = [...range.getClientRects()].filter((rect) => rect.width > 0);
      const r = firstLine && lines.length && Math.round(lines[0].top) !== Math.round(lines.at(-1).top) ? lines[0] : all;
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    }
    throw new Error(`no "${word}"`);
  }, { word, firstLine, nth });
}
/**
 * Closes a window and gives back its place: an account has three open places at once, and a closed browser
 * context keeps its lease for minutes (lib/active-places.ts), so later windows would be asked where to continue.
 */
async function closeView(view, who = session) {
  const place = await view.page.evaluate(() => JSON.parse(sessionStorage.getItem("ensemble.active-place") ?? "null")).catch(() => null);
  await view.context.close();
  if (place?.id) await call(who, "/api/auth/places/release", "POST", { id: place.id, seq: 2_147_483_647, surface: "hub" });
}

const strokes = (page) => page.locator(".ink-frame path[data-ink-id]").count();
const boxOfStroke = (page, index) => page.locator(".ink-frame path[data-ink-id]").nth(index).boundingBox();
const toolRow = (page) => page.locator('[role="toolbar"][aria-label="Drawing tools"]');
/** Whether the floating tool row leaves the "Page content" row's save state in view. */
async function saveInView(page) {
  const row = await toolRow(page).boundingBox();
  const save = await page.locator("[data-page-save]").boundingBox();
  return Boolean(row && save) && !(row.x < save.x + save.width && save.x < row.x + row.width && row.y < save.y + save.height && save.y < row.y + row.height);
}
async function serverInk(kind = "page", id = pageId) {
  const doc = await call(session, `/api/drawings/${kind}/${id}`);
  const pageRow = doc.body.document?.pages?.[0];
  if (!pageRow) return [];
  const read = await call(session, `/api/drawings/${kind}/${id}/pages/${pageRow.id}`);
  return read.body.elements.filter((element) => !element.isDeleted);
}
const marksOn = async (kind, id) => (await serverInk(kind, id)).filter((element) => element.customData?.ensemble?.anchor?.kind === "text");
async function until(check, what, timeout = 20_000) {
  const end = Date.now() + timeout;
  for (;;) {
    if (await check()) return;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

try {
  // ── A page without ink is unchanged: the editor body's pixels with drawings off and on ──
  const body = async (page) => page.locator(".block-editor-body").screenshot();
  const off = await open();
  const withoutModule = await body(off.page);
  await off.page.waitForTimeout(1500);
  assert.equal(await off.inkLoaded(), false, "with drawings off the page downloads none of the ink layer");
  await closeView(off);
  if (process.env.ENABLE_DRAWINGS) execFileSync("bash", ["-c", `${process.env.ENABLE_DRAWINGS} ${email}`], { stdio: "inherit" });
  const on = await open();
  await on.page.locator("[data-page-draw]").waitFor();
  await on.page.locator(".page-ink-surface").waitFor({ state: "attached" });
  assert.equal(await on.inkLoaded(), true, "with drawings on it loads the ink layer");
  assert.ok(withoutModule.equals(await body(on.page)), "the page body is pixel for pixel the same with drawings on");
  await closeView(on);

  // ── A pen writes with no mode switch ──
  const tab = await open({ touch: true });
  const { page, cdp } = tab;
  assert.equal(await toolRow(page).count(), 0, "no stylus chrome before a pen");
  const north = await wordBox(page, "the north");
  await pen(cdp, ellipse(north.x + north.w / 2, north.y + north.h / 2, north.w / 2 + 10, north.h / 2 + 6));
  await toolRow(page).waitFor();
  // The tool row floats: the first stroke moves nothing under the pen.
  const still = await wordBox(page, "the north");
  assert.ok(Math.abs(still.y - north.y) < 1 && Math.abs(still.x - north.x) < 1, `the words stay put (${north.y} → ${still.y})`);
  assert.ok(await saveInView(page), "at 1440 px the tool row leaves the save state in view");
  // ── Scribble: a pen over the page makes its text read-only by the style iPadOS Scribble reads (pen-lock.ts) ──
  const overWords = await wordBox(page, "the north");
  const editability = () =>
    page.evaluate(() => {
      const editor = document.querySelector(".ProseMirror");
      // The computed style is what WebKit's editability (and so Scribble) reads; Blink keeps isContentEditable by the attribute.
      return { held: document.documentElement.hasAttribute("data-ink-pen"), modify: getComputedStyle(editor).getPropertyValue("-webkit-user-modify") };
    });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: overWords.x + 4, y: overWords.y + 4, button: "none", buttons: 0, pointerType: "pen" });
  assert.deepEqual(await editability(), { held: true, modify: "read-only" }, "a hovering pen locks the page's text");
  await until(async () => !(await editability()).held, "the lock lets go a moment after the pen leaves");
  assert.deepEqual(await editability(), { held: false, modify: "read-write" }, "the text is editable again");
  // Handwriting after the end of a paragraph's last line: it hangs on that block.
  const march = await wordBox(page, "March.");
  await pen(cdp, scribble(march.x + march.w + 40, march.y + march.h / 2, 90, 18));
  const last = await page.locator(".ProseMirror > p").last().boundingBox();
  await pen(cdp, scribble(last.x + 40, last.y + last.height + 70, 200));
  await until(async () => (await strokes(page)) === 3, "three strokes drawn");
  await page.locator(".ProseMirror > p[data-space]").waitFor();
  await until(async () => (await serverInk()).length === 3, "three strokes saved");
  const ink = await serverInk();
  const anchors = ink.map((element) => element.customData.ensemble.anchor);
  assert.equal(anchors.filter((anchor) => anchor.kind === "text").length, 1, "the loop is a mark on words");
  assert.equal(anchors.find((anchor) => anchor.kind === "text").quote, "the north,");
  assert.equal(anchors.filter((anchor) => anchor.kind === "block").length, 2);
  // The live page writes back after a pause in typing.
  await until(async () => (await stored()).content.content.some((node) => node.attrs?.space), "the writing space is saved");
  const doc = await stored();
  const space = doc.content.content.find((node) => node.attrs?.space);
  assert.ok(space, "writing below the last block grew a writing space");
  assert.ok(anchors.some((anchor) => anchor.kind === "block" && anchor.id === space.attrs.blockId), "the writing below anchors to it");
  await page.screenshot({ path: join(SHOTS, "light-desktop-ink.png"), fullPage: true });

  // ── Marks stay on their words at every width ──
  for (const [name, width] of [["ipad", 834], ["phone", 390], ["desktop", 1440]]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(500);
    const words = await wordBox(page, "the north", true);
    const mark = await boxOfStroke(page, 0);
    assert.ok(mark.x <= words.x + 4 && mark.x + mark.width >= words.x + words.w - 4, `${name}: the loop still holds the words`);
    assert.ok(Math.abs(mark.y + mark.height / 2 - (words.y + words.h / 2)) < 12, `${name}: on their line`);
    // Where the words wrap otherwise than when drawn, the loop is drawn again on each further line.
    const fragments = await page.evaluate(() => {
      const walker = document.createTreeWalker(document.querySelector(".ProseMirror"), NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent.indexOf("the north,");
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + "the north,".length);
        const tops = [...new Set([...range.getClientRects()].filter((rect) => rect.width > 1).map((rect) => Math.round(rect.top)))];
        return tops.length;
      }
      return 0;
    });
    const copies = await page.locator(".ink-frame path[data-ink-copy]").count();
    assert.equal(copies, fragments - 1, `${name}: ${fragments} line(s) of words, ${copies} more cop(ies) of the loop`);
  }

  // ── Words that move with no edit and no resize take their marks: type settings, a web font arriving ──
  const onWords = async (what) => {
    await page.waitForTimeout(500);
    const words = await wordBox(page, "the north", true);
    const mark = await boxOfStroke(page, 0);
    // A loop keeps its proportions, so words spread wider than when drawn are centred in it, not spanned.
    const dx = mark.x + mark.width / 2 - (words.x + words.w / 2);
    const dy = mark.y + mark.height / 2 - (words.y + words.h / 2);
    assert.ok(Math.abs(dx) < 6 && Math.abs(dy) < 12, `${what}: the loop is on the words (off by ${Math.round(dx)}, ${Math.round(dy)})`);
  };
  await page.evaluate(() => (document.documentElement.style.letterSpacing = "2px"));
  await onWords("the page's letter spacing changed");
  // A font arriving moves words without touching the page's settings: the editor's own spacing stands in for it.
  await page.evaluate(() => {
    document.documentElement.style.letterSpacing = "";
    document.querySelector(".ProseMirror").style.letterSpacing = "3px";
    document.fonts.dispatchEvent(new Event("loadingdone"));
  });
  await onWords("a font arrived");
  await page.evaluate(() => {
    document.querySelector(".ProseMirror").style.letterSpacing = "";
    document.fonts.dispatchEvent(new Event("loadingdone"));
  });
  await onWords("back as it was");

  // ── Through a paragraph split ──
  const before = await wordBox(page, "the north");
  await page.mouse.click(before.x - 2, before.y + before.h / 2);
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(600);
  const after = await wordBox(page, "the north");
  const moved = await boxOfStroke(page, 0);
  assert.ok(Math.abs(moved.y + moved.height / 2 - (after.y + after.h / 2)) < 12, "the mark moved down with its words");
  await page.keyboard.press("Backspace");

  // ── A second tab gets the ink live ──
  const second = await open();
  await until(async () => (await strokes(second.page)) === 3, "the second tab shows the ink");
  const hiring = await wordBox(page, "Hiring");
  await pen(cdp, line(hiring.x, hiring.y + hiring.h + 2, hiring.x + hiring.w, hiring.y + hiring.h + 2, 20));
  await until(async () => (await strokes(second.page)) === 4, "a new stroke reaches the second tab");
  await closeView(second);

  // ── A save without ids (the assistant, an old editor, the phone) keeps the ink anchored ──
  const saved = await stored();
  const plain = JSON.parse(JSON.stringify(saved.content, (key, value) => (key === "blockId" ? undefined : value)));
  assert.equal((await call(session, `/api/pages/${pageId}`, "PUT", { revision: saved.revision, content: plain })).status, 200);
  const again = await stored();
  assert.deepEqual(again.content.content.map((node) => node.attrs?.blockId), saved.content.content.map((node) => node.attrs?.blockId), "ids came back");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".ProseMirror").waitFor();
  await until(async () => (await strokes(page)) === 4, "all ink placed after the save");
  assert.equal(await page.locator(".page-ink-status").count(), 0, "nothing lost");

  // ── A removed block's ink is lost, and Show brings it back ──
  // After the reload the page is read only until it joins the live session; a click before then leaves no caret.
  await page.locator('.ProseMirror[contenteditable="true"]').waitFor();
  const third = await wordBox(page, "Hiring");
  await page.mouse.click(third.x + 4, third.y + third.h / 2);
  await until(() => page.evaluate(() => getSelection()?.anchorNode?.parentElement?.closest(".ProseMirror > p")?.textContent?.startsWith("Hiring")), "the caret is in the third paragraph");
  // And the editor's own selection is there too (at 4x slower CPU the DOM caret can be ahead of it).
  await until(() => page.evaluate(() => document.querySelector(".ProseMirror").editor?.state.selection.$from.parent.textContent.startsWith("Hiring")), "the editor's selection is in the third paragraph");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Backspace");
  try {
    await page.locator(".page-ink-status").getByText("2 marks lost their place").waitFor({ timeout: 20_000 });
  } catch (error) {
    await page.screenshot({ path: join(SHOTS, "failed-lost.png") });
    const status = await page.locator(".page-ink-status").textContent().catch(() => null);
    throw new Error(`lost ink: status ${JSON.stringify(status)}, strokes ${await strokes(page)}, blocks ${JSON.stringify(await page.locator(".ProseMirror > *").allTextContents())}`, { cause: error });
  }
  await page.screenshot({ path: join(SHOTS, "light-desktop-lost.png") });
  await page.locator(".page-ink-status").getByRole("button", { name: "Show" }).click();
  await until(async () => (await page.locator(".page-ink-status").count()) === 0, "Show frees the lost ink");

  // ── The Draw control: a mouse draws; Done ends it ──
  await page.locator("[data-page-draw]").click();
  const venue = await wordBox(page, "venue");
  const count = await strokes(page);
  await page.mouse.move(venue.x + 300, venue.y);
  await page.mouse.down();
  for (const [x, y] of scribble(venue.x + 300, venue.y, 80)) await page.mouse.move(x, y);
  await page.mouse.up();
  await until(async () => (await strokes(page)) === count + 1, "a mouse draws in Draw mode");
  // The mouse shows the pen's own dot (components/ink/cursor.ts), not a crosshair.
  await page.mouse.move(venue.x + 320, venue.y + 30);
  await until(
    async () => (await page.evaluate(() => getComputedStyle(document.querySelector(".page-ink-surface .ProseMirror")).cursor)).startsWith('url("data:image/svg+xml'),
    "Draw mode shows the pen's cursor over the page",
  );
  await page.screenshot({ path: join(SHOTS, "light-desktop-draw.png") });
  // ── Erase parts of strokes: the eraser's menu, then a cut through a fresh mouse stroke leaves its two ends ──
  const inkIds = () => page.locator("[data-ink-id]").evaluateAll((paths) => paths.map((path) => path.getAttribute("data-ink-id")));
  const idsBefore = new Set(await inkIds());
  const editorBox = await page.locator(".ProseMirror").boundingBox();
  const wx = editorBox.x + 420;
  const wy = editorBox.y + editorBox.height + 50;
  await page.mouse.move(wx, wy);
  await page.mouse.down();
  for (let i = 0; i < 30; i += 1) await page.mouse.move(wx + i * 4, wy + Math.sin(i / 2) * 9);
  await page.mouse.up();
  await until(async () => (await inkIds()).some((id) => !idsBefore.has(id)), "a stroke to cut");
  const cutId = (await inkIds()).find((id) => !idsBefore.has(id));
  const cutBox = await page.locator(`[data-ink-id="${cutId}"]`).boundingBox();
  await toolRow(page).getByRole("button", { name: "Eraser options" }).click();
  await page.getByRole("radio", { name: "Erase parts of strokes" }).click();
  assert.equal(await toolRow(page).getByRole("radio", { name: "Eraser", exact: true }).getAttribute("aria-checked"), "true");
  const beforeCut = await strokes(page);
  const middle = cutBox.x + cutBox.width / 2;
  await page.mouse.move(middle, cutBox.y - 12);
  await page.mouse.down();
  for (let y = cutBox.y - 12; y <= cutBox.y + cutBox.height + 12; y += 4) await page.mouse.move(middle, y);
  await page.waitForTimeout(100);
  await page.mouse.up();
  try {
    await until(async () => (await page.locator(`[data-ink-id="${cutId}"]`).count()) === 0, "the cut stroke is gone");
  } catch (error) {
    await page.screenshot({ path: join(SHOTS, "failed-erase-parts.png") });
    throw error;
  }
  assert.ok((await strokes(page)) >= beforeCut + 1, "and its two ends are new strokes");
  await page.screenshot({ path: join(SHOTS, "light-desktop-erase-parts.png") });
  await toolRow(page).getByRole("button", { name: "Eraser options" }).click();
  await page.getByRole("radio", { name: "Erase whole strokes" }).click();
  await toolRow(page).getByRole("radio", { name: "Pen", exact: true }).click();
  await toolRow(page).getByRole("button", { name: /Done/ }).click();
  assert.equal(await page.locator("[data-page-draw]").getAttribute("aria-pressed"), "false");

  // ── Margin ink stays on screen in a narrower window (an iPad in portrait) ──
  const column = await page.locator(".block-editor-body").boundingBox();
  const friday = await wordBox(page, "Friday.");
  const inMargin = await strokes(page);
  await pen(cdp, line(column.x + column.width + 30, friday.y, column.x + column.width + 30, friday.y + 40, 12));
  await until(async () => (await strokes(page)) === inMargin + 1, "a stroke in the right margin");
  await page.setViewportSize({ width: 834, height: 900 });
  await page.waitForTimeout(500);
  const margin = await boxOfStroke(page, inMargin);
  assert.ok(margin.x >= 0 && margin.x + margin.width <= 834, `margin ink is on screen at 834 px (${Math.round(margin.x)}..${Math.round(margin.x + margin.width)})`);
  assert.ok(await saveInView(page), "at 834 px the tool row leaves the save state in view");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(500);

  // ── ⌘Z after a pen stroke takes the stroke back, then the typing before it ──
  const fridayAt = await wordBox(page, "Friday.");
  await page.mouse.click(fridayAt.x + fridayAt.w - 2, fridayAt.y + fridayAt.h / 2);
  await page.keyboard.type(" Noted");
  await page.waitForTimeout(700);
  const typedText = () => page.locator(".ProseMirror").innerText();
  assert.match(await typedText(), /Noted/);
  const beforeStroke = await strokes(page);
  const ask = await wordBox(page, "Ask");
  await pen(cdp, line(ask.x, ask.y + ask.h + 4, ask.x + 40, ask.y + ask.h + 4, 10));
  await until(async () => (await strokes(page)) === beforeStroke + 1, "the stroke drawn");
  await page.keyboard.press("Control+z");
  await until(async () => (await strokes(page)) === beforeStroke, "⌘Z takes the stroke back");
  assert.match(await typedText(), /Noted/, "and leaves the typing");
  await page.keyboard.press("Control+z");
  await until(async () => !/Noted/.test(await typedText()), "the next ⌘Z takes the typing back");
  assert.equal(await strokes(page), beforeStroke);
  // Leaving the page within a moment of a change keeps it only as this tab's draft (a page-saving matter, not
  // ink's): wait for the undo to be saved before the pen taps below open other pages.
  await until(async () => (await page.getByText("All changes saved", { exact: true }).count()) > 0, "the undo is saved");

  // ── A pen tap on a mention or a link opens it ──
  const mention = await page.locator(".ProseMirror a.mention").boundingBox();
  await pen(cdp, [[mention.x + 8, mention.y + mention.height / 2], [mention.x + 9, mention.y + mention.height / 2]]);
  await page.waitForURL(new RegExp(`/pages/${otherId}`));
  await page.goBack();
  await page.locator(".ProseMirror a[href='/today']").waitFor();
  const link = await page.locator(".ProseMirror a[href='/today']").boundingBox();
  await pen(cdp, [[link.x + 6, link.y + link.height / 2], [link.x + 7, link.y + link.height / 2]]);
  await page.waitForURL(/\/today/);
  assert.deepEqual(tab.errors, [], tab.errors.join("\n"));
  await closeView(tab);

  // ── A project page and meeting notes take a pen the same way ──
  const project = await call(session, "/api/projects", "POST", { name: "Field trial" });
  assert.equal(project.status, 201, project.text);
  const projectId = project.body.project.id;
  assert.equal((await call(session, `/api/projects/${projectId}`, "PATCH", { content: { type: "doc", content: [{ type: "paragraph", content: text("Goals for the trial: three sites, two weeks each.") }] } })).status, 200);
  const meeting = await call(session, "/api/meetings/sessions", "POST", { title: "Site review" });
  assert.equal(meeting.status, 201, meeting.text);
  const meetingId = (meeting.body.session ?? meeting.body).id;
  assert.equal((await call(session, `/api/meetings/sessions/${meetingId}`, "PATCH", { content: { type: "doc", content: [{ type: "paragraph", content: text("Agreed: start at the north site on Monday.") }] } })).status, 200);
  const task = await call(session, "/api/tasks", "POST", { title: "Order seed trays", status: "todo" });
  assert.ok(task.status < 300, task.text);
  const taskId = task.body.task.id;
  assert.equal((await call(session, `/api/tasks/${taskId}/page`, "PUT", { revision: 0, content: { type: "doc", content: [{ type: "paragraph", content: text("Order seed trays for the south beds before the frost.") }] } })).status, 200);
  const views = [
    ["project", "project", projectId, `/projects/${projectId}`, "three sites"],
    ["meeting", "meeting", meetingId, `/meetings?session=${meetingId}`, "north site"],
    ["task", "task", taskId, `/tasks/${taskId}`, "seed trays"],
    ["peek", "task", taskId, `/board?peek=${taskId}`, "south beds"],
  ];
  for (const [name, kind, id, path, word] of views) {
    const view = await open({ path });
    await view.page.locator(".ProseMirror").filter({ hasText: word }).waitFor({ timeout: 120_000 });
    await view.page.waitForTimeout(800);
    const had = (await marksOn(kind, id)).length;
    const box = await wordBox(view.page, word);
    await pen(view.cdp, ellipse(box.x + box.w / 2, box.y + box.h / 2, box.w / 2 + 10, box.h / 2 + 6));
    await until(async () => (await marksOn(kind, id)).length > had, `${name}: the mark is saved`).catch(async (error) => {
      await view.page.screenshot({ path: join(SHOTS, `failed-${name}.png`) });
      const seen = await view.page.evaluate(() => ({ surface: Boolean(document.querySelector(".page-ink-surface")), gate: document.body.innerText.includes("Choose where to continue"), row: Boolean(document.querySelector(".ink-row")) }));
      throw new Error(`${error.message}: ${JSON.stringify(seen)}; page errors: ${view.errors.join(" | ")}`);
    });
    if (name === "peek") assert.equal(await view.page.locator("[data-page-draw]").count(), 1, "the task peek has the Draw control");
    if (name === "project") {
      // The project page's own save label ("Saving…", "Saved", "Not saved" with Retry) stays clear of the row.
      await view.page.mouse.click(box.x + box.w + 120, box.y + box.h / 2);
      await view.page.keyboard.press("End");
      await view.page.keyboard.type(" Soon.");
      await view.page.locator(".project-save").getByText(/Saving|Saved/).waitFor();
      assert.ok(await saveInView(view.page), "project: the tool row leaves the save label in view");
    }
    await view.page.screenshot({ path: join(SHOTS, `light-desktop-${name}.png`) });
    assert.deepEqual(view.errors, [], view.errors.join("\n"));
    await closeView(view);
  }

  // ── A mark in a closed toggle is hidden, not moved onto the same word outside it ──
  const seeds = await call(session, "/api/pages", "POST", { title: "Seed plan" });
  assert.equal(seeds.status, 201, seeds.text);
  const seedsId = seeds.body.page.id;
  const toggled = {
    type: "doc",
    content: [
      { type: "paragraph", content: text("Water the beans on Monday.") },
      { type: "toggleBlock", attrs: { collapsed: false }, content: [{ type: "paragraph", content: text("Later") }, { type: "paragraph", content: text("Water the beans on Friday.") }] },
    ],
  };
  assert.equal((await call(session, `/api/pages/${seedsId}`, "PUT", { revision: 1, content: toggled })).status, 200);
  const toggleId = (await call(session, `/api/pages/${seedsId}`)).body.content.content[1].attrs.blockId;
  assert.ok(toggleId, "the toggle has an id");
  const folded = await open({ path: `/pages/${seedsId}`, touch: true });
  await folded.page.locator('.ProseMirror[contenteditable="true"]').waitFor();
  const inner = await wordBox(folded.page, "beans", false, 1);
  await pen(folded.cdp, ellipse(inner.x + inner.w / 2, inner.y + inner.h / 2, inner.w / 2 + 10, inner.h / 2 + 6));
  await until(async () => (await marksOn("page", seedsId)).length === 1, "the mark in the toggle is saved");
  const markIn = (await marksOn("page", seedsId))[0];
  assert.equal(markIn.customData.ensemble.anchor.block, toggleId, "it hangs on the toggle");
  // And a note in the margin beside the toggle's body line: it keeps that line.
  const foldedColumn = await folded.page.locator(".block-editor-body").boundingBox();
  await pen(folded.cdp, line(foldedColumn.x + foldedColumn.width + 30, inner.y, foldedColumn.x + foldedColumn.width + 30, inner.y + inner.h, 10));
  await until(async () => (await serverInk("page", seedsId)).length === 2, "the margin note is saved");
  const note = (await serverInk("page", seedsId)).find((element) => element.customData.ensemble.anchor.kind === "block");
  assert.deepEqual([note.customData.ensemble.anchor.id, note.customData.ensemble.anchor.line?.quote], [toggleId, "Water the beans on Friday."], "it keeps the toggle's body line");
  // Straight after the pen beside the body line: the block controls it moved there don't take this click.
  await folded.page.locator(".toggle-block-trigger").click();
  await folded.page.waitForTimeout(800);
  assert.equal(await strokes(folded.page), 0, "closed: neither the mark nor the margin note is drawn, on the word above or anywhere");
  assert.equal(await folded.page.locator(".page-ink-status").count(), 0, "and not lost");
  await folded.page.waitForTimeout(1200);
  const kept = (await marksOn("page", seedsId))[0];
  assert.deepEqual(kept.customData.ensemble.anchor, markIn.customData.ensemble.anchor, "and nothing re-anchored it");
  await folded.page.locator(".toggle-block-trigger").click();
  await until(async () => (await strokes(folded.page)) === 2, "open again: the mark and the note are back");
  const back = await wordBox(folded.page, "beans", false, 1);
  const shown = await boxOfStroke(folded.page, 0);
  assert.ok(Math.abs(shown.y + shown.height / 2 - (back.y + back.h / 2)) < 12 && shown.x <= back.x + 4, "on its own words");
  assert.deepEqual(folded.errors, [], folded.errors.join("\n"));
  await closeView(folded);

  // ── Ink beside a list item follows it, stays beside it when its words are edited, and stays where it was drawn when its item goes ──
  const errands = await call(session, "/api/pages", "POST", { title: "Errands" });
  assert.equal(errands.status, 201, errands.text);
  const errandsId = errands.body.page.id;
  const item = (words) => ({ type: "listItem", content: [{ type: "paragraph", content: text(words) }] });
  const listOf = (...words) => ({ type: "doc", content: [{ type: "bulletList", content: words.map(item) }] });
  assert.equal((await call(session, `/api/pages/${errandsId}`, "PUT", { revision: 1, content: listOf("Send the invites", "Book the venue", "Order food") })).status, 200);
  const listed = await open({ path: `/pages/${errandsId}`, touch: true });
  await listed.page.locator('.ProseMirror[contenteditable="true"]').waitFor();
  const venueAt = await wordBox(listed.page, "Book the venue");
  const listColumn = await listed.page.locator(".block-editor-body").boundingBox();
  const listMargin = listColumn.x + listColumn.width + 30;
  await pen(listed.cdp, line(listMargin, venueAt.y, listMargin, venueAt.y + venueAt.h, 10));
  await until(async () => (await serverInk("page", errandsId)).length === 1, "the note beside the item is saved");
  const beside = (await serverInk("page", errandsId))[0].customData.ensemble.anchor;
  assert.equal(beside.kind, "block");
  assert.deepEqual(beside.line && [beside.line.quote, beside.line.prefix, beside.line.suffix], ["Book the venue", "Send the invites", "Order food"], "it keeps its item and the items beside it");
  assert.ok(Math.abs(beside.line.dy - (venueAt.y - (await wordBox(listed.page, "Send the invites")).y)) < 6, `and how far its item is below the list's top (${beside.line.dy})`);
  const noteBox = async (index = 0) => boxOfStroke(listed.page, index);
  const besideItem = (note, words) => Math.abs(note.y + note.height / 2 - (words.y + words.h / 2)) < 12;
  assert.ok(besideItem(await noteBox(), venueAt), "beside its item");
  // An item added above it: the note moves down with its item.
  const firstItem = await wordBox(listed.page, "Send the invites");
  await listed.page.mouse.click(firstItem.x + firstItem.w - 2, firstItem.y + firstItem.h / 2);
  await listed.page.keyboard.press("End");
  await listed.page.keyboard.press("Enter");
  await listed.page.keyboard.type("Draft the agenda");
  await listed.page.waitForTimeout(600);
  const venueNow = await wordBox(listed.page, "Book the venue");
  const noteMoved = await noteBox();
  assert.ok(venueNow.y > venueAt.y + 10, "the item moved down");
  assert.ok(besideItem(noteMoved, venueNow), `the note moved with it (${Math.round(noteMoved.y)} beside ${Math.round(venueNow.y)})`);
  // Found by its words and the item below only: once the typing pauses, it keeps its line again as it reads now.
  await until(async () => (await serverInk("page", errandsId))[0].customData.ensemble.anchor.line?.prefix === "Draft the agenda", "the note's line is kept again after the edit", 15_000);
  assert.ok(besideItem(await noteBox(), await wordBox(listed.page, "Book the venue")), "and it stays where it is");
  // A second note beside the last item; then that item's words edited: both its neighbours are as they were, so
  // the note stays beside it, and so does the first note.
  const foodAt = await wordBox(listed.page, "Order food");
  await pen(listed.cdp, line(listMargin, foodAt.y, listMargin, foodAt.y + foodAt.h, 10));
  await until(async () => (await serverInk("page", errandsId)).length === 2, "the second note is saved");
  const secondNote = (await serverInk("page", errandsId)).find((element) => element.customData.ensemble.anchor.line?.quote !== "Book the venue");
  assert.equal(secondNote?.customData.ensemble.anchor.line?.quote, "Order food", "written apart beside the next item: that item's line, not the note above's");
  await listed.page.mouse.click(foodAt.x + foodAt.w - 2, foodAt.y + foodAt.h / 2);
  await listed.page.keyboard.press("End");
  await listed.page.keyboard.type(" and drinks");
  await listed.page.waitForTimeout(600);
  const foodNow = await wordBox(listed.page, "Order food and drinks");
  assert.ok(besideItem(await noteBox(1), foodNow), "the note stays beside its edited item");
  assert.ok(besideItem(await noteBox(0), await wordBox(listed.page, "Book the venue")), "and the first note beside its own");
  assert.equal(await strokes(listed.page), 2);
  assert.equal(await listed.page.locator(".page-ink-status").count(), 0, "nothing lost");
  assert.deepEqual(listed.errors, [], listed.errors.join("\n"));
  await closeView(listed);

  // ── Notes written apart beside three neighbouring items keep their own items when one is inserted between them ──
  const chores = await call(session, "/api/pages", "POST", { title: "Chores" });
  assert.equal(chores.status, 201, chores.text);
  const choresId = chores.body.page.id;
  assert.equal((await call(session, `/api/pages/${choresId}`, "PUT", { revision: 1, content: listOf("Sweep", "Mop", "Dust", "Iron") })).status, 200);
  const chore = await open({ path: `/pages/${choresId}`, touch: true });
  await chore.page.locator('.ProseMirror[contenteditable="true"]').waitFor();
  const choreMargin = (await chore.page.locator(".block-editor-body").boundingBox()).x + (await chore.page.locator(".block-editor-body").boundingBox()).width + 30;
  for (const [index, word] of ["Sweep", "Mop", "Dust"].entries()) {
    const at = await wordBox(chore.page, word);
    await pen(chore.cdp, line(choreMargin, at.y, choreMargin, at.y + at.h, 10));
    await until(async () => (await serverInk("page", choresId)).length === index + 1, `the note beside ${word} is saved`);
    // A moment between them, as between separate notes.
    await chore.page.waitForTimeout(1_700);
  }
  const choreNotes = await serverInk("page", choresId);
  assert.deepEqual(choreNotes.map((element) => element.customData.ensemble.anchor.line?.quote).sort(), ["Dust", "Mop", "Sweep"], "each note keeps its own item");
  const mop = await wordBox(chore.page, "Mop");
  await chore.page.mouse.click(mop.x + mop.w - 2, mop.y + mop.h / 2);
  await chore.page.keyboard.press("End");
  await chore.page.keyboard.press("Enter");
  await chore.page.keyboard.type("Vacuum");
  await chore.page.waitForTimeout(600);
  for (const [index, word] of ["Sweep", "Mop", "Dust"].entries()) {
    const at = await wordBox(chore.page, word);
    const drawn = await boxOfStroke(chore.page, index);
    assert.ok(Math.abs(drawn.y + drawn.height / 2 - (at.y + at.h / 2)) < 12, `the note beside ${word} is beside it after Vacuum is added (${Math.round(drawn.y)} beside ${Math.round(at.y)})`);
  }
  assert.deepEqual(chore.errors, [], chore.errors.join("\n"));
  await closeView(chore);

  // ── A note written over two items stays one note beside its first; its item deleted, it stays where it was drawn ──
  const packing = await call(session, "/api/pages", "POST", { title: "Packing" });
  assert.equal(packing.status, 201, packing.text);
  const packingId = packing.body.page.id;
  assert.equal((await call(session, `/api/pages/${packingId}`, "PUT", { revision: 1, content: listOf("Tent", "Stove", "Water", "Map") })).status, 200);
  const packer = await open({ path: `/pages/${packingId}`, touch: true });
  await packer.page.locator('.ProseMirror[contenteditable="true"]').waitFor();
  const tent = await wordBox(packer.page, "Tent");
  const stove = await wordBox(packer.page, "Stove");
  const packColumn = await packer.page.locator(".block-editor-body").boundingBox();
  const packMargin = packColumn.x + packColumn.width + 30;
  // Two lines of handwriting in one go: two strokes beside "Tent", then one just below them, beside "Stove".
  await pen(packer.cdp, line(packMargin, tent.y + 2, packMargin + 20, tent.y + tent.h - 2, 10));
  await pen(packer.cdp, line(packMargin + 26, tent.y + 2, packMargin + 46, tent.y + tent.h - 2, 10));
  await pen(packer.cdp, line(packMargin, stove.y + 2, packMargin + 40, stove.y + stove.h - 2, 10));
  await until(async () => (await serverInk("page", packingId)).length === 3, "the two-line note is saved");
  assert.deepEqual((await serverInk("page", packingId)).map((element) => element.customData.ensemble.anchor.line?.quote), ["Tent", "Tent", "Tent"], "every stroke of it keeps the note's first item");
  const [topBefore, lowBefore] = [await boxOfStroke(packer.page, 0), await boxOfStroke(packer.page, 2)];
  // An item inserted between its lines: the note stays whole, beside "Tent".
  await packer.page.mouse.click(tent.x + tent.w - 2, tent.y + tent.h / 2);
  await packer.page.keyboard.press("End");
  await packer.page.keyboard.press("Enter");
  await packer.page.keyboard.type("Rope");
  await packer.page.waitForTimeout(600);
  const [topAfter, lowAfter] = [await boxOfStroke(packer.page, 0), await boxOfStroke(packer.page, 2)];
  // Measured against "Tent" itself: typing can scroll the page.
  const tentAfter = await wordBox(packer.page, "Tent");
  const apart = { beside: Math.round(topAfter.y - tentAfter.y - (topBefore.y - tent.y)), lines: Math.round(lowAfter.y - topAfter.y - (lowBefore.y - topBefore.y)) };
  assert.ok(Math.abs(apart.beside) < 3 && Math.abs(apart.lines) < 3, `the note stays beside "Tent" and is not pulled apart (${JSON.stringify(apart)})`);
  // "Water" with its own note, then "Water" deleted: no line is it any more, so the note stays where it was drawn
  // in the list, drawn and not lost.
  const water = await wordBox(packer.page, "Water");
  await pen(packer.cdp, line(packMargin, water.y + 2, packMargin, water.y + water.h - 2, 10));
  await until(async () => (await serverInk("page", packingId)).length === 4, "the note beside Water is saved");
  const waterNote = await boxOfStroke(packer.page, 3);
  await packer.page.mouse.click(water.x + water.w - 2, water.y + water.h / 2);
  await packer.page.keyboard.press("End");
  await packer.page.keyboard.press("Shift+Home");
  await packer.page.keyboard.press("Backspace");
  await packer.page.keyboard.press("Backspace");
  await packer.page.waitForTimeout(600);
  assert.equal(await packer.page.locator(".ProseMirror li").count(), 4, "Water's item is gone");
  const stayed = await boxOfStroke(packer.page, 3);
  assert.equal(await strokes(packer.page), 4, "still drawn");
  assert.equal(await packer.page.locator(".page-ink-status").count(), 0, "and not lost");
  assert.ok(Math.abs(stayed.y - waterNote.y) < 3, `where it was drawn in the list (${Math.round(stayed.y)}, was ${Math.round(waterNote.y)})`);
  assert.deepEqual(packer.errors, [], packer.errors.join("\n"));
  await closeView(packer);

  // ── Marks settle on their words while someone else types before them, at 4x slower CPU and with no resize ──
  const settled = await call(session, "/api/pages", "POST", { title: "Settle" });
  assert.equal(settled.status, 201, settled.text);
  const settleId = settled.body.page.id;
  const settleContent = {
    type: "doc",
    content: [
      { type: "paragraph", content: text("Plans for alpha moved again this week, and bravo waits on the vendor while the team reviews the charlie draft for the board.") },
      { type: "paragraph", content: text("After that, delta ships with the new pricing, and echo follows once the pilot sites report back on the first month.") },
    ],
  };
  assert.equal((await call(session, `/api/pages/${settleId}`, "PUT", { revision: 1, content: settleContent })).status, 200);
  const marked = ["alpha", "bravo", "charlie", "delta", "echo"];
  const writer = await open({ path: `/pages/${settleId}`, touch: true });
  await writer.page.locator('.ProseMirror[contenteditable="true"]').waitFor();
  for (const word of marked) {
    const at = await wordBox(writer.page, word);
    await pen(writer.cdp, ellipse(at.x + at.w / 2, at.y + at.h / 2, at.w / 2 + 10, at.h / 2 + 6));
  }
  await until(async () => (await marksOn("page", settleId)).length === marked.length, "five marks saved");
  const typist = await open({ path: `/pages/${settleId}` });
  await typist.page.locator('.ProseMirror[contenteditable="true"]').waitFor();
  await writer.cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  for (const [word, typed] of [["Plans", "Update: the schedule changed again, so "], ["After", "Then "]]) {
    const at = await wordBox(typist.page, word);
    await typist.page.mouse.click(at.x + 1, at.y + at.h / 2);
    await typist.page.keyboard.press("Home");
    await typist.page.keyboard.type(typed, { delay: 40 });
  }
  await writer.page.waitForTimeout(2500);
  for (const [index, word] of marked.entries()) {
    const at = await wordBox(writer.page, word);
    const mark = await boxOfStroke(writer.page, index);
    const on = mark.x <= at.x + 4 && mark.x + mark.width >= at.x + at.w - 4 && Math.abs(mark.y + mark.height / 2 - (at.y + at.h / 2)) < 12;
    assert.ok(on, `2.5 s after the other tab stopped typing, the mark on "${word}" is on its words (mark ${Math.round(mark.x)},${Math.round(mark.y)}; words ${Math.round(at.x)},${Math.round(at.y)})`);
  }
  await writer.cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  assert.deepEqual(writer.errors, [], writer.errors.join("\n"));
  await closeView(typist);
  await closeView(writer);

  // ── Many strokes: typing costs about what it costs on a page without ink, at 4× slower CPU ──
  const rows = Array.from({ length: 40 }, (_, i) => ({ type: "paragraph", content: text(`Row ${i + 1}: plant the beans after the last frost and water them twice a week until they flower.`) }));
  const heavyPages = [];
  for (const title of ["Garden plan", "Garden plan, inked"]) {
    const made = await call(session, "/api/pages", "POST", { title });
    assert.equal(made.status, 201, made.text);
    assert.equal((await call(session, `/api/pages/${made.body.page.id}`, "PUT", { revision: 1, content: { type: "doc", content: rows } })).status, 200);
    heavyPages.push(made.body.page.id);
  }
  const [bareId, inkedId] = heavyPages;
  const blocks = (await call(session, `/api/pages/${inkedId}`)).body.content.content.map((node) => ({ id: node.attrs.blockId, text: node.content[0].text }));
  const sample = await serverInk();
  const blockStroke = sample.find((element) => element.customData.ensemble.anchor?.kind === "block");
  const textStroke = sample.find((element) => element.customData.ensemble.anchor?.kind === "text");
  const opened = await call(session, `/api/drawings/page/${inkedId}`, "POST", {});
  assert.ok(opened.status < 300, opened.text);
  const inkPage = opened.body.document.pages[0].id;
  const MANY = 2_500;
  const many = Array.from({ length: MANY }, (_, i) => {
    const block = blocks[i % blocks.length];
    const textual = i % 5 === 0;
    const start = block.text.indexOf("beans");
    const template = textual ? textStroke : blockStroke;
    // The template's own anchor fields (a mark's lines, w and h when drawn) with this block's words.
    const anchor = textual
      ? { ...template.customData.ensemble.anchor, block: block.id, quote: "beans", prefix: block.text.slice(Math.max(0, start - 20), start), suffix: block.text.slice(start + 5, start + 25), start, end: start + 5 }
      : { ...template.customData.ensemble.anchor, id: block.id };
    return { ...template, id: `many-${i}`, version: 1, versionNonce: i + 1, index: null, seed: i + 1, x: template.x + (i % 7) * 30, customData: { ...template.customData, ensemble: { ...template.customData.ensemble, anchor } } };
  });
  for (let i = 0; i < MANY; i += 500) {
    const wrote = await call(session, `/api/drawings/page/${inkedId}/pages/${inkPage}/elements`, "POST", { elements: many.slice(i, i + 500), clientId: "e2e-many" });
    assert.equal(wrote.status, 200, wrote.text);
    assert.equal(wrote.body.refused.length, 0, JSON.stringify(wrote.body.refused[0]));
  }
  async function typingCost(id, drawn) {
    const view = await open({ path: `/pages/${id}` });
    await view.page.locator('.ProseMirror[contenteditable="true"]').waitFor();
    await until(async () => (await strokes(view.page)) >= drawn, `${drawn} strokes drawn`, 60_000);
    const row = await wordBox(view.page, "Row 20:");
    await view.page.mouse.click(row.x + 2, row.y + row.h / 2);
    await view.page.keyboard.press("End");
    await view.page.waitForTimeout(1500);
    await view.cdp.send("Performance.enable");
    await view.cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const busy = async () => (await view.cdp.send("Performance.getMetrics")).metrics.find((metric) => metric.name === "TaskDuration").value;
    const from = await busy();
    await view.page.keyboard.type(" Then a row of peas.", { delay: 60 });
    await view.page.waitForTimeout(1000);
    const cost = (await busy()) - from;
    await view.cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    assert.deepEqual(view.errors, [], view.errors.join("\n"));
    await closeView(view);
    return cost;
  }
  // Twice each, alternating, and the better of each: one run of either page can be slowed by the machine.
  const runs = { bare: [], inked: [] };
  for (let round = 0; round < 2; round += 1) {
    runs.bare.push(await typingCost(bareId, 0));
    runs.inked.push(await typingCost(inkedId, MANY));
  }
  const bare = Math.min(...runs.bare);
  const inked = Math.min(...runs.inked);
  console.log("typing at 4× CPU", { runs: Object.fromEntries(Object.entries(runs).map(([key, list]) => [key, list.map((cost) => Math.round(cost * 1000))])), withoutInk: `${Math.round(bare * 1000)} ms`, [`with ${MANY} strokes`]: `${Math.round(inked * 1000)} ms`, ratio: Math.round((inked / bare) * 100) / 100 });
  assert.ok(inked <= bare * 2, `typing beside ${MANY} strokes costs ${Math.round((inked / bare) * 100) / 100}× a page without ink`);
  // The same beside a list of 50 items, every note keeping its item's line: each keystroke in the list finds them again.
  const items = Array.from({ length: 50 }, (_, i) => `Row ${i + 1}: plant the beans and water them twice a week.`);
  const listPages = [];
  for (const title of ["Garden list", "Garden list, inked"]) {
    const made = await call(session, "/api/pages", "POST", { title });
    assert.equal(made.status, 201, made.text);
    assert.equal((await call(session, `/api/pages/${made.body.page.id}`, "PUT", { revision: 1, content: listOf(...items) })).status, 200);
    listPages.push(made.body.page.id);
  }
  const [bareListId, inkedListId] = listPages;
  const listBlock = (await call(session, `/api/pages/${inkedListId}`)).body.content.content[0].attrs.blockId;
  const listDoc = await call(session, `/api/drawings/page/${inkedListId}`, "POST", {});
  assert.ok(listDoc.status < 300, listDoc.text);
  const listInkPage = listDoc.body.document.pages[0].id;
  const starts = items.map((_, i) => items.slice(0, i).join("").length);
  const notes = Array.from({ length: MANY }, (_, i) => {
    const at = i % items.length;
    const kept = { quote: items[at], prefix: at ? items[at - 1].slice(-32) : "", suffix: at < items.length - 1 ? items[at + 1].slice(0, 32) : "", start: starts[at], dy: at * 28 };
    return { ...blockStroke, id: `listed-${i}`, version: 1, versionNonce: i + 1, index: null, seed: i + 1, x: blockStroke.x + (i % 7) * 30, y: at * 28 + 2, customData: { ...blockStroke.customData, ensemble: { ...blockStroke.customData.ensemble, anchor: { kind: "block", id: listBlock, line: kept } } } };
  });
  for (let i = 0; i < MANY; i += 500) {
    const wrote = await call(session, `/api/drawings/page/${inkedListId}/pages/${listInkPage}/elements`, "POST", { elements: notes.slice(i, i + 500), clientId: "e2e-many" });
    assert.equal(wrote.status, 200, wrote.text);
    assert.equal(wrote.body.refused.length, 0, JSON.stringify(wrote.body.refused[0]));
  }
  const listRuns = { bare: [], inked: [] };
  for (let round = 0; round < 2; round += 1) {
    listRuns.bare.push(await typingCost(bareListId, 0));
    listRuns.inked.push(await typingCost(inkedListId, MANY));
  }
  const bareList = Math.min(...listRuns.bare);
  const inkedList = Math.min(...listRuns.inked);
  console.log("typing in a list at 4× CPU", { runs: Object.fromEntries(Object.entries(listRuns).map(([key, list]) => [key, list.map((cost) => Math.round(cost * 1000))])), withoutInk: `${Math.round(bareList * 1000)} ms`, [`with ${MANY} notes on its lines`]: `${Math.round(inkedList * 1000)} ms`, ratio: Math.round((inkedList / bareList) * 100) / 100 });
  assert.ok(inkedList <= bareList * 2, `typing in a list beside ${MANY} notes costs ${Math.round((inkedList / bareList) * 100) / 100}× a list without ink`);

  // ── A public link shows the ink, read only: no tool row, no Draw, and a pen writes nothing ──
  for (const [kind, id, word] of [["page", pageId, "the north"], ["meeting", meetingId, "north site"]]) {
    const made = await call(session, "/api/links", "POST", { kind, resourceId: id, role: "view" });
    assert.equal(made.status, 201, made.text);
    const saved = (await serverInk(kind, id)).length;
    assert.ok(saved > 0, `${kind}: has ink`);
    // A visitor: no session cookie.
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true });
    await context.route("**/*", (route) => {
      const headers = route.request().headers();
      if (headers["next-router-prefetch"] || headers.purpose === "prefetch") return route.fulfill({ status: 204 });
      return route.continue();
    });
    await context.addInitScript(() => localStorage.setItem("ensemble.appearance", JSON.stringify({ theme: "light" })));
    const visitor = await context.newPage();
    visitor.setDefaultNavigationTimeout(240_000);
    visitor.setDefaultTimeout(120_000);
    const errors = [];
    visitor.on("pageerror", (error) => errors.push(error.message));
    await visitor.goto(`${WEB}/p/${made.body.link.token}`, { waitUntil: "domcontentloaded" });
    await visitor.locator(".ProseMirror").filter({ hasText: word }).waitFor({ timeout: 120_000 });
    await until(async () => (await strokes(visitor)) === saved, `${kind} link: all ${saved} strokes shown`);
    await visitor.screenshot({ path: join(SHOTS, `light-desktop-link-${kind}.png`) });
    const box = await wordBox(visitor, word);
    const cdp = await context.newCDPSession(visitor);
    await pen(cdp, scribble(box.x, box.y + box.h + 30, 120));
    await visitor.waitForTimeout(1500);
    assert.equal(await strokes(visitor), saved, `${kind} link: a pen draws nothing`);
    assert.equal((await serverInk(kind, id)).length, saved, `${kind} link: nothing saved`);
    assert.equal(await toolRow(visitor).count(), 0, `${kind} link: no tool row`);
    assert.equal(await visitor.locator("[data-page-draw]").count(), 0, `${kind} link: no Draw control`);
    if (kind === "page") {
      // The owner writes while the visitor looks: the new ink reaches the link live (drawing.changed).
      const owner = await open();
      const ask = await wordBox(owner.page, "Ask");
      await pen(owner.cdp, scribble(ask.x, ask.y + ask.h + 44, 60));
      await until(async () => (await strokes(visitor)) === saved + 1, "the visitor sees the owner's new ink live");
      await closeView(owner);
    }
    assert.deepEqual(errors, [], errors.join("\n"));
    await context.close();
  }

  // ── One shared item: the recipient sees the owner's ink, and an edit share draws on it ──
  const friendEmail = `page-ink-friend-${Date.now().toString(36)}@ensemble.test`;
  const friendSignup = await fetch(`${API}/api/auth/signup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: friendEmail, password: "page-ink-pass-2", name: "Ben Ortiz" }) });
  assert.ok(friendSignup.ok, await friendSignup.clone().text());
  const friend = sessionOf(friendSignup);
  assert.equal((await call(friend, "/api/onboarding", "POST", { role: "engineer", templateId: "branch-desk" })).status, 200);
  assert.equal((await call(friend, "/api/preferences/ui.onboarding-tour", "PUT", { value: { v: 1, status: "completed", step: "finish", updatedAt: Date.now() } })).status, 200);
  const friendId = (await call(friend, "/api/auth/me")).body.user.id;
  const shared = await call(session, "/api/sharing/items", "POST", { kind: "page", resourceId: pageId, personId: friendId, role: "edit" });
  assert.equal(shared.status, 201, shared.text);
  const shareId = shared.body.shares[0].id;
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true });
    await context.route("**/*", (route) => {
      const headers = route.request().headers();
      if (headers["next-router-prefetch"] || headers.purpose === "prefetch") return route.fulfill({ status: 204 });
      return route.continue();
    });
    await context.addInitScript(() => localStorage.setItem("ensemble.appearance", JSON.stringify({ theme: "light" })));
    await context.addCookies([{ name: "ensemble_session", value: friend, url: WEB }]);
    const recipient = await context.newPage();
    recipient.setDefaultNavigationTimeout(240_000);
    recipient.setDefaultTimeout(120_000);
    const errors = [];
    recipient.on("pageerror", (error) => errors.push(error.message));
    await recipient.goto(`${WEB}/shared/${shareId}`, { waitUntil: "domcontentloaded" });
    await recipient.locator(".ProseMirror").filter({ hasText: "the north" }).waitFor({ timeout: 120_000 });
    const before = (await serverInk("page", pageId)).length;
    await until(async () => (await strokes(recipient)) === before, `the recipient sees all ${before} strokes`);
    assert.equal(await recipient.locator("[data-page-draw]").count(), 1, "an edit share has the Draw control");
    await recipient.screenshot({ path: join(SHOTS, "light-desktop-share.png") });
    const cdp = await context.newCDPSession(recipient);
    const ask = await wordBox(recipient, "Ask");
    await pen(cdp, scribble(ask.x + 300, ask.y + ask.h + 60, 70));
    await until(async () => (await serverInk("page", pageId)).length === before + 1, "the recipient's stroke is saved on the owner's page");
    assert.deepEqual(errors, [], errors.join("\n"));
    await closeView({ context, page: recipient }, friend);
  }

  // ── The pen bar: its menu, a column at a side, minimised to a pill, at the bottom on a desktop ──
  {
    const IPAD = "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
    const pad = await open({ width: 834, height: 1194, touch: true, scale: 2, penSeen: true, userAgent: IPAD });
    await toolRow(pad.page).waitFor();
    await pad.page.getByRole("button", { name: "More drawing options" }).click();
    const menu = pad.page.getByRole("group", { name: "Drawing options" });
    await menu.getByText("Pencil types text here").waitFor();
    await pad.page.screenshot({ path: join(SHOTS, "light-ipad-bar-menu.png") });
    await menu.getByRole("radio", { name: "Move to the left" }).click();
    await pad.page.locator('.ink-dock-float[data-dock="left"][data-column] .ink-row').waitFor();
    const column = await toolRow(pad.page).boundingBox();
    assert.ok(column.height > column.width && column.x >= 0 && column.y >= 0 && column.y + column.height <= 1194, `a column inside the screen (${JSON.stringify(column)})`);
    await pad.page.waitForTimeout(300);
    await pad.page.screenshot({ path: join(SHOTS, "light-ipad-bar-left.png") });
    await pad.page.getByRole("button", { name: "More drawing options" }).click();
    await pad.page.getByRole("group", { name: "Drawing options" }).getByText("Minimise").click();
    const pill = pad.page.locator(".ink-pill");
    await pill.waitFor();
    assert.match(await pill.getAttribute("aria-label"), /^Drawing tools: Pen, /);
    await pad.page.waitForTimeout(300);
    await pad.page.screenshot({ path: join(SHOTS, "light-ipad-bar-pill.png") });
    await pill.click();
    await toolRow(pad.page).waitFor();
    await closeView(pad);

    const desk = await open({ width: 1440, height: 900 });
    await desk.page.locator("[data-page-draw]").click();
    await toolRow(desk.page).waitFor();
    await desk.page.getByRole("button", { name: "More drawing options" }).click();
    await desk.page.screenshot({ path: join(SHOTS, "light-desktop-bar-menu.png") });
    await desk.page.getByRole("radio", { name: "Move to the bottom" }).click();
    await desk.page.locator('.ink-dock-float[data-dock="bottom"] .ink-row').waitFor();
    const bottom = await toolRow(desk.page).boundingBox();
    assert.ok(bottom.y + bottom.height <= 900 && bottom.y > 700, `at the bottom of the page on screen (${JSON.stringify(bottom)})`);
    await desk.page.waitForTimeout(300);
    await desk.page.screenshot({ path: join(SHOTS, "light-desktop-bar-bottom.png") });
    await desk.page.getByRole("button", { name: "More drawing options" }).click();
    await desk.page.getByRole("radio", { name: "Move to the top" }).click();
    await toolRow(desk.page).getByRole("button", { name: /Done/ }).click();
    await closeView(desk);
  }

  // ── Screenshots: light and dark, desktop, iPad and phone ──
  for (const theme of ["light", "dark"]) {
    for (const [name, viewport, touch] of [["desktop", { width: 1440, height: 900 }, false], ["ipad", { width: 834, height: 1194 }, true], ["phone", { width: 390, height: 844 }, true]]) {
      // On the iPad and the phone, as in a tab where a pen has written: the tool row shows over the page.
      const shot = await open({ ...viewport, theme, touch, scale: name === "desktop" ? 1 : 2, penSeen: touch });
      await until(async () => (await strokes(shot.page)) >= 4, `${theme} ${name}: ink shown`);
      if (touch) {
        await toolRow(shot.page).waitFor();
        const fits = await toolRow(shot.page).evaluate((row) => {
          const box = row.getBoundingClientRect();
          const inside = [...row.querySelectorAll("button")].every((button) => {
            const r = button.getBoundingClientRect();
            return r.width === 0 || (r.left >= box.left - 1 && r.right <= box.right + 1);
          });
          return inside && box.left >= 0 && box.right <= window.innerWidth;
        });
        assert.ok(fits, `${theme} ${name}: every tool fits in the row, on screen`);
        // Where the row needs the whole width, a copy of the save state shows under it.
        if (name === "phone") await shot.page.locator(".page-ink-save").getByText("All changes saved").waitFor();
        else assert.ok(await saveInView(shot.page), `${theme} ${name}: the save state is in view`);
      }
      await shot.page.waitForTimeout(400);
      await shot.page.screenshot({ path: join(SHOTS, `${theme}-${name}.png`), fullPage: true });
      await closeView(shot);
    }
  }
  console.log("page ink ok", { pageId, shots: SHOTS });
} finally {
  await browser.close();
}
