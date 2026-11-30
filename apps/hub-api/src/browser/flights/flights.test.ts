/**
 * browser_flights without a browser: airports and dates as people write them, each site's date-specific
 * link, fares read from Google Flights' result labels and ixigo's and Kayak's tiles (as they showed BLR to
 * DEL on 4 December 2026), and the pages that are not a fare list (a captcha, a 404, another route or
 * day, a sign-in wall), which never give fares; a shopping search for flights is not a store search;
 * the price lock and "Book" on a fare list stay buttons the browser never presses.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { moneyClick } from "../risky.js";
import { cheapestFares, flightsSummary, type FlightsResult, type SourceResult } from "./index.js";
import { airportOf, dateForms, flightDate, flightDay, FLIGHT_SOURCES, flightQuery, readFlightsPage, safeSort, textFares, type Fare, type FlightAsk } from "./parse.js";

const ASK: FlightAsk = { from: airportOf("BLR"), to: airportOf("DEL"), date: "2026-12-04", adults: 1, cabin: "economy" };

const page = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
/** How a page's text reads, line by line (innerText). */
const lines = (...rows: string[]) => rows.join("\n");

/** Google Flights' results: one label per flight (and each twice, as it lists them). */
const googleLabel = (price: number, stops: string, airline: string, leaves: string, arrives: string, duration: string, arrivesOn = "Friday, December 4") =>
  `From ${price} Indian rupees. ${stops} flight with ${airline}. Leaves Kempegowda International Airport Bengaluru at ${leaves} on Friday, December 4 and arrives at Indira Gandhi International Airport at ${arrives} on ${arrivesOn}. Total duration ${duration}.   Select flight`;
const GOOGLE_LABELS = [
  googleLabel(9865, "Nonstop", "Air India", "5:00 AM", "7:50 AM", "2 hr 50 min"),
  googleLabel(9710, "Nonstop", "IndiGo", "5:35 AM", "8:25 AM", "2 hr 50 min"),
  googleLabel(10051, "Nonstop", "SpiceJet", "6:10 AM", "9:00 AM", "2 hr 50 min"),
  googleLabel(9710, "Nonstop", "IndiGo", "12:30 AM", "3:25 AM", "2 hr 55 min"),
  googleLabel(12480, "1 stop", "Air India", "9:40 PM", "6:15 AM", "8 hr 35 min", "Saturday, December 5"),
];
/** Google Flights' own query fields, as its form shows them. */
const GOOGLE_FIELDS = `<input type="text" value="Bengaluru" role="combobox" aria-label="Where from? Bengaluru BLR"><input type="text" value="New Delhi" role="combobox" aria-label="Where to? New Delhi DEL"><input type="text" value="Fri, Dec 4" placeholder="Departure" aria-label="Departure">`;
const GOOGLE = {
  source: "google",
  title: "Bengaluru to New Delhi | Google Flights",
  status: 200,
  html: page("Bengaluru to New Delhi | Google Flights", `${GOOGLE_FIELDS}<ul>${[...GOOGLE_LABELS, ...GOOGLE_LABELS].map((label) => `<li class="pIav2d"><div aria-label="${label}" role="link"><span>${label.slice(0, 20)}</span></div></li>`).join("")}</ul>`),
  text: lines("One way", "1", "Economy", "Bengaluru BLR", "New Delhi DEL", "Top flights", "5:35 AM", "–", "8:25 AM", "IndiGo", "2 hr 50 min", "BLR–DEL", "Nonstop", "₹9,710", "Track prices from Bengaluru to New Delhi departing 2026-12-04", "Dec 4"),
};

/** ixigo's results: filters with prices, a strip of other days, then the tiles with their Book and Lock Price buttons. */
const IXIGO_TILE = (airline: string, flight: string, leaves: string, arrives: string, duration: string, stops: string, price: string) =>
  [airline, flight, leaves, "BLR", duration, stops, arrives, "DEL", price, "Extra ₹405 Off", "Book", "Lock Price @₹519", "Flight Details", "Fare Type", "Cabin", "Checkin", "Regular Fare", "7 kg per adult", "15 kg per adult", price, "Book"];
