/**
 * Static pages on this computer, shown in the Ensemble browser without anyone starting a server
 * (docs/25 §10): a page file named by its full path or a file: URL, inside a folder the work may read
 * (a run's folder, a folder the owner shares, a node's own folder), is served to the work's tabs from
 * a one-off address of this computer, `http://<random>.localhost:<port>/`, made for that folder alone
 * and stopped when the work's last tab closes (browser/broker.ts).
 *
 * The page is never opened as file:. Chromium lets a file: page load any other file: (an iframe of a
 * key file shows in a screenshot) and list any folder, while an http page can reach no file: at all.
 * The server answers only GET and HEAD for its own host name and port (another name, as with DNS
 * rebinding or a guess at the port, gets nothing), only real files whose real path (links followed)
 * stays in the folder, never a hidden, key or hard-linked file, never a folder listing, and each
 * opened file is checked again against its path, so swapping a folder for a link meanwhile is caught.
 */
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { open, readlink, realpath, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { credentialPathReason } from "../evidence/limits.js";
import { refusedPath } from "../workspace/folder-read.js";
import { outsideRefusal, within } from "../workspace/guard.js";

export class LocalPageError extends Error {
  constructor(
    public readonly code: "bad_input" | "not_found" | "refused",
    message: string,
  ) {
    super(message);
    this.name = "LocalPageError";
  }
}

/** A page the work may open: the folder that serves it, its real path, its path in that folder (`a/b.html`) and the query or fragment asked for. */
export type LocalPage = { root: string; real: string; rel: string; suffix: string };

/** The largest file the server sends. */
const MAX_FILE = 100 * 1024 * 1024;
/** `..` in a path or a file: URL, written out or percent-encoded. */
const DOT_DOT = /(?:^|[\\/])(?:\.|%2e){2}(?:[\\/?#]|$)/i;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".cjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".bmp": "image/bmp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".pdf": "application/pdf",
};

/** The file a page address names on this computer: a file: URL (no other host), or a full path (`~/` is the home folder). Null for anything else. */
export function localPagePath(address: string, home = homedir()): { path: string; suffix: string } | null {
  const value = address.trim();
  if (/^file:/i.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return null;
    }
    if (url.host && url.host.toLowerCase() !== "localhost") return null;
    try {
      return { path: fileURLToPath(`file://${url.pathname}`), suffix: `${url.search}${url.hash}` };
    } catch {
      return null;
    }
  }
  if (value === "~" || value.startsWith("~/")) return { path: join(home, value.slice(2)), suffix: "" };
  // Never a network share (\\server\share).
  if (isAbsolute(value) && !value.startsWith("\\\\") && !value.startsWith("//")) return { path: value, suffix: "" };
  return null;
}

/**
 * Whether a page address names a file in one of the folders a helper was given, as the server reads
 * them (a label, a full path or a last part, as with its other tools): a full path holds the page, or
 * the page lies in a folder of that name. Null when the address is not a page file. The computer still
 * opens it only from a folder the owner shares, judged by real paths.
 */
export function pageInFolders(address: string, folders: readonly string[]): boolean | null {
  const page = localPagePath(address);
  if (!page) return null;
  const path = page.path.replace(/\\/g, "/");
  const dirs = path.split("/").filter(Boolean).slice(0, -1).map((part) => part.toLowerCase());
  return folders.some((name) => {
    const full = localPagePath(name);
    if (full) {
      const top = full.path.replace(/\\/g, "/").replace(/\/+$/, "");
      return path.startsWith(`${top}/`);
    }
    const last = name.trim().replace(/[\\/]+$/, "").split(/[\\/]/).at(-1)?.toLowerCase() ?? "";
    return Boolean(last) && dirs.includes(last);
  });
}

/** Why a real path in `root` is never served, or null: outside it, hidden (dotfiles, .git), a key or a secret, Ensemble's own data. */
function pageRefusal(root: string, real: string): string | null {
  if (!within(root, real, false)) return "outside";
  const rel = relative(root, real).split(sep).join("/");
  if (rel.split("/").some((part) => part.startsWith("."))) return "Hidden files and folders (dotfiles, .git) are never opened as pages.";
  const named = refusedPath(rel) ?? credentialPathReason(rel);
  if (named) return `Key, secret and credential files are never opened as pages: ${named}`;
  return outsideRefusal(real, false);
}

/**
 * The page an address names, and the folder that serves it: the innermost of `roots` that holds its
 * real path. Refused with what to do instead: outside every folder (directly or through a link), with
 * `..`, hidden or key files, a folder without an index.html (folders are never listed).
 */
export async function resolveLocalPage(address: string, roots: readonly string[], name: (root: string) => string = (root) => root): Promise<LocalPage> {
  const named = localPagePath(address);
  if (!named) throw new LocalPageError("bad_input", `"${address.slice(0, 200)}" is not a page file: give its full path (or a file:// URL).`);
  if (DOT_DOT.test(address.trim())) throw new LocalPageError("refused", "Give the page's own full path, without `..`.");
  const path = resolve(named.path);
  let real = await realpath(path).catch(() => null);
  if (!real) throw new LocalPageError("not_found", `There is no file at ${path}.`);
  const info = await stat(real);
  if (info.isDirectory()) {
    const index = await realpath(join(real, "index.html")).catch(() => null);
    if (!index || !(await stat(index)).isFile()) throw new LocalPageError("refused", `${path} is a folder without an index.html: give the page's own file (folders are never listed).`);
    real = index;
  } else if (!info.isFile()) {
    throw new LocalPageError("refused", `${path} is not a file.`);
  }
  const realRoots = await Promise.all(roots.map(async (root) => ({ root, real: await realpath(root).catch(() => null) })));
  const names = new Map(realRoots.filter((row) => row.real).map((row) => [row.real!, name(row.root)]));
  const folders = [...names.keys()];
  const root = folders.filter((folder) => within(folder, real!, false)).sort((a, b) => b.length - a.length)[0];
  if (!root) {
    const linked = folders.find((folder) => within(folder, path, false));
    if (linked) throw new LocalPageError("refused", `${path} leads outside ${names.get(linked)} through a link, so the browser does not open it. Open the page from inside the folder.`);
    const where = folders.length ? ` (${[...names.values()].join(", ")})` : "";
    throw new LocalPageError("refused", `${path} is outside the folders this work may read${where}, so the browser does not open it. Work on a copy inside one of them, or ask your owner to share its folder with Ensemble.`);
  }
  const why = pageRefusal(root, real);
  if (why) throw new LocalPageError("refused", why === "outside" ? `${path} is outside ${names.get(root)}.` : why);
  return { root, real, rel: relative(root, real).split(sep).join("/"), suffix: named.suffix };
}

/** A file to send, opened without following a link and checked again against its path; null when it may not be sent. */
async function openServed(root: string, candidate: string): Promise<{ handle: Awaited<ReturnType<typeof open>>; size: number; real: string } | null> {
  const real = await realpath(candidate).catch(() => null);
  if (!real || pageRefusal(root, real)) return null;
  const before = await stat(real).catch(() => null);
  if (!before?.isFile() || before.nlink > 1 || before.size > MAX_FILE) return null;
  const handle = await open(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)).catch(() => null);
  if (!handle) return null;
  const opened = await handle.stat().catch(() => null);
  const again = await realpath(real).catch(() => null);
  const after = await stat(real).catch(() => null);
  // On Linux the opened file's own path settles it: no link swapped in between the checks above and the open.
  const actual = process.platform === "linux" ? await readlink(`/proc/self/fd/${handle.fd}`).catch(() => null) : real;
  if (!opened?.isFile() || opened.nlink > 1 || again !== real || actual !== real || opened.ino !== before.ino || opened.dev !== before.dev || after?.ino !== opened.ino || after?.dev !== opened.dev) {
    await handle.close().catch(() => undefined);
    return null;
  }
  return { handle, size: opened.size, real };
}

