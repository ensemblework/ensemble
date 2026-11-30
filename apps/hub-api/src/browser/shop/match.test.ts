/**
 * Which listing is the product asked for (browser_shop): store names for one product ("PS5",
 * "PlayStation 5"), what a model number or chassis says (CFI-2116A01Y, "E Chassis"), the disc drive,
 * bundles and accessories kept out, and the stores' own tiles as Flipkart, Amazon.in and Croma showed
 * them for a PS5 search in November 2026.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { parseHtml, querySelector, textOf } from "../html.js";
import { asksForPincode, pincodeStock, shopSummary, type ShopResult } from "./index.js";
import { matchOffer, productQuery, readTitle, whatWasListed } from "./match.js";
import { rankOffers, recipeOffers, storeOffers, type Offer } from "./offers.js";
import { recipeFor } from "./recipes.js";

/** The owner's words for shop-ps5, as the node passes them on. */
const OWNER = "Sony PlayStation 5 Slim disc edition console standalone no bundle";

/** A Flipkart result tile, in its generated class names. */
const flipkart = (id: string, slug: string, title: string, price: string, extra = "") =>
  `<div data-id="${id}"><div class="RGLWAk"><a href="/${slug}/p/itm${id.slice(0, 8).toLowerCase()}?pid=${id}&amp;lid=LST${id}&amp;marketplace=FLIPKART&amp;srno=s_1_1"><img alt="${title}"/>${extra}</a><a class="pIpigb" title="${title}" href="/${slug}/p/itm${id.slice(0, 8).toLowerCase()}?pid=${id}&amp;lid=LST${id}">${title.slice(0, 40)}...</a><a href="/${slug}/p/itm${id.slice(0, 8).toLowerCase()}?pid=${id}"><div class="QiMO5r"><div class="hZ3P6w">${price}</div></div></a><div><span>Add to Compare</span></div></div></div>`;

/** Flipkart's results for "ps5 console": the Slim disc and digital by model number, look-alikes and other devices. */
const FLIPKART_CONSOLE = [
  flipkart("GMCHPBNJAP2BPAXK", "sony-ps5-console-cfi-2116a01y-1-tb-astros-playroom", "SONY PS5 Console (CFI-2116A01Y) 1 TB with ASTRO’s PLAYROOM", "₹69,990", "<div>Bestseller</div>"),
  flipkart("GMCHQ6ZMYDVAXVR3", "sony-ps5-console-digital-cfi-2116b01y-825-gb-astros-playroom", "SONY PS5 Console Digital (CFI-2116B01Y) 825 GB with ASTRO’S Playroom", "₹64,990", `<div class="HZ0E6r">Only few left</div>`),
  flipkart("GVRGVWY8XGXBWBNE", "sony-playstation-vr-2-headset", "SONY PlayStation VR 2 Headset Motion Controller | Brand New PSVR2|Next Generation VR2 NA GB", "₹49,449"),
  flipkart("ACCGZPORTAL00001", "sony-playstation-portal-remote-player-ps5-console", "SONY PlayStation Portal™ Remote Player For PS5® Console", "₹31,990"),
  flipkart("CGEHMGG6C4AZZPR1", "styleneste-gs5-pro-ultra-gaming-console", "StyleNeste GS5 Pro Ultra Gaming Console 64 GB with Pre-Installed Retro Games", "₹4,988"),
  flipkart("ACCDRIVE00000001", "playstation-sony-ps5-disk-drive-ultra-hd-blu-ray", "Playstation Sony PS5 Disk Drive Ultra HD Blu-ray| Essential ps5 accessories for ps5 Digital ( Slim & Pro ) Mode", "₹12,149"),
].join("");

