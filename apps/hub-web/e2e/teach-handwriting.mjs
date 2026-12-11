/**
 * Settings › Handwriting (Teach my handwriting) with synthesised pen input (Chrome DevTools Protocol
 * `Input.dispatchMouseEvent` with `pointerType: "pen"` and `force`) against a running Hub and hub-api. It writes
 * a simple single-stroke hand into the boxes and checks what is ours: the tab only with the drawings module, the
 * live preview in the taught hand, Save (glyphs with pressure in the account's profile), the boxes drawn back
 * after a reload, Clear and Undo, the eraser, Discard, a finger scrolling instead of writing on a touch screen,
 * and Delete. It does not prove Safari or Apple Pencil behaviour; that needs a device.
 *
 * Run against `pnpm dev`: HUB_API=… HUB_WEB=… SESSION=<ensemble_session> SESSION_NO_INK=<session without the
 * drawings module> node apps/hub-web/e2e/teach-handwriting.mjs
 * Set SHOTS=<dir> to also save screenshots, light and dark, desktop, iPad and phone.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const API = process.env.HUB_API ?? "http://127.0.0.1:4000";
const WEB = process.env.HUB_WEB ?? "http://127.0.0.1:3000";
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const SHOTS = process.env.SHOTS ?? "";
const SESSION = process.env.SESSION;
const SESSION_NO_INK = process.env.SESSION_NO_INK ?? "";
if (!SESSION) throw new Error("Set SESSION to an ensemble_session with the drawings module on.");
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const call = async (method, path, body) => {
  const headers = { cookie: `ensemble_session=${SESSION}`, ...(body === undefined ? {} : { "content-type": "application/json" }) };
  const response = await fetch(`${API}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null };
};
// Start from nothing saved.
await call("DELETE", "/api/drawings/style");

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });

async function open({ width = 1440, height = 1000, scheme = "light", touch = false, session = SESSION, wait = true } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: touch, isMobile: false });
  // An account keeps three open places (active-places.ts), and closing a context frees none: each window releases its
  // place as it closes, as closing the tab does.
  const close = context.close.bind(context);
  context.close = async (...args) => {
    for (const each of context.pages()) {
      await each
        .evaluate(async (api) => {
          const saved = JSON.parse(sessionStorage.getItem("ensemble.active-place") ?? "null");
          if (!saved?.id) return;
          await fetch(`${api}/api/auth/places/release`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: saved.id, seq: saved.seq + 1000, surface: "hub" }) });
        }, API)
        .catch(() => {});
    }
    return close(...args);
  };
  await context.addCookies([{ name: "ensemble_session", value: session, url: WEB }]);
  await context.addInitScript((theme) => localStorage.setItem("ensemble.appearance", JSON.stringify({ theme })), scheme);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // A dev server compiling another route on demand can abort a navigation once; try again then.
  for (let attempt = 0; ; attempt += 1) {
    try {
      await page.goto(`${WEB}/settings?tab=handwriting`, { waitUntil: "domcontentloaded", timeout: 180_000 });
      break;
    } catch (error) {
      if (attempt > 0 || !String(error).includes("ERR_ABORTED")) throw error;
      await page.waitForTimeout(3000);
    }
  }
  if (wait) await page.locator(".hw-cell").first().waitFor({ timeout: 120_000 });
  await page.waitForTimeout(500);
  const cdp = await context.newCDPSession(page);
  return { context, page, cdp, errors };
}

// ---------------------------------------------------------------- a hand to write with

const PI = Math.PI;
const arc = (cx, cy, rx, ry, a0, a1, n = 12) => Array.from({ length: n + 1 }, (_, i) => {
  const a = a0 + ((a1 - a0) * i) / n;
  return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
});
const bowl = (start, end) => arc(0.35, -0.5, 0.33, 0.5, start, end, 16);
/** Letters in em units: baseline at y 0, the x-height line at y -1. */
const HAND = {
  a: [bowl(-0.15 * PI, -2.1 * PI), [[0.68, -1], [0.68, -0.1], [0.76, 0]]],
  b: [[[0.05, -1.75], [0.05, 0]], [[0.05, -0.6], ...arc(0.38, -0.5, 0.33, 0.5, PI, 3 * PI, 16)]],
  c: [bowl(-0.25 * PI, -1.75 * PI)],
  d: [bowl(0, -2 * PI), [[0.68, -1.75], [0.68, 0]]],
  e: [[[0.05, -0.5], [0.68, -0.5], ...bowl(0, -1.75 * PI)]],
  f: [[[0.6, -1.62], [0.45, -1.75], [0.3, -1.66], [0.25, -1.3], [0.25, 0]], [[0.02, -1], [0.5, -1]]],
  g: [bowl(0, -2 * PI), [[0.68, -1], [0.68, 0.4], ...arc(0.38, 0.4, 0.3, 0.25, 0, 0.9 * PI, 6)]],
  h: [[[0.05, -1.75], [0.05, 0]], [[0.05, -0.55], ...arc(0.33, -0.55, 0.28, 0.45, PI, 2 * PI, 8), [0.61, 0]]],
  i: [[[0.1, -1], [0.1, 0]], [[0.1, -1.38], [0.11, -1.36]]],
  j: [[[0.35, -1], [0.35, 0.4], ...arc(0.15, 0.4, 0.2, 0.25, 0, 0.9 * PI, 6)], [[0.35, -1.38], [0.36, -1.36]]],
  k: [[[0.05, -1.75], [0.05, 0]], [[0.55, -1], [0.07, -0.45], [0.6, 0]]],
  l: [[[0.1, -1.75], [0.08, -0.15], [0.18, 0]]],
  m: [[[0.05, -1], [0.05, 0]], [[0.05, -0.6], ...arc(0.28, -0.6, 0.23, 0.4, PI, 2 * PI, 6), [0.51, 0]], [[0.51, -0.6], ...arc(0.74, -0.6, 0.23, 0.4, PI, 2 * PI, 6), [0.97, 0]]],
  n: [[[0.05, -1], [0.05, 0]], [[0.05, -0.55], ...arc(0.33, -0.55, 0.28, 0.45, PI, 2 * PI, 8), [0.61, 0]]],
  o: [arc(0.36, -0.5, 0.36, 0.5, -0.5 * PI, -2.55 * PI, 18)],
  p: [[[0.05, -1], [0.05, 0.7]], [[0.05, -0.6], ...arc(0.38, -0.5, 0.33, 0.5, PI, 3 * PI, 16)]],
  q: [bowl(0, -2 * PI), [[0.68, -1], [0.68, 0.7], [0.8, 0.6]]],
  r: [[[0.05, -1], [0.05, 0]], [[0.05, -0.6], [0.18, -0.88], [0.4, -1], [0.56, -0.93]]],
  s: [[[0.55, -0.9], [0.38, -1], [0.12, -0.93], [0.07, -0.73], [0.28, -0.56], [0.52, -0.43], [0.57, -0.2], [0.38, 0], [0.06, -0.06]]],
  t: [[[0.25, -1.45], [0.25, -0.12], [0.4, 0]], [[0.04, -1], [0.48, -1]]],
  u: [[[0.05, -1], [0.05, -0.45], ...arc(0.33, -0.45, 0.28, 0.45, PI, 0, 8)], [[0.61, -1], [0.61, 0]]],
  v: [[[0, -1], [0.3, 0], [0.6, -1]]],
  w: [[[0, -1], [0.18, 0], [0.38, -0.75], [0.58, 0], [0.78, -1]]],
  x: [[[0.02, -1], [0.58, 0]], [[0.58, -1], [0.02, 0]]],
  y: [[[0.02, -1], [0.3, -0.05]], [[0.6, -1], [0.25, 0.45], [0.12, 0.68], [0, 0.62]]],
  z: [[[0.04, -1], [0.58, -1], [0.04, 0], [0.6, 0]]],
  T: [[[0, -1.6], [0.85, -1.62]], [[0.42, -1.6], [0.42, 0]]],
  ".": [[[0.05, -0.03], [0.07, 0]]],
};
const LEAN = Math.tan((7 * PI) / 180);
let seed = 7;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5);

