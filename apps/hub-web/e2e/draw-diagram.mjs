/**
 * Ink on the real /diagrams canvas (build decision D3) with synthesised pen input (Chrome DevTools Protocol
 * `Input.dispatchMouseEvent` with `pointerType: "pen"` and `force`). It checks: a pen draws while a mouse still
 * drags blocks, connects lines, and pans; ink inside a block hangs on it and moves, scales, hides, and comes
 * back with it; one undo stack for ink and diagram edits; the Draw tool for a mouse and Escape back to Select;
 * the lasso deletes ink, never blocks; PNG and SVG exports and the server SVG include the ink; a duplicate
 * carries it; a public link shows it read only. Like draw-pen.mjs, it does not prove Safari or an Apple Pencil.
 *
 * Needs the API and the web app running, and the drawings preview module on for the account:
 *   SESSION=<ensemble_session cookie value> node apps/hub-web/e2e/draw-diagram.mjs
 * Without SESSION it signs up a new account, which then needs
 *   pnpm --filter @ensemble/hub-api module:preview drawings on <email>   (the script prints the email and stops).
 * Set SHOTS=<dir> to save screenshots, light and dark, desktop and iPad.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const API = process.env.HUB_API ?? "http://127.0.0.1:4000";
const WEB = process.env.HUB_WEB ?? "http://127.0.0.1:3000";
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const SHOTS = process.env.SHOTS ?? "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

async function signIn() {
  if (process.env.SESSION) return process.env.SESSION;
  const email = `ink-${Date.now().toString(36)}@ensemble.test`;
  const signup = await fetch(`${API}/api/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "diagram-ink-pass-1", name: "Ink" }),
  });
  if (!signup.ok) throw new Error(await signup.text());
  const set = typeof signup.headers.getSetCookie === "function" ? signup.headers.getSetCookie() : [signup.headers.get("set-cookie") ?? ""];
  const session = /ensemble_session=([^;]+)/.exec(set.join(","))?.[1];
  if (!session) throw new Error("no session");
  await fetch(`${API}/api/onboarding`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `ensemble_session=${session}` },
    body: JSON.stringify({ role: "engineer", templateId: "branch-desk" }),
  });
  return session;
}

const session = await signIn();
const call = async (method, path, body) => {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { "content-type": "application/json", cookie: `ensemble_session=${session}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null };
};

const SOURCE = `title Checkout flow
node a "Cart" shape rounded
node b "Payment" shape rectangle
node c "Receipt" shape rectangle
edge a > b

layout
  a 40 60 200 90
  b 420 60 200 90
  c 420 300 200 90
`;
const created = await call("POST", "/api/diagrams", { source: SOURCE });
assert.equal(created.status, 201, JSON.stringify(created.json));
const diagramId = created.json.diagram.id;
if ((await call("GET", `/api/drawings/diagram/${diagramId}`)).status === 404) {
  const me = await call("GET", "/api/shell");
  console.error(`The drawings preview module is off. Run: pnpm --filter @ensemble/hub-api module:preview drawings on ${me.json?.user?.email ?? "<email>"}`);
  process.exit(2);
}

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });

async function open(path, { width = 1440, height = 900, scheme = null, penSeen = false, touch = false, signedIn = true } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: touch, acceptDownloads: true });
  if (signedIn) await context.addCookies([{ name: "ensemble_session", value: session, url: WEB }]);
  // The Hub's theme is kept in the browser (lib/prefs.ts); a pen seen this session shows the drawing tools.
  await context.addInitScript(({ scheme, penSeen }) => {
    if (scheme) localStorage.setItem("ensemble.appearance", JSON.stringify({ theme: scheme }));
    if (penSeen) sessionStorage.setItem("ensemble.ink.penSeen", "1");
  }, { scheme, penSeen });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${WEB}${path}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.locator(".react-flow__node").first().waitFor({ timeout: 90_000 });
  await page.waitForTimeout(600);
  const cdp = await context.newCDPSession(page);
  return { context, page, cdp, errors };
}

/** A pen stroke: hover in, press, move with changing force, lift. */
async function pen(cdp, points, { force = (i, n) => 0.2 + 0.4 * Math.sin((Math.PI * i) / Math.max(1, n - 1)) } = {}) {
  const [x0, y0] = points[0];
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y: y0, button: "none", buttons: 0, pointerType: "pen" });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: y0, button: "left", buttons: 1, clickCount: 1, pointerType: "pen", force: force(0, points.length) });
  for (let i = 1; i < points.length; i += 1) {
    const [x, y] = points[i];
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1, pointerType: "pen", force: force(i, points.length) });
  }
  const [x1, y1] = points[points.length - 1];
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x1, y: y1, button: "left", buttons: 0, clickCount: 1, pointerType: "pen", force: 0 });
}

