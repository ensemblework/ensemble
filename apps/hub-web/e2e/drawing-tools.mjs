/**
 * Pen and drawing tools on this device (docs/stylus-drawing-build.md, "Drawing tools on this device"), in the real
 * Hub: ink written on one device (a tablet with the tools on) shows on another whose tools are hidden, where a pen
 * selects text and starts no ink, the Draw button and Handwriting tab are gone, the Whiteboard sits in All tools,
 * and Settings and the page menu turn the tools back on; hiding them from the page menu offers Undo.
 * Screenshots in light and dark, desktop and touch, go to SHOTS.
 *
 *   HUB_API=… HUB_WEB=… SHOTS=… ENABLE_DRAWINGS="<command taking an email>" node apps/hub-web/e2e/drawing-tools.mjs
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const API = process.env.HUB_API ?? "http://127.0.0.1:4000";
const WEB = process.env.HUB_WEB ?? "http://127.0.0.1:3000";
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const SHOTS = process.env.SHOTS ?? "/tmp/drawing-tools-shots";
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

const email = `drawing-tools-${Date.now().toString(36)}@ensemble.test`;
const signup = await fetch(`${API}/api/auth/signup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "drawing-tools-pass-1", name: "Mira Chen" }) });
if (!signup.ok) throw new Error(await signup.text());
const session = sessionOf(signup);
assert.equal((await call(session, "/api/onboarding", "POST", { role: "engineer", templateId: "branch-desk" })).status, 200);
assert.equal((await call(session, "/api/preferences/ui.onboarding-tour", "PUT", { value: { v: 1, status: "completed", step: "finish", updatedAt: Date.now() } })).status, 200);
if (process.env.ENABLE_DRAWINGS) execFileSync("bash", ["-c", `${process.env.ENABLE_DRAWINGS} ${email}`], { stdio: "inherit" });

const text = (value) => [{ type: "text", text: value }];
const created = await call(session, "/api/pages", "POST", { title: "Site visit notes" });
assert.equal(created.status, 201, created.text);
const pageId = created.body.page.id;
const content = {
  type: "doc",
  content: [
    { type: "paragraph", content: text("The north entrance needs a ramp before the opening, and the lobby lights flicker on the second floor.") },
    { type: "paragraph", content: text("Ask the contractor for the revised quote by Thursday.") },
  ],
};
assert.equal((await call(session, `/api/pages/${pageId}`, "PUT", { revision: 1, content })).status, 200);

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });

async function open({ width = 1440, height = 900, theme = "light", touch = false, tools = true, path = `/pages/${pageId}`, wait = ".ProseMirror" } = {}) {
  assert.equal((await call(session, "/api/settings", "PATCH", { appearance: { theme } })).status, 200);
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch });
  await context.addCookies([{ name: "ensemble_session", value: session, url: WEB }]);
  await context.route("**/*", (route) => {
    const headers = route.request().headers();
    if (headers["next-router-prefetch"] || headers.purpose === "prefetch") return route.fulfill({ status: 204 });
    return route.continue();
  });
  await context.addInitScript(({ mode, tools }) => {
    localStorage.setItem("ensemble.appearance", JSON.stringify({ theme: mode }));
    // This device's switch, as Settings or the page menu leaves it.
    if (!tools && !sessionStorage.getItem("drawing-tools-set")) {
      localStorage.setItem("ensemble.drawing-tools", "off");
      sessionStorage.setItem("drawing-tools-set", "1");
    }
  }, { mode: theme, tools });
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(240_000);
  page.setDefaultTimeout(120_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${WEB}${path}`, { waitUntil: "domcontentloaded" });
  if (wait) await page.locator(wait).first().waitFor({ timeout: 120_000 });
  await page.waitForFunction((mode) => document.documentElement.dataset.theme === mode, theme);
  await page.waitForTimeout(900);
  const cdp = await context.newCDPSession(page);
  return { context, page, cdp, errors };
}
async function closeView(view) {
  const place = await view.page.evaluate(() => JSON.parse(sessionStorage.getItem("ensemble.active-place") ?? "null")).catch(() => null);
  await view.context.close();
  if (place?.id) await call(session, "/api/auth/places/release", "POST", { id: place.id, seq: 2_147_483_647, surface: "hub" });
}
async function pen(cdp, points, pointerType = "pen") {
  const [x0, y0] = points[0];
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y: y0, button: "none", buttons: 0, pointerType });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: y0, button: "left", buttons: 1, clickCount: 1, pointerType, force: 0.4 });
  for (let i = 1; i < points.length; i += 1) await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: points[i][0], y: points[i][1], button: "left", buttons: 1, pointerType, force: 0.4 });
  const [x1, y1] = points[points.length - 1];
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x1, y: y1, button: "left", buttons: 0, clickCount: 1, pointerType, force: 0 });
}
const scribble = (x, y, w = 140, a = 9) => Array.from({ length: 30 }, (_, i) => [x + (w * i) / 29, y + Math.sin(i / 2) * a]);
async function serverInk() {
  const doc = await call(session, `/api/drawings/page/${pageId}`);
  const row = doc.body.document?.pages?.[0];
  if (!row) return [];
  const read = await call(session, `/api/drawings/page/${pageId}/pages/${row.id}`);
  return read.body.elements.filter((element) => !element.isDeleted);
}
async function until(check, what, timeout = 20_000) {
  const end = Date.now() + timeout;
  for (;;) {
    if (await check()) return;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
const strokes = (page) => page.locator(".ink-frame path[data-ink-id]").count();
async function textBox(page, word) {
  return page.evaluate((word) => {
    const walker = document.createTreeWalker(document.querySelector(".ProseMirror"), NodeFilter.SHOW_TEXT);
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
  }, word);
}
const shot = (view, name) => view.page.screenshot({ path: join(SHOTS, `${name}.png`) });

// 1. The tablet: tools on, a pen writes beside the first paragraph.
{
  const tablet = await open({ width: 1024, height: 1366, touch: true });
  const box = await textBox(tablet.page, "Thursday");
  await pen(tablet.cdp, scribble(box.x + box.w + 20, box.y + box.h / 2));
  await until(async () => (await serverInk()).length === 1, "the tablet's stroke saved");
  assert.ok(await tablet.page.locator("[data-page-draw]").count(), "the tablet has a Draw button");
  await shot(tablet, "tablet-tools-on-light");
  await closeView(tablet);
}

// 2. The laptop: tools hidden on this device. The ink shows, a pen selects text and writes nothing.
for (const theme of ["light", "dark"]) {
  const laptop = await open({ theme, tools: false });
  await until(async () => (await strokes(laptop.page)) === 1, "the tablet's ink drawn on the laptop");
  assert.equal(await laptop.page.locator("[data-page-draw]").count(), 0, "no Draw button");
  assert.equal(await laptop.page.locator('[role="toolbar"][aria-label="Drawing tools"]').count(), 0, "no tool row");
  const words = await textBox(laptop.page, "contractor");
  await pen(laptop.cdp, [[words.x + 1, words.y + words.h / 2], [words.x + words.w / 2, words.y + words.h / 2], [words.x + words.w - 1, words.y + words.h / 2]]);
  await laptop.page.waitForTimeout(800);
  assert.equal((await serverInk()).length, 1, "a pen starts no ink here");
  assert.equal(await strokes(laptop.page), 1);
  const picked = await laptop.page.evaluate(() => window.getSelection()?.toString() ?? "");
  assert.match(picked, /contract/, "a pen drag selects text like a mouse");
  await shot(laptop, `laptop-tools-hidden-${theme}`);
  // The page menu offers the tools back.
  await laptop.page.locator("#main-content").getByRole("button", { name: /More actions for/ }).click();
  await laptop.page.getByRole("button", { name: "Show drawing tools on this device" }).waitFor();
  await shot(laptop, `laptop-page-menu-show-${theme}`);
  await laptop.page.keyboard.press("Escape");
  if (laptop.errors.length) throw new Error(`page errors: ${laptop.errors.join("; ")}`);
  await closeView(laptop);
}

// 3. The shelf: the Whiteboard is in All tools, not the main row, and opens from there.
{
  const laptop = await open({ tools: false, path: "/today", wait: ".shelf-sidebar" });
  assert.equal(await laptop.page.locator(".shelf-library-wide").count(), 0, "no Whiteboard row under Pages and Boards");
  await laptop.page.getByRole("button", { name: "All tools" }).click();
  const link = laptop.page.locator(".shelf-tools-panel a", { hasText: "Whiteboard" });
  await link.waitFor();
  assert.equal(await laptop.page.locator(".shelf-tools-panel .shelf-tool-row", { hasText: "Whiteboard" }).locator(".shelf-pin").count(), 0, "listed, not pinnable");
  await shot(laptop, "laptop-all-tools-whiteboard");
  await link.click();
  // A client-side navigation: no load event follows.
  await laptop.page.waitForURL(/\/whiteboard/, { waitUntil: "commit" });
  await closeView(laptop);
  const tablet = await open({ path: "/today", wait: ".shelf-sidebar" });
  assert.equal(await tablet.page.locator(".shelf-library-wide").count(), 1, "the tablet keeps the Whiteboard row");
  await closeView(tablet);
}

// 4. Settings: Handwriting is gone here and leads to This device; the switch turns the tools back on.
for (const theme of ["light", "dark"]) {
  const laptop = await open({ theme, tools: false, path: "/settings?tab=handwriting", wait: "[data-settings-sidebar]" });
  // Settings moves itself with history.replaceState: no navigation event to wait for.
  await until(async () => /tab=appearance/.test(laptop.page.url()), "Handwriting leads to Appearance");
  assert.equal(await laptop.page.getByRole("link", { name: /^Handwriting/ }).count(), 0, "no Handwriting tab");
  const toggle = laptop.page.getByRole("switch", { name: "Pen and drawing tools on this device" });
  await toggle.scrollIntoViewIfNeeded();
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  await laptop.page.locator("#this-device").screenshot({ path: join(SHOTS, `settings-this-device-${theme}.png`) });
  if (theme === "dark") {
    await toggle.click();
    assert.equal(await laptop.page.evaluate(() => localStorage.getItem("ensemble.drawing-tools")), null, "on leaves nothing in storage");
    await laptop.page.getByRole("link", { name: /^Handwriting/ }).first().waitFor();
  }
  await closeView(laptop);
}

// 5. One click hides them from the page menu, with Undo.
{
  const laptop = await open({});
  assert.ok(await laptop.page.locator("[data-page-draw]").count(), "Draw shows with the tools on");
  await laptop.page.locator("#main-content").getByRole("button", { name: /More actions for/ }).click();
  await laptop.page.getByRole("button", { name: "Hide drawing tools on this device" }).click();
  await laptop.page.getByText("Drawing tools hidden on this device").waitFor();
  assert.equal(await laptop.page.locator("[data-page-draw]").count(), 0, "Draw goes at once");
  await shot(laptop, "laptop-hidden-toast-light");
  await laptop.page.locator(".m-toast").getByRole("button", { name: "Undo" }).click();
  await laptop.page.locator("[data-page-draw]").waitFor();
  assert.equal(await laptop.page.evaluate(() => localStorage.getItem("ensemble.drawing-tools")), null);
  await closeView(laptop);
}

// 6. A touch screen with the tools hidden: the ink shows, nothing to draw with.
{
  const tablet = await open({ width: 820, height: 1180, touch: true, theme: "dark", tools: false });
  await until(async () => (await strokes(tablet.page)) === 1, "ink on the touch screen");
  assert.equal(await tablet.page.locator("[data-page-draw]").count(), 0);
  await shot(tablet, "touch-tools-hidden-dark");
  await closeView(tablet);
}

await browser.close();
console.log(`drawing-tools e2e passed; screenshots in ${SHOTS}`);