/** Flipkart's results for the owner's own words: bundles, the Pro and accessories, but not the console alone. */
const FLIPKART_WORDS = [
  flipkart("GMCH6S3SEBEHWBDW", "sony-ps5-console-disc-fortnite-bundle-slim-1-tb-yes", "SONY PS5 Console Disc - Fortnite Bundle (Slim) 1 TB with Yes", "₹54,990", `<span class="fRrrYo">Currently unavailable</span>`),
  flipkart("GMCHPROCOMBO0001", "playstation-ps5-pro-2-tb-ssd-console-disc-drive-combo", "Playstation PS5 Pro 2 TB SSD Console+Disc Drive Combo-The Ultimate Play Station 5 Power PS5 Pro Play with PS5 Games", "₹1,24,199", `<span class="fRrrYo">Currently unavailable</span>`),
  flipkart("GMCH1208BUNDLE01", "sony-ps5-standard-dualsense-bundle-cfi-1208a01r-825gb-ssd-gb", "SONY PS5 Standard DualSense Bundle CFI-1208A01R 825GB SSD GB", "₹58,990", `<span class="fRrrYo">Currently unavailable</span>`),
  flipkart("ACCH2RY2P3KYPGXW", "bmjking-ps5-slim-disc-console-wireless-controller-full-set", "BMJKING PS5 Slim Disc Console and Wireless Controller, Full Set Protective Skin Gaming Accessory Kit", "₹587"),
  flipkart("ACCSTANDANUKIRTI", "anukirti-gaming-console-stand-ps5-slim-disc-accessory-kit", "ANUKIRTI Gaming Console Stand for PS5 Slim Disc Gaming Accessory Kit", "₹289"),
].join("");

/** An Amazon.in result card: the brand on a line of its own above the title. */
const amazon = (asin: string, brand: string, title: string, price: string, extra = "", sponsored = false) =>
  `<div role="listitem" data-asin="${asin}" data-component-type="s-search-result"><div data-cy="title-recipe">${brand ? `<div class="a-row"><h2 class="a-size-mini s-line-clamp-1"><span class="a-size-medium a-color-base">${brand}</span></h2></div>` : ""}<a class="a-link-normal s-line-clamp-3" href="/${title.split(" ").slice(0, 4).join("-")}/dp/${asin}/ref=sr_1_3?keywords=ps5"><h2 aria-label="${sponsored ? "Sponsored Ad - " : ""}${title}" class="a-size-medium"><span>${title}</span></h2></a></div>${price ? `<div data-cy="price-recipe"><span class="a-price"><span class="a-offscreen">${price}</span></span></div>` : ""}${extra}</div>`;

const AMAZON_IN = `<div class="s-main-slot">${[
  amazon("B0G1HJKVVS", "OIVO INDIA", "OIVO INDIA Dust Protective Cover for PS5 Slim Console Accessories Case , Anti Scratch Waterproof Sleeve Compatible for Sony PlayStation 5 Slim Digital & Disc Edition", "₹649", "", true),
  amazon("B0CL5HJNLM", "", "Disc Drive For PS5 Digital Edition Consoles (slim)", "₹13,990"),
  amazon("B0HJR4QJL6", "", "Sony PS5 PlayStation 5 Slim - Disc Edition + GTA VI Special Edition Extra Controller", "₹93,990", "<span>No featured offers available</span>"),
  amazon("B0CWH7FCFX", "ZORBES", "Desk Stand for PS5 Slim/Pro Console, Horizontal Stand for PS5", "₹779"),
  amazon("B0GNMKL3VP", "", "Sony PlayStation5 Gaming Console (Slim) | Disc Edition - 1TB", "", `<div data-cy="availability-recipe"><span>Currently unavailable.</span></div>`),
].join("")}</div>`;

