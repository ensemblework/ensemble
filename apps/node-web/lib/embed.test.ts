import assert from "node:assert/strict";
import test from "node:test";
import { ENSEMBLE_LINKS } from "./config";
import { attentionCounts, EMBED_SCRIPT, MAX_COMPOSE, embedAsked, frameAncestors, guestMessage, isEmbedded, isNodeAppPath, originOf, pageTitle, plainClick, readHostMessage, sharedHubPath, SURFACE_COLORS, themeAsked, toHubPath, withoutEmbed, zoomKey } from "./embed";
import { refHref } from "./entity-text";
import { linkTarget } from "./text";

const APP = "https://app.example.test";
const parent = { name: "the Hub's window" };

test("embedded global links open the Hub's shared surfaces without intercepting chats or standalone routes", () => {
  assert.equal(sharedHubPath("/settings#appearance"), "/settings?tab=nodes#appearance");
  assert.equal(sharedHubPath("/computers"), "/settings?tab=nodes#computers");
  assert.equal(sharedHubPath("/routines#routine-a"), "/routines#routine-a");
  assert.equal(sharedHubPath("/r/abc"), null);
  assert.equal(sharedHubPath("//evil.test/settings"), null);
  assert.equal(sharedHubPath("/login"), null);
});

test("shared-surface colours accept only RGB triplets from the actual host, never arbitrary CSS", () => {
  const colors = Object.fromEntries(SURFACE_COLORS.map((key) => [key, "16 40 43"]));
  const message = { source: "ensemble-hub", v: 1, type: "surface-theme", colors };
  const read = (data: unknown) => readHostMessage({ origin: APP, source: parent, data }, { app: APP, parent });
  assert.deepEqual(read(message), message);
  assert.equal(read({ ...message, colors: { ...colors, bg: "url(https://evil.test)" } }), null);
  assert.equal(read({ ...message, colors: { ...colors, accent: "999 0 0" } }), null);
  assert.equal(read({ ...message, colors: { bg: "16 40 43" } }), null);
});

test("init says when the Hub is Ensemble's desktop app, and nothing else counts as that", () => {
  const read = (data: unknown) => readHostMessage({ origin: APP, source: parent, data }, { app: APP, parent });
  const init = { source: "ensemble-hub", v: 1, type: "init", mode: "dark" };
  assert.deepEqual(read({ ...init, sharedSurfaces: true, host: "desktop" }), { ...init, sharedSurfaces: true, host: "desktop" });
  assert.deepEqual(read(init), init, "a browser's Hub says nothing: Node keeps Open in a new window");
  assert.deepEqual(read({ ...init, host: "Desktop" }), init);
  assert.deepEqual(read({ ...init, host: true }), init);
});

test("the embed flag is the Hub's own query and only counts inside a frame", () => {
  assert.equal(embedAsked("?embed=ensemble"), true);
  assert.equal(embedAsked("?a=1&embed=ensemble"), true);
  assert.equal(embedAsked("?embed=other"), false);
  assert.equal(isEmbedded("ensemble", true), true);
  assert.equal(isEmbedded("ensemble", false), false, "a tab opened with the flag but not framed is the standalone site");
  assert.equal(isEmbedded(null, true), false, "framed without the flag (Node framing itself) is not embedded");
  assert.equal(withoutEmbed("?embed=ensemble"), "");
  assert.equal(withoutEmbed("?m=1&embed=ensemble&x=2"), "?m=1&x=2");
  assert.equal(withoutEmbed("?embed=ensemble&theme=dark"), "", "Open in a new window and the Hub's mirror never carry the Hub's parameters");
  assert.equal(withoutEmbed("?settings=1&theme=light&embed=ensemble"), "?settings=1");
  assert.equal(themeAsked("?embed=ensemble&theme=light"), "light");
  assert.equal(themeAsked("?theme=sepia"), null);
  assert.match(EMBED_SCRIPT, /node\.embed/);
  assert.match(EMBED_SCRIPT, /window\.self!==window\.top/);
});

