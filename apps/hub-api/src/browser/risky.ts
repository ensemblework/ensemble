/**
 * Clicks and keys that spend money or commit to a purchase, booking, rental, donation or paid subscription
 * (docs/25 §Clicks that buy): no agent makes one by itself through the browser tools. A node hands the tab to its
 * owner instead (live_view), and a coding agent's run says it could not. `web_task` (node/web-task.ts) stops on
 * these and on deletes and posts.
 *
 * Only controls count (buttons, links, menu items, a submit input): a product card or a heading that mentions
 * "Add to Cart" is not one. A control's name is its accessible name, as the snapshot shows it.
 */

/** Roles that act when clicked; anything else (a card, a heading, text) is not a purchase. */
const ACTION_ROLES = /^(button|link|menuitem|menuitemradio|menuitemcheckbox|option|tab|switch|checkbox|radio|img|image)$/i;
const BUTTON_ROLES = /^(button|menuitem|menuitemradio|menuitemcheckbox|img|image)$/i;

/** Phrases that commit wherever they are, on a button or a link. */
const COMMITS: Array<{ what: string; words: RegExp }> = [
  { what: "add to a cart", words: /\badd to (?:the )?(?:cart|bag|basket|trolley)\b|\bin den warenkorb\b|\bañadir al carrito\b|\bajouter au panier\b|\bकार्ट में (?:जोड़ें|डालें)/i },
  { what: "book", words: /\b(?:book now|reserve now|proceed to book(?:ing)?|complete (?:the |your )?(?:booking|reservation)|confirm (?:the |your )?(?:booking|reservation))\b|\bjetzt buchen\b|\breservar ahora\b|\bréserver maintenant\b|अभी बुक करें/i },
  { what: "subscribe", words: /\bstart (?:my |a |your )?(?:free )?trial\b|\bsubscribe\b.*(?:[$₹€£¥]|\d+(?:[.,]\d+)?\s*\/\s*(?:mo|month|yr|year)|per (?:month|year))|\bupgrade (?:now|to (?:pro|premium|plus))\b/i },
  {
    what: "buy or pay",
    words:
      /\b(?:place (?:your |my |the )?order|order now|buy (?:it )?now|pay now|pay securely|pay [$₹€£¥]|proceed to (?:pay(?:ment)?|checkout)|continue to (?:pay(?:ment)?|checkout)|complete (?:the |your )?(?:purchase|order|payment)|confirm (?:the |your )?(?:order|payment|purchase)|confirm and pay|make (?:a )?payment|submit (?:the |your )?(?:payment|order)|rent now|donate(?: now|\s*[$₹€£¥\d])|lock (?:the |this |your )?(?:price|fare)\b|fare lock\b|checkout\b(?! (?:our|the|these|this|more|all))|^check out$)|\bjetzt kaufen\b|\bjetzt bestellen\b|\bzahlungspflichtig bestellen\b|\bkaufen\b|\bkostenpflichtig bestellen\b|\bcomprar ahora\b|\bfinalizar (?:la )?compra\b|\bpagar ahora\b|\bacheter maintenant\b|\bpasser (?:la )?commande\b|\bpayer maintenant\b|\bacquista ora\b|\bpaga ora\b|अभी खरीदें|खरीदें|भुगतान करें|ऑर्डर करें/i,
  },
];
/** A button's name that starts with a committing verb (English, German, Spanish, Portuguese, French, Italian), unless the words after it say it does not commit. */
const BUTTON_START = /^(?:buy|purchase|pay|book|reserve|rent|order|donate|checkout|kaufen|bestellen|bezahlen|buchen|comprar|pagar|reservar|finalizar (?:pedido|compra)|acheter|payer|commander|réserver|acquista|paga|ordina|prenota)(?=$|[\s!.,:₹$€£¥\d])/i;
const BOOKS = /^(?:book|reserve|buchen|reservar|réserver|prenota)/i;
const NOT_COMMITTING = /^(?:pay later|pagar (?:más tarde|depois)|book (?:a |an )?(?:demo|call|meeting|consultation|appointment|tour)|order (?:history|status|details|tracking|summary|updates)|buy now,? pay later)/i;
/** "Buy now, pay later" (and "pay later") is a way to pay shown beside a product, not a purchase. */
const PAY_LATER = /\bbuy now,? pay later\b|\bpay later\b|\bpagar (?:más tarde|depois)\b/gi;

/** The role and name a snapshot line or a label (`button "Place order"`) gives. */
function parts(label: string): { role: string; name: string } {
  const text = label.trim();
  const role = /^[A-Za-z]+/.exec(text)?.[0] ?? "";
  const name = /"((?:[^"\\]|\\.)*)"/.exec(text)?.[1] ?? text.slice(role.length).replace(/^[\s:]+/, "");
  return { role, name: name.replace(/\s+/g, " ").trim() };
}

