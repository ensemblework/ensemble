/**
 * The browser tools as both callers expose them (ensemble-node design B10, §6.1): the node's
 * device tools, relayed to this computer, and a coding agent's run MCP server. Each tool is a name,
 * a description for the model and a zod input; `runBrowserTool` validates a call and runs it for
 * one operation. There is no evaluate and no raw CDP tool, on purpose.
 */
import { z } from "zod";
import { CaptureError } from "../capture/media.js";
import { BrowserError, isLoopbackUrl, isPublicUrl, type BrowserBroker, type LiveFrame, type TabInfo } from "./broker.js";
import { askForLogin, checkForLogin, checkLoginOfTab, waitingNote, type LoginPurpose } from "../logins/requests.js";
import { HUMAN_CHECK_HINT } from "./human-check.js";
import { dismissedNote } from "./hygiene.js";
import { flightsSummary, searchFlights } from "./flights/index.js";
import { webSearch, webSearchSummary } from "./search/index.js";
import { mapSite, mapSummary, ReadRefused, readPages, readSummary, THIN_PAGE_CHARS, type ReadDeps } from "./read/index.js";
import { hideSecrets, siteRule } from "./privacy.js";
import { extractHtml } from "./extract.js";
import { ensembleAppOrigin } from "../lib/ensemble-origins.js";
import { flightQuery, FLIGHTS_NOT_SHOP } from "./flights/parse.js";
import { shopStores, shopSummary } from "./shop/index.js";
import { BROWSER_TOOLS, inputSchema, type ToolSpec } from "./tool-specs.js";
import { parseLeniently } from "../assistant/forgiving-input.js";
import { findInSnapshot } from "./find.js";
import { moneyClickAt, moneyClickMessage, unknownTargetMessage } from "./risky.js";
import { extractPage, fetchUrl, fileOnTab, PageAnswered, readAnsweredPage, setLocation, viewPage, type ExtractResult, type FetchResult, type ViewResult } from "./web.js";

export { BROWSER_TOOLS, inputSchema, type ToolSpec };

export type ToolCallResult = { ok: true; summary: string; result: unknown } | { ok: false; error: { code: string; message: string } };

/** What a call needs besides its input: who is asking, and where files go. */
export type BrowserToolContext = {
  /** The durable operation: a job attempt for a coding agent, or a node tool operation. */
  operation: string;
  evidenceDir?: string;
  uploadRoots?: string[];
  onLiveFrame?: (frame: LiveFrame) => void;
  maxVideoMs?: number;
  /** The work has the internet off: only this computer's own addresses (`OperationOptions.loopbackOnly`). */
  loopbackOnly?: boolean;
  /** Folders whose page files the work may open by path (`OperationOptions.localRoots`). */
  localRoots?: string[];
};

export type BrowserToolName = (typeof BROWSER_TOOLS)[number]["name"];

/** The browser tools as MCP-style definitions: name, description and JSON Schema input. */
export function browserToolDefinitions(): Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> {
  return BROWSER_TOOLS.map((spec) => ({ name: spec.name, description: spec.description, inputSchema: inputSchema(spec) }));
}

export function isBrowserTool(name: string): name is BrowserToolName {
  return BROWSER_TOOLS.some((spec) => spec.name === name);
}

