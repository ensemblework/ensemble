/**
 * `browser_flights`, the pure part: airports and dates as the owner writes them, the flight sites' own
 * date-specific search links, and fares read from what a results page shows (Google Flights' result
 * labels; any other site's result tiles, by their text: an airline, two times, a duration and a price).
 * A page that is not the fare list asked for (a captcha, a sign-in wall, an error page, another route
 * or date, by the site's own search fields) is classed as such and gives no fares. Look only: nothing here books
 * or types; a site's own sort by price, once the buy guard lets it, is the one control chosen on its page.
 */
import { humanCheck } from "../human-check.js";
import { parseHtml, querySelector, querySelectorAll, textOf, type HtmlElement } from "../html.js";
import { moneyClick } from "../risky.js";

export type Cabin = "economy" | "premium" | "business" | "first";
export type Airport = { code: string | null; city: string };
export type FlightAsk = { from: Airport; to: Airport; date: string; adults: number; cabin: Cabin };

export type Fare = {
  airline: string;
  /** "AI2516", when the site shows it. */
  flight?: string;
  /** 24-hour local times, "05:35". */
  depart: string;
  arrive: string;
  /** Days after the departure day it lands (an overnight flight: 1). */
  arriveDays?: number;
  duration?: string;
  /** 0 for nonstop. */
  stops?: number;
  price: number;
  priceText: string;
  currency: string;
};

export type PageStatus = "ok" | "human_check" | "sign_in" | "not_found" | "wrong_page" | "unconfirmed" | "no_fares";

/** Airports by the names people use for their cities. */
const CITIES: Record<string, string> = {
  bengaluru: "BLR", bangalore: "BLR", delhi: "DEL", "new delhi": "DEL", mumbai: "BOM", bombay: "BOM", chennai: "MAA", madras: "MAA",
  hyderabad: "HYD", kolkata: "CCU", calcutta: "CCU", pune: "PNQ", ahmedabad: "AMD", goa: "GOI", kochi: "COK", cochin: "COK", jaipur: "JAI",
  lucknow: "LKO", guwahati: "GAU", chandigarh: "IXC", srinagar: "SXR", thiruvananthapuram: "TRV", trivandrum: "TRV", indore: "IDR", patna: "PAT",
  bhubaneswar: "BBI", varanasi: "VNS", coimbatore: "CJB", mangaluru: "IXE", mangalore: "IXE", nagpur: "NAG",
  dubai: "DXB", singapore: "SIN", london: "LHR", "new york": "JFK", "san francisco": "SFO", "los angeles": "LAX", paris: "CDG", frankfurt: "FRA",
  "hong kong": "HKG", bangkok: "BKK", "kuala lumpur": "KUL", doha: "DOH", "abu dhabi": "AUH", tokyo: "HND", sydney: "SYD", toronto: "YYZ",
};
const CODE_CITY: Record<string, string> = Object.fromEntries(Object.entries(CITIES).reverse().map(([city, code]) => [code, city.replace(/\b\w/g, (letter) => letter.toUpperCase())]));
/** Airports in India: their fares are asked in rupees. */
export const INDIA = new Set(["BLR", "DEL", "BOM", "MAA", "HYD", "CCU", "PNQ", "AMD", "GOI", "GOX", "COK", "JAI", "LKO", "GAU", "IXC", "SXR", "TRV", "IDR", "PAT", "BBI", "VNS", "CJB", "IXE", "NAG", "HDO", "DXN"]);

