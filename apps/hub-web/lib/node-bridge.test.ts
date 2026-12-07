import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  HUB_RESERVED_PARAMS,
  OPEN_EXACT,
  OPEN_EXCLUDED,
  OPEN_RECORDS,
  addressedPath,
  frameSrc,
  guestOrigin,
  guestPathFor,
  hostMessage,
  hubAddressFor,
  hubPath,
  hubPathFor,
  isNodesPath,
  openTarget,
  nodePath,
  nodesTitle,
  readGuestMessage,
  standaloneUrl,
  themeMode,
} from "./node-bridge";

const NODE = "https://node.ensemblework.com";
const HUB = "https://app.ensemblework.com";
const frame = { name: "frame" };
const from = (data: unknown, origin = NODE, source: unknown = frame) => readGuestMessage({ origin, data, source }, { origin: NODE, source: frame });
const guest = (type: string, payload: Record<string, unknown> = {}) => ({ source: "ensemble-node", v: 1, type, ...payload });

test("the guest origin is one exact http(s) origin from the API", () => {
  assert.equal(guestOrigin("https://node.ensemblework.com"), NODE);
  assert.equal(guestOrigin("https://node.ensemblework.com/"), NODE);
  assert.equal(guestOrigin("http://localhost:3300"), "http://localhost:3300");
  for (const bad of [null, undefined, "", "node.ensemblework.com", "javascript:alert(1)", "https://node.ensemblework.com/chat", "https://a:b@node.ensemblework.com", "https://node.ensemblework.com/?x=1"]) {
    assert.equal(guestOrigin(bad), null, String(bad));
  }
});

test("messages count only from Node's exact origin and frame, in contract v1's shape", () => {
  assert.deepEqual(from(guest("hello", { path: "/r/abc" })), { type: "hello", path: "/r/abc" });
  assert.equal(from(guest("hello", { path: "/r/abc" }), "https://node.ensemblework.com.evil.test"), null);
  assert.equal(from(guest("hello", { path: "/r/abc" }), "http://node.ensemblework.com"), null);
  assert.equal(from(guest("hello", { path: "/r/abc" }), NODE, { name: "another window" }), null);
  assert.equal(from({ ...guest("hello", { path: "/" }), v: 2 }), null);
  assert.equal(from({ ...guest("hello", { path: "/" }), source: "ensemble-hub" }), null);
  for (const junk of [null, "hello", 1, [], {}, guest("unknown"), guest("hello"), guest("hello", { path: "//evil.test/x" }), guest("navigated", { path: "https://evil.test/" })]) {
    assert.equal(from(junk), null, JSON.stringify(junk));
  }
  assert.deepEqual(from(guest("navigated", { path: "/r/abc?tab=crew&embed=ensemble", title: "Atlas" })), { type: "navigated", path: "/r/abc?tab=crew", title: "Atlas" });
  assert.deepEqual(from(guest("navigated", { path: "/chat", title: 4 })), { type: "navigated", path: "/chat" });
  assert.deepEqual(from(guest("open", { path: "/files/abc" })), { type: "open", path: "/files/abc" });
  assert.deepEqual(from(guest("attention", { needsYou: 2, working: 1, unread: 0 })), { type: "attention", needsYou: 2, working: 1, unread: 0 });
  assert.equal(from(guest("attention", { needsYou: -1, working: 1, unread: 0 })), null);
  assert.equal(from(guest("attention", { needsYou: "2", working: 1, unread: 0 })), null);
  assert.deepEqual(from(guest("signed-out")), { type: "signed-out" });
  assert.deepEqual(from(guest("zoom", { change: "in" })), { type: "zoom", change: "in" });
  assert.deepEqual(from(guest("zoom", { change: "reset" })), { type: "zoom", change: "reset" });
  for (const change of ["150", 150, "current", null]) assert.equal(from(guest("zoom", { change })), null, String(change));
});