const IXIGO_TEXT = lines(
  "From", "BLR - Bengaluru", "To", "DEL - New Delhi", "Departure", "Fri, 04 Dec", "Travellers & Class", "1 Traveller, Economy", "Search",
  "Stops", "Non-Stop", "₹9,972", "1 Stop", "₹10,325", "Airlines", "Air India (104)", "₹10,179", "IndiGo (48)", "₹9,972",
  "Departure from Bengaluru", "Before 6AM", "₹9,972", "Thu, 03 Dec", "₹9,801", "Fri, 04 Dec", "₹9,973", "Sat, 05 Dec", "₹9,763",
  "Sort by", "179 Flights Available", "Smart", "Recommended",
  ...IXIGO_TILE("Air India", "AI2516", "05:00", "07:50", "2h 50m", "Non-stop", "₹10,179"),
  ...IXIGO_TILE("Air-India Express", "IX1040", "05:30", "08:30", "3h", "Non-stop", "₹10,273"),
  ...IXIGO_TILE("IndiGo", "6E836", "05:35", "08:25", "2h 50m", "Non-stop", "₹9,973"),
  ...IXIGO_TILE("Akasa Air", "QP1811", "04:10", "07:00", "2h 50m", "Non-stop", "₹9,801"),
  ...IXIGO_TILE("IndiGo", "6E2131, 6E504", "21:05", "08:10", "11h 5m", "1 stop", "₹11,518"),
);
const IXIGO = { source: "ixigo", title: "Flight Results", status: 200, html: page("Flight Results", `<div><p>From</p><p data-testid="originId">BLR - Bengaluru</p><p>To</p><p data-testid="destinationId">DEL - New Delhi</p><p>Departure</p><p data-testid="departureDate">Fri, 04 Dec</p></div><main>tiles</main>`), text: IXIGO_TEXT };

/** Kayak's tiles: the times first, the airline after them. Its filters show times and prices too. */
const KAYAK_TEXT = lines(
  "One-way", "Bengaluru", "New Delhi", "Fri 4/12", "1", "Results ready.",
  "Times", "Take-off from BLR", "Fri 00:00", "23:30", "Landing at DEL", "Fri 03:00", "Sun 02:30", "Airlines", "Select all", "|", "Clear all", "Air India", "₹ 9,980",
  "Cheapest", "₹ 9,465 • 2h 50m", "Compare", "06:10 – 09:00", "BLRBengaluru Intl", "-", "DELIndira Gandhi Intl", "direct", "2h 50m", "SpiceJet", "₹ 9,465", "Economy Cabin", "Select",
  "Compare", "23:45 – 02:40+1", "BLRBengaluru Intl", "-", "DELIndira Gandhi Intl", "direct", "2h 55m", "IndiGo", "₹ 9,710", "Lite", "Select",
);