/** "BLR", "Bengaluru", "Bengaluru (BLR)": its code (when known) and its city. */
export function airportOf(text: string): Airport {
  const value = text.trim();
  const code = /\(([A-Z]{3})\)/.exec(value)?.[1] ?? (/^[A-Za-z]{3}$/.test(value) ? value.toUpperCase() : null);
  const city = value.replace(/\([A-Z]{3}\)/, "").trim();
  if (code) return { code, city: CODE_CITY[code] ?? (city.length > 3 ? city : code) };
  const known = CITIES[city.toLowerCase().replace(/\s+/g, " ")];
  return { code: known ?? null, city };
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** The date where this computer is (its owner's), as YYYY-MM-DD; `timeZone` for tests. */
export function localDay(now = new Date(), timeZone?: string): string {
  return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", ...(timeZone ? { timeZone } : {}) }).format(now);
}

/** The day asked for as YYYY-MM-DD: "2026-12-04", "4 December 2026", "Friday, Dec 4 2026", "04/12/2026" (day first); null when it names no day of a year from 2000 to 2100. */
export function flightDate(text: string, today = new Date(), timeZone?: string): string | null {
  const value = text.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  const make = (year: number, month: number, day: number) => {
    if (year < 2000 || year > 2100) return null;
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? `${year}-${pad(month)}-${pad(day)}` : null;
  };
  if (iso) return make(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const numeric = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value);
  if (numeric) return make(Number(numeric[3]), Number(numeric[2]), Number(numeric[1]));
  const lower = value.toLowerCase().replace(/,/g, " ");
  const month = MONTHS.findIndex((name) => new RegExp(`\\b${name.slice(0, 3)}(?:${name.slice(3)})?\\b`).test(lower));
  const day = /\b(\d{1,2})(?:st|nd|rd|th)?\b(?!\d)/.exec(lower.replace(/\b\d{4}\b/, " "))?.[1];
  if (month < 0 || !day) return null;
  const year = /\b(\d{4})\b/.exec(lower)?.[1];
  if (year) return make(Number(year), month + 1, Number(day));
  // No year: the next such day from today, where this computer is.
  const local = localDay(today, timeZone);
  const thisYear = Number(local.slice(0, 4));
  const candidate = make(thisYear, month + 1, Number(day));
  if (candidate && candidate >= local) return candidate;
  return make(thisYear + 1, month + 1, Number(day));
}

/** The day to search, or why not: from today (this computer's date) to a year ahead, when flights are on sale. */
export function flightDay(text: string, today = new Date(), timeZone?: string): { date: string } | { error: string } {
  const date = flightDate(text, today, timeZone);
  if (!date) return { error: `“${text.slice(0, 40)}” is not a day: give it as 2026-12-04 (work out “next Friday” from today's date first).` };
  const local = localDay(today, timeZone);
  if (date < local) return { error: `${date} has passed: give a day from today on.` };
  const limit = new Date(`${local}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() + 366);
  if (date > limit.toISOString().slice(0, 10)) return { error: `${date} is more than a year ahead: flights are not on sale that far ahead.` };
  return { date };
}

/** How results pages write the day ("04 Dec", "Dec 4", "December 4", "4/12", "2026-12-04"). */
export function dateForms(date: string): RegExp {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const long = MONTHS[month - 1]!;
  const short = long.slice(0, 3);
  const d = `0?${day}`;
  return new RegExp(
    [`${year}-0?${month}-${d}\\b`, `\\b${d}(?:st|nd|rd|th)? ${short}(?:${long.slice(3)})?\\b`, `\\b${short}(?:${long.slice(3)})?\\.? ${d}\\b(?!:)`, `\\b${d}/0?${month}\\b`, `\\b0?${month}/${d}\\b`].join("|"),
    "i",
  );
}

/** What a results page's own fields say it searched: its route and its day. */
export type OwnFields = { from: string; to: string; date: string };

export type FlightSource = {
  id: string;
  name: string;
  url: (ask: FlightAsk) => string | null;
  /** The site's own search fields (its form, its route header, its title), never words elsewhere on the page. */
  fields: (doc: HtmlElement, title: string) => OwnFields | null;
  /** The site's own sort-by-price control, where its link cannot ask for it: the one thing chosen on its page. */
  sort?: string;
};

const compactDate = (date: string) => date.split("-").reverse().join("");
const CABIN_IXIGO: Partial<Record<Cabin, string>> = { economy: "e", business: "b" };
const CABIN_KAYAK: Record<Cabin, string> = { economy: "", premium: "/premium", business: "/business", first: "/first" };

/** The flight sites, in the order they are read: date-specific search links, no forms. */
export const FLIGHT_SOURCES: readonly FlightSource[] = [
  {
    id: "google",
    name: "Google Flights",
    // Its query chips: "Where from? Bengaluru BLR", "Where to? New Delhi DEL", and the Departure field's "Fri, Dec 4".
    fields: (doc) => {
      const from = querySelector(doc, "input[aria-label^='Where from?']")?.attrs["aria-label"];
      const to = querySelector(doc, "input[aria-label^='Where to?']")?.attrs["aria-label"];
      const date = querySelector(doc, "input[aria-label='Departure']")?.attrs.value;
      return from && to && date ? { from, to, date } : null;
    },
    url: (ask) => {
      const words = `Flights to ${ask.to.code ?? ask.to.city} from ${ask.from.code ?? ask.from.city} on ${ask.date} oneway${ask.cabin === "economy" ? "" : ` ${ask.cabin === "premium" ? "premium economy" : ask.cabin}`}${ask.adults > 1 ? ` ${ask.adults} adults` : ""}`;
      const rupees = ask.from.code && ask.to.code && INDIA.has(ask.from.code) && INDIA.has(ask.to.code);
      return `https://www.google.com/travel/flights?q=${encodeURIComponent(words)}${rupees ? "&curr=INR" : ""}&hl=en`;
    },
  },
  {
    id: "ixigo",
    name: "ixigo",
    fields: (doc) => {
      const read = (id: string) => {
        const node = querySelector(doc, `[data-testid='${id}']`);
        return node ? textOf(node).trim() : "";
      };
      const [from, to, date] = [read("originId"), read("destinationId"), read("departureDate")];
      return from && to && date ? { from, to, date } : null;
    },
    sort: "input[name='oneWayType'][value='cheapest']",
    url: (ask) => (ask.from.code && ask.to.code && CABIN_IXIGO[ask.cabin] ? `https://www.ixigo.com/search/result/flight?from=${ask.from.code}&to=${ask.to.code}&date=${compactDate(ask.date)}&adults=${ask.adults}&children=0&infants=0&class=${CABIN_IXIGO[ask.cabin]}&source=Search%20Form` : null),
  },
  {
    id: "kayak",
    name: "Kayak",
    // Its title names what it searched: "BLR to DEL, 4/12".
    fields: (_doc, title) => {
      const found = /^([A-Z]{3}) to ([A-Z]{3}), (\d{1,2}\/\d{1,2})\b/.exec(title.trim());
      return found ? { from: found[1]!, to: found[2]!, date: found[3]! } : null;
    },
    url: (ask) => {
      if (!ask.from.code || !ask.to.code) return null;
      const site = INDIA.has(ask.from.code) || INDIA.has(ask.to.code) ? "www.kayak.co.in" : "www.kayak.com";
      return `https://${site}/flights/${ask.from.code}-${ask.to.code}/${ask.date}${CABIN_KAYAK[ask.cabin]}${ask.adults > 1 ? `/${ask.adults}adults` : ""}?sort=price_a`;
    },
  },
];

const CURRENCIES: Array<[RegExp, string, string]> = [
  [/indian rupees?/i, "INR", "₹"],
  [/us dollars?/i, "USD", "$"],
  [/euros?/i, "EUR", "€"],
  [/british pounds?/i, "GBP", "£"],
  [/uae dirhams?/i, "AED", "AED "],
  [/singapore dollars?/i, "SGD", "S$"],
];

/** "5:35 AM" or "17:05" as "05:35" / "17:05". */
function clock(text: string): string | null {
  const found = /^(\d{1,2}):(\d{2})\s*([AaPp][Mm])?$/.exec(text.trim());
  if (!found) return null;
  let hour = Number(found[1]);
  const minute = Number(found[2]);
  if (minute > 59 || hour > 23) return null;
  if (found[3]) {
    if (hour > 12 || hour === 0) return null;
    hour = (hour % 12) + (/p/i.test(found[3]) ? 12 : 0);
  }
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

const priceText = (symbol: string, amount: number) => `${symbol}${amount.toLocaleString(symbol === "₹" ? "en-IN" : "en-US")}`;

/** Google Flights: each result's label says it all ("From 9710 Indian rupees. Nonstop flight with IndiGo. Leaves … at 5:35 AM on Friday, December 4 and arrives at … at 8:25 AM on Friday, December 4. Total duration 2 hr 50 min."). */
export function googleFares(labels: readonly string[], date: string): { fares: Fare[]; otherDays: number } {
  const [, month, day] = date.split("-").map(Number) as [number, number, number];
  const fares: Fare[] = [];
  let otherDays = 0;
  const seen = new Set<string>();
  for (const label of labels) {
    const found = /^From ([\d,]+) ([A-Za-z ]+?)\.\s+(Nonstop|(\d+) stops?) flight with (.+?)\.\s+Leaves .+? at (\d{1,2}:\d{2}\s?[AP]M) on \w+, (\w+) (\d{1,2}) and arrives at .+? at (\d{1,2}:\d{2}\s?[AP]M) on \w+, (\w+) (\d{1,2})\.\s+Total duration ([^.]+)\./.exec(label.replace(/\s+/g, " "));
    if (!found) continue;
    const leaves = MONTHS.indexOf(found[7]!.toLowerCase()) + 1;
    if (leaves !== month || Number(found[8]) !== day) {
      otherDays += 1;
      continue;
    }
    const lands = new Date(Date.UTC(2000, MONTHS.indexOf(found[10]!.toLowerCase()), Number(found[11])));
    const left = new Date(Date.UTC(2000, leaves - 1, day));
    const arriveDays = Math.round((lands.getTime() - left.getTime()) / 86_400_000);
    const currency = CURRENCIES.find(([pattern]) => pattern.test(found[2]!)) ?? [/./, found[2]!, ""];
    const amount = Number(found[1]!.replace(/,/g, ""));
    const fare: Fare = {
      airline: found[5]!.replace(/\s+and\s+/g, ", "),
      depart: clock(found[6]!)!,
      arrive: clock(found[9]!)!,
      ...(arriveDays > 0 ? { arriveDays } : {}),
      duration: found[12]!.trim(),
      stops: found[3] === "Nonstop" ? 0 : Number(found[4]),
      price: amount,
      priceText: priceText(currency[2], amount),
      currency: currency[1],
    };
    const key = `${fare.airline}|${fare.depart}|${fare.arrive}|${fare.price}`;
    if (seen.has(key)) continue;
    seen.add(key);
    fares.push(fare);
  }
  return { fares, otherDays };
}

const AIRLINES =
  /^(?:IndiGo|Air India(?: Express)?|Air-India Express|Akasa Air|SpiceJet|Vistara|Alliance Air|Star Air|Fly91|FlyBig|AirAsia(?: India| X)?|Emirates|Qatar Airways|Etihad(?: Airways)?|flydubai|Air Arabia|Lufthansa|British Airways|Virgin Atlantic|Air France|KLM|Turkish Airlines|Singapore Airlines|Scoot|Thai Airways|Malaysia Airlines|Cathay Pacific|United(?: Airlines)?|Delta(?: Air Lines)?|American(?: Airlines)?|Alaska Airlines|JetBlue|Southwest|Air Canada|Qantas|Japan Airlines|ANA|SriLankan Airlines|Bhutan Airlines|Druk Air|Nepal Airlines|US-Bangla Airlines|Biman Bangladesh Airlines|Gulf Air|Oman Air|Saudia|Kuwait Airways|[A-Z][\w-]*(?: [A-Z][\w-]*)? (?:Air|Airlines|Airways))(?:,? (?:and |\+ ?)?(?:IndiGo|Air India(?: Express)?|Akasa Air|SpiceJet|[A-Z][\w-]* (?:Air|Airlines|Airways)))*$/;
const PRICE_LINE = /^(₹|Rs\.?|INR|\$|US\$|€|£|AED|S\$)\s?(\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?|\d+)$/;
const TIME = /^(\d{1,2}:\d{2}(?:\s?[AaPp][Mm])?)(?:\s*\+(\d))?$/;
const TIME_PAIR = /^(\d{1,2}:\d{2}(?:\s?[AaPp][Mm])?)\s*[–—-]\s*(\d{1,2}:\d{2}(?:\s?[AaPp][Mm])?)(?:\s*\+(\d))?$/;
const DURATION = /^(\d{1,2})\s?h(?:r|rs)?\s?(?:(\d{1,2})\s?m(?:in)?)?$/i;
const STOPS = /^(?:non-?stop|direct|(\d) stops?)$/i;
const FLIGHT_NO = /^(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])[- ]?\d{2,4}(?:,\s*(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])[- ]?\d{2,4})*$/;
const SYMBOLS: Record<string, [string, string]> = { "₹": ["INR", "₹"], Rs: ["INR", "₹"], "Rs.": ["INR", "₹"], INR: ["INR", "₹"], $: ["USD", "$"], US$: ["USD", "$"], "€": ["EUR", "€"], "£": ["GBP", "£"], AED: ["AED", "AED "], S$: ["SGD", "S$"] };

