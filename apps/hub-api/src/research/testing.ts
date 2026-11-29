/**
 * Test helpers for the research tools: a fake network answering by host and path (every request recorded), and
 * the arXiv Atom feed, as the real services shape them. No network.
 */
import { setResearchFetchForTests } from "./http.js";

export type Route = {
  /** `host` alone, or `host/path-prefix`. */
  at: string;
  /** Answers in order; the last one repeats. A function gets the URL. */
  replies: Array<Response | ((url: URL) => Response | Promise<Response>) | "timeout" | "down">;
};

export type FakeNetwork = { seen: URL[]; hits: (at: string) => URL[]; restore: () => void };

/** Every research request answered by `routes`; one that no route takes fails as a network failure would. */
export function fakeNetwork(routes: Route[]): FakeNetwork {
  const seen: URL[] = [];
  const used = new Map<Route, number>();
  const matches = (route: Route, url: URL) => {
    const [host, ...rest] = route.at.split("/");
    return url.hostname === host && (!rest.length || url.pathname.startsWith(`/${rest.join("/")}`));
  };
  setResearchFetchForTests(async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    seen.push(url);
    // The most specific route first: a path beats its host.
    const route = [...routes].sort((a, b) => b.at.length - a.at.length).find((row) => matches(row, url));
    if (!route) throw new TypeError(`fetch failed: nothing answers ${url}`);
    const count = used.get(route) ?? 0;
    used.set(route, count + 1);
    const reply = route.replies[Math.min(count, route.replies.length - 1)]!;
    if (reply === "timeout") throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    if (reply === "down") throw new TypeError("fetch failed");
    if (init?.signal?.aborted) throw init.signal.reason;
    return typeof reply === "function" ? reply(url) : reply.clone();
  });
  return {
    seen,
    hits: (at) => seen.filter((url) => `${url.hostname}${url.pathname}`.startsWith(at)),
    restore: () => setResearchFetchForTests(null),
  };
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
export const text = (body: string, status = 200, type = "text/plain"): Response => new Response(body, { status, headers: { "content-type": type } });

export type AtomEntry = { id: string; title: string; summary?: string; published: string; authors?: string[]; comment?: string };

/** arXiv's API answer for these entries. */
export function atomFeed(entries: AtomEntry[]): Response {
  const body = entries
    .map(
      (entry) => `<entry>
    <id>http://arxiv.org/abs/${entry.id}</id>
    <title>${entry.title}</title>
    <updated>${entry.published}</updated>
    <link href="https://arxiv.org/abs/${entry.id}" rel="alternate" type="text/html"/>
    <link href="https://arxiv.org/pdf/${entry.id}" rel="related" type="application/pdf" title="pdf"/>
    <summary>${entry.summary ?? "An abstract."}</summary>
    <category term="cs.CL" scheme="http://arxiv.org/schemas/atom"/>
    <published>${entry.published}</published>
    ${entry.comment ? `<arxiv:comment>${entry.comment}</arxiv:comment>` : ""}
    <arxiv:primary_category term="cs.CL"/>
    ${(entry.authors ?? ["Ada Lovelace"]).map((name) => `<author>\n      <name>${name}</name>\n    </author>`).join("\n    ")}
  </entry>`,
    )
    .join("\n  ");
  return text(
    `<?xml version='1.0' encoding='UTF-8'?>\n<feed xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/" xmlns:arxiv="http://arxiv.org/schemas/atom" xmlns="http://www.w3.org/2005/Atom">\n  <id>https://arxiv.org/api/x</id>\n  <title>arXiv Query</title>\n  <opensearch:totalResults>${entries.length}</opensearch:totalResults>\n  ${body}\n</feed>`,
    200,
    "application/atom+xml",
  );
}