/** A Croma tile: the price, and its stock at Croma's own default pincode. */
const croma = (id: string, title: string, price: string) =>
  `<li class="product-item"><div class="cp-product typ-plp plp-srp-typ" id="${id}" data-testid="product-id"><div class="product-info"><h3 class="product-title plp-prod-title"><a href="/${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}/p/${id}">${title}</a></h3><div class="cp-price main-product-price"><span class="amount plp-srp-new-amount" data-testid="new-price"> ${price} </span><div class="tax-text">(Incl. all Taxes)</div></div><div class="fullfil" data-testid="fullfil-id"><div class="fullfil-band"><div class="leftmost"><span class="not-available-text">Not Available at pincode <span class="delivery-pincode-text">Mumbai, 400049</span> </span></div></div></div></div></div></li>`;

const CROMA = `<header><div class="add-pincode-header-prompt"><span class="add-pincode-message">Update pincode for best prices and offers</span><button type="button" class="add-pincode-link">Add Pincode</button></div></header><main><p>Results for "ps5 slim disc" (16)</p><ul id="product-list-back" class="product-list" data-testid="product-list">${[
  croma("319631", "SONY God Of War Ragnarok For PS5 (Action Games, Standard Edition, 50668668)", "₹2,099"),
  croma("325325", "SONY PlayStation 5 1TB SSD Disc Edition E Chassis ARV Gaming Console with Pre-loaded ASTRO’s Playroom (White)", "₹69,990"),
  croma("275186", "SONY PlayStation 5 825GB SSD Digital Edition Slim Gaming Console (White)", "₹64,990"),
  croma("322191", "SONY Dual Sense PlayStation 5 1TB SSD Standard Gaming Console Bundle (White)", "₹58,190"),
].join("")}</ul></main>`;

const read = (store: string, html: string) => {
  const recipe = recipeFor(store)!;
  return recipeOffers(parseHtml(html), recipe, recipe.origin);
};

test("PS5 listings by what they say: model numbers, chassis, Disc or Digital, bundles; accessories, other devices and look-alikes are not the console", () => {
  const sees = (title: string) => {
    const reading = readTitle(title);
    return [reading.family, reading.kind, reading.model, reading.drive, reading.bundle !== null];
  };
  assert.deepEqual(sees("SONY PS5 Console (CFI-2116A01Y) 1 TB with ASTRO’s PLAYROOM"), ["ps5", "product", "slim", "disc", false], "Astro's Playroom comes on every PS5: not a bundle");
  assert.deepEqual(sees("SONY PS5 Console Digital (CFI-2116B01Y) 825 GB with ASTRO’S Playroom"), ["ps5", "product", "slim", "digital", false]);
  assert.deepEqual(sees("SONY PlayStation 5 1TB SSD Disc Edition E Chassis ARV Gaming Console with Pre-loaded ASTRO’s Playroom (White)"), ["ps5", "product", "slim", "disc", false], "the E chassis is a Slim");
  assert.deepEqual(sees("Sony PlayStation5 Gaming Console (Slim) | Disc Edition - 1TB"), ["ps5", "product", "slim", "disc", false]);
  assert.deepEqual(sees("PlayStation®5 console – 1TB"), ["ps5", "product", null, null, false]);
  assert.deepEqual(sees("Sony PlayStation 5 Slim"), ["ps5", "product", "slim", null, false]);
  assert.deepEqual(sees("SONY PlayStation 5 825GB SSD Digital Edition Slim Gaming Console (White)"), ["ps5", "product", "slim", "digital", false]);
  assert.deepEqual(sees("SONY PS5 Standard DualSense Bundle CFI-1208A01R 825GB SSD GB"), ["ps5", "product", "original", "disc", true]);
  assert.deepEqual(sees("Playstation PS5 Pro 2 TB SSD Console+Disc Drive Combo-The Ultimate Play Station 5 Power PS5 Pro Play with PS5 Games"), ["ps5", "product", "pro", null, true]);
  assert.deepEqual(sees("SONY PS5 Console Disc - Fortnite Bundle (Slim) 1 TB with Yes"), ["ps5", "product", "slim", "disc", true]);
  assert.deepEqual(sees("Sony PS5 PlayStation 5 Slim - Disc Edition + GTA VI Special Edition Extra Controller"), ["ps5", "product", "slim", "disc", true]);
  for (const title of [
    "Disc Drive For PS5 Digital Edition Consoles (slim)",
    "Playstation Sony PS5 Disk Drive Ultra HD Blu-ray| Essential ps5 accessories for ps5 Digital ( Slim & Pro ) Mode",
    "BMJKING PS5 Slim Disc Console and Wireless Controller, Full Set Protective Skin Gaming Accessory Kit",
    "ANUKIRTI Gaming Console Stand for PS5 Slim Disc Gaming Accessory Kit",
    "OIVO INDIA Dust Protective Cover for PS5 Slim Console Accessories Case",
    "SONY PlayStation VR 2 Headset Motion Controller | Brand New PSVR2|Next Generation VR2 NA GB",
    "SONY PlayStation Portal™ Remote Player For PS5® Console",
    "SONY PS5 DualSense Wireless Controller Bluetooth Gamepad",
    "SONY God Of War Ragnarok For PS5 (Action Games, Standard Edition, 50668668)",
    "Cricket 26 | Standard Edition | Playstation 5",
    "StyleNeste GS5 Pro Dash X Limited Edition for PS5 64 GB with Action-Adventure, Action, Fighting, Racing",
  ]) {
    assert.notEqual(readTitle(title).kind, "product", title);
  }
  assert.equal(readTitle("StyleNeste GS5 Pro Ultra Gaming Console 64 GB with Pre-Installed Retro Games").family, null, "a GS5 look-alike is no PS5");
});