test("airports, dates and each site's own link for the day", () => {
  assert.deepEqual(airportOf("BLR"), { code: "BLR", city: "Bengaluru" });
  assert.deepEqual(airportOf("Bengaluru (BLR)"), { code: "BLR", city: "Bengaluru" });
  assert.deepEqual(airportOf("Bangalore"), { code: "BLR", city: "Bangalore" });
  assert.deepEqual(airportOf("New Delhi"), { code: "DEL", city: "New Delhi" });
  assert.deepEqual(airportOf("Shillong"), { code: null, city: "Shillong" });
  const today = new Date("2026-11-30T10:00:00Z");
  assert.equal(flightDate("2026-12-04", today), "2026-12-04");
  assert.equal(flightDate("Friday 4 December 2026", today), "2026-12-04");
  assert.equal(flightDate("Dec 4, 2026", today), "2026-12-04");
  assert.equal(flightDate("04/12/2026", today), "2026-12-04", "day first");
  assert.equal(flightDate("4 Dec", today), "2026-12-04", "no year: the next 4 December");
  assert.equal(flightDate("2 Jan", today), "2027-01-02");
  assert.equal(flightDate("2026-02-30", today), null);
  assert.equal(flightDate("next Friday", today), null, "a day the node works out itself");
  const forms = dateForms("2026-12-04");
  for (const shown of ["Fri, 04 Dec", "Dec 4", "Friday, December 4", "Fri 4/12", "departing 2026-12-04"]) assert.ok(forms.test(shown), shown);
  for (const other of ["Mon, 07 Dec", "Dec 14", "14/12", "4 Jan"]) assert.ok(!forms.test(other), other);
  const urls = Object.fromEntries(FLIGHT_SOURCES.map((source) => [source.id, source.url(ASK)]));
  assert.deepEqual(urls, {
    google: "https://www.google.com/travel/flights?q=Flights%20to%20DEL%20from%20BLR%20on%202026-12-04%20oneway&curr=INR&hl=en",
    ixigo: "https://www.ixigo.com/search/result/flight?from=BLR&to=DEL&date=04122026&adults=1&children=0&infants=0&class=e&source=Search%20Form",
    kayak: "https://www.kayak.co.in/flights/BLR-DEL/2026-12-04?sort=price_a",
  });
  assert.deepEqual(FLIGHT_SOURCES.map((source) => [source.id, source.sort ?? null]), [["google", null], ["ixigo", "input[name='oneWayType'][value='cheapest']"], ["kayak", null]], "ixigo lists its own pick first: its sort by price is chosen");
  const business = { ...ASK, from: airportOf("Shillong"), adults: 2, cabin: "business" as const };
  assert.equal(FLIGHT_SOURCES[0]!.url(business), "https://www.google.com/travel/flights?q=Flights%20to%20DEL%20from%20Shillong%20on%202026-12-04%20oneway%20business%202%20adults&hl=en");
  assert.equal(FLIGHT_SOURCES[1]!.url(business), null, "ixigo's link needs both airports' codes");
});

test("Google Flights: each result's label gives the airline, times, stops, duration and price; listed twice, read once", () => {
  const read = readFlightsPage(GOOGLE, ASK);
  assert.equal(read.status, "ok");
  assert.deepEqual(
    read.fares.map((fare) => [fare.airline, fare.depart, fare.arrive, fare.arriveDays ?? 0, fare.stops, fare.duration, fare.price, fare.priceText, fare.currency]),
    [
      ["Air India", "05:00", "07:50", 0, 0, "2 hr 50 min", 9865, "₹9,865", "INR"],
      ["IndiGo", "05:35", "08:25", 0, 0, "2 hr 50 min", 9710, "₹9,710", "INR"],
      ["SpiceJet", "06:10", "09:00", 0, 0, "2 hr 50 min", 10051, "₹10,051", "INR"],
      ["IndiGo", "00:30", "03:25", 0, 0, "2 hr 55 min", 9710, "₹9,710", "INR"],
      ["Air India", "21:40", "06:15", 1, 1, "8 hr 35 min", 12480, "₹12,480", "INR"],
    ],
  );
  const undated = { ...GOOGLE, text: GOOGLE.text.replace(/\n.*2026-12-04\nDec 4$/, "") };
  assert.doesNotMatch(undated.text, /Dec 4|2026-12-04/);
  assert.equal(readFlightsPage(undated, ASK).fares.length, 5, "its form's day is a field's value, not text: the results' own labels say the day");
  const otherDay = { ...GOOGLE, html: GOOGLE.html.replace(/Friday, December 4/g, "Monday, December 7"), text: GOOGLE.text.replace(/2026-12-04|Dec 4/g, "Dec 7") };
  assert.deepEqual([readFlightsPage(otherDay, ASK).status, readFlightsPage(otherDay, ASK).fares.length], ["wrong_page", 0], "flights of another day are not this day's");
});

