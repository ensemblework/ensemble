import { lookup } from "node:dns/promises";
import { createServer, request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders } from "node:http";
import { connect, isIP, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import { privateAddress } from "../lib/private-address.js";

/**
 * The network of Ensemble's own browser profile (`ENSEMBLE_PROFILES`: web_search, web_read): Chromium sends every
 * request through this proxy on 127.0.0.1, loopback included, and the proxy resolves each name itself and connects
 * only to public addresses. So nothing in that profile reaches this computer or its network: not a redirect hop, a
 * popup, a subresource, a WebSocket, a service worker or a name that resolves differently the second time (it
 * connects to the address it checked). HTTPS goes through as a tunnel, so sites see Chromium's own connection.
 */
export type PublicProxy = {
  /** For `--proxy-server`. */
  url: string;
  /** Requests refused because they went to a private address. */
  refused(): number;
  close(): Promise<void>;
};

const IDLE_MS = 60_000;
/** Hop-by-hop headers a proxy drops (RFC 9110 §7.6.1). */
const HOP_BY_HOP = new Set(["connection", "keep-alive", "proxy-connection", "proxy-authorization", "proxy-authenticate", "te", "trailer", "upgrade"]);

/** A public address to connect to for a host, or null when it is, or resolves to, a private one. */
export async function publicAddress(host: string, allowForTests: ReadonlySet<string> = new Set()): Promise<string | null> {
  const bare = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (allowForTests.has(bare)) return bare;
  if (isIP(bare)) return privateAddress(bare) ? null : bare;
  if (!bare || bare === "localhost" || bare.endsWith(".localhost") || bare.endsWith(".local") || bare.endsWith(".internal")) return null;
  const rows = await lookup(bare, { all: true, verbatim: true }).catch(() => []);
  if (rows.length === 0 || rows.some((row) => privateAddress(row.address))) return null;
  return (rows.find((row) => row.family === 4) ?? rows[0]!).address;
}

/** host:port of a CONNECT request ("example.com:443", "[2606:4700::1]:443"). */
function authority(value: string): { host: string; port: number } | null {
  const match = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(value);
  const port = match ? Number(match[2]) : 0;
  return match && port > 0 && port < 65536 ? { host: match[1]!, port } : null;
}

function endToEnd(raw: string[]): string[] {
  const kept: string[] = [];
  for (let index = 0; index + 1 < raw.length; index += 2) if (!HOP_BY_HOP.has(raw[index]!.toLowerCase())) kept.push(raw[index]!, raw[index + 1]!);
  return kept;
}

function pipeBoth(a: Duplex, b: Socket): void {
  a.on("error", () => b.destroy());
  b.on("error", () => a.destroy());
  a.on("close", () => b.destroy());
  b.on("close", () => a.destroy());
  b.setTimeout(IDLE_MS, () => b.destroy());
  a.pipe(b);
  b.pipe(a);
}

export async function startPublicProxy(options: { allowForTests?: readonly string[]; log?: (line: string) => void } = {}): Promise<PublicProxy> {
  const allow = new Set((options.allowForTests ?? []).map((host) => host.toLowerCase()));
  const sockets = new Set<Socket | Duplex>();
  let refused = 0;
  const refuse = (what: string) => {
    refused++;
    options.log?.(`refused ${what}: not on the public web`);
  };
  const track = (socket: Socket | Duplex) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  };

  const server = createServer(async (request, response) => {
    // Plain http:// in absolute form ("GET http://host/path HTTP/1.1").
    let target: URL;
    try {
      target = new URL(request.url ?? "");
    } catch {
      response.writeHead(400).end();
      return;
    }
    if (target.protocol !== "http:") {
      response.writeHead(400).end();
      return;
    }
    const address = await publicAddress(target.hostname, allow);
    if (!address) {
      refuse(target.host);
      response.writeHead(403, { "content-type": "text/plain" }).end("Ensemble's reading browser reaches only the public web.");
      return;
    }
    const headers: OutgoingHttpHeaders = {};
    const kept = endToEnd(request.rawHeaders);
    for (let index = 0; index < kept.length; index += 2) {
      const name = kept[index]!;
      const existing = headers[name];
      headers[name] = existing === undefined ? kept[index + 1]! : ([] as string[]).concat(existing as string | string[], kept[index + 1]!);
    }
    const upstream = httpRequest({ host: address, port: Number(target.port) || 80, method: request.method, path: `${target.pathname}${target.search}`, headers, setHost: false, timeout: IDLE_MS });
    upstream.on("response", (answer: IncomingMessage) => {
      response.writeHead(answer.statusCode ?? 502, answer.statusMessage, endToEnd(answer.rawHeaders));
      answer.pipe(response);
      answer.on("error", () => response.destroy());
    });
    upstream.on("timeout", () => upstream.destroy(new Error("timed out")));
    upstream.on("error", () => (response.headersSent ? response.destroy() : response.writeHead(502).end()));
    request.pipe(upstream);
  });

  // HTTPS and WebSockets: a tunnel to the address checked here.
  server.on("connect", async (request: IncomingMessage, client: Duplex, head: Buffer) => {
    track(client);
    client.on("error", () => client.destroy());
    const target = authority(request.url ?? "");
    const address = target ? await publicAddress(target.host, allow) : null;
    if (!target || !address) {
      refuse(request.url ?? "?");
      client.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    const upstream = connect(target.port, address);
    track(upstream);
    upstream.once("connect", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      pipeBoth(client, upstream);
    });
    upstream.once("error", () => client.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n"));
  });

  // A WebSocket upgrade sent in plain form rather than through a tunnel: refused, Chromium tunnels them.
  server.on("upgrade", (_request: IncomingMessage, client: Duplex) => {
    refuse("an untunnelled upgrade");
    client.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
  });
  server.on("connection", (socket: Socket) => track(socket));
  server.on("clientError", (_error, socket) => socket.destroy());

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}`,
    refused: () => refused,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
