/**
 * Stock quotes for the research tools, from Yahoo Finance's chart API (no key): the last price, the change and
 * % change against the previous close, the currency, the exchange and the time of the quote in the exchange's
 * own zone. Quotes only: nothing here trades or advises. Adapted from Hermes Agent's stocks client (MIT,
 * optional-skills/finance/stocks/scripts/stocks_client.py: the chart call, its fallback host and the change
 * against `previousClose`).
 */
import { researchGet, ResearchError, type ResearchReply } from "./http.js";

/** An exchange's prefix or suffix as people write it ("NSE:RELIANCE", "RELIANCE:NSE"), as Yahoo's suffix. */
const EXCHANGES: Record<string, string> = {
  NSE: ".NS",
  NSI: ".NS",
  BSE: ".BO",
  BOM: ".BO",
  NASDAQ: "",
  NMS: "",
  NYSE: "",
  NYSEARCA: "",
  NYSEAMERICAN: "",
  AMEX: "",
  BATS: "",
  OTC: "",
  LON: ".L",
  LSE: ".L",
  TSE: ".T",
  TYO: ".T",
  HKG: ".HK",
  HKEX: ".HK",
  TSX: ".TO",
  ASX: ".AX",
  ETR: ".DE",
  XETRA: ".DE",
  FRA: ".F",
  EPA: ".PA",
  AMS: ".AS",
  SWX: ".SW",
  KRX: ".KS",
  SHA: ".SS",
  SHE: ".SZ",
};
const US = new Set(["NASDAQ", "NMS", "NYSE", "NYSEARCA", "NYSEAMERICAN", "AMEX", "BATS", "OTC"]);
const SYMBOL = /^\^?[A-Z0-9][A-Z0-9.=-]{0,19}$/;

/** Yahoo's symbol for a ticker as people write it: NVDA, $NVDA, RELIANCE.NS, NSE:RELIANCE, RELIANCE:NSE, ^NSEI, BTC-USD. */
export function normalizeSymbol(input: string): string {
  let value = input.trim().toUpperCase().replace(/^\$/, "").replace(/\s+/g, "");
  const colon = /^([^:]+):([^:]+)$/.exec(value);
  if (colon) {
    // Either side may be the exchange: NSE:RELIANCE (TradingView) or RELIANCE:NSE (Google Finance).
    const [left, right] = [colon[1]!, colon[2]!];
    const exchange = EXCHANGES[left] !== undefined ? left : EXCHANGES[right] !== undefined ? right : null;
    if (!exchange) throw new ResearchError(`“${input}”: neither ${left} nor ${right} is an exchange these quotes know. Write Yahoo Finance's symbol instead (RELIANCE.NS, 7203.T, VOD.L).`);
    const ticker = exchange === left ? right : left;
    // Yahoo writes a US share class with a hyphen: BRK.B is BRK-B.
    value = US.has(exchange) ? ticker.replace(/\./g, "-") : `${ticker}${EXCHANGES[exchange]}`;
  }
  if (!SYMBOL.test(value) || value.includes("..")) throw new ResearchError(`“${input}” is not a ticker symbol. Write it as Yahoo Finance does: NVDA, RELIANCE.NS, ^NSEI, BTC-USD.`);
  return value;
}

export type Quote = {
  symbol: string;
  name: string | null;
  price: number;
  previousClose: number | null;
  change: number | null;
  changePercent: number | null;
  currency: string | null;
  exchange: string | null;
  /** When the price was set, ISO with the exchange's offset ("2026-11-27T15:29:10+05:30"). */
  marketTime: string | null;
  /** The exchange's zone, as IANA names it. */
  timeZone: string | null;
  /** Whether the time now is within the exchange's regular hours: outside them the price is the last close. */
  marketState: "open" | "closed" | "unknown";
  source: "Yahoo Finance";
  link: string;
};

type ChartMeta = {
  symbol?: string;
  currency?: string;
  exchangeName?: string;
  fullExchangeName?: string;
  regularMarketPrice?: number;
  regularMarketTime?: number;
  chartPreviousClose?: number;
  previousClose?: number;
  gmtoffset?: number;
  exchangeTimezoneName?: string;
  shortName?: string;
  longName?: string;
  priceHint?: number;
  currentTradingPeriod?: { regular?: { start?: number; end?: number } };
};

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