async function fingerDrag(cdp, points) {
  const [x0, y0] = points[0];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y: y0, id: 1 }] });
  for (const [x, y] of points.slice(1)) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y, id: 1 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

async function mouseDrag(page, from, to, steps = 10) {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  await page.mouse.move(to[0], to[1], { steps });
  await page.mouse.up();
}

const line = (x0, y0, x1, y1, n = 16) => Array.from({ length: n }, (_, i) => [x0 + ((x1 - x0) * i) / (n - 1), y0 + ((y1 - y0) * i) / (n - 1)]);
const ellipse = (cx, cy, rx, ry, n = 40, turn = 1.08) =>
  Array.from({ length: n }, (_, i) => {
    const t = -Math.PI / 2 + (i / (n - 1)) * Math.PI * 2 * turn;
    return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
  });
const tick = (x, y, s = 22) => [...line(x, y, x + s * 0.35, y + s * 0.45, 6), ...line(x + s * 0.35, y + s * 0.45, x + s, y - s * 0.55, 10).slice(1)];
const scribble = (x, y, w, h) => Array.from({ length: 24 }, (_, i) => [x + (w * i) / 23, y + h / 2 + Math.sin(i / 2) * (h / 2)]);

const node = (page, id) => page.locator(`.react-flow__node[data-id="${id}"]`);
const box = async (locator) => {
  const b = await locator.boundingBox();
  assert.ok(b, "on screen");
  return b;
};
const inkPaths = (page) => page.locator(".diagram-ink-frame path[data-ink-id]");
const inkPath = (page, id) => page.locator(`.diagram-ink-frame path[data-ink-id="${id}"]`);
const viewport = (page) => page.locator(".react-flow__viewport").evaluate((element) => element.style.transform);
const edges = (page) => page.locator(".react-flow__edge").count();
const toolRow = (page) => page.locator('[role="toolbar"][aria-label="Drawing tools"]');

/** A diagram's live ink as stored, once the editor has saved `count` strokes. */
async function stored(count, id = diagramId) {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const { json } = await call("GET", `/api/drawings/diagram/${id}`);
    const page = json?.document?.pages?.[0];
    if (page) {
      const read = await call("GET", `/api/drawings/diagram/${id}/pages/${page.id}`);
      const live = read.json.elements.filter((element) => !element.isDeleted);
      if (live.length === count) return live;
    }
    if (Date.now() > deadline) throw new Error(`ink not saved as ${count} strokes`);
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}
/** A point where the canvas itself is on top: no block, line, ink, or floating control. */
async function emptyPane(page) {
  return page.evaluate(() => {
    const pane = document.querySelector(".react-flow__pane").getBoundingClientRect();
    for (let y = pane.top + 80; y < pane.bottom - 140; y += 40) {
      for (let x = pane.left + 160; x < pane.right - 60; x += 40) {
        const hit = (px, py) => document.elementFromPoint(px, py)?.classList.contains("react-flow__pane");
        if (hit(x, y) && hit(x - 100, y - 40)) return [x, y];
      }
    }
    throw new Error("no empty canvas to pan from");
  });
}
const anchorOf = (element) => element.customData?.ensemble?.anchor ?? null;
const near = (a, b, tolerance = 2.5) => Math.abs(a - b) <= tolerance;