test("the owner's words: what each store is searched for, the broader search when they find nothing, and what the listing must be", () => {
  const asked = productQuery(OWNER);
  assert.equal(asked.search, "Sony PlayStation 5 Slim disc edition console", "instructions to the shopper are not search words");
  assert.equal(asked.broad, "PS5 console");
  assert.equal(asked.wanted, "the PS5 Slim with a disc drive, not a bundle");
  assert.equal(productQuery("Sony PlayStation 5 Slim, disc edition (the console alone, not a bundle)").search, "Sony PlayStation 5 Slim disc edition console");
  assert.equal(productQuery("PS5 console").broad, null, "already the broad search");
  assert.equal(productQuery("PS5 Digital Edition").wanted, "the PS5 Digital Edition, without a disc drive");
  assert.equal(productQuery("PS5 controller").broad, null, "an accessory asked for is searched as it is");
  assert.equal(productQuery("Sony WH-1000XM5 headphones").broad, null);
  assert.equal(productQuery("Xbox Series X disc edition").broad, "Xbox Series X");
});

test("Flipkart: the Slim with a disc drive is chosen by its model number, and says why; the Digital, the Pro, bundles and accessories are not it", () => {
  const ranked = rankOffers(read("flipkart", FLIPKART_CONSOLE + FLIPKART_WORDS), OWNER, 5);
  const best = ranked[0]!;
  assert.deepEqual([best.title, best.price, best.url], ["SONY PS5 Console (CFI-2116A01Y) 1 TB with ASTRO’s PLAYROOM", 69990, "https://www.flipkart.com/sony-ps5-console-cfi-2116a01y-1-tb-astros-playroom/p/itmgmchpbnj?pid=GMCHPBNJAP2BPAXK"]);
  assert.deepEqual(best.match, { fit: "match", why: "CFI-2116A01Y: the Slim with a disc drive" });
  assert.equal(ranked.filter((offer) => offer.match?.fit === "match").length, 1);
  const digital = ranked.find((offer) => offer.title.includes("CFI-2116B01Y"))!;
  assert.deepEqual(digital.match, { fit: "other", why: "CFI-2116B01Y: the Slim Digital Edition, without a disc drive" });
  assert.equal(digital.availability, "Only few left");
  const fortnite = ranked.find((offer) => offer.title.includes("Fortnite"))!;
  assert.deepEqual(fortnite.match, { fit: "other", why: "a bundle (Fortnite Bundle)" });
  assert.ok(!ranked.some((offer) => /VR 2|Portal|GS5|Disk Drive|Skin|\bStand\b/.test(offer.title)), "accessories, other devices and look-alikes stay out");
  const pro = read("flipkart", FLIPKART_WORDS).find((offer) => offer.title.includes("PS5 Pro"))!;
  assert.equal(pro.price, 124199, "₹1,24,199 is read whole");
  // The owner's words alone find no console without a bundle on Flipkart: browser_shop then searches "PS5 console" there.
  assert.ok(!rankOffers(read("flipkart", FLIPKART_WORDS), OWNER, 5).some((offer) => offer.match?.fit === "match"));
  assert.equal(whatWasListed(read("flipkart", FLIPKART_WORDS), OWNER), "3 bundles and 2 accessories or other devices");
});