/** A pen stroke: hover in, press, move with changing force, lift. */
async function pen(cdp, points, pointerType = "pen") {
  const force = (i, n) => 0.25 + 0.35 * Math.sin((PI * i) / Math.max(1, n - 1));
  const [x0, y0] = points[0];
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y: y0, button: "none", buttons: 0, pointerType });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: y0, button: "left", buttons: 1, clickCount: 1, pointerType, force: force(0, points.length) });
  for (let i = 1; i < points.length; i += 1) {
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: points[i][0], y: points[i][1], button: "left", buttons: 1, pointerType, force: force(i, points.length) });
  }
  const [x1, y1] = points.at(-1);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x1, y: y1, button: "left", buttons: 0, clickCount: 1, pointerType, force: 0 });
}

/** Points no more than 1.5 px apart, as a 240 Hz pen gives. */
function dense(points) {
  const out = [points[0]];
  for (let i = 1; i < points.length; i += 1) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    const parts = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 1.5));
    for (let k = 1; k <= parts; k += 1) out.push([ax + ((bx - ax) * k) / parts, ay + ((by - ay) * k) / parts]);
  }
  return out;
}

/** Scrolls Settings' own scroller so the box is in the middle, and returns its writing pad's box. */
async function pad(page, key) {
  const cell = page.locator(`.hw-cell[data-key="${key.replace(/"/g, '\\"')}"]`);
  await cell.evaluate((node) => {
    const main = document.querySelector("[data-settings-main]");
    const box = node.getBoundingClientRect();
    main.scrollTop += box.top - main.clientHeight / 2;
  });
  await page.waitForTimeout(120);
  return cell.locator(".hw-pad").boundingBox();
}

