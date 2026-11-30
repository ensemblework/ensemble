/**
 * `browser_flights`: one-way fares for a route and a day, look only. Each flight site's own
 * date-specific search link (parse.ts `FLIGHT_SOURCES`) opens in its own tab: Google Flights and ixigo
 * together, then Kayak only while neither has given fares. A page is read
 * until its fare list stops growing; one that is a captcha, a sign-in wall, an error page, another
 * route or another day, or that never shows fares, is skipped with why and gives nothing: no fares, no
 * screenshot. Nothing is typed, booked or signed in to, and nothing is clicked but a site's own sort by price
 * (ixigo's, which its link cannot ask for), once its own fields confirm the route and day and the buy guard lets it;
 * every tab is closed after it is read. Fares are ranked in one currency, never across currencies.
 */
import { BrowserError, isLoopbackUrl, type BrowserBroker } from "../broker.js";
import { airportOf, flightDay, FLIGHT_SOURCES, INDIA, readFlightsPage, safeSort, type Airport, type Cabin, type Fare, type FlightAsk, type PageStatus } from "./parse.js";

export type FlightsInput = { from: string; to: string; date: string; adults?: number; cabin?: Cabin; max?: number; profile?: string };
export type SourceStatus = PageStatus | "timeout" | "error";
export type SourceResult = { source: string; name: string; status: SourceStatus; url: string; note?: string; fares: Fare[] };
export type CheapFare = Fare & { source: string; url: string };
export type FlightsResult = {
  from: Airport;
  to: Airport;
  date: string;
  adults: number;
  cabin: Cabin;
  sources: SourceResult[];
  /** The currency the fares are ranked in. */
  currency: string | null;
  cheapest: CheapFare[];
  /** Fares in other currencies: never ranked against those, since no conversion is known. */
  otherCurrencies: CheapFare[];
};

export type FlightsOptions = {
  /** Tests: a site's origin replaced (`{google: "http://127.0.0.1:4000/google"}`), its path and query kept. */
  bases?: Record<string, string>;
  /** The whole call's time (default 120 s). */
  deadlineMs?: number;
  /** How long one site may take to show its fares (default: the site's own). */
  waitMs?: number;
  today?: Date;
  /** Tests: the time zone whose date is "today" (default this computer's). */
  timeZone?: string;
};

/** Read together first; the others only when neither gave fares. */
const FIRST = new Set(["google", "ixigo"]);
/** How long each site takes to show its fares, at most. */
const WAIT_MS: Record<string, number> = { google: 15_000, ixigo: 25_000, kayak: 25_000 };

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Fri 4 Dec 2026". */
function dayName(date: string): string {
  const day = new Date(`${date}T12:00:00Z`);
  return `${WEEKDAYS[day.getUTCDay()]} ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]} ${day.getUTCFullYear()}`;
}

function fareLine(fare: CheapFare, index: number): string {
  const stops = fare.stops === undefined ? "" : `, ${fare.stops === 0 ? "nonstop" : `${fare.stops} stop${fare.stops === 1 ? "" : "s"}`}`;
  const next = fare.arriveDays ? ` (+${fare.arriveDays} day${fare.arriveDays === 1 ? "" : "s"})` : "";
  return `${index + 1}. ${fare.airline}${fare.flight ? ` ${fare.flight}` : ""} ${fare.depart} → ${fare.arrive}${next}${stops}${fare.duration ? `, ${fare.duration}` : ""}: ${fare.priceText} (${fare.source})`;
}

/**
 * The cheapest fares of the sites that answered, in one currency: the owner's (`preferred`) when any fare is in it, else
 * the one most fares are in. Fares in other currencies are kept apart, never compared, since no conversion is known.
 * The same flight on two sites counts once, at its lower fare in that currency.
 */
