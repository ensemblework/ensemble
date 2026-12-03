import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  frameSrc,
  guestOrigin,
  guestPathFor,
  HUB_RESERVED_PARAMS,
  OPEN_EXACT,
  addressedPath,
  OPEN_RECORDS,
  hostMessage,
  hubAddressFor,
  hubPath,
  hubPathFor,
  isNodesPath,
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
});

test("open goes only to the Hub's own app routes", () => {
  for (const [path, expected] of [
    ["/files/abc", "/files/abc"],
    ["/tasks/x?openSpace=y", "/tasks/x?openSpace=y"],
    ["/settings?tab=connections#devices", "/settings?tab=connections#devices"],
    ["/today", "/today"],
    ["/pages/p1", "/pages/p1"],
    ["/board", "/board"],
  ] as const) {
    assert.equal(hubPath(path, HUB), expected, path);
  }
  for (const bad of ["//evil.test/files/abc", "https://evil.test/today", "javascript:alert(1)", "files/abc", "/\\evil.test", "/no-such-page", "/files/abc/more", "/today\n", "", 7, null]) {
    assert.equal(hubPath(bad, HUB), null, String(bad));
  }
  // Ensemble's own sign-in, recovery, device approval, consent, public links and setup are not Node's to open.
  for (const outside of ["/", "/login?next=/today", "/signup", "/forgot", "/reset", "/verify", "/link?code=ABCD-EFGH", "/oauth?request=x", "/p/abcdefghijklmnopqrstuvwxyz", "/shared/item-1", "/start", "/welcome", "/spaces/new", "/lost", "/unavailable", "/missing", "/nodes", "/nodes/r/abc"]) {
    assert.equal(hubPath(outside, HUB), null, outside);
  }
});

test("open's pages are all in the signed-in (hub) route group", () => {
  const hub = join(import.meta.dirname, "../app/(hub)");
  for (const route of OPEN_EXACT) assert.ok(existsSync(join(hub, route, "page.tsx")), route);
  for (const prefix of OPEN_RECORDS) {
    const dir = join(hub, prefix);
    assert.ok(readdirSync(dir).some((name) => /^\[[a-z]+\]$/i.test(name) && existsSync(join(dir, name, "page.tsx"))), prefix);
  }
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
