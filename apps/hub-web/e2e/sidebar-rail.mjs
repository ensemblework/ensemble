/**
 * Full, collapsed and phone navigation keep every destination reachable in short windows.
 * Run against a running Hub: node apps/hub-web/e2e/sidebar-rail.mjs
 * HUB_FIXTURE optionally reuses a temporary API fixture JSON containing its session cookie.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const API = process.env.HUB_API ?? "http://127.0.0.1:4000";
const WEB = process.env.HUB_WEB ?? "http://127.0.0.1:3000";
const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CHROME = process.env.CHROME ?? (existsSync(MAC_CHROME) ? MAC_CHROME : "/usr/bin/google-chrome");
const EVIDENCE = process.env.HUB_SIDEBAR_EVIDENCE;

function sessionValue(cookie) {
  const match = cookie.match(/ensemble_session=([^;]+)/);
  assert.ok(match, "session cookie");
  return match[1];
}

async function session() {
  if (process.env.HUB_FIXTURE) return sessionValue(JSON.parse(readFileSync(process.env.HUB_FIXTURE, "utf8")).cookie);
  const signup = await fetch(`${API}/api/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `rail-${Date.now().toString(36)}@ensemble.test`, password: "rail-pass-1", name: "Rail" }),
  });
  assert.ok(signup.ok, await signup.text());
  const value = sessionValue(signup.headers.getSetCookie().join(","));
  const onboard = await fetch(`${API}/api/onboarding`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `ensemble_session=${value}` },
    body: JSON.stringify({ role: "engineer", templateId: "branch-desk" }),
  });
  assert.ok(onboard.ok, await onboard.text());
  return value;
}

const cookie = await session();
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
if (EVIDENCE) mkdirSync(EVIDENCE, { recursive: true });

async function open(page) {
  // Sidebar checks do not need the development loop to compile every other page.
  await page.route("**/*", route => route.request().headers()["next-router-prefetch"] === "1" ? route.abort() : route.continue());
  await page.context().addCookies([{ name: "ensemble_session", value: cookie, url: WEB }]);
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === "/api/shell" && response.ok(), { timeout: 90_000 }),
    page.goto(`${WEB}/today`, { waitUntil: "domcontentloaded", timeout: 90_000 }),
  ]);
  await page.locator(".shelf-sidebar").first().waitFor({ state: "attached" });
}

async function pinEveryTool(page, sidebar) {
  await sidebar.getByRole("button", { name: "All tools", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "All tools", exact: true });
  await dialog.waitFor();
  const tools = await dialog.getByRole("link").evaluateAll(links => links.map(link => ({ href: link.getAttribute("href"), title: link.getAttribute("title") })));
  assert.ok(tools.length >= 10, "engineer fixture offers many tools");
  // Exercise the real popover's scroll and icon sizing, including its last destination.
  for (const link of await dialog.getByRole("link").all()) {
    await link.focus();
    assert.equal(await link.evaluate(node => {
      const r = node.getBoundingClientRect();
      const panel = node.closest("[data-popover]").getBoundingClientRect();
      const icon = node.querySelector("svg").getBoundingClientRect();
      return r.top >= panel.top - 1 && r.bottom <= panel.bottom + 1 && icon.width === 16 && icon.height === 16;
    }), true, "All tools link and icon stay fully visible when focused");
  }
  await page.keyboard.press("Escape");
  assert.equal(await sidebar.getByRole("button", { name: "All tools", exact: true }).evaluate(node => node === document.activeElement), true, "Escape restores the trigger");
  await page.evaluate(async pins => {
    const shell = await fetch("/api/shell").then(response => response.json());
    const key = `ensemble.shelf.pins.${shell.user.id}`;
    localStorage.setItem(key, JSON.stringify(pins));
    window.dispatchEvent(new StorageEvent("storage", { key }));
  }, tools.map(tool => tool.href));
  await page.waitForFunction(count => [...document.querySelectorAll(".shelf-sidebar")].some(sidebar => sidebar.querySelectorAll(".shelf-pins .nav-link").length === count), tools.length);
  for (const tool of tools) assert.ok(tool.title, `hover label for ${tool.href}`);
  return tools;
}

