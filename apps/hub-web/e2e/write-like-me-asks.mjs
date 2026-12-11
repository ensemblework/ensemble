/**
 * The person's ways to ask for writing or drawing in their own hand, and the picture on a held card
 * (docs/stylus-drawing-build.md D6), against a production build and the whole hub-api on PGlite with a scripted model
 * (the e2e writes the call it makes; everything the tools do is real):
 *   - nothing is offered before the person's consent and a taught hand;
 *   - the chat's "Like me" choice sends `asks`, the message shows the pick, the held card shows a picture of the
 *     writing, and Apply writes it on the page;
 *   - the page's `@` menu has "Write this like me", which asks for it from the page;
 *   - with a diagram habit set, "Draw it like me" in a project's menu sends the ask with "Draw this like me" picked
 *     (no tool names in the person's message), and the held card shows the diagram laid out as the habit says;
 *   - the page's `@` menu draws like me too, and Apply attaches the new diagram under the answer;
 *   - at phone width the choice stays on screen.
 * The API is apps/hub-api/scripts/like-me-e2e-api.ts with the same STACK folder (it writes the session cookie there).
 * Run from apps/hub-web against a production build: SESSION=… HUB_API=… HUB_WEB=… SHOTS=… STACK=… node e2e/write-like-me-asks.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const API = process.env.HUB_API ?? "http://127.0.0.1:4000";
const WEB = process.env.HUB_WEB ?? "http://127.0.0.1:3000";
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const SHOTS = process.env.SHOTS ?? "";
const STACK = process.env.STACK ?? "/tmp/like-me-e2e";
const SESSION = process.env.SESSION;
if (!SESSION) throw new Error("Set SESSION to an ensemble_session cookie.");
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const call = async (method, path, body) => {
  const headers = { cookie: `ensemble_session=${SESSION}`, ...(body === undefined ? {} : { "content-type": "application/json" }) };
  const response = await fetch(`${API}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null, text };
};
/** The call the scripted model makes on its next turn. */
const nextCall = (name, args) => writeFileSync(join(STACK, "next-call.json"), JSON.stringify([{ name, arguments: args }]));
const shot = async (page, name) => SHOTS && page.screenshot({ path: join(SHOTS, `${name}.png`) });

// ---------------------------------------------------------------- a page, a project, and a small taught hand

const p = (text, blockId) => ({ type: "paragraph", attrs: { blockId }, content: [{ type: "text", text }] });
const created = await call("POST", "/api/pages", { title: "Launch plan" });
assert.equal(created.status, 201, created.text);
const pageId = created.json.page.id;
assert.equal((await call("PUT", `/api/pages/${pageId}`, { revision: 1, content: { type: "doc", content: [p("Grow revenue in the north", "b1"), p("Next steps for the team", "b2")] } })).status, 200);
const project = await call("POST", "/api/projects", { name: "Venue move" });
assert.ok(project.status < 300, project.text);
const projectId = project.json.project.id;

/** A ring of points (em, from the baseline): an o, or the bowl of an e. */
const ring = (cx, cy, r, from = 0, to = 1) => Array.from({ length: 17 }, (_, i) => [Math.round((cx + r * Math.cos((from + (to - from) * (i / 16)) * Math.PI * 2)) * 1000) / 1000, Math.round((cy + r * Math.sin((from + (to - from) * (i / 16)) * Math.PI * 2)) * 1000) / 1000]);
const hand = {
  h: { strokes: [{ points: [[0.12, -1.75], [0.12, 0]] }, { points: [[0.12, -0.55], [0.32, -0.95], [0.58, -0.75], [0.6, 0]] }], advance: 0.8 },
  e: { strokes: [{ points: [[0.08, -0.5], [0.62, -0.5], ...ring(0.36, -0.5, 0.28, 0, 0.85)] }], advance: 0.75 },
  l: { strokes: [{ points: [[0.15, -1.75], [0.18, 0]] }], advance: 0.4 },
  o: { strokes: [{ points: ring(0.38, -0.48, 0.3) }], advance: 0.8 },
};
for (const glyph of Object.values(hand)) for (const stroke of glyph.strokes) stroke.pressures = [];
const profile = (diagram = {}) => ({
  version: 1,
  pen: { color: "#1e1e1e", width: 0.5, pressure: { min: 0.3, max: 0.7 }, slant: 0, size: 11, letterSpacing: 0.24, wordSpacing: 0.8, lineSpacing: 3, wobble: 0.04 },
  highlighter: { color: "#ffd43b", width: 2.5 },
  palette: ["#1e1e1e", "#1971c2", "#e03131", "#2f9e44", "#f08c00"],
  diagram: { shapes: ["rectangle", "rounded"], colors: [], edge: "straight", direction: "down", labels: "typed", ...diagram },
  glyphs: hand,
});

