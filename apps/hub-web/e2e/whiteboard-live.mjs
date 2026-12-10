/**
 * Live collaboration on a whiteboard with real browsers: two accounts in one space open the same board; each
 * sees the other's cursor and the other's stroke while it is being drawn (before the pen lifts), and the stroke
 * becomes an element on both screens once it lands. Both draw at once. A sixth person opens the board while
 * five hold its places: they get it read-only with the notice of who is drawing, the server refuses their write,
 * and they may draw as soon as a place frees.
 *
 *   HUB_API=http://127.0.0.1:4000 HUB_WEB=http://localhost:3000 node apps/hub-web/e2e/whiteboard-live.mjs
 *
 * Same set-up as e2e/whiteboard.mjs (the drawings module for the space's owner; ENABLE_DRAWINGS_URL for a local
 * test server). Pictures go to SHOTS (default /tmp/whiteboard-shots). Hand-run; not in CI.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { account, contextFor, goto, launch, openBoard, pickTool, saved, scribble, stage } from "./whiteboard.mjs";

const WEB = process.env.HUB_WEB ?? "http://localhost:3000";
const SHOTS = process.env.SHOTS ?? "/tmp/whiteboard-shots";
mkdirSync(SHOTS, { recursive: true });

/** Adds `someone` to `owner`'s space as an editor. */
async function addMember(owner, someone) {
  await owner.call("/api/sharing/contacts", { method: "POST", body: JSON.stringify({ personId: someone.id }) });
  await owner.call(`/api/sharing/spaces/${owner.id}/members`, { method: "POST", body: JSON.stringify({ personId: someone.id, role: "editor" }) });
}

/** What the board's frames brought this page (the event stream, re-dispatched by the Hub on `window`). */
async function recordFrames(page) {
  await page.evaluate(() => {
    window.__wbFrames = [];
    window.addEventListener("ensemble:whiteboard-frame", (event) => window.__wbFrames.push(event.detail));
  });
}
const frames = (page, name) => page.evaluate((event) => window.__wbFrames.filter((frame) => frame.event === event), name);

/** Moves the mouse along `points` (stage 0..1) with the button held, without lifting it. */
async function penDown(page, points, steps = 3) {
  const box = await stage(page);
  const at = ([x, y]) => [box.x + x * box.width, box.y + y * box.height];
  await page.mouse.move(...at(points[0]));
  await page.mouse.down();
  for (const point of points.slice(1)) await page.mouse.move(...at(point), { steps });
}

const mira = await account("Mira");
await mira.call("/api/sharing/limits", { method: "PUT", body: JSON.stringify({ members: 10 }) });
const eda = await account("Eda");
await addMember(mira, eda);
const board = (await mira.call("/api/whiteboards", { method: "POST", body: JSON.stringify({ title: "Team sketch" }) })).whiteboard;