/** A request path as the folder's names, or null when one is not a plain name (`..`, an encoded slash, a NUL). */
function pathParts(pathname: string): string[] | null {
  const parts: string[] = [];
  for (const raw of pathname.split("/")) {
    if (!raw) continue;
    let part: string;
    try {
      part = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (part === "." || part === ".." || /[\\/\0]/.test(part) || part.includes(":")) return null;
    parts.push(part);
  }
  return parts;
}

/** One folder's static pages for the work's tabs, at a random host of this computer, until it is stopped. */
export class LocalPageServer {
  private constructor(
    readonly root: string,
    readonly origin: string,
    private readonly host: string,
    private readonly server: Server,
  ) {}

  /** Starts serving `root` (its real path) on 127.0.0.1 at a random port, for a random host name under `.localhost`. */
  static async start(root: string): Promise<LocalPageServer> {
    const real = await realpath(root);
    const token = randomBytes(16).toString("hex");
    let host = "";
    const server = createServer((request, response) => {
      void answer(real, host, request, response).catch(() => {
        if (!response.headersSent) response.writeHead(500);
        response.end();
      });
    });
    server.keepAliveTimeout = 2_000;
    await new Promise<void>((done, fail) => {
      server.once("error", fail);
      server.listen(0, "127.0.0.1", () => done());
    });
    server.unref();
    host = `${token}.localhost:${(server.address() as AddressInfo).port}`;
    return new LocalPageServer(real, `http://${host}`, host, server);
  }

  /** The address the browser opens for a page of this folder. */
  url(page: LocalPage): string {
    return `${this.origin}/${page.rel.split("/").map(encodeURIComponent).join("/")}${page.suffix}`;
  }

  /** A served address as the file: URL of the file it shows (with its query and fragment), or null for any other address. */
  fileUrl(address: string): string | null {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      return null;
    }
    if (url.host !== this.host || url.protocol !== "http:") return null;
    const parts = pathParts(url.pathname);
    if (!parts) return null;
    const file = pathToFileURL(join(this.root, ...parts)).href;
    return `${url.pathname.endsWith("/") && parts.length ? `${file}/` : file}${url.search}${url.hash}`;
  }

  /** Stops it: open connections are closed, and nothing listens at its address any more. */
  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((done) => this.server.close(() => done()));
  }
}