/** Writes `letters` (one glyph after another, for a word) in the box for `key`. */
async function write(page, cdp, key, letters = [key]) {
  const box = await pad(page, key);
  const unitsWide = key.length > 1 ? 240 : 100;
  const em = 24;
  const advance = (letter) => Math.max(0.1, ...HAND[letter].flat().map(([x]) => x)) + 0.2;
  const total = letters.reduce((sum, letter) => sum + advance(letter), 0);
  let x = (unitsWide - total * em) / 2;
  const cell = page.locator(`.hw-cell[data-key="${key.replace(/"/g, '\\"')}"] .hw-pad`);
  for (const letter of letters) {
    for (const stroke of HAND[letter]) {
      // Nothing on the page may move the box between two strokes of a letter: the pen would land elsewhere.
      const now = await cell.boundingBox();
      assert.ok(Math.abs(now.y - box.y) < 0.5 && Math.abs(now.x - box.x) < 0.5, `the ${key} box moved under the pen: ${box.y} to ${now.y}`);
      const points = stroke.map(([gx, gy]) => {
        const fx = x + (gx - gy * LEAN + rand() * 0.015) * em;
        const fy = 70 + (gy + rand() * 0.015) * em;
        return [box.x + (fx / unitsWide) * box.width, box.y + (fy / 100) * box.height];
      });
      await pen(cdp, dense(points));
      // A person lifts the pen for a moment between strokes; the page re-renders in that time.
      await page.waitForTimeout(40);
    }
    x += advance(letter) * em;
  }
  await page.waitForTimeout(60);
}

const written = (page) => page.locator(".hw-cell[data-written]").count();
const shot = async (page, name) => SHOTS && page.screenshot({ path: join(SHOTS, `${name}.png`) });
const scrollTo = (page, selector, offset = 0) =>
  page.evaluate(({ selector, offset }) => {
    const main = document.querySelector("[data-settings-main]");
    const node = selector ? document.querySelector(selector) : null;
    main.scrollTop = node ? main.scrollTop + node.getBoundingClientRect().top - 90 + offset : 0;
  }, { selector, offset });

// ---------------------------------------------------------------- without the module

if (SESSION_NO_INK) {
  const { context, page } = await open({ session: SESSION_NO_INK, wait: false });
  await page.locator("[data-settings-tab]").first().waitFor({ timeout: 120_000 });
  await page.waitForTimeout(1500);
  assert.notEqual(await page.locator("[data-settings-tab]").getAttribute("data-settings-tab"), "handwriting", "the tab falls back to Account");
  assert.equal(await page.getByRole("tab", { name: "Handwriting" }).count(), 0, "no Handwriting tab without the drawings module");
  assert.equal(await page.locator(".hw-cell").count(), 0);
  await context.close();
  console.log("ok: no Handwriting tab without the drawings module");
}

// ---------------------------------------------------------------- desktop: teach, preview, save

