/**
 * Clicks that spend money or commit to a purchase, booking or subscription (docs/25 §Browser tools): no agent
 * makes one by itself through the browser tools. A node hands the tab to its owner instead (live_view), and a
 * coding agent's run says it could not. `web_task` (node/web-task.ts) stops on these and on deletes and posts.
 */

/** Words that commit wherever they are: a button or a link. */
const COMMITS = /\b(?:place (?:your |my |the )?order|order now|pay now|pay securely|proceed to (?:pay|payment|checkout|book(?:ing)?)|check ?out|complete (?:purchase|order|booking|reservation|payment)|confirm (?:order|payment|purchase|booking|reservation|and pay)|add to (?:cart|bag|basket|trolley)|buy now|book now|reserve now|subscribe(?: now)?|start (?:my |a |your )?(?:free )?trial)\b/i;
/** Words that commit on a button (a link with them usually opens a product or offer page). */
const COMMITS_ON_BUTTONS = /\b(?:buy|purchase|pay|book|reserve|upgrade|order)\b/i;

/** The line of an accessibility snapshot that names `ref`, without the ref itself. */
export function refLabel(snapshot: string, ref: string): string {
  const line = snapshot.split("\n").find((row) => row.includes(`[ref=${ref}]`)) ?? "";
  return line.replace(/\[ref=[^\]]+\]/g, "").replace(/^\s*-\s*/, "").replace(/:\s*$/, "").trim();
}

/** What clicking an element with this label (`button "Place order"`) would commit to, or null. */
export function moneyClick(label: string): string | null {
  const text = label.trim();
  if (!text) return null;
  const link = /^link\b/i.test(text);
  const match = COMMITS.exec(text) ?? (link ? null : COMMITS_ON_BUTTONS.exec(text));
  if (!match) return null;
  return /book|reserv/i.test(match[0]) ? "book" : /subscri|trial|upgrade/i.test(match[0]) ? "subscribe" : /cart|bag|basket|trolley/i.test(match[0]) ? "add to a cart" : "buy or pay";
}

/** The refusal for such a click, with what the agent does instead. */
export function moneyClickMessage(what: string, label: string): { message: string; remedy: string } {
  return {
    message: `This click would ${what} (${label.slice(0, 120)}). The browser tools never ${what === "add to a cart" ? "add to a cart, buy" : what} on their own.`,
    remedy: "Report what you found (the item, price and total, and the page). If your owner wants it, they do it themselves: live_view {kind: \"browser\", tab} gives them a card to take control of this tab.",
  };
}