test("guest messages carry the contract's source and version, and counts are whole numbers", () => {
  assert.deepEqual(guestMessage.hello("/chat"), { source: "ensemble-node", v: 1, type: "hello", path: "/chat" });
  assert.deepEqual(guestMessage.navigated("/r/a", "Scout"), { source: "ensemble-node", v: 1, type: "navigated", path: "/r/a", title: "Scout" });
  assert.deepEqual(guestMessage.navigated("/chat"), { source: "ensemble-node", v: 1, type: "navigated", path: "/chat" }, "no empty title");
  assert.deepEqual(guestMessage.open("/files/f1"), { source: "ensemble-node", v: 1, type: "open", path: "/files/f1" });
  assert.deepEqual(guestMessage.attention({ needsYou: 2.7, working: -1, unread: Number.NaN }), { source: "ensemble-node", v: 1, type: "attention", needsYou: 2, working: 0, unread: 0 });
  assert.deepEqual(guestMessage.signedOut(), { source: "ensemble-node", v: 1, type: "signed-out" });
});

test("host messages are read only from the Hub's exact origin and window, in the contract's shapes", () => {
  const from = (data: unknown, origin = APP, source: unknown = parent) => readHostMessage({ origin, source, data }, { app: APP, parent });
  const head = { source: "ensemble-hub", v: 1 };
  assert.deepEqual(from({ ...head, type: "init", mode: "dark" }), { ...head, type: "init", mode: "dark" });
  assert.deepEqual(from({ ...head, type: "theme", mode: "light" }), { ...head, type: "theme", mode: "light" });
  assert.deepEqual(from({ ...head, type: "navigate", path: "/r/a" }), { ...head, type: "navigate", path: "/r/a" });
  assert.deepEqual(from({ ...head, type: "visible", visible: false }), { ...head, type: "visible", visible: false });
  assert.equal(from({ ...head, type: "init", mode: "dark" }, "https://app.example.test.evil.dev"), null, "a look-alike origin");
  assert.equal(from({ ...head, type: "init", mode: "dark" }, "http://app.example.test"), null, "another scheme");
  assert.equal(from({ ...head, type: "init", mode: "dark" }, APP, { name: "another window" }), null, "another window on the Hub's origin");
  assert.equal(from({ ...head, type: "init", mode: "dark" }, APP, null), null);
  assert.equal(from({ ...head, source: "ensemble-node", type: "init", mode: "dark" }), null, "Node's own messages echoed back");
  assert.equal(from({ ...head, v: 2, type: "init", mode: "dark" }), null, "another version");
  assert.equal(from({ ...head, type: "init", mode: "sepia" }), null);
  assert.equal(from({ ...head, type: "visible", visible: "no" }), null);
  assert.equal(from({ ...head, type: "eval", code: "x" }), null);
  assert.deepEqual(from({ ...head, type: "compose", roomId: "room_1-a", text: "About [Plan](ensemble://task/t1): " }), { ...head, type: "compose", roomId: "room_1-a", text: "About [Plan](ensemble://task/t1): " });
  assert.equal(from({ ...head, type: "compose", roomId: "../settings", text: "x" }), null, "a draft names one chat, nothing else");
  assert.equal(from({ ...head, type: "compose", roomId: "r1", text: 5 }), null);
  assert.equal(from({ ...head, type: "compose", roomId: "r1", text: "x".repeat(MAX_COMPOSE + 1) }), null, "no longer than a draft the Hub may start");
  assert.equal(from("init"), null);
  assert.equal(readHostMessage({ origin: APP, source: parent, data: { ...head, type: "init", mode: "dark" } }, { app: "not a url", parent }), null);
});

test("links on the Hub's origin become Hub paths; everything else stays a link", () => {
  assert.equal(toHubPath(`${APP}/files/f1`, APP), "/files/f1");
  assert.equal(toHubPath(`${APP}/tasks/t1?openSpace=s1`, APP), "/tasks/t1?openSpace=s1");
  assert.equal(toHubPath(`${APP}/settings?tab=connections#devices`, APP), "/settings?tab=connections#devices");
  assert.equal(toHubPath(APP, APP), "/");
  assert.equal(toHubPath(`${APP}:8443/files/f1`, APP), null, "another port");
  assert.equal(toHubPath("https://github.com/ensemblework/ensemble/pull/1", APP), null, "third-party links keep their new tab");
  assert.equal(toHubPath("https://ensemblework.com/download", APP), null, "the marketing site is not the Hub");
  assert.equal(toHubPath("/r/room", APP), null, "Node's own paths stay here");
  assert.equal(toHubPath(`${APP}//evil.dev/x`, APP), null, "never a protocol-relative path");
  assert.equal(toHubPath("javascript:alert(1)", APP), null);
  assert.equal(toHubPath(undefined, APP), null);
  assert.equal(toHubPath(`${APP}/files/f1`, "nonsense"), null);
});

