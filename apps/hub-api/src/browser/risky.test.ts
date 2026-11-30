import assert from "node:assert/strict";
import test from "node:test";
import { findInSnapshot } from "./find.js";
import { moneyClick, moneyClickAt, moneyInForm, moneyOnPage, refLabel, unnamedOnPayment } from "./risky.js";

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

test("a control that buys, books, pays, rents, donates, subscribes or fills a cart is named, in the main languages", () => {
  const commits: Array<[string, string]> = [
    ['button "Add to Cart"', "add to a cart"],
    ['button "Buy Now"', "buy or pay"],
    ['link "Proceed to checkout"', "buy or pay"],
    ['button "Book"', "book"],
    ['button "Confirm booking"', "book"],
    ['button "Start free trial"', "subscribe"],
    ['button "Place your order"', "buy or pay"],
    ['button "Continue to payment"', "buy or pay"],
    ['button "Make payment"', "buy or pay"],
    ['button "Lock Price @₹519"', "buy or pay"],
    ['button "Submit payment"', "buy or pay"],
    ['button "Pay ₹54,990"', "buy or pay"],
    ['button "Rent now"', "buy or pay"],
    ['button "Donate $10"', "buy or pay"],
    ['button "Subscribe for $9.99/month"', "subscribe"],
    ['button "Jetzt kaufen"', "buy or pay"],
    ['button "Zahlungspflichtig bestellen"', "buy or pay"],
    ['button "Comprar ahora"', "buy or pay"],
    ['button "Finalizar compra"', "buy or pay"],
    ['button "Acheter maintenant"', "buy or pay"],
    ['button "अभी खरीदें"', "buy or pay"],
    ['button "भुगतान करें"', "buy or pay"],
    ['menuitem "Buy it now"', "buy or pay"],
    ['button "Jetzt bestellen"', "buy or pay"],
    ['button "Pagar"', "buy or pay"],
    ['button "Comprar"', "buy or pay"],
    ['button "Finalizar pedido"', "buy or pay"],
    ['button "Payer"', "buy or pay"],
    ['button "Acquista"', "buy or pay"],
    ['button "Reservar"', "book"],
  ];
  for (const [label, what] of commits) assert.equal(moneyClick(label), what, label);
});

test("browsing controls, links to products, and cards are not purchases", () => {
  for (const label of [
    'link "Buy PS5 games"',
    'button "Search flights"',
    'link "Facebook"',
    'button "Apply coupon"',
    'button "Track order"',
    'link "Order history"',
    'button "Pay later options"',
    'button "Book a demo"',
    'link "Check out our deals"',
    'button "Subscribe"',
    'group "PlayStation 5 Slim ₹54,990 Add to Cart"',
    'listitem "Buy now, pay later"',
    'link "Buy now, pay later"',
    'button "Buy now, pay later with Klarna"',
    'link "Pagar más tarde"',
    'heading "Buy the PS5 Slim"',
    "",
  ]) {
    assert.equal(moneyClick(label), null, label);
  }
  assert.equal(refLabel(PAGE, "e4"), 'button "Add to Cart"');
});

test("Enter in a form, or on a page with a buy button, is a purchase too; an unnamed button on a payment page is refused", () => {
  const form = `- main [ref=e1]:
  - form "Checkout" [ref=e2]:
    - textbox "Card holder" [ref=e3]
    - button "Place order" [ref=e4]
  - form "Newsletter" [ref=e5]:
    - textbox "Email" [ref=e6]
    - button "Subscribe" [ref=e7]`;
  assert.equal(moneyInForm(form, "e3"), 'button "Place order"');
  assert.equal(moneyInForm(form, "e6"), null, "the newsletter's own form");
  assert.equal(moneyOnPage(form), 'button "Place order"');
  assert.equal(moneyOnPage(PAGE), 'button "Add to Cart"');
  assert.equal(moneyOnPage(`- main:\n  - button "Search" [ref=e1]`), null);
  assert.equal(unnamedOnPayment("button", "https://shop.example/checkout/payment"), true);
  assert.equal(unnamedOnPayment('button "Next"', "https://shop.example/checkout/payment"), false);
  assert.equal(unnamedOnPayment("button", "https://shop.example/product/ps5"), false);
});

test("browser_find gives the lines with every word, and the element each sits in", () => {
  const found = findInSnapshot(PAGE, "₹54,990");
  assert.equal(found.total, 1);
  assert.match(found.lines[0]!, /text: ₹54,990 {4}\(in: - group "Offer" \[ref=e3\]:\)/);
  assert.equal(findInSnapshot(PAGE, "buy").total, 2);
  assert.deepEqual(findInSnapshot(PAGE, "nothing here"), { lines: [], total: 0 });
});

test("on a payment page a clickable element with no role is judged by its words; elsewhere it is not a control", () => {
  const checkout = "https://shop.example/checkout/payment";
  assert.equal(moneyClickAt('generic "Pay ₹1,234"', checkout), "buy or pay");
  assert.equal(moneyClickAt('div "Place order"', checkout), "buy or pay");
  assert.equal(moneyClickAt('generic: Zahlungspflichtig bestellen', checkout), "buy or pay");
  assert.equal(moneyClickAt('generic "Continue shopping"', checkout), null);
  assert.equal(moneyClickAt('generic "Pay ₹1,234"', "https://shop.example/product/ps5"), null, "not a control off a payment page");
  // The rest as before: a named control anywhere, an unnamed button on a payment page.
  assert.equal(moneyClickAt('button "Buy Now"', "https://shop.example/product/ps5"), "buy or pay");
  assert.equal(moneyClickAt("button", checkout), "buy or pay");
  assert.equal(moneyClickAt('link "Buy now, pay later"', checkout), null);
});
