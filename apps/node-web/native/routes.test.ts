import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import test from "node:test";
import { matchNative, NATIVE_SECTIONS, splitPath } from "./routes";

test("the native view draws a page for each of the site's app folders", () => {
  const folders = readdirSync(new URL("../app/(app)/", import.meta.url), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  assert.deepEqual(Object.keys(NATIVE_SECTIONS).sort(), folders);
});

test("a Node path is its page and parameter; anything else is the chats", () => {
  assert.deepEqual(matchNative("/r/abc"), { route: "room", params: { roomId: "abc" } });
  assert.deepEqual(matchNative("/n/n%201"), { route: "node", params: { nodeId: "n 1" } });
  assert.deepEqual(matchNative("/c/card-1"), { route: "card", params: { cardId: "card-1" } });
  assert.deepEqual(matchNative("/settings"), { route: "settings", params: {} });
  assert.deepEqual(matchNative("/activity"), { route: "chat", params: {} });
  assert.deepEqual(matchNative("/"), { route: "chat", params: {} });
  assert.deepEqual(matchNative("/login"), { route: "chat", params: {} }, "never a sign-in inside the Hub");
  assert.deepEqual(matchNative("/r"), { route: "chat", params: {} });
  assert.deepEqual(matchNative("/r/a/b"), { route: "chat", params: {} });
  assert.deepEqual(matchNative("/r/%E0%A4%A"), { route: "chat", params: {} }, "a broken escape");
  assert.deepEqual(splitPath("/r/a?x=1#m"), { pathname: "/r/a", search: "?x=1", hash: "#m" });
});
