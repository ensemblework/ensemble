/**
 * Backgrounds behind ink (docs/stylus-drawing-build.md, "Backgrounds") in the real Hub:
 * - every pattern draws under a page's text and writing space, light and dark; ruled papers keep paragraphs on the rules;
 * - the page menu's picker sets one, and another open tab of the page shows it without reloading;
 * - task pages, project pages and meeting notes take one too;
 * - a whiteboard draws the pattern under a transparent canvas and moves it as the board pans;
 * - a diagram draws custom patterns and React Flow's own, and keeps its snap dots with none.
 * Screenshots in light and dark, desktop and touch, go to SHOTS.
 *
 *   HUB_API=… HUB_WEB=… SHOTS=… ENABLE_DRAWINGS="<command taking an email>" node apps/hub-web/e2e/backgrounds.mjs
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const API = process.env.HUB_API ?? "http://127.0.0.1:4000";
const WEB = process.env.HUB_WEB ?? "http://127.0.0.1:3000";
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const SHOTS = process.env.SHOTS ?? "/tmp/backgrounds-shots";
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

const email = `backgrounds-${Date.now().toString(36)}@ensemble.test`;
const signup = await fetch(`${API}/api/auth/signup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "backgrounds-pass-1", name: "Mira Chen" }) });
if (!signup.ok) throw new Error(await signup.text());
const session = sessionOf(signup);
assert.equal((await call(session, "/api/onboarding", "POST", { role: "engineer", templateId: "branch-desk" })).status, 200);
assert.equal((await call(session, "/api/preferences/ui.onboarding-tour", "PUT", { value: { v: 1, status: "completed", step: "finish", updatedAt: Date.now() } })).status, 200);
if (process.env.ENABLE_DRAWINGS) execFileSync("bash", ["-c", `${process.env.ENABLE_DRAWINGS} ${email}`], { stdio: "inherit" });
const paper = async (kind, id, background) => {
  const set = await call(session, `/api/drawings/${kind}/${id}`, "PATCH", { background });
  assert.equal(set.status, 200, set.text);
};

const text = (value) => [{ type: "text", text: value }];
const created = await call(session, "/api/pages", "POST", { title: "Field notes" });
assert.equal(created.status, 201, created.text);
const pageId = created.body.page.id;
const content = {
  type: "doc",
  content: [
    { type: "paragraph", content: text("Soil samples from the north beds came back low in nitrogen, so the cover crop goes in before the tomatoes.") },
    { type: "paragraph", content: text("Water the seedlings every other morning until the first true leaves show.") },
    { type: "heading", attrs: { level: 2 }, content: text("Next visit") },
    { type: "paragraph", content: text("Bring the pH meter and the spare hose fittings.") },
    { type: "paragraph", attrs: { space: 0.3 } },
    { type: "paragraph", content: text("Room above to sketch the bed layout.") },
  ],
};
assert.equal((await call(session, `/api/pages/${pageId}`, "PUT", { revision: 1, content })).status, 200);

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
async function open({ width = 1440, height = 900, theme = "light", touch = false, path = `/pages/${pageId}`, ready = ".ProseMirror" } = {}) {
  assert.equal((await call(session, "/api/settings", "PATCH", { appearance: { theme } })).status, 200);
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch });
  await context.addCookies([{ name: "ensemble_session", value: session, url: WEB }]);
  await context.route("**/*", (route) => {
    const headers = route.request().headers();
    if (headers["next-router-prefetch"] || headers.purpose === "prefetch") return route.fulfill({ status: 204 });
    return route.continue();
  });
  await context.addInitScript((mode) => localStorage.setItem("ensemble.appearance", JSON.stringify({ theme: mode })), theme);
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(240_000);
  page.setDefaultTimeout(120_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${WEB}${path}`, { waitUntil: "domcontentloaded" });
  const gate = page.getByRole("button", { name: "Continue here", exact: true });
  const shown = await Promise.race([page.locator(ready).first().waitFor().then(() => "ready"), gate.waitFor().then(() => "gate")]);
  if (shown === "gate") {
    await gate.click();
    await page.locator(ready).first().waitFor();
  }
  await page.waitForFunction((mode) => document.documentElement.dataset.theme === mode, theme);
  await page.waitForTimeout(900);
  return { context, page, errors };
}
async function closeView(view) {
  const place = await view.page.evaluate(() => JSON.parse(sessionStorage.getItem("ensemble.active-place") ?? "null")).catch(() => null);
  await view.context.close();
  if (place?.id) await call(session, "/api/auth/places/release", "POST", { id: place.id, seq: 2_147_483_647, surface: "hub" });
}
const shot = (view, name) => view.page.screenshot({ path: join(SHOTS, `${name}.png`) });
/** The page's paper as drawn: the kind on the editor's wrapper and its CSS background. */
const pagePaper = (page) =>
  page.evaluate(() => {
    const wrapper = document.querySelector(".page-ink-surface");
    return { kind: wrapper?.getAttribute("data-paper") ?? null, image: wrapper ? getComputedStyle(wrapper).backgroundImage : "" };
  });
async function until(check, what, timeout = 20_000) {
  const end = Date.now() + timeout;
  for (;;) {
    if (await check()) return;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

// 1. The picker in the page menu sets a background, and a second tab of the page shows it live.
{
  const left = await open({});
  const right = await open({});
  assert.equal((await pagePaper(left.page)).kind, null, "no background to start with");
  await left.page.locator("#main-content").getByRole("button", { name: /More actions for/ }).click();
  await left.page.getByRole("button", { name: /^Background: None/ }).click();
  await left.page.locator('[role="radio"][data-paper-option="graph"]').waitFor();
  await shot(left, "page-menu-picker-light");
  await left.page.locator('[role="radio"][data-paper-option="graph"]').click();
  await until(async () => (await pagePaper(left.page)).kind === "graph", "graph paper on the page");
  assert.match((await pagePaper(left.page)).image, /data:image\/svg\+xml/);
  await until(async () => (await pagePaper(right.page)).kind === "graph", "the other tab shows it live");
  const stored = await call(session, `/api/drawings/page/${pageId}`);
  assert.equal(stored.body.document.background, "graph");
  if (left.errors.length || right.errors.length) throw new Error(`page errors: ${[...left.errors, ...right.errors].join("; ")}`);
  await closeView(left);
  await closeView(right);
}

// 2. Every pattern on a page, light and dark; ruled papers keep paragraphs on their rules.
for (const theme of ["light", "dark"]) {
  const view = await open({ theme, width: 1280, height: 860 });
  for (const kind of ["dots", "dots-small", "grid-small", "grid-large", "graph", "ruled-narrow", "ruled-wide", "cornell", "isometric", "hexagon", "staff", "none"]) {
    await paper("page", pageId, kind);
    await until(async () => (await pagePaper(view.page)).kind === (kind === "none" ? null : kind), `${kind} on the page (${theme})`);
    await view.page.waitForTimeout(150);
    if (kind === "ruled-narrow" || kind === "ruled-wide") {
      // Consecutive paragraphs sit a whole number of line heights apart.
      const gaps = await view.page.evaluate(() => {
        const blocks = [...document.querySelectorAll(".ProseMirror > p")].slice(0, 2).map((node) => node.getBoundingClientRect());
        const lineHeight = parseFloat(getComputedStyle(document.querySelector(".ProseMirror")).lineHeight);
        return { step: (blocks[1].top - blocks[0].top) / lineHeight, lineHeight };
      });
      assert.ok(Math.abs(gaps.step - Math.round(gaps.step)) < 0.02, `${kind}: paragraphs ${gaps.step} lines apart`);
      if (kind === "ruled-wide") assert.ok(gaps.lineHeight >= 31, "wide rules widen the lines");
    }
    if (kind !== "none") await shot(view, `page-${kind}-${theme}`);
  }
  await closeView(view);
}

// 3. Task pages, project pages and meeting notes take a background too.
{
  const project = await call(session, "/api/projects", "POST", { name: "Field trial" });
  const projectId = project.body.project.id;
  assert.equal((await call(session, `/api/projects/${projectId}`, "PATCH", { content: { type: "doc", content: [{ type: "paragraph", content: text("Three sites, two weeks each.") }] } })).status, 200);
  const meeting = await call(session, "/api/meetings/sessions", "POST", { title: "Site review" });
  const meetingId = (meeting.body.session ?? meeting.body).id;
  assert.equal((await call(session, `/api/meetings/sessions/${meetingId}`, "PATCH", { content: { type: "doc", content: [{ type: "paragraph", content: text("Start at the north site on Monday.") }] } })).status, 200);
  const task = await call(session, "/api/tasks", "POST", { title: "Order seed trays", status: "todo" });
  const taskId = task.body.task.id;
  assert.equal((await call(session, `/api/tasks/${taskId}/page`, "PUT", { revision: 0, content: { type: "doc", content: [{ type: "paragraph", content: text("Order seed trays before the frost.") }] } })).status, 200);
  for (const [kind, id, path, pattern] of [
    ["project", projectId, `/projects/${projectId}`, "dots"],
    ["meeting", meetingId, `/meetings?session=${meetingId}`, "ruled-narrow"],
    ["task", taskId, `/tasks/${taskId}`, "cornell"],
  ]) {
    await paper(kind, id, pattern);
    const view = await open({ path, theme: kind === "meeting" ? "dark" : "light" });
    await until(async () => (await pagePaper(view.page)).kind === pattern, `${pattern} on the ${kind}`);
    await shot(view, `${kind}-${pattern}`);
    await closeView(view);
  }
}

// 4. A whiteboard: the pattern under a transparent canvas, moving as the board pans.
{
  const board = (await call(session, "/api/whiteboards", "POST", { title: "Bed layout" })).body.whiteboard;
  await paper("whiteboard", board.id, "isometric");
  for (const theme of ["light", "dark"]) {
    const view = await open({ path: `/whiteboard/${board.id}`, ready: ".excalidraw .excalidraw__canvas.interactive", theme });
    await view.page.locator(".wb-paper .wb-paper-pattern").waitFor();
    const before = await view.page.locator(".wb-paper-pattern").evaluate((node) => getComputedStyle(node).backgroundPosition);
    const box = await view.page.locator(".excalidraw__canvas.interactive").boundingBox();
    await view.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await view.page.mouse.wheel(37, 23);
    await view.page.waitForTimeout(400);
    const after = await view.page.locator(".wb-paper-pattern").evaluate((node) => getComputedStyle(node).backgroundPosition);
    assert.notEqual(after, before, "the pattern moves with the board");
    await shot(view, `whiteboard-isometric-${theme}`);
    if (theme === "light") {
      await view.page.getByRole("button", { name: /^Background: Isometric/ }).click();
      await view.page.locator('[role="radio"][data-paper-option="graph"]').waitFor();
      await shot(view, "whiteboard-picker-light");
      await view.page.locator('[role="radio"][data-paper-option="dots"]').click();
      await until(async () => (await view.page.locator(".wb-paper").getAttribute("data-paper")) === "dots", "dots on the board");
      await shot(view, "whiteboard-dots-light");
      await paper("whiteboard", board.id, "isometric");
    }
    await closeView(view);
  }
}

// 5. A diagram: custom patterns, React Flow's own, and the snap dots with none.
{
  const diagram = (await call(session, "/api/diagrams", "POST", { source: 'node a "Seed trays"\nnode b "North beds"\na -> b\n' })).body.diagram;
  await paper("diagram", diagram.id, "hexagon");
  for (const theme of ["light", "dark"]) {
    const view = await open({ path: `/diagrams/${diagram.id}`, ready: ".react-flow__node", theme });
    await view.page.locator(".diagram-paper[data-paper='hexagon']").waitFor();
    await shot(view, `diagram-hexagon-${theme}`);
    await closeView(view);
  }
  await paper("diagram", diagram.id, "grid-large");
  const view = await open({ path: `/diagrams/${diagram.id}`, ready: ".react-flow__node" });
  await view.page.locator(".react-flow__background-pattern.lines").waitFor({ state: "attached" });
  await view.page.locator(".dg-topbar").getByRole("button", { name: "More actions", exact: true }).click();
  await view.page.getByRole("menuitem", { name: /Background: Large grid/ }).click();
  await view.page.locator('[role="radio"][data-paper-option="staff"]').waitFor();
  await shot(view, "diagram-more-picker-light");
  await view.page.locator('[role="radio"][data-paper-option="none"]').click();
  await view.page.locator(".react-flow__background-pattern.dots").waitFor({ state: "attached" });
  assert.equal(await view.page.locator(".diagram-paper").count(), 0);
  await closeView(view);
}

// 6. Touch: an iPad-sized page in the dark with Cornell.
{
  await paper("page", pageId, "cornell");
  const view = await open({ width: 820, height: 1180, touch: true, theme: "dark" });
  await until(async () => (await pagePaper(view.page)).kind === "cornell", "Cornell on the touch screen");
  await shot(view, "touch-page-cornell-dark");
  await closeView(view);
}

await browser.close();
console.log(`backgrounds e2e passed; screenshots in ${SHOTS}`);