function deny(response: ServerResponse, status: number): void {
  response.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
  response.end(status === 405 ? "Only GET and HEAD." : "Not found.");
}

async function answer(root: string, host: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
  if ((request.headers.host ?? "").toLowerCase() !== host) return deny(response, 404);
  if (request.method !== "GET" && request.method !== "HEAD") return deny(response, 405);
  let pathname: string;
  try {
    pathname = new URL(request.url ?? "/", `http://${host}`).pathname;
  } catch {
    return deny(response, 404);
  }
  const parts = pathParts(pathname);
  if (!parts) return deny(response, 404);
  let candidate = join(root, ...parts);
  const info = await stat(candidate).catch(() => null);
  if (info?.isDirectory()) {
    // A folder's own page; its slash first, so the page's relative links resolve inside it.
    if (!pathname.endsWith("/")) {
      response.writeHead(301, { location: `${pathname}/`, "cache-control": "no-store" });
      response.end();
      return;
    }
    candidate = join(candidate, "index.html");
  }
  const file = await openServed(root, candidate);
  if (!file) return deny(response, 404);
  try {
    response.writeHead(200, {
      "content-type": MIME[extname(file.real).toLowerCase()] ?? "application/octet-stream",
      "content-length": String(file.size),
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cross-origin-resource-policy": "same-origin",
    });
    if (request.method === "HEAD") {
      response.end();
      return;
    }
    await new Promise<void>((done, fail) => {
      const stream = file.handle.createReadStream({ start: 0, end: Math.max(0, file.size - 1), autoClose: false });
      stream.on("error", fail);
      response.on("close", () => done());
      stream.on("end", () => done());
      if (file.size === 0) {
        stream.destroy();
        response.end();
        done();
        return;
      }
      stream.pipe(response);
    });
  } finally {
    await file.handle.close().catch(() => undefined);
  }
}
