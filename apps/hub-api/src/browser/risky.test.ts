import assert from "node:assert/strict";
import test from "node:test";
import { findInSnapshot } from "./find.js";
import { moneyClick, refLabel } from "./risky.js";

const PAGE = `- main [ref=e1]:
  - heading "PlayStation 5 Slim (Disc)" [level=1] [ref=e2]
  - group "Offer" [ref=e3]:
    - text: ₹54,990
    - button "Add to Cart" [ref=e4]
    - button "Buy Now" [ref=e5]
  - link "Buy PS5 games" [ref=e6]
  - link "Proceed to checkout" [ref=e7]
  - button "Book" [ref=e8]
  - button "Search flights" [ref=e9]
  - link "Facebook" [ref=e10]
  - button "Apply coupon" [ref=e11]`;

test("a click that buys, books, subscribes or fills a cart is named; browsing clicks are not", () => {
  assert.equal(refLabel(PAGE, "e4"), 'button "Add to Cart"');
  assert.equal(moneyClick(refLabel(PAGE, "e4")), "add to a cart");
  assert.equal(moneyClick(refLabel(PAGE, "e5")), "buy or pay");
  assert.equal(moneyClick(refLabel(PAGE, "e7")), "buy or pay", "a checkout link commits too");
  assert.equal(moneyClick(refLabel(PAGE, "e8")), "book");
  assert.equal(moneyClick('button "Confirm booking"'), "book");
  assert.equal(moneyClick('button "Start free trial"'), "subscribe");
  assert.equal(moneyClick(refLabel(PAGE, "e6")), null, "a link to a product or offer page is browsing");
  assert.equal(moneyClick(refLabel(PAGE, "e9")), null);
  assert.equal(moneyClick(refLabel(PAGE, "e10")), null);
  assert.equal(moneyClick(refLabel(PAGE, "e11")), null);
  assert.equal(moneyClick(""), null);
});

test("browser_find gives the lines with every word, and the element each sits in", () => {
  const found = findInSnapshot(PAGE, "₹54,990");
  assert.equal(found.total, 1);
  assert.match(found.lines[0]!, /text: ₹54,990 {4}\(in: - group "Offer" \[ref=e3\]:\)/);
  const buy = findInSnapshot(PAGE, "buy");
  assert.equal(buy.total, 2);
  assert.deepEqual(findInSnapshot(PAGE, "nothing here"), { lines: [], total: 0 });
});
