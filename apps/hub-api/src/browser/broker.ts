/**
 * The browser broker (ensemble-node design B10): one Playwright Chromium per profile, kept in
 * Ensemble's data folder, driven through a small typed tool set by two callers, the node's device
 * tools and a coding agent's run MCP server. There is no script evaluation and no raw CDP: an agent
 * can read a page, act on it and capture it, never its cookies or storage.
 *
 * Every tab belongs to one operation (a job attempt or a node tool operation); no other operation
 * can drive or read it. Leases end with inactivity: the janitor closes expired tabs and browsers
 * left idle. A tab marked sensitive (a sign-in or a takeover) refuses every capture and every
 * action except waiting for a URL, and its live view pauses.
 *
 * A page file in a folder the work may read (`localRoots`) opens by its path or file: URL, served to
 * the work's tabs from a one-off address of this computer while they last (browser/local-pages.ts);
 * the work reads that address as the page's file: URL.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { EventEmitter } from "node:events";
import { isIP } from "node:net";
import { constants as fsConstants } from "node:fs";
import { open as openFile, realpath, rm, stat } from "node:fs/promises";
import { basename, extname, isAbsolute, relative, sep } from "node:path";
import { chromium, devices, type Browser, type BrowserContext, type Download, type ElementHandle, type Locator, type Page } from "playwright-core";
import { redactRequestUrl } from "../lib/redact.js";
import { privateAddress } from "../lib/private-address.js";
import { videoEncoder } from "../capture/encoder.js";
import { RealtimeRecording } from "../capture/frames.js";
import { CaptureError, DEFAULT_MAX_DURATION_MS, reserveFile, slugName, stillFile, VideoEncoder, type MediaFile } from "../capture/media.js";
import { findChromium, type ChromiumChoice } from "./chromium.js";
import { CleanReader } from "./clean-view.js";
import { chartDrawn, findFocus, placeForShot, usableClip, type FocusShot } from "./focus.js";
import { humanCheck } from "./human-check.js";
import { cleanPage } from "./hygiene.js";
import { interactiveSnapshot } from "./interactive.js";
import { LocalPageError, LocalPageServer, localPagePath, resolveLocalPage, type LocalPage } from "./local-pages.js";
import { browserLook, HIDE_WEBDRIVER, IGNORED_DEFAULT_ARGS, LAUNCH_ARGS } from "./launch.js";
import { readableSnapshot, scanPage, sensitiveMasks } from "./page-scan.js";
import { browserProfileDir, ensembleDataHome, isProfileName, signInProfileDir } from "./paths.js";
import { hasSecrets, hideSecrets, holdReason, SECRET_MIN_LENGTH, siteRule, type PrivacyRules } from "./privacy.js";
import { restoreSessionCookies, saveSessionCookies, SESSION_COOKIES_EVERY_MS } from "./session-cookies.js";

export type BrowserErrorCode = "not_found" | "not_yours" | "sensitive" | "refused" | "bad_input" | "unavailable" | "busy" | "timeout" | "failed";

export class BrowserError extends Error {
  constructor(
    public readonly code: BrowserErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "BrowserError";
  }
}

export type LiveFrame = {
  operation: string;
  tab: string;
  url: string;
  title: string;
  at: string;
  /** A small JPEG; absent while the view is paused. Shown to the owner only, never stored. */
  jpeg?: Buffer;
  width?: number;
  height?: number;
  /** sensitive: a sign-in; controlled: its owner is taking it over from the web. */
  paused?: "sensitive" | "controlled" | "private_site" | "secret_on_screen";
};

export type ConsoleEntry = { at: string; type: string; text: string; location?: string };
export type NetworkEntry = { at: string; method: string; url: string; status?: number; failure?: string; resourceType: string };

export type TabInfo = {
  tab: string;
  url: string;
  title: string;
  profile: string | null;
  headless: boolean;
  sensitive: boolean;
  recording: "video" | "trace" | null;
  expiresAt: string;
  /** A window a page of this work opened (window.open, a link to a new window), and the tab that opened it. */
  popup?: true;
  openedBy?: string;
};

/** Why a tab closed, as the broker's `tabClosed` event says: an agent closed it, its lease ended, its work ended, Ensemble shut down, or its page or browser closed by itself. */
export type TabClosedBy = "agent" | "lease" | "release" | "shutdown" | "page";
export type TabClosed = { tab: string; operation: string; by: TabClosedBy };

export type OpenOptions = {
  /** Navigate this tab instead of opening a new one. */
  tab?: string;
  /** A persistent profile (default "default"), or a private context with `private`. */
  profile?: string;
  private?: boolean;
  /** Show a window, when this computer has a display. */
  headed?: boolean;
  /** A Playwright device to emulate (private tabs only), such as "iPhone 13". */
  device?: string;
  viewport?: { width: number; height: number };
  /** Install Playwright's clock before the page loads (capture's frame-stepped video). */
  clock?: boolean;
  /** Close cookie banners and pop-ups once it loads (browser/hygiene.ts). */
  clean?: boolean;
  /**
   * Only the public web (web_search, web_read): every request of the tab to a private, loopback or link-local address
   * is aborted, and a response that came from one marks the tab (`reachedPrivate`). Ensemble's own reads only.
   */
  publicOnly?: boolean;
  /** Ensemble's own profiles (`search`): never a name a tool call may give. */
  ensembleProfile?: boolean;
};

/** Profiles only Ensemble's own reads use (web_search, web_read): a tool call cannot open them or sign in there. */
export const ENSEMBLE_PROFILES = new Set(["search"]);

/** Whether an address is on the public web (web_read's refusals), resolving its name now. */
export function isPublicUrl(url: string, names: Map<string, Promise<boolean>> = new Map()): Promise<boolean> {
  return publicRequest(url, names);
}

/** Whether a request's address is on the public web: an IP literal checked as it is, a name by every address it resolves to. */
async function publicRequest(url: string, names: Map<string, Promise<boolean>>): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol === "data:" || parsed.protocol === "blob:" || url === "about:blank") return true;
  if (!/^(?:https?|wss?):$/.test(parsed.protocol)) return false;
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(host)) return !privateAddress(host);
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return false;
  let known = names.get(host);
  if (!known) {
    known = dnsLookup(host, { all: true, verbatim: true }).then(
      (rows) => rows.length > 0 && rows.every((row) => !privateAddress(row.address)),
      () => false,
    );
    names.set(host, known);
  }
  return known;
}

export type ScreenshotOptions = {
  fullPage?: boolean;
  element?: string;
  viewport?: { width: number; height: number };
  name?: string;
  format?: "png" | "jpeg";
  /** What to capture, in words ("the stock chart"): found, scrolled to and captured with a margin (browser/focus.ts). */
  focus?: string;
  /** The runtime's own: an element by CSS selector, captured like a focus. */
  focusSelector?: string;
  /** Close cookie banners first (browser/hygiene.ts). */
  clean?: boolean;
};

export type Screenshot = MediaFile & { focus?: string; focusFound?: boolean; focusOn?: string; dismissed?: string[] };

export type OperationOptions = {
  /** Where screenshots, downloads, traces and videos are written (the run's evidence folder). */
  evidenceDir?: string;
  /** Folders `upload` may send files from, besides `evidenceDir` (files the owner attached). */
  uploadRoots?: string[];
  /** Live view: a small JPEG about every 3 s while the operation holds a tab. */
  onLiveFrame?: (frame: LiveFrame) => void;
  /** How long a tab lives without use (default: the broker's). */
  leaseMs?: number;
  /** The longest video `record` makes (default two minutes). */
  maxVideoMs?: number;
  /**
   * Work with the internet off: its tabs open and load only this computer's own addresses
   * (localhost, 127.0.0.0/8, ::1); every other request is aborted.
   */
  loopbackOnly?: boolean;
  /**
   * Folders whose page files the work may open by path or file: URL (a run's folder, a folder the
   * owner shares): each is served to the work's tabs alone, never as file: (browser/local-pages.ts).
   */
  localRoots?: string[];
};

export type BrokerOptions = {
  dataHome?: string;
  /** A Chromium to use instead of the one `findChromium` picks. */
  executablePath?: string;
  /** More Chromium command-line flags for every browser it starts (a proxy, host rules). */
  args?: string[];
  leaseMs?: number;
  idleBrowserMs?: number;
  janitorMs?: number;
  liveViewMs?: number;
  snapshotChars?: number;
  maxTabsPerOperation?: number;
  privacy?: () => PrivacyRules | Promise<PrivacyRules>;
  env?: NodeJS.ProcessEnv;
  platform?: string;
  now?: () => number;
  log?: (message: string) => void;
};

type ContextEntry = {
  key: string;
  profile: string | null;
  owner: string | null;
  context: BrowserContext;
  headless: boolean;
  idleSince: number | null;
  tracing: { operation: string; tab: string; held: string | null; timer: NodeJS.Timeout } | null;
  /** A profile's session cookies are written this often (browser/session-cookies.ts). */
  cookieTimer?: NodeJS.Timeout;
};

type Recording = { kind: "video"; video: RealtimeRecording; watch: { held: string | null; never: boolean; rules: PrivacyRules } } | { kind: "trace" };

type Tab = {
  id: string;
  operation: string;
  page: Page;
  entry: ContextEntry;
  lastUsed: number;
  expiresAt: number;
  sensitive: boolean;
  consoleLog: ConsoleEntry[];
  network: NetworkEntry[];
  downloads: Download[];
  recording: Recording | null;
  /** Its browser is restarting (shown in a window): the old page closing does not close the tab. */
  moving?: boolean;
  /** Its owner is controlling it from the web (takeover/): its live view says so rather than "signing in". */
  controlled?: boolean;
  /**
   * Held for its owner (a sign-in waits on it, logins/requests.ts): when its page or its browser closes
   * without Ensemble closing it (a crash, its window closed on the screen), it is opened again at the
   * address it showed, under the same id (in a browser without a window when its own went). `revives`
   * counts those within `since`.
   */
  held?: { revives: number; since: number };
  /** Settles when a held tab that is being opened again is back (or gone). */
  reviving?: Promise<void>;
  /** A popup: the tab whose page opened it. It shares that tab's lease (`family`). */
  openedBy?: string;
};

type Operation = {
  id: string;
  options: OperationOptions;
  live: { timer: NodeJS.Timeout; busy: boolean; paused: LiveFrame["paused"] | null; quality: number } | null;
  lastUsed: number;
};

const LOG_LIMIT = 300;
/** Recordings finished by a tab closing, kept for their work: per operation, and operations in all. */
const FINISHED_PER_OPERATION = 20;
const FINISHED_OPERATIONS = 200;
const PRIVATE_IDLE_MS = 30_000;
/** A held tab is opened again at most this often within `REVIVE_WINDOW_MS`: a page that keeps closing itself is let go. */
const MAX_REVIVES = 3;
const REVIVE_WINDOW_MS = 10 * 60_000;
/** A closed page waits this long before its tab opens again, so a browser that is exiting has gone. */
const REVIVE_AFTER_MS = 500;
const PREVIEW_REASON = "The owner asked to see captures of this site before they are sent.";
const EXPOSED_REASON = "A one-time code or card field was on screen.";
const REF = /^(?:f\d+)?e\d+$/;
const DEFAULT_VIEWPORT = { width: 1280, height: 800 };
/** How long an action waits after it is done for a window it opened to show up. */
const POPUP_GRACE_MS = 300;
/** How long a new window gets to load, so its title and site can be told. */
const POPUP_LOAD_MS = 3_000;
const MAX_UPLOAD = 50 * 1024 * 1024;
const MAX_DOWNLOAD = 100 * 1024 * 1024;
const CREDENTIAL_NAME = /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.pgpass|\.git-credentials|credentials(?:\..*)?|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|.*\.(?:pem|key|p12|pfx|jks|keystore|kdbx|ovpn))$/i;

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".json": "application/json",
  ".zip": "application/zip",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".html": "text/html",
};

