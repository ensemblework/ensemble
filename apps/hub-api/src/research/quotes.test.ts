/**
 * hub_stock_quote (research/quotes.ts): quotes from Yahoo Finance's chart API, the price, the change and the % change
 * against the previous close, the currency and exchange, and the time of the quote in the exchange's own zone.
 * Quotes only: it never trades and gives no advice. Yahoo is faked; no network, no database.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import "../runtime/test-env.js";
import { fakeNetwork, json, type FakeNetwork } from "./testing.js";

const { researchTools } = await import("../assistant/tools/research.js");
const { normalizeSymbol } = await import("./quotes.js");

const tool = researchTools.find((entry) => entry.name === "hub_stock_quote")!;
const quote = (symbols: string[]) => tool.run({} as never, tool.input.parse({ symbols }));

let network: FakeNetwork | null = null;
afterEach(() => network?.restore());

/** Yahoo's chart answer, as it shapes it for one symbol. */
const chart = (meta: Record<string, unknown>) =>
  json({
    chart: {
      result: [
        {
          meta: {
            instrumentType: "EQUITY",
            priceHint: 2,
            dataGranularity: "1m",
            range: "1d",
            currentTradingPeriod: { regular: meta.regular ?? { start: 0, end: 0, gmtoffset: meta.gmtoffset } },
            ...meta,
          },
          timestamp: [1795773540],
          indicators: { quote: [{ close: [1382.6] }] },
        },
      ],
      error: null,
    },
  });

const NVDA = { currency: "USD", symbol: "NVDA", exchangeName: "NMS", fullExchangeName: "NasdaqGS", regularMarketTime: 1795813200, gmtoffset: -18000, timezone: "EST", exchangeTimezoneName: "America/New_York", regularMarketPrice: 181.42, chartPreviousClose: 178.88, previousClose: 178.88, longName: "NVIDIA Corporation", shortName: "NVIDIA Corporation" };
const RELIANCE = { currency: "INR", symbol: "RELIANCE.NS", exchangeName: "NSI", fullExchangeName: "NSE", regularMarketTime: 1795773550, gmtoffset: 19800, timezone: "IST", exchangeTimezoneName: "Asia/Kolkata", regularMarketPrice: 1382.6, chartPreviousClose: 1396.2, previousClose: 1396.2, longName: "Reliance Industries Limited", shortName: "RELIANCE INDUSTRIES LTD" };

test("common ways of writing a symbol become Yahoo's", () => {
  const cases: Array<[string, string]> = [
    ["NVDA", "NVDA"],
    ["nvda", "NVDA"],
    ["$NVDA", "NVDA"],
    ["RELIANCE.NS", "RELIANCE.NS"],
    ["NSE:RELIANCE", "RELIANCE.NS"],
    ["RELIANCE:NSE", "RELIANCE.NS"],
    ["BSE:500325", "500325.BO"],
    ["NASDAQ:NVDA", "NVDA"],
    ["NYSE: BRK.B", "BRK-B"],
    ["LON:VOD", "VOD.L"],
    ["TSE:7203", "7203.T"],
    ["HKG:0700", "0700.HK"],
    ["^NSEI", "^NSEI"],
    ["BTC-USD", "BTC-USD"],
  ];
  for (const [input, expected] of cases) assert.equal(normalizeSymbol(input), expected, input);
  assert.throws(() => normalizeSymbol("../../v7/finance"), /not a ticker symbol/);
});

