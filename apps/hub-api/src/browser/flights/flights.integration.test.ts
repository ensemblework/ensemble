/**
 * browser_flights against a real headless Chromium and local flight sites (skipped without Chromium):
 * Google Flights showing a check moves on to ixigo, whose fares draw themselves late and whose sort by price is
 * chosen only once its own fields show the route and day; on another route a 404 and a page of another route
 * move on to Kayak; nothing from a page that failed, no screenshot,
 * no tab left open; browser_shop refuses flights and a day that is not a date is refused before
 * anything opens.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { BrowserBroker } from "../broker.js";
import { findChromium } from "../chromium.js";
import { runBrowserTool } from "../tools.js";
import { flightsSummary, searchFlights } from "./index.js";

const chromium = findChromium({ headless: true });
const skip = chromium ? false : "no Chromium on this computer (run `ensemble capture setup`)";
const TODAY = new Date("2026-11-30T06:00:00Z");

const page = (title: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body style="font:16px sans-serif">${body}</body></html>`;
/** ixigo's tile, one line per element as its text reads. */
const ixigoTile = (airline: string, flight: string, leaves: string, arrives: string, to: string, price: string) =>
  `<div class="tile" data-price="${price.replace(/\D/g, "")}"><p>${airline}</p><p>${flight}</p><h6>${leaves}</h6><p>BLR</p><p>2h 50m</p><p>Non-stop</p><h6>${arrives}</h6><p>${to}</p><h6>${price}</h6><button>Book</button><button>Lock Price @₹519</button></div>`;
/** ixigo's page: its own route and day fields, its sort by price (a see-through radio over its label, as ixigo draws it), and tiles drawn late. */
const ixigo = (to: string, city: string, tiles: string) =>
  page(
    "Flight Results",
    `<p>From</p><p data-testid="originId">BLR - Bengaluru</p><p>To</p><p data-testid="destinationId">${to} - ${city}</p><p>Departure</p><p data-testid="departureDate">Fri, 04 Dec</p>
    <div style="position:relative;width:220px;height:44px"><span style="display:inline-flex;max-width:0;opacity:0"><input type="radio" name="oneWayType" value="cheapest" style="position:absolute;inset:0;width:100%;height:100%;opacity:0;z-index:1;margin:0" onchange="fetch('/ixigo-sorted'); const list = document.getElementById('list'); [...list.children].sort((a, b) => Number(a.dataset.price) - Number(b.dataset.price)).forEach((tile) => list.appendChild(tile))"></span><div><p>Price</p><p>Low to High</p></div></div>
    <div id="list"><p>Loading flights…</p></div><script>setTimeout(() => { document.getElementById("list").innerHTML = ${JSON.stringify(tiles)}; }, 800)</script>`,
  );

let server: Server;
/** How many times ixigo's sort by price was chosen. */
let sorts = 0;
let base = "";
let root = "";