/** Seconds since 1970 at an offset from UTC, as ISO with that offset. */
export function zonedIso(seconds: number, offsetSeconds: number): string {
  const local = new Date((seconds + offsetSeconds) * 1000).toISOString().slice(0, 19);
  const sign = offsetSeconds < 0 ? "-" : "+";
  const minutes = Math.abs(offsetSeconds) / 60;
  return `${local}${sign}${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function quoteFrom(symbol: string, meta: ChartMeta, now: number): Quote {
  const price = meta.regularMarketPrice;
  if (typeof price !== "number") throw new ResearchError(`Yahoo Finance gave no price for ${symbol}.`);
  const previous = meta.previousClose ?? meta.chartPreviousClose ?? null;
  const places = Math.max(2, Math.min(6, meta.priceHint ?? 2));
  const regular = meta.currentTradingPeriod?.regular;
  const open = regular?.start && regular?.end ? now >= regular.start && now < regular.end : null;
  return {
    symbol: meta.symbol ?? symbol,
    name: meta.longName ?? meta.shortName ?? null,
    price,
    previousClose: previous,
    change: previous ? round(price - previous, places) : null,
    changePercent: previous ? round(((price - previous) / previous) * 100, 2) : null,
    currency: meta.currency ?? null,
    exchange: meta.fullExchangeName ?? meta.exchangeName ?? null,
    marketTime: meta.regularMarketTime ? zonedIso(meta.regularMarketTime, meta.gmtoffset ?? 0) : null,
    timeZone: meta.exchangeTimezoneName ?? null,
    marketState: open === null ? "unknown" : open ? "open" : "closed",
    source: "Yahoo Finance",
    link: `https://finance.yahoo.com/quote/${encodeURIComponent(meta.symbol ?? symbol)}`,
  };
}

const noSymbol = (symbol: string) =>
  `Yahoo Finance has no symbol ${symbol}. Check the ticker; a listing outside the US takes its exchange's suffix (RELIANCE.NS on NSE, RELIANCE.BO on BSE, VOD.L in London, 7203.T in Tokyo).`;

async function chart(symbol: string, signal?: AbortSignal): Promise<ChartMeta> {
  let last: ResearchReply | null = null;
  let failure: unknown = null;
  // Hermes's fallback: query2 when query1 will not answer.
  for (const host of ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]) {
    try {
      const reply = await researchGet(`https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1m`, { service: "Yahoo Finance", signal });
      let body: { chart?: { result?: Array<{ meta?: ChartMeta }> | null; error?: { code?: string; description?: string } | null } } = {};
      try {
        body = JSON.parse(reply.text) as typeof body;
      } catch {
        // Not JSON: judged by its status below.
      }
      const meta = body.chart?.result?.[0]?.meta;
      if (reply.status === 200 && meta) return meta;
      if (reply.status === 404 || body.chart?.error?.code === "Not Found") throw new ResearchError(noSymbol(symbol));
      last = reply;
    } catch (error) {
      if (signal?.aborted || (error instanceof ResearchError && error.message.startsWith("Yahoo Finance has no symbol"))) throw error;
      failure = error;
    }
  }
  if (last) throw new ResearchError(last.status === 429 ? "Yahoo Finance is limiting requests from this server right now. Try again in a minute." : `Yahoo Finance is unavailable right now (it answered ${last.status}). Try again in a minute.`);
  throw failure instanceof ResearchError ? failure : new ResearchError("Yahoo Finance could not be reached. Try again in a minute.");
}

/** Quotes for up to ten symbols, each on its own: one that fails is an error beside the others. */
export async function stockQuotes(symbols: readonly string[], options: { signal?: AbortSignal } = {}): Promise<{ quotes: Quote[]; errors: Array<{ symbol: string; error: string }> }> {
  const now = Math.floor(Date.now() / 1000);
  const settled = await Promise.all(
    symbols.map(async (asked) => {
      try {
        const symbol = normalizeSymbol(asked);
        return { quote: quoteFrom(symbol, await chart(symbol, options.signal), now) };
      } catch (error) {
        if (options.signal?.aborted) throw error;
        return { error: { symbol: asked.trim(), error: error instanceof Error ? error.message : String(error) } };
      }
    }),
  );
  return {
    quotes: settled.flatMap((row) => ("quote" in row && row.quote ? [row.quote] : [])),
    errors: settled.flatMap((row) => ("error" in row && row.error ? [row.error] : [])),
  };
}