test("the Hub may move Node only to Node's own pages", () => {
  for (const path of ["/chat", "/r/abc", "/r/abc#m-1", "/n/node", "/c/card?remote=1", "/new", "/settings#appearance", "/routines", "/sessions", "/connections", "/requests", "/search", "/welcome"]) assert.equal(isNodeAppPath(path), true, path);
  for (const path of ["/", "/login", "/login?next=/chat", "/health", "//evil.dev/chat", "/\\evil.dev", "https://evil.dev/chat", "chat", "/chat\n", 42, null]) assert.equal(isNodeAppPath(path), false, String(path));
});

test("only a plain left click is routed; modifier keys and other buttons keep a new tab", () => {
  const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
  assert.equal(plainClick(click), true);
  assert.equal(plainClick({ ...click, metaKey: true }), false);
  assert.equal(plainClick({ ...click, ctrlKey: true }), false);
  assert.equal(plainClick({ ...click, shiftKey: true }), false);
  assert.equal(plainClick({ ...click, altKey: true }), false);
  assert.equal(plainClick({ ...click, button: 1 }), false);
});

test("only Node and its own Ensemble may frame Node; Ensemble's dev server only when the build names a local Ensemble", () => {
  assert.equal(frameAncestors("https://app.ensemblework.com"), "frame-ancestors 'self' https://app.ensemblework.com");
  assert.equal(frameAncestors("https://test.ensemblework.com/"), "frame-ancestors 'self' https://test.ensemblework.com");
  assert.equal(frameAncestors("http://localhost:3000"), "frame-ancestors 'self' http://localhost:3000");
  assert.equal(frameAncestors("http://localhost:3391"), "frame-ancestors 'self' http://localhost:3391 http://localhost:3000");
  assert.equal(frameAncestors("http://127.0.0.1:3000"), "frame-ancestors 'self' http://127.0.0.1:3000 http://localhost:3000");
  // A build whose setting is missing or broken fails closed: nothing but Node itself.
  assert.equal(frameAncestors(undefined), "frame-ancestors 'self'");
  assert.equal(frameAncestors("  "), "frame-ancestors 'self'");
  assert.equal(frameAncestors("not a url"), "frame-ancestors 'self'");
  assert.equal(frameAncestors("not a url", { development: true }), "frame-ancestors 'self'", "a broken value is never widened");
  assert.equal(frameAncestors(undefined, { development: true }), "frame-ancestors 'self' http://localhost:3000", "next dev links to the local Hub by default");
  assert.equal(frameAncestors("https://app.ensemblework.com", { development: true }), "frame-ancestors 'self' https://app.ensemblework.com");
  assert.doesNotMatch(frameAncestors("https://app.ensemblework.com"), /\*|localhost/);
  assert.equal(originOf("ftp://x.dev"), null);
});

