/**
 * The ink layer's stroke budget on synthesised pages (build doc: "Stroke budget ... measured on the ink layer
 * by W2"). For each stroke count it seeds a page of handwriting on the dev-only harness (/dev/ink?strokes=N)
 * and records: first paint (two frames after the strokes are rendered), the time until every stroke in the
 * viewport is drawn (after jumping into the writing, and after the scroll run), frame times and Long Animation Frames
 * (the browser's own record of frames over 50 ms, rendering included) while a pen stroke is drawn and while
 * the page scrolls, the time from pen-up to the finished stroke on screen, the saved payload, and the
 * JavaScript heap above an empty harness page (after a forced garbage collection, once idle time has made
 * every stroke's path). Seeded strokes have 90 to 150 points, what a 240 Hz Pencil gives through coalesced
 * events for one written word. Each size runs at full speed and
 * with the CPU slowed 4x (Chrome's throttling, a rough stand-in for an older iPad). Headless Chromium on a
 * server is not an iPad: the owner's iPad run sets the final number.
 *
 * Run against a production build that keeps the harness (development React is several times slower):
 *   ENSEMBLE_INK_HARNESS=1 NEXT_DIST_DIR=.next-ink next build && NEXT_DIST_DIR=.next-ink next start -p 3108
 *   HUB_WEB=http://127.0.0.1:3108 node apps/hub-web/e2e/ink-budget.mjs   (SIZES=500,1000 to choose sizes)
 */
import { chromium } from "playwright-core";

const WEB = process.env.HUB_WEB ?? "http://127.0.0.1:3000";
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const SIZES = (process.env.SIZES ?? "500,1000,2000,4000,8000").split(",").map(Number);
const RATES = (process.env.RATES ?? "1,4").split(",").map(Number);

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });

const pct = (list, p) => {
  if (!list.length) return 0;
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
};
const ms = (n) => `${n.toFixed(1)}`;
const describe = (list) => (list === null ? "n/a" : list.length ? `${list.length} (max ${ms(Math.max(...list))} ms)` : "none");

async function recordFrames(page, run) {
  await page.evaluate(() => {
    window.__frames = [];
    window.__rec = true;
    let last = performance.now();
    const tick = (t) => {
      window.__frames.push(t - last);
      last = t;
      if (window.__rec) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await run();
  return page.evaluate(() => {
    window.__rec = false;
    return window.__frames.slice(1);
  });
}

const LOAF = () => {
  window.__loaf = [];
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.__loaf.push({ start: entry.startTime, duration: entry.duration });
    }).observe({ type: "long-animation-frame", buffered: true });
  } catch {
    window.__loaf = null;
  }
};

async function loafs(page, from, to) {
  return page.evaluate(({ from, to }) => (window.__loaf ? window.__loaf.filter((entry) => entry.start >= from && entry.start <= to).map((entry) => entry.duration) : null), { from, to });
}

const now = (page) => page.evaluate(() => performance.now());

/** Records when each ink path enters the DOM, so the time a view's ink is complete can be read afterwards. */
const TRACK = () => {
  window.__inkAdded = new Map();
  new MutationObserver((records) => {
    const t = performance.now();
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches("path[data-ink-id]")) window.__inkAdded.set(node.getAttribute("data-ink-id"), t);
        else for (const path of node.querySelectorAll("path[data-ink-id]")) window.__inkAdded.set(path.getAttribute("data-ink-id"), t);
      }
    }
  }).observe(document, { childList: true, subtree: true });
};

/**
 * Once no ink path has been added for a second: how long after `since` the last path now in the viewport
 * appeared, and how many are in it.
 */
async function viewComplete(page, since) {
  await page.waitForFunction(() => performance.now() - Math.max(0, ...window.__inkAdded.values()) > 1000, null, { timeout: 60_000, polling: 200 });
  return page.evaluate((since) => {
    let latest = since;
    let count = 0;
    for (const path of document.querySelectorAll('[data-ink-frame="page"] path[data-ink-id]')) {
      const r = path.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) continue;
      count += 1;
      latest = Math.max(latest, window.__inkAdded.get(path.getAttribute("data-ink-id")) ?? since);
    }
    return { ms: latest - since, count };
  }, since);
}

async function heapMB(cdp) {
  await cdp.send("HeapProfiler.collectGarbage");
  const { usedSize } = await cdp.send("Runtime.getHeapUsage");
  return usedSize / 1024 / 1024;
}