test("open: signed-in pages in this tab, other Hub pages in a new tab, sign-in and consent nowhere", () => {
  for (const [path, expected] of [
    ["/files/abc", "/files/abc"],
    ["/tasks/x?openSpace=y", "/tasks/x?openSpace=y"],
    ["/settings?tab=connections#devices", "/settings?tab=connections#devices"],
    ["/today", "/today"],
    ["/morning-brief", "/morning-brief"],
    ["/pages/p1", "/pages/p1"],
    ["/board?board=b1", "/board?board=b1"],
    // Ensemble's home is Today; a link to the Nodes tab moves the frame itself.
    ["/", "/today"],
    ["/nodes/r/abc", "/nodes/r/abc"],
  ] as const) {
    assert.deepEqual(openTarget(path, HUB), { in: "hub", path: expected }, path);
    assert.equal(hubPath(path, HUB), expected, path);
  }
  // Any other page of the Hub opens in a new tab, so a click is never a dead one.
  for (const page of ["/p/abcdefghijklmnopqrstuvwxyz", "/shared/item-1", "/start", "/welcome", "/spaces/new", "/lost", "/unavailable", "/missing", "/no-such-page", "/files/abc/more"]) {
    assert.deepEqual(openTarget(page, HUB), { in: "new-tab", url: `${HUB}${page}` }, page);
    assert.equal(hubPath(page, HUB), null, page);
  }
  // Sign-in, sign-up, recovery, device approval and consent are never Node's to open.
  for (const refused of ["/login?next=/today", "/signup", "/forgot", "/reset", "/verify", "/link?code=ABCD-EFGH", "/oauth?request=x", "/oauth/consent"]) {
    assert.equal(openTarget(refused, HUB), null, refused);
  }
  for (const bad of ["//evil.test/files/abc", "https://evil.test/today", "javascript:alert(1)", "files/abc", "/\\evil.test", "/today\n", "", 7, null]) {
    assert.equal(openTarget(bad, HUB), null, String(bad));
  }
});

/** Every page of the `(hub)` route group, as a route: `/files/[id]` for one record, `/nodes/[...path]` for a catch-all. */
function hubPages(dir: string, base = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory()) return entry.name === "page.tsx" ? [base || "/"] : [];
    const part = entry.name.startsWith("(") ? "" : `/${entry.name}`;
    return hubPages(join(dir, entry.name), `${base}${part}`);
  });
}

test("every (hub) page is either opened in this tab or deliberately not; a new one fails here until it is one of them", () => {
  const hub = join(import.meta.dirname, "../app/(hub)");
  const pages = hubPages(hub);
  assert.ok(pages.includes("/today") && pages.includes("/files/[id]") && pages.includes("/nodes/[...path]"), pages.join(" "));
  for (const route of pages) {
    const record = /^(.*\/)\[[a-z]+\]$/i.exec(route)?.[1];
    const placed = OPEN_EXACT.has(route) || (record !== undefined && OPEN_RECORDS.includes(record)) || OPEN_EXCLUDED.has(route);
    assert.ok(placed, `${route}: add it to OPEN_EXACT or OPEN_RECORDS (lib/node-bridge.ts), or to OPEN_EXCLUDED`);
  }
  // And nothing listed is gone.
  for (const route of [...OPEN_EXACT, ...OPEN_EXCLUDED]) assert.ok(pages.includes(route), `${route} is not a (hub) page`);
  for (const prefix of OPEN_RECORDS) assert.ok(pages.some((route) => route.startsWith(prefix) && /^\[[a-z]+\]$/i.test(route.slice(prefix.length))), prefix);
});

