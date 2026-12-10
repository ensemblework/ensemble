/**
 * The whiteboard's stroke budget: boards of 500, 1,000, 2,000 and 4,000 freehand strokes (handwriting-like,
 * about 90 points each, with pen pressure) are written through the element write, then opened in Chromium on a
 * production build. For each: the page read's size and time, the time until the canvas is interactive with the
 * strokes drawn, frame times while panning and zooming, and frame times while drawing a new stroke on top.
 *
 *   HUB_API=http://127.0.0.1:4000 HUB_WEB=http://localhost:3000 node apps/hub-web/e2e/whiteboard-budget.mjs
 *
 * Same set-up as e2e/whiteboard.mjs. Prints a Markdown table (docs/stylus-drawing-feature-plan.md, "Whiteboard
 * stroke budget"). Chromium on this computer, not an iPad: the iPad numbers come from the owner's device.
 */
import { account, contextFor, launch, openBoard, pickTool, stage } from "./whiteboard.mjs";

const API = process.env.HUB_API ?? "http://127.0.0.1:4000";
const SIZES = (process.env.SIZES ?? "500,1000,2000,4000").split(",").map(Number);
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** The `n`th fractional index key in order, as Excalidraw makes them (integer keys: a0…az, b00…bzz, c000…). */
function indexKey(n) {
  if (n < 62) return `a${DIGITS[n]}`;
  n -= 62;
  if (n < 62 * 62) return `b${DIGITS[Math.floor(n / 62)]}${DIGITS[n % 62]}`;
  n -= 62 * 62;
  return `c${DIGITS[Math.floor(n / 3844) % 62]}${DIGITS[Math.floor(n / 62) % 62]}${DIGITS[n % 62]}`;
}

let seed = 7;
const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

/** A handwriting-like stroke: a short wobbly run of loops, about 90 points with pen pressure. */
function strokeAt(index) {
  const column = index % 40;
  const row = Math.floor(index / 40);
  const points = [];
  const pressures = [];
  const count = 70 + Math.floor(random() * 40);
  const loops = 2 + random() * 3;
  for (let step = 0; step < count; step += 1) {
    const t = step / (count - 1);
    points.push([Math.round((t * 60 + Math.sin(t * Math.PI * 2 * loops) * 6) * 100) / 100, Math.round((Math.cos(t * Math.PI * 2 * loops) * 9 + random() * 1.5) * 100) / 100]);
    pressures.push(Math.round((0.35 + Math.sin(t * Math.PI) * 0.4) * 1000) / 1000);
  }
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const shift = [points[0][0], points[0][1]];
  const relative = points.map(([x, y]) => [Math.round((x - shift[0]) * 100) / 100, Math.round((y - shift[1]) * 100) / 100]);
  return {
    id: `budget-${index}`,
    type: "freedraw",
    x: column * 80 + shift[0],
    y: row * 40 + shift[1],
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 1,
    strokeStyle: "solid",
    roundness: null,
    roughness: 1,
    opacity: 100,
    seed: 1000 + index,
    version: 1,
    versionNonce: 2000 + index,
    index: indexKey(index),
    isDeleted: false,
    groupIds: [],
    frameId: null,
    boundElements: null,
    updated: 1,
    link: null,
    locked: false,
    points: relative,
    pressures,
    simulatePressure: false,
    lastCommittedPoint: null,
  };
}

function summary(deltas) {
  const sorted = [...deltas].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  return { median: at(0.5), p95: at(0.95), slow: deltas.filter((delta) => delta > 34).length / Math.max(1, deltas.length) };
}