test("NVDA and RELIANCE.NS: price, change and % change against the previous close, currency, exchange and the quote's time in the exchange's zone", async () => {
  network = fakeNetwork([
    { at: "query1.finance.yahoo.com/v8/finance/chart/NVDA", replies: [chart(NVDA)] },
    { at: "query1.finance.yahoo.com/v8/finance/chart/RELIANCE.NS", replies: [chart(RELIANCE)] },
  ]);
  const result = await quote(["NVDA", "NSE:RELIANCE"]);
  const asked = network.hits("query1.finance.yahoo.com")[0]!;
  assert.deepEqual([asked.searchParams.get("range"), asked.searchParams.get("interval")], ["1d", "1m"]);
  const { quotes, errors, note } = result.data as { quotes: Array<Record<string, unknown>>; errors: unknown[]; note: string };
  assert.deepEqual(errors, []);
  const [nvda, reliance] = quotes;
  assert.deepEqual(
    [nvda!.symbol, nvda!.name, nvda!.price, nvda!.previousClose, nvda!.change, nvda!.changePercent, nvda!.currency, nvda!.exchange, nvda!.marketTime, nvda!.timeZone],
    ["NVDA", "NVIDIA Corporation", 181.42, 178.88, 2.54, 1.42, "USD", "NasdaqGS", "2026-11-27T16:00:00-05:00", "America/New_York"],
  );
  assert.deepEqual(
    [reliance!.symbol, reliance!.price, reliance!.change, reliance!.changePercent, reliance!.currency, reliance!.exchange, reliance!.marketTime, reliance!.timeZone],
    ["RELIANCE.NS", 1382.6, -13.6, -0.97, "INR", "NSE", "2026-11-27T15:29:10+05:30", "Asia/Kolkata"],
  );
  assert.equal(reliance!.link, "https://finance.yahoo.com/quote/RELIANCE.NS");
  assert.equal(reliance!.source, "Yahoo Finance");
  assert.match(note, /Quotes only/);
  assert.match(result.summary, /NVDA 181\.42 USD \(\+1\.42%\)/);
  assert.match(result.summary, /RELIANCE\.NS 1382\.6 INR \(-0\.97%\)/);
});

test("the market's state comes from its trading hours: a quote outside them is the last close", async () => {
  const now = Math.floor(Date.now() / 1000);
  network = fakeNetwork([
    { at: "query1.finance.yahoo.com/v8/finance/chart/OPEN", replies: [chart({ ...NVDA, symbol: "OPEN", regularMarketTime: now - 30, regular: { start: now - 3600, end: now + 3600, gmtoffset: -18000 } })] },
    { at: "query1.finance.yahoo.com/v8/finance/chart/SHUT", replies: [chart({ ...NVDA, symbol: "SHUT", regularMarketTime: now - 90_000, regular: { start: now - 100_000, end: now - 90_000, gmtoffset: -18000 } })] },
  ]);
  const { quotes } = (await quote(["OPEN", "SHUT"])).data as { quotes: Array<{ symbol: string; marketState: string }> };
  assert.deepEqual(quotes.map((row) => [row.symbol, row.marketState]), [["OPEN", "open"], ["SHUT", "closed"]]);
});

test("an unknown symbol is an error of its own while the others are quoted; a busy Yahoo is tried again, then on its second host", async () => {
  network = fakeNetwork([
    { at: "query1.finance.yahoo.com/v8/finance/chart/NVDA", replies: [json({}, 502), json({}, 503)] },
    { at: "query2.finance.yahoo.com/v8/finance/chart/NVDA", replies: [chart(NVDA)] },
    { at: "query1.finance.yahoo.com/v8/finance/chart/RELIANCE", replies: [json({ chart: { result: null, error: { code: "Not Found", description: "No data found, symbol may be delisted" } } }, 404)] },
  ]);
  const result = await quote(["NVDA", "RELIANCE"]);
  const { quotes, errors } = result.data as { quotes: Array<{ symbol: string }>; errors: Array<{ symbol: string; error: string }> };
  assert.deepEqual(quotes.map((row) => row.symbol), ["NVDA"]);
  assert.equal(network.hits("query1.finance.yahoo.com/v8/finance/chart/NVDA").length, 2, "one more try on the first host");
  assert.equal(errors[0]!.symbol, "RELIANCE");
  assert.match(errors[0]!.error, /Yahoo Finance has no symbol RELIANCE/);
  assert.match(errors[0]!.error, /RELIANCE\.NS/, "it says how an Indian listing is written");
});

test("nothing quoted at all is refused with what to try; the tool reads only and says it never trades or advises", async () => {
  network = fakeNetwork([{ at: "query1.finance.yahoo.com", replies: ["down"] }, { at: "query2.finance.yahoo.com", replies: ["down"] }]);
  await assert.rejects(quote(["NVDA"]), /Yahoo Finance could not be reached/);
  assert.equal(tool.isWrite, false);
  assert.match(tool.description, /never trades/);
  assert.match(tool.description, /no investment advice/);
  assert.equal(tool.input.safeParse({ symbols: [] }).success, false);
  assert.equal(tool.input.safeParse({ symbols: Array.from({ length: 11 }, (_, index) => `S${index}`) }).success, false);
});
