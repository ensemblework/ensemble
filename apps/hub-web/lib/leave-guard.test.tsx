import "../components/ui-test-dom";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { confirmLeave, leaveQuestion, useLeaveGuard, useLeaveHeld } from "./leave-guard";

function Guarded({ question }: { question: string | null }) {
  useLeaveGuard("test", question);
  const held = useLeaveHeld();
  return <span data-held={held ? "yes" : "no"} />;
}

test("work held on screen asks before leaving by link or Back, and nothing is asked once it is let go", async () => {
  const asked: string[] = [];
  let answer = false;
  const realConfirm = window.confirm;
  window.confirm = (question?: string) => {
    asked.push(question ?? "");
    return answer;
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Guarded question="Leave without saving?" />));
    assert.equal(host.querySelector("[data-held]")?.getAttribute("data-held"), "yes");
    assert.equal(leaveQuestion(), "Leave without saving?");
    const depth = window.history.length;

    // A link inside the app: asked, and staying cancels the click.
    const link = document.createElement("a");
    link.href = "/today";
    document.body.appendChild(link);
    const click = new window.MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    assert.equal(click.defaultPrevented, true);
    assert.deepEqual(asked, ["Leave without saving?"]);

    // Back lands on the copy of this page on top, which asks and, on stay, puts the copy back.
    window.dispatchEvent(new window.PopStateEvent("popstate"));
    assert.equal(asked.length, 2);
    assert.equal(window.history.length, depth + 1, "staying puts the copy back on top");

    // The command palette and other screens ask through confirmLeave.
    assert.equal(confirmLeave(), false);
    answer = true;
    assert.equal(confirmLeave(), true);
    assert.equal(leaveQuestion(), null, "leaving lets it go");

    await act(async () => root.render(<Guarded question={null} />));
    assert.equal(host.querySelector("[data-held]")?.getAttribute("data-held"), "no");
    asked.length = 0;
    // Seen after the guard's capture listener; stopped here so the test page does not navigate.
    let preventedByGuard: boolean | null = null;
    const after = (event: Event) => {
      preventedByGuard = event.defaultPrevented;
      event.preventDefault();
    };
    document.addEventListener("click", after);
    link.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
    document.removeEventListener("click", after);
    assert.equal(preventedByGuard, false);
    assert.deepEqual(asked, [], "nothing held, nothing asked");
    link.remove();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    window.confirm = realConfirm;
  }
});