const rows = [];
try {
  const empty = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const emptyPage = await empty.newPage();
  const emptyCdp = await empty.newCDPSession(emptyPage);
  await emptyPage.goto(`${WEB}/dev/ink?view=page&theme=light`, { waitUntil: "domcontentloaded" });
  await emptyPage.locator(".ink-surface").waitFor({ timeout: 120_000 });
  await emptyPage.waitForTimeout(1500);
  const baseHeap = await heapMB(emptyCdp);
  await empty.close();
  console.log(`empty harness page: ${baseHeap.toFixed(1)} MB JS heap`);
  // One unmeasured load first: the server's first answers and the browser's first compile are not the ink's.
  const warm = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const warmPage = await warm.newPage();
  await warmPage.goto(`${WEB}/dev/ink?view=page&theme=light&strokes=500`, { waitUntil: "domcontentloaded" });
  await warmPage.waitForFunction(() => typeof window.__inkMounted === "number", null, { timeout: 120_000 });
  await warm.close();

  for (const size of SIZES) {
    for (const rate of RATES) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await context.newPage();
      await page.addInitScript(LOAF);
      await page.addInitScript(TRACK);
      const cdp = await context.newCDPSession(page);
      await page.goto(`${WEB}/dev/ink?view=page&theme=light`, { waitUntil: "domcontentloaded" });
      await page.locator(".ink-surface").waitFor({ timeout: 120_000 });
      await cdp.send("Emulation.setCPUThrottlingRate", { rate });
      await page.goto(`${WEB}/dev/ink?view=page&theme=light&strokes=${size}`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => typeof window.__inkMounted === "number", null, { timeout: 120_000 });
      const firstPaint = await page.evaluate(() => window.__inkMounted);
      const payload = await page.evaluate(() => JSON.stringify(window.__ink.elements("page")).length);

      const space = page.locator('[data-block-id="space"]');
      const jumped = await page.evaluate(() => {
        const el = document.querySelector('[data-block-id="space"]');
        window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY + el.offsetHeight / 2 - 450);
        return performance.now();
      });
      const view = await viewComplete(page, jumped);
      const box = await space.boundingBox();
      const y = Math.max(box.y, 0) + 300;
      await page.evaluate(() => {
        window.__commit = null;
        const frame = document.querySelector('[data-ink-frame="page"]');
        window.addEventListener("pointerup", () => {
          const t0 = performance.now();
          const observer = new MutationObserver(() => {
            window.__commit = performance.now() - t0;
            observer.disconnect();
          });
          observer.observe(frame, { childList: true });
        }, { capture: true, once: true });
      });
      const strokeStart = await now(page);
      const strokeFrames = await recordFrames(page, async () => {
        const points = Array.from({ length: 150 }, (_, i) => [box.x + 40 + i * 3, y + Math.sin(i / 6) * 12]);
        await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: points[0][0], y: points[0][1], button: "left", buttons: 1, clickCount: 1, pointerType: "pen", force: 0.4 });
        for (const [x, py] of points.slice(1)) await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y: py, button: "left", buttons: 1, pointerType: "pen", force: 0.45 });
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: points.at(-1)[0], y: points.at(-1)[1], button: "left", buttons: 0, clickCount: 1, pointerType: "pen", force: 0 });
        await page.waitForFunction(() => window.__commit !== null, null, { timeout: 30_000 });
      });
      const commit = await page.evaluate(() => window.__commit);
      const strokeLoaf = await loafs(page, strokeStart, await now(page));
      const scrollStart = await now(page);
      const scrollFrames = await recordFrames(page, async () => {
        for (let i = 0; i < 24; i += 1) {
          await page.mouse.wheel(0, i < 12 ? 240 : -240);
          await page.waitForTimeout(16);
        }
        await page.waitForTimeout(200);
      });
      const scrollEnd = await now(page);
      const scrollLoaf = await loafs(page, scrollStart, scrollEnd);
      const rendered = await page.evaluate(() => document.querySelectorAll('[data-ink-frame="page"] [data-ink-id]').length);
      const afterScroll = await viewComplete(page, scrollEnd);
      await page.waitForTimeout(rate > 1 ? 8000 : 3000);
      const heap = rate === 1 ? (await heapMB(cdp)) - baseHeap : NaN;
      // What the shared path cache holds: its paths and their text, and the heap once it is emptied.
      let cache = null;
      if (rate === 1) {
        cache = await page.evaluate(() => {
          const paths = window.__ink.paths();
          return { paths: paths.paths, chars: paths.chars, limit: paths.limit };
        });
        await page.evaluate(() => window.__ink.paths().drop());
        cache.heldMB = heap - ((await heapMB(cdp)) - baseHeap);
      }
      rows.push({ size, rate, firstPaint, view, afterScroll, strokeP50: pct(strokeFrames, 50), strokeP95: pct(strokeFrames, 95), strokeMax: Math.max(...strokeFrames), commit, scrollP95: pct(scrollFrames, 95), scrollMax: Math.max(...scrollFrames), rendered, payload, heap, cache, strokeLoaf, scrollLoaf });
      const r = rows.at(-1);
      console.log(
        `${String(size).padStart(5)} strokes, cpu ${rate}x: first paint ${ms(r.firstPaint)} ms · view complete ${ms(r.view.ms)} ms (${r.view.count} strokes), after scrolling ${ms(r.afterScroll.ms)} ms · drawing frames p50 ${ms(r.strokeP50)} p95 ${ms(r.strokeP95)} max ${ms(r.strokeMax)} ms · pen-up to stroke ${ms(r.commit)} ms · long frames drawing ${describe(r.strokeLoaf)} · scroll p95 ${ms(r.scrollP95)} max ${ms(r.scrollMax)} ms, long frames ${describe(r.scrollLoaf)} · ${r.rendered} paths in the DOM · payload ${(r.payload / 1024).toFixed(0)} KB${Number.isNaN(r.heap) ? "" : ` · heap +${r.heap.toFixed(1)} MB`}${r.cache ? ` (path cache: ${r.cache.paths} paths of ${r.cache.limit}, ${(r.cache.chars / 1e6).toFixed(1)} M characters, ${r.cache.heldMB.toFixed(1)} MB of the heap)` : ""}`,
      );
      await context.close();
    }
  }
} finally {
  await browser.close();
}
