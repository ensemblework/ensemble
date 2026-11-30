/**
 * The browser tools' names, descriptions and inputs (ensemble-node design B10): what both callers
 * offer, the node's device tools and a coding agent's run MCP server. Kept apart from the broker, so
 * the hosted server can describe the tools without loading a browser library.
 */
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";

/** `readOnly`: it only looks and changes nothing (runaway detection, assistant/runaway.ts). */
export type ToolSpec = { name: string; description: string; input: z.ZodTypeAny; readOnly?: boolean };

const tab = z.string().regex(/^t\d{1,9}$/, "a tab id such as t1").describe("The tab, from browser_open or browser_tabs.");
const ref = z.string().min(1).max(40).describe("An element's [ref=…] from the latest browser_snapshot.");
const viewport = z.object({ width: z.number().int().min(100).max(4000), height: z.number().int().min(100).max(4000) }).strict();

export const BROWSER_TOOLS = [
  {
    name: "browser_open",
    description:
      "Open a web page (http or https) in a new tab of this computer's Ensemble browser, or in an existing tab with `tab`, to act on it (click, type). A static page file in a folder you work in opens by its full path (or file:// URL), with no server to start. To just show or read a page, browser_view and browser_extract do it in one call. The default profile keeps sign-ins between tasks; `private: true` opens a clean, separate context that can also emulate a device (Playwright device names such as \"iPhone 13\"). Cookie banners and pop-ups are closed after it loads (`clean: false` keeps them). Returns the tab id.",
    input: z
      .object({
        url: z.string().min(1).max(4000),
        tab: tab.optional(),
        profile: z.string().max(48).optional().describe("A named browser profile; default \"default\"."),
        private: z.boolean().optional(),
        headed: z.boolean().optional().describe("Show the window on this computer's screen, when it has one."),
        device: z.string().max(80).optional(),
        viewport: viewport.optional(),
        clean: z.boolean().optional().describe("Close cookie banners and pop-ups once the page loads (default true)."),
      })
      .strict(),
  },
  {
    name: "browser_tabs",
    readOnly: true,
    description: "List this work's open tabs: id, URL, title, the windows its pages opened (a payment or sign-in popup: popup, openedBy), and whether one is recording or paused for a sign-in.",
    input: z.object({}).strict(),
  },
  { name: "browser_close", description: "Close one of this work's tabs (a popup too). A recording running in it is finished and saved first; a live view of it ends.", input: z.object({ tab }).strict() },
  {
    name: "browser_snapshot",
    readOnly: true,
    description:
      "Read the page as an accessibility tree, with a [ref=…] for each element to use in browser_click and browser_type. Password and code fields never show their values. Long pages are cut at maxChars. `mode: \"interactive\"` gives only links, buttons, fields, headings and short texts (at most 8,000 characters): best for deciding what to click.",
    input: z.object({ tab, maxChars: z.number().int().min(1000).max(100_000).optional(), mode: z.enum(["full", "interactive"]).optional().describe("full (default) or interactive.") }).strict(),
  },
  {
    name: "browser_find",
    readOnly: true,
    description:
      "Find elements on a tab by their text: only the snapshot lines that contain every word of `query` (any case), each with its [ref=…] and the element it sits in (the card or row a price is in). Much cheaper than a whole browser_snapshot when you know what you look for (a price, a product name, a button label, a date).",
    input: z.object({ tab, query: z.string().min(1).max(200), max: z.number().int().min(1).max(100).optional().describe("Lines to show (default 40).") }).strict(),
  },
  {
    name: "browser_select_option",
    description: "Choose an option in a dropdown (a <select>, shown as a combobox in the snapshot) by its ref, giving the option's visible label or value. A custom dropdown that is not a <select> is opened with browser_click and its option clicked.",
    input: z.object({ tab, ref, values: z.array(z.string().min(1).max(200)).min(1).max(20).describe("The option's label or value (several for a multi-select).") }).strict(),
  },
  {
    name: "browser_click",
    description:
      "Click an element by its ref from the latest snapshot. Take a new snapshot after the page changes. A click that opens a new window (a payment or sign-in popup) says which tab it is: go on there. A click that would buy, pay, book, subscribe or add to a cart is never made: report what you found instead.",
    input: z.object({ tab, ref, button: z.enum(["left", "right", "middle"]).optional(), double: z.boolean().optional() }).strict(),
  },
  {
    name: "browser_type",
    description: "Type text into a field by its ref, replacing what is there. Never for passwords or secrets: Ensemble fills those itself. `submit` presses Enter after.",
    input: z.object({ tab, ref, text: z.string().max(20_000), submit: z.boolean().optional(), slowly: z.boolean().optional().describe("Type key by key, for fields that react to each key.") }).strict(),
  },
  { name: "browser_press", description: "Press a key or chord in the tab: Enter, Escape, Tab, ArrowDown, Control+A.", input: z.object({ tab, key: z.string().min(1).max(40) }).strict() },
  {
    name: "browser_wait",
    readOnly: true,
    description: "Wait until a CSS selector (or ref) appears, a text is shown or gone (textGone: a loading message), or the URL matches a glob such as **/dashboard; with none of them, just wait timeoutMs.",
    input: z
      .object({
        tab,
        selector: z.string().max(500).optional(),
        text: z.string().max(500).optional(),
        textGone: z.string().max(500).optional().describe("Wait until this text is no longer shown (“Loading”, “Searching flights”)."),
        url: z.string().max(2000).optional(),
        state: z.enum(["visible", "hidden", "attached", "detached"]).optional(),
        timeoutMs: z.number().int().min(0).max(120_000).optional(),
      })
      .strict(),
  },
  {
    name: "browser_screenshot",
    readOnly: true,
    description:
      "Save a screenshot of the tab to this work's evidence folder: the viewport by default; what `focus` names in words (\"the stock chart\", \"price table\", \"search results\"), found on the page, scrolled into view and captured with a margin (`focusFound` says whether it was found); one element by its ref or a CSS selector; the full page only when asked for it. Cookie banners are closed first. Optionally at another viewport size. Password and code fields are masked. A screenshot showing a saved secret or a key-like string comes back held: the owner previews it before it is sent.",
    input: z
      .object({
        tab,
        fullPage: z.boolean().optional().describe("The whole page, top to bottom: only when your owner asked for the full page."),
        focus: z.string().min(2).max(120).optional().describe("What to capture, in words: \"the price chart\", \"the results table\"."),
        element: z.string().max(500).optional().describe("Just this element (a table, a chart): its ref from browser_snapshot, or a CSS selector."),
        viewport: viewport.optional(),
        name: z.string().max(80).optional().describe("A short file name."),
        format: z.enum(["png", "jpeg"]).optional(),
      })
      .strict(),
  },
  {
    name: "browser_console",
    readOnly: true,
    description: "The tab's console messages and uncaught page errors since it opened (the latest 300), with secrets hidden.",
    input: z.object({ tab, level: z.enum(["error", "warning", "all"]).optional(), clear: z.boolean().optional() }).strict(),
  },
  { name: "browser_network_errors", readOnly: true, description: "Requests that failed or answered 400 or above, since the tab opened.", input: z.object({ tab, clear: z.boolean().optional() }).strict() },
  {
    name: "browser_record",
    description:
      "Start or stop recording the tab. `video` is a real-time video (MP4 or WebM, with a poster and preview); `trace` is a Playwright trace (in the shared profile it has screenshots only, no page source or network data). Stopping returns the file in the evidence folder. To show a page opening or loading, start with `url` instead of `tab`: the recording starts on a new blank tab, then the page opens in it (do not open it first). With `seconds`, it stops by itself after that long and returns the file, so the clip is the length asked.",
    input: z
      .object({
        tab: tab.optional().describe("The tab to record; leave it out and give url to record a page opening in a new tab."),
        url: z.string().min(8).max(2000).optional().describe("With action start: a new tab records from blank, then opens this page, so the video shows it load."),
        kind: z.enum(["video", "trace"]),
        action: z.enum(["start", "stop"]),
        fps: z.number().int().min(5).max(30).optional(),
        name: z.string().max(80).optional(),
        seconds: z.number().min(2).max(120).optional().describe("With action start: record this long, then stop and save it in the same call (a clip of the length asked)."),
      })
      .strict(),
  },
  {
    name: "browser_upload",
    description: "Put a file into a file field (or the file chooser a ref opens). Only files in this work's evidence folder or files the owner attached.",
    input: z.object({ tab, ref, file: z.string().min(1).max(4000).describe("The file's full path.") }).strict(),
  },
  {
    name: "browser_login_needed",
    description:
      "Hand one of this work's tabs to the owner when a page needs a person: their account (a sign-in form, a session that ended; purpose \"sign_in\"), or a human check (a captcha, \"Robot or human?\", \"Just a moment…\", a page that blocks automated browsing; purpose \"human_check\"). Never try to solve a human check yourself. The owner gets a card in the chat and does it from their phone or computer (Google sign-in, two-step codes and approvals work there), or uses the login saved on the computer, or types it on the web for this computer only; you never see or type a password or code. The tab pauses (no reading, screenshots or actions) until it is done, which Ensemble sees by itself; then you carry on. `signedIn` says how to tell a sign-in worked: a URL glob the tab reaches, or a CSS selector the page then shows (default: no sign-in form left on the site). Ensemble asks by itself when a page of another site clearly wants a sign-in in the shared profile; a private tab or this computer's own addresses only get a hint.",
    input: z
      .object({
        tab,
        origin: z.string().min(1).max(300).optional().describe("The site to sign in to, such as https://app.example.com; default: the tab's."),
        purpose: z.enum(["sign_in", "human_check"]).optional().describe("sign_in (default): the owner's account; human_check: a captcha or robot check a person must pass. A page Ensemble sees is a human check is handed over as one."),
        signedIn: z
          .object({ urlPattern: z.string().min(1).max(500).optional(), selector: z.string().min(1).max(500).optional() })
          .strict()
          .refine((value) => Boolean(value.urlPattern) !== Boolean(value.selector), "give a urlPattern or a selector")
          .optional(),
        reason: z.string().min(1).max(200).optional().describe("Why, in a few words for the owner's card."),
      })
      .strict(),
  },
  {
    name: "browser_login_check",
    readOnly: true,
    description:
      "Check now whether the owner finished signing in (or passed the human check) on a tab that waits for them, such as when they say they did. Done: the tab is yours again (take a new snapshot). Not yet: it keeps waiting and says what the page still shows. Never ask for a password or code in the chat.",
    input: z.object({ tab }).strict(),
  },
  {
    name: "browser_download",
    description:
      "Save a download into the evidence folder: the one clicking `ref` starts, or else the latest one the tab started (waiting for one if needed). When the tab shows a PDF or another file instead of downloading it, that file is fetched (as browser_fetch does).",
    input: z.object({ tab, ref: ref.optional(), timeoutMs: z.number().int().min(1000).max(300_000).optional() }).strict(),
  },
  {
    name: "browser_view",
    readOnly: true,
    description:
      "Show a web page in one call: opens it, closes cookie banners and pop-ups, takes a screenshot and returns the page's text. A static page file in a folder you work in opens by its full path, with no server. `focus` names what the screenshot should show (\"the stock chart\", \"the price table\", \"search results\"); without it, the top of the page. Call it once per screenshot asked for. Example: {url: \"https://www.google.com/finance/quote/GOOG:NASDAQ?window=5D\", focus: \"price chart\"}. `location` (\"Wisconsin\", \"Madison, WI\", \"53703\") sets the delivery place first (Amazon's ZIP). A site that blocks automated browsing is shown read-only from a clean browser (mode \"clean\"); a human check says humanCheck.",
    input: z
      .object({
        url: z.string().min(1).max(4000),
        focus: z.string().min(2).max(120).optional().describe("What to capture, in words: \"the stock chart\", \"the specifications table\"."),
        fullPage: z.boolean().optional().describe("The whole page, top to bottom: only when asked for the full page."),
        location: z.string().min(2).max(80).optional().describe("Where prices are for: a US state, city or ZIP, or a country."),
        name: z.string().max(80).optional().describe("A short file name."),
      })
      .strict(),
  },
  {
    name: "browser_fetch",
    readOnly: true,
    description:
      "Download a file (a PDF, an image, a CSV, a document) from its address, with this browser's sign-ins, into your evidence: for papers and documents to keep. Example: {url: \"https://openaccess.thecvf.com/content/CVPR2026/papers/Paper.pdf\"}. A web page is refused: give the file's own link (find it with browser_extract). Up to 100 MB. `tab` uses that tab's browser.",
    input: z
      .object({
        url: z.string().min(1).max(4000),
        name: z.string().min(1).max(150).optional().describe("The file's name, such as paper.pdf; default: the site's."),
        tab: tab.optional(),
      })
      .strict(),
  },
  {
    name: "browser_extract",
    readOnly: true,
    description:
      "Read a page as clean Markdown (headings, lists, tables, links) with the products and prices it shows: for research, facts, specifications and prices. Give `url` to open it first, or a `tab` you have open. `focus` names a part (\"specifications\", \"price table\"). Example: {url: \"https://en.wikipedia.org/wiki/PlayStation_5\", focus: \"specifications\"}. Sites that block automated browsing are read from a clean browser.",
    input: z
      .object({
        tab: tab.optional(),
        url: z.string().min(1).max(4000).optional(),
        focus: z.string().min(2).max(120).optional(),
        maxChars: z.number().int().min(1000).max(50_000).optional().describe("Default 12,000."),
      })
      .strict(),
  },
  {
    name: "browser_set_location",
    description:
      "Set where the browser shops from: \"Wisconsin\", \"Madison, WI\", \"53703\", \"US\", \"India\", or a world city (\"London\", \"Paris, France\": its country, coordinates and time zone). A US state uses a ZIP in its capital: Wisconsin → 53703. With `site: \"amazon\"` (or a `tab` on Amazon) it sets Amazon's \"Deliver to\" ZIP, so Amazon shows prices; Best Buy gets its US site; other sites get the browser's location only (their prices are national). browser_shop and browser_view take `location` themselves. Only for what a site shows by place (prices, delivery, stock): a page's own facts (opening hours, news) need none. It is optional: if it fails, go on without it and answer; mention it only if it changed the answer.",
    input: z
      .object({
        location: z.string().min(2).max(80),
        site: z.string().min(2).max(200).optional().describe("A store to set it on: amazon, bestbuy, or a site's address."),
        tab: tab.optional(),
      })
      .strict(),
  },
  {
    name: "browser_shop",
    readOnly: true,
    description:
      "Compare a product's prices across stores in one call. Searches each store (default amazon, walmart, target, bestbuy, costco; in India amazon.in, flipkart, croma; also newegg, ebay, gamestop, bhphotovideo, or any shop's domain), up to three at once, with the delivery place set (a US state is enough: \"Wisconsin\" → ZIP 53703), and returns each store's best offers (title, price, availability, delivery, link), each marked match, close or not it with why (a model number such as CFI-2116A01Y is the Slim with a disc drive; bundles and accessories are not it), a screenshot of its results, and its status: ok, human_check, blocked (the site refuses automated browsing), no_results (none of its listings could be confirmed: the closest, with why) or error. Put the owner's words in query, \"not a bundle\" too. Example: {query: \"PS5 console\", location: \"Wisconsin\"}. Report \"not shown\" for a store without prices; never guess one.",
    input: z
      .object({
        query: z.string().min(1).max(200),
        stores: z.array(z.string().min(2).max(200)).min(1).max(9).optional(),
        location: z.string().min(2).max(80).optional().describe("Where to buy: a US state, city or ZIP, or a country. Default: New York 10001."),
        max: z.number().int().min(1).max(10).optional().describe("Offers per store (default 3)."),
      })
      .strict(),
  },
  {
    name: "browser_flights",
    readOnly: true,
    description:
      "Look up one-way flight fares for a route and a day, look only: never books, signs in or enters details. Reads Google Flights and ixigo (then Kayak if both fail) through their own links for the day, in this computer's browser, and returns the cheapest fares (airline, flight number when shown, departure and arrival times, stops, duration, price) with the site each came from, in one currency (another currency apart, never ranked against it). A site that shows a captcha, a sign-in wall, an error page, another route or another day, or no fares in time, is skipped and says why: never report a fare it did not give. For flights use this, not browser_shop. Example: {from: \"BLR\", to: \"DEL\", date: \"2026-12-04\"}.",
    input: z
      .object({
        from: z.string().min(2).max(60).describe("Where from: an airport code (BLR) or a city (Bengaluru)."),
        to: z.string().min(2).max(60).describe("Where to: an airport code (DEL) or a city."),
        date: z.string().min(5).max(40).describe("The day of the flight, as 2026-12-04."),
        adults: z.number().int().min(1).max(9).optional().describe("Adults (default 1)."),
        cabin: z.enum(["economy", "premium", "business", "first"]).optional().describe("Default economy."),
        max: z.number().int().min(1).max(10).optional().describe("Fares to give, cheapest first (default 5)."),
      })
      .strict(),
  },
  {
    name: "web_search",
    readOnly: true,
    description:
      "Search the web in this computer's own browser: free, no key, for any agent. Asks DuckDuckGo, then Mojeek in turn (two at most); a search on news.ycombinator.com, github.com, arxiv.org or wikipedia.org asks their own APIs first, and Wikipedia answers when the engines cannot. Returns the results about the query, each with its title, link, site, snippet and date when shown, and how each engine answered, in words you can quote. An engine that shows a check is never passed: it pauses and the next one answers. When none can answer, it says so: then read the sources with web_read or use your own web search. Searches are paced and the same search within 15 minutes comes from a cache. For news use hub_web_search with news: true; to read results, web_read with their links. Example: {query: \"node.js 24 lts release date\", freshness: \"month\"}.",
    input: z
      .object({
        query: z.string().min(1).max(300).describe("A few plain words, as a person types; site:example.com keeps to a site."),
        freshness: z.enum(["day", "week", "month"]).optional().describe("Only results from the past day, week or month."),
        sites: z.array(z.string().min(3).max(120)).max(5).optional().describe("Keep to these sites (nodejs.org): their subdomains count too."),
        market: z.string().max(10).optional().describe("A market such as en-US or en-IN when results depend on the country."),
        max: z.number().int().min(1).max(20).optional().describe("Results to give (default 8)."),
      })
      .strict(),
  },
  {
    name: "web_read",
    readOnly: true,
    description:
      "Read public web pages into clean Markdown on this computer: free, no key, for any agent. A plain fetch first, this computer's browser when the page needs it (it refuses the fetch, or its scripts build it). Leaves out a page's furniture (navigation, sidebars, share bars, cookie banners), and gives its title, metadata (description, language, canonical link, site, dates) and, with links, its links. PDFs are read as text; Google Docs, Slides and Sheets links read as their export. Up to 10 pages in one call, three at once, 45 seconds in all; a page that could not be read says why. Example: {urls: [\"https://nodejs.org/en/about/previous-releases\"], focus: \"release schedule\"}.",
    input: z
      .object({
        url: z.string().url().optional().describe("One page to read."),
        urls: z.array(z.string().url()).min(1).max(10).optional().describe("Several pages to read at once (up to 10)."),
        focus: z.string().max(200).optional().describe("Words naming the part wanted (\"release schedule\"): that part comes with the page's main text."),
        maxChars: z.number().int().min(1_000).max(50_000).optional().describe("Markdown per page (default 12,000)."),
        links: z.boolean().optional().describe("true to give each page's links too."),
      })
      .strict(),
  },
  {
    name: "web_map",
    readOnly: true,
    description:
      "List a website's pages: from its own sitemaps (robots.txt's, else /sitemap.xml), else the links of its home page two levels down; only what robots.txt allows every crawler; 100 at most. Then read the ones you need with web_read. Example: {url: \"https://docs.example.com\", search: \"install\"}.",
    input: z
      .object({
        url: z.string().url().describe("The site, or a page of it."),
        search: z.string().max(100).optional().describe("Only pages whose address holds these characters (\"install\")."),
        max: z.number().int().min(1).max(100).optional().describe("Pages to give (default 100)."),
      })
      .strict(),
  },
] as const satisfies readonly ToolSpec[];

/** JSON Schema for a tool's input, as MCP and model APIs take it. */
export function inputSchema(spec: ToolSpec): Record<string, unknown> {
  const schema = zodToJsonSchema(spec.input, { target: "jsonSchema7", $refStrategy: "none" }) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}