export function cheapestFares(results: readonly SourceResult[], preferred: string | null, max: number): { currency: string | null; cheapest: CheapFare[]; otherCurrencies: CheapFare[] } {
  const all = results.filter((result) => result.status === "ok").flatMap((result) => result.fares.map((fare) => ({ ...fare, source: result.name, url: result.url })));
  const counts = new Map<string, number>();
  for (const fare of all) counts.set(fare.currency, (counts.get(fare.currency) ?? 0) + 1);
  const currency = preferred && counts.has(preferred) ? preferred : ([...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null);
  const best = (fares: CheapFare[]) => {
    const kept = new Map<string, CheapFare>();
    for (const fare of fares) {
      const key = `${fare.currency}|${fare.airline}|${fare.depart}|${fare.arrive}`;
      const seen = kept.get(key);
      if (!seen || fare.price < seen.price) kept.set(key, fare);
    }
    return [...kept.values()].sort((a, b) => a.currency.localeCompare(b.currency) || a.price - b.price || a.depart.localeCompare(b.depart));
  };
  return { currency, cheapest: best(all.filter((fare) => fare.currency === currency)).slice(0, max), otherCurrencies: best(all.filter((fare) => fare.currency !== currency)).slice(0, max) };
}

/** What the node reads: the cheapest fares with their site, then each site's outcome. A site that failed is named, never linked. */
export function flightsSummary(result: FlightsResult): string {
  const where = (airport: Airport) => airport.code ?? airport.city;
  const lines = [`One-way flights ${where(result.from)} → ${where(result.to)} on ${dayName(result.date)}, ${result.adults} adult${result.adults === 1 ? "" : "s"}, ${result.cabin}. Look only: nothing was booked or entered.`];
  if (result.cheapest.length) {
    lines.push("Cheapest first:");
    lines.push(...result.cheapest.map(fareLine));
  } else {
    lines.push("No fares could be read: every site below was skipped. Say so; never give a fare from memory or from another day.");
  }
  if (result.otherCurrencies.length) {
    lines.push(`In other currencies, not compared with the fares above (no conversion is known):`);
    lines.push(...result.otherCurrencies.map(fareLine));
  }
  for (const source of result.sources) {
    lines.push(source.status === "ok" ? `- ${source.name}: ${source.fares.length} fare${source.fares.length === 1 ? "" : "s"} read, ${source.url}` : `- ${source.name}: skipped: ${source.note ?? source.status.replace("_", " ")}.`);
  }
  return lines.join("\n");
}

/** browser_flights for one operation. */
export async function searchFlights(broker: BrowserBroker, operation: string, input: FlightsInput, options: FlightsOptions = {}): Promise<FlightsResult> {
  const from = airportOf(input.from);
  const to = airportOf(input.to);
  if (!from.city || !to.city) throw new BrowserError("bad_input", "Say where from and where to: an airport code (BLR) or a city.");
  if (from.code && from.code === to.code) throw new BrowserError("bad_input", `${from.code} is both where from and where to.`);
  // Today is this computer's date, its owner's, not UTC's.
  const day = flightDay(input.date, options.today ?? new Date(), options.timeZone);
  if ("error" in day) throw new BrowserError("bad_input", day.error);
  const date = day.date;
  const ask: FlightAsk = { from, to, date, adults: input.adults ?? 1, cabin: input.cabin ?? "economy" };
  const max = Math.min(Math.max(1, input.max ?? 5), 10);
  const profile = input.profile ?? "default";
  const deadline = Date.now() + (options.deadlineMs ?? 120_000);
  const left = () => deadline - Date.now();
  const sources = FLIGHT_SOURCES.map((source) => {
    const url = source.url(ask);
    const base = options.bases?.[source.id];
    if (!url || !base) return { source, url };
    const real = new URL(url);
    return { source, url: `${base}${real.pathname}${real.search}` };
  }).filter((row): row is { source: (typeof FLIGHT_SOURCES)[number]; url: string } => row.url !== null);
  if (broker.loopbackOnly(operation) && sources.some((row) => !isLoopbackUrl(row.url))) throw new BrowserError("refused", "This work has the internet off: the browser opens only this computer's own addresses (localhost).");

  const read = async ({ source, url }: (typeof sources)[number]): Promise<SourceResult> => {
    const base = { source: source.id, name: source.name, url, fares: [] as Fare[] };
    if (left() < 10_000) return { ...base, status: "timeout", note: "not read: the call ran out of time" };
    let tab: string | null = null;
    try {
      const opened = await broker.open(operation, url, { profile, clean: true });
      tab = opened.tab;
      if (opened.error) return { ...base, status: /timeout/i.test(opened.error) ? "timeout" : "error", note: `it did not load (${opened.error.slice(0, 160)})` };
      const page = broker.pageFor(operation, opened.tab);
      const until = Date.now() + Math.min(options.waitMs ?? WAIT_MS[source.id] ?? 20_000, left() - 5_000);
      let last: ReturnType<typeof readFlightsPage> = { status: "no_fares", fares: [] };
      let count = -1;
      let sorted = !source.sort;
      for (;;) {
        const check = await broker.humanCheck(operation, opened.tab, { status: opened.status }).catch(() => null);
        if (check) return { ...base, status: "human_check", note: `it showed ${check}` };
        const [html, text, title] = await Promise.all([page.content().catch(() => ""), page.locator("body").innerText({ timeout: 2_000 }).catch(() => ""), page.title().catch(() => "")]);
        last = readFlightsPage({ source: source.id, html, text, title, status: opened.status }, ask);
        // Its own sort by price, once its own fields confirm the route and the day, and only as a click the buy guard lets through.
        if (!sorted && (last.status === "ok" || last.status === "no_fares")) {
          sorted = true;
          const control = page.locator(source.sort!).first();
          const label = (await control.locator("xpath=ancestor::div[1]").innerText({ timeout: 2_000 }).catch(() => "")).trim();
          if (label && safeSort(label) && (await control.check({ timeout: 3_000 }).then(() => true, () => false))) {
            count = -1;
            await page.waitForTimeout(800);
            continue;
          }
        }
        // An error page says so at once; a fare list is read once it stops growing; anything else waits for its fares until the site's time is up.
        if (last.status === "human_check" || last.status === "not_found") break;
        if (last.status === "ok" && last.fares.length === count) break;
        count = last.status === "ok" ? last.fares.length : -1;
        if (Date.now() >= until) break;
        if (count > 0) await page.mouse.wheel(0, 1_500).catch(() => undefined);
        await page.waitForTimeout(1_000);
      }
      if (last.status === "ok") return { ...base, status: "ok", fares: last.fares };
      if (last.status === "no_fares") return { ...base, status: "timeout", note: `its fares did not come within ${Math.round((options.waitMs ?? WAIT_MS[source.id] ?? 20_000) / 1000)} s` };
      return { ...base, status: last.status, ...(last.note ? { note: last.note } : {}) };
    } catch (error) {
      return { ...base, status: "error", note: error instanceof Error ? error.message.split("\n")[0]!.slice(0, 200) : String(error) };
    } finally {
      if (tab) await broker.close(operation, tab).catch(() => undefined);
    }
  };

  const results = await Promise.all(sources.filter((row) => FIRST.has(row.source.id)).map(read));
  for (const row of sources.filter((item) => !FIRST.has(item.source.id))) {
    if (results.some((result) => result.status === "ok")) break;
    results.push(await read(row));
  }
  // Rupees between Indian airports, as Google Flights' link asks for them.
  const preferred = from.code && to.code && INDIA.has(from.code) && INDIA.has(to.code) ? "INR" : null;
  const ranked = cheapestFares(results, preferred, max);
  return { from, to, date, adults: ask.adults, cabin: ask.cabin, sources: results, ...ranked };
}