/** Frame times (ms between animation frames) while `act` runs. */
async function frames(page, act) {
  await page.evaluate(() => {
    window.__deltas = [];
    let last = performance.now();
    window.__recording = true;
    const tick = (now) => {
      window.__deltas.push(now - last);
      last = now;
      if (window.__recording) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await act();
  return page.evaluate(() => {
    window.__recording = false;
    return window.__deltas.slice(1);
  });
}

const owner = await account("Budget");
const browser = await launch();
const rows = [];
try {
  for (const size of SIZES) {
    const board = (await owner.call("/api/whiteboards", { method: "POST", body: JSON.stringify({ title: `${size} strokes` }) })).whiteboard;
    await owner.call(`/api/whiteboards/${board.id}/watch`, { method: "POST", body: JSON.stringify({ client: "budget-writer", edit: true }) });
    const elements = Array.from({ length: size }, (_, index) => strokeAt(index));
    for (let start = 0; start < elements.length; start += 400) {
      const result = await owner.call(`/api/drawings/whiteboard/${board.id}/pages/${board.pageId}/elements`, { method: "POST", body: JSON.stringify({ clientId: "budget-writer", elements: elements.slice(start, start + 400) }) });
      if (result.refused.length) throw new Error(`refused: ${JSON.stringify(result.refused.slice(0, 2))}`);
    }
    await owner.call(`/api/whiteboards/${board.id}/watch`, { method: "POST", body: JSON.stringify({ client: "budget-writer", open: false }) });

    const readStart = Date.now();
    const read = await fetch(`${API}/api/drawings/whiteboard/${board.id}/pages/${board.pageId}`, { headers: { cookie: `ensemble_session=${owner.session}` } });
    const body = await read.text();
    const readMs = Date.now() - readStart;

    const { context } = await contextFor(browser, owner, { viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const opened = Date.now();
    await openBoard(page, board.id);
    // Interactive and drawn: the scene has every stroke once Excalidraw has painted twice after mounting.
    await page.waitForFunction(() => document.querySelector(".wb-save")?.getAttribute("data-state") === "saved", null, { timeout: 120_000 });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const loadMs = Date.now() - opened;

    const box = await stage(page);
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const pan = summary(
      await frames(page, async () => {
        for (let step = 0; step < 60; step += 1) {
          await page.mouse.move(cx, cy);
          await page.mouse.wheel(step % 30 < 15 ? 40 : -40, step % 20 < 10 ? 30 : -30);
        }
        await page.keyboard.down("Control");
        for (let step = 0; step < 20; step += 1) await page.mouse.wheel(0, step < 10 ? -40 : 40);
        await page.keyboard.up("Control");
      }),
    );
    await pickTool(page, "freedraw");
    const draw = summary(
      await frames(page, async () => {
        await page.mouse.move(cx - 200, cy);
        await page.mouse.down();
        for (let step = 0; step < 120; step += 1) await page.mouse.move(cx - 200 + step * 3, cy + Math.sin(step / 6) * 40);
        await page.mouse.up();
      }),
    );
    // The stroke drawn on top was a real stroke: it is saved next to the others.
    await page.waitForFunction(() => document.querySelector(".wb-save")?.getAttribute("data-state") === "saved", null, { timeout: 60_000 });
    await page.waitForTimeout(1_500);
    const after = await owner.call(`/api/drawings/whiteboard/${board.id}/pages/${board.pageId}`);
    if (after.elements.filter((element) => !element.isDeleted).length !== size + 1) throw new Error(`the stroke drawn on the ${size}-stroke board was not saved`);
    rows.push({ size, bytes: body.length, readMs, loadMs, pan, draw });
    console.log(JSON.stringify(rows.at(-1)));
    await context.close();
  }
} finally {
  await browser.close();
}

const ms = (value) => `${Math.round(value)} ms`;
console.log("\n| Strokes | Page read | Read time | Open to interactive | Pan/zoom frame (median / p95, > 34 ms) | Drawing frame (median / p95, > 34 ms) |");
console.log("| --- | --- | --- | --- | --- | --- |");
for (const row of rows) {
  console.log(
    `| ${row.size.toLocaleString("en-US")} | ${(row.bytes / 1048576).toFixed(1)} MB | ${ms(row.readMs)} | ${ms(row.loadMs)} | ${ms(row.pan.median)} / ${ms(row.pan.p95)}, ${Math.round(row.pan.slow * 100)}% | ${ms(row.draw.median)} / ${ms(row.draw.p95)}, ${Math.round(row.draw.slow * 100)}% |`,
  );
}
