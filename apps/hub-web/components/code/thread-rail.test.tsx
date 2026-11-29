import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { ThreadRail, type RailMessage } from "./thread-rail.js";

(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });

const MESSAGES: RailMessage[] = [
  { id: "a", text: "This is going to be a slightly big task with a lot of asks, starting with the ground rules for the repo" },
  { id: "b", text: "Just want to add a couple of things" },
  { id: "c", text: "Make it cleaner", steer: true },
];

function Thread({ messages }: { messages: RailMessage[] }) {
  const scroller = useRef<HTMLDivElement>(null);
  return (
    <div>
      <div ref={scroller}>
        {messages.map((message) => <article key={message.id} data-turn-id={message.id}>{message.text}</article>)}
      </div>
      <ThreadRail messages={messages} scroller={scroller} />
    </div>
  );
}

async function mount(messages: RailMessage[]) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<Thread messages={messages} />));
  return { host, done: async () => { await act(async () => root.unmount()); host.remove(); } };
}

test("the history rail draws a bar per message, longer for a longer one, and peeks at each on hover", async () => {
  const view = await mount(MESSAGES);
  try {
    const bars = [...view.host.querySelectorAll<HTMLButtonElement>(".agent-rail-bar")];
    assert.equal(bars.length, 3);
    assert.ok(parseFloat(bars[0]!.style.width) > parseFloat(bars[2]!.style.width), "a longer message is a longer bar");
    assert.equal(bars.filter((bar) => bar.tabIndex === 0).length, 1, "one tab stop");
    assert.equal(view.host.querySelector(".agent-rail-list"), null, "the list waits for a pointer");

    await act(async () => view.host.querySelector(".agent-rail")!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    const rows = [...view.host.querySelectorAll(".agent-rail-row")].map((row) => row.textContent);
    assert.equal(rows.length, 3);
    assert.ok(rows[0]!.endsWith("…") && rows[0]!.length < MESSAGES[0]!.text.length, "a peek, not the whole message");
    assert.equal(rows[1], "Just want to add a couple of things");

    let scrolled: string | null = null;
    for (const article of view.host.querySelectorAll<HTMLElement>("article")) article.scrollIntoView = () => void (scrolled = article.dataset.turnId ?? null);
    await act(async () => (view.host.querySelectorAll<HTMLButtonElement>(".agent-rail-row")[1]!).click());
    assert.equal(scrolled, "b", "a row scrolls the thread to its message");
    assert.equal(bars[1]!.getAttribute("aria-current"), "location");
  } finally {
    await view.done();
  }
});

test("a thread of one message has no rail", async () => {
  const view = await mount(MESSAGES.slice(0, 1));
  try {
    assert.equal(view.host.querySelector(".agent-rail"), null);
  } finally {
    await view.done();
  }
});
