/**
 * Writing spaces in the page editor (components/editor/writing-space.ts): room that scales with the column at
 * every width, its outline while the caret is in it, /space, Insert space below and Remove space in the
 * block menu, every way a deletion reaches a space selecting it first (the browser's own included), a space
 * growing with its text, a line to click below a final space, and the page around a first space keeping its
 * layout. Screenshots in light and dark at desktop, iPad and phone widths go to SHOTS.
 *
 * Run against a local API and web server whose account has the drawings module on:
 *   HUB_API=http://127.0.0.1:4000 HUB_WEB=http://127.0.0.1:3000 SHOTS=/tmp/shots node apps/hub-web/e2e/writing-space.mjs
 * With ENABLE_DRAWINGS set to a command, it is run with the new account's email first (the operator's
 * `module:preview drawings on <email>`).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const API = process.env.HUB_API ?? "http://127.0.0.1:4000";
const WEB = process.env.HUB_WEB ?? "http://127.0.0.1:3000";
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const SHOTS = process.env.SHOTS ?? "/tmp/writing-space-shots";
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

const email = `spaces-${Date.now().toString(36)}@ensemble.test`;
const signup = await fetch(`${API}/api/auth/signup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "spaces-pass-1", name: "Mira Chen" }) });
if (!signup.ok) throw new Error(await signup.text());
const session = sessionOf(signup);
assert.equal((await call(session, "/api/onboarding", "POST", { role: "engineer", templateId: "branch-desk" })).status, 200);
if (process.env.ENABLE_DRAWINGS) execFileSync("bash", ["-c", `${process.env.ENABLE_DRAWINGS} ${email}`], { stdio: "inherit" });

const text = (value) => [{ type: "text", text: value }];
const created = await call(session, "/api/pages", "POST", { title: "Field notes" });
assert.equal(created.status, 201, created.text);
const pageId = created.body.page.id;
const content = {
  type: "doc",
  content: [
    { type: "paragraph", content: text("Soil samples from the north field, taken after the rain. Sketch the trench profile below.") },
    { type: "paragraph", attrs: { space: 0.4 } },
    { type: "heading", attrs: { level: 2 }, content: text("Readings") },
    { type: "paragraph", content: text("Moisture is highest at 30 cm. Write the totals by hand in the space after this line.") },
    { type: "paragraph", attrs: { space: 0.25 }, content: text("Totals") },
    { type: "paragraph", content: text("Next: compare with last spring.") },
  ],
};
const saved = await call(session, `/api/pages/${pageId}`, "PUT", { revision: 1, content });
assert.equal(saved.status, 200, saved.text);

const WIDTHS = [
  ["desktop", { width: 1440, height: 900 }],
  ["ipad", { width: 834, height: 1194 }],
  ["phone", { width: 390, height: 844 }],
];
// The shell warms every route in development (lib/dev-warm.ts, the sidebar's prefetches). Each compile grows the
// dev server past the memory gate's limit, so prefetches get an empty answer and only visited routes compile.
async function noPrefetch(page) {
  await page.route("**/*", (route) => {
    const headers = route.request().headers();
    if (headers["next-router-prefetch"] || headers.purpose === "prefetch") return route.fulfill({ status: 204 });
    return route.continue();
  });
}
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
try {
  for (const theme of ["light", "dark"]) {
    assert.equal((await call(session, "/api/settings", "PATCH", { appearance: { theme } })).status, 200);
    for (const [name, viewport] of WIDTHS) {
      const page = await browser.newPage({ viewport, deviceScaleFactor: name === "desktop" ? 1 : 2, hasTouch: name !== "desktop" });
      await noPrefetch(page);
      // A dev server compiles a page on its first visit (about 30 s for a page).
      page.setDefaultNavigationTimeout(240_000);
      page.setDefaultTimeout(120_000);
      // The Hub keeps its theme on the device (lib/prefs.ts, `ensemble.appearance`).
      await page.addInitScript((mode) => localStorage.setItem("ensemble.appearance", JSON.stringify({ theme: mode })), theme);
      await page.context().addCookies([{ name: "ensemble_session", value: session, url: WEB }]);
      await page.goto(`${WEB}/pages/${pageId}`, { waitUntil: "domcontentloaded" });
      await page.locator(".ProseMirror p[data-space]").first().waitFor();
      await page.waitForFunction((mode) => document.documentElement.dataset.theme === mode, theme);
      await page.waitForTimeout(600);
      // The room is its height in column widths, at every width.
      const rooms = await page.evaluate(() => {
        const column = document.querySelector(".ProseMirror").getBoundingClientRect().width;
        return [...document.querySelectorAll(".ProseMirror > p[data-space]")].map((p) => ({ height: p.getBoundingClientRect().height, want: Number(p.dataset.space) * column }));
      });
      for (const room of rooms) assert.ok(room.height >= room.want - 1 && room.height <= room.want + 40, `${name} room ${room.height} for ${room.want}`);
      await page.screenshot({ path: join(SHOTS, `${theme}-${name}.png`), fullPage: true });
      if (name === "desktop") {
        // The caret in the empty space: its outline and hint.
        const space = page.locator(".ProseMirror > p[data-space]").first();
        await space.click();
        await page.waitForSelector(".ProseMirror > p.is-current-space");
        await page.screenshot({ path: join(SHOTS, `${theme}-desktop-current.png`) });
        if (theme === "light") {
          // The block menu on a space.
          await space.hover();
          await page.getByRole("button", { name: "Block actions" }).click();
          await page.getByRole("menu", { name: "Block actions" }).waitFor();
          await page.screenshot({ path: join(SHOTS, "light-desktop-menu.png") });
          const items = await page.getByRole("menu", { name: "Block actions" }).getByRole("menuitem").allInnerTexts();
          assert.ok(items.some((item) => /Remove space/.test(item)), items.join(", "));
          assert.ok(items.some((item) => /Insert space below/.test(item)), "Insert space below needs the drawings module on");
          await page.keyboard.press("Escape");
          // Backspace at the start of the space selects it; a second Backspace removes it.
          await space.click();
          await page.keyboard.press("Backspace");
          assert.equal(await page.locator(".ProseMirror > p[data-space]").count(), 2, "the first Backspace keeps the space");
          await page.keyboard.press("Backspace");
          assert.equal(await page.locator(".ProseMirror > p[data-space]").count(), 1, "the second removes it");
          await page.keyboard.press("Control+z");
          await page.locator(".ProseMirror > p[data-space]").nth(1).waitFor();
          // /space on a new empty line.
          await page.locator(".ProseMirror > p").last().click();
          await page.keyboard.press("End");
          await page.keyboard.press("Enter");
          await page.keyboard.type("/space");
          await page.getByRole("option", { name: /Writing space/ }).waitFor();
          await page.screenshot({ path: join(SHOTS, "light-desktop-slash.png") });
          await page.keyboard.press("Enter");
          assert.equal(await page.locator(".ProseMirror > p[data-space]").count(), 3);
        }
      }
      // Closing while "Saving…" would drop steps not yet sent.
      await page.getByText("All changes saved").first().waitFor();
      await page.close();
    }
  }

  // ── Each way a deletion reaches a space selects it first; the page around a space keeps its layout ──
  const made = await call(session, "/api/pages", "POST", { title: "Guarded rooms" });
  assert.equal(made.status, 201, made.text);
  const guardedId = made.body.page.id;
  const guarded = {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 2 }, content: text("Plan") },
      { type: "paragraph", content: text("Above the room.") },
      { type: "paragraph", attrs: { space: 0.3 }, content: text("Room text") },
      { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: text("one") }] }] },
      { type: "paragraph", attrs: { space: 0.2 } },
      { type: "paragraph", attrs: { space: 0.05 }, content: text("A long note written into a short space, long enough to wrap over several lines at this width so the space has to grow to hold it, as an aspect ratio lets it. ".repeat(3)) },
      { type: "paragraph", attrs: { space: 0.2 } },
    ],
  };
  assert.equal((await call(session, `/api/pages/${guardedId}`, "PUT", { revision: 1, content: guarded })).status, 200);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await noPrefetch(page);
  page.setDefaultNavigationTimeout(240_000);
  page.setDefaultTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem("ensemble.appearance", JSON.stringify({ theme: "light" })));
  await page.context().addCookies([{ name: "ensemble_session", value: session, url: WEB }]);
  await page.goto(`${WEB}/pages/${guardedId}`, { waitUntil: "domcontentloaded" });
  await page.locator('.ProseMirror[contenteditable="true"] p[data-space]').first().waitFor();
  await page.waitForTimeout(600);
  const rooms = () => page.locator(".ProseMirror > p[data-space]").count();
  const blocks = () => page.evaluate(() => [...document.querySelectorAll(".ProseMirror > *")].map((node) => node.textContent));
  const selectedSpace = () => page.locator(".ProseMirror > p[data-space].block-selected").count();
  const caretAt = async (locator, where) => {
    await locator.click();
    await page.keyboard.press(where);
  };
  const roomText = page.locator(".ProseMirror > p[data-space]").filter({ hasText: "Room text" });
  // A space grows to hold its text.
  const grown = await page.locator(".ProseMirror > p[data-space]").nth(2).evaluate((node) => node.scrollHeight <= node.clientHeight + 1);
  assert.ok(grown, "a space's text never overflows it");
  // Home then Backspace with no pause: the browser's own deletion is stopped and the space selected.
  await caretAt(roomText, "End");
  await page.keyboard.press("Home");
  await page.keyboard.press("Backspace");
  assert.equal(await rooms(), 4, "Home then Backspace keeps the space");
  assert.equal(await selectedSpace(), 1, "and selects it");
  // A second press keeps the text, as Remove space does.
  await page.keyboard.press("Backspace");
  assert.equal(await rooms(), 3);
  assert.ok((await blocks()).includes("Room text"), "the text stays as an ordinary line");
  await page.keyboard.press("Control+z");
  await roomText.waitFor();
  // Ctrl+Backspace at a space's start.
  await caretAt(roomText, "Home");
  await page.waitForTimeout(100);
  await page.keyboard.press("Control+Backspace");
  assert.equal(await rooms(), 4, "Ctrl+Backspace keeps the space");
  // Delete at the end of the list above an empty space.
  await caretAt(page.locator(".ProseMirror li p").first(), "End");
  await page.keyboard.press("Delete");
  assert.equal(await rooms(), 4, "Delete at the end of a list keeps the space after it");
  // Delete inside an empty space.
  await page.locator(".ProseMirror > p[data-space]").nth(1).click();
  await page.keyboard.press("Delete");
  assert.equal(await rooms(), 4, "Delete inside an empty space keeps it");
  // A page that ends on a space still has a line to click below it.
  await page.locator(".trailing-line").click();
  await page.keyboard.type("After the room");
  const last = await page.evaluate(() => {
    const node = document.querySelector(".ProseMirror > p:last-of-type");
    return { text: node.textContent, space: node.hasAttribute("data-space") };
  });
  assert.deepEqual(last, { text: "After the room", space: false });
  assert.equal(await rooms(), 4);
  // Backspace at the start of that line, right after the empty space, selects the space.
  await caretAt(page.locator(".ProseMirror > p", { hasText: "After the room" }), "Home");
  await page.keyboard.press("Backspace");
  assert.equal(await rooms(), 4, "Backspace after an empty space keeps it");
  assert.equal(await selectedSpace(), 1, "and selects it");
  // The first space under a heading moves nothing above it.
  const plain = await call(session, "/api/pages", "POST", { title: "No room yet" });
  const plainId = plain.body.page.id;
  assert.equal((await call(session, `/api/pages/${plainId}`, "PUT", { revision: 1, content: { type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: text("Title") }, { type: "paragraph", content: text("Line one") }, { type: "paragraph", content: text("Line two") }] } })).status, 200);
  await page.getByText("All changes saved").first().waitFor();
  await page.goto(`${WEB}/pages/${plainId}`, { waitUntil: "domcontentloaded" });
  await page.locator('.ProseMirror[contenteditable="true"]').waitFor();
  await page.waitForTimeout(600);
  const tops = () => page.evaluate(() => [...document.querySelectorAll(".ProseMirror > *")].slice(0, 3).map((node) => Math.round(node.getBoundingClientRect().top)));
  const before = await tops();
  await caretAt(page.locator(".ProseMirror > p").last(), "End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/space");
  await page.getByRole("option", { name: /Writing space/ }).waitFor();
  await page.keyboard.press("Enter");
  await page.locator(".ProseMirror > p[data-space]").waitFor();
  assert.deepEqual(await tops(), before, "the heading and lines above the first space stay put");
  await page.getByText("All changes saved").first().waitFor();
  await page.close();
  console.log("writing spaces ok", { pageId, shots: SHOTS });
} finally {
  await browser.close();
}
