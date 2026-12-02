/**
 * Context: old `?view=` links land on the five tabs, removing a person can be undone, Repos adds and marks
 * repositories, and the graph fills the workspace and a phone can switch between list and canvas. 1440 and 390.
 * Run: node apps/hub-web/e2e/context-ui.mjs
 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";

const API = process.env.HUB_API ?? "http://127.0.0.1:4000";
const WEB = process.env.HUB_WEB ?? "http://127.0.0.1:3000";
const SHOTS = process.env.SHOTS ?? "/tmp/context-ui";

function cookieHeader(setCookie) {
  const list = Array.isArray(setCookie) ? setCookie : [setCookie ?? ""];
  const pair = list.join(",").match(/ensemble_session=([^;]+)/);
  if (!pair) throw new Error(`no session: ${list.join(" | ")}`);
  return pair[1];
}

async function authed(session, path, init = {}) {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      cookie: `ensemble_session=${session}`,
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok) throw new Error(`${init.method ?? "GET"} ${path} ${response.status}: ${await response.text()}`);
  return response;
}

async function main() {
  await mkdir(SHOTS, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
    headless: true,
    args: ["--no-sandbox"],
  });
  const stamp = Date.now().toString(36);
  const signup = await fetch(`${API}/api/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `context-${stamp}@ensemble.test`, password: "widget-pass-1", name: "Context" }),
  });
  if (!signup.ok) throw new Error(await signup.text());
  const session = cookieHeader(typeof signup.headers.getSetCookie === "function" ? signup.headers.getSetCookie() : signup.headers.get("set-cookie"));
  await authed(session, "/api/onboarding", { method: "POST", body: JSON.stringify({ role: "engineer", templateId: "branch-desk" }) });
  await authed(session, "/api/people", { method: "POST", body: JSON.stringify({ name: "Ada Lovelace", email: `ada-${stamp}@example.test` }) });
  await authed(session, "/api/people", { method: "POST", body: JSON.stringify({ name: "Grace Hopper" }) });
  const repo = await (await authed(session, "/api/repos", { method: "POST", body: JSON.stringify({ fullName: "ada/analytical-engine" }) })).json();
  const repoId = repo.repo?.id ?? repo.id;

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  await page.context().addCookies([{ name: "ensemble_session", value: session, url: WEB }]);

  // Every old view lands on Context itself, keeping the tab a link names.
  for (const view of ["board", "grid", "list", "graph", "desk", "widgets"]) {
    await page.goto(`${WEB}/context?view=${view}`, { waitUntil: "networkidle" });
    await page.locator("[data-context-lens]").waitFor();
    assert.equal(new URL(page.url()).search, "", `?view=${view} left ${page.url()}`);
    assert.equal(await page.locator("[data-context-view], [data-lane]").count(), 0, `?view=${view} opened the old surface`);
  }
  await page.goto(`${WEB}/context?view=board&tab=people`, { waitUntil: "networkidle" });
  assert.equal(new URL(page.url()).search, "?tab=people");

  // Exactly the five tabs.
  await page.goto(`${WEB}/context`, { waitUntil: "networkidle" });
  const tabs = await page.getByRole("tablist", { name: "Context sections" }).getByRole("tab").allTextContents();
  assert.deepEqual(tabs.map((tab) => tab.trim()), ["Overview", "People", "Projects", "Repos", "Graph"]);
  await page.screenshot({ path: `${SHOTS}/context-overview-1440.png` });

  // Removing a person is in a named menu, and the toast's Undo brings them back.
  await page.goto(`${WEB}/context?tab=people`, { waitUntil: "networkidle" });
  await page.locator("[data-person-card]", { hasText: "Grace Hopper" }).waitFor();
  await page.getByRole("button", { name: "Actions for Grace Hopper" }).click();
  await page.getByRole("menuitem", { name: "Remove person" }).or(page.getByRole("button", { name: "Remove person" })).first().click();
  await page.locator("[data-person-card]", { hasText: "Grace Hopper" }).waitFor({ state: "detached" });
  await page.screenshot({ path: `${SHOTS}/context-person-removed.png` });
  await page.locator("[role=status]").getByRole("button", { name: "Undo" }).click();
  await page.locator("[data-person-card]", { hasText: "Grace Hopper" }).waitFor();

  // A link's people show as a chip that clears.
  await page.goto(`${WEB}/context?tab=people&who=${encodeURIComponent("ada lovelace")}`, { waitUntil: "networkidle" });
  await page.locator("[data-context-filter]", { hasText: "Ada Lovelace" }).waitFor();
  assert.equal(await page.locator("[data-person-card]").count(), 1);
  await page.locator("[data-context-filter] button").click();
  await page.waitForURL((url) => !url.searchParams.has("who"));
  await page.locator("[data-person-card]", { hasText: "Grace Hopper" }).waitFor();

  // Repos leads its tab, marks a linked repository and adds one by owner/name.
  await page.goto(`${WEB}/context?tab=repos${repoId ? `&repo=${repoId}` : ""}`, { waitUntil: "networkidle" });
  const first = page.locator('[data-lens-panel="repos"] .tile').first();
  await first.getByText("Repos", { exact: true }).waitFor();
  if (repoId) await page.locator(".lrow.is-selected", { hasText: "ada/analytical-engine" }).waitFor();
  await page.getByRole("button", { name: "Add to Repos" }).click();
  await page.getByPlaceholder("owner/name").fill("https://github.com/ada/notes.git");
  await page.locator("[role=dialog] button.btn-primary").click();
  await page.locator('[data-lens-panel="repos"]').getByText("ada/notes").waitFor();
  await page.screenshot({ path: `${SHOTS}/context-repos-1440.png` });

  // The canvas fills the desktop work area. A phone starts with a list and can switch to the canvas.
  await page.goto(`${WEB}/context?tab=graph`, { waitUntil: "networkidle" });
  await page.locator('[data-lens-panel="graph"]').waitFor();
  assert.equal(await page.getByPlaceholder("Find people or work…").count(), 0, "no phone list at 1440");
  const canvas = page.locator('canvas[aria-label="Context graph"]');
  await canvas.waitFor();
  const bounds = await canvas.boundingBox();
  const workspace = await page.locator("#main-content").boundingBox();
  assert.ok(bounds && workspace && bounds.width >= workspace.width - 3 && bounds.height > workspace.height * 0.75, "the graph fills the available workspace");
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: "dark", isMobile: true, hasTouch: true });
  await phone.context().addCookies([{ name: "ensemble_session", value: session, url: WEB }]);
  await phone.goto(`${WEB}/context?tab=graph`, { waitUntil: "networkidle" });
  await phone.getByPlaceholder("Find people or work…").waitFor();
  await phone.screenshot({ path: `${SHOTS}/context-graph-390.png` });
  await phone.getByRole("button", { name: "Show graph", exact: true }).tap();
  await phone.locator('canvas[aria-label="Context graph"]').waitFor();
  await phone.getByRole("button", { name: "Show list", exact: true }).tap();
  await phone.getByRole("textbox", { name: "Search graph" }).waitFor();
  await phone.goto(`${WEB}/context?tab=people`, { waitUntil: "networkidle" });
  await phone.getByRole("button", { name: "Actions for Ada Lovelace" }).waitFor();
  const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `People overflows by ${overflow}px at 390`);
  await phone.screenshot({ path: `${SHOTS}/context-people-390.png`, fullPage: true });

  await browser.close();
  console.log(`Context checks passed. Screenshots in ${SHOTS}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