export function mimeFor(name: string): string {
  return MIME[extname(name).toLowerCase()] ?? "application/octet-stream";
}

function within(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel) && !rel.startsWith(`..${sep}`));
}

/** Only web pages: `file:`, `chrome:`, `javascript:` and the like would reach past the browser (page files open through `open`'s folders instead). */
export function checkUrl(url: string): string {
  if (url === "about:blank") return url;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new BrowserError("bad_input", `"${url.slice(0, 200)}" is not a full URL. Give one starting with http:// or https://, or a page file's full path.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new BrowserError("refused", `The browser opens http and https pages, and page files in the folders this work may read by their full path, not ${parsed.protocol} addresses.`);
  return parsed.toString();
}

/** An http(s) or ws(s) address of this computer itself: localhost, 127.0.0.0/8 or ::1. */
export function isLoopbackUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, "");
    return host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127(\.\d{1,3}){3}$/.test(host);
  } catch {
    return false;
  }
}

/** A snapshot reference, or else a CSS selector. */
export function elementSelector(target: string): string {
  if (!target || target.length > 500) throw new BrowserError("bad_input", "Give an element reference from a snapshot, or a CSS selector.");
  return REF.test(target) ? `aria-ref=${target}` : `css=${target}`;
}

function checkRef(ref: string): string {
  if (!REF.test(ref)) throw new BrowserError("bad_input", `"${String(ref).slice(0, 40)}" is not an element reference. Use a [ref=…] value from the latest snapshot.`);
  return ref;
}

/** A display the browser can show a window on. */
export function hasDisplay(env: NodeJS.ProcessEnv, platform: string): boolean {
  if (platform === "darwin" || platform === "win32") return true;
  return Boolean(env.DISPLAY?.trim() || env.WAYLAND_DISPLAY?.trim());
}

/** The accessible role and name of an element, as a function the page runs (see BrowserBroker.accessibleLabel). */
const ACCESSIBLE_LABEL = `(el) => {
  const clean = (value) => String(value || "").replace(/\\s+/g, " ").trim();
  const textOf = (node) => clean(node && node.textContent);
  const tag = el.tagName.toLowerCase();
  const type = (el.getAttribute("type") || "").toLowerCase();
  const role = el.getAttribute("role") || (tag === "a" ? "link" : tag === "button" || tag === "summary" || (tag === "input" && ["submit", "button", "image", "reset"].includes(type)) ? "button" : tag === "input" || tag === "textarea" ? "textbox" : tag === "select" ? "combobox" : tag === "img" ? "img" : tag);
  let name = "";
  const by = el.getAttribute("aria-labelledby");
  if (by) name = clean(by.split(/\\s+/).map((id) => textOf(document.getElementById(id))).join(" "));
  if (!name) name = clean(el.getAttribute("aria-label"));
  if (!name && tag === "input" && ["submit", "button", "image", "reset"].includes(type)) name = clean(el.value || el.getAttribute("alt"));
  if (!name && (tag === "input" || tag === "textarea" || tag === "select") && el.labels && el.labels[0]) name = textOf(el.labels[0]);
  if (!name && tag === "img") name = clean(el.getAttribute("alt"));
  if (!name && !(tag === "input" || tag === "textarea" || tag === "select")) {
    const parts = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) parts.push(child.textContent);
        else if (child.nodeType === 1 && child.getAttribute("aria-hidden") !== "true") {
          if (child.tagName === "IMG") parts.push(child.getAttribute("alt") || "");
          else if (child.getAttribute("aria-label")) parts.push(child.getAttribute("aria-label"));
          else walk(child);
        }
      }
    };
    walk(el);
    name = clean(parts.join(" "));
  }
  if (!name) name = clean(el.getAttribute("title"));
  return name ? role + " " + JSON.stringify(name.slice(0, 200)) : role;
}`;

export class BrowserBroker {
  /** `tabClosed` (`TabClosed`): a tab closed, and why. Live views end with their tab (takeover/session.ts, device-tools/terminal-sessions.ts). */
  readonly events = new EventEmitter();
  private readonly options: Required<Pick<BrokerOptions, "leaseMs" | "idleBrowserMs" | "janitorMs" | "liveViewMs" | "snapshotChars" | "maxTabsPerOperation">> & BrokerOptions;
  private readonly contexts = new Map<string, ContextEntry>();
  private readonly launching = new Map<string, Promise<ContextEntry>>();
  private readonly tabs = new Map<string, Tab>();
  private readonly pageTabs = new WeakMap<Page, Tab>();
  /** Tabs kept to the public web (`keepPublic`), and those of them that got an answer from a private address. */
  private readonly publicTabs = new Set<string>();
  private readonly privateTabs = new Set<string>();
  private readonly operations = new Map<string, Operation>();
  private readonly finished = new Map<string, MediaFile[]>();
  /** Page folders served to an operation's tabs (browser/local-pages.ts), by operation and folder. */
  private readonly localServers = new Map<string, { operation: string; starting: Promise<LocalPageServer>; server?: LocalPageServer }>();
  private privateBrowser: Promise<Browser> | null = null;
  private reader: CleanReader | null = null;
  private janitor: NodeJS.Timeout | null = null;
  private counter = 0;
  private closed = false;

  constructor(options: BrokerOptions = {}) {
    this.options = {
      leaseMs: 10 * 60_000,
      idleBrowserMs: 5 * 60_000,
      janitorMs: 15_000,
      liveViewMs: 3_000,
      snapshotChars: 24_000,
      maxTabsPerOperation: 50,
      ...options,
    };
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private log(message: string): void {
    this.options.log?.(`browser: ${message}`);
  }

  private async rules(): Promise<PrivacyRules> {
    return (await this.options.privacy?.()) ?? {};
  }

  /** The owner's privacy rules, as the broker applies them (capture uses the same). */
  privacyRules(): Promise<PrivacyRules> {
    return this.rules();
  }

  /** The folder this broker keeps its profiles in, and the web search its engines' state (browser/search). */
  dataHome(): string {
    return this.options.dataHome ?? ensembleDataHome(this.options.env);
  }

  /** The Chromium the broker launches, or why there is none. */
  chromium(headless: boolean): ChromiumChoice | null {
    if (this.options.executablePath) return { executablePath: this.options.executablePath, kind: "chromium", revision: null, matches: false, source: "explicit" };
    return findChromium({ headless, dataHome: this.dataHome() });
  }

  private executable(headless: boolean): string {
    const choice = this.chromium(headless) ?? (headless ? null : this.chromium(true));
    if (!choice) throw new BrowserError("unavailable", "No Chromium on this computer. Run `ensemble capture setup` to install Playwright's Chromium.");
    return choice.executablePath;
  }

  private startJanitor(): void {
    if (this.janitor || this.closed) return;
    this.janitor = setInterval(() => void this.sweep().catch((error: unknown) => this.log(`janitor: ${String(error)}`)), this.options.janitorMs);
    this.janitor.unref();
  }

  // ── operations ────────────────────────────────────────────────────────────

  /** The tool set for one operation. Options given here replace earlier ones for that operation. */
  operation(id: string, options?: OperationOptions): BrowserOperation {
    if (!id || id.length > 200) throw new BrowserError("bad_input", "An operation id is required.");
    let op = this.operations.get(id);
    if (!op) {
      op = { id, options: {}, live: null, lastUsed: this.now() };
      this.operations.set(id, op);
    }
    if (options) {
      op.options = { ...op.options, ...options };
      if (!options.onLiveFrame && op.live && "onLiveFrame" in options) this.stopLive(op);
    }
    this.updateLive(op);
    return new BrowserOperation(this, id, op.options);
  }

  /** The operation's record, made again with the facade's options if the janitor forgot it while it was idle. */
  private op(id: string, revive?: OperationOptions): Operation {
    let op = this.operations.get(id);
    if (!op) {
      if (!revive) throw new BrowserError("not_found", "Unknown operation.");
      op = { id, options: { ...revive }, live: null, lastUsed: this.now() };
      this.operations.set(id, op);
    }
    op.lastUsed = this.now();
    return op;
  }

  /** For the facade: keeps the operation known, with the options it was given. */
  keep(id: string, options: OperationOptions): void {
    const op = this.op(id, options);
    this.updateLive(op);
  }

  private tabsOf(operation: string): Tab[] {
    return [...this.tabs.values()].filter((tab) => tab.operation === operation);
  }

  /** The tab, if this operation owns it. Using it renews its lease. */
  private tab(operation: string, id: string, purpose: "act" | "observe" | "close" | "wait" = "act"): Tab {
    const tab = this.tabs.get(id);
    if (!tab || tab.page.isClosed()) throw new BrowserError("not_found", `There is no tab ${id}. Open one with browser_open.`);
    if (tab.operation !== operation) throw new BrowserError("not_yours", `Tab ${id} belongs to other work. Open your own tab.`);
    if (tab.sensitive && purpose !== "close" && purpose !== "wait") {
      throw new BrowserError("sensitive", `Tab ${id} is in a sign-in or takeover step. It cannot be read, captured or driven until the owner finishes.`);
    }
    const op = this.op(operation);
    tab.lastUsed = this.now();
    const until = tab.lastUsed + (op.options.leaseMs ?? this.options.leaseMs);
    for (const member of this.family(tab)) member.expiresAt = Math.max(member.expiresAt, until);
    tab.expiresAt = until;
    return tab;
  }

  /**
   * A tab with the windows it opened (and theirs) and the tab that opened it: one lease. Using any of
   * them keeps all of them, and none closes while one of them is held for the owner.
   */
  private family(tab: Tab): Tab[] {
    let root = tab;
    for (let up = root.openedBy ? this.tabs.get(root.openedBy) : undefined; up && up.operation === tab.operation && up !== tab; up = up.openedBy ? this.tabs.get(up.openedBy) : undefined) root = up;
    const members = [root];
    for (let index = 0; index < members.length; index += 1) {
      for (const other of this.tabs.values()) if (other.openedBy === members[index]!.id && other.operation === tab.operation && !members.includes(other)) members.push(other);
    }
    return members;
  }

  private evidenceDir(operation: string): string {
    const dir = this.op(operation).options.evidenceDir;
    if (!dir) throw new BrowserError("unavailable", "This work has no evidence folder, so nothing can be saved from the browser.");
    return dir;
  }

  /** A page address as an agent may read it: secret query values, saved secrets and key shapes hidden. */
  private safeUrl(url: string, rules: PrivacyRules): string {
    return hideSecrets(redactRequestUrl(this.shownLocal(url)), rules);
  }

  // ── page files (browser/local-pages.ts) ──────────────────────────────────

  /** The page a path or file: URL names, in one of the operation's folders; refused with what to do instead. */
  private async localPage(operation: string, address: string): Promise<LocalPage> {
    try {
      return await resolveLocalPage(address, this.op(operation).options.localRoots ?? []);
    } catch (error) {
      if (error instanceof LocalPageError) throw new BrowserError(error.code, error.message);
      throw error;
    }
  }

  /** The address a page is served at for this operation: its folder's server, started on first use. */
  private async serveLocal(operation: string, page: LocalPage): Promise<string> {
    const key = `${operation}\0${page.root}`;
    let entry = this.localServers.get(key);
    if (!entry) {
      const started: { operation: string; starting: Promise<LocalPageServer>; server?: LocalPageServer } = { operation, starting: LocalPageServer.start(page.root) };
      started.starting.then(
        (server) => (started.server = server),
        () => this.localServers.delete(key),
      );
      this.localServers.set(key, started);
      entry = started;
    }
    return (await entry.starting).url(page);
  }

  /** Stops the operation's page servers once none of its tabs is left. */
  private async stopLocal(operation: string): Promise<void> {
    if (this.tabsOf(operation).length) return;
    for (const [key, entry] of [...this.localServers]) {
      if (entry.operation !== operation) continue;
      this.localServers.delete(key);
      await (await entry.starting.catch(() => null))?.stop().catch(() => undefined);
    }
  }

  /** A served page's address as the file: URL of what it shows; any other address as it is. */
  private shownLocal(url: string): string {
    if (!this.localServers.size || !/^http:\/\/[0-9a-f]{32}\.localhost:/i.test(url)) return url;
    for (const entry of this.localServers.values()) {
      const file = entry.server?.fileUrl(url);
      if (file) return file;
    }
    return url;
  }

  /**
   * The file a served address of this operation shows, or null: an address the work copied from a
   * snapshot is the same page file, judged as its folder (device-tools/capture.ts).
   */
  localFile(operation: string, url: string): string | null {
    for (const entry of this.localServers.values()) {
      if (entry.operation !== operation) continue;
      const file = entry.server?.fileUrl(url);
      if (file) return file;
    }
    return null;
  }

  private info(tab: Tab, rules: PrivacyRules = {}): TabInfo {
    return {
      tab: tab.id,
      url: tab.page.isClosed() || tab.sensitive ? "" : this.safeUrl(tab.page.url(), rules),
      title: "",
      profile: tab.entry.profile,
      headless: tab.entry.headless,
      sensitive: tab.sensitive,
      recording: tab.recording?.kind ?? (tab.entry.tracing?.tab === tab.id ? "trace" : null),
      expiresAt: new Date(tab.expiresAt).toISOString(),
      ...(tab.openedBy ? { popup: true as const, openedBy: tab.openedBy } : {}),
    };
  }

  private async describe(tab: Tab): Promise<TabInfo> {
    const rules = await this.rules();
    const info = this.info(tab, rules);
    info.title = tab.sensitive || tab.page.isClosed() ? "" : hideSecrets(await tab.page.title().catch(() => ""), rules);
    return info;
  }

  // ── contexts ──────────────────────────────────────────────────────────────

  private async contextFor(operation: string, input: { profile: string | null; headed: boolean; device?: string; viewport?: { width: number; height: number } }): Promise<{ entry: ContextEntry; note?: string }> {
    const wantHeadless = !input.headed || !hasDisplay(this.options.env ?? process.env, this.options.platform ?? process.platform);
    const note = input.headed && wantHeadless ? "There is no display on this computer, so the browser runs without a window." : undefined;
    if (input.profile === null) {
      const key = `private:${operation}`;
      const existing = this.contexts.get(key);
      if (existing) return { entry: existing, note };
      const pending = this.launching.get(key) ?? this.launchPrivate(key, operation, input.device, input.viewport);
      this.launching.set(key, pending);
      try {
        return { entry: await pending, note };
      } finally {
        this.launching.delete(key);
      }
    }
    if (input.device) throw new BrowserError("bad_input", "Device emulation needs a private tab (private: true); the profile's browser keeps its own settings.");
    const key = `profile:${input.profile}`;
    const existing = this.contexts.get(key);
    if (existing) {
      if (existing.tracing && existing.tracing.operation !== operation) throw new BrowserError("busy", "Other work is recording a trace in this browser profile. Try again when it ends, or use a private tab.");
      if (existing.headless === wantHeadless) return { entry: existing, note };
      // Switching between a window and none restarts the browser, so only when no tab is open in it.
      const open = [...this.tabs.values()].some((tab) => tab.entry === existing);
      if (open) return { entry: existing, note: `The browser is already open ${existing.headless ? "without" : "with"} a window, so this tab opens there.` };
      await this.closeContext(existing);
    }
    const pending = this.launching.get(key) ?? this.launchProfile(key, input.profile, wantHeadless);
    this.launching.set(key, pending);
    try {
      return { entry: await pending, note };
    } finally {
      this.launching.delete(key);
    }
  }

  private async launchProfile(key: string, profile: string, headless: boolean): Promise<ContextEntry> {
    const platform = this.options.platform ?? process.platform;
    const args = [...LAUNCH_ARGS, ...(!headless && platform === "linux" ? ["--ozone-platform-hint=auto"] : []), ...(this.options.args ?? [])];
    let context: BrowserContext;
    try {
      const executablePath = this.executable(headless);
      context = await chromium.launchPersistentContext(browserProfileDir(profile, this.dataHome()), {
        executablePath,
        headless,
        viewport: DEFAULT_VIEWPORT,
        acceptDownloads: true,
        args,
        ignoreDefaultArgs: IGNORED_DEFAULT_ARGS,
        ...browserLook({ executablePath, platform }),
        handleSIGINT: false,
        handleSIGTERM: false,
        handleSIGHUP: false,
      });
    } catch (error) {
      if (error instanceof BrowserError) throw error;
      const message = error instanceof Error ? error.message.split("\n")[0]! : String(error);
      throw new BrowserError("unavailable", /ProcessSingleton|SingletonLock|profile.*in use/i.test(message) ? `The browser profile "${profile}" is open in another Chromium. Close it first.` : `The browser did not start: ${message}`);
    }
    await context.addInitScript(HIDE_WEBDRIVER).catch(() => undefined);
    // Sign-ins for the session only survive a restart: their cookies come back, and are kept as they change.
    const profileDir = browserProfileDir(profile, this.dataHome());
    const restored = await restoreSessionCookies(context, profileDir);
    const entry: ContextEntry = { key, profile, owner: null, context, headless, idleSince: this.now(), tracing: null };
    entry.cookieTimer = setInterval(() => void saveSessionCookies(entry.context, profileDir), SESSION_COOKIES_EVERY_MS);
    entry.cookieTimer.unref();
    this.watchContext(entry);
    this.log(`started profile ${profile} (${headless ? "headless" : "with a window"})${restored ? `; ${restored} session cookie(s) restored` : ""}`);
    return entry;
  }

  private async launchPrivate(key: string, operation: string, device?: string, viewport?: { width: number; height: number }): Promise<ContextEntry> {
    let emulation = {};
    if (device) {
      const descriptor = devices[device];
      if (!descriptor) throw new BrowserError("bad_input", `Unknown device "${device}". Use a Playwright device name such as "iPhone 13" or "Pixel 7".`);
      const { defaultBrowserType: _ignored, ...rest } = descriptor;
      emulation = rest;
    }
    this.privateBrowser ??= chromium.launch({ executablePath: this.executable(true), headless: true, args: [...LAUNCH_ARGS, ...(this.options.args ?? [])], ignoreDefaultArgs: IGNORED_DEFAULT_ARGS, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
    let browser: Browser;
    try {
      browser = await this.privateBrowser;
    } catch (error) {
      this.privateBrowser = null;
      if (error instanceof BrowserError) throw error;
      throw new BrowserError("unavailable", `The browser did not start: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    }
    // An emulated device keeps its own user agent.
    const look = browserLook({ platform: this.options.platform ?? process.platform, version: browser.version() });
    const context = await browser.newContext({ viewport: DEFAULT_VIEWPORT, acceptDownloads: true, ...look, ...emulation, ...(viewport ? { viewport } : {}) });
    await context.addInitScript(HIDE_WEBDRIVER).catch(() => undefined);
    const entry: ContextEntry = { key, profile: null, owner: operation, context, headless: true, idleSince: this.now(), tracing: null };
    this.watchContext(entry);
    return entry;
  }

  private watchContext(entry: ContextEntry): void {
    this.contexts.set(entry.key, entry);
    entry.context.on("close", () => {
      if (entry.cookieTimer) clearInterval(entry.cookieTimer);
      if (this.contexts.get(entry.key) === entry) this.contexts.delete(entry.key);
      for (const tab of [...this.tabs.values()]) if (tab.entry === entry && !tab.moving) this.lost(tab, "browser");
    });
    this.startJanitor();
  }

  private async closeContext(entry: ContextEntry): Promise<void> {
    this.contexts.delete(entry.key);
    // Before its pages close: Chromium drops session cookies as its last page goes.
    await this.keepSessionCookies(entry);
    for (const tab of [...this.tabs.values()]) if (tab.entry === entry) await this.closeTab(tab, this.closed ? "shutdown" : "lease");
    if (entry.tracing) await this.discardTrace(entry, "its browser closed");
    await entry.context.close().catch(() => undefined);
  }

  /** Writes a profile's session cookies before its browser closes or restarts (`stop`), or its last page closes (browser/session-cookies.ts). */
  private async keepSessionCookies(entry: ContextEntry, stop = true): Promise<void> {
    if (stop && entry.cookieTimer) clearInterval(entry.cookieTimer);
    if (entry.profile !== null) await saveSessionCookies(entry.context, browserProfileDir(entry.profile, this.dataHome()));
  }

  // ── tabs ──────────────────────────────────────────────────────────────────

  private register(page: Page, operation: string, entry: ContextEntry, opener?: Tab): Tab {
    const known = this.pageTabs.get(page);
    if (known) return known;
    this.counter += 1;
    const now = this.now();
    const op = this.op(operation);
    const tab: Tab = {
      id: `t${this.counter}`,
      operation,
      page,
      entry,
      lastUsed: now,
      // A popup keeps its opener's lease.
      expiresAt: Math.max(now + (op.options.leaseMs ?? this.options.leaseMs), opener?.expiresAt ?? 0),
      ...(opener ? { openedBy: opener.id } : {}),
      sensitive: false,
      consoleLog: [],
      network: [],
      downloads: [],
      recording: null,
    };
    this.tabs.set(tab.id, tab);
    this.pageTabs.set(page, tab);
    entry.idleSince = null;
    this.watchPage(tab, page);
    this.updateLive(op);
    return tab;
  }

  /** The page's console, network and download logs for its tab; a popup becomes a tab of the same work. */
  private watchPage(tab: Tab, page: Page): void {
    const operation = tab.operation;
    const push = <T>(list: T[], item: T) => {
      if (tab.sensitive) return;
      list.push(item);
      if (list.length > LOG_LIMIT) list.splice(0, list.length - LOG_LIMIT);
    };
    const at = () => new Date(this.now()).toISOString();
    page.on("console", (message) => {
      const location = message.location();
      push(tab.consoleLog, { at: at(), type: message.type(), text: message.text().slice(0, 4_000), location: location.url ? `${redactRequestUrl(this.shownLocal(location.url))}:${location.lineNumber}` : undefined });
    });
    page.on("pageerror", (error) => push(tab.consoleLog, { at: at(), type: "pageerror", text: `${error.name}: ${error.message}`.slice(0, 4_000) }));
    page.on("requestfailed", (request) => {
      push(tab.network, { at: at(), method: request.method(), url: redactRequestUrl(this.shownLocal(request.url())).slice(0, 2_000), failure: request.failure()?.errorText ?? "failed", resourceType: request.resourceType() });
    });
    page.on("response", (response) => {
      if (response.status() < 400) return;
      const request = response.request();
      push(tab.network, { at: at(), method: request.method(), url: redactRequestUrl(this.shownLocal(response.url())).slice(0, 2_000), status: response.status(), resourceType: request.resourceType() });
    });
    page.on("download", (download) => {
      tab.downloads.push(download);
      if (tab.downloads.length > 10) tab.downloads.shift();
    });
    page.on("popup", (popup) => {
      if (this.tabsOf(operation).length < this.options.maxTabsPerOperation) this.register(popup, operation, tab.entry, tab);
      else void popup.close().catch(() => undefined);
    });
    page.on("close", () => {
      if (tab.page === page && !tab.moving) this.lost(tab, "page");
    });
  }

  /** A tab whose page or browser closed without Ensemble closing it: a held one opens again, any other is gone. */
  private lost(tab: Tab, what: "page" | "browser"): void {
    if (this.tabs.get(tab.id) !== tab) return;
    if (!tab.held || this.closed) return this.forgetTab(tab);
    const now = this.now();
    if (now - tab.held.since > REVIVE_WINDOW_MS) tab.held = { revives: 0, since: now };
    if (tab.held.revives >= MAX_REVIVES) {
      this.log(`${tab.id} closed again; letting it go`);
      return this.forgetTab(tab);
    }
    tab.held.revives += 1;
    tab.moving = true;
    const url = tab.page.url();
    tab.reviving = this.revive(tab, url, what).finally(() => {
      tab.reviving = undefined;
    });
  }

  /** Opens a held tab again at `url` (its browser, else one without a window): a new page under the same id, still sensitive if it was. */
  private async revive(tab: Tab, url: string, what: "page" | "browser"): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, REVIVE_AFTER_MS));
    try {
      if (this.closed || this.tabs.get(tab.id) !== tab) throw new Error("gone");
      const profile = tab.entry.profile;
      const found = await this.contextFor(tab.operation, { profile, headed: false });
      const context = found.entry.context;
      const page = context.pages().find((candidate) => !this.pageTabs.has(candidate) && candidate.url() === "about:blank") ?? (await context.newPage());
      if (this.tabs.get(tab.id) !== tab) {
        await page.close().catch(() => undefined);
        throw new Error("gone");
      }
      tab.page = page;
      tab.entry = found.entry;
      found.entry.idleSince = null;
      this.pageTabs.set(page, tab);
      this.watchPage(tab, page);
      tab.moving = false;
      if (this.operations.get(tab.operation)?.options.loopbackOnly) await page.route("**/*", (route) => (isLoopbackUrl(route.request().url()) ? route.continue() : route.abort("blockedbyclient")));
      if (/^https?:/i.test(url)) await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => undefined);
      this.log(`${tab.id} opened again: its ${what} closed while it was held for its owner`);
    } catch (error) {
      tab.moving = false;
      if (this.tabs.get(tab.id) === tab) {
        this.log(`${tab.id} could not open again: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
        this.forgetTab(tab);
      }
    }
  }

  private forgetTab(tab: Tab, by: TabClosedBy = "page"): void {
    if (this.tabs.get(tab.id) !== tab) return;
    this.tabs.delete(tab.id);
    this.publicTabs.delete(tab.id);
    this.privateTabs.delete(tab.id);
    this.events.emit("tabClosed", { tab: tab.id, operation: tab.operation, by } satisfies TabClosed);
    if (tab.recording?.kind === "video") void tab.recording.video.stop().catch(() => undefined);
    if (![...this.tabs.values()].some((other) => other.entry === tab.entry)) tab.entry.idleSince = this.now();
    const op = this.operations.get(tab.operation);
    if (op) this.updateLive(op);
    void this.stopLocal(tab.operation);
  }

  private async closeTab(tab: Tab, by: TabClosedBy): Promise<void> {
    if (tab.recording?.kind === "video") {
      // Finished with its tab (a close, a release, an expired lease): kept for its work to take, held as it was watched.
      const recording = tab.recording;
      const file = await recording.video.stop().catch(() => null);
      if (file) {
        if (recording.watch.held) Object.assign(file, { held: true, reason: recording.watch.held });
        const files = [...(this.finished.get(tab.operation) ?? []), file].slice(-FINISHED_PER_OPERATION);
        this.finished.delete(tab.operation);
        this.finished.set(tab.operation, files);
        while (this.finished.size > FINISHED_OPERATIONS) this.finished.delete(this.finished.keys().next().value!);
      }
    }
    if (tab.entry.tracing?.tab === tab.id) await this.discardTrace(tab.entry, "its tab closed");
    tab.recording = null;
    this.forgetTab(tab, by);
    // The profile's last page: Chromium ends its session as it closes, so its session cookies are kept first.
    if (tab.entry.profile !== null && tab.entry.context.pages().every((page) => page === tab.page)) await this.keepSessionCookies(tab.entry, false);
    await tab.page.close().catch(() => undefined);
  }

  async open(operation: string, url: string, input: OpenOptions = {}): Promise<TabInfo & { status: number | null; error?: string; note?: string; dismissed?: string[] }> {
    // A page file opens from its folder's address on this computer (browser/local-pages.ts), never as file:.
    const local = localPagePath(url) ? await this.localPage(operation, url) : null;
    const target = local ? "" : checkUrl(url);
    const loopbackOnly = this.op(operation).options.loopbackOnly === true;
    if (!local && loopbackOnly && target !== "about:blank" && !isLoopbackUrl(target)) {
      throw new BrowserError("refused", "This work has the internet off: the browser opens only this computer's own addresses (localhost).");
    }
    let tab: Tab;
    let note: string | undefined;
    if (input.tab) {
      tab = this.tab(operation, input.tab);
    } else {
      const profile = input.private ? null : (input.profile ?? "default");
      if (profile !== null && !isProfileName(profile)) throw new BrowserError("bad_input", `"${profile}" is not a browser profile name.`);
      // Ensemble's own clean browsers keep these beside each profile (browser/clean-view.ts, sign-ins), and its own reads have theirs.
      if (profile !== null && (/-(?:clean|signin)$/i.test(profile) || (ENSEMBLE_PROFILES.has(profile.toLowerCase()) && !input.ensembleProfile))) throw new BrowserError("bad_input", `"${profile}" is the name of Ensemble's own browser profile. Use another name.`);
      if (this.tabsOf(operation).length >= this.options.maxTabsPerOperation) throw new BrowserError("busy", `This work already has ${this.options.maxTabsPerOperation} tabs open. Close some first.`);
      const found = await this.contextFor(operation, { profile, headed: Boolean(input.headed), device: input.device, viewport: input.viewport });
      note = found.note;
      const ended = found.entry.profile !== null && found.entry.context.pages().length === 0;
      const blank = found.entry.context.pages().find((page) => !this.pageTabs.has(page) && page.url() === "about:blank");
      tab = this.register(blank ?? (await found.entry.context.newPage()), operation, found.entry);
      // Its last page had closed, which ended the session's cookies in Chromium: they come back (browser/session-cookies.ts).
      if (ended) await restoreSessionCookies(found.entry.context, browserProfileDir(found.entry.profile!, this.dataHome()));
      if (input.viewport && profile !== null) await tab.page.setViewportSize(input.viewport);
      if (loopbackOnly) await tab.page.route("**/*", (route) => (isLoopbackUrl(route.request().url()) ? route.continue() : route.abort("blockedbyclient")));
      if (input.publicOnly) await this.keepPublic(tab);
    }
    let status: number | null = null;
    let error: string | undefined;
    const address = local ? await this.serveLocal(operation, local) : target;
    // Capture's frame-stepped video controls the page's time from its first script.
    if (input.clock) await tab.page.clock.install();
    if (address !== "about:blank") {
      try {
        const response = await tab.page.goto(address, { waitUntil: "domcontentloaded", timeout: 30_000 });
        status = response?.status() ?? null;
      } catch (failure) {
        error = (failure instanceof Error ? failure.message : String(failure)).split("\n")[0]!.replace(/^page\.goto: /, "");
      }
    }
    // This computer's own addresses are apps under test: their dialogs stay as they are.
    const dismissed = input.clean && address !== "about:blank" && !error && !isLoopbackUrl(address) ? (await cleanPage(tab.page, { moment: "load" })).dismissed : [];
    return { ...(await this.describe(tab)), status, ...(error ? { error } : {}), ...(note ? { note } : {}), ...(dismissed.length ? { dismissed } : {}) };
  }

  /**
   * Whether the tab shows a human check or a page that refuses automated browsing, and which
   * (browser/human-check.ts): from its title, its visible text and its visible frames.
   */
  async humanCheck(operation: string, id: string, input: { status?: number | null } = {}): Promise<string | null> {
    const page = this.tab(operation, id, "observe").page;
    const title = await page.title().catch(() => "");
    const text = await page.locator("body").innerText({ timeout: 2_000 }).catch(() => "");
    const frames: string[] = [];
    for (const frame of page.frames().slice(1, 20)) {
      const element = await frame.frameElement().catch(() => null);
      const box = element ? await element.boundingBox().catch(() => null) : null;
      await element?.dispose().catch(() => undefined);
      if (box && box.width >= 40 && box.height >= 30 && box.x + box.width > 0 && box.y + box.height > 0) frames.push(frame.url());
    }
    return humanCheck({ title, text, frames, status: input.status ?? null });
  }

  async list(operation: string): Promise<TabInfo[]> {
    this.op(operation);
    return Promise.all(this.tabsOf(operation).map((tab) => this.describe(tab)));
  }

  async close(operation: string, id: string): Promise<{ closed: string }> {
    await this.closeTab(this.tab(operation, id, "close"), "agent");
    return { closed: id };
  }

  /** Where the tabs of an operation stand: the highest tab number so far, for `openedSince`. */
  tabMark(): number {
    return this.counter;
  }

  /**
   * Windows that pages of this operation opened since `mark` (`tabMark`), still open: with `wait`, up
   * to 300 ms for one an action (a click) just started, and then up to three seconds for each to load so its
   * title and site can be told.
   */
  async openedSince(operation: string, mark: number, input: { wait?: boolean } = {}): Promise<TabInfo[]> {
    const fresh = () => [...this.tabs.values()].filter((tab) => tab.operation === operation && tab.openedBy && Number(tab.id.slice(1)) > mark && !tab.page.isClosed());
    for (const until = Date.now() + (input.wait ? POPUP_GRACE_MS : 0); !fresh().length && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 25));
    const found = fresh();
    await Promise.all(found.map((tab) => tab.page.waitForLoadState("domcontentloaded", { timeout: POPUP_LOAD_MS }).catch(() => undefined)));
    return Promise.all(found.filter((tab) => this.tabs.get(tab.id) === tab).map((tab) => this.describe(tab)));
  }

  /** The tab id of a page, if it is one of the broker's (a popup the owner's live view follows). */
  tabIdOf(page: Page): string | null {
    return this.pageTabs.get(page)?.id ?? null;
  }

  async snapshot(operation: string, id: string, input: { maxChars?: number; mode?: "full" | "interactive" } = {}): Promise<{ tab: string; url: string; title: string; snapshot: string; truncated: boolean; mode?: "interactive" }> {
    const tab = this.tab(operation, id, "observe");
    const rules = await this.rules();
    if (siteRule(tab.page.url(), rules) === "never") throw new BrowserError("refused", "The owner marked this site as never captured, so it cannot be read either: do not read it any other way (no archive or third-party copy); tell your owner instead.");
    let text: string;
    try {
      text = await readableSnapshot(tab.page, rules);
    } catch (error) {
      throw new BrowserError("failed", `Could not read the page: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    }
    if (input.mode === "interactive") {
      const view = interactiveSnapshot(text, Math.min(Math.max(1_000, input.maxChars ?? 8_000), 8_000));
      return { tab: tab.id, url: this.safeUrl(tab.page.url(), rules), title: hideSecrets(await tab.page.title().catch(() => ""), rules), snapshot: view.text, truncated: view.truncated, mode: "interactive" };
    }
    const limit = Math.min(Math.max(1_000, input.maxChars ?? this.options.snapshotChars), 100_000);
    let truncated = false;
    if (text.length > limit) {
      const cut = text.lastIndexOf("\n", limit);
      const rest = text.slice(cut > 0 ? cut : limit).split("\n").filter(Boolean).length;
      text = `${text.slice(0, cut > 0 ? cut : limit)}\n- note: ${rest} more lines not shown; the page is longer than this snapshot`;
      truncated = true;
    }
    return { tab: tab.id, url: this.safeUrl(tab.page.url(), rules), title: hideSecrets(await tab.page.title().catch(() => ""), rules), snapshot: text, truncated };
  }

  private async settle(page: Page): Promise<void> {
    await page.waitForLoadState("domcontentloaded", { timeout: 5_000 }).catch(() => undefined);
  }

  /** A Playwright failure as the error an agent can act on. */
  private actionError(error: unknown, ref?: string): BrowserError {
    if (error instanceof BrowserError) return error;
    const message = error instanceof Error ? error.message.split("\n")[0]! : String(error);
    if (/timeout/i.test(message)) return new BrowserError("timeout", ref ? `Element ${ref} was not ready in time. Take a new snapshot; the page may have changed.` : message);
    return new BrowserError("failed", ref && /aria-ref|not found|No element/i.test(message) ? `Element ${ref} is not on the page any more. Take a new snapshot.` : message);
  }

  async click(operation: string, id: string, ref: string, input: { button?: "left" | "right" | "middle"; double?: boolean } = {}): Promise<TabInfo> {
    const tab = this.tab(operation, id);
    const locator = tab.page.locator(`aria-ref=${checkRef(ref)}`);
    try {
      if (input.double) await locator.dblclick({ button: input.button, timeout: 10_000 });
      else await locator.click({ button: input.button, timeout: 10_000 });
    } catch (error) {
      throw this.actionError(error, ref);
    }
    await this.settle(tab.page);
    return this.describe(tab);
  }

  /**
   * A control's role and accessible name (`button "Place your order"`): aria-labelledby, aria-label, a field's label,
   * its text with its images' alt, then its title. Read in the page, since a fresh aria snapshot would renumber the
   * refs the agent holds.
   */
  private async accessibleLabel(locator: Locator): Promise<string> {
    // eslint-disable-next-line no-eval
    const label = await locator.evaluate((element, source) => (0, eval)(source)(element) as unknown, ACCESSIBLE_LABEL, { timeout: 3_000 });
    if (typeof label !== "string") throw new BrowserError("failed", "The element's name could not be read.");
    return label;
  }

  /**
   * What clicking `ref` would press: the accessible name of the element, or of the control it sits in (an icon in a
   * button), and the page's address. Throws when it cannot be read; the caller then refuses.
   */
  async label(operation: string, id: string, ref: string): Promise<{ label: string; url: string }> {
    const tab = this.tab(operation, id, "observe");
    const element = tab.page.locator(`aria-ref=${checkRef(ref)}`);
    const control = element.locator("xpath=ancestor-or-self::*[self::button or self::a or self::summary or @role='button' or @role='link' or @role='menuitem' or (self::input and (@type='submit' or @type='button' or @type='image'))][1]");
    const label = (await control.count()) ? await this.accessibleLabel(control.first()) : await this.accessibleLabel(element);
    return { label, url: tab.page.url() };
  }

  /**
   * What Enter would press: the focused element (or `ref`) and every submit control of its form, by accessible
   * name, and the page's address. Throws when it cannot be read; the caller then refuses.
   */
  async enterTargets(operation: string, id: string, ref?: string): Promise<{ labels: string[]; url: string }> {
    const tab = this.tab(operation, id, "observe");
    const target = ref ? tab.page.locator(`aria-ref=${checkRef(ref)}`) : tab.page.locator(":focus");
    const labels: string[] = [];
    if (await target.count()) {
      const first = target.first();
      labels.push(await this.accessibleLabel(first));
      const controls = first.locator("xpath=ancestor-or-self::form[1]").locator("button:not([type=button]):not([type=reset]), input[type=submit], input[type=image]");
      const count = Math.min(await controls.count(), 20);
      for (let index = 0; index < count; index += 1) labels.push(await this.accessibleLabel(controls.nth(index)));
    }
    return { labels, url: tab.page.url() };
  }

  /** Chooses options of a <select> by label or value. */
  async selectOption(operation: string, id: string, ref: string, values: string[]): Promise<TabInfo & { selected: string[] }> {
    const tab = this.tab(operation, id);
    const locator = tab.page.locator(`aria-ref=${checkRef(ref)}`);
    let selected: string[];
    try {
      selected = await locator.selectOption(values.map((label) => ({ label })), { timeout: 5_000 }).catch(() => locator.selectOption(values, { timeout: 10_000 }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/not a <select>|Element is not a <select>/i.test(message)) throw new BrowserError("bad_input", `${ref} is not a dropdown list (<select>): open it with browser_click and click the option.`);
      throw this.actionError(error, ref);
    }
    await this.settle(tab.page);
    return { ...(await this.describe(tab)), selected };
  }

  async type(operation: string, id: string, ref: string, text: string, input: { submit?: boolean; slowly?: boolean } = {}): Promise<TabInfo> {
    const tab = this.tab(operation, id);
    if (text.length > 20_000) throw new BrowserError("bad_input", "That text is too long to type (20,000 characters at most).");
    const rules = await this.rules();
    if ((rules.secretValues ?? []).some((value) => value.length >= SECRET_MIN_LENGTH && text.includes(value))) {
      throw new BrowserError("refused", "That text contains one of the owner's saved secrets. Secrets are filled in by Ensemble, never typed by an agent.");
    }
    const locator = tab.page.locator(`aria-ref=${checkRef(ref)}`);
    try {
      if (input.slowly) {
        await locator.fill("", { timeout: 10_000 });
        await locator.pressSequentially(text, { delay: 25, timeout: 30_000 });
      } else {
        await locator.fill(text, { timeout: 10_000 });
      }
      if (input.submit) await locator.press("Enter", { timeout: 10_000 });
    } catch (error) {
      throw this.actionError(error, ref);
    }
    await this.settle(tab.page);
    return this.describe(tab);
  }

  async press(operation: string, id: string, key: string): Promise<TabInfo> {
    const tab = this.tab(operation, id);
    if (!/^[\x20-\x7e]{1,40}$/.test(key)) throw new BrowserError("bad_input", "Give one key or chord, such as Enter, Escape, ArrowDown or Control+A.");
    try {
      await tab.page.keyboard.press(key);
    } catch (error) {
      throw this.actionError(error);
    }
    await this.settle(tab.page);
    return this.describe(tab);
  }

  async wait(operation: string, id: string, condition: { selector?: string; text?: string; url?: string; timeoutMs?: number; state?: "visible" | "hidden" | "attached" | "detached" }): Promise<{ tab: string; waitedMs: number; url: string }> {
    const given = [condition.selector, condition.text, condition.url].filter((value) => value !== undefined && value !== "").length;
    if (given > 1) throw new BrowserError("bad_input", "Wait for one thing: a selector, a text or a URL.");
    const tab = this.tab(operation, id, condition.selector || condition.text ? "observe" : "wait");
    const timeout = Math.min(Math.max(0, condition.timeoutMs ?? 10_000), 120_000);
    const started = Date.now();
    try {
      if (condition.selector) {
        await tab.page.locator(elementSelector(condition.selector)).first().waitFor({ state: condition.state ?? "visible", timeout });
      } else if (condition.text) {
        await tab.page.getByText(condition.text).first().waitFor({ state: condition.state ?? "visible", timeout });
      } else if (condition.url) {
        await tab.page.waitForURL(condition.url, { timeout, waitUntil: "domcontentloaded" });
      } else {
        await new Promise((resolve) => setTimeout(resolve, timeout));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0]! : String(error);
      throw new BrowserError(/timeout/i.test(message) ? "timeout" : "failed", /timeout/i.test(message) ? `Still waiting after ${timeout} ms.` : message);
    }
    return { tab: tab.id, waitedMs: Date.now() - started, url: tab.sensitive ? "" : this.safeUrl(tab.page.url(), await this.rules()) };
  }

  /**
   * Masked, scanned screenshot of a tab, written to the operation's evidence folder. With `focus`, the
   * element the words name is found, scrolled into view and captured with a margin (browser/focus.ts);
   * when none fits, the viewport (or the full page) is captured and `focusFound` is false.
   */
  async screenshot(operation: string, id: string, input: ScreenshotOptions = {}): Promise<Screenshot> {
    const tab = this.tab(operation, id, "observe");
    const dir = this.evidenceDir(operation);
    const { page } = tab;
    const rules = await this.rules();
    const dismissed = input.clean && !isLoopbackUrl(page.url()) ? (await cleanPage(page, { moment: "capture", budgetMs: 1_500 })).dismissed : [];
    const scan = await scanPage(page, rules);
    if (scan.site === "never" || siteRule(page.url(), rules) === "never") throw new BrowserError("refused", "The owner marked this site as never captured.");
    const previous = page.viewportSize();
    const format = input.format ?? "png";
    const path = await reserveFile(dir, slugName(input.name ?? input.focus, `screenshot-${tab.id}`), format === "png" ? "png" : "jpg");
    let focus: { found: boolean; on?: string } | null = null;
    try {
      if (input.viewport) await page.setViewportSize(input.viewport);
      let shot: FocusShot | null = null;
      if ((input.focus || input.focusSelector) && !input.element) {
        let found: { element: ElementHandle; description: string; kind?: string | null } | null = null;
        // A selector list is tried in its own order (the first that is shown wins), then the words.
        for (const selector of input.focusSelector ? input.focusSelector.split(/,(?![^[]*\])/).map((part) => part.trim()).filter(Boolean) : []) {
          const locator = page.locator(selector).filter({ visible: true }).first();
          const element = (await locator.count().catch(() => 0)) ? await locator.elementHandle({ timeout: 1_000 }).catch(() => null) : null;
          if (element) {
            found = { element, description: `the results (${selector})` };
            break;
          }
        }
        if (!found && input.focus) found = await findFocus(page, input.focus).catch(() => null);
        if (found) {
          // The runtime's own results areas are shown at least 480 pixels tall.
          shot = await placeForShot(page, found.element, 700, input.focusSelector ? 480 : 0).catch(() => null);
          if (shot && !usableClip(shot)) shot = null;
          // A chart on screen draws a moment later: pictured once it has.
          if (shot && found.kind === "chart") await page.waitForFunction(chartDrawn, found.element, { timeout: 4_000 }).catch(() => undefined);
          await found.element.dispose().catch(() => undefined);
        }
        focus = { found: Boolean(shot), ...(shot && found ? { on: found.description } : {}) };
      }
      const masks = sensitiveMasks(page);
      const masked = (await Promise.all(masks.map((mask) => mask.count().catch(() => 0)))).reduce((sum, count) => sum + count, 0);
      const options = { path, type: format, mask: masks, caret: "hide" as const, timeout: 20_000, ...(format === "jpeg" ? { quality: 90 } : {}) };
      if (shot) {
        // A clip the page measured wrong (an element outside the document) is the visible page instead.
        const taken = await page.screenshot({ ...options, clip: shot.clip, fullPage: shot.fullPage }).then(
          () => true,
          (error: unknown) => {
            if (!/clip/i.test(error instanceof Error ? error.message : String(error))) throw error;
            return false;
          },
        );
        if (!taken) {
          await page.screenshot({ ...options, fullPage: false });
          focus = { found: false };
        }
      } else if (input.element) await page.locator(elementSelector(input.element)).first().screenshot(options);
      else await page.screenshot({ ...options, fullPage: Boolean(input.fullPage) });
      const still = await stillFile(path);
      const reason = scan.site === "preview" ? PREVIEW_REASON : holdReason(scan.hits);
      return {
        ...still,
        kind: "image",
        held: Boolean(reason),
        ...(reason ? { reason } : {}),
        masked,
        url: this.safeUrl(page.url(), rules),
        title: hideSecrets(await page.title().catch(() => ""), rules),
        ...(focus ? { focus: input.focus ?? "", focusFound: focus.found, ...(focus.on ? { focusOn: focus.on } : {}) } : {}),
        ...(dismissed.length ? { dismissed } : {}),
      };
    } catch (error) {
      await rm(path, { force: true });
      throw this.actionError(error, input.element);
    } finally {
      if (input.viewport && previous) await page.setViewportSize(previous).catch(() => undefined);
    }
  }

  async consoleMessages(operation: string, id: string, input: { level?: "error" | "warning" | "all"; clear?: boolean } = {}): Promise<{ tab: string; messages: ConsoleEntry[] }> {
    const tab = this.tab(operation, id, "observe");
    const level = input.level ?? "all";
    const errors = new Set(["error", "pageerror"]);
    const messages = tab.consoleLog.filter((entry) => level === "all" || errors.has(entry.type) || (level === "warning" && entry.type === "warning"));
    if (input.clear) tab.consoleLog.length = 0;
    const rules = await this.rules();
    return { tab: tab.id, messages: messages.map((entry) => ({ ...entry, text: hideSecrets(entry.text, rules) })) };
  }

  networkErrors(operation: string, id: string, input: { clear?: boolean } = {}): { tab: string; errors: NetworkEntry[] } {
    const tab = this.tab(operation, id, "observe");
    const errors = [...tab.network];
    if (input.clear) tab.network.length = 0;
    return { tab: tab.id, errors };
  }

  /** Sends a file to a file field. Only regular files inside the evidence folder or an allowed folder. */
  async upload(operation: string, id: string, ref: string, file: string): Promise<{ tab: string; file: string; size: number }> {
    const tab = this.tab(operation, id);
    const op = this.op(operation);
    if (!isAbsolute(file)) throw new BrowserError("bad_input", "Give the file's full path.");
    if (CREDENTIAL_NAME.test(basename(file))) throw new BrowserError("refused", "Files of keys, credentials and environment settings are never uploaded.");
    const roots = await Promise.all([op.options.evidenceDir, ...(op.options.uploadRoots ?? [])].filter((root): root is string => Boolean(root)).map((root) => realpath(root).catch(() => null)));
    const real = await realpath(file).catch(() => null);
    if (!real || !roots.some((root) => root && within(root, real))) throw new BrowserError("refused", "Upload files from this work's evidence folder or a file the owner attached.");
    let buffer: Buffer;
    const noFollow = process.platform === "win32" ? 0 : fsConstants.O_NOFOLLOW;
    try {
      const handle = await openFile(file, fsConstants.O_RDONLY | noFollow);
      try {
        const info = await handle.stat();
        if (!info.isFile()) throw new BrowserError("refused", "Only regular files can be uploaded.");
        if (info.nlink > 1) throw new BrowserError("refused", "A file with several names (a hard link) is not uploaded.");
        if (info.size > MAX_UPLOAD) throw new BrowserError("refused", "That file is larger than 50 MB.");
        // The file opened must be the one checked above, not one swapped in since.
        const checked = await stat(real);
        if (checked.ino !== info.ino || checked.dev !== info.dev) throw new BrowserError("refused", "The file changed while it was being checked.");
        buffer = await handle.readFile();
      } finally {
        await handle.close();
      }
    } catch (error) {
      if (error instanceof BrowserError) throw error;
      throw new BrowserError("refused", (error as NodeJS.ErrnoException).code === "ELOOP" ? "Links are not followed for uploads." : `Could not read that file: ${(error as Error).message}`);
    }
    const rules = await this.rules();
    if ((rules.secretValues ?? []).some((value) => value.length >= SECRET_MIN_LENGTH && buffer.includes(value))) throw new BrowserError("refused", "That file contains one of the owner's saved secrets.");
    const payload = { name: basename(file), mimeType: mimeFor(file), buffer };
    const locator = tab.page.locator(`aria-ref=${checkRef(ref)}`);
    try {
      const isFileInput = await locator.evaluate((element) => {
        const field = element as unknown as { tagName?: string; type?: string };
        return field.tagName === "INPUT" && (field.type ?? "").toLowerCase() === "file";
      }, undefined, { timeout: 10_000 });
      if (isFileInput) await locator.setInputFiles(payload, { timeout: 10_000 });
      else {
        const [chooser] = await Promise.all([tab.page.waitForEvent("filechooser", { timeout: 10_000 }), locator.click({ timeout: 10_000 })]);
        await chooser.setFiles(payload, { timeout: 10_000 });
      }
    } catch (error) {
      throw this.actionError(error, ref);
    }
    return { tab: tab.id, file: payload.name, size: buffer.length };
  }

  /** Saves a download into the evidence folder: the one a click on `ref` starts, else the latest or the next. */
  async download(operation: string, id: string, input: { ref?: string; timeoutMs?: number } = {}): Promise<{ tab: string; path: string; name: string; size: number; mime: string; url: string }> {
    const tab = this.tab(operation, id);
    const dir = this.evidenceDir(operation);
    const timeout = Math.min(Math.max(1_000, input.timeoutMs ?? 30_000), 300_000);
    let download: Download;
    try {
      if (input.ref) {
        const locator = tab.page.locator(`aria-ref=${checkRef(input.ref)}`);
        [download] = await Promise.all([tab.page.waitForEvent("download", { timeout }), locator.click({ timeout: 10_000 })]);
        tab.downloads = tab.downloads.filter((item) => item !== download);
      } else {
        download = tab.downloads.pop() ?? (await tab.page.waitForEvent("download", { timeout }));
        tab.downloads = tab.downloads.filter((item) => item !== download);
      }
    } catch (error) {
      throw this.actionError(error, input.ref);
    }
    const suggested = basename(download.suggestedFilename().replace(/[\\/]/g, "_")).replace(/[\x00-\x1f]/g, "") || "download";
    const extension = extname(suggested).slice(1).replace(/[^\w]/g, "").slice(0, 10) || "bin";
    const path = await reserveFile(dir, slugName(basename(suggested, extname(suggested)), "download"), extension);
    try {
      const failure = await download.failure();
      if (failure) throw new BrowserError("failed", `The download failed: ${failure}`);
      await download.saveAs(path);
      const size = (await stat(path)).size;
      if (size > MAX_DOWNLOAD) throw new BrowserError("refused", "The download is larger than 100 MB, so it was not kept.");
      return { tab: tab.id, path, name: suggested, size, mime: mimeFor(suggested), url: this.safeUrl(download.url(), await this.rules()) };
    } catch (error) {
      await rm(path, { force: true });
      if (error instanceof BrowserError) throw error;
      throw new BrowserError("failed", error instanceof Error ? error.message.split("\n")[0]! : String(error));
    }
  }

  /** Starts or stops a video (screencast) or a Playwright trace of a tab. */
  async record(operation: string, id: string, input: { kind: "video" | "trace"; action: "start" | "stop"; fps?: number; name?: string }): Promise<{ tab: string; recording: "video" | "trace" | null; file?: MediaFile; note?: string }> {
    const tab = this.tab(operation, id, input.action === "start" ? "observe" : "close");
    const op = this.op(operation);
    if (input.action === "start") {
      if (tab.recording || tab.entry.tracing?.tab === tab.id) throw new BrowserError("busy", `Tab ${tab.id} is already recording.`);
      const rules = await this.rules();
      const scan = await scanPage(tab.page, rules);
      if (scan.site === "never") throw new BrowserError("refused", "The owner marked this site as never captured.");
      const dir = this.evidenceDir(operation);
      if (input.kind === "video") {
        // Ensemble's own encoder is installed on first use when there is none (capture/encoder.ts); `note` tells the install once.
        const found = await videoEncoder({ dataHome: this.dataHome(), offline: Boolean(op.options.loopbackOnly) });
        const choice = found.choice;
        if (!choice) throw new BrowserError("unavailable", found.message ?? "No video encoder on this computer.");
        const viewport = tab.page.viewportSize() ?? DEFAULT_VIEWPORT;
        const size = { width: Math.min(viewport.width, 1920), height: Math.min(viewport.height, 1920) };
        const fps = Math.min(30, Math.max(5, Math.round(input.fps ?? 25)));
        const maxDurationMs = op.options.maxVideoMs ?? DEFAULT_MAX_DURATION_MS;
        const output = await reserveFile(dir, slugName(input.name, `video-${tab.id}`), choice.extension);
        const encoder = new VideoEncoder({ choice, output, fps, width: size.width, height: size.height, maxDurationMs, poster: { frame: "last" } });
        // Screencast frames cannot be masked: anything sensitive seen while recording holds the video, and
        // frames of a site the owner never wants captured are not recorded at all.
        const watch = { held: holdReason(scan.hits) ?? (scan.site === "preview" ? PREVIEW_REASON : scan.exposedFields ? EXPOSED_REASON : null), never: false, rules };
        const check = async () => {
          if (tab.page.isClosed() || tab.sensitive) return;
          watch.rules = await this.rules();
          const now = await scanPage(tab.page, watch.rules).catch(() => null);
          if (!now) return;
          watch.never = now.site === "never";
          if (now.site) watch.held ??= now.site === "never" ? "The recording reached a site the owner never wants captured." : PREVIEW_REASON;
          else if (hasSecrets(now.hits)) watch.held ??= holdReason(now.hits);
          else if (now.exposedFields) watch.held ??= EXPOSED_REASON;
        };
        const paused = () => tab.sensitive || watch.never || (!tab.page.isClosed() && siteRule(tab.page.url(), watch.rules) === "never");
        let video: RealtimeRecording;
        try {
          video = await RealtimeRecording.start(tab.page, encoder, { fps, maxDurationMs, size, paused, check });
        } catch (error) {
          await encoder.abort();
          throw new BrowserError("failed", `Could not start recording: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
        }
        tab.recording = { kind: "video", video, watch };
        return { tab: tab.id, recording: "video", ...(found.note ? { note: found.note } : {}) };
      }
      // A trace records every page of its context, so every page there must be this work's own.
      const foreign = tab.entry.context.pages().some((page) => {
        const owner = this.pageTabs.get(page);
        return !owner || owner.operation !== operation || owner.sensitive;
      });
      if (foreign || tab.entry.tracing) throw new BrowserError("busy", "A trace covers every page of its browser, and some are not this work's or are in a sign-in. Use a private tab (private: true) or record a video.");
      const entry = tab.entry;
      // Without DOM snapshots a trace of the shared profile holds no page source or network data.
      const snapshots = entry.profile === null;
      await entry.context.tracing.start({ screenshots: true, snapshots, sources: false, title: `Tab ${tab.id}` });
      const tracing = {
        operation,
        tab: tab.id,
        held: holdReason(scan.hits) ?? (scan.site === "preview" ? PREVIEW_REASON : null),
        timer: setInterval(() => void this.watchTrace(entry, snapshots).catch(() => undefined), 1_000),
      };
      tracing.timer.unref();
      entry.tracing = tracing;
      tab.recording = { kind: "trace" };
      return { tab: tab.id, recording: "trace" };
    }
    if (input.kind === "video") {
      if (tab.recording?.kind !== "video") throw new BrowserError("not_found", `Tab ${tab.id} is not recording a video.`);
      const recording = tab.recording;
      tab.recording = null;
      let file: MediaFile;
      try {
        file = await recording.video.stop();
      } catch (error) {
        throw new BrowserError("failed", error instanceof CaptureError ? error.message : `The video could not be finished: ${String(error)}`);
      }
      if (recording.watch.held) Object.assign(file, { held: true, reason: recording.watch.held });
      return { tab: tab.id, recording: null, file: { ...file, url: tab.page.isClosed() || tab.sensitive ? undefined : this.safeUrl(tab.page.url(), await this.rules()) } };
    }
    if (tab.entry.tracing?.tab !== tab.id) throw new BrowserError("not_found", `Tab ${tab.id} is not recording a trace.`);
    const dir = this.evidenceDir(operation);
    const path = await reserveFile(dir, slugName(input.name, `trace-${tab.id}`), "zip");
    const tracing = tab.entry.tracing;
    await this.watchTrace(tab.entry, tab.entry.profile === null).catch(() => undefined);
    clearInterval(tracing.timer);
    tab.entry.tracing = null;
    tab.recording = null;
    await tab.entry.context.tracing.stop({ path });
    const held = tracing.held;
    const size = (await stat(path)).size;
    return { tab: tab.id, recording: null, file: { path, kind: "trace", mime: "application/zip", size, held: Boolean(held), ...(held ? { reason: held } : {}) } };
  }

  /** Holds a trace when any page it records shows a secret (or, with page snapshots, a filled password or code field). */
  private async watchTrace(entry: ContextEntry, snapshots: boolean): Promise<void> {
    const tracing = entry.tracing;
    if (!tracing || tracing.held) return;
    const rules = await this.rules();
    for (const page of entry.context.pages()) {
      const scan = await scanPage(page, rules).catch(() => null);
      if (!scan || tracing.held) continue;
      if (scan.site) tracing.held = scan.site === "never" ? "The trace reached a site the owner never wants captured." : PREVIEW_REASON;
      else if (hasSecrets(scan.hits)) tracing.held = holdReason(scan.hits);
      else if (snapshots && (scan.filledPasswords || scan.exposedFields)) tracing.held = "The trace's page snapshots include a password, one-time code or card field.";
    }
  }

  private async discardTrace(entry: ContextEntry, why: string): Promise<void> {
    const tracing = entry.tracing;
    if (!tracing) return;
    clearInterval(tracing.timer);
    entry.tracing = null;
    const traced = this.tabs.get(tracing.tab);
    if (traced?.recording?.kind === "trace") traced.recording = null;
    await entry.context.tracing.stop().catch(() => undefined);
    this.log(`trace of ${tracing.tab} discarded: ${why}`);
  }

  // ── sensitive state and live view ────────────────────────────────────────

  /**
   * Marks a tab as in a sign-in or takeover step, or back. While on, the tab refuses snapshots,
   * screenshots, recording and actions, its live view pauses, a video drops its frames and a trace
   * is stopped and deleted. For the broker's own login flow and the owner, not for agents.
   */
  async markSensitive(id: string, on: boolean): Promise<TabInfo> {
    const tab = this.tabs.get(id);
    if (!tab) throw new BrowserError("not_found", `There is no tab ${id}.`);
    tab.sensitive = on;
    // A trace records every page of its context, the sensitive one included: it is stopped and deleted.
    if (on && tab.entry.tracing) await this.discardTrace(tab.entry, `tab ${id} entered a sensitive step`);
    const op = this.operations.get(tab.operation);
    if (op) this.updateLive(op);
    return this.info(tab);
  }

  /** Marks a tab as taken over from the web, or back (takeover/): only what its live view says changes. */
  markControlled(id: string, on: boolean): void {
    const tab = this.tabs.get(id);
    if (tab) tab.controlled = on;
  }

  // ── Ensemble's own sign-in and takeover code (logins/, takeover/), never agents ──

  /**
   * A tab's page and facts for Ensemble's own sign-in and takeover code (logins/, takeover/), which
   * works on a tab while it is sensitive and every agent-facing call refuses it. Never for agents.
   */
  ownerTab(id: string): { page: Page; context: BrowserContext; operation: string; profile: string | null; headless: boolean; sensitive: boolean } {
    const tab = this.tabs.get(id);
    if (!tab || tab.page.isClosed()) throw new BrowserError("not_found", `There is no tab ${id}.`);
    return { page: tab.page, context: tab.entry.context, operation: tab.operation, profile: tab.entry.profile, headless: tab.entry.headless, sensitive: tab.sensitive };
  }

  /** Keeps a tab open while its owner signs in or controls it: its lease starts again. */
  keepTab(id: string, ms?: number): void {
    const tab = this.tabs.get(id);
    if (!tab) return;
    const op = this.operations.get(tab.operation);
    const until = this.now() + (ms ?? op?.options.leaseMs ?? this.options.leaseMs);
    for (const member of this.family(tab)) member.expiresAt = Math.max(member.expiresAt, until);
    if (op) op.lastUsed = this.now();
  }

  /**
   * Holds a tab for its owner, or lets it go: while held, a page or browser that closes by itself (a
   * crash, its window closed on the screen) opens the tab again instead of ending it, and its lease does
   * not run out. Closing it through Ensemble (the work, its end) still closes it.
   */
  holdTab(id: string, on: boolean): void {
    const tab = this.tabs.get(id);
    if (!tab) return;
    if (on) tab.held ??= { revives: 0, since: this.now() };
    else delete tab.held;
  }

  /** Whether a tab is open, being opened again (its browser restarting, or it was held and closed), or gone. */
  tabState(id: string): "open" | "moving" | "gone" {
    const tab = this.tabs.get(id);
    if (!tab) return "gone";
    if (tab.moving) return "moving";
    return tab.page.isClosed() ? "gone" : "open";
  }

  /** Waits, up to `timeoutMs`, while a tab is being opened again or its browser restarts. */
  async whenTab(id: string, timeoutMs = 30_000): Promise<"open" | "moving" | "gone"> {
    const until = Date.now() + timeoutMs;
    for (let state = this.tabState(id); state === "moving"; state = this.tabState(id)) {
      if (Date.now() >= until) return state;
      const reviving = this.tabs.get(id)?.reviving;
      let timer: NodeJS.Timeout | undefined;
      const tick = new Promise((resolve) => (timer = setTimeout(resolve, Math.min(200, Math.max(0, until - Date.now())))));
      await Promise.race(reviving ? [reviving, tick] : [tick]);
      clearTimeout(timer);
    }
    return this.tabState(id);
  }

  /** Whether this computer has a screen the browser can show a window on. */
  hasWindow(): boolean {
    return hasDisplay(this.options.env ?? process.env, this.options.platform ?? process.platform);
  }

  /**
   * What the clean sign-in browser (logins/clean-signin.ts) needs for a tab's profile: a Chromium that can
   * show a window (never the headless shell), its own folder beside the profile (null for a private
   * tab), the look of this computer's Chrome as the profile has it (so a session moved between them
   * stays the same browser to a site), this broker's extra switches, and the environment for a window.
   */
  cleanSignIn(profile: string | null): { executablePath: string; userDataDir: string | null; userAgent?: string; locale: string; timezone?: string; args: string[]; env: NodeJS.ProcessEnv; platform: NodeJS.Platform } | null {
    const choice = this.chromium(false);
    if (!choice) return null;
    const platform = (this.options.platform ?? process.platform) as NodeJS.Platform;
    const look = browserLook({ executablePath: choice.executablePath, platform });
    return {
      executablePath: choice.executablePath,
      userDataDir: profile === null ? null : signInProfileDir(profile, this.dataHome()),
      ...(look.userAgent ? { userAgent: look.userAgent } : {}),
      locale: look.locale,
      ...(look.timezoneId ? { timezone: look.timezoneId } : {}),
      args: [...(this.options.args ?? [])],
      env: this.options.env ?? process.env,
      platform,
    };
  }

  /** Where the broker keeps its files: a private tab's clean sign-in browser gets a folder for the session there. */
  dataFolder(): string {
    return this.dataHome();
  }

  /**
   * Shows a tab on this computer's screen for its owner to sign in: brought to the front of its window,
   * after restarting its profile's browser with a window when it ran without one. Refused while other
   * work uses that browser or it records, and for a private tab (always without a window).
   */
  async showTab(id: string): Promise<{ shown: true } | { shown: false; reason: "no_display" | "private" | "busy"; message: string }> {
    const tab = this.tabs.get(id);
    if (!tab || tab.page.isClosed()) throw new BrowserError("not_found", `There is no tab ${id}.`);
    if (!this.hasWindow()) return { shown: false, reason: "no_display", message: "This computer has no screen to show the browser on." };
    if (tab.entry.profile === null) return { shown: false, reason: "private", message: "This tab is in a private browser, which never has a window." };
    if (tab.entry.headless) {
      const sharing = [...this.tabs.values()].filter((other) => other.entry === tab.entry);
      if (sharing.some((other) => other.operation !== tab.operation)) return { shown: false, reason: "busy", message: "Other work is using the browser without a window right now." };
      if (sharing.some((other) => other.recording) || tab.entry.tracing) return { shown: false, reason: "busy", message: "The browser is recording, so it cannot restart with a window now." };
      await this.relaunch(tab.entry, false);
    }
    await tab.page.bringToFront().catch(() => undefined);
    return { shown: true };
  }

  /** Restarts a profile's browser with or without a window, keeping its tabs (`relaunch`). */
  async restartProfile(profile: string, input: { headless: boolean }): Promise<{ tabs: number }> {
    const entry = this.contexts.get(`profile:${profile}`);
    if (!entry) throw new BrowserError("not_found", `The browser profile "${profile}" is not open.`);
    if ([...this.tabs.values()].some((tab) => tab.entry === entry && tab.recording) || entry.tracing) throw new BrowserError("busy", "The browser is recording; try again when it stops.");
    await this.relaunch(entry, input.headless);
    return { tabs: [...this.tabs.values()].filter((tab) => tab.entry.key === entry.key).length };
  }

  /**
   * Closes a profile's browser and starts it again, with or without a window. Each of its tabs gets a
   * new page at the address it showed, under the same id, sensitive if it was: the profile folder keeps
   * the session, but nothing typed into a page survives.
   */
  private async relaunch(entry: ContextEntry, headless: boolean): Promise<void> {
    if (entry.profile === null) throw new BrowserError("bad_input", "A private browser cannot be restarted.");
    const profile = entry.profile;
    const moving = [...this.tabs.values()].filter((tab) => tab.entry === entry);
    const urls = new Map(moving.map((tab) => [tab.id, tab.page.isClosed() ? "about:blank" : tab.page.url()]));
    for (const tab of moving) tab.moving = true;
    const pending = (async () => {
      this.contexts.delete(entry.key);
      await this.keepSessionCookies(entry);
      await entry.context.close().catch(() => undefined);
      return this.launchProfile(entry.key, profile, headless);
    })();
    this.launching.set(entry.key, pending);
    let fresh: ContextEntry;
    try {
      fresh = await pending;
    } catch (error) {
      for (const tab of moving) {
        tab.moving = false;
        this.forgetTab(tab);
      }
      throw error;
    } finally {
      this.launching.delete(entry.key);
    }
    for (const tab of moving) {
      const page = fresh.context.pages().find((candidate) => !this.pageTabs.has(candidate) && candidate.url() === "about:blank") ?? (await fresh.context.newPage());
      tab.page = page;
      tab.entry = fresh;
      tab.moving = false;
      this.pageTabs.set(page, tab);
      this.watchPage(tab, page);
      if (this.operations.get(tab.operation)?.options.loopbackOnly) await page.route("**/*", (route) => (isLoopbackUrl(route.request().url()) ? route.continue() : route.abort("blockedbyclient")));
      const url = urls.get(tab.id);
      if (url && url !== "about:blank") await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => undefined);
    }
    fresh.idleSince = moving.length ? null : this.now();
    this.log(`restarted profile ${profile} ${headless ? "without" : "with"} a window; ${moving.length} tab(s) reopened`);
  }

  private updateLive(op: Operation): void {
    const wanted = Boolean(op.options.onLiveFrame) && this.tabsOf(op.id).length > 0 && !this.closed;
    if (wanted && !op.live) {
      const live = { timer: setInterval(() => void this.liveTick(op), this.options.liveViewMs), busy: false, paused: null, quality: 50 };
      live.timer.unref();
      op.live = live;
      setTimeout(() => void this.liveTick(op), 50).unref();
    } else if (!wanted && op.live) this.stopLive(op);
  }

  private stopLive(op: Operation): void {
    if (op.live) clearInterval(op.live.timer);
    op.live = null;
  }

  private async liveTick(op: Operation): Promise<void> {
    const live = op.live;
    const send = op.options.onLiveFrame;
    if (!live || !send || live.busy) return;
    const tab = this.tabsOf(op.id).sort((a, b) => b.lastUsed - a.lastUsed)[0];
    if (!tab || tab.page.isClosed()) return;
    live.busy = true;
    try {
      const rules = await this.rules();
      const base = { operation: op.id, tab: tab.id, url: tab.sensitive ? "" : this.safeUrl(tab.page.url(), rules), title: "", at: new Date(this.now()).toISOString() };
      const pause = (reason: NonNullable<LiveFrame["paused"]>) => {
        if (live.paused !== reason) send({ ...base, paused: reason });
        live.paused = reason;
      };
      if (tab.sensitive) return pause(tab.controlled ? "controlled" : "sensitive");
      const scan = await scanPage(tab.page, rules);
      if (tab.sensitive) return pause(tab.controlled ? "controlled" : "sensitive");
      if (scan.site === "never") return pause("private_site");
      if (hasSecrets(scan.hits)) return pause("secret_on_screen");
      const jpeg = await tab.page.screenshot({ type: "jpeg", quality: live.quality, scale: "css", mask: sensitiveMasks(tab.page), caret: "hide", timeout: 5_000 });
      if (tab.sensitive || op.live !== live) return;
      // Keep frames small: about 60 KB.
      live.quality = jpeg.length > 80_000 ? Math.max(20, live.quality - 10) : jpeg.length < 30_000 ? Math.min(60, live.quality + 5) : live.quality;
      const size = tab.page.viewportSize();
      live.paused = null;
      send({ ...base, title: hideSecrets(await tab.page.title().catch(() => ""), rules), jpeg, width: size?.width, height: size?.height });
    } catch (error) {
      this.log(`live view of ${tab.id}: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    } finally {
      live.busy = false;
    }
  }

  // ── leases and the janitor ──────────────────────────────────────────────

  /** Extends every tab of the operation (and the operation itself) by its lease. */
  renew(operation: string): void {
    const op = this.op(operation);
    for (const tab of this.tabsOf(operation)) tab.expiresAt = this.now() + (op.options.leaseMs ?? this.options.leaseMs);
  }

  /**
   * Recordings that finished because their tab closed (a close, the work's end, an expired lease),
   * with whether they are held: taken once, so the work that made them keeps them as evidence.
   */
  takeFinished(operation: string): MediaFile[] {
    const files = this.finished.get(operation) ?? [];
    this.finished.delete(operation);
    return files;
  }

  /** Ends an operation: its recordings are finished, its tabs and private browser closed. */
  async release(operation: string): Promise<{ closed: number }> {
    const op = this.operations.get(operation);
    const tabs = this.tabsOf(operation);
    for (const tab of tabs) await this.closeTab(tab, "release");
    const own = this.contexts.get(`private:${operation}`);
    if (own) await this.closeContext(own);
    if (op) this.stopLive(op);
    this.operations.delete(operation);
    return { closed: tabs.length };
  }

  /** The janitor's pass: closes expired tabs, then browsers idle past their time. */
  async sweep(): Promise<{ closedTabs: string[]; closedContexts: string[] }> {
    const now = this.now();
    const closedTabs: string[] = [];
    const closedContexts: string[] = [];
    for (const tab of [...this.tabs.values()]) {
      if (this.tabs.get(tab.id) !== tab || tab.expiresAt > now || tab.held || tab.moving) continue;
      // A popup and its opener go together: none while one of them is in use, held for the owner or moving.
      if (this.family(tab).some((member) => member.expiresAt > now || member.held || member.moving)) continue;
      closedTabs.push(tab.id);
      this.log(`lease of ${tab.id} ended; closing it`);
      await this.closeTab(tab, "lease");
    }
    for (const entry of [...this.contexts.values()]) {
      const used = [...this.tabs.values()].some((tab) => tab.entry === entry);
      if (used) continue;
      entry.idleSince ??= now;
      // A private context is its operation's alone: it goes soon after its last tab.
      if (now - entry.idleSince >= (entry.profile === null ? Math.min(PRIVATE_IDLE_MS, this.options.idleBrowserMs) : this.options.idleBrowserMs)) {
        closedContexts.push(entry.key);
        await this.closeContext(entry);
      }
    }
    const startingPrivate = [...this.launching.keys()].some((key) => key.startsWith("private:"));
    if (this.privateBrowser && !startingPrivate && ![...this.contexts.values()].some((entry) => entry.profile === null)) {
      const browser = this.privateBrowser;
      this.privateBrowser = null;
      await (await browser.catch(() => null))?.close().catch(() => undefined);
    }
    for (const operation of new Set([...this.localServers.values()].map((entry) => entry.operation))) await this.stopLocal(operation);
    for (const op of [...this.operations.values()]) {
      if (!this.tabsOf(op.id).length && now - op.lastUsed >= this.options.leaseMs) {
        this.stopLive(op);
        this.operations.delete(op.id);
      }
    }
    if (!this.contexts.size && !this.tabs.size && this.janitor && !this.operations.size) {
      clearInterval(this.janitor);
      this.janitor = null;
    }
    return { closedTabs, closedContexts };
  }

  status(): { contexts: Array<{ key: string; profile: string | null; headless: boolean; tabs: number }>; tabs: number; operations: number } {
    return {
      contexts: [...this.contexts.values()].map((entry) => ({ key: entry.key, profile: entry.profile, headless: entry.headless, tabs: [...this.tabs.values()].filter((tab) => tab.entry === entry).length })),
      tabs: this.tabs.size,
      operations: this.operations.size,
    };
  }

  /** The page behind a tab, for capture's own use (frame-stepped video, checks). Never for agents. */
  pageFor(operation: string, id: string): Page {
    return this.tab(operation, id, "observe").page;
  }

  // ── the runtime's own web steps (browser/web.ts, browser/shop/), never agents ──

  /** A tab's page for the runtime's own steps on it (a site's location dialog). Refused while the tab is sensitive. */
  actPage(operation: string, id: string): Page {
    return this.tab(operation, id, "act").page;
  }

  /** Where the operation's files go. */
  evidenceFolder(operation: string): string {
    return this.evidenceDir(operation);
  }

  /**
   * A tab of Ensemble's own reads kept to the public web (`OpenOptions.publicOnly`): its requests to private addresses are
   * aborted before they are sent, and a response that came from one (a name that resolved differently for the browser)
   * marks the tab, so its page is never read.
   */
  private async keepPublic(tab: Tab): Promise<void> {
    const names = new Map<string, Promise<boolean>>();
    this.publicTabs.add(tab.id);
    await tab.page.route("**/*", async (route) => ((await publicRequest(route.request().url(), names)) ? route.continue() : route.abort("blockedbyclient")));
    tab.page.on("response", (response) => {
      void response.serverAddr().then(
        (server) => {
          if (server && privateAddress(server.ipAddress)) this.privateTabs.add(tab.id);
        },
        () => undefined,
      );
    });
  }

  /** Whether a public-only tab got a response from a private address (`keepPublic`): its page must not be read. */
  reachedPrivate(operation: string, id: string): boolean {
    this.tab(operation, id, "observe");
    return this.privateTabs.has(id) || !this.publicTabs.has(id);
  }

  /** Whether the operation browses only this computer's own addresses (`OperationOptions.loopbackOnly`). */
  loopbackOnly(operation: string): boolean {
    return this.op(operation).options.loopbackOnly === true;
  }

  /** An address as the work may read it: secret query values, saved secrets and key shapes hidden. */
  async readableUrl(url: string): Promise<string> {
    return this.safeUrl(url, await this.rules());
  }

  /** The profile a tab's browser uses (null for a private tab). */
  tabProfile(operation: string, id: string): string | null {
    return this.tab(operation, id, "observe").entry.profile;
  }

  /** The browser context of a tab, else of a profile (started without a window if needed): its cookies, its geolocation. */
  async browserContext(operation: string, input: { tab?: string; profile?: string } = {}): Promise<BrowserContext> {
    if (input.tab) return this.tab(operation, input.tab, "observe").entry.context;
    const profile = input.profile ?? "default";
    if (!isProfileName(profile) || /-(?:clean|signin)$/i.test(profile) || ENSEMBLE_PROFILES.has(profile.toLowerCase())) throw new BrowserError("bad_input", `"${profile}" is not a browser profile name.`);
    this.op(operation);
    return (await this.contextFor(operation, { profile, headed: false })).entry.context;
  }

  /** Read-only views of sites that refuse this browser, in a clean browser beside each profile (browser/clean-view.ts). */
  cleanReader(): CleanReader {
    if (!this.reader) {
      this.reader = new CleanReader({
        executablePath: () => this.executable(true),
        dataHome: () => this.dataHome(),
        platform: this.options.platform,
        args: this.options.args,
        log: (message) => this.log(message),
      });
    }
    return this.reader;
  }

  async shutdown(): Promise<void> {
    this.closed = true;
    const reader = this.reader;
    this.reader = null;
    await reader?.shutdown().catch(() => undefined);
    if (this.janitor) clearInterval(this.janitor);
    this.janitor = null;
    for (const op of this.operations.values()) this.stopLive(op);
    for (const entry of [...this.contexts.values()]) await this.closeContext(entry);
    const browser = this.privateBrowser;
    this.privateBrowser = null;
    if (browser) await (await browser.catch(() => null))?.close().catch(() => undefined);
    for (const entry of [...this.localServers.values()]) await (await entry.starting.catch(() => null))?.stop().catch(() => undefined);
    this.localServers.clear();
    this.operations.clear();
  }
}

/** The broker's tool set for one operation: what both callers expose to an agent. */
export class BrowserOperation {
  constructor(
    private readonly owner: BrowserBroker,
    readonly id: string,
    private readonly options: OperationOptions = {},
  ) {}

  /** The broker, with this operation known to it again if the janitor forgot it while idle. */
  private get broker(): BrowserBroker {
    this.owner.keep(this.id, this.options);
    return this.owner;
  }

  open(url: string, options?: OpenOptions) {
    return this.broker.open(this.id, url, options);
  }
  tabs() {
    return this.broker.list(this.id);
  }
  close(tab: string) {
    return this.broker.close(this.id, tab);
  }
  snapshot(tab: string, options?: { maxChars?: number; mode?: "full" | "interactive" }) {
    return this.broker.snapshot(this.id, tab, options);
  }
  click(tab: string, ref: string, options?: { button?: "left" | "right" | "middle"; double?: boolean }) {
    return this.broker.click(this.id, tab, ref, options);
  }
  label(tab: string, ref: string) {
    return this.broker.label(this.id, tab, ref);
  }
  enterTargets(tab: string, ref?: string) {
    return this.broker.enterTargets(this.id, tab, ref);
  }
  selectOption(tab: string, ref: string, values: string[]) {
    return this.broker.selectOption(this.id, tab, ref, values);
  }
  type(tab: string, ref: string, text: string, options?: { submit?: boolean; slowly?: boolean }) {
    return this.broker.type(this.id, tab, ref, text, options);
  }
  press(tab: string, key: string) {
    return this.broker.press(this.id, tab, key);
  }
  wait(tab: string, condition: { selector?: string; text?: string; url?: string; timeoutMs?: number; state?: "visible" | "hidden" | "attached" | "detached" }) {
    return this.broker.wait(this.id, tab, condition);
  }
  screenshot(tab: string, options?: ScreenshotOptions) {
    return this.broker.screenshot(this.id, tab, options);
  }
  console(tab: string, options?: { level?: "error" | "warning" | "all"; clear?: boolean }) {
    return this.broker.consoleMessages(this.id, tab, options);
  }
  networkErrors(tab: string, options?: { clear?: boolean }) {
    return this.broker.networkErrors(this.id, tab, options);
  }
  upload(tab: string, ref: string, file: string) {
    return this.broker.upload(this.id, tab, ref, file);
  }
  download(tab: string, options?: { ref?: string; timeoutMs?: number }) {
    return this.broker.download(this.id, tab, options);
  }
  record(tab: string, options: { kind: "video" | "trace"; action: "start" | "stop"; fps?: number; name?: string }) {
    return this.broker.record(this.id, tab, options);
  }
  renew() {
    this.broker.renew(this.id);
  }
  release() {
    return this.owner.release(this.id);
  }
}