const browser = await launch();
const keepWatching = [];
try {
  // Signed in on the Hub's origin only (as with the API on another host): every frame goes through the Hub.
  const left = await contextFor(browser, mira, { viewport: { width: 1100, height: 760 }, apiCookies: false });
  const right = await contextFor(browser, eda, { viewport: { width: 1100, height: 760 }, space: mira.id, apiCookies: false });
  const miraPage = await left.context.newPage();
  const edaPage = await right.context.newPage();
  await openBoard(miraPage, board.id);
  await openBoard(edaPage, board.id);
  await recordFrames(miraPage);
  await recordFrames(edaPage);
  // Both are on the board, each holding a place: the bar shows the other.
  await edaPage.locator(".wb-people").waitFor({ timeout: 20_000 });
  await miraPage.locator(".wb-people").waitFor({ timeout: 20_000 });

  // Cursors: Mira's pointer reaches Eda's screen.
  const box = await stage(miraPage);
  for (let step = 0; step < 12; step += 1) await miraPage.mouse.move(box.x + 300 + step * 20, box.y + 260 + step * 6);
  await edaPage.waitForFunction(() => window.__wbFrames.some((frame) => frame.event === "drawing.pointer"), null, { timeout: 10_000 });
  const pointer = (await frames(edaPage, "drawing.pointer")).at(-1);
  assert.equal(pointer.data.accountId, mira.id, "the cursor is Mira's");
  // Who is here shows once, in the bar: Excalidraw's own avatar row (it now knows Mira) stays hidden.
  // Her cursor shows with her name in the colour the board gave her (the people list's), not one Excalidraw picks;
  // Excalidraw's own avatar row and cursors stay out of it.
  const cursor = edaPage.locator(".wb-cursor", { hasText: "Mira" });
  await cursor.waitFor({ timeout: 10_000 });
  const listed = (await mira.call("/api/whiteboards")).whiteboards.find((row) => row.id === board.id);
  const miraColor = listed.live.find((row) => row.accountId === mira.id).color;
  const shown = await cursor.locator(".wb-cursor-name").evaluate((node) => getComputedStyle(node).backgroundColor);
  const rgb = (hex) => `rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(", ")})`;
  assert.equal(shown, rgb(miraColor), "the cursor wears Mira's board colour");
  assert.equal(await edaPage.locator(".excalidraw .UserList__wrapper").count(), 0, "Excalidraw's avatar row is not drawn");

  // A stroke in progress: Eda sees it drawn over her canvas before Mira lifts the pen, and nobody saved it. (Strokes
  // start right of Excalidraw's tool properties panel, which covers the left of the canvas once the pen is picked.)
  // Eda only watches here: whatever she is shown, she writes nothing.
  const edaPosts = [];
  edaPage.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/elements")) edaPosts.push(request.url());
  });
  await pickTool(miraPage, "freedraw");
  await penDown(miraPage, scribble(0.62, 0.45, 0.4, 0.12, 2));
  await edaPage.locator(".wb-live-ink path").first().waitFor({ timeout: 10_000 });
  const live = await frames(edaPage, "drawing.live");
  assert.ok(live.length >= 2, `the stroke went out in frames as it was drawn (${live.length})`);
  assert.ok(live.every((frame) => !frame.data.stroke.done), "all before the pen lifted");
  const before = await mira.call(`/api/drawings/whiteboard/${board.id}/pages/${board.pageId}`);
  assert.equal(before.elements.length, 0, "a stroke in progress is never stored");
  await edaPage.screenshot({ path: join(SHOTS, "live-eda-sees-stroke-in-progress.png") });
  await miraPage.screenshot({ path: join(SHOTS, "live-mira-drawing.png") });
  await miraPage.mouse.up();
  await saved(miraPage);
  // The finished element replaces the stroke in progress on Eda's screen.
  await edaPage.waitForFunction(() => !document.querySelector(".wb-live-ink path"), null, { timeout: 15_000 });
  const after = await eda.call(`/api/drawings/whiteboard/${board.id}/pages/${board.pageId}`, { headers: { cookie: `ensemble_session=${eda.session}; ensemble_space=${mira.id}` } });
  assert.equal(after.elements.filter((element) => element.type === "freedraw").length, 1);
  await edaPage.waitForTimeout(1_500);
  assert.deepEqual(edaPosts, [], "the receiver saved nothing: not the stroke in progress, not the element that landed");

  // Both draw at once: their strokes in progress cross on each other's screens.
  await pickTool(edaPage, "freedraw");
  const miraBox = await stage(miraPage);
  const edaBox = await stage(edaPage);
  // Right of Excalidraw's tool properties panel, which covers the left of the canvas while a drawing tool is picked.
  const a = scribble(0.6, 0.75, 0.35, 0.08, 3);
  const b = scribble(0.7, 0.3, 0.3, 0.1, 3).reverse();
  await miraPage.mouse.move(miraBox.x + a[0][0] * miraBox.width, miraBox.y + a[0][1] * miraBox.height);
  await edaPage.mouse.move(edaBox.x + b[0][0] * edaBox.width, edaBox.y + b[0][1] * edaBox.height);
  await miraPage.mouse.down();
  await edaPage.mouse.down();
  for (let index = 1; index < Math.min(a.length, b.length); index += 1) {
    await miraPage.mouse.move(miraBox.x + a[index][0] * miraBox.width, miraBox.y + a[index][1] * miraBox.height);
    await edaPage.mouse.move(edaBox.x + b[index][0] * edaBox.width, edaBox.y + b[index][1] * edaBox.height);
  }
  await miraPage.locator(".wb-live-ink path").first().waitFor({ timeout: 10_000 });
  await edaPage.locator(".wb-live-ink path").first().waitFor({ timeout: 10_000 });
  await miraPage.screenshot({ path: join(SHOTS, "live-both-drawing-mira.png") });
  await edaPage.screenshot({ path: join(SHOTS, "live-both-drawing-eda.png") });
  await miraPage.mouse.up();
  await edaPage.mouse.up();
  await saved(miraPage);
  await saved(edaPage);
  await miraPage.waitForTimeout(1_500);
  assert.ok(![miraPage.url(), edaPage.url()].some((url) => url.includes("/login")), "nobody was sent to sign in by a frame");
  const both = await mira.call(`/api/drawings/whiteboard/${board.id}/pages/${board.pageId}`);
  assert.equal(both.elements.filter((element) => element.type === "freedraw").length, 3, "both strokes landed");
  await miraPage.screenshot({ path: join(SHOTS, "live-both-landed-mira.png") });
  await miraPage.locator(".wb-people").click();
  await miraPage.screenshot({ path: join(SHOTS, "live-people.png") });
  await miraPage.keyboard.press("Escape");

  // Three more people take the board's other places (through the API, renewing like an open screen).
  for (const name of ["Ada", "Bo", "Cy"]) {
    const someone = await account(name);
    await addMember(mira, someone);
    const watch = () =>
      fetch(`${process.env.HUB_API ?? "http://127.0.0.1:4000"}/api/whiteboards/${board.id}/watch`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `ensemble_session=${someone.session}; ensemble_space=${mira.id}` },
        body: JSON.stringify({ client: `${name}-screen`, edit: true }),
      }).then((response) => response.json());
    const answer = await watch();
    assert.equal(answer.editing, true, `${name} holds a place`);
    keepWatching.push({ someone, name, timer: setInterval(() => void watch(), 10_000) });
  }

  // The sixth person: read-only, told who is drawing, refused by the server too.
  const fay = await account("Fay");
  await addMember(mira, fay);
  const sixth = await contextFor(browser, fay, { viewport: { width: 1100, height: 760 }, space: mira.id, apiCookies: false });
  const fayPage = await sixth.context.newPage();
  await goto(fayPage, `/whiteboard/${board.id}`, ".excalidraw");
  const notice = fayPage.locator(".wb-notice", { hasText: "people are drawing on this whiteboard" });
  await notice.waitFor({ timeout: 20_000 });
  assert.match(await notice.innerText(), /^5 people are drawing on this whiteboard: .*Mira.*Eda.*\. You can watch/);
  await fayPage.screenshot({ path: join(SHOTS, "live-sixth-read-only.png") });
  const refused = await fetch(`${process.env.HUB_API ?? "http://127.0.0.1:4000"}/api/drawings/whiteboard/${board.id}/pages/${board.pageId}/elements`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `ensemble_session=${fay.session}; ensemble_space=${mira.id}` },
    body: JSON.stringify({ clientId: "fay", elements: [] }),
  });
  assert.equal(refused.status, 409, "the server refuses the sixth person's write");

  // One leaves: the sixth person may draw at once.
  const leaving = keepWatching.pop();
  clearInterval(leaving.timer);
  await fetch(`${process.env.HUB_API ?? "http://127.0.0.1:4000"}/api/whiteboards/${board.id}/watch`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `ensemble_session=${leaving.someone.session}; ensemble_space=${mira.id}` },
    body: JSON.stringify({ client: `${leaving.name}-screen`, open: false }),
  });
  await notice.waitFor({ state: "detached", timeout: 15_000 });
  await fayPage.locator(".excalidraw .App-toolbar").first().waitFor({ timeout: 10_000 });
  await fayPage.screenshot({ path: join(SHOTS, "live-sixth-gets-a-place.png") });
  console.log("whiteboard live ok");
} finally {
  for (const watcher of keepWatching) clearInterval(watcher.timer);
  await browser.close();
}