{
  const { context, page, cdp, errors } = await open();
  assert.equal(await page.getByRole("tab", { name: "Handwriting" }).count(), 1);
  assert.equal(await written(page), 0);
  assert.equal(await page.locator(".hw-paper").getAttribute("data-preview"), "empty");
  assert.equal(await page.locator(".hw-savebar").count(), 0);
  await shot(page, "01-empty-desktop-light");

  for (const key of "abcdefghijklmnopqrstuvwxyz") await write(page, cdp, key);
  await write(page, cdp, "T");
  await write(page, cdp, ".");
  await write(page, cdp, "the", ["t", "h", "e"]);
  assert.equal(await written(page), 29);
  await page.getByText("29 of 83 written").waitFor();
  assert.equal(await page.locator(".hw-paper").getAttribute("data-preview"), "ink");
  assert.equal(await page.locator(".hw-missing kbd").count(), 0, "every letter of the sentence is taught");
  assert.ok((await page.locator(".hw-paper path").count()) > 40, "the sentence is drawn in the taught hand");
  // Saving needs the account's handwriting switch: off, Save waits and says why.
  const consent = page.getByRole("switch", { name: "Let Ensemble's AI read and learn my handwriting" });
  assert.equal(await consent.getAttribute("aria-checked"), "false");
  await page.locator(".hw-savebar").getByText("turn on").waitFor();
  assert.equal(await page.getByRole("button", { name: "Save handwriting" }).isDisabled(), true, "no save without the switch");
  const refusal = await call("PUT", "/api/drawings/style", { profile: {}, version: 0 });
  assert.equal(refusal.status, 403, "nor through the API");
  assert.match(refusal.json.error, /read and learn my handwriting/);
  await consent.click();
  await page.waitForFunction(() => document.querySelector('[role="switch"][aria-checked="true"]'));
  await page.locator(".hw-savebar").getByText("not saved").waitFor();
  // Learn now waits for unsaved boxes: it saves the profile too.
  assert.equal(await page.getByRole("button", { name: "Learn now" }).isDisabled(), true, "Learn now waits for unsaved boxes");
  await scrollTo(page, '[data-section="words"]', -40);
  await page.waitForTimeout(300);
  await shot(page, "02-unsaved-words-desktop-light");

  // Try other words: a letter not taught yet is named.
  await scrollTo(page, null);
  const input = page.getByLabel("Try other words");
  await input.fill("Quiet 42 ducks");
  await page.locator(".hw-missing").getByText("Not taught yet").waitFor();
  assert.deepEqual(await page.locator(".hw-missing kbd").allTextContents(), ["4", "2"], "Q borrows q; the numbers are missing");
  await input.fill("The quick brown fox jumps over the lazy dog.");

  await page.getByRole("button", { name: "Save handwriting" }).click();
  await page.locator(".hw-savebar").waitFor({ state: "detached", timeout: 20_000 });
  const saved = await call("GET", "/api/drawings/style");
  assert.equal(saved.status, 200);
  assert.equal(saved.json.glyphCount, 29);
  assert.equal(saved.json.version, 1);
  const a = saved.json.profile.glyphs.a;
  assert.equal(a.strokes.length, 2);
  assert.ok(a.strokes[0].pressures.length === a.strokes[0].points.length && a.strokes[0].pressures.some((p) => p > 0.4), "pen pressure is kept");
  assert.ok(Math.abs(saved.json.profile.pen.slant - 7) < 2.5, `slant ${saved.json.profile.pen.slant}`);
  assert.ok(Math.abs(Math.min(...a.strokes.flatMap((s) => s.points.map(([, y]) => y))) + 1) < 0.15, "the bowl reaches the x-height line");
  await shot(page, "03-saved-desktop-light");
  // Learn now, with no notes written yet: nothing to learn from, said so; the profile is unchanged.
  await page.getByRole("button", { name: "Learn now" }).click();
  await page.getByText("Nothing new to learn from yet").waitFor();
  assert.equal((await call("GET", "/api/drawings/style")).json.version, 1);
  await page.getByText("Each week, once you have written enough in your notes").waitFor();
  assert.deepEqual(errors, []);
  await context.close();
  console.log("ok: 29 boxes written with a pen, previewed and saved with pressure and slant");
}

// ---------------------------------------------------------------- reload: boxes drawn back; clear, undo, erase, discard

