import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { icons } from "@ensemble/brand/icons";
import { NextRequest } from "next/server";
import { isAnonymousAsset } from "./anonymous-asset";
import { isExcalidrawAsset } from "./excalidraw-assets";
import { middleware, config } from "../middleware";

const ASSETS = [
  ...icons.icon.map(icon => icon.url),
  ...icons.apple.map(icon => icon.url),
  "/icon.svg",
  "/providers/google.svg",
  "/providers/github.svg",
  "/providers/openai.svg",
  "/providers/claude.svg",
  "/providers/opencode.svg",
  "/favicon.ico",
  "/robots.txt",
  "/apple-icon.png",
  "/apple-icon",
  "/apple-touch-icon.png",
  "/manifest.webmanifest",
  "/site.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-192.png",
  "/icon-maskable-512.png",
  "/brand-icon-128.png",
  "/brand-icon-512.png",
  "/og-image.png",
  "/opengraph-image",
  "/opengraph-image.png",
  "/twitter-image",
  "/twitter-image.png",
  "/offline.html",
  "/404.html",
  "/500.html",
  "/spelling/en-us.aff",
  "/spelling/en-us.dic",
  "/spelling/en-gb.dic",
];

test("brand files are anonymous assets and hub routes are not", () => {
  for (const path of ASSETS) assert.equal(isAnonymousAsset(path), true, path);
  assert.equal(isAnonymousAsset("/today"), false);
  assert.equal(isAnonymousAsset("/providers/google.svg.bak"), false);
  assert.equal(isAnonymousAsset("/providers/unknown"), false);
  assert.equal(isAnonymousAsset("/login"), false);
  assert.equal(isAnonymousAsset("/icon-192.png.bak"), false);
  assert.equal(isAnonymousAsset("/spelling/fr.dic"), false);
});

test("the middleware matcher skips brand files and still runs for the hub", () => {
  const source = config.matcher[0];
  assert.equal(typeof source, "string");
  const pattern = new RegExp(`^${source}$`);
  for (const path of ASSETS) assert.equal(pattern.test(path), false, path);
  assert.equal(pattern.test("/templates/semester-desk.svg"), false);
  assert.equal(pattern.test("/fonts/figtree.woff2"), false);
  // The whiteboard's fonts go through the middleware, which serves the copied files and answers 404 for the rest.
  assert.equal(pattern.test("/excalidraw-assets/fonts/Excalifont/Excalifont-Regular-349fac6ca4700ffec595a7150a0d1e1d.woff2"), true);
  assert.equal(pattern.test("/whiteboard"), true);
  assert.equal(pattern.test("/api/plots/datasets"), false);
  assert.equal(pattern.test("/api/context/documents"), false);
  assert.equal(pattern.test("/health"), false);
  assert.equal(pattern.test("/today"), true);
  assert.equal(pattern.test("/login"), true);
  const file = readFileSync(new URL("../middleware.ts", import.meta.url), "utf8");
  assert.match(file, /isAnonymousAsset\(pathname\)/);
});

test("scrapers can request /opengraph-image without a session", () => {
  const config = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");
  assert.match(config, /source: "\/opengraph-image", destination: "\/og-image.png"/);
  assert.match(config, /source: "\/opengraph-image.png", destination: "\/og-image.png"/);
});

test("template and font files are not rewritten to the 404", async () => {
  const response = await middleware(
    new NextRequest("http://localhost:3000/templates/semester-desk.svg", {
      headers: { accept: "text/html", cookie: "ensemble_session=present" },
    }),
  );
  assert.equal(response.headers.get("x-middleware-next"), "1");
  assert.equal(response.headers.get("x-middleware-rewrite"), null);
});

test("a signed-out request for the apple icon is not sent to login", async () => {
  const response = await middleware(new NextRequest("http://localhost:3000/apple-icon.png"));
  assert.equal(response.headers.get("location"), null);
  assert.equal(response.headers.get("x-middleware-next"), "1");
});

test("original theme artwork is public, while arbitrary theme paths remain guarded", async () => {
  for (const name of ["lagoon", "juniper", "blueprint"]) {
    const url = `/themes/${name}.svg`;
    assert.equal(isAnonymousAsset(url), true);
    const response = await middleware(new NextRequest(`http://localhost:3000${url}`));
    assert.equal(response.headers.get("location"), null);
  }
  assert.equal(isAnonymousAsset("/themes/private"), false);
});

test("hashed icons work before login without allowing arbitrary brand routes", async () => {
  for (const path of [...icons.icon, ...icons.apple].map(icon => icon.url)) {
    const response = await middleware(new NextRequest(`https://app.example.test${path}`));
    assert.equal(response.headers.get("location"), null);
    assert.equal(response.headers.get("x-middleware-next"), "1");
  }
  for (const path of ["/brand/private", "/brand/favicon-notahash.ico", "/brand/mark-0123456789ab.svg.bak"]) assert.equal(isAnonymousAsset(path), false);
});

test("the whiteboard's copied fonts are served with no session, and anything else in their folder is a plain 404", async () => {
  const manifest = JSON.parse(readFileSync(new URL("../public/excalidraw-assets/manifest.json", import.meta.url), "utf8")) as { paths: string[] };
  const font = manifest.paths.find((path) => path.startsWith("Excalifont/") && path.endsWith(".woff2"));
  assert.ok(font);
  for (const path of [`/excalidraw-assets/fonts/${font}`, "/excalidraw-assets/fonts/Excalifont/LICENSE.txt", "/excalidraw-assets/manifest.json"]) {
    assert.equal(isExcalidrawAsset(path), true, path);
    const response = await middleware(new NextRequest(`http://localhost:3000${path}`));
    assert.equal(response.headers.get("x-middleware-next"), "1", path);
    assert.equal(response.headers.get("location"), null, path);
  }
  // Liberation Sans is left out of the copy: the browser gets a real 404 and never an HTML page as a font.
  for (const path of ["/excalidraw-assets/fonts/Liberation/LiberationSans-Regular.woff2", "/excalidraw-assets/fonts/Excalifont/missing.woff2", "/excalidraw-assets/other"]) {
    assert.equal(isExcalidrawAsset(path), false, path);
    for (const cookie of [undefined, "ensemble_session=present"]) {
      const response = await middleware(new NextRequest(`http://localhost:3000${path}`, { headers: { accept: "text/html", ...(cookie ? { cookie } : {}) } }));
      assert.equal(response.status, 404, path);
      assert.equal(response.headers.get("content-type"), "text/plain; charset=utf-8");
      assert.equal(response.headers.get("x-middleware-rewrite"), null);
    }
  }
});