test("ixigo and Kayak: fares from their tiles, never from their filters or their strip of other days", () => {
  const ixigo = readFlightsPage(IXIGO, ASK);
  assert.equal(ixigo.status, "ok");
  assert.deepEqual(
    ixigo.fares.map((fare) => [fare.airline, fare.flight, fare.depart, fare.arrive, fare.stops, fare.price]),
    [
      ["Air India", "AI2516", "05:00", "07:50", 0, 10179],
      ["Air India Express", "IX1040", "05:30", "08:30", 0, 10273],
      ["IndiGo", "6E836", "05:35", "08:25", 0, 9973],
      ["Akasa Air", "QP1811", "04:10", "07:00", 0, 9801],
      ["IndiGo", "6E2131,6E504", "21:05", "08:10", 1, 11518],
    ],
  );
  assert.deepEqual(
    textFares(KAYAK_TEXT).map((fare) => [fare.airline, fare.depart, fare.arrive, fare.arriveDays ?? 0, fare.stops, fare.price]),
    [
      ["SpiceJet", "06:10", "09:00", 0, 0, 9465],
      ["IndiGo", "23:45", "02:40", 1, 0, 9710],
    ],
    "the filters' 23:30 and Fri 03:00 are not a flight",
  );
  assert.equal(readFlightsPage({ source: "kayak", title: "BLR to DEL, 4/12", status: 200, html: page("BLR to DEL, 4/12", "<main></main>"), text: KAYAK_TEXT }, ASK).status, "ok");
});

test("a captcha, a 404, another route, another day or a sign-in wall is never a fare list", () => {
  const captcha = readFlightsPage({ source: "kayak", title: "Skyscanner", status: 200, html: page("Skyscanner", "<p>Are you a person or a robot?</p>"), text: "Are you a person or a robot?\nPlease don’t take this personally - some scripts and bots are remarkably lifelike these days!" }, ASK);
  assert.deepEqual([captcha.status, captcha.fares.length], ["human_check", 0]);
  const missing = readFlightsPage({ source: "kayak", title: "Page not found | KAYAK", status: 404, html: page("Page not found", "<h1>404</h1>"), text: "Page not found\nWe couldn't find that page.\nBLR DEL Dec 4" }, ASK);
  assert.deepEqual([missing.status, missing.note], ["not_found", "an error page (HTTP 404)"]);
  // Yatra opened another route: Bengaluru to Mumbai, with fares of its own.
  const route = readFlightsPage({ ...IXIGO, html: IXIGO.html.replace("DEL - New Delhi", "BOM - Mumbai"), text: IXIGO.text.replace(/DEL - New Delhi/g, "BOM - Mumbai").replace(/\nDEL\n/g, "\nBOM\n") }, ASK);
  assert.deepEqual([route.status, route.fares.length, route.note], ["wrong_page", 0, "it shows another route, not BLR to DEL"]);
  const day = readFlightsPage({ ...IXIGO, html: IXIGO.html.replace("Fri, 04 Dec", "Mon, 07 Dec") }, ASK);
  assert.deepEqual([day.status, day.fares.length, day.note], ["wrong_page", 0, "it shows another day (Mon, 07 Dec), not 2026-12-04"], "its strip of other days names 4 Dec, but its search is for the 7th");
  const wall = readFlightsPage({ source: "kayak", title: "BLR to DEL, 4/12", status: 200, html: page("BLR to DEL, 4/12", "<p>Log in to see fares</p>"), text: "BLR to DEL\nFri 4/12\nLog in to see fares" }, ASK);
  assert.deepEqual([wall.status, wall.fares.length], ["sign_in", 0]);
});