async function checkSidebar(page, sidebar, name, mobile = false) {
  const scroll = sidebar.locator(".shelf-scroll");
  const fixed = async () => sidebar.evaluate(node => [
    node.querySelector(".shelf-brand"), node.querySelector(".shelf-all"), node.querySelector(".shelf-foot"), node.querySelector(".sidebar-expand"),
  ].filter(element => element && element.getBoundingClientRect().height > 0).map(element => {
    const r = element.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom };
  }));
  const before = await fixed();
  const height = page.viewportSize().height;
  assert.ok(before.every(box => box.top >= 0 && box.bottom <= height), `${name}: fixed controls fit the viewport`);
  assert.ok(await scroll.evaluate(node => node.clientHeight >= 44), `${name}: scroll region has usable height`);
  for (const control of await scroll.locator(".nav-link").all()) {
    await control.focus();
    await control.scrollIntoViewIfNeeded();
    const result = await control.evaluate(node => {
      const r = node.getBoundingClientRect();
      const viewport = node.closest(".shelf-scroll").getBoundingClientRect();
      const icon = node.querySelector(":scope > svg");
      const i = icon?.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return {
        height: r.height,
        visible: r.top >= viewport.top - 1 && r.bottom <= viewport.bottom + 1 && r.left >= viewport.left && r.right <= viewport.right,
        icon: !i || (i.width === Number(icon.getAttribute("width")) && i.height === Number(icon.getAttribute("height")) && i.left >= r.left && i.right <= r.right && i.top >= r.top && i.bottom <= r.bottom),
        hit: node.contains(hit),
        title: node.title,
      };
    });
    assert.ok(result.height >= (mobile ? 44 : 34), `${name}: rows do not shrink: ${JSON.stringify(result)}`);
    assert.ok(result.visible && result.icon && result.hit && result.title, `${name}: destination and icon are reachable: ${JSON.stringify(result)}`);
  }
  assert.deepEqual(await fixed(), before, `${name}: scrolling keeps the brand and footer fixed`);
  assert.equal(await scroll.evaluate(node => node.scrollWidth <= node.clientWidth), true, `${name}: no horizontal overflow`);
  assert.equal(await sidebar.getByRole("link", { name: "Today", exact: true }).getAttribute("aria-current"), "page");
  if (await scroll.evaluate(node => node.scrollHeight > node.clientHeight)) {
    await scroll.evaluate(node => { node.scrollTop = 0; });
    if (mobile) {
      const box = await scroll.boundingBox();
      const cdp = await page.context().newCDPSession(page);
      const x = box.x + box.width / 2;
      const start = box.y + box.height - 12;
      const end = box.y + 12;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: start }] });
      for (let step = 1; step <= 8; step++) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: start + (end - start) * step / 8 }] });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await cdp.detach();
    } else {
      await scroll.hover();
      await page.mouse.wheel(0, 600);
    }
    await page.waitForFunction(selector => document.querySelector(selector).scrollTop > 0, mobile ? ".sidebar-mobile .shelf-scroll" : ".main-sidebar-slot .shelf-scroll");
  }
  if (EVIDENCE) await page.screenshot({ path: `${EVIDENCE}/${name}.png` });
  console.log(`sidebar ${name} ok`);
}

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  await open(page);
  const sidebar = page.locator(".main-sidebar-slot .shelf-sidebar");
  const tools = await pinEveryTool(page, sidebar);
  console.log("pinned destinations", tools.map(tool => tool.href));
  for (const [width, height] of [[1440, 900], [1024, 480], [1024, 320], [768, 375]]) {
    await page.setViewportSize({ width, height });
    for (const rail of [false, true]) {
      const toggle = page.getByRole("button", { name: "Toggle sidebar", exact: true });
      if ((await toggle.getAttribute("aria-expanded") === "false") !== rail) await toggle.click();
      await page.waitForFunction(collapsed => (document.documentElement.dataset.sidebar === "rail") === collapsed, rail);
      const sidebarWidth = await sidebar.evaluate(node => node.getBoundingClientRect().width);
      assert.ok(rail ? sidebarWidth === 56 : sidebarWidth >= 184, "collapse changes the sidebar width");
      const labelWidth = await sidebar.locator(".shelf-pins .sidebar-label").first().evaluate(node => node.getBoundingClientRect().width);
      assert.ok(rail ? labelWidth <= 1 : labelWidth > 1, "rail labels stay available to assistive technology while visually hidden");
      await checkSidebar(page, sidebar, `${width}x${height}-${rail ? "rail" : "full"}`);
    }
  }
  // Persisted collapse keeps the same mounted destinations and accessible labels.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(count => document.documentElement.dataset.sidebar === "rail" && document.querySelectorAll(".shelf-pins .nav-link").length === count, tools.length, { timeout: 90_000 }).catch(async error => {
    console.log("reload state", await page.evaluate(() => ({ rail: document.documentElement.dataset.sidebar, pins: [...document.querySelectorAll(".shelf-pins .nav-link")].map(link => link.getAttribute("href")) })));
    throw error;
  });
  await checkSidebar(page, sidebar, "reloaded-rail");
  // The forced rail shares the same selectors; focus must reveal the auto-collapse shelf.
  await page.evaluate(() => { document.documentElement.dataset.sidebarAuto = "true"; });
  await sidebar.getByRole("link", { name: "Today", exact: true }).focus();
  await page.waitForFunction(() => document.documentElement.dataset.sidebarHover === "true");
  await checkSidebar(page, sidebar, "auto-revealed");
  await context.close();

  const phone = await browser.newContext({ viewport: { width: 390, height: 600 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  const mobile = await phone.newPage();
  await open(mobile);
  for (const [width, height] of [[390, 600], [320, 480], [667, 320]]) {
    await mobile.setViewportSize({ width, height });
    await mobile.getByRole("button", { name: "Toggle sidebar", exact: true }).tap();
    const navigation = mobile.getByRole("dialog", { name: "Navigation", exact: true });
    await navigation.waitFor();
    const shelf = navigation.locator(".shelf-sidebar");
    await pinEveryTool(mobile, shelf);
    await checkSidebar(mobile, shelf, `${width}x${height}-phone`, true);
    await shelf.getByRole("button", { name: "All tools", exact: true }).tap();
    const dialog = mobile.getByRole("dialog", { name: "All tools", exact: true });
    await dialog.getByRole("button", { name: "Edit pins", exact: true }).tap();
    const edit = dialog.getByRole("button", { name: "Unpin Today", exact: true });
    await edit.tap();
    await dialog.getByRole("button", { name: "Pin Today", exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Pin Today", exact: true }).tap();
    await mobile.keyboard.press("Escape");
    await navigation.getByRole("button", { name: "Close menu", exact: true }).tap();
    await navigation.waitFor({ state: "hidden" });
  }
  await mobile.getByRole("button", { name: "Toggle sidebar", exact: true }).tap();
  const destination = mobile.locator(".sidebar-mobile .shelf-pins .nav-link").last();
  const href = await destination.getAttribute("href");
  await destination.tap();
  await mobile.waitForURL(url => url.pathname === href);
  assert.equal(await mobile.getByRole("dialog", { name: "Navigation", exact: true }).count(), 0, "picking a destination closes phone navigation");
  await phone.close();
} finally {
  await browser.close();
}