/** Fares from a results page's text, line by line: each fare is a price alone on its line, after an airline, two times and a duration since the price before it. */
export function textFares(text: string): Fare[] {
  const lines = text.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  const fares: Fare[] = [];
  const seen = new Set<string>();
  let start = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const price = PRICE_LINE.exec(lines[index]!);
    if (!price) continue;
    const window = lines.slice(Math.max(start, index - 14), index);
    start = index + 1;
    let airline: string | null = null;
    let flight: string | undefined;
    const times: string[] = [];
    let arriveDays = 0;
    let duration: string | undefined;
    let stops: number | undefined;
    for (const line of window) {
      const pair = TIME_PAIR.exec(line);
      const time = TIME.exec(line);
      if (pair) {
        times.push(pair[1]!, pair[2]!);
        if (pair[3]) arriveDays = Number(pair[3]);
      } else if (time) {
        times.push(time[1]!);
        if (time[2]) arriveDays = Number(time[2]);
      } else if (/^\+\d day/i.test(line)) arriveDays = Number(line[1]);
      else if (DURATION.test(line)) duration ??= line;
      else if (STOPS.test(line)) stops ??= /\d/.test(line) ? Number(/\d/.exec(line)![0]) : 0;
      else if (!airline && AIRLINES.test(line)) airline = line.replace(/^Air-India Express$/, "Air India Express");
      else if (airline && !flight && FLIGHT_NO.test(line)) flight = line.replace(/\s+/g, "");
    }
    const depart = times[0] ? clock(times[0]) : null;
    const arrive = times[1] ? clock(times[1]) : null;
    if (!airline || !depart || !arrive || !duration || times.length !== 2) continue;
    const amount = Number(price[2]!.replace(/,/g, ""));
    const [currency, symbol] = SYMBOLS[price[1]!] ?? ["INR", "₹"];
    const fare: Fare = { airline, ...(flight ? { flight } : {}), depart, arrive, ...(arriveDays ? { arriveDays } : {}), duration, ...(stops !== undefined ? { stops } : {}), price: amount, priceText: priceText(symbol, amount), currency };
    const key = `${fare.airline}|${fare.flight ?? ""}|${fare.depart}|${fare.arrive}`;
    if (seen.has(key)) continue;
    seen.add(key);
    fares.push(fare);
  }
  return fares;
}

