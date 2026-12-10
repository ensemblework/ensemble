/**
 * The whiteboard on a running Hub: the list, a board drawn with the mouse and with a pen (Chromium's synthetic
 * pen events), its thumbnail on the list, the shared background, fonts served by Ensemble with every other host
 * blocked, and screenshots of the list and the editor in light and dark on a desktop, an iPad and a phone.
 *
 *   HUB_API=http://127.0.0.1:4000 HUB_WEB=http://localhost:3000 node apps/hub-web/e2e/whiteboard.mjs
 *
 * The new account needs the `drawings` preview module: by default this runs the operator script against the
 * dev database (`pnpm --filter @ensemble/hub-api module:preview drawings on <email>`); ENABLE_DRAWINGS_URL
 * instead POSTs `{ email }` with the account's session to a local test server. Pictures go to SHOTS
 * (default /tmp/whiteboard-shots). Hand-run, like the other scripts here; not in CI.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { chromium } from "playwright-core";

const API = process.env.HUB_API ?? "http://127.0.0.1:4000";
const WEB = process.env.HUB_WEB ?? "http://localhost:3000";
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const SHOTS = process.env.SHOTS ?? "/tmp/whiteboard-shots";
mkdirSync(SHOTS, { recursive: true });

export function sessionOf(response) {
  const list = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [response.headers.get("set-cookie") ?? ""];
  const pair = list.join(",").match(/ensemble_session=([^;]+)/);
  if (!pair) throw new Error("no session");
  return pair[1];
}

/** A new account with the drawings module on; returns its session and a fetch bound to it. */
export async function account(name) {
  const email = `${name.toLowerCase()}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@ensemble.test`;
  const signup = await fetch(`${API}/api/auth/signup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "whiteboard-pass-1", name }) });
  if (!signup.ok) throw new Error(await signup.text());
  const session = sessionOf(signup);
  const call = async (path, init = {}) => {
    const response = await fetch(`${API}${path}`, { ...init, headers: { "content-type": "application/json", cookie: `ensemble_session=${session}`, ...(init.headers ?? {}) } });
    if (!response.ok) throw new Error(`${init.method ?? "GET"} ${path}: ${response.status} ${await response.text()}`);
    return response.status === 204 ? null : response.json();
  };
  await call("/api/onboarding", { method: "POST", body: JSON.stringify({ role: "engineer", templateId: "branch-desk" }) });
  if (process.env.ENABLE_DRAWINGS_URL) await call(process.env.ENABLE_DRAWINGS_URL.replace(API, ""), { method: "POST", body: JSON.stringify({ email }) });
  else execFileSync("pnpm", ["--filter", "@ensemble/hub-api", "module:preview", "drawings", "on", email], { stdio: "inherit" });
  const me = await call("/api/auth/me");
  return { email, name, session, call, id: me.user?.id ?? me.id };
}

export async function launch() {
  return chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
}

/** A browser context signed in as `who`, in `theme`, that may reach only this computer. */
export async function contextFor(browser, who, { theme = "light", viewport = { width: 1440, height: 900 }, touch = false, scale = 1, space = null, apiCookies = true } = {}) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: scale, hasTouch: touch, isMobile: touch && viewport.width < 600, colorScheme: theme });
  // `apiCookies: false` signs in on the Hub's origin only, as a browser does when the API runs on another host
  // (the default development set-up: the Hub on localhost, the API on 127.0.0.1).
  const origins = apiCookies ? [WEB, API] : [WEB];
  await context.addCookies(origins.map((url) => ({ name: "ensemble_session", value: who.session, url })));
  // Working in someone else's space: the space cookie, as the space switcher sets it.
  if (space) await context.addCookies(origins.map((url) => ({ name: "ensemble_space", value: space, url })));
  await context.addInitScript((value) => {
    localStorage.setItem("ensemble.appearance", JSON.stringify({ theme: value }));
    localStorage.setItem("ensemble.tour.dismissed", "1");
  }, theme);
  const blocked = [];
  await context.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    if (host === "localhost" || host === "127.0.0.1") return route.continue();
    blocked.push(route.request().url());
    return route.abort();
  });
  return { context, blocked };
}

/**
 * Opens a Hub page and waits for `ready`. An account keeps three Hub places open at once: a run that opens many
 * browser contexts meets the "Choose where to continue" gate, and continues here.
 */
export async function goto(page, path, ready) {
  await page.goto(`${WEB}${path}`, { waitUntil: "domcontentloaded" });
  const gate = page.getByRole("button", { name: "Continue here", exact: true });
  const shown = await Promise.race([page.locator(ready).first().waitFor({ timeout: 60_000 }).then(() => "ready"), gate.waitFor({ timeout: 60_000 }).then(() => "gate")]);
  if (shown === "gate") {
    await gate.click();
    await page.locator(ready).first().waitFor({ timeout: 60_000 });
  }
}

export async function openBoard(page, id) {
  await goto(page, `/whiteboard/${id}`, ".excalidraw .excalidraw__canvas.interactive");
  await page.waitForTimeout(400);
}

/** The canvas's box on the page. */
export async function stage(page) {
  const box = await page.locator(".wb-stage").boundingBox();
  if (!box) throw new Error("no canvas");
  return box;
}

/** A freehand path with the mouse, through points given in the stage's 0..1 coordinates. */
export async function stroke(page, points, steps = 4) {
  const box = await stage(page);
  const at = ([x, y]) => [box.x + x * box.width, box.y + y * box.height];
  const [sx, sy] = at(points[0]);
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  for (const point of points.slice(1)) {
    const [x, y] = at(point);
    await page.mouse.move(x, y, { steps });
  }
  await page.mouse.up();
}

export function scribble(cx, cy, w, h, turns = 3) {
  const points = [];
  for (let index = 0; index <= turns * 16; index += 1) {
    const t = index / (turns * 16);
    points.push([cx - w / 2 + t * w, cy + Math.sin(t * Math.PI * 2 * turns) * h * 0.5 + Math.sin(t * 17) * h * 0.08]);
  }
  return points;
}

/** Picks a tool from Excalidraw's tool bar (as a person taps it), and checks it is picked. */
export async function pickTool(page, tool) {
  // The tool's radio input carries the test id; its label is what a person taps.
  await page.locator(`.excalidraw label:has(input[data-testid="toolbar-${tool}"])`).first().click();
  await page.waitForFunction((name) => document.querySelector(`.excalidraw input[data-testid="toolbar-${name}"]`)?.checked === true, tool, { timeout: 5_000 });
}

/** Waits until the editor says everything is saved. */
export async function saved(page) {
  await page.waitForFunction(() => document.querySelector(".wb-save")?.getAttribute("data-state") === "saved", null, { timeout: 30_000 });
}

/** Excalidraw's footer and the Hub's Ask button must not overlap (the button keeps above the footer). */
export async function launcherClear(page) {
  return page.evaluate(() => {
    const button = document.querySelector(".ask-launcher:not([hidden])")?.getBoundingClientRect();
    if (!button || !button.width) return true;
    const parts = [...document.querySelectorAll(".App-bottom-bar .App-toolbar, .layer-ui__wrapper__footer-left, .layer-ui__wrapper__footer-right, .help-icon")];
    return parts.every((part) => {
      const box = part.getBoundingClientRect();
      if (!box.width || !box.height) return true;
      return box.right <= button.left || box.left >= button.right || box.bottom <= button.top || box.top >= button.bottom;
    });
  });
}

const BASE = { angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, isDeleted: false, link: null, locked: false, updated: 1 };
export const rectangle = (id, index, x, y, version = 1, extra = {}) => ({ ...BASE, id, type: "rectangle", index, x, y, width: 200, height: 100, seed: 1, version, versionNonce: version * 7, boundElements: null, ...extra });
export const label = (id, index, containerId, text, x, y, version = 1) => ({
  ...BASE, id, type: "text", index, x, y, width: 80, height: 25, seed: 2, version, versionNonce: version * 11, boundElements: null,
  text, originalText: text, fontSize: 20, fontFamily: 5, textAlign: "center", verticalAlign: "middle", containerId, autoResize: true, lineHeight: 1.25,
});

/**
 * How wide the ink on the canvas is, in CSS pixels, when wider than `least` (else 0): dark pixels on Excalidraw's
 * static canvas, so a text cut off at its stored width shows as narrow ink.
 */
function inkWider(least) {
  const canvas = document.querySelector("canvas.excalidraw__canvas:not(.interactive)");
  const context = canvas?.getContext("2d");
  if (!canvas || !context) return 0;
  const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
  let min = width;
  let max = -1;
  for (let y = 0; y < height; y += 2)
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      if (data[at + 3] > 0 && data[at] < 110 && data[at + 1] < 110 && data[at + 2] < 110) {
        if (x < min) min = x;
        if (x > max) max = x;
      }
    }
  const ink = max < 0 ? 0 : (max - min) / devicePixelRatio;
  return ink > least ? ink : 0;
}

/** A small red PNG that carries an Excalidraw scene in a tEXt chunk, as Excalidraw's own export writes one. */
function pngWithScene(scene) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const [width, height] = [40, 30];
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const row = width * 3 + 1;
  const pixels = Buffer.alloc(row * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) pixels.set([220, 60, 60], y * row + 1 + x * 3);
  const text = Buffer.concat([Buffer.from("application/vnd.excalidraw+json", "latin1"), Buffer.from([0]), Buffer.from(JSON.stringify(scene), "latin1")]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("tEXt", text), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
}

/** Drops a file (bytes in base64) on the canvas at stage point (x, y), as a file dragged from the desktop. */
async function dropOn(page, file, [x, y]) {
  const box = await stage(page);
  await page.evaluate(
    ({ name, type, base64, at }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name, { type }));
      document.elementFromPoint(...at)?.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, clientX: at[0], clientY: at[1], dataTransfer: transfer }));
    },
    { ...file, at: [box.x + box.width * x, box.y + box.height * y] },
  );
}

async function drawBoard(page, variant) {
  const box = await stage(page);
  await page.keyboard.press("r");
  await page.mouse.move(box.x + box.width * 0.18, box.y + box.height * 0.22);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.42, box.y + box.height * 0.44, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press("o");
  await page.mouse.move(box.x + box.width * 0.58, box.y + box.height * 0.24);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.46, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press("a");
  await page.mouse.move(box.x + box.width * 0.43, box.y + box.height * 0.33);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.57, box.y + box.height * 0.35, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press("t");
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.6);
  await page.keyboard.type(variant === 0 ? "Launch plan" : variant === 1 ? "Retro: what went well" : "Ideas for Q3");
  await page.keyboard.press("Escape");
  await page.keyboard.press("p");
  await stroke(page, scribble(0.5, 0.75, 0.5, 0.08, 4));
  await stroke(page, scribble(0.3, 0.86, 0.2, 0.05, 2));
  await page.keyboard.press("v");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const mira = await account("Mira");
  const titles = ["Launch plan", "Sprint retro", "Q3 ideas"];
  const boards = [];
  for (const title of titles) boards.push((await mira.call("/api/whiteboards", { method: "POST", body: JSON.stringify({ title }) })).whiteboard);
  await mira.call(`/api/whiteboards/${boards[1].id}`, { method: "PATCH", body: JSON.stringify({ background: "#fff9db" }) });

  const browser = await launch();
  try {
    const { context, blocked } = await contextFor(browser, mira, { theme: "light" });
    const page = await context.newPage();
    const fontRequests = [];
    page.on("response", (response) => {
      if (response.url().includes("/excalidraw-assets/fonts/")) fontRequests.push([response.url(), response.status()]);
    });
    for (const [index, board] of boards.entries()) {
      await openBoard(page, board.id);
      await drawBoard(page, index);
      await saved(page);
      // The thumbnail is made a few seconds after the board is saved, on idle.
      await page.waitForResponse((response) => response.url().endsWith(`/api/whiteboards/${board.id}/thumbnail`) && response.request().method() === "PUT", { timeout: 30_000 });
    }
    const first = await mira.call(`/api/drawings/whiteboard/${boards[0].id}/pages/${boards[0].pageId}`);
    assert.ok(first.elements.some((element) => element.type === "freedraw"), "the freehand strokes are saved");
    assert.ok(first.elements.some((element) => element.type === "text" && /Launch plan/.test(element.text)), "the typed text is saved");
    assert.ok(fontRequests.some(([url, status]) => /Excalifont/.test(url) && status === 200), "Excalifont came from Ensemble");
    assert.deepEqual(blocked.filter((url) => /esm\.sh|unpkg|jsdelivr|excalidraw\.com/.test(url)), [], "nothing went to a CDN");
    console.log(`fonts served locally: ${fontRequests.length}; other hosts blocked: ${blocked.length}`);

    // A pen: the first pen touch on the selection tool draws, and the save says so.
    await openBoard(page, boards[2].id);
    const cdp = await context.newCDPSession(page);
    const box = await stage(page);
    const pen = async (type, x, y, force = 0.5) =>
      cdp.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, pointerType: "pen", force });
    await page.keyboard.press("v");
    await pen("mousePressed", box.x + box.width * 0.7, box.y + box.height * 0.62, 0.3);
    for (let step = 1; step <= 24; step += 1) await pen("mouseMoved", box.x + box.width * (0.7 + step * 0.008), box.y + box.height * (0.62 + Math.sin(step / 3) * 0.03), 0.3 + step * 0.02);
    const wrote = page.waitForResponse((response) => response.url().endsWith("/elements") && response.request().method() === "POST", { timeout: 30_000 });
    await pen("mouseReleased", box.x + box.width * 0.9, box.y + box.height * 0.64, 0);
    await wrote;
    await saved(page);
    const penned = await mira.call(`/api/drawings/whiteboard/${boards[2].id}/pages/${boards[2].pageId}`);
    assert.equal(penned.page.lastInput, "pen", "the pen's stroke is saved as pen input");
    assert.equal(await page.evaluate(() => localStorage.getItem("ensemble.whiteboard.pen")), "1", "this device remembers the pen");
    await context.close();

    // Text is sized on the screen that shows it, once its font is in: a size stored too narrow (measured where it
    // was typed, before Excalifont had loaded) still shows the whole text, on opening and when a new copy arrives,
    // and nothing is written back for it.
    const sizedBoard = (await mira.call("/api/whiteboards", { method: "POST", body: JSON.stringify({ title: "Sized here" }) })).whiteboard;
    const sizedUrl = `/api/drawings/whiteboard/${sizedBoard.id}/pages/${sizedBoard.pageId}`;
    const narrow = (text, version) => ({ ...label("note", "a0", null, text, 120, 140, version), width: 12, textAlign: "left", verticalAlign: "top" });
    // The other screen holds an editor place while it writes (renewed before each write, as an open screen would).
    const otherScreen = () => mira.call(`/api/whiteboards/${sizedBoard.id}/watch`, { method: "POST", body: JSON.stringify({ client: "other-screen", edit: true }) });
    await otherScreen();
    await mira.call(`${sizedUrl}/elements`, { method: "POST", body: JSON.stringify({ clientId: "other-screen", elements: [narrow("Launch plan for the quarter", 1)] }) });
    const { context: sizedContext } = await contextFor(browser, mira);
    const sizedPage = await sizedContext.newPage();
    const sizedPosts = [];
    sizedPage.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/elements")) sizedPosts.push(request.url());
    });
    await openBoard(sizedPage, sizedBoard.id);
    // How wide each text is in Excalifont, measured apart from the canvas; the ink may fall short by the letters' side bearings.
    const [quarter, wholeQuarter] = await sizedPage.evaluate(async (texts) => {
      const measure = document.createElement("canvas").getContext("2d");
      measure.font = "20px Excalifont";
      for (const text of texts) await document.fonts.load(measure.font, text);
      return texts.map((text) => measure.measureText(text).width);
    }, ["Launch plan for the quarter", "Launch plan for the whole quarter"]);
    const whole = await (await sizedPage.waitForFunction(inkWider, quarter - 8, { timeout: 15_000, polling: 250 })).jsonValue();
    await otherScreen();
    await mira.call(`${sizedUrl}/elements`, { method: "POST", body: JSON.stringify({ clientId: "other-screen", elements: [narrow("Launch plan for the whole quarter", 2)] }) });
    const longer = await (await sizedPage.waitForFunction(inkWider, wholeQuarter - 8, { timeout: 15_000, polling: 250 })).jsonValue();
    await sizedPage.waitForTimeout(2_000);
    assert.deepEqual(sizedPosts, [], "sizing a text here writes nothing");
    const sizedStored = (await mira.call(sizedUrl)).elements.find((element) => element.id === "note");
    assert.deepEqual([sizedStored.version, sizedStored.width], [2, 12], "the stored copy is as it was written");
    console.log(`text drawn whole: ${Math.round(whole)} of ${Math.round(quarter)} px, then ${Math.round(longer)} of ${Math.round(wholeQuarter)} px (stored width 12)`);
    await sizedContext.close();

    // A change from elsewhere that lands while this tab holds its own change mid-gesture never makes that change
    // look saved: a shape dragged and held still, and a rectangle drawn and held, are saved once the pointer lifts
    // (without moving again), and the change from elsewhere stands too.
    const heldBoard = (await mira.call("/api/whiteboards", { method: "POST", body: JSON.stringify({ title: "Held still" }) })).whiteboard;
    const heldUrl = `/api/drawings/whiteboard/${heldBoard.id}/pages/${heldBoard.pageId}`;
    // The other screen holds an editor place while it writes, renewed before each write.
    const writeHeld = async (elements) => {
      await mira.call(`/api/whiteboards/${heldBoard.id}/watch`, { method: "POST", body: JSON.stringify({ client: "other-screen", edit: true }) });
      return mira.call(`${heldUrl}/elements`, { method: "POST", body: JSON.stringify({ clientId: "other-screen", elements }) });
    };
    const far = (x, version) => rectangle("far", "a1", x, 600, version, { width: 100, height: 50 });
    await writeHeld([rectangle("big", "a0", 0, 0, 1, { width: 600, height: 400, backgroundColor: "#a5d8ff" }), far(0, 1)]);
    const { context: heldContext } = await contextFor(browser, mira);
    const heldPage = await heldContext.newPage();
    await openBoard(heldPage, heldBoard.id);
    await heldPage.waitForTimeout(1_000);
    const heldArea = await stage(heldPage);
    const point = (x, y) => [heldArea.x + heldArea.width * x, heldArea.y + heldArea.height * y];
    const storedHeld = async () => Object.fromEntries((await mira.call(heldUrl)).elements.map((element) => [element.id, element]));
    const holdThenLift = async (gesture, change) => {
      await gesture();
      await writeHeld([change]);
      await heldPage.waitForTimeout(2_000);
      const wrote = heldPage.waitForResponse((response) => response.url().endsWith("/elements") && response.request().method() === "POST", { timeout: 10_000 }).catch(() => null);
      await heldPage.mouse.up();
      assert.ok(await wrote, "the change held through the arrival is sent once the pointer lifts");
      await saved(heldPage);
    };
    await holdThenLift(async () => {
      await heldPage.mouse.move(...point(0.5, 0.4));
      await heldPage.mouse.down();
      await heldPage.mouse.move(...point(0.55, 0.45), { steps: 8 });
    }, far(40, 2));
    let heldNow = await storedHeld();
    assert.ok(heldNow.big.version > 1 && heldNow.big.x > 0, `the shape dragged and held still is saved (x ${heldNow.big.x}, v${heldNow.big.version})`);
    assert.deepEqual([heldNow.far.version, heldNow.far.x], [2, 40], "the change from elsewhere stands");
    await heldPage.keyboard.press("Escape");
    await heldPage.keyboard.press("r");
    await holdThenLift(async () => {
      await heldPage.mouse.move(...point(0.74, 0.8));
      await heldPage.mouse.down();
      await heldPage.mouse.move(...point(0.86, 0.9), { steps: 8 });
    }, far(80, 3));
    heldNow = await storedHeld();
    assert.equal(Object.values(heldNow).filter((element) => element.type === "rectangle" && !element.isDeleted).length, 3, "the rectangle drawn and held is saved");
    assert.deepEqual([heldNow.far.version, heldNow.far.x], [3, 80], "the change from elsewhere stands");
    console.log("changes held through an arrival: saved");
    await heldContext.close();

    // Pasting and dropping. Text pasted with the server-side font (Liberation Sans, which Ensemble does not ship)
    // shows and saves in Helvetica, and the browser never asks for the font. A scene file dropped on the canvas is
    // refused and the scene stays; a PNG that carries a scene goes in as a plain picture, never as a scene.
    const dropBoard = (await mira.call("/api/whiteboards", { method: "POST", body: JSON.stringify({ title: "Pasted and dropped" }) })).whiteboard;
    const dropUrl = `/api/drawings/whiteboard/${dropBoard.id}/pages/${dropBoard.pageId}`;
    const writeDrop = async (elements) => {
      await mira.call(`/api/whiteboards/${dropBoard.id}/watch`, { method: "POST", body: JSON.stringify({ client: "other-screen", edit: true }) });
      return mira.call(`${dropUrl}/elements`, { method: "POST", body: JSON.stringify({ clientId: "other-screen", elements }) });
    };
    await writeDrop([rectangle("keep", "a0", 0, 0, 1, { width: 400, height: 300 })]);
    const { context: dropContext, blocked: dropBlocked } = await contextFor(browser, mira);
    const dropPage = await dropContext.newPage();
    const askedFonts = [];
    dropPage.on("request", (request) => {
      if (/Liberation|esm\.sh/.test(request.url())) askedFonts.push(request.url());
    });
    await openBoard(dropPage, dropBoard.id);
    const dropArea = await stage(dropPage);
    await dropPage.mouse.click(dropArea.x + dropArea.width * 0.8, dropArea.y + dropArea.height * 0.75);
    const pastedText = { ...label("pasted", "a1", null, "Pasted in Liberation", 0, 0), fontFamily: 9 };
    await dropPage.evaluate((element) => {
      const transfer = new DataTransfer();
      transfer.setData("text/plain", JSON.stringify({ type: "excalidraw/clipboard", elements: [element], files: {} }));
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    }, pastedText);
    await dropPage.waitForResponse((response) => response.url().endsWith("/elements") && response.request().method() === "POST", { timeout: 15_000 });
    await saved(dropPage);
    const storedDrop = async () => (await mira.call(dropUrl)).elements.filter((element) => !element.isDeleted);
    const pasted = (await storedDrop()).find((element) => element.type === "text" && element.text === "Pasted in Liberation");
    assert.equal(pasted?.fontFamily, 2, "the pasted text is saved in Helvetica");
    await dropPage.waitForTimeout(1_000);
    assert.deepEqual(askedFonts, [], "the browser never asked for Liberation Sans, here or from a CDN");
    assert.deepEqual(dropBlocked.filter((url) => /esm\.sh|unpkg|jsdelivr/.test(url)), []);
    const missingFont = await fetch(`${WEB}/excalidraw-assets/fonts/Liberation/LiberationSans-Regular.woff2`);
    assert.equal(missingFont.status, 404, "a font Ensemble does not ship is a real 404");
    assert.match(missingFont.headers.get("content-type") ?? "", /^text\/plain/);

    const intruder = rectangle("intruder", "a0", 900, 900, 1, { width: 50, height: 50 });
    const scene = { type: "excalidraw", version: 2, source: "e2e", elements: [intruder], appState: {}, files: {} };
    const dropPosts = [];
    dropPage.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/elements")) dropPosts.push(request.url());
    });
    await dropOn(dropPage, { name: "board.excalidraw", type: "application/vnd.excalidraw+json", base64: Buffer.from(JSON.stringify(scene)).toString("base64") }, [0.8, 0.5]);
    await dropPage.locator("text=Only pictures can be dropped on a whiteboard.").waitFor({ timeout: 10_000 });
    await dropPage.waitForTimeout(2_000);
    assert.deepEqual(dropPosts, [], "a refused scene file changes nothing");
    await dropOn(dropPage, { name: "export.png", type: "image/png", base64: pngWithScene(scene).toString("base64") }, [0.8, 0.5]);
    await dropPage.waitForFunction(() => document.querySelector(".wb-save")?.getAttribute("data-state") === "saving", null, { timeout: 15_000 }).catch(() => undefined);
    await saved(dropPage);
    await dropPage.waitForTimeout(1_500);
    const afterDrop = await storedDrop();
    assert.ok(afterDrop.some((element) => element.type === "image"), "the PNG went in as a picture");
    assert.ok(!afterDrop.some((element) => element.id === "intruder"), "and never as the scene inside it");
    assert.ok(afterDrop.some((element) => element.id === "keep"), "the board's own elements stay");
    console.log("paste and drop: fonts local, scene files refused, scene PNGs as pictures");
    await dropContext.close();

    // Another tab's changes arrive as given: a label changed alone stays bound to its box, and shapes moved
    // elsewhere are not written back by this tab.
    const two = (await mira.call("/api/whiteboards", { method: "POST", body: JSON.stringify({ title: "Two tabs" }) })).whiteboard;
    const elementsUrl = `/api/drawings/whiteboard/${two.id}/pages/${two.pageId}/elements`;
    // The other tab holds a place on the board, as an open screen does.
    await mira.call(`/api/whiteboards/${two.id}/watch`, { method: "POST", body: JSON.stringify({ client: "other-tab", edit: true }) });
    const write = (elements) => mira.call(elementsUrl, { method: "POST", body: JSON.stringify({ clientId: "other-tab", elements }) });
    await write([rectangle("box", "a0", 100, 100, 1, { boundElements: [{ id: "lab", type: "text" }] }), label("lab", "a1", "box", "Before", 160, 137), rectangle("b1", "a2", 400, 100), rectangle("b2", "a3", 400, 300)]);
    const { context: tabContext } = await contextFor(browser, mira);
    const tab = await tabContext.newPage();
    await openBoard(tab, two.id);
    const posts = [];
    tab.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/elements")) posts.push(request.url());
    });
    await write([label("lab", "a1", "box", "After", 160, 137, 2)]);
    // Two shapes moved elsewhere, in a batch whose order is not their z-order.
    await write([rectangle("b2", "a3", 420, 320, 2), rectangle("b1", "a2", 420, 120, 2)]);
    await tab.waitForTimeout(3_000);
    assert.deepEqual(posts, [], "nothing that arrived is written back");
    const stored = await mira.call(`/api/drawings/whiteboard/${two.id}/pages/${two.pageId}`);
    assert.deepEqual(stored.elements.map((element) => [element.id, element.version, element.index]), [["box", 1, "a0"], ["lab", 2, "a1"], ["b1", 2, "a2"], ["b2", 2, "a3"]]);
    // This tab writes the label and its box (everything nudged): the binding it received is the one it saves.
    const area = await stage(tab);
    await tab.keyboard.press("v");
    await tab.mouse.click(area.x + 24, area.y + area.height * 0.55);
    await tab.keyboard.press("Control+a");
    await tab.keyboard.press("ArrowRight");
    await saved(tab);
    await tab.waitForTimeout(1_500);
    const moved = await mira.call(`/api/drawings/whiteboard/${two.id}/pages/${two.pageId}`);
    const at = (id, rows) => rows.find((element) => element.id === id);
    assert.equal(at("lab", moved.elements).text, "After");
    assert.equal(at("lab", moved.elements).containerId, "box", "the label it got alone is still bound to its box");
    assert.ok(at("box", moved.elements).boundElements?.some((bound) => bound.id === "lab"), "and the box still holds it");
    assert.ok(at("box", moved.elements).version > 1, "this tab did write them");

    // Leaving within the settle wait keeps the last change: in the Hub, and when the tab closes.
    await tab.keyboard.press("t");
    await tab.mouse.click(area.x + area.width * 0.3, area.y + area.height * 0.8);
    await tab.keyboard.type("Left in a hurry");
    await tab.keyboard.press("Escape");
    await tab.locator("a[href='/whiteboard']").first().click();
    await tab.waitForURL(/\/whiteboard$/);
    await tab.waitForTimeout(2_000);
    const afterLeave = await mira.call(`/api/drawings/whiteboard/${two.id}/pages/${two.pageId}`);
    assert.ok(afterLeave.elements.some((element) => element.type === "text" && element.text === "Left in a hurry"), "a label typed just before leaving is saved");
    await openBoard(tab, two.id);
    await tab.keyboard.press("t");
    await tab.mouse.click(area.x + area.width * 0.6, area.y + area.height * 0.85);
    await tab.keyboard.type("Closed in a hurry");
    await tab.keyboard.press("Escape");
    await tab.close({ runBeforeUnload: true });
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    const afterClose = await mira.call(`/api/drawings/whiteboard/${two.id}/pages/${two.pageId}`);
    assert.ok(afterClose.elements.some((element) => element.type === "text" && element.text === "Closed in a hurry"), "a label typed just before the tab closes is saved");
    await tabContext.close();

    for (const theme of ["light", "dark"]) {
      for (const [device, viewport, touch, scale] of [["desktop", { width: 1440, height: 900 }, false, 1], ["ipad", { width: 820, height: 1180 }, true, 2], ["ipad-landscape", { width: 1180, height: 820 }, true, 2], ["phone", { width: 390, height: 844 }, true, 3]]) {
        const { context: shotContext } = await contextFor(browser, mira, { theme, viewport, touch, scale });
        const shot = await shotContext.newPage();
        await goto(shot, "/whiteboard", ".wb-card");
        const pictures = await shot
          .waitForFunction((count) => document.querySelectorAll(".wb-thumb[data-state=ready] img").length >= count, boards.length, { timeout: 30_000 })
          .then(() => null)
          .catch(() => shot.evaluate(() => [...document.querySelectorAll(".wb-thumb")].map((node) => node.getAttribute("data-state")).join(",")));
        assert.equal(pictures, null, `${device} ${theme}: every card shows its picture`);
        await shot.waitForTimeout(800);
        await shot.screenshot({ path: join(SHOTS, `list-${device}-${theme}.png`) });
        await openBoard(shot, boards[0].id);
        await shot.waitForTimeout(800);
        assert.ok(await launcherClear(shot), `${device} ${theme}: the Ask button keeps clear of Excalidraw's footer`);
        await shot.screenshot({ path: join(SHOTS, `editor-${device}-${theme}.png`) });
        await shotContext.close();
      }
    }
    const empty = await account("Ezra");
    for (const theme of ["light", "dark"]) {
      const { context: emptyContext } = await contextFor(browser, empty, { theme });
      const shot = await emptyContext.newPage();
      await goto(shot, "/whiteboard", ".wb-empty");
      await shot.screenshot({ path: join(SHOTS, `list-empty-${theme}.png`) });
      await emptyContext.close();
    }
    console.log(`whiteboard ok; screenshots in ${SHOTS}`);
  } finally {
    await browser.close();
  }
}