test("route and day by the site's own fields, never by words elsewhere on the page", () => {
  // A deals page that names the route and the day in its text, with one fare: not the fare list asked for.
  const deals = { source: "ixigo", title: "Cheap flights", status: 200, html: page("Cheap flights", "<h2>Popular routes</h2>"), text: lines("Popular routes", "BLR to DEL", "4 Dec", "IndiGo", "6E836", "05:35", "BLR", "2h 50m", "Non-stop", "08:25", "DEL", "₹3,999") };
  assert.deepEqual([readFlightsPage(deals, ASK).status, readFlightsPage(deals, ASK).fares.length], ["unconfirmed", 0]);
  assert.equal(readFlightsPage(deals, ASK).note, "its own route and day fields could not be read, so its fares are not used");
  const noFields = { ...GOOGLE, html: GOOGLE.html.replace(GOOGLE_FIELDS, "") };
  assert.equal(readFlightsPage(noFields, ASK).status, "unconfirmed", "Google's results without its query fields");
  const otherRoute = { ...GOOGLE, html: GOOGLE.html.replace("Where to? New Delhi DEL", "Where to? Mumbai BOM") };
  assert.deepEqual([readFlightsPage(otherRoute, ASK).status, readFlightsPage(otherRoute, ASK).note], ["wrong_page", "it shows another route, not BLR to DEL"]);
  const otherDay = { ...GOOGLE, html: GOOGLE.html.replace('value="Fri, Dec 4"', 'value="Mon, Dec 7"') };
  assert.equal(readFlightsPage(otherDay, ASK).status, "wrong_page");
  assert.equal(readFlightsPage({ source: "kayak", title: "BLR to BOM, 4/12", status: 200, html: page("BLR to BOM, 4/12", "<main></main>"), text: KAYAK_TEXT }, ASK).status, "wrong_page", "Kayak's own title names its route and day");
});

test("fares in another currency are never ranked against the owner's: each currency apart, the owner's first", () => {
  const fare = (airline: string, depart: string, price: number, currency: string, symbol: string): Fare => ({ airline, depart, arrive: "08:25", price, priceText: `${symbol}${price}`, currency });
  const sources: SourceResult[] = [
    { source: "google", name: "Google Flights", status: "ok", url: "https://g.example", fares: [fare("IndiGo", "05:35", 120, "USD", "$"), fare("Akasa Air", "04:10", 450, "USD", "$")] },
    { source: "ixigo", name: "ixigo", status: "ok", url: "https://i.example", fares: [fare("IndiGo", "05:35", 9973, "INR", "₹"), fare("Akasa Air", "04:10", 9801, "INR", "₹"), fare("Air India", "05:00", 30000, "INR", "₹")] },
  ];
  const ranked = cheapestFares(sources, "INR", 5);
  assert.equal(ranked.currency, "INR");
  assert.deepEqual(ranked.cheapest.map((row) => [row.airline, row.price, row.source]), [["Akasa Air", 9801, "ixigo"], ["IndiGo", 9973, "ixigo"], ["Air India", 30000, "ixigo"]], "ixigo's rupee fares are not dropped for Google's dollar ones");
  assert.deepEqual(ranked.otherCurrencies.map((row) => [row.airline, row.price, row.currency]), [["IndiGo", 120, "USD"], ["Akasa Air", 450, "USD"]]);
  assert.equal(cheapestFares(sources, null, 5).currency, "INR", "with no currency of the owner's: the one most fares are in");
});

test("the day: the computer's own date decides what has passed; a year from 2000 to 2100, at most a year ahead", () => {
  // 20:00 UTC on 30 November is already 1 December in India.
  const evening = new Date("2026-11-30T20:00:00Z");
  assert.deepEqual(flightDay("2026-11-30", evening, "Asia/Kolkata"), { error: "2026-11-30 has passed: give a day from today on." });
  assert.deepEqual(flightDay("2026-12-01", evening, "Asia/Kolkata"), { date: "2026-12-01" });
  assert.deepEqual(flightDay("2026-11-30", evening, "America/New_York"), { date: "2026-11-30" }, "still the 30th in New York");
  assert.deepEqual(flightDay("4 Dec", evening, "Asia/Kolkata"), { date: "2026-12-04" });
  assert.equal(flightDate("0026-12-04"), null);
  assert.equal(flightDate("9999-12-31"), null);
  assert.match((flightDay("2028-01-15", evening, "Asia/Kolkata") as { error: string }).error, /^2028-01-15 is more than a year ahead/);
  assert.match((flightDay("next Friday", evening, "Asia/Kolkata") as { error: string }).error, /is not a day: give it as 2026-12-04/);
});