/** What a results page is: the fare list asked for, or why not (never its fares then). */
export function readFlightsPage(page: { source: string; html: string; text: string; title: string; status: number | null }, ask: FlightAsk): { status: PageStatus; note?: string; fares: Fare[] } {
  const text = page.text;
  const all = `${page.title}\n${text}`;
  const check = humanCheck({ title: page.title, text, frames: [], status: page.status });
  if (check) return { status: "human_check", note: `it showed ${check}`, fares: [] };
  if ((page.status !== null && page.status >= 400) || /\b(?:page not found|404|this page (?:doesn.t|does not|could not) (?:exist|be found)|we couldn.t find (?:that|this) page)\b/i.test(page.title) || (text.length < 1_500 && /\bpage not found\b|\b404\b/i.test(text))) {
    return { status: "not_found", note: `an error page${page.status && page.status >= 400 ? ` (HTTP ${page.status})` : ""}`, fares: [] };
  }
  const doc = parseHtml(page.html);
  let fares: Fare[];
  let otherDays = 0;
  if (page.source === "google") {
    const labels = querySelectorAll(doc, "[aria-label]").map((node) => node.attrs["aria-label"] ?? "").filter((label) => /^From [\d,]+ /.test(label));
    ({ fares, otherDays } = googleFares(labels, ask.date));
    if (!labels.length) fares = textFares(text);
  } else {
    fares = textFares(text);
  }
  // The route and the day: the site's own search fields, never words elsewhere on the page ("Popular routes …").
  const source = FLIGHT_SOURCES.find((row) => row.id === page.source);
  const own = source?.fields(doc, page.title) ?? null;
  if (!own) return { status: "unconfirmed", note: "its own route and day fields could not be read, so its fares are not used", fares: [] };
  const names = (field: string, airport: Airport) => (airport.code ? new RegExp(`\\b${airport.code}\\b`).test(field) : false) || new RegExp(`\\b${airport.city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(field);
  if (!names(own.from, ask.from) || !names(own.to, ask.to)) return { status: "wrong_page", note: `it shows another route, not ${ask.from.code ?? ask.from.city} to ${ask.to.code ?? ask.to.city}`, fares: [] };
  if (!dateForms(ask.date).test(own.date)) return { status: "wrong_page", note: `it shows another day (${own.date.trim()}), not ${ask.date}`, fares: [] };
  if (otherDays && !fares.length) return { status: "wrong_page", note: `its flights are for another day, not ${ask.date}`, fares: [] };
  if (fares.length) return { status: "ok", fares };
  if (/\b(?:log ?in|sign ?in) (?:to|and) (?:continue|see|view|get)\b|\bplease (?:log|sign) ?in\b/i.test(text)) return { status: "sign_in", note: "it asks to sign in before it shows fares", fares: [] };
  return { status: "no_fares", note: "no fares could be read from it", fares: [] };
}

/** browser_shop asked about flights. */
export const FLIGHTS_NOT_SHOP = "browser_shop compares products in stores, not flights: use browser_flights {from, to, date} (look only), which reads Google Flights and ixigo for the day.";

/** A shopping search that is really about flights, with a trip in it: two places, "flights from/to", or a route (BLR to DEL). "Flight jacket" is shopping. */
export function flightQuery(query: string, stores: readonly string[] = []): boolean {
  if (stores.some((store) => /skyscanner|kayak|ixigo|makemytrip|cleartrip|goibibo|yatra|expedia|momondo|easemytrip|google\.[a-z.]+\/travel/i.test(store))) return true;
  if (!/\bflights?\b|\bair ?fares?\b|\bfares?\b|\b(?:airline|plane|air) tickets?\b|\bone[- ]way\b|\bround[- ]trip\b/i.test(query)) return false;
  if (/\b[A-Z]{3}\s*(?:→|->|–|-|to)\s*[A-Z]{3}\b/.test(query) || /\bflights?\s+(?:from|to|between)\b/i.test(query)) return true;
  const lower = query.toLowerCase();
  const places = new Set<string>();
  for (const [city, code] of Object.entries(CITIES)) if (new RegExp(`\\b${city}\\b`).test(lower)) places.add(code);
  for (const code of query.match(/\b[A-Z]{3}\b/g) ?? []) if (CODE_CITY[code]) places.add(code);
  return places.size >= 2;
}

/** The one control browser_flights chooses on a page: a sort by price that the buy guard lets through (never "Book", never a price lock). */
export function safeSort(label: string): boolean {
  const name = label.replace(/\s+/g, " ").trim();
  return /\b(?:price|cheapest|low to high)\b/i.test(name) && !moneyClick(`button "${name}"`);
}