test("the pre-hydration script marks an embedded page and paints the Hub's theme from the address, then from the tab", () => {
  const run = (search: string, { framed = true, saved = {} as Record<string, string> } = {}) => {
    const store = new Map(Object.entries(saved));
    const dataset: Record<string, string> = { theme: "dark" };
    const self = {};
    const addresses: string[] = [];
    const names = ["location", "window", "sessionStorage", "document", "history"] as const;
    const before = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
    const fake = {
      location: { pathname: "/r/dm", search, hash: "#m-2" },
      window: { self, top: framed ? {} : self },
      sessionStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } },
      document: { documentElement: { dataset } },
      history: { state: { kept: true }, replaceState: (state: unknown, _title: string, url: string) => { assert.deepEqual(state, { kept: true }); addresses.push(url); } },
    };
    for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, value: fake[name] });
    try {
      new Function(EMBED_SCRIPT)();
    } finally {
      names.forEach((name, index) => {
        const descriptor = before[index];
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      });
    }
    return { dataset, store, addresses };
  };
  const first = run("?embed=ensemble&theme=light");
  assert.equal(first.dataset.embed, "ensemble");
  assert.equal(first.dataset.theme, "light", "the first load paints the Hub's mode, no flash");
  assert.equal(first.store.get("node.embed"), "ensemble");
  assert.equal(first.store.get("node.embed.theme"), "light");
  assert.deepEqual(first.addresses, ["/r/dm#m-2"], "the frame's address loses embed and theme");
  assert.deepEqual(run("?probe=1&embed=ensemble&theme=dark").addresses, ["/r/dm?probe=1#m-2"], "and keeps Node's own query");
  const later = run("", { saved: { "node.embed": "ensemble", "node.embed.theme": "light" } });
  assert.equal(later.dataset.theme, "light", "an internal navigation or reload keeps the tab's current mode");
  assert.deepEqual(later.addresses, [], "nothing to take out");
  assert.equal(run("?embed=ensemble&theme=sepia").dataset.theme, "dark", "an unknown mode changes nothing");
  const standalone = run("?embed=ensemble&theme=light", { framed: false });
  assert.equal(standalone.dataset.embed, undefined, "not framed: the standalone site");
  assert.equal(standalone.dataset.theme, "dark");
  assert.equal(standalone.store.get("node.embed.theme"), undefined);
  assert.deepEqual(standalone.addresses, [], "the standalone site's address is left alone");
});

test("the Hub's title names the chat or node where it costs nothing", () => {
  const names = { room: (id: string) => (id === "dm" ? "Scout" : undefined), node: (id: string) => (id === "n1" ? "Builder" : undefined) };
  assert.equal(pageTitle("/r/dm", names), "Scout");
  assert.equal(pageTitle("/r/unknown", names), undefined);
  assert.equal(pageTitle("/n/n1", names), "Builder");
  assert.equal(pageTitle("/settings", names), "Settings");
  assert.equal(pageTitle("/requests", names), "Invites");
  assert.equal(pageTitle("/chat", names), undefined, "home is the tab's own name");
});

test("the Nodes tab's badge counts what waits, who works and what is unread", () => {
  const waiting = new Map([["dm", { count: 2 }], ["crew", { count: 1 }]]);
  const rooms = [{ kind: "dm", unread: 3 }, { kind: "crew", unread: 0 }, { kind: "room" }, { kind: "task", unread: 9 }];
  const runs = [{ status: "running", nodeId: "a" }, { status: "claimed", nodeId: "b" }, { status: "succeeded", nodeId: "c" }, { status: "running", nodeId: "d" }];
  assert.deepEqual(attentionCounts({ waiting, busy: new Set(["a", "e"]), runs, rooms }), { needsYou: 3, working: 4, unread: 3 });
  assert.deepEqual(attentionCounts({ waiting: new Map(), busy: new Set(), rooms: [] }), { needsYou: 0, working: 0, unread: 0 });
});

