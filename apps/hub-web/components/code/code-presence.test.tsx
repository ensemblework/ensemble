import "../ui-test-dom.js";
import React, { act } from "react";
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "react-dom/client";
import { api } from "@/lib/api";
import { useCodePresence } from "./agent-actions";
(globalThis as { React?: typeof React }).React = React;

function Present({ surface }: { surface: "agents" | "editor" }) {
  useCodePresence(surface);
  return null;
}

test("each Code view says it is there under its own id and where it is; leaving clears only its own mark", async () => {
  const calls: Array<{ present: boolean; tab: string; surface: string }> = [];
  const original = api.codePresence;
  api.codePresence = async (present, tab, surface) => void calls.push({ present, tab, surface });
  const hosts = [document.createElement("div"), document.createElement("div")];
  const [agents, editor] = hosts.map((host) => createRoot(host));
  try {
    await act(async () => agents!.render(<Present surface="agents" />));
    await act(async () => editor!.render(<Present surface="editor" />));
    const [first, second] = calls;
    assert.deepEqual([first?.present, first?.surface, second?.present, second?.surface], [true, "agents", true, "editor"]);
    assert.match(first!.tab, /^[\w-]{1,64}$/);
    assert.notEqual(first!.tab, second!.tab, "two tabs, two marks");

    await act(async () => agents!.unmount());
    assert.deepEqual(calls.at(-1), { present: false, tab: first!.tab, surface: "agents" }, "one leaving says so for itself only");
  } finally {
    await act(async () => editor!.unmount());
    api.codePresence = original;
  }
});