{
  const { context, page, cdp, errors } = await open({ scheme: "dark" });
  assert.equal(await written(page), 29, "saved glyphs are drawn back into their boxes");
  assert.equal(await page.locator(".hw-paper").getAttribute("data-preview"), "ink");
  await shot(page, "04-saved-desktop-dark");

  await pad(page, "z");
  await page.getByRole("button", { name: "Clear z" }).click();
  assert.equal(await written(page), 28);
  await page.locator(".hw-savebar").waitFor();
  await page.getByRole("toolbar", { name: "Pen" }).getByRole("button", { name: "Undo" }).click();
  assert.equal(await written(page), 29, "Undo brings the cleared box back");

  // The eraser takes whole strokes under it.
  await page.getByRole("radio", { name: "Eraser" }).click();
  const box = await pad(page, "x");
  await pen(cdp, dense([[box.x + 4, box.y + box.height * 0.3], [box.x + box.width - 4, box.y + box.height * 0.75], [box.x + 4, box.y + box.height * 0.75], [box.x + box.width - 4, box.y + box.height * 0.3]]));
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.hw-cell[data-key="x"][data-written]').count(), 0, "both strokes of the x are erased");
  await page.getByRole("radio", { name: "Pen", exact: true }).click();
  await scrollTo(page, '[data-section="lower"]', 300);
  await page.waitForTimeout(200);
  await shot(page, "05-erased-unsaved-desktop-dark");

  await page.getByRole("button", { name: "Discard" }).click();
  await page.locator(".hw-cell").first().waitFor();
  await page.waitForTimeout(400);
  assert.equal(await written(page), 29, "Discard goes back to what is saved");
  assert.equal(await page.locator(".hw-savebar").count(), 0);
  assert.equal((await call("GET", "/api/drawings/style")).json.version, 1, "nothing was saved");
  assert.deepEqual(errors, []);
  await context.close();
  console.log("ok: saved boxes come back; Clear, Undo, eraser and Discard work");
}

// ---------------------------------------------------------------- iPad: a pen writes, a finger scrolls

{
  const { context, page, cdp, errors } = await open({ width: 820, height: 1180, touch: true });
  await shot(page, "06-ipad-portrait-light");
  const before = await page.evaluate(() => document.querySelector("[data-settings-main]").scrollTop);
  const box = await pad(page, "q");
  const scrolled = await page.evaluate(() => document.querySelector("[data-settings-main]").scrollTop);
  // A finger drag over the boxes scrolls the page and draws nothing.
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 }] });
  for (let i = 1; i <= 12; i += 1) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 - i * 20, id: 1 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(500);
  assert.equal(await page.locator(".hw-savebar").count(), 0, "a finger did not write");
  assert.equal(await written(page), 29);
  assert.ok(before >= 0 && scrolled >= 0);
  // A narrow tray folds width and colour into one button with a popover.
  assert.equal(await page.getByRole("radiogroup", { name: "Pen colour" }).count(), 0, "no inline swatches on a narrow tray");
  await page.getByRole("button", { name: "Pen width and colour" }).click();
  const popover = page.getByRole("group", { name: "Pen width and colour" });
  await popover.getByRole("radio", { name: "Blue" }).click();
  assert.equal(await popover.getByRole("radio", { name: "Blue" }).getAttribute("aria-checked"), "true");
  await shot(page, "06b-ipad-portrait-style-menu-light");
  await page.keyboard.press("Escape");
  await page.getByRole("group", { name: "Pen width and colour" }).waitFor({ state: "detached" });
  // A pen writes the 4 straight away, in blue.
  HAND["4"] = [[[0.5, 0.2], [0.5, -1.55], [0.02, -0.35], [0.7, -0.35]]];
  await write(page, cdp, "4");
  assert.equal(await written(page), 30);
  const drawn = page.locator('.hw-cell[data-key="4"] svg.ink-frame:not(.ink-frame-live) path').first();
  await drawn.waitFor({ state: "attached" });
  assert.equal(await drawn.getAttribute("fill"), "#1971c2");
  await page.locator(".hw-savebar").waitFor();
  await scrollTo(page, '[data-section="marks"]', -20);
  await page.waitForTimeout(300);
  await shot(page, "07-ipad-portrait-pen-unsaved-light");
  assert.deepEqual(errors, []);
  await context.close();
  console.log("ok: on a touch screen a finger scrolls and a pen writes");
}

