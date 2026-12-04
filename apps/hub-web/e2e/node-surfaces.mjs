/**
 * Two local websites and a stateful mock API, never a hosted account or model.
 * Start Hub on :3000 and Node on :3300, both using API :4000 and Node's
 * NEXT_PUBLIC_ENSEMBLE_APP=http://localhost:3000.
 * Run from apps/hub-web: node --import tsx e2e/node-surfaces.mjs
 * CHROME_PATH names Chromium; NODE_SURFACE_SHOTS optionally saves captures.
 * NODE_SURFACE_THEME=light exercises the light appearance (dark by default).
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { Settings } from "@ensemble/shared-types";

const HUB = "http://localhost:3000";
const NODE = "http://localhost:3300";
const THEME = process.env.NODE_SURFACE_THEME ?? "dark";
assert.ok(["light", "dark"].includes(THEME), "NODE_SURFACE_THEME must be light or dark.");
const shots = process.env.NODE_SURFACE_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const user = { id: "mira", name: "Mira Chen", email: "mira@fieldnote.example", profile: { role: "engineer" }, verified: true };
const node = { id: "scout", ownerId: user.id, name: "Scout", slug: "scout", role: "Research", provider: "ensemble", model: "gpt-5-mini", status: "active", charter: "", autonomy: {}, runProfileId: null, templateId: null, avatar: { shape: "orb", color: "#D7B56F", eyes: "dot" } };
const room = { id: "dm", title: "Scout", kind: "dm", members: [{ id: "person", kind: "person", accountId: user.id, handle: "mira", name: user.name, me: true }, { id: "member", kind: "node", accountId: user.id, handle: "scout", node }], lastSeq: 0, readSeq: 0, unread: 0, lastMessageAt: null, pinned: [], invites: [], leadNodeIds: [node.id] };
const modules = "code,runs,skills,metrics,diagrams,plots";
const shell = { user, via: "session", onboardingComplete: true, verificationRequired: false, modules, decisions: 0, attention: 0, needsMe: 0, canUndo: false, canRedo: false, highlights: [], hostCode: false, space: { id: user.id, name: "Fieldnote", primary: true, icon: null } };
const boot = { me: user, nodes: [node], rooms: [room], computers: [], credits: null, invites: [], templates: { nodes: [], crews: [] }, limits: { roomPeople: 10, nodesPerPerson: 3, crewNodes: 24, pins: 25, reactions: [] }, models: { default: "gpt-5-mini", options: [] } };
const baseRoutine = { status: "active", nextRunAt: null, lastRunAt: null, timezone: "Europe/London", cron: "0 9 * * 1-5", instruction: "Summarize what needs my attention", title: "Morning brief" };
let settings = Settings.parse({ timezone: "Europe/London", appearance: { theme: THEME } });
let assistant = [{ ...baseRoutine, id: "brief", builtInKey: "morning-brief", when: "Weekdays at 09:00", lastStatus: null, lastSummary: null, conversationId: null }];
let routines = [{ ...baseRoutine, title: "Check deploy", id: "deploy", nodeId: node.id, roomId: room.id, trigger: "webhook", action: "prompt", template: null, event: null, webhook: { path: "/api/node/hooks/routines/deploy", hasToken: true }, notify: "needed", when: "When its webhook is called", runs: [] }];
const writes = [];
const leases = new Set();
let rejectCreate = false;
const server = createServer(async (request, response) => {
  const origin = request.headers.origin ?? HUB;
  assert.ok([HUB, NODE].includes(origin));
  response.setHeader("access-control-allow-origin", origin);
  response.setHeader("access-control-allow-credentials", "true");
  response.setHeader("access-control-allow-headers", "content-type, accept, x-time-zone, x-ensemble-place, x-ensemble-place-account, x-ensemble-place-surface");
  response.setHeader("access-control-allow-methods", "GET, POST, PATCH, DELETE");
  if (request.method === "OPTIONS") return response.writeHead(204).end();
  const path = new URL(request.url, HUB).pathname;
  let raw = "";
  for await (const chunk of request) raw += chunk;
  const body = raw ? JSON.parse(raw) : {};
  const json = (value, status = 200) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
  if (request.method !== "GET") writes.push({ path, method: request.method, body });
  if (path === "/api/auth/me") return json({ user, via: "session", onboardingComplete: true, modules, verificationRequired: false });
  if (path.startsWith("/api/auth/places")) {
    if (body.surface === "node") leases.add(body.id);
    return json({ allowed: true, places: [] });
  }
  if (path === "/api/shell") return json(shell);
  if (path === "/api/agent/state") return json({ paused: false, calls: [], running: [], waiting: [], queued: [], recent: [] });
  if (path === "/api/preferences") return json({ preferences: [] });
  if (path === "/api/node/shelf") return json({ nodeUrl: NODE, nodes: [node], total: 1, needsYou: 0, working: 0 });
  if (path === "/api/node/bootstrap") return json(boot);
  if (path === "/api/node/activity") return json({ approvals: [], runs: [], turns: [], computers: [], credits: null });
  if (path === "/api/node/sessions") return json({ sessions: [] });
  if (path === "/api/settings") {
    if (request.method === "PATCH") settings = Settings.parse({ ...settings, ...body, node: { ...settings.node, ...body.node } });
    return json({ settings, scope: user.id, connectors: [] });
  }
  if (path === "/api/routines") {
    if (request.method === "POST") {
      if (rejectCreate) { rejectCreate = false; return json({ error: "Choose another routine name" }, 400); }
      const made = { ...baseRoutine, ...body, id: `assistant-${assistant.length}`, cron: body.cadence.cron, when: "Weekdays at 09:00", lastStatus: null, lastSummary: null, conversationId: null };
      assistant.push(made);
      return json({ routine: made }, 201);
    }
    return json({ routines: assistant, enabled: settings.routines.enabled, timezone: settings.timezone });
  }
  if (path === "/api/node/routines") {
    if (request.method === "POST") {
      const made = { ...routines[0], ...body, id: `node-${routines.length}`, when: "Weekdays at 09:00", webhook: null };
      routines.push(made);
      return json({ routine: made }, 201);
    }
    return json({ routines });
  }
  const match = /^\/api\/(node\/)?routines\/([^/]+)(\/run|\/runs)?$/.exec(path);
  if (match) {
    const list = match[1] ? routines : assistant;
    const routine = list.find((item) => item.id === match[2]);
    if (match[3] === "/runs") return json({ runs: [] });
    if (request.method === "PATCH") Object.assign(routine, body);
    if (request.method === "DELETE") {
      if (match[1]) routines = routines.filter((item) => item !== routine);
      else assistant = assistant.filter((item) => item !== routine);
      return response.writeHead(204).end();
    }
    return json({ routine });
  }
  if (path.includes("/messages")) return json({ messages: [] });
  if (path.includes("/preferences/")) return json({ value: null });
  return json({ approvals: [], decisions: [], notifications: [], reminders: [], tasks: [], groups: [], events: [], people: [], connections: [], spaces: [], items: [], watchers: [], devices: [], files: [], evidence: [], versions: [], rows: [], total: 0, unread: 0 });
});
await new Promise((resolve) => server.listen(4000, "localhost", resolve));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox"] });
try {
  for (const width of [1440, 375]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce", colorScheme: THEME });
    await context.addCookies([{ name: "ensemble_session", value: "local-fixture", url: HUB }]);
    await context.addInitScript((theme) => {
      if (location.origin === "http://localhost:3000") localStorage.setItem("ensemble.appearance", JSON.stringify({ theme }));
      window.EventSource = class extends EventTarget { close() {} };
    }, THEME);
    // Keep Next dev from compiling unrelated pages on prefetch.
    await context.route("**/*", (route) => route.request().headers()["next-router-prefetch"] ? route.abort() : route.continue());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error" && !message.text().startsWith("Failed to load resource:")) console.error(message.text()); });
    await page.goto(`${HUB}/settings?tab=nodes`, { waitUntil: "domcontentloaded" });
    const frame = page.frameLocator('iframe[title="Ensemble Node"]');
    await frame.getByRole("heading", { name: "Nodes", exact: true }).waitFor({ timeout: 60_000 }).catch(async (error) => {
      console.error({ errors, url: page.url(), body: (await page.locator("body").innerText()).slice(0, 4000), writes });
      if (shots) await page.screenshot({ path: `${shots}/failure-${width}.png` });
      throw error;
    });
    assert.equal(await page.locator("html").getAttribute("data-theme"), THEME);
    assert.equal(await frame.locator("html").getAttribute("data-theme"), THEME);
    const frameId = await page.locator("iframe").evaluate((element) => { element.dataset.fixtureId = "persistent"; return element.dataset.fixtureId; });
    assert.equal(await frame.getByRole("navigation", { name: "Conversations" }).count(), 0);
    await frame.getByText("Ask before a node opens a new website", { exact: true }).waitFor();
    const fits = await page.locator("iframe").evaluate((element) => {
      const target = document.querySelector("[data-node-surface]").getBoundingClientRect();
      const box = element.getBoundingClientRect();
      return Math.abs(target.left - box.left) < 2 && Math.abs(target.width - box.width) < 2 && box.right <= innerWidth + 1;
    });
    assert.equal(fits, true, "Node settings fit inside the actual main Settings panel");
    if (shots) await page.screenshot({ path: `${shots}/settings-${width}.png` });
    // A real click crosses the Node bridge and keeps the same frame and lease.
    await frame.getByRole("link", { name: /Sessions/ }).click();
    await page.waitForURL(/\/nodes\/sessions/);
    assert.equal(await page.locator("iframe").getAttribute("data-fixture-id"), frameId);
    if (width < 768) await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    await page.getByRole("button", { name: "All tools", exact: true }).click();
    await page.getByRole("link", { name: "Routines", exact: true }).click();
    await frame.getByRole("heading", { name: "Routines", exact: true }).waitFor({ timeout: 120_000 });
    await frame.getByRole("heading", { name: "Morning brief", exact: true }).waitFor();
    await frame.getByRole("heading", { name: "Check deploy", exact: true }).waitFor();
    assert.equal(await frame.getByRole("list", { name: "Routines", exact: true }).count(), 1);
    if (shots) await page.screenshot({ path: `${shots}/routines-${width}.png` });
    const guest = page.frames().find((candidate) => candidate.url().startsWith(NODE));
    await guest.evaluate(() => {
      const link = document.createElement("a");
      link.href = "/routines?routine=brief";
      link.textContent = "Fixture routine link";
      link.style.cssText = "position:fixed;top:8px;right:8px;z-index:9999";
      document.body.append(link);
    });
    await guest.getByRole("link", { name: "Fixture routine link", exact: true }).click();
    await guest.waitForURL(`${NODE}/routines?routine=brief`);
    await guest.waitForFunction(() => document.getElementById("routine-brief")?.classList.contains("border-accent"));
    await guest.getByRole("link", { name: "Fixture routine link", exact: true }).evaluate((element) => element.remove());
    await frame.getByRole("button", { name: "New routine", exact: true }).click();
    const form = frame.getByRole("form", { name: "New routine" });
    await form.getByLabel("Title", { exact: true }).fill(`Weekly review ${width}`);
    await form.getByLabel("Instruction", { exact: true }).fill("Review my board");
    await form.getByLabel("Assigned to").selectOption("scout");
    assert.equal(await form.getByLabel("Title", { exact: true }).inputValue(), `Weekly review ${width}`, "assignment keeps typed work");
    await form.getByRole("group", { name: "When", exact: true }).waitFor();
    await form.getByLabel("Assigned to").selectOption("assistant");
    rejectCreate = true;
    await form.getByRole("button", { name: "Create routine" }).click();
    await form.getByText("Choose another routine name").waitFor();
    await form.getByLabel("Title", { exact: true }).fill(`Board review ${width}`);
    await form.getByRole("button", { name: "Create routine" }).click();
    await frame.getByRole("heading", { name: `Board review ${width}`, exact: true }).waitFor();
    assert.ok(writes.some((write) => write.path === "/api/routines" && write.body.title === `Board review ${width}` && write.body.cadence.cron));
    await frame.getByRole("button", { name: "New routine", exact: true }).click();
    await form.getByLabel("Title", { exact: true }).fill(`Node review ${width}`);
    await form.getByLabel("Instruction", { exact: true }).fill("Check the changed pages");
    await form.getByLabel("Assigned to").selectOption("scout");
    await frame.locator("[data-drawer-panel]").evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
    if (shots) await page.screenshot({ path: `${shots}/assignment-${width}.png` });
    await form.getByRole("button", { name: "Create routine" }).click();
    await frame.getByRole("heading", { name: `Node review ${width}`, exact: true }).waitFor();
    assert.ok(writes.some((write) => write.path === "/api/node/routines" && write.body.nodeId === "scout" && write.body.instruction === "Check the changed pages"));
    // Standalone still has its own global navigation, settings and node-only routines.
    const standalone = await context.newPage();
    await standalone.goto(`${NODE}/routines`);
    await standalone.getByRole("region", { name: "Scout's routines" }).waitFor({ timeout: 120_000 });
    assert.equal(await standalone.getByRole("heading", { name: "Morning brief" }).count(), 0);
    if (width < 768) await standalone.getByRole("button", { name: "Menu", exact: true }).click();
    await standalone.getByRole("button", { name: "Workspace menu", exact: true }).click();
    await standalone.getByRole("link", { name: "Settings", exact: true }).click();
    await standalone.getByRole("heading", { name: "Settings", exact: true }).waitFor();
    await standalone.getByRole("heading", { name: "Credits", exact: true }).waitFor();
    assert.equal(await page.locator("iframe").getAttribute("data-fixture-id"), frameId);
    assert.deepEqual(errors, [], "no client exceptions in the combined app");
    await context.close();
    console.log(`${width}px: settings docking, combined list, assignment, refusal/recovery, both APIs, standalone preserved`);
  }
  assert.equal(leases.size > 0, true);
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