test("Amazon.in: a card's title is the product's, not its brand line; sponsored ads say so; the bundle and the add-on drive are not the console", () => {
  const offers = read("amazon.in", AMAZON_IN);
  assert.deepEqual(
    offers.map((offer) => [offer.title, offer.price, Boolean(offer.sponsored)]),
    [
      ["OIVO INDIA Dust Protective Cover for PS5 Slim Console Accessories Case , Anti Scratch Waterproof Sleeve Compatible for Sony PlayStation 5 Slim Digital & Disc Edition", 649, true],
      ["Disc Drive For PS5 Digital Edition Consoles (slim)", 13990, false],
      ["Sony PS5 PlayStation 5 Slim - Disc Edition + GTA VI Special Edition Extra Controller", 93990, false],
      ["Desk Stand for PS5 Slim/Pro Console, Horizontal Stand for PS5", 779, false],
      ["Sony PlayStation5 Gaming Console (Slim) | Disc Edition - 1TB", null, false],
    ],
  );
  const ranked = rankOffers(offers, OWNER, 5);
  assert.deepEqual(
    ranked.map((offer) => [offer.title, offer.match]),
    [
      ["Sony PlayStation5 Gaming Console (Slim) | Disc Edition - 1TB", { fit: "match", why: "Slim, Disc Edition: the Slim with a disc drive" }],
      ["Sony PS5 PlayStation 5 Slim - Disc Edition + GTA VI Special Edition Extra Controller", { fit: "other", why: "a bundle (+ GTA VI Special Edition Extra Controller)" }],
    ],
  );
  assert.equal(ranked[0]!.availability, "Currently unavailable.");
});

test("Croma: the E chassis disc edition is the Slim; stock there depends on the pincode, never “out of stock”", () => {
  const recipe = recipeFor("croma")!;
  const doc = parseHtml(CROMA);
  const ranked = rankOffers(storeOffers(doc, recipe, recipe.origin).offers, OWNER, 5);
  assert.deepEqual(
    ranked.map((offer) => [offer.title, offer.price, offer.match?.fit]),
    [
      ["SONY PlayStation 5 1TB SSD Disc Edition E Chassis ARV Gaming Console with Pre-loaded ASTRO’s Playroom (White)", 69990, "match"],
      ["SONY PlayStation 5 825GB SSD Digital Edition Slim Gaming Console (White)", 64990, "other"],
      ["SONY Dual Sense PlayStation 5 1TB SSD Standard Gaming Console Bundle (White)", 58190, "other"],
    ],
  );
  assert.equal(ranked[0]!.match?.why, "E Chassis, Disc Edition: the Slim with a disc drive");
  assert.equal(ranked[0]!.availability, "Not Available at pincode Mumbai, 400049");
  const text = textOf(querySelector(doc, "body") ?? doc);
  assert.equal(asksForPincode(text), true);
  assert.equal(asksForPincode("Delivering to Bengaluru 560076 Update location"), false, "Amazon has a place already");
  assert.equal(pincodeStock("Not Available at pincode Mumbai, 400049"), "Stock depends on your pincode (shown without yours: “Not Available at pincode Mumbai, 400049”)");
  assert.equal(pincodeStock("Currently unavailable"), "Stock depends on your pincode (shown without yours: “Currently unavailable”)");
  assert.equal(pincodeStock(undefined), "Stock depends on your pincode");
  assert.equal(pincodeStock("Only few left"), "Only few left");
});