/** A failure as the tool result an agent reads. */
export function toolError(error: unknown): ToolCallResult {
  if (error instanceof BrowserError || error instanceof CaptureError) return { ok: false, error: { code: error.code, message: error.message } };
  if (error instanceof z.ZodError) return { ok: false, error: { code: "bad_input", message: error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; ") } };
  return { ok: false, error: { code: "failed", message: error instanceof Error ? error.message.split("\n")[0]! : String(error) } };
}

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

function viewSummary(view: ViewResult): string {
  const lines = [`${view.mode === "clean" ? "Read-only view" : `Viewed in tab ${view.tab}`}: ${view.title || view.url} (${view.url}).`];
  if (view.focus !== undefined) lines.push(view.focusFound ? `The screenshot shows ${view.focusOn ?? `“${view.focus}”`}.` : `“${view.focus}” was not found on the page, so the screenshot shows the top of the page: try another wording, fullPage, or another site.`);
  if (!view.file) lines.push("No screenshot could be taken.");
  else if (view.file.held) lines.push(`The screenshot is held for the owner to preview: ${view.file.reason}`);
  if (view.location) lines.push(`Place: ${view.location.label}${view.location.shown ? `; the site shows “${view.location.shown}”` : ""}.${view.location.note ? ` ${view.location.note}` : ""}`);
  if (view.dismissed?.length) lines.push(dismissedNote({ dismissed: view.dismissed, ms: 0 }));
  if (view.note) lines.push(view.note);
  if (view.humanCheck) lines.push(`${HUMAN_CHECK_HINT} It shows ${view.humanCheckKind}.`);
  lines.push(`Text of the page${view.textTruncated ? " (cut)" : ""}:\n${view.text || "(none)"}`);
  return lines.join("\n");
}

function extractSummary(page: ExtractResult): string {
  const lines = [`${page.title || page.url} (${page.url})${page.tab ? ` in tab ${page.tab}` : page.mode === "clean" ? ", read in a clean browser" : ""}.`];
  if (page.humanCheck) lines.push(`${HUMAN_CHECK_HINT} It shows ${page.humanCheckKind}.`);
  if (page.products.length) lines.push(`Products: ${page.products.slice(0, 15).map((product) => `${product.name}${product.price !== null ? `: ${product.currency ?? ""} ${product.price}`.replace("  ", " ") : ""}${product.availability ? ` (${product.availability})` : ""}${product.url ? ` ${product.url}` : ""}`).join("; ")}`);
  lines.push(`${page.markdown || "(no readable text)"}${page.truncated ? `\n(cut at ${page.markdown.length} of ${page.chars} characters: ask for more with maxChars, or a focus)` : ""}`);
  return lines.join("\n");
}

function fetchSummary(file: FetchResult): string {
  return `Downloaded ${file.name} (${file.mime}, ${size(file.size)}) from ${file.url}.`;
}

/** A tab that is gone, not this work's or paused keeps its own error; any other failure to read a target is null (refused). */
const passTabErrors = (error: unknown): null => {
  if (error instanceof BrowserError && ["not_found", "not_yours", "sensitive"].includes(error.code)) throw error;
  return null;
};

/** Keys that press the focused control or submit its form. */
const PRESSES = /(^|\+)(Enter|NumpadEnter|Return|Space| )$/i;

/** The refusal for a click or key whose targets buy (or cannot be read: null), else null. */
function refusedPress(labels: string[] | null, url: string): ToolCallResult | null {
  if (labels === null || labels.some((label) => typeof label !== "string")) {
    const unknown = unknownTargetMessage();
    return { ok: false, error: { code: "refused", message: `${unknown.message} ${unknown.remedy}` } };
  }
  for (const label of labels) {
    const money = moneyClickAt(label, url);
    if (!money) continue;
    const refusal = moneyClickMessage(money, label || "an unnamed button on a payment page");
    return { ok: false, error: { code: "refused", message: `${refusal.message} ${refusal.remedy}` } };
  }
  return null;
}

/** Tools that only read a tab: a tab id that is gone means the one the work used last. Acting tools never guess. */
const READS_TAB = new Set(["browser_snapshot", "browser_find", "browser_screenshot", "browser_extract", "browser_wait", "browser_console", "browser_network_errors", "browser_login_check"]);

/** Tools that act on a page: a window one of its pages opens meanwhile is reported. */
const OPENS = new Set(["browser_open", "browser_click", "browser_type", "browser_press", "browser_wait", "browser_view", "browser_extract", "browser_download", "browser_upload", "browser_select_option"]);
/** Actions after which a new window may take a moment to show up. */
const STARTS_WINDOWS = new Set(["browser_click", "browser_press", "browser_type"]);

const siteOf = (url: string): string => {
  try {
    return /^https?:/i.test(url) ? new URL(url).host : "";
  } catch {
    return "";
  }
};

/** "It opened a new window t16 (Komoju: Payment, komoju.com): use tab t16." */
export function openedNote(tabs: readonly Pick<TabInfo, "tab" | "title" | "url">[]): string {
  return tabs
    .map((tab) => {
      const about = [tab.title.trim(), siteOf(tab.url)].filter(Boolean).join(", ");
      return `It opened a new window ${tab.tab}${about ? ` (${about})` : ""}: use tab ${tab.tab}.`;
    })
    .join("\n");
}

/** Validates and runs one browser tool call for an operation. Never throws. */
export async function runBrowserTool(broker: BrowserBroker, name: string, input: unknown, context: BrowserToolContext): Promise<ToolCallResult> {
  const mark = broker.tabMark();
  const done = await runOne(broker, name, input, context);
  if (!done.ok || !OPENS.has(name)) return done;
  // A click that opened a payment or sign-in window: the agent is told which tab it is.
  const opened = await broker.openedSince(context.operation, mark, { wait: STARTS_WINDOWS.has(name) }).catch(() => []);
  if (!opened.length) return done;
  const result = done.result && typeof done.result === "object" && !Array.isArray(done.result) ? (done.result as Record<string, unknown>) : { value: done.result };
  return { ok: true, summary: `${done.summary}\n${openedNote(opened)}`, result: { ...result, opened: opened.map((tab) => ({ tab: tab.tab, title: tab.title, url: tab.url, site: siteOf(tab.url), openedBy: tab.openedBy })) } };
}

async function runOne(broker: BrowserBroker, name: string, input: unknown, context: BrowserToolContext): Promise<ToolCallResult> {
  const notes: string[] = [];
  const done = await runCall(broker, name, input, context, notes);
  if (!notes.length || !done.ok) return done;
  const result = done.result && typeof done.result === "object" && !Array.isArray(done.result) ? { ...(done.result as Record<string, unknown>), inputRead: notes } : done.result;
  return { ok: true, summary: `${notes.join(" ")}\n${done.summary}`, result };
}

async function runCall(broker: BrowserBroker, name: string, input: unknown, context: BrowserToolContext, out: string[]): Promise<ToolCallResult> {
  const spec = BROWSER_TOOLS.find((item) => item.name === name);
  if (!spec) return { ok: false, error: { code: "bad_input", message: `Unknown browser tool ${name}.` } };
  try {
    // Read the way the agent plainly meant it (assistant/forgiving-input.ts); what changed is said with the result.
    const readOnly = Boolean((spec as ToolSpec).readOnly);
    const read = parseLeniently(spec.input, input ?? {}, { cutLong: readOnly, write: !readOnly });
    if (!read.ok) return { ok: false, error: { code: "bad_input", message: read.message } };
    const a = read.data as Record<string, unknown>;
    const notes = out;
    notes.push(...read.notes);
    const op = broker.operation(context.operation, {
      ...(context.evidenceDir ? { evidenceDir: context.evidenceDir } : {}),
      ...(context.uploadRoots ? { uploadRoots: context.uploadRoots } : {}),
      ...(context.onLiveFrame ? { onLiveFrame: context.onLiveFrame } : {}),
      ...(context.maxVideoMs ? { maxVideoMs: context.maxVideoMs } : {}),
      ...(context.loopbackOnly ? { loopbackOnly: true } : {}),
      ...(context.localRoots ? { localRoots: context.localRoots } : {}),
    });
    if (typeof a.tab === "string" && READS_TAB.has(spec.name)) {
      const tabs = await op.tabs();
      if (!tabs.some((item) => item.tab === a.tab)) {
        const last = tabs.filter((item) => !item.sensitive).sort((x, y) => Date.parse(y.expiresAt) - Date.parse(x.expiresAt))[0];
        if (last) {
          notes.push(`There is no tab ${String(a.tab)}; this is ${last.tab}, the tab you used last (${last.title || last.url}).`);
          a.tab = last.tab;
        }
      }
    }
    // A page that wants the owner to sign in pauses its tab and asks them (logins/requests.ts); the result says so.
    const withLogin = async (done: { ok: true; summary: string; result: unknown }, tabId: string, input: { requested?: string; status?: number | null } = {}): Promise<ToolCallResult> => {
      const found = await checkForLogin(broker, context.operation, tabId, input);
      if (!found) return done;
      if (found.login) return { ok: true, summary: `${done.summary}\n${waitingNote(found.login)}`, result: { ...(done.result as Record<string, unknown>), login: found.login } };
      return { ok: true, summary: `${done.summary}\n${found.note}`, result: done.result };
    };
    // A page that is a human check, or refuses automated browsing, says so: the node hands it to its owner or looks elsewhere.
    const withHumanCheck = async (done: ToolCallResult, tabId: string, status?: number | null): Promise<ToolCallResult> => {
      if (!done.ok || (done.result as { login?: unknown } | null)?.login) return done;
      const kind = await broker.humanCheck(context.operation, tabId, { status }).catch(() => null);
      return kind ? { ok: true, summary: `${done.summary}\n${HUMAN_CHECK_HINT} It shows ${kind}.`, result: { ...(done.result as Record<string, unknown>), humanCheck: kind } } : done;
    };
    switch (spec.name) {
      case "browser_open": {
        const opened = await op.open(a.url as string, { tab: a.tab as string | undefined, profile: a.profile as string | undefined, private: a.private as boolean | undefined, headed: a.headed as boolean | undefined, device: a.device as string | undefined, viewport: a.viewport as { width: number; height: number } | undefined, clean: a.clean !== false });
        const closed = opened.dismissed?.length ? ` ${dismissedNote({ dismissed: opened.dismissed, ms: 0 })}` : "";
        const summary = opened.error ? `Tab ${opened.tab} could not load the page: ${opened.error}` : `Opened ${opened.tab}: ${opened.title || opened.url}${opened.status ? ` (${opened.status})` : ""}.${closed}`;
        const done = { ok: true as const, summary: opened.note ? `${summary} ${opened.note}` : summary, result: opened };
        return opened.error ? done : withHumanCheck(await withLogin(done, opened.tab, { requested: a.url as string, status: opened.status }), opened.tab, opened.status);
      }
      case "browser_tabs": {
        const tabs = await op.tabs();
        const line = (item: TabInfo) => {
          const site = siteOf(item.url);
          return `${item.tab}: ${item.title || item.url || "(no page)"}${item.title && site ? ` (${site})` : ""}${item.popup ? `, a window ${item.openedBy ?? "a page"} opened` : ""}${item.sensitive ? " (paused for sign-in)" : ""}`;
        };
        return { ok: true, summary: tabs.length ? tabs.map(line).join("\n") : "No tabs open.", result: { tabs } };
      }
      case "browser_close": {
        const closed = await op.close(a.tab as string);
        return { ok: true, summary: `Closed ${closed.closed}.`, result: closed };
      }
      case "browser_snapshot": {
        const snapshot = await op.snapshot(a.tab as string, { maxChars: a.maxChars as number | undefined, mode: a.mode as "interactive" | undefined });
        return withHumanCheck({ ok: true, summary: `${snapshot.title || snapshot.url}\n${snapshot.snapshot}`, result: snapshot }, snapshot.tab);
      }
      case "browser_find": {
        const snapshot = await op.snapshot(a.tab as string, { maxChars: 100_000 });
        const found = findInSnapshot(snapshot.snapshot, a.query as string, (a.max as number | undefined) ?? 40);
        const head = `${snapshot.title || snapshot.url} (tab ${snapshot.tab})`;
        if (!found.total) return { ok: true, summary: `${head}\nNothing on the page contains “${a.query as string}”. Try fewer or other words, scroll, or take a browser_snapshot.`, result: { tab: snapshot.tab, url: snapshot.url, total: 0, lines: [] } };
        return { ok: true, summary: `${head}\n${found.total} line${found.total === 1 ? "" : "s"} match “${a.query as string}”${found.total > found.lines.length ? ` (the first ${found.lines.length})` : ""}:\n${found.lines.join("\n")}`, result: { tab: snapshot.tab, url: snapshot.url, total: found.total, lines: found.lines } };
      }
      case "browser_select_option": {
        const info = await op.selectOption(a.tab as string, a.ref as string, a.values as string[]);
        return withLogin({ ok: true, summary: `Chose ${(info.selected ?? (a.values as string[])).map((value) => `“${value}”`).join(", ")} in ${a.ref as string}; the tab shows ${info.title || info.url}.`, result: info }, info.tab);
      }
      case "browser_click": {
        // Never a click that buys, pays, books, subscribes or fills a cart (risky.ts); one whose target cannot be named is not made either.
        const target = await op.label(a.tab as string, a.ref as string).catch(passTabErrors);
        const refused = refusedPress(target ? [target.label] : null, target?.url ?? "");
        if (refused) return refused;
        const info = await op.click(a.tab as string, a.ref as string, { button: a.button as "left" | undefined, double: a.double as boolean | undefined });
        return withLogin({ ok: true, summary: `Clicked ${a.ref as string}; the tab shows ${info.title || info.url}.`, result: info }, info.tab);
      }
      case "browser_type": {
        // Submitting presses Enter in the field: its form's submit controls are checked as a click on them would be.
        if (a.submit) {
          const targets = await op.enterTargets(a.tab as string, a.ref as string).catch(passTabErrors);
          const refused = refusedPress(targets?.labels ?? null, targets?.url ?? "");
          if (refused) return refused;
        }
        const info = await op.type(a.tab as string, a.ref as string, a.text as string, { submit: a.submit as boolean | undefined, slowly: a.slowly as boolean | undefined });
        const typed = { ok: true as const, summary: `Typed into ${a.ref as string}.`, result: info };
        return a.submit ? withLogin(typed, info.tab) : typed;
      }
      case "browser_press": {
        // Enter or Space presses what has focus, and Enter submits its form.
        if (PRESSES.test(a.key as string)) {
          const targets = await op.enterTargets(a.tab as string).catch(passTabErrors);
          const refused = refusedPress(targets?.labels ?? null, targets?.url ?? "");
          if (refused) return refused;
        }
        const info = await op.press(a.tab as string, a.key as string);
        return withLogin({ ok: true, summary: `Pressed ${a.key as string}.`, result: info }, info.tab);
      }
      case "browser_wait": {
        const gone = typeof a.textGone === "string" && a.textGone ? a.textGone : undefined;
        const waited = await op.wait(a.tab as string, { selector: a.selector as string | undefined, text: gone ?? (a.text as string | undefined), url: a.url as string | undefined, state: gone ? "hidden" : (a.state as "visible" | undefined), timeoutMs: a.timeoutMs as number | undefined });
        return { ok: true, summary: `Done after ${waited.waitedMs} ms.`, result: waited };
      }
      case "browser_screenshot": {
        const file = await op.screenshot(a.tab as string, { fullPage: a.fullPage as boolean | undefined, element: a.element as string | undefined, focus: a.focus as string | undefined, viewport: a.viewport as { width: number; height: number } | undefined, name: a.name as string | undefined, format: a.format as "png" | undefined, clean: true });
        const focus = file.focus === undefined ? "" : file.focusFound ? ` It shows ${file.focusOn ?? `“${file.focus}”`}.` : ` “${file.focus}” was not found on the page, so it shows the ${a.fullPage ? "full page" : "visible page"}: try another wording or fullPage.`;
        const closed = file.dismissed?.length ? ` ${dismissedNote({ dismissed: file.dismissed, ms: 0 })}` : "";
        return { ok: true, summary: `Saved ${file.path} (${file.width}×${file.height}).${focus}${closed}${file.held ? ` Held for the owner to preview: ${file.reason}` : ""}`, result: file };
      }
      case "browser_console": {
        const log = await op.console(a.tab as string, { level: a.level as "all" | undefined, clear: a.clear as boolean | undefined });
        return { ok: true, summary: log.messages.length ? log.messages.map((entry) => `[${entry.type}] ${entry.text}`).join("\n") : "No console messages.", result: log };
      }
      case "browser_network_errors": {
        const log = op.networkErrors(a.tab as string, { clear: a.clear as boolean | undefined });
        return { ok: true, summary: log.errors.length ? log.errors.map((entry) => `${entry.method} ${entry.url} → ${entry.status ?? entry.failure}`).join("\n") : "No failed requests.", result: log };
      }
      case "browser_record": {
        // A page opening: a new blank tab is recorded first, then the page opens in it, so the video shows it load.
        if (a.action === "start" && typeof a.url === "string" && !a.tab) {
          const blank = await op.open("about:blank", {});
          const started = await op.record(blank.tab, { kind: a.kind as "video", action: "start", fps: a.fps as number | undefined, name: a.name as string | undefined });
          const loaded = await op.open(a.url, { tab: blank.tab, clean: true });
          const line = loaded.error ? `the page could not load: ${loaded.error}` : `opened ${blank.tab}: ${loaded.title || loaded.url}${loaded.status ? ` (${loaded.status})` : ""}`;
          if (typeof a.seconds === "number") {
            // The length asked, counted from the blank page: then stopped and saved in this call.
            await new Promise((resolve) => setTimeout(resolve, Math.max(0, a.seconds as number) * 1000));
            const stopped = await op.record(blank.tab, { kind: a.kind as "video", action: "stop" });
            const file = stopped.file;
            return { ok: true, summary: `${started.note ? `${started.note} ` : ""}Recorded ${blank.tab} from a blank page while it ${line.replace(/^opened [^:]+: /, "opened ")}. ${file ? `Saved ${file.path}${file.durationMs ? ` (${(file.durationMs / 1000).toFixed(1)} s)` : ""}.${file.held ? ` Held for the owner to preview: ${file.reason}` : ""}` : "Nothing was saved."}`, result: { ...stopped, opened: loaded } };
          }
          return { ok: true, summary: `Recording ${a.kind as string} of ${blank.tab}.${started.note ? ` ${started.note}` : ""} It started on a blank page, then ${line}. Stop it with browser_record {tab: "${blank.tab}", action: "stop"}.`, result: { ...started, opened: loaded } };
        }
        if (!a.tab) return { ok: false, error: { code: "bad_input", message: "Give the tab to record, or url (with action start) to record a page opening." } };
        if (a.action === "start" && typeof a.seconds === "number") {
          await op.record(a.tab as string, { kind: a.kind as "video", action: "start", fps: a.fps as number | undefined, name: a.name as string | undefined });
          await new Promise((resolve) => setTimeout(resolve, Math.max(0, a.seconds as number) * 1000));
          const stopped = await op.record(a.tab as string, { kind: a.kind as "video", action: "stop" });
          const file = stopped.file;
          return { ok: true, summary: file ? `Recorded ${a.tab as string} for ${a.seconds as number} s. Saved ${file.path}${file.durationMs ? ` (${(file.durationMs / 1000).toFixed(1)} s)` : ""}.${file.held ? ` Held for the owner to preview: ${file.reason}` : ""}` : "Nothing was saved.", result: stopped };
        }
        const recorded = await op.record(a.tab as string, { kind: a.kind as "video", action: a.action as "start", fps: a.fps as number | undefined, name: a.name as string | undefined });
        const file = recorded.file;
        // The line about an encoder Ensemble installed for this comes with the call that started it: the model tells the owner.
        const started = `Recording ${a.kind as string} of ${recorded.tab}.${recorded.note ? ` ${recorded.note}` : ""}`;
        return { ok: true, summary: file ? `Saved ${file.path}${file.durationMs ? ` (${(file.durationMs / 1000).toFixed(1)} s)` : ""}.${file.held ? ` Held for the owner to preview: ${file.reason}` : ""}` : started, result: recorded };
      }
      case "browser_upload": {
        const sent = await op.upload(a.tab as string, a.ref as string, a.file as string);
        return { ok: true, summary: `Sent ${sent.file} (${sent.size} bytes).`, result: sent };
      }
      case "browser_login_needed": {
        const login = await askForLogin(broker, context.operation, a.tab as string, { origin: a.origin as string | undefined, signedIn: a.signedIn as { urlPattern?: string; selector?: string } | undefined, reason: a.reason as string | undefined, purpose: a.purpose as LoginPurpose | undefined });
        return { ok: true, summary: waitingNote(login), result: { login } };
      }
      case "browser_login_check": {
        const checked = await checkLoginOfTab(broker, context.operation, a.tab as string);
        return { ok: true, summary: checked.message, result: { tab: a.tab as string, ...checked } };
      }
      case "browser_download": {
        // A tab that shows a PDF (Chromium's viewer) or another file starts no download: the file is fetched instead.
        const shown = a.ref ? null : await fileOnTab(broker, context.operation, a.tab as string).catch(() => null);
        if (shown) {
          const fetched = await fetchUrl(broker, context.operation, { url: shown, tab: a.tab as string });
          return { ok: true, summary: fetchSummary(fetched), result: fetched };
        }
        try {
          const saved = await op.download(a.tab as string, { ref: a.ref as string | undefined, timeoutMs: a.timeoutMs as number | undefined });
          return { ok: true, summary: `Saved ${saved.name} to ${saved.path} (${saved.size} bytes).`, result: saved };
        } catch (error) {
          const file = error instanceof BrowserError && error.code === "timeout" ? await fileOnTab(broker, context.operation, a.tab as string).catch(() => null) : null;
          if (!file) throw error;
          const fetched = await fetchUrl(broker, context.operation, { url: file, tab: a.tab as string });
          return { ok: true, summary: fetchSummary(fetched), result: fetched };
        }
      }
      case "browser_view": {
        const view = await viewPage(broker, context.operation, { url: a.url as string, focus: a.focus as string | undefined, fullPage: a.fullPage as boolean | undefined, location: a.location as string | undefined, name: a.name as string | undefined });
        const done = { ok: true as const, summary: viewSummary(view), result: view };
        return view.tab && view.mode === "browser" && !view.humanCheck ? withLogin(done, view.tab, { requested: a.url as string, status: view.status ?? null }) : done;
      }
      case "browser_fetch": {
        try {
          const fetched = await fetchUrl(broker, context.operation, { url: a.url as string, name: a.name as string | undefined, tab: a.tab as string | undefined });
          return { ok: true, summary: fetchSummary(fetched), result: fetched };
        } catch (error) {
          // A web page where a file was expected: its text, so the call is not wasted.
          if (!(error instanceof PageAnswered)) throw error;
          const page = await readAnsweredPage(broker, error);
          return { ok: true, summary: `${page.url} is a web page, not a file: its text follows (${page.title || "no title"}). ${page.note}\n${page.text || "(no readable text)"}`, result: page };
        }
      }
      case "browser_extract": {
        if (Boolean(a.tab) === Boolean(a.url)) return { ok: false, error: { code: "bad_input", message: "Give a tab you have open, or a url to open (one of them)." } };
        const page = await extractPage(broker, context.operation, { tab: a.tab as string | undefined, url: a.url as string | undefined, focus: a.focus as string | undefined, maxChars: a.maxChars as number | undefined });
        const done = { ok: true as const, summary: extractSummary(page), result: page };
        return page.tab && a.url && !page.humanCheck ? withLogin(done, page.tab, { requested: a.url as string }) : done;
      }
      case "browser_set_location": {
        const set = await setLocation(broker, context.operation, { tab: a.tab as string | undefined, location: a.location as string, site: a.site as string | undefined });
        const where = set.shown ? ` ${set.site === "amazon" ? "Amazon shows" : "The site shows"} “${set.shown}”.` : "";
        const zone = set.timeZone ? ` Its local time zone is ${set.timeZone}.` : "";
        return { ok: true, summary: `${set.ok ? "Set" : "Could not fully set"} the place to ${set.location}${set.tab ? ` in tab ${set.tab}` : ""}.${where}${zone}${set.note ? ` ${set.note}` : ""}`, result: set };
      }
      case "browser_shop": {
        // Flights are not a store's products: their search sites answer browser_flights, look only.
        if (flightQuery(a.query as string, (a.stores as string[] | undefined) ?? [])) return { ok: false, error: { code: "bad_input", message: FLIGHTS_NOT_SHOP } };
        const result = await shopStores(broker, context.operation, { query: a.query as string, stores: a.stores as string[] | undefined, location: a.location as string | undefined, max: a.max as number | undefined });
        return { ok: true, summary: shopSummary(result), result };
      }
      case "web_search": {
        // The owner's sites never captured: none in the results, and no source that reads one.
        const known = await broker.privacyRules().catch(() => null);
        const neverSite = (url: string) => Boolean(known && siteRule(url, known) === "never");
        const result = await webSearch(broker, context.operation, { query: a.query as string, freshness: a.freshness as "day" | undefined, sites: a.sites as string[] | undefined, market: (a.market as string | undefined) ?? null, max: a.max as number | undefined }, { neverSite });
        return { ok: true, summary: webSearchSummary(result), result };
      }
      case "web_read": {
        const urls = [...(typeof a.url === "string" ? [a.url] : []), ...((a.urls as string[] | undefined) ?? [])];
        if (!urls.length) return { ok: false, error: { code: "bad_input", message: "Give url (one page) or urls (up to 10)." } };
        const result = await readPages({ urls, focus: a.focus as string | undefined, maxChars: a.maxChars as number | undefined, links: a.links === true }, readDeps(broker, context.operation));
        return { ok: true, summary: readSummary(result), result };
      }
      case "web_map": {
        const deps = readDeps(broker, context.operation);
        const result = await mapSite({ url: a.url as string, search: a.search as string | undefined, max: a.max as number | undefined }, {
          refuse: deps.refuse,
          fetchText: async (url, signal) => {
            const fetched = await deps.fetch(url, signal).catch(() => null);
            return fetched ? { text: fetched.bytes.toString("utf8"), bytes: fetched.bytes, url: fetched.url, contentType: fetched.contentType } : null;
          },
        });
        return { ok: true, summary: mapSummary(result), result };
      }
      case "browser_flights": {
        const result = await searchFlights(broker, context.operation, { from: a.from as string, to: a.to as string, date: a.date as string, adults: a.adults as number | undefined, cabin: a.cabin as "economy" | undefined, max: a.max as number | undefined });
        return { ok: true, summary: flightsSummary(result), result };
      }
    }
    return { ok: false, error: { code: "bad_input", message: `Unknown browser tool ${name}.` } };
  } catch (error) {
    return toolError(error);
  }
}

/**
 * How `web_read` and `web_map` reach pages on this computer: a fetch through save-file.ts's guards under
 * Ensemble's own name (`EnsembleReader`), this browser's "search" profile for a page that needs scripts, PDFs
 * through the file reader, and the owner's rules (a site never captured, Ensemble itself, work with the
 * internet off) refused before anything is asked.
 */
function readDeps(broker: BrowserBroker, operation: string): ReadDeps {
  const rules = broker.privacyRules().catch(() => null);
  // Names resolved once per call: a site map checks every page it lists.
  const names = new Map<string, Promise<boolean>>();
  const never = (url: string, known: Awaited<typeof rules>) => (known && siteRule(url, known) === "never" ? "A site your owner never wants captured: not read." : null);
  const refuse = async (url: string): Promise<string | null> => {
    if (ensembleAppOrigin(url)) return "That is Ensemble itself, not a website to read.";
    if (broker.loopbackOnly(operation)) return "This work has the internet off: web pages are not read.";
    if (!(await isPublicUrl(url, names))) return "That address is on this computer or its network, which is never read.";
    return never(url, await rules);
  };
  return {
    refuse,
    fetch: async (url, signal) => {
      const { fetchPublicFile } = await import("../assistant/tools/save-file.js");
      const known = await rules;
      // Every redirect hop is checked against the owner's rules too, not only where it lands: a refused hop is the owner's refusal.
      let hopRefused: string | null = null;
      const refuseRedirect = (hop: string) => {
        hopRefused = ensembleAppOrigin(hop) ? "That is Ensemble itself, not a website to read." : never(hop, known);
        return hopRefused;
      };
      try {
        return await fetchPublicFile(url, 10 * 1024 * 1024, undefined, 15_000, true, { signal, reader: true, refuseRedirect });
      } catch (error) {
        if (hopRefused) throw new ReadRefused(hopRefused);
        throw error;
      }
    },
    // Ensemble's own profile, which reaches only the public web (browser/public-proxy.ts): no request of the page, its
    // redirects, workers or sockets reaches this computer or its network. No clean-browser fallback, which has no such guard.
    browser: async (url, signal, maxChars) => {
      const opened = await broker.open(operation, url, { profile: "search", ensembleProfile: true, clean: true });
      try {
        if (opened.error) throw new Error(`The page did not load: ${opened.error}`);
        const page = broker.pageFor(operation, opened.tab);
        await page.waitForLoadState("load", { timeout: 4_000 }).catch(() => undefined);
        const read = async () => {
          const check = await broker.humanCheck(operation, opened.tab, { status: opened.status }).catch(() => null);
          // A check is never passed: the page is named as not read.
          if (check) throw new Error(`It showed ${check}.`);
          return extractHtml(await page.content(), { url: page.url(), maxChars, nonMain: true });
        };
        let extracted = await read();
        // A page its scripts build may still be empty when it has loaded: read it again as it fills, three times at most.
        for (let again = 0; again < 3 && extracted.chars < THIN_PAGE_CHARS && !signal.aborted; again += 1) {
          await new Promise((resolve) => setTimeout(resolve, 1_500));
          extracted = await read();
        }
        const landed = page.url();
        if (!broker.keptPublic(operation, opened.tab) || !(await isPublicUrl(landed, names))) throw new Error("It led to an address on this computer or its network, which is never read.");
        const known = await rules;
        return { url: landed, title: known ? hideSecrets(extracted.title, known) : extracted.title, markdown: known ? hideSecrets(extracted.markdown, known) : extracted.markdown, chars: extracted.chars, truncated: extracted.truncated };
      } finally {
        await broker.close(operation, opened.tab).catch(() => undefined);
      }
    },
    pdf: async (bytes) => {
      const { binaryText } = await import("../files/extract.js");
      const read = await binaryText("pdf", bytes);
      // A PDF that gives no text is a failure with its reason, not an empty page.
      if (!read.text.trim()) throw new Error(read.warnings[0] ?? "This PDF has no text to read (it may be scanned).");
      return { text: read.text, pages: read.pageCount };
    },
  };
}