test("Hub addresses under /nodes and Node pages map both ways; a deep link frames its page", () => {
  assert.equal(isNodesPath("/nodes"), true);
  assert.equal(isNodesPath("/nodes/r/abc"), true);
  assert.equal(isNodesPath("/nodesx"), false);
  assert.equal(isNodesPath("/today"), false);
  assert.equal(guestPathFor("/nodes"), "/chat");
  assert.equal(guestPathFor("/nodes/r/abc", "?tab=crew", "#m1"), "/r/abc?tab=crew#m1");
  assert.equal(guestPathFor("/today"), null);
  // A fresh load of /nodes/r/abc frames GUEST/r/abc?embed=ensemble, with the Hub's mode for Node's first paint.
  assert.equal(frameSrc(NODE, guestPathFor("/nodes/r/abc")!, "dark"), `${NODE}/r/abc?embed=ensemble&theme=dark`);
  assert.equal(frameSrc(NODE, guestPathFor("/nodes")!, "light"), `${NODE}/chat?embed=ensemble&theme=light`);
  assert.equal(frameSrc(NODE, guestPathFor("/nodes/r/abc", "?embed=other&tab=crew&theme=light", "#m1")!, "dark"), `${NODE}/r/abc?tab=crew&embed=ensemble&theme=dark#m1`);
  assert.equal(frameSrc(NODE, "//evil.test/x", "dark"), `${NODE}/chat?embed=ensemble&theme=dark`);
  assert.equal(hubPathFor("/r/abc?theme=dark&embed=ensemble"), "/nodes/r/abc");
  // The Hub's own keys never come from Node's address, nor go to it.
  assert.deepEqual([...HUB_RESERVED_PARAMS], ["openSpace", "peek", "kind", "match"]);
  assert.equal(hubPathFor("/r/abc?openSpace=s2&peek=t1&kind=page&match=x&tab=crew"), "/nodes/r/abc?tab=crew");
  assert.equal(guestPathFor("/nodes/r/abc", "?peek=t1&tab=crew"), "/r/abc?tab=crew");
  assert.equal(addressedPath("/r/abc?openSpace=x&tab=crew&embed=ensemble#m-1"), "/r/abc?tab=crew#m-1");
  assert.equal(addressedPath("/"), "/chat");
  assert.equal(hubAddressFor("/r/xyz?openSpace=evil#m-2", "?peek=t1&kind=task&openSpace=mine&tab=old"), "/nodes/r/xyz?openSpace=mine&peek=t1&kind=task#m-2", "a peek open over the tab stays; Node's keys never become the Hub's");
  assert.equal(standaloneUrl(NODE, "/settings?embed=ensemble"), `${NODE}/settings`);
  assert.equal(hubPathFor("/r/abc"), "/nodes/r/abc");
  assert.equal(hubPathFor("/chat"), "/nodes");
  assert.equal(hubPathFor("/"), "/nodes");
  assert.equal(hubPathFor("/r/abc?tab=crew&embed=ensemble#m1"), "/nodes/r/abc?tab=crew#m1");
  assert.equal(nodePath("/r/abc?embed=ensemble"), "/r/abc");
});

test("the envelope, the title and the theme", () => {
  assert.deepEqual(hostMessage({ type: "init", mode: "light" }), { source: "ensemble-hub", v: 1, type: "init", mode: "light" });
  assert.deepEqual(hostMessage({ type: "visible", visible: false }), { source: "ensemble-hub", v: 1, type: "visible", visible: false });
  assert.equal(nodesTitle("Atlas"), "Atlas · Nodes");
  assert.equal(nodesTitle("  "), "Nodes");
  assert.equal(nodesTitle(undefined), "Nodes");
  assert.equal(themeMode({ dataset: { theme: "light" } }), "light");
  assert.equal(themeMode({ dataset: { theme: "dark" } }), "dark");
  assert.equal(themeMode({ dataset: {} }), "dark");
});

test("shared Node surfaces have one canonical Hub address and keep their deep links", () => {
  for (const [guest, hub] of [
    ["/settings", "/settings?tab=nodes"],
    ["/settings#appearance", "/settings?tab=nodes#appearance"],
    ["/settings#computers", "/settings?tab=nodes#computers"],
    ["/routines#routine-abc", "/routines#routine-abc"],
    ["/routines?routine=morning-brief", "/routines?routine=morning-brief"],
  ]) {
    assert.equal(hubPathFor(guest!), hub);
    const url = new URL(hub!, HUB);
    assert.equal(guestPathFor(url.pathname, url.search, url.hash), guest);
    assert.equal(addressedPath(guest!), guest);
  }
  assert.equal(guestPathFor("/settings", "?tab=account"), null);
  assert.deepEqual(from(guest("assistant-conversation", { id: "conv-123" })), { type: "assistant-conversation", id: "conv-123" });
  assert.equal(from(guest("assistant-conversation", { id: "/settings" })), null);
});