test("the summary names the listing chosen and why, and says plainly when a store lists none", () => {
  const flipkartOffers = rankOffers(read("flipkart", FLIPKART_CONSOLE), OWNER, 3);
  const result: ShopResult = {
    query: OWNER,
    location: { label: "India", country: "IN" },
    stores: [
      { store: "flipkart", name: "Flipkart", status: "ok", url: "https://www.flipkart.com/search?q=PS5%20console", offers: flipkartOffers, searched: ["Sony PlayStation 5 Slim disc edition console", "PS5 console"], mode: "browser" },
      { store: "amazon.in", name: "Amazon (amazon.in)", status: "no_results", url: "https://www.amazon.in/s?k=PS5%20console", offers: rankOffers(read("amazon.in", AMAZON_IN), OWNER, 5).filter((offer) => offer.match?.fit === "other"), note: "Couldn't confirm a PS5 Slim with a disc drive, not a bundle at Amazon (amazon.in): none of the 14 listings read is it (13 accessories or other devices and 1 bundle); the closest are given.", searched: ["Sony PlayStation 5 Slim disc edition console", "PS5 console"], mode: "browser" },
    ],
    files: [],
  };
  const text = shopSummary(result);
  assert.match(text, /^Searched 2 stores for “Sony PlayStation 5 Slim disc edition console standalone no bundle” \(India\)\. Wanted: the PS5 Slim with a disc drive, not a bundle\./);
  assert.match(text, /- Flipkart: best match: SONY PS5 Console \(CFI-2116A01Y\) 1 TB with ASTRO’s PLAYROOM: ₹69,990 \(listed, no out-of-stock mark\) https:\/\/www\.flipkart\.com\/\S+ \[CFI-2116A01Y: the Slim with a disc drive\]/);
  assert.match(text, /not it: SONY PS5 Console Digital \(CFI-2116B01Y\) 825 GB with ASTRO’S Playroom: ₹64,990 \(Only few left\) \S+ \[CFI-2116B01Y: the Slim Digital Edition, without a disc drive\]/);
  assert.match(text, /Searched “Sony PlayStation 5 Slim disc edition console”, then “PS5 console”\./);
  assert.match(text, /- Amazon \(amazon\.in\): no results\. not it: Sony PS5 PlayStation 5 Slim - Disc Edition \+ GTA VI Special Edition Extra Controller: ₹93,990 .*\[a bundle \(\+ GTA VI Special Edition Extra Controller\)\]\. Couldn't confirm a PS5 Slim with a disc drive, not a bundle at Amazon/);
});

test("a match first, then close ones; nothing an owner did not ask for when the product is known", () => {
  const offer = (title: string, extra: Partial<Offer> = {}): Offer => ({ title, price: 1, priceText: "₹1", currency: "INR", url: null, ...extra });
  const ranked = rankOffers([offer("PlayStation®5 console – 1TB"), offer("PS5 Slim Console Disc Edition"), offer("Renewed PS5 Slim Disc Edition Console")], "PS5 Slim disc", 3);
  assert.deepEqual(ranked.map((row) => [row.title, row.match?.fit]), [
    ["PS5 Slim Console Disc Edition", "match"],
    ["Renewed PS5 Slim Disc Edition Console", "close"],
    ["PlayStation®5 console – 1TB", "close"],
  ]);
  assert.equal(ranked[2]!.match?.why, "a PS5; its title does not say which model, nor whether it has a disc drive");
});

test("one letter and every number count: Series X is not Series S, iPhone 15 is not 15 Pro or 150; a tier the owner did not name is close, never the match", () => {
  const offer = (title: string): Offer => ({ title, price: 1, priceText: "₹1", currency: "INR", url: null });
  const xbox = rankOffers([offer("Microsoft Xbox Series S 512GB Console"), offer("Microsoft Xbox Series X 1TB Console")], "Xbox Series X", 3);
  assert.deepEqual(xbox.map((row) => [row.title, row.match?.fit]), [["Microsoft Xbox Series X 1TB Console", "match"], ["Microsoft Xbox Series S 512GB Console", "close"]]);
  assert.notEqual(matchOffer(offer("Microsoft Xbox Series S 512GB Console"), "Xbox Series X").fit, "match");
  const iphone = rankOffers([offer("Apple iPhone 15 Pro 128GB"), offer("Apple iPhone 15 128GB (Black)"), offer("Apple iPhone 15 Plus 128GB"), offer("Apple iPhone 14 128GB"), offer("Apple iPhone 150 Silicone Case")], "iPhone 15 128GB", 5);
  assert.equal(iphone[0]!.title, "Apple iPhone 15 128GB (Black)");
  assert.deepEqual(iphone.filter((row) => row.match?.fit === "match").map((row) => row.title), ["Apple iPhone 15 128GB (Black)"]);
  assert.deepEqual(matchOffer(offer("Apple iPhone 15 Pro 128GB"), "iPhone 15 128GB"), { ...matchOffer(offer("Apple iPhone 15 Pro 128GB"), "iPhone 15 128GB"), fit: "close", why: "its title adds “Pro”" });
  assert.equal(matchOffer(offer("Apple iPhone 15 Plus 128GB"), "iPhone 15 128GB").why, "its title adds “Plus”");
  assert.notEqual(matchOffer(offer("Apple iPhone 14 128GB"), "iPhone 15 128GB").fit, "match", "14 is not 15");
  assert.notEqual(matchOffer(offer("Apple iPhone 150 Silicone Case"), "iPhone 15 128GB").fit, "match");
  assert.equal(matchOffer(offer("Apple iPhone 15 Pro 128GB"), "iPhone 15 Pro").fit, "match", "the tier asked for");
  assert.equal(matchOffer(offer("Apple iPhone 15 (128GB) - Black"), "iPhone 15 128 GB").fit, "match", "a size and its unit, together or apart");
  assert.equal(matchOffer(offer("Apple iPhone 15 (128 GB) - Black"), "iPhone 15 128GB").fit, "match");
  assert.deepEqual([matchOffer(offer("Sony PlayStation 5 Pro Console 2TB"), "PS5 console").fit, matchOffer(offer("Sony PlayStation 5 Pro Console 2TB"), "PS5 console").why], ["close", "the PS5 Pro; the owner did not ask for the Pro"]);
});

test("a console with games is a bundle, not an accessory; a pack is a bundle; an accessory pack stays an accessory", () => {
  assert.deepEqual([readTitle("PlayStation 5 Slim with 2 Games").kind, readTitle("PlayStation 5 Slim with 2 Games").bundle], ["product", "with 2 Games"]);
  assert.deepEqual([readTitle("Sony PS5 Slim Console - Marvel's Spider-Man 2 Pack").kind, readTitle("Sony PS5 Slim Console - Marvel's Spider-Man 2 Pack").bundle], ["product", "2 Pack"]);
  assert.equal(readTitle("PS5 Controller Charging Dock Twin Pack").kind, "accessory");
  assert.equal(readTitle("Charging Stand for PS5 Slim with 2 Controller Slots").kind, "accessory");
  const ranked = rankOffers([{ title: "PlayStation 5 Slim with 2 Games", price: 64990, priceText: "₹64,990", currency: "INR", url: null }], OWNER, 3);
  assert.deepEqual(ranked.map((row) => [row.match?.fit, row.match?.why]), [["other", "a bundle (with 2 Games)"]]);
});