try {
  const { context, page, cdp, errors } = await open(`/diagrams/${diagramId}`);
  const mod = process.platform === "darwin" ? "Meta" : "Control";

  // ── A pen draws; no drawing chrome before it ──
  assert.equal(await toolRow(page).count(), 0, "no drawing tools before a pen");
  assert.equal(await page.getByRole("button", { name: "Draw", exact: true }).getAttribute("aria-pressed"), "false");
  const cart = await box(node(page, "a"));
  const before = await viewport(page);
  await pen(cdp, scribble(cart.x + 30, cart.y + 25, cart.width - 60, cart.height - 50));
  await pen(cdp, ellipse(cart.x + cart.width + 90, cart.y + cart.height + 120, 50, 28));
  await toolRow(page).waitFor();
  assert.equal(await viewport(page), before, "a pen never pans the canvas");
  assert.deepEqual(await box(node(page, "a")), cart, "a pen over a block draws instead of dragging it");
  let ink = await stored(2);
  const onCart = ink.find((element) => anchorOf(element)?.kind === "node");
  const free = ink.find((element) => !anchorOf(element));
  assert.ok(onCart && free, "ink inside the block hangs on it; ink outside is free");
  assert.deepEqual([anchorOf(onCart).id, anchorOf(onCart).w, anchorOf(onCart).h], ["a", 200, 90], "the node anchor keeps the block's size");
  assert.equal(onCart.pressures.length, onCart.points.length, "pressure per point");
  console.log("pen draws on blocks and the canvas, anchors to the block ok");

  // ── A mouse still drags blocks, connects lines, and pans; ink follows ──
  const inkBefore = await box(inkPath(page, onCart.id));
  await mouseDrag(page, [cart.x + 12, cart.y + 12], [cart.x + 132, cart.y + 92]);
  await page.waitForTimeout(400);
  const moved = await box(node(page, "a"));
  assert.ok(near(moved.x - cart.x, 120, 20) && near(moved.y - cart.y, 80, 20), "the mouse dragged the block");
  const inkMoved = await box(inkPath(page, onCart.id));
  assert.ok(near(inkMoved.x - inkBefore.x, moved.x - cart.x) && near(inkMoved.y - inkBefore.y, moved.y - cart.y), "the block's ink moved with it");
  assert.equal((await stored(2)).find((element) => element.id === onCart.id).version, onCart.version, "moving a block rewrites no stroke");

  const edgesBefore = await edges(page);
  const port = await box(node(page, "a").locator('.diagram-port[data-handleid="s"]'));
  const receipt = await box(node(page, "c").locator('.diagram-port[data-handleid="n"]'));
  await mouseDrag(page, [port.x + port.width / 2, port.y + port.height / 2], [receipt.x + receipt.width / 2, receipt.y + receipt.height / 2], 14);
  await page.waitForTimeout(400);
  assert.equal(await edges(page), edgesBefore + 1, "the mouse still connects blocks");

  const freeBefore = await box(inkPath(page, free.id));
  const start = await emptyPane(page);
  await mouseDrag(page, start, [start[0] - 100, start[1] - 40]);
  await page.waitForTimeout(300);
  assert.notEqual(await viewport(page), before, "the mouse still pans");
  const freeAfter = await box(inkPath(page, free.id));
  assert.ok(near(freeAfter.x - freeBefore.x, -100, 6) && near(freeAfter.y - freeBefore.y, -40, 6), "ink pans with the diagram");
  console.log("mouse drags, connects, and pans while ink follows ok");

  // ── Resizing scales the ink; deleting hides it; undo brings both back ──
  await node(page, "a").click({ position: { x: 10, y: 10 } });
  const width = page.getByRole("textbox", { name: "Width" });
  await width.fill("400");
  await width.press("Enter");
  await page.waitForTimeout(500);
  const scaled = await box(inkPath(page, onCart.id));
  assert.ok(near(scaled.width / inkMoved.width, 2, 0.08), `the ink stretched with the block (${scaled.width / inkMoved.width})`);

  await node(page, "a").click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("Delete");
  await node(page, "a").waitFor({ state: "detached" });
  assert.equal(await inkPath(page, onCart.id).count(), 0, "the block's ink goes with it");
  assert.equal(await inkPath(page, free.id).count(), 1);
  await page.keyboard.press(`${mod}+z`);
  await node(page, "a").waitFor();
  await inkPath(page, onCart.id).waitFor();
  console.log("ink scales with its block, hides with it, and comes back on undo ok");

  // ── One undo stack: a stroke, then the resize, in order ──
  const third = await box(page.locator(".react-flow__pane"));
  await pen(cdp, line(third.x + 80, third.y + third.height - 160, third.x + 260, third.y + third.height - 150));
  ink = await stored(3);
  const last = ink.find((element) => element.id !== onCart.id && element.id !== free.id);
  await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
  await page.keyboard.press(`${mod}+z`);
  await inkPath(page, last.id).waitFor({ state: "detached" });
  assert.ok(near((await box(inkPath(page, onCart.id))).width, scaled.width, 1), "the first undo took the stroke only");
  await page.keyboard.press(`${mod}+z`);
  await page.waitForTimeout(400);
  assert.ok(near((await box(inkPath(page, onCart.id))).width, inkMoved.width, 1.5), "the next undo is the resize");
  await page.keyboard.press(`${mod}+Shift+z`);
  await page.keyboard.press(`${mod}+Shift+z`);
  await inkPath(page, last.id).waitFor();
  console.log("one undo stack for ink and the diagram ok");

  // ── The Draw tool lets a mouse draw; Escape is Select again; the lasso deletes ink, not blocks ──
  await page.getByRole("button", { name: "Draw", exact: true }).click();
  assert.equal(await page.getByRole("button", { name: "Draw", exact: true }).getAttribute("aria-pressed"), "true");
  const payment = await box(node(page, "b"));
  await mouseDrag(page, [payment.x + 20, payment.y + payment.height + 60], [payment.x + payment.width - 20, payment.y + payment.height + 70], 12);
  ink = await stored(4);
  assert.deepEqual(await box(node(page, "b")), payment, "in Draw the mouse draws, the block stays");
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("button", { name: "Draw", exact: true }).getAttribute("aria-pressed"), "false");

  const blocks = await page.locator(".react-flow__node").count();
  await toolRow(page).getByRole("radio", { name: "Lasso" }).click();
  const target = await box(inkPath(page, free.id));
  await pen(cdp, ellipse(target.x + target.width / 2, target.y + target.height / 2, target.width / 2 + 30, target.height / 2 + 30, 48, 1.1));
  await page.locator(".ink-selection-bar").waitFor();
  await page.keyboard.press("Delete");
  await inkPath(page, free.id).waitFor({ state: "detached" });
  assert.equal(await page.locator(".react-flow__node").count(), blocks, "Delete took the strokes, not the blocks");
  ink = await stored(3);
  await toolRow(page).getByRole("radio", { name: "Pen" }).click();
  console.log("Draw tool, Escape, and lasso Delete ok");

  // ── Exports include the ink ──
  await page.getByRole("button", { name: "Export" }).click();
  const [svgDownload] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "SVG vector" }).click()]);
  const svg = readFileSync(await svgDownload.path(), "utf8");
  assert.equal((/<g>((?:<path [^>]*\/>)*)<\/g><\/svg>/.exec(svg)?.[1].match(/<path /g) ?? []).length, 3, "the SVG export has every stroke");
  await page.getByRole("button", { name: "Export" }).click();
  const [pngDownload] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "PNG image" }).click()]);
  assert.deepEqual([...readFileSync(await pngDownload.path()).subarray(1, 4)].map((c) => String.fromCharCode(c)).join(""), "PNG");
  const server = await fetch(`${API}/api/diagrams/${diagramId}/svg`, { headers: { cookie: `ensemble_session=${session}` } }).then((response) => response.text());
  assert.equal((/<g>((?:<path [^>]*\/>)*)<\/g><\/svg>/.exec(server)?.[1].match(/<path /g) ?? []).length, 3, "the server SVG has the ink too");
  console.log("PNG, SVG, and server SVG include the ink ok");

  assert.deepEqual(errors, [], "no page errors");

  // ── Duplicate carries the ink ──
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/diagrams/") && !url.pathname.endsWith(diagramId), { timeout: 90_000 });
  await page.locator(".react-flow__node").first().waitFor();
  await inkPath(page, onCart.id).waitFor({ timeout: 15_000 });
  assert.equal(await inkPaths(page).count(), 3, "the copy has the ink, on its own blocks");
  console.log("duplicate carries the ink ok");
  await context.close();

  // ── A public link shows the ink, read only ──
  const link = await call("POST", "/api/links", { kind: "diagram", resourceId: diagramId, role: "view" });
  assert.equal(link.status, 201, JSON.stringify(link.json));
  const visitor = await open(`/p/${link.json.link.token}`, { signedIn: false });
  await inkPath(visitor.page, onCart.id).waitFor({ timeout: 15_000 });
  assert.equal(await inkPaths(visitor.page).count(), 3);
  assert.equal(await visitor.page.getByRole("button", { name: "Draw", exact: true }).count(), 0, "no Draw tool on a read-only link");
  const visitorPane = await box(visitor.page.locator(".react-flow__pane"));
  await pen(visitor.cdp, line(visitorPane.x + 60, visitorPane.y + 60, visitorPane.x + 200, visitorPane.y + 80));
  await visitor.page.waitForTimeout(400);
  assert.equal(await inkPaths(visitor.page).count(), 3, "a pen draws nothing on a read-only link");
  assert.deepEqual(visitor.errors, [], "no page errors on the link");
  await visitor.context.close();
  await call("DELETE", `/api/links/${link.json.link.id}`);
  console.log("public link shows the ink read only ok");

  // ── An edit link: a visitor edits the diagram but never draws ink ──
  {
    const made = await call("POST", "/api/links", { kind: "diagram", resourceId: diagramId, role: "edit" });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const guest = await open(`/p/${made.json.link.token}`, { signedIn: false });
    await inkPath(guest.page, onCart.id).waitFor({ timeout: 15_000 });
    assert.equal(await guest.page.getByRole("button", { name: "Draw", exact: true }).count(), 0, "no Draw tool for a visitor");
    const area = await box(guest.page.locator(".react-flow__pane"));
    await pen(guest.cdp, line(area.x + 80, area.y + 80, area.x + 220, area.y + 96));
    await guest.page.waitForTimeout(600);
    assert.equal(await inkPaths(guest.page).count(), 3, "a pen draws nothing on an edit link");
    assert.equal(await toolRow(guest.page).count(), 0, "and shows no drawing tools");
    assert.equal((await stored(3)).length, 3, "nothing reaches the server");
    assert.deepEqual(guest.errors, []);
    await guest.context.close();
    await call("DELETE", `/api/links/${made.json.link.id}`);
    console.log("edit link: ink read only ok");
  }

  // ── Rings, group frames, the lasso and blocks, nudges, keys, lost ink ──
  {
    const extraSource = `title Extras
node a "Cart" shape rounded
node c "Receipt" shape rectangle
group g "Team" {
  node x "Left" shape rectangle
  node y "Right" shape rectangle
}
edge a > c

layout
  a 40 60 200 90
  c 40 320 200 90
  x 420 100 140 70
  y 700 100 140 70
`;
    const extraId = (await call("POST", "/api/diagrams", { source: extraSource })).json.diagram.id;
    const work = await open(`/diagrams/${extraId}`);
    const { page: wp, cdp: wc } = work;
    const draw = () => wp.getByRole("button", { name: "Draw", exact: true });
    await draw().waitFor();

    // Alt+Shift+D turns Draw on and off.
    const start = await emptyPane(wp);
    await wp.mouse.click(start[0], start[1]);
    await wp.keyboard.press("Alt+Shift+D");
    assert.equal(await draw().getAttribute("aria-pressed"), "true", "Alt+Shift+D: Draw on");
    await wp.keyboard.press("Alt+Shift+D");
    assert.equal(await draw().getAttribute("aria-pressed"), "false", "and off");

    // A ring around a block hangs on it and follows it.
    const receipt = await box(node(wp, "c"));
    await pen(wc, ellipse(receipt.x + receipt.width / 2, receipt.y + receipt.height / 2, receipt.width / 2 + 26, receipt.height / 2 + 24, 48));
    let extra = await stored(1, extraId);
    const ring = extra[0];
    assert.deepEqual([anchorOf(ring)?.kind, anchorOf(ring)?.id], ["node", "c"], "the ring marks Receipt");
    const ringBefore = await box(inkPath(wp, ring.id));
    await mouseDrag(wp, [receipt.x + 20, receipt.y + 14], [receipt.x + 140, receipt.y + 14]);
    await wp.waitForTimeout(400);
    const moved = await box(node(wp, "c"));
    assert.ok(near((await box(inkPath(wp, ring.id))).x - ringBefore.x, moved.x - receipt.x), "the ring moved with its block");

    // Free ink inside a group's frame goes with the frame, as one undo step.
    const left = await box(node(wp, "x"));
    const right = await box(node(wp, "y"));
    const gapX = (left.x + left.width + right.x) / 2;
    await pen(wc, line(gapX - 20, left.y + 20, gapX + 20, left.y + left.height - 20, 10));
    extra = await stored(2, extraId);
    const inFrame = extra.find((element) => element.id !== ring.id);
    assert.equal(anchorOf(inFrame), null, "free ink between the group's blocks");
    const inkBefore = await box(inkPath(wp, inFrame.id));
    const label = await box(wp.locator('.react-flow__node[data-id="g"] .diagram-group-label'));
    await mouseDrag(wp, [label.x + 10, label.y + label.height / 2], [label.x + 70, label.y + label.height / 2 + 90]);
    await wp.waitForTimeout(500);
    const leftMoved = await box(node(wp, "x"));
    const inkMoved = await box(inkPath(wp, inFrame.id));
    assert.ok(near(inkMoved.x - inkBefore.x, leftMoved.x - left.x, 4) && near(inkMoved.y - inkBefore.y, leftMoved.y - left.y, 4), "the frame carried its ink");
    await wp.mouse.click(start[0], start[1]);
    await wp.keyboard.press(`${mod}+z`);
    await wp.waitForTimeout(500);
    const leftBack = await box(node(wp, "x"));
    assert.ok(near(leftBack.x, left.x) && near((await box(inkPath(wp, inFrame.id))).x, inkBefore.x), "one undo puts back the frame and its ink");

    // The lasso and the block selection exclude each other, and the selection bar covers no block.
    await toolRow(wp).getByRole("radio", { name: "Lasso" }).click();
    const target = await box(inkPath(wp, inFrame.id));
    const lassoAround = () => pen(wc, ellipse(target.x + target.width / 2, target.y + target.height / 2, target.width / 2 + 24, target.height / 2 + 24, 48, 1.1));
    await lassoAround();
    const bar = wp.locator(".ink-selection-bar");
    await bar.waitFor();
    const barBox = await box(bar);
    for (const block of await wp.locator(".react-flow__node-shape").all()) {
      const b = await box(block);
      const overlaps = barBox.x < b.x + b.width && b.x < barBox.x + barBox.width && barBox.y < b.y + b.height && b.y < barBox.y + barBox.height;
      assert.ok(!overlaps, "the selection bar covers no block");
    }
    // Arrow keys nudge the strokes once focus is off the tool row (where they move between its controls).
    await wp.evaluate(() => document.activeElement?.blur?.());
    const nudgeFrom = await box(inkPath(wp, inFrame.id));
    for (let i = 0; i < 4; i += 1) await wp.keyboard.press("ArrowRight");
    await wp.waitForTimeout(300);
    assert.ok((await box(inkPath(wp, inFrame.id))).x > nudgeFrom.x + 2, "arrow keys move the selected strokes");
    const cart = await box(node(wp, "a"));
    await wp.mouse.click(cart.x + 10, cart.y + 10);
    await bar.waitFor({ state: "detached" });
    assert.equal(await wp.locator('.react-flow__node[data-id="a"].selected').count(), 1, "picking a block lets go of the strokes");
    await lassoAround();
    await bar.waitFor();
    assert.equal(await wp.locator(".react-flow__node.selected").count(), 0, "and the lasso lets go of the block");
    await wp.keyboard.press("Escape");
    await toolRow(wp).getByRole("radio", { name: "Pen" }).click();

    // Esc in a dialog closes the dialog, not the Draw tool.
    await draw().click();
    await wp.getByRole("button", { name: "More actions" }).click();
    await wp.getByRole("menuitem", { name: "Explain this diagram" }).click();
    const dialog = wp.getByRole("dialog");
    await dialog.waitFor();
    await dialog.getByRole("button").first().focus();
    await wp.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await draw().getAttribute("aria-pressed"), "true", "Esc closed the dialog only");
    await wp.keyboard.press("Escape");
    assert.equal(await draw().getAttribute("aria-pressed"), "false", "then leaves Draw");

    // Ink on a deleted block is listed in More, and Show brings it back as free ink.
    const cartNow = await box(node(wp, "a"));
    await pen(wc, scribble(cartNow.x + 24, cartNow.y + 24, cartNow.width - 48, cartNow.height - 48));
    extra = await stored(3, extraId);
    const onA = extra.find((element) => anchorOf(element)?.id === "a");
    assert.ok(onA, "ink on Cart");
    await wp.mouse.click(cartNow.x + 8, cartNow.y + 8);
    await wp.keyboard.press("Delete");
    await node(wp, "a").waitFor({ state: "detached" });
    await inkPath(wp, onA.id).waitFor({ state: "detached" });
    await wp.getByRole("button", { name: "More actions" }).click();
    await wp.getByText("1 ink mark lost its block").waitFor();
    await wp.getByRole("menuitem", { name: "Show where they were" }).click();
    await inkPath(wp, onA.id).waitFor();
    // Saved shortly after (writes are batched): free ink now, where it was.
    let shown = null;
    for (let tries = 0; tries < 50 && (!shown || anchorOf(shown)); tries += 1) {
      shown = (await stored(3, extraId)).find((element) => element.id === onA.id);
      if (anchorOf(shown)) await new Promise((resolve) => setTimeout(resolve, 300));
    }
    assert.equal(anchorOf(shown), null, "shown as free ink where it was");

    // Canvas only: the drawing tools sit under the title row and the selection bar stays on screen.
    await wp.getByRole("button", { name: "Canvas only" }).click();
    await wp.waitForTimeout(400);
    const stageTop = (await box(wp.locator(".diagram-stage"))).y;
    assert.ok((await box(toolRow(wp))).y >= stageTop + 56, "the tools sit under the title pill");
    await toolRow(wp).getByRole("radio", { name: "Lasso" }).click();
    const freeNow = await box(inkPath(wp, inFrame.id));
    await pen(wc, ellipse(freeNow.x + freeNow.width / 2, freeNow.y + freeNow.height / 2, freeNow.width / 2 + 24, freeNow.height / 2 + 24, 48, 1.1));
    const focusBar = await box(wp.locator(".ink-selection-bar"));
    assert.ok(focusBar.y >= 0 && focusBar.y + focusBar.height <= 900, "the selection bar is on screen in canvas only");
    await wp.keyboard.press("Escape");
    assert.deepEqual(work.errors, [], "no page errors");
    await work.context.close();

    // iPad portrait (blocks read only, the text pane hidden): a pen still writes, a finger still pans.
    const portrait = await open(`/diagrams/${extraId}`, { width: 820, height: 1180, touch: true });
    await portrait.page.getByRole("button", { name: "Draw", exact: true }).waitFor();
    const before = (await stored(3, extraId)).length;
    const tall = await emptyPane(portrait.page);
    await pen(portrait.cdp, line(tall[0] - 60, tall[1], tall[0] + 40, tall[1] + 10, 12));
    await stored(before + 1, extraId);
    const panFrom = await viewport(portrait.page);
    await portrait.page.waitForTimeout(400);
    await fingerDrag(portrait.cdp, line(tall[0], tall[1] + 60, tall[0] - 120, tall[1] + 10, 10));
    await portrait.page.waitForTimeout(300);
    assert.notEqual(await viewport(portrait.page), panFrom, "a finger pans after a pen was seen");
    assert.equal((await stored(before + 1, extraId)).length, before + 1, "and draws nothing");
    // The finger pan let go of ink's claim on the keys; ⌘Z is still the diagram's, and here that is the ink's own
    // undo: the stroke goes, and nothing reaches the Hub's undo.
    const hubUndo = [];
    portrait.page.on("request", (request) => /\/api\/(undo|redo)$/.test(new URL(request.url()).pathname) && hubUndo.push(request.url()));
    await portrait.page.locator("body").focus().catch(() => undefined);
    await portrait.page.evaluate(() => document.activeElement?.blur?.());
    await portrait.page.keyboard.press(`${mod}+z`);
    await stored(before, extraId);
    await portrait.page.keyboard.press(`${mod}+Shift+z`);
    await stored(before + 1, extraId);
    await portrait.page.waitForTimeout(500);
    assert.deepEqual(hubUndo, [], "⌘Z in the read-only preview never reaches the Hub's undo");
    assert.deepEqual(portrait.errors, []);
    await portrait.context.close();

    // A drawings user who never used a pen, the text pane open: Draw, the dock and the zoom group keep one bottom row
    // on an iPad in landscape and on laptops, side by side, as on main without Draw.
    for (const [width, height, touch] of [[1180, 820, true], [1366, 1024, true], [1280, 800, false], [1440, 900, false]]) {
      const wide = await open(`/diagrams/${extraId}`, { width, height, touch });
      const dockBox = await box(wide.page.locator(".dg-dock"));
      const zoomBox = await box(wide.page.locator(".dg-zoom"));
      const where = `${width} × ${height}${touch ? " touch" : ""}: dock ${JSON.stringify(dockBox)}, zoom ${JSON.stringify(zoomBox)}`;
      assert.ok(Math.abs(dockBox.y + dockBox.height - (zoomBox.y + zoomBox.height)) < 2, `one bottom row at ${where}`);
      assert.ok(zoomBox.x + zoomBox.width <= dockBox.x + 0.5 || dockBox.x + dockBox.width <= zoomBox.x + 0.5, `side by side, not over each other, at ${where}`);
      assert.deepEqual(wide.errors, []);
      await wide.context.close();
    }

    // A narrow window folds the palette: Esc closes that menu before it leaves Draw.
    const narrow = await open(`/diagrams/${extraId}`, { width: 620, height: 900 });
    await narrow.page.getByRole("button", { name: "Draw", exact: true }).click();
    await narrow.page.locator(".ink-style-button").click();
    await narrow.page.locator(".ink-popover").waitFor();
    await narrow.page.keyboard.press("Escape");
    await narrow.page.locator(".ink-popover").waitFor({ state: "detached" });
    assert.equal(await narrow.page.getByRole("button", { name: "Draw", exact: true }).getAttribute("aria-pressed"), "true", "Esc closed the colour menu only");
    assert.deepEqual(narrow.errors, []);
    await narrow.context.close();
    console.log("rings, frames, lasso and blocks, nudges, keys, lost ink, canvas only, iPad portrait ok");
  }

  // ── Drawing off in the space: no Draw tool, no ink layer ──
  if (process.env.SESSION_NO_INK) {
    const noInk = process.env.SESSION_NO_INK;
    const plain = await fetch(`${API}/api/diagrams`, { method: "POST", headers: { "content-type": "application/json", cookie: `ensemble_session=${noInk}` }, body: JSON.stringify({ source: SOURCE }) }).then((r) => r.json());
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addCookies([{ name: "ensemble_session", value: noInk, url: WEB }]);
    const page = await context.newPage();
    await page.goto(`${WEB}/diagrams/${plain.diagram.id}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
    await page.locator(".react-flow__node").first().waitFor({ timeout: 90_000 });
    await page.waitForTimeout(800);
    assert.equal(await page.getByRole("button", { name: "Draw", exact: true }).count(), 0, "no Draw tool");
    assert.equal(await page.locator(".diagram-ink-frame").count(), 0, "no ink layer");
    await context.close();
    // The read-only preview (an iPad in portrait) without the module: ⌘Z is the diagram's and does nothing, as on
    // main; it never reaches the Hub's undo.
    const small = await browser.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true });
    await small.addCookies([{ name: "ensemble_session", value: noInk, url: WEB }]);
    const preview = await small.newPage();
    const hubUndo = [];
    preview.on("request", (request) => /\/api\/(undo|redo)$/.test(new URL(request.url()).pathname) && hubUndo.push(request.url()));
    await preview.goto(`${WEB}/diagrams/${plain.diagram.id}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
    await preview.locator(".react-flow__node").first().waitFor({ timeout: 90_000 });
    await preview.waitForTimeout(800);
    await preview.evaluate(() => document.activeElement?.blur?.());
    for (const chord of [`${mod}+z`, `${mod}+Shift+z`, `${mod}+y`]) await preview.keyboard.press(chord);
    await preview.waitForTimeout(800);
    assert.deepEqual(hubUndo, [], "no /api/undo from a read-only diagram");
    await small.close();
    console.log("drawing off: no ink tools, and ⌘Z in the preview stays with the diagram ok");
  }

  // ── Screenshots: light and dark, desktop and iPad, of a diagram written on with the pen ──
  if (SHOTS) {
    const source = `title Release checklist
node plan "Plan the release" shape rounded
node build "Build and test" shape rectangle
node review "Review" shape diamond
node ship "Ship" shape circle
edge plan > build
edge build > review
edge review > ship : "approved"

layout
  plan 60 80 200 80
  build 340 80 200 80
  review 360 240 160 120
  ship 640 250 110 110
`;
    const made = await call("POST", "/api/diagrams", { source });
    const shotId = made.json.diagram.id;
    {
      const writer = await open(`/diagrams/${shotId}`, { scheme: "light" });
      const review = await box(node(writer.page, "review"));
      await pen(writer.cdp, ellipse(review.x + review.width / 2, review.y + review.height / 2, review.width / 2 - 14, review.height / 2 - 18));
      const plan = await box(node(writer.page, "plan"));
      await pen(writer.cdp, tick(plan.x + plan.width - 44, plan.y + plan.height / 2 + 4));
      const ship = await box(node(writer.page, "ship"));
      await pen(writer.cdp, scribble(ship.x - 10, ship.y + ship.height + 24, 110, 18));
      await pen(writer.cdp, line(ship.x - 14, ship.y + ship.height + 52, ship.x + 104, ship.y + ship.height + 50, 14));
      await writer.page.waitForTimeout(1500);
      await writer.context.close();
    }
    for (const scheme of ["light", "dark"]) {
      for (const [name, size] of [["desktop", { width: 1440, height: 900, touch: false }], ["ipad", { width: 1180, height: 820, touch: true }]]) {
        const shot = await open(`/diagrams/${shotId}`, { ...size, scheme, penSeen: true });
        await shot.page.locator(".diagram-ink-frame path[data-ink-id]").nth(3).waitFor();
        await toolRow(shot.page).waitFor();
        await shot.page.mouse.move(5, 5);
        await shot.page.screenshot({ path: join(SHOTS, `diagram-ink-${name}-${scheme}.png`) });
        // The Draw tool on, with the note taken by the lasso: the tools and the selection bar over the canvas.
        await shot.page.getByRole("button", { name: "Draw", exact: true }).click();
        await toolRow(shot.page).getByRole("radio", { name: "Lasso" }).click();
        const ship = await box(node(shot.page, "ship"));
        await pen(shot.cdp, ellipse(ship.x + 45, ship.y + ship.height + 38, 100, 40, 48, 1.1));
        await shot.page.locator(".ink-selection-bar").waitFor();
        const shotBar = await box(shot.page.locator(".ink-selection-bar"));
        for (const block of await shot.page.locator(".react-flow__node-shape").all()) {
          const b = await box(block);
          const overlaps = shotBar.x < b.x + b.width && b.x < shotBar.x + shotBar.width && shotBar.y < b.y + b.height && b.y < shotBar.y + shotBar.height;
          assert.ok(!overlaps, `the selection bar covers no block (${name} ${scheme})`);
        }
        await shot.page.mouse.move(5, 5);
        await shot.page.screenshot({ path: join(SHOTS, `diagram-ink-${name}-${scheme}-draw.png`) });
        assert.deepEqual(shot.errors, [], `no page errors (${name} ${scheme})`);
        await shot.context.close();
      }
    }
  }
} finally {
  await browser.close();
}