// ---------------------------------------------------------------- one browser window, its place released at the end

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 2 });
await context.addCookies([{ name: "ensemble_session", value: SESSION, url: WEB }]);
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const sent = [];
// What the turns got back, and what the page logged: printed when a step fails.
const answered = [];
const logged = [];
page.on("response", (response) => {
  if (/\/api\/(assistant\/turn|pages\/[^/]+\/[^/]+\/ensemble)$/.test(new URL(response.url()).pathname)) answered.push(`${response.status()} ${response.url()}`);
});
page.on("console", (message) => {
  if (message.type() === "error" || message.type() === "warning") logged.push(`${message.type()}: ${message.text().slice(0, 300)}`);
});
page.on("requestfailed", (request) => logged.push(`failed: ${request.method()} ${request.url()} ${request.failure()?.errorText ?? ""}`));
page.on("request", (request) => {
  if (request.method() === "POST" && /\/api\/(assistant\/turn|pages\/[^/]+\/[^/]+\/ensemble)$/.test(new URL(request.url()).pathname)) sent.push({ url: request.url(), body: JSON.parse(request.postData() ?? "{}") });
});
const release = async (target) => {
  await target
    .evaluate(async (api) => {
      const saved = JSON.parse(sessionStorage.getItem("ensemble.active-place") ?? "null");
      if (saved?.id) await fetch(`${api}/api/auth/places/release`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: saved.id, seq: saved.seq + 1000, surface: "hub" }) });
    }, API)
    .catch(() => {});
};
const goto = async (path, ready) => {
  await page.goto(`${WEB}${path}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.locator(ready).first().waitFor({ timeout: 120_000 });
  await page.waitForTimeout(400);
};
const openChat = async () => {
  if (await page.locator(".assistant-composer").count()) return;
  await page.getByRole("button", { name: "Ask Ensemble" }).first().click();
  await page.locator(".assistant-composer").waitFor();
};
/** Scrolls to an element a finishing turn may draw again (its card is replaced once the answer is saved). */
const inView = async (locator) => {
  for (let tries = 0; ; tries += 1) {
    try {
      await locator.waitFor();
      await locator.scrollIntoViewIfNeeded({ timeout: 5_000 });
      return;
    } catch (error) {
      if (tries >= 4) throw error;
      await page.waitForTimeout(300);
    }
  }
};
/** The chat window floats over the page: closed before the page itself is clicked. */
const closeChat = async () => {
  const surface = page.locator(".assistant-window[data-assistant-surface]");
  if (!(await surface.count()) || !(await surface.first().isVisible())) return;
  await surface.first().getByRole("button", { name: "Close", exact: true }).click();
  await page.locator(".assistant-composer").waitFor({ state: "detached" });
};
const composer = () => page.getByPlaceholder("Ask, or tell me what to change. @ to mention…");
const likeMe = () => page.getByRole("button", { name: "Write or draw like me" });

// A failed step leaves a picture of the screen it failed on.
try {
// ---------------------------------------------------------------- not offered before consent and a taught hand

{
  await goto(`/pages/${pageId}`, ".ProseMirror");
  await openChat();
  assert.equal(await likeMe().count(), 0, "no consent, no hand: nothing to pick");
  await closeChat();
  const editor = page.locator(".ProseMirror").first();
  await editor.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("@");
  await page.getByText("Ask Ensemble", { exact: true }).first().waitFor();
  assert.equal(await page.getByText("Write this like me", { exact: true }).count(), 0, "nor in the page's @ menu");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Backspace");
  // Saved before the page is opened again, so no save of it replays under the next steps.
  await page.getByText("All changes saved").first().waitFor({ timeout: 30_000 });
  console.log("ok: nothing is offered before the person's consent and a taught hand");
}

// ---------------------------------------------------------------- the chat: "Write this like me", a picture, Apply

assert.equal((await call("PATCH", "/api/auth/me", { handwritingAi: true })).status, 200);
const taught = await call("PUT", "/api/drawings/style", { profile: profile(), version: 0 });
assert.equal(taught.status, 200, taught.text);
{
  await goto(`/pages/${pageId}`, ".ProseMirror");
  await openChat();
  await likeMe().waitFor({ timeout: 30_000 });
  await likeMe().click();
  const options = page.getByRole("listbox", { name: "Write or draw like me" }).getByRole("option");
  assert.deepEqual(await options.locator("strong").allInnerTexts(), ["As usual", "Write this like me"], "no diagram habit yet: writing only");
  await shot(page, "01-like-me-choices-desktop");
  await options.filter({ hasText: "Write this like me" }).click();
  assert.equal((await likeMe().innerText()).trim(), "Write this like me");

  nextCall("hub_write_like_me", { route: "page", id: pageId, items: [{ kind: "write", text: "hello", at: { after: "b1" } }] });
  await composer().fill("Add hello under Grow revenue");
  await composer().press("Enter");
  const picture = page.locator(".assistant-tool[data-proposal] .tool-picture img");
  // The API's first turn loads the tools from source (tsx): slow on a busy machine.
  await picture.waitFor({ timeout: 180_000 });
  const turn = sent.find((row) => row.url.endsWith("/api/assistant/turn"));
  assert.equal(turn?.body.asks, "write", "the choice goes with the message");
  assert.equal(await picture.getAttribute("alt"), "Picture of the writing in your hand", "a short alt text; the text preview beside it says the rest");
  assert.ok(Number(await picture.getAttribute("width")) > 0 && Number(await picture.getAttribute("height")) > 0, "its own size, so the card keeps its room");
  assert.equal((await page.locator(".assistant-asks-chip").last().innerText()).trim(), "Write this like me", "the pick shows on the message");
  const size = await picture.evaluate((img) => ({ w: img.naturalWidth, h: img.getBoundingClientRect().height }));
  assert.ok(size.w > 0 && size.h > 0 && size.h <= 221, JSON.stringify(size));
  assert.equal((await likeMe().innerText()).trim(), "Like me", "for one message: back to as usual");
  await inView(picture);
  await shot(page, "02-held-card-picture-desktop");

  await page.locator(".assistant-tool[data-proposal]").getByRole("button", { name: "Apply" }).click();
  await page.waitForFunction(async ([api, id]) => {
    const response = await fetch(`${api}/api/pages/${id}`, { credentials: "include" });
    const body = await response.json();
    return (body.content?.content ?? []).some((node) => node.attrs?.space);
  }, [API, pageId], { timeout: 30_000, polling: 500 });
  console.log("ok: the chat's Write this like me sends asks, the held card shows the writing, and Apply writes it");
}

// ---------------------------------------------------------------- the page's @ menu

{
  await goto(`/pages/${pageId}`, ".ProseMirror");
  await closeChat();
  const editor = page.locator(".ProseMirror").first();
  await editor.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("@");
  await page.getByText("Write this like me", { exact: true }).first().waitFor({ timeout: 30_000 });
  await shot(page, "03-page-at-menu-desktop");
  await page.getByText("Write this like me", { exact: true }).first().click();
  assert.ok((await editor.innerText()).includes("@ensemble Write this like me:"), "the request starts with the choice");
  nextCall("hub_write_like_me", { route: "page", id: pageId, items: [{ kind: "write", text: "hole", at: { after: "b2" } }] });
  await page.keyboard.type("hole under Next steps");
  await page.keyboard.press("Enter");
  const picture = page.locator(".held-picture img").last();
  await picture.waitFor({ timeout: 60_000 });
  const asked = sent.find((row) => /\/ensemble$/.test(row.url));
  assert.equal(asked?.body.asks, "write", "the page's request carries the choice");
  assert.equal(await picture.getAttribute("alt"), "Picture of the writing in your hand");
  await inView(picture);
  await shot(page, "04-page-held-picture-desktop");
  console.log("ok: the page's @ menu offers Write this like me, and its held write shows the picture");
}

// ---------------------------------------------------------------- "Draw it like me" with a diagram habit set

{
  const now = await call("GET", "/api/drawings/style");
  const habits = await call("PUT", "/api/drawings/style", { profile: { ...now.json.profile, diagram: { ...now.json.profile.diagram, direction: "right", set: ["direction"] } }, version: now.json.version });
  assert.equal(habits.status, 200, habits.text);
  await goto(`/projects/${projectId}`, "main");
  await closeChat();
  // The project's diagram actions are in its "More project actions" menu.
  await page.getByRole("button", { name: "More project actions" }).click();
  const button = page.getByRole("button", { name: "Draw it like me" });
  await button.waitFor({ timeout: 30_000 });
  await shot(page, "05-draw-it-like-me-desktop");
  // It sends at once, with the pick: the person's words are the request, the steps go as the turn's context.
  nextCall("hub_draw_like_me", { title: "Venue move", text: 'node a "Old venue" shape rounded\nnode b "New venue" shape rounded\nedge a > b' });
  sent.length = 0;
  await button.click();
  const picture = page.locator(".assistant-tool[data-proposal] .tool-picture img").last();
  await picture.waitFor({ timeout: 60_000 });
  const turn = sent.find((row) => row.url.endsWith("/api/assistant/turn"));
  assert.equal(turn?.body.asks, "draw");
  assert.equal(turn?.body.message, "Draw a diagram of the project “Venue move” like me.", "no tool names in the person's message");
  assert.match(turn?.body.referenceContext ?? "", /hub_draw_like_me/, "the steps go with it as context");
  assert.equal(await picture.getAttribute("alt"), "Picture of the diagram");
  assert.match(await page.locator(".assistant-tool[data-proposal]").last().innerText(), /the way you draw: laid out left to right/);
  assert.equal((await page.locator(".assistant-asks-chip").last().innerText()).trim(), "Draw this like me");
  await inView(picture);
  await shot(page, "06-draw-held-picture-desktop");
  console.log("ok: Draw it like me sends the ask with Draw this like me picked, and its held card shows the diagram");
}

// ---------------------------------------------------------------- the page's @ menu draws like me, and Apply attaches the diagram

{
  await goto(`/pages/${pageId}`, ".ProseMirror");
  await closeChat();
  const editor = page.locator(".ProseMirror").first();
  await editor.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("@");
  await page.getByText("Draw this like me", { exact: true }).first().waitFor({ timeout: 30_000 });
  await page.getByText("Draw this like me", { exact: true }).first().click();
  nextCall("hub_draw_like_me", { title: "Launch flow", text: 'node a "Plan" shape rounded\nnode b "Launch" shape rounded\nedge a > b' });
  sent.length = 0;
  await page.keyboard.type("the launch flow");
  await page.keyboard.press("Enter");
  // The diagram's own picture (the page still holds the earlier write's card, not applied).
  const card = page.locator('.held-picture img[alt="Picture of the diagram"]').last();
  await card.waitFor({ timeout: 60_000 });
  assert.equal(sent.find((row) => /\/ensemble$/.test(row.url))?.body.asks, "draw");
  await inView(card);
  await page.locator("div.rounded-md", { has: card }).getByRole("button", { name: "Apply" }).click();
  // Applied, the new diagram is attached under the answer, as Ask Ensemble's own diagrams are.
  const attached = page.locator(".ProseMirror").getByText("Launch flow", { exact: true }).first();
  await attached.waitFor({ timeout: 30_000 });
  await inView(attached);
  await shot(page, "07-page-draw-applied-desktop");
  console.log("ok: the page's @ menu draws like me, and Apply attaches the new diagram under the answer");
}

// ---------------------------------------------------------------- a phone-width chat keeps the choice in reach

{
  await page.setViewportSize({ width: 390, height: 844 });
  await goto(`/pages/${pageId}`, ".ProseMirror");
  await openChat();
  await likeMe().waitFor({ timeout: 30_000 });
  const box = await likeMe().boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 390 && box.height >= 24, JSON.stringify(box));
  await shot(page, "08-like-me-phone");
  console.log("ok: on a phone the choice sits in the composer's options, inside the screen");
}

} catch (error) {
  await shot(page, "failed").catch(() => {});
  console.error(JSON.stringify({ sent: sent.map((row) => ({ url: row.url, asks: row.body.asks })), answered, logged: logged.slice(-20) }, null, 2));
  await release(page);
  throw error;
}

assert.deepEqual(errors, []);
await release(page);
await context.close();
await browser.close();
console.log("write-like-me-asks: all checks passed");
