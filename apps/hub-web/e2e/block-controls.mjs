/**
 * The block controls beside a page's blocks (components/editor/block-controls.tsx) in a real browser: when they
 * move to another row they go there at once, so a quick click on a collapsible block's trigger, straight after
 * the pointer was on one of its body lines, toggles it instead of landing on the controls' grip on its way over.
 * Checked at a desktop width (the + and the handle beside the page) and a narrow one (the handle inside it).
 *
 * Run against a local API and web server:
 *   HUB_API=http://127.0.0.1:4000 HUB_WEB=http://127.0.0.1:3000 node apps/hub-web/e2e/block-controls.mjs
 */
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const API = process.env.HUB_API ?? "http://127.0.0.1:4000";
const WEB = process.env.HUB_WEB ?? "http://127.0.0.1:3000";
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";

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

const email = `controls-${Date.now().toString(36)}@ensemble.test`;
const signup = await fetch(`${API}/api/auth/signup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "controls-pass-1", name: "Ines Park" }) });
if (!signup.ok) throw new Error(await signup.text());
const session = sessionOf(signup);
assert.equal((await call(session, "/api/onboarding", "POST", { role: "engineer", templateId: "branch-desk" })).status, 200);
assert.equal((await call(session, "/api/preferences/ui.onboarding-tour", "PUT", { value: { v: 1, status: "completed", step: "finish", updatedAt: Date.now() } })).status, 200);

const text = (value) => [{ type: "text", text: value }];
const created = await call(session, "/api/pages", "POST", { title: "Garden plan" });
assert.equal(created.status, 201, created.text);
const pageId = created.body.page.id;
const content = {
  type: "doc",
  content: [
    { type: "paragraph", content: text("Water the beans on Monday.") },
    { type: "toggleBlock", attrs: { collapsed: false }, content: [{ type: "paragraph", content: text("Later") }, { type: "paragraph", content: text("Water the beans on Friday.") }, { type: "paragraph", content: text("Weed the onions.") }] },
    { type: "paragraph", content: text("Buy more seed.") },
  ],
};
assert.equal((await call(session, `/api/pages/${pageId}`, "PUT", { revision: 1, content })).status, 200);

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
try {
  for (const [name, viewport] of [["desktop", { width: 1440, height: 900 }], ["narrow", { width: 700, height: 900 }]]) {
    const context = await browser.newContext({ viewport });
    await context.addCookies([{ name: "ensemble_session", value: session, url: WEB }]);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${WEB}/pages/${pageId}`, { waitUntil: "domcontentloaded" });
    await page.locator('.ProseMirror[contenteditable="true"]').waitFor();
    await page.waitForTimeout(800);
    const trigger = page.locator(".toggle-block-trigger");
    const expanded = async () => (await trigger.getAttribute("aria-expanded")) === "true";
    const line = (words) => page.locator(".toggle-block-content p", { hasText: words });
    // Where the controls are once they stand at `top`'s row (within a few frames of the pointer getting there).
    const controlsLeftAt = (top) =>
      page.evaluate(async (top) => {
        const controls = document.querySelector(".block-controls");
        for (let frame = 0; frame < 30 && Math.abs(controls.getBoundingClientRect().top - top) > 8; frame++) await new Promise(requestAnimationFrame);
        return controls.getBoundingClientRect().left;
      }, top);

    for (const words of ["Water the beans on Friday.", "Weed the onions."]) {
      if (!(await expanded())) {
        await trigger.click();
        await page.waitForFunction(() => document.querySelector(".toggle-block-trigger").getAttribute("aria-expanded") === "true");
      }
      // The pointer rests on a body line: its controls are on that line, over the trigger's column.
      await line(words).hover();
      await page.waitForTimeout(300);
      // Onto the trigger's row: the controls are at their place there at once, not on their way over.
      const box = await trigger.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      const now = await controlsLeftAt(box.y);
      await page.waitForTimeout(300);
      assert.equal(Math.round(now), Math.round(await controlsLeftAt(box.y)), `${name}: the controls move to the trigger's row at once (${words})`);

      // And a quick click there, straight from the body line, folds the block.
      await line(words).hover();
      await page.waitForTimeout(300);
      await trigger.click();
      await page.waitForTimeout(300);
      assert.equal(await expanded(), false, `${name}: a quick click on the trigger after hovering "${words}" folds it`);
    }
    assert.deepEqual(errors, [], errors.join("\n"));
    await context.close();
  }
} finally {
  await browser.close();
}
console.log("block controls: ok");