test.before(async () => {
  root = mkdtempSync(join(tmpdir(), "ensemble-flights-"));
  server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://x");
    const send = (html: string, status = 200) => {
      response.writeHead(status, { "content-type": "text/html; charset=utf-8" });
      response.end(html);
    };
    if (url.pathname === "/ixigo-sorted") {
      sorts += 1;
      return send("sorted");
    }
    const toDel = /DEL/.test(url.search) || /-DEL\//.test(url.pathname);
    if (url.pathname.startsWith("/google/travel/flights")) {
      // To Delhi Google shows its traffic check; to Mumbai, an error page.
      return toDel ? send(page("Google", "<p>Our systems have detected unusual traffic from your computer network.</p>")) : send(page("404. That’s an error.", "<p>404. That’s an error. The requested URL was not found on this server.</p>"), 404);
    }
    if (url.pathname.startsWith("/ixigo/search/result/flight")) {
      // To Mumbai it opens Delhi's results: another route.
      return toDel
        ? send(ixigo("DEL", "New Delhi", ixigoTile("Akasa Air", "QP1811", "04:10", "07:00", "DEL", "₹9,801") + ixigoTile("IndiGo", "6E836", "05:35", "08:25", "DEL", "₹9,973")))
        : send(ixigo("DEL", "New Delhi", ixigoTile("IndiGo", "6E836", "05:35", "08:25", "DEL", "₹9,973")));
    }
    if (url.pathname.startsWith("/kayak/flights/BLR-BOM/2026-12-04")) {
      return send(page("BLR to BOM, 4/12", `<p>Bengaluru</p><p>Mumbai</p><p>Fri 4/12</p><div><p>06:10 – 07:55</p><p>BLRBengaluru Intl</p><p>-</p><p>BOMChhatrapati Shivaji Intl</p><p>direct</p><p>1h 45m</p><p>Akasa Air</p><p>₹ 5,234</p><button>Select</button></div>`));
    }
    return send(page("Not here", "<p>Page not found</p>"), 404);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.after(async () => {
  server?.closeAllConnections();
  await new Promise((resolve) => server?.close(resolve));
  if (root) rmSync(root, { recursive: true, force: true });
});

function setup(name: string) {
  const evidenceDir = join(root, "evidence", name);
  mkdirSync(evidenceDir, { recursive: true });
  const broker = new BrowserBroker({ dataHome: join(root, `data-${name}`) });
  broker.operation(`job-${name}`, { evidenceDir });
  return { broker, operation: `job-${name}`, evidenceDir };
}

const bases = () => ({ google: `${base}/google`, ixigo: `${base}/ixigo`, kayak: `${base}/kayak` });

test("browser_flights: a check on Google Flights moves on to ixigo's late fares; a 404 and another route move on to Kayak; never a fare, link or picture from a page that failed", { skip, timeout: 180_000 }, async () => {
  const { broker, operation, evidenceDir } = setup("flights");
  try {
    const delhi = await searchFlights(broker, operation, { from: "Bengaluru (BLR)", to: "DEL", date: "Friday 4 December 2026" }, { bases: bases(), today: TODAY, waitMs: 6_000 });
    assert.equal(delhi.date, "2026-12-04");
    assert.deepEqual(delhi.sources.map((source) => [source.source, source.status]), [["google", "human_check"], ["ixigo", "ok"]], "Kayak is not needed once ixigo answers");
    assert.equal(sorts, 1, "ixigo's sort by price, chosen once its own fields showed the route and the day");
    assert.deepEqual(delhi.cheapest.map((fare) => [fare.airline, fare.flight, fare.depart, fare.arrive, fare.price, fare.source]), [
      ["Akasa Air", "QP1811", "04:10", "07:00", 9801, "ixigo"],
      ["IndiGo", "6E836", "05:35", "08:25", 9973, "ixigo"],
    ]);
    const summary = flightsSummary(delhi);
    assert.match(summary, /1\. Akasa Air QP1811 04:10 → 07:00, nonstop, 2h 50m: ₹9,801 \(ixigo\)/);
    assert.match(summary, /- Google Flights: skipped: it showed an unusual-traffic block\./);
    assert.doesNotMatch(summary, /\/google\/travel/, "the page that failed is not given as a source");

    const mumbai = await searchFlights(broker, operation, { from: "BLR", to: "Mumbai", date: "2026-12-04" }, { bases: bases(), today: TODAY, waitMs: 6_000 });
    assert.deepEqual(
      mumbai.sources.map((source) => [source.source, source.status, source.note ?? null, source.fares.length]),
      [
        ["google", "not_found", "an error page (HTTP 404)", 0],
        ["ixigo", "wrong_page", "it shows another route, not BLR to BOM", 0],
        ["kayak", "ok", null, 1],
      ],
    );
    assert.deepEqual(mumbai.cheapest.map((fare) => [fare.airline, fare.depart, fare.arrive, fare.price, fare.source]), [["Akasa Air", "06:10", "07:55", 5234, "Kayak"]]);
    assert.equal(sorts, 1, "never chosen on a page of another route");
    assert.deepEqual(readdirSync(evidenceDir), [], "no screenshot of any page");
    assert.deepEqual(await broker.list(operation), [], "every tab is closed after it is read");
  } finally {
    await broker.shutdown();
  }
});

test("browser_flights is refused a day that is not a date before anything opens; browser_shop refuses flights", { skip, timeout: 60_000 }, async () => {
  const { broker, operation } = setup("flights-input");
  try {
    const day = await runBrowserTool(broker, "browser_flights", { from: "BLR", to: "DEL", date: "next Friday" }, { operation });
    assert.ok(!day.ok && day.error.code === "bad_input" && /is not a day: give it as 2026-12-04/.test(day.error.message), JSON.stringify(day));
    const same = await runBrowserTool(broker, "browser_flights", { from: "DEL", to: "New Delhi", date: "2099-12-04" }, { operation });
    assert.ok(!same.ok && /DEL is both where from and where to/.test(same.error.message), JSON.stringify(same));
    const shop = await runBrowserTool(broker, "browser_shop", { query: "cheapest one-way flights BLR to DEL on 4 December" }, { operation });
    assert.ok(!shop.ok && /browser_shop compares products in stores, not flights: use browser_flights/.test(shop.error.message), JSON.stringify(shop));
    assert.deepEqual(await broker.list(operation), [], "nothing was opened");
  } finally {
    await broker.shutdown();
  }
});