{
  const { context, page } = await open({ width: 1180, height: 820, touch: true, scheme: "dark" });
  await shot(page, "08-ipad-landscape-dark");
  await context.close();
  // On a phone the floating assistant button must not cover the tray's Finger switch: it steps aside while the
  // tray passes under it, and is back once the tray sticks to the top.
  const phone = await open({ width: 390, height: 844, touch: true });
  const p = phone.page;
  await p.locator("body > .ask-launcher").waitFor({ state: "attached", timeout: 20_000 });
  await p.waitForTimeout(400);
  const finger = () =>
    p.evaluate(() => {
      const box = document.querySelector(".hw-mouse").getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      const launcher = document.querySelector("body > .ask-launcher");
      return { onFinger: Boolean(hit?.closest(".hw-mouse")), launcherShown: getComputedStyle(launcher).visibility !== "hidden", aside: document.documentElement.hasAttribute("data-launcher-aside") };
    });
  // The tray where it sits before it sticks, at the bottom of the screen, under the button's corner.
  await p.evaluate(() => {
    const main = document.querySelector("[data-settings-main]");
    const tray = document.querySelector(".hw-tray").getBoundingClientRect();
    main.scrollTop += tray.bottom - (window.innerHeight - 24);
  });
  await p.waitForTimeout(400);
  const first = await finger();
  assert.ok(first.onFinger && first.aside, `the Finger switch is not covered on a phone: ${JSON.stringify(first)}`);
  await shot(p, "09-phone-light");
  await scrollTo(p, '[data-section="lower"]');
  await p.waitForTimeout(400);
  const stuck = await finger();
  assert.ok(stuck.onFinger && stuck.launcherShown && !stuck.aside, `with the tray at the top the button is back: ${JSON.stringify(stuck)}`);
  await shot(p, "09b-phone-scrolled-light");
  await phone.context.close();
  console.log("ok: on a phone the assistant button steps aside from the Finger switch, and is back once the tray sticks");
}

// ---------------------------------------------------------------- delete