/** The line of an accessibility snapshot that names `ref`, without the ref itself. */
export function refLabel(snapshot: string, ref: string): string {
  const line = snapshot.split("\n").find((row) => row.includes(`[ref=${ref}]`)) ?? "";
  return line.replace(/\[ref=[^\]]+\]/g, "").replace(/\[(?:cursor|level|active|checked|expanded|selected|pressed|disabled)[^\]]*\]/g, "").replace(/^\s*-\s*/, "").replace(/:\s*$/, "").trim();
}

/** What activating a control with this label (`button "Place order"`) would commit to, or null. */
export function moneyClick(label: string): string | null {
  const { role, name } = parts(label);
  if (!name || !ACTION_ROLES.test(role)) return null;
  return committedBy(name, BUTTON_ROLES.test(role));
}

/** What a control with this name commits to, judged by its words (`button`: the name of a button, not a link). */
function committedBy(name: string, button: boolean): string | null {
  const words = name.replace(PAY_LATER, " ").trim();
  if (!words) return null;
  for (const commit of COMMITS) if (commit.words.test(words)) return commit.what;
  if (button && BUTTON_START.test(name) && !NOT_COMMITTING.test(name)) return BOOKS.test(name) ? "book" : "buy or pay";
  return null;
}

/** Elements with no role of their own (a clickable div or span), as the browser names them. */
const NO_ROLE = /^(?:generic|div|span|section|li|p|td|label|i|svg|none|presentation)$/i;

/**
 * What a click on this control commits to at `url`, or null: a named control anywhere (moneyClick); on a checkout
 * or payment page also an element with no role (a clickable div) judged by its words as a button, and an unnamed
 * button (unnamedOnPayment).
 */
export function moneyClickAt(label: string, url: string): string | null {
  const named = moneyClick(label);
  if (named) return named;
  if (!PAYMENT_PAGE.test(url)) return null;
  const { role, name } = parts(label);
  if (name && NO_ROLE.test(role)) return committedBy(name, true);
  return unnamedOnPayment(label, url) ? "buy or pay" : null;
}

/** Pages where payment is taken: an unnamed control there could be the one that pays. */
const PAYMENT_PAGE = /checkout|payment|\/pay\b|\/cart\b|\/basket\b|\/order\b|\/booking|\/billing|\/purchase/i;

/** A control with no name (an icon) on a checkout or payment page: refused, since it cannot be told apart. */
export function unnamedOnPayment(label: string, url: string): boolean {
  const { role, name } = parts(label);
  return BUTTON_ROLES.test(role) && !name && PAYMENT_PAGE.test(url);
}

const indent = (line: string) => /^\s*/.exec(line)![0].length;

/** The control that commits in the form holding `ref` (Enter or submit in a field there could press it), or null. */
export function moneyInForm(snapshot: string, ref: string): string | null {
  const lines = snapshot.split("\n");
  const at = lines.findIndex((line) => line.includes(`[ref=${ref}]`));
  if (at === -1) return null;
  let form = -1;
  for (let up = at - 1; up >= 0; up -= 1) {
    if (indent(lines[up]!) < indent(lines[at]!) && /^\s*-\s*form\b/i.test(lines[up]!)) {
      form = up;
      break;
    }
  }
  // A field outside any form: Enter there submits nothing on its own, but a page's buttons are checked by moneyOnPage.
  if (form === -1) return null;
  for (let index = form + 1; index < lines.length && indent(lines[index]!) > indent(lines[form]!); index += 1) {
    const label = refLabel(lines[index]!, /\[ref=([^\]]+)\]/.exec(lines[index]!)?.[1] ?? "");
    if (label && moneyClick(label)) return label;
  }
  return null;
}

/** The first control on the page that commits, or null: Enter or Space where focus is not known could press it. */
export function moneyOnPage(snapshot: string): string | null {
  for (const line of snapshot.split("\n")) {
    const ref = /\[ref=([^\]]+)\]/.exec(line)?.[1];
    if (!ref) continue;
    const label = refLabel(line, ref);
    if (moneyClick(label)) return label;
  }
  return null;
}

/** The refusal for such a click or key, with what the agent does instead. */
export function moneyClickMessage(what: string, label: string): { message: string; remedy: string } {
  return {
    message: `This would ${what} (${label.slice(0, 120)}). The browser tools never ${what === "add to a cart" ? "add to a cart, buy" : what} on their own.`,
    remedy: "Report what you found (the item, price and total, and the page). If your owner wants it, they do it themselves: live_view {kind: \"browser\", tab} gives them a card to take control of this tab.",
  };
}

/** The refusal when what a click or key would press cannot be told. */
export function unknownTargetMessage(): { message: string; remedy: string } {
  return {
    message: "What this would press could not be read, so it is not pressed.",
    remedy: "Take a new browser_snapshot and click the control by a ref it shows; on a checkout or payment page, hand the tab to your owner with live_view.",
  };
}