test("the one control chosen on a fare list is a sort by price, and only if the buy guard lets it", () => {
  assert.equal(safeSort("Price Low to High"), true);
  assert.equal(safeSort("Cheapest"), true);
  assert.equal(safeSort("Book"), false);
  assert.equal(safeSort("Lock Price @₹519"), false, "a price lock names a price but buys");
  assert.equal(safeSort("Fastest Shortest First"), false, "not a sort by price");
});

test("the summary: the cheapest fares with their site, each source's outcome, and nothing from a page that failed", () => {
  const google = readFlightsPage(GOOGLE, ASK);
  const result: FlightsResult = {
    from: ASK.from,
    to: ASK.to,
    date: ASK.date,
    adults: 1,
    cabin: "economy",
    sources: [
      { source: "google", name: "Google Flights", status: "ok", url: FLIGHT_SOURCES[0]!.url(ASK)!, fares: google.fares },
      { source: "kayak", name: "Kayak", status: "human_check", url: "https://www.kayak.co.in/flights/BLR-DEL/2026-12-04?sort=price_a", note: "it showed a robot check", fares: [] },
    ],
    currency: "INR",
    otherCurrencies: [],
    cheapest: [...google.fares].sort((a, b) => a.price - b.price || a.depart.localeCompare(b.depart)).slice(0, 3).map((fare) => ({ ...fare, source: "Google Flights", url: FLIGHT_SOURCES[0]!.url(ASK)! })),
  };
  const text = flightsSummary(result);
  assert.match(text, /^One-way flights BLR → DEL on Fri 4 Dec 2026, 1 adult, economy\. Look only: nothing was booked or entered\.\n/);
  assert.match(text, /\n1\. IndiGo 00:30 → 03:25, nonstop, 2 hr 55 min: ₹9,710 \(Google Flights\)\n2\. IndiGo 05:35 → 08:25, nonstop, 2 hr 50 min: ₹9,710 \(Google Flights\)\n3\. Air India 05:00 → 07:50, nonstop, 2 hr 50 min: ₹9,865 \(Google Flights\)\n/);
  assert.match(text, /- Google Flights: 5 fares read, https:\/\/www\.google\.com\/travel\/flights\?q=/);
  assert.match(text, /- Kayak: skipped: it showed a robot check\./);
  assert.doesNotMatch(text, /kayak\.co\.in/, "a page that failed is not given as a source");
});

test("a shopping search that is about flights goes to browser_flights; the fare list's Book and Lock Price stay unpressed", () => {
  assert.ok(flightQuery("One-way economy flights Bengaluru BLR to Delhi DEL 4 December 2026 1 adult"));
  assert.ok(flightQuery("cheapest", ["skyscanner.co.in", "kayak.co.in"]));
  assert.ok(flightQuery("BLR to DEL fares"));
  assert.ok(flightQuery("cheapest flights from Bengaluru"));
  assert.ok(flightQuery("flights to Delhi on Friday"));
  assert.ok(flightQuery("airfare Mumbai Goa December"));
  assert.ok(!flightQuery("PS5 Slim disc console"));
  assert.ok(!flightQuery("Nike Air Max shoes", ["amazon"]));
  for (const thing of ["flight jacket", "MA-1 flight jacket men", "Flight simulator joystick", "drone flight controller", "flight case for a DJ mixer", "Fare Evasion vinyl"]) assert.ok(!flightQuery(thing, ["amazon"]), thing);
  assert.equal(moneyClick('button "Book"'), "book");
  assert.equal(moneyClick('button "Continue to payment"'), "buy or pay");
  assert.equal(moneyClick('button "Lock Price @₹519"'), "buy or pay", "a paid fare lock is a purchase");
  assert.equal(moneyClick('button "Lock this fare for ₹349"'), "buy or pay");
  assert.equal(moneyClick('button "Select flight"'), null, "choosing a flight to look at buys nothing");
});