test("links into Ensemble use the shapes the Hub reads today, and all of them route inside the Hub", () => {
  const APP_LINKS = new URL(ENSEMBLE_LINKS.app).origin;
  const path = (href: string) => toHubPath(href, APP_LINKS);
  assert.equal(path(ENSEMBLE_LINKS.pairComputer), "/settings?tab=connections#devices");
  assert.equal(path(ENSEMBLE_LINKS.models), "/settings?tab=assistant#models");
  assert.equal(path(ENSEMBLE_LINKS.runProfiles), "/settings?tab=agents#run-profiles");
  assert.equal(path(ENSEMBLE_LINKS.connections), "/settings?tab=connections#connections");
  assert.equal(path(ENSEMBLE_LINKS.connector("github")), "/settings?tab=connections&connector=github");
  assert.equal(path(ENSEMBLE_LINKS.file("f 1")), "/files/f%201");
  assert.equal(path(ENSEMBLE_LINKS.inSpace("/tasks/t1", "s1")), "/tasks/t1?openSpace=s1");
  assert.equal(path(ENSEMBLE_LINKS.needsMe), "/needs-me");
  assert.equal(path(ENSEMBLE_LINKS.download), null, "the download page is not the Hub");

  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  assert.equal(refHref({ kind: "people", id, label: "Mira Chen" }, APP), `${APP}/context?tab=people&person=${id}&search=Mira%20Chen`);
  assert.equal(refHref({ kind: "people", id, label: "" }, APP), `${APP}/context?tab=people&person=${id}`);
  assert.equal(refHref({ kind: "repo", id, label: "ensemblework/ensemble" }, APP), `${APP}/context?tab=repos&repo=${id}`);
  assert.equal(refHref({ kind: "meeting", id, label: "Standup" }, APP), `${APP}/meetings?session=${id}`, "the Hub tries a live meeting, then its notes");
  assert.equal(refHref({ kind: "task", id, label: "" }, APP), `${APP}/tasks/${id}`);
  assert.equal(refHref({ kind: "board", id, label: "" }, APP), `${APP}/board?board=${id}`);
  assert.equal(linkTarget(`ensemble://person/${id}`, APP).href, `${APP}/context?tab=people&person=${id}`);
  assert.equal(toHubPath(linkTarget("ensemble://file/f1", APP).href, APP), "/files/f1");
  assert.equal(toHubPath(linkTarget("/tasks/t1", APP).href, APP), "/tasks/t1", "a server-supplied relative href");
});

test("zoom shortcuts go to the desktop Hub as steps: Cmd on a Mac, Ctrl elsewhere, never Alt, by the key as typed", () => {
  const key = (key: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; isComposing: boolean }> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });
  assert.equal(zoomKey(key("=", { ctrlKey: true }), false), "in");
  assert.equal(zoomKey(key("+", { ctrlKey: true, shiftKey: true }), false), "in", "Ctrl and Shift and =");
  assert.equal(zoomKey(key("+", { ctrlKey: true }), false), "in", "the keypad's +");
  assert.equal(zoomKey(key("-", { ctrlKey: true }), false), "out");
  assert.equal(zoomKey(key("_", { ctrlKey: true, shiftKey: true }), false), "out");
  assert.equal(zoomKey(key("0", { ctrlKey: true }), false), "reset");
  assert.equal(zoomKey(key("Insert", { ctrlKey: true }), false), null, "Ctrl+Insert (the keypad's 0 with Num Lock off) stays Copy");
  assert.equal(zoomKey(key("ß", { ctrlKey: true }), false), null, "a German layout's ß is not -");
  assert.equal(zoomKey(key(")", { ctrlKey: true, shiftKey: true }), false), null);
  assert.equal(zoomKey(key("0", { ctrlKey: true, shiftKey: true }), false), null, "0 with Shift is not a reset");
  assert.equal(zoomKey(key("0", { metaKey: true, shiftKey: true }), true), null);
  assert.equal(zoomKey(key("=", { ctrlKey: true, isComposing: true }), false), null);
  // A Mac: the app's View menu answers Cmd =, - and 0 itself.
  assert.equal(zoomKey(key("=", { metaKey: true }), true), null);
  assert.equal(zoomKey(key("-", { metaKey: true }), true), null);
  assert.equal(zoomKey(key("0", { metaKey: true }), true), null);
  assert.equal(zoomKey(key("=", { metaKey: true, shiftKey: true }), true), "in", "a German keyboard's Cmd = (Shift and 0), which the menu does not answer");
  assert.equal(zoomKey(key("+", { metaKey: true, shiftKey: true }), true), "in");
  assert.equal(zoomKey(key("+", { metaKey: true }), true), "in", "the keypad's +");
  assert.equal(zoomKey(key("_", { metaKey: true, shiftKey: true }), true), "out");
  assert.equal(zoomKey(key("+", { ctrlKey: true, shiftKey: true }), true), null, "Ctrl on a Mac is not the shortcut");
  assert.equal(zoomKey(key("=", { metaKey: true }), false), null);
  assert.equal(zoomKey(key("=", { ctrlKey: true, altKey: true }), false), null);
  assert.equal(zoomKey(key("="), false), null);
  assert.equal(zoomKey(key("k", { ctrlKey: true }), false), null);
  assert.deepEqual(guestMessage.zoom("out"), { source: "ensemble-node", v: 1, type: "zoom", change: "out" });
});
