/**
 * The proxy that keeps Ensemble's own browser profile to the public web (browser/public-proxy.ts): tunnels and plain
 * requests reach a public address and never a private one, by address or by name. "Public" here is a site on
 * 127.0.0.1 that the test allows; 127.0.0.2 stands for this computer's network.
 */
import assert from "node:assert/strict";
import { createServer, request, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import test, { after, before } from "node:test";
import { publicAddress, startPublicProxy, type PublicProxy } from "./public-proxy.js";

let lan: Server;
let site: Server;
let proxy: PublicProxy;
const reached: string[] = [];
const port = (server: Server) => (server.address() as AddressInfo).port;

before(async () => {
  lan = createServer((req, res) => {
    reached.push(String(req.url));
    res.end("private");
  });
  site = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/plain", "x-seen-connection": String(req.headers["proxy-connection"] ?? "none") });
    res.end(`public ${req.url}`);
  });
  await new Promise<void>((resolve) => lan.listen(0, "127.0.0.2", resolve));
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  proxy = await startPublicProxy({ allowForTests: ["127.0.0.1"] });
});
after(async () => {
  await proxy.close();
  lan.close();
  site.close();
});

const proxyPort = () => Number(new URL(proxy.url).port);

function plain(url: string): Promise<{ status: number; body: string; headers: IncomingMessage["headers"] }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: proxyPort(), agent: false, path: url, headers: { host: new URL(url).host, "proxy-connection": "keep-alive" } }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
    });
    req.on("error", reject);
    req.end();
  });
}

function tunnel(target: string): Promise<{ status: number; socket: Socket }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: proxyPort(), agent: false, method: "CONNECT", path: target });
    req.on("connect", (res, socket) => resolve({ status: res.statusCode ?? 0, socket }));
    req.on("error", reject);
    req.end();
  });
}

test("a public site is reached, through a tunnel or in plain form, without the proxy's own headers", async () => {
  const direct = await plain(`http://127.0.0.1:${port(site)}/page?x=1`);
  assert.equal(direct.status, 200);
  assert.equal(direct.body, "public /page?x=1");
  assert.equal(direct.headers["x-seen-connection"], "none", "the proxy's hop-by-hop headers are not passed on");

  const open = await tunnel(`127.0.0.1:${port(site)}`);
  assert.equal(open.status, 200);
  const answer = await new Promise<string>((resolve) => {
    let text = "";
    open.socket.on("data", (chunk) => (text += chunk));
    open.socket.on("end", () => resolve(text));
    open.socket.write(`GET /through HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`);
  });
  assert.match(answer, /^HTTP\/1\.1 200[\s\S]*public \/through/);
});

test("this computer and its network are never reached: by address, by a name for them, or by an IPv6 form of one", async () => {
  const before = proxy.refused();
  assert.equal((await plain(`http://127.0.0.2:${port(lan)}/plain`)).status, 403);
  assert.equal((await plain(`http://localhost:${port(site)}/named`)).status, 403, "a name for this computer, though its address is allowed for the test");
  assert.equal((await tunnel(`127.0.0.2:${port(lan)}`)).status, 403);
  assert.equal((await tunnel(`[::ffff:127.0.0.2]:${port(lan)}`)).status, 403);
  assert.equal((await tunnel(`not-an-authority`)).status, 403);
  assert.deepEqual(reached, []);
  assert.equal(proxy.refused() - before, 5);

  for (const host of ["10.1.2.3", "192.168.1.1", "169.254.169.254", "::1", "[::1]", "fd00::1", "::ffff:7f00:1", "router.local", "printer.internal", "app.localhost", "localhost", ""]) {
    assert.equal(await publicAddress(host), null, host);
  }
  assert.equal(await publicAddress("8.8.8.8"), "8.8.8.8");
  assert.equal(await publicAddress("[2606:4700:4700::1111]"), "2606:4700:4700::1111");
});