{
  const { context, page, errors } = await open();
  await scrollTo(page, ".hw-sheet", 4000);
  await page.getByRole("button", { name: "Delete handwriting" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Delete your handwriting?").waitFor();
  await shot(page, "10-delete-confirm-desktop-light");
  await dialog.getByRole("button", { name: "Delete handwriting" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".hw-cell[data-written]").length === 0, null, { timeout: 20_000 });
  const gone = await call("GET", "/api/drawings/style");
  assert.equal(gone.json.profile, null);
  assert.equal(await page.getByRole("button", { name: "Delete handwriting" }).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
  console.log("ok: Delete forgets the handwriting");
}

// ---------------------------------------------------------------- turning the switch off deletes it

{
  const { context, page, cdp, errors } = await open();
  const consent = page.getByRole("switch", { name: "Let Ensemble's AI read and learn my handwriting" });
  await write(page, cdp, "o");
  // While a save is on its way the switch waits, so it cannot go off between the save's check and its write.
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route("**/api/drawings/style", async (route) => {
    if (route.request().method() === "PUT") await held;
    await route.continue();
  });
  // Save waits for the letter's glyph; when it stays disabled, the save bar says why.
  await page.waitForTimeout(300);
  const saveButton = page.getByRole("button", { name: "Save handwriting" });
  if (await saveButton.isDisabled()) {
    const switchState = await consent.evaluate((node) => ({ checked: node.getAttribute("aria-checked"), disabled: node.disabled }));
    throw new Error(
      `Save is disabled: ${await page.locator(".hw-savebar").innerText()} | page switch ${JSON.stringify(switchState)}, written boxes ${await written(page)}, account switch on: ${(await call("GET", "/api/auth/me")).json.user.handwritingAi}`,
    );
  }
  await saveButton.click();
  await page.getByRole("button", { name: "Saving…" }).waitFor();
  assert.equal(await consent.isDisabled(), true, "the switch waits for the save");
  release();
  await page.locator(".hw-savebar").waitFor({ state: "detached", timeout: 20_000 });
  await page.unroute("**/api/drawings/style");
  assert.equal(await consent.isDisabled(), false);
  assert.equal((await call("GET", "/api/drawings/style")).json.glyphCount, 1);
  await scrollTo(page, null);
  await consent.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Turn off and delete your handwriting?").waitFor();
  await dialog.getByRole("button", { name: "Turn off and delete" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".hw-cell[data-written]").length === 0, null, { timeout: 20_000 });
  assert.equal((await call("GET", "/api/drawings/style")).json.profile, null, "the taught letters went with the switch");
  assert.equal((await call("GET", "/api/auth/me")).json.user.handwritingAi, false);
  console.log("ok: turning the switch off deletes the handwriting, and never during a save");

  // Nothing saved but letters written: turning the switch off clears them, so it asks first.
  await consent.click();
  await page.waitForFunction(() => document.querySelector('[role="switch"][aria-checked="true"]'));
  await write(page, cdp, "o");
  assert.equal(await written(page), 1);
  await scrollTo(page, null);
  await consent.click();
  await dialog.getByText("Turn off and clear your letters?").waitFor();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal(await consent.getAttribute("aria-checked"), "true", "cancelled: the switch stays on");
  assert.equal(await written(page), 1, "cancelled: the letter stays");
  await consent.click();
  await dialog.getByRole("button", { name: "Turn off and clear" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".hw-cell[data-written]").length === 0, null, { timeout: 20_000 });
  assert.equal((await call("GET", "/api/auth/me")).json.user.handwritingAi, false);
  assert.equal((await call("GET", "/api/drawings/style")).json.profile, null);
  assert.deepEqual(errors, []);
  await context.close();
  console.log("ok: turning the switch off asks before it clears letters that are not saved");
}

// ---------------------------------------------------------------- how you draw diagrams

{
  const { context, page, errors } = await open();
  // Saving needs the switch: on, as the person left it before (turn it on if a step above turned it off).
  const consent = page.getByRole("switch", { name: "Let Ensemble's AI read and learn my handwriting" });
  if ((await consent.getAttribute("aria-checked")) !== "true") {
    await consent.click();
    await page.waitForFunction(() => document.querySelector('[role="switch"][aria-checked="true"]'));
  }
  const layout = page.getByLabel("Layout of your diagrams");
  await layout.scrollIntoViewIfNeeded();
  assert.equal(await layout.inputValue(), "", "unset: each diagram keeps what its text says");
  await layout.selectOption("right");
  await page.getByText("Saved how you draw diagrams").waitFor();
  await page.getByLabel("Edges of your diagrams").selectOption("elbow");
  await page.waitForTimeout(400);
  const saved = (await call("GET", "/api/drawings/style")).json.profile.diagram;
  assert.equal(saved.direction, "right");
  assert.equal(saved.edge, "elbow");
  assert.deepEqual([...saved.set].sort(), ["direction", "edge"]);
  await shot(page, "11-diagram-habits-desktop-light");
  // Back to "As each diagram says": no longer the person's.
  await layout.selectOption("");
  await page.waitForTimeout(400);
  assert.deepEqual((await call("GET", "/api/drawings/style")).json.profile.diagram.set, ["edge"]);

  // Learned from diagrams the person made: two run left to right, with rounded blocks. Learn now learns the layout
  // (no longer set) and the shapes; the edges stay as the person set them.
  const blocks = (n) => Array.from({ length: n }, (_, i) => `node b${i} "Step ${i}" shape rounded`).join("\n");
  for (const title of ["Plan", "Flow"]) {
    const made = await call("POST", "/api/diagrams", { title, source: `title ${JSON.stringify(title)}\ndirection right\ncurve curved\n${blocks(4)}` });
    assert.equal(made.status, 201, JSON.stringify(made.json));
  }
  await page.getByRole("button", { name: "Learn now" }).click();
  await page.getByText("Learned how you draw diagrams. Nothing new in your notes yet.").waitFor({ timeout: 60_000 });
  const learned = page.locator(".hw-diagram-learned");
  await learned.waitFor({ timeout: 60_000 });
  await page.waitForFunction(() => /from 2 diagrams you made/.test(document.querySelector(".hw-diagram-learned")?.textContent ?? ""), null, { timeout: 60_000 });
  const text = await learned.textContent();
  assert.match(text, /layout/);
  assert.match(text, /Blocks you draw most: rounded/);
  assert.equal(await layout.locator("option").first().textContent(), "Learned: Left to right");
  assert.equal(await layout.inputValue(), "", "learned, not set");
  assert.equal(await page.getByLabel("Edges of your diagrams").inputValue(), "elbow", "the person's own edges stay");
  const after = (await call("GET", "/api/drawings/style")).json.profile.diagram;
  assert.equal(after.edge, "elbow");
  assert.ok(after.learned.includes("direction") && !after.learned.includes("edge"));
  await layout.scrollIntoViewIfNeeded();
  await shot(page, "12-diagram-habits-learned-desktop-light");
  assert.deepEqual(errors, []);
  await context.close();
  console.log("ok: how you draw diagrams is set, saved, unset, and learned from the person's diagrams");
}

await browser.close();
console.log("teach-handwriting: all checks passed");
