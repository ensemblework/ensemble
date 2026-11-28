import "../ui-test-dom";
import assert from "node:assert/strict";
import test from "node:test";
import { scrollSettingIntoView } from "./navigation";

/** A scroller 800 px tall over 1,000 px of content, with a card at `top` px in it. */
function page(top: number) {
  const scroller = document.createElement("div");
  const card = document.createElement("section");
  scroller.append(card);
  document.body.append(scroller);
  Object.defineProperty(scroller, "scrollHeight", { value: 1000 });
  Object.defineProperty(scroller, "clientHeight", { value: 800 });
  Object.defineProperty(scroller, "scrollTo", { value: undefined });
  scroller.getBoundingClientRect = () => ({ top: 0, height: 800 }) as DOMRect;
  card.getBoundingClientRect = () => ({ top: top - scroller.scrollTop, height: 120 }) as DOMRect;
  return { scroller, card };
}

test("a card near the end says it could not rise to the top, so On this page can make it glow instead", () => {
  const early = page(150);
  assert.equal(scrollSettingIntoView(early.scroller, early.card), true);
  assert.equal(early.scroller.scrollTop, 126);
  const last = page(900);
  assert.equal(scrollSettingIntoView(last.scroller, last.card), false, "the end stops it short");
  assert.equal(last.scroller.scrollTop, 200);
});
