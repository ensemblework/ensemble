import assert from "node:assert/strict";
import test from "node:test";
import type { ToastOptions } from "@/lib/toast-bus";
import { desktopHub } from "./desktop-host";

function setup(where = { pathname: "/today", search: "", hash: "" }, nodes = true, platform: string | null = "macos") {
  const pushed: string[] = [];
  const toasts: Array<[string, ToastOptions | undefined]> = [];
  const revealed: number[] = [];
  const hub = desktopHub({ push: (href) => pushed.push(href), where: () => where, nodes, toast: (text, options) => toasts.push([text, options]), reveal: (id) => revealed.push(id), platform });
  return { hub, pushed, toasts, revealed };
}

test("openNode: a Node page goes to the Nodes tab through the router, keeping the Hub's own keys", () => {
  const { hub, pushed } = setup({ pathname: "/today", search: "?peek=t1", hash: "" });
  assert.equal(hub.openNode("/r/abc?embed=ensemble&theme=dark#m-2"), true);
  assert.deepEqual(pushed, ["/nodes/r/abc?peek=t1#m-2"], "the peek stays open");
  assert.equal(hub.openNode("/settings?embed=ensemble"), true);
  assert.equal(pushed[1], "/settings?tab=nodes&peek=t1");
});

test("openNode: the page already shown is left alone; anything that is not a Node path is refused", () => {
  const { hub, pushed } = setup({ pathname: "/nodes/r/abc", search: "", hash: "" });
  assert.equal(hub.openNode("/r/abc?embed=ensemble"), true);
  assert.deepEqual(pushed, []);
  for (const bad of ["//evil.example/r", "https://evil.example/r", "r/abc", "/r\\abc", "/r/\u0000", `/${"x".repeat(2100)}`, 42, null, undefined, { path: "/r" }]) {
    assert.equal(hub.openNode(bad), false, String(bad));
  }
  assert.deepEqual(pushed, []);
  assert.equal(setup(undefined, false).hub.openNode("/r/abc"), false, "local-only has no Nodes tab");
});

test("downloaded: a saved file says where, with a button that shows it; a failure says so", () => {
  const { hub, toasts, revealed } = setup();
  assert.equal(hub.downloaded({ id: 3, name: "figure.png", folder: "Downloads", ok: true }), true);
  const [text, options] = toasts[0];
  assert.equal(text, "Saved figure.png to Downloads");
  assert.equal(options?.tone, "ok");
  assert.equal(options?.action?.label, "Show in Finder");
  options?.action?.run();
  assert.deepEqual(revealed, [3]);
  assert.equal(hub.downloaded({ id: null, name: "notes.md", ok: false }), true);
  assert.deepEqual(toasts[1], ["Could not save notes.md", { tone: "error" }]);
  assert.equal(setup(undefined, true, "windows").hub.downloaded({ id: 1, name: "a.txt", ok: true }), true);
  for (const bad of [null, "a.txt", { id: 1, ok: true }, { name: "", ok: true }]) assert.equal(hub.downloaded(bad), false, JSON.stringify(bad));
});

test("downloaded: no button without a valid number, and the name is plain text", () => {
  const { hub, toasts } = setup(undefined, true, "linux");
  hub.downloaded({ id: -1, name: "a\u0007b.txt", folder: "Téléchargements", ok: true });
  assert.deepEqual(toasts[0], ["Saved ab.txt to Téléchargements", { tone: "ok" }]);
  hub.downloaded({ id: 2, name: "c.txt", ok: true });
  assert.equal(toasts[1][1]?.action?.label, "Show in folder");
  assert.equal(toasts[1][0], "Saved c.txt to Downloads");
});
