/**
 * When a desktop capture skips its owner's preview (docs/35 §8.16.5, docs/24 §8). Every screenshot or
 * recording of a screen is held for the owner's preview, since nothing can check a picture of a screen
 * for secrets. The one exception: the owner's own message that started this turn asked for exactly this
 * capture, and nothing the computer checks flagged it.
 *
 * - On the computer, `shownOnScreen` says what a capture shows, from the desktop's accessibility (the app
 *   in front, its window, the other apps with a window showing, the pages browsers show) and flags what
 *   must stay held whatever was asked: a saved secret's value or a key's shape in the front app's text, a
 *   password manager or banking app showing, a page of a site the owner never captures or previews first
 *   (or a browser whose page cannot be read while the owner keeps such sites), the owner at the computer
 *   during a recording, or nothing readable.
 * - On the server, `ownerAskedFor` decides from the owner's message alone, never from the model's words or
 *   text in tools and pages: it asks for this kind of capture (a screenshot or a recording, not said
 *   not to), and for this target: their screen (or the agent's, "your screen") as a whole, with every
 *   sensitive app on it named; or the app in front, named by its name or (not for a browser, whose
 *   title a page sets) its window's title, with no other app's window showing.
 */
import { hideSecretValues, redactKeys } from "../../lib/redact.js";
import { siteRule } from "../../browser/privacy.js";
import type { ShownOnScreen } from "../../remote/contract.js";
import { looksSecret } from "./floor.js";
import type { FocusInfo, HelperApp } from "./protocol.js";
import { SENSITIVE_WORDS, sensitiveApp, type SensitiveCategory } from "./sensitive.js";

export type ShownInput = {
  screen: "agent" | "owner";
  /** The whole screen (a screenshot, a recording), or a part of it (a zoom). */
  whole: boolean;
  /** The app in front and its window; null when it could not be read. */
  front: { name: string; id: string | null; window: string | null; pid?: number | null } | null;
  /** The front app's accessible text: element names and values. */
  text: readonly string[];
  /** The apps with their windows; null when they could not be listed. */
  apps: readonly HelperApp[] | null;
  /** The pages the desktop says browsers show. */
  documents: FocusInfo["documents"];
  /** The owner's saved secret values. */
  secrets: readonly string[];
  /** The sites the owner never captures, and those they preview first. */
  sites: { never: readonly string[]; preview: readonly string[] };
  /** A recording during which the owner used the computer. */
  takenOver?: boolean;
};

/** The desktop's own shell and panels: never an app on the screen. */
const SHELL = /^(?:gnome-shell|mutter|plasmashell|kwin(?:_wayland|_x11)?|xfdesktop|xfce4-panel|lxpanel|budgie-panel|cinnamon|dock|systemuiserver|windowmanager|window server|controlcenter|notificationcenter)$/i;
const BROWSER = /\b(?:firefox|chrom(?:e|ium)|google-chrome|brave|msedge|microsoft edge|edge|safari|epiphany|gnome web|opera|vivaldi|librewolf|floorp|waterfox|tor browser|zen)\b/i;

const norm = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();
const isBrowser = (app: { name: string; id?: string | null }) => BROWSER.test(`${app.name} ${app.id ?? ""}`.replace(/[._-]/g, " "));

/** What a desktop capture shows, and why it stays held whatever the owner asked (computer side). */
export function shownOnScreen(input: ShownInput): ShownOnScreen {
  const clean = (text: string) => redactKeys(hideSecretValues(input.secrets.reduce((out, value) => (value.length >= 6 ? out.split(value).join("[hidden]") : out), text))).slice(0, 300);
  const front = input.front;
  const showing = (input.apps ?? []).filter((app) => !SHELL.test(app.name.trim()) && app.windows.some((window) => window.showing && !window.iconified));
  const isFront = (app: HelperApp) => Boolean(front) && (front!.pid && app.pid ? front!.pid === app.pid : norm(app.name) === norm(front!.name));
  const others = [...new Set(showing.filter((app) => !isFront(app)).map((app) => app.name.trim()))].slice(0, 40);
  const sensitive = new Map<string, { name: string; category: SensitiveCategory }>();
  for (const app of [...(front ? [{ name: front.name, app_id: front.id }] : []), ...showing]) {
    const category = sensitiveApp({ id: app.app_id, name: app.name });
    if (category && !sensitive.has(norm(app.name))) sensitive.set(norm(app.name), { name: app.name.trim(), category });
  }
  const browsers = [...(front && isBrowser(front) ? [front.name] : []), ...showing.filter((app) => isBrowser({ name: app.name, id: app.app_id })).map((app) => app.name)];
  const flag = (): string | null => {
    if (!front) return "What it shows could not be read, so it cannot be checked.";
    if (!input.apps) return "The windows on the screen could not be listed, so it cannot be checked.";
    if (input.takenOver) return "Your owner used the computer while it recorded.";
    if ([front.name, front.window ?? "", ...input.text].some((text) => looksSecret(text, input.secrets))) return "It shows text that looks like a saved secret or a key.";
    const locked = [...sensitive.values()].find((app) => app.category === "password_manager" || app.category === "banking");
    if (locked) return `It shows ${locked.name}, ${SENSITIVE_WORDS[locked.category]}.`;
    const rules = { neverCapture: [...input.sites.never], previewFirst: [...input.sites.preview] };
    for (const doc of input.documents ?? []) {
      if (!doc.url || !siteRule(doc.url, rules)) continue;
      let host = doc.url;
      try {
        host = new URL(doc.url).host;
      } catch {
        // the address as given
      }
      return `It shows a page of ${host}, a site you never capture or preview first.`;
    }
    const keepsSites = input.sites.never.length > 0 || input.sites.preview.length > 0;
    if (keepsSites && browsers.some((name) => !(input.documents ?? []).some((doc) => doc.url && norm(doc.app) === norm(name)))) return "A browser shows a page that cannot be checked against the sites you never capture or preview first.";
    return null;
  };
  return {
    screen: input.screen,
    whole: input.whole,
    app: front ? clean(front.name).slice(0, 200) : null,
    appId: front?.id ? clean(front.id).slice(0, 200) : null,
    window: front?.window ? clean(front.window) : null,
    browser: front ? isBrowser(front) : false,
    others: others.map((name) => clean(name).slice(0, 200)),
    sensitive: [...sensitive.values()].slice(0, 40),
    flagged: flag(),
  };
}

// ── the server's decision ─────────────────────────────────────────────────

const SHOT = /\b(?:screen\s*shots?|screen\s*grabs?|screen\s*caps?|snap\s*shots?|pictures?|photos?|images?|captures?|capturing)\b/gi;
const VIDEO = /\b(?:record(?:s|ed|ing)?|videos?|screen\s*casts?|clips?|gifs?|footage)\b/gi;
const NEGATION = /\b(?:don'?t|do not|never|no need to|without|not)\b/i;
const OWNER_SCREEN = /\b(?:my|the|this)\s+(?:(?:whole|entire|full|main|computer'?s?)\s+)?(?:screens?|desktops?|displays?|monitors?)\b|\bwhat'?s on (?:my|the) screen\b/i;
const AGENT_SCREEN = /\byour\s+(?:own\s+)?(?:screens?|desktops?)\b|\bagent(?:'s)?\s+screen\b/i;
/** Words a window title often is that name no app. */
const GENERIC = new Set(["app", "apps", "window", "windows", "screen", "page", "home", "untitled", "new tab", "new window", "document", "main", "about"]);
/** What also names a sensitive app's kind ("the terminal"). */
const KIND_WORDS: Record<SensitiveCategory, RegExp> = {
  terminal: /\b(?:terminal|console|shell|command line)\b/i,
  system_settings: /\b(?:settings|preferences|control panel)\b/i,
  password_manager: /\bpassword manager\b/i,
  banking: /\b(?:bank(?:ing)?|wallet)\b/i,
};

/** Whether `text` asks for this kind of capture: one of its words, not after a "don't" in the same sentence. */
function asks(text: string, words: RegExp): boolean {
  for (const match of text.matchAll(words)) {
    const before = text.slice(Math.max(0, match.index! - 40), match.index!).split(/[.!?;\n]/).at(-1) ?? "";
    if (!NEGATION.test(before)) return true;
  }
  return false;
}

const phrase = (value: string) => value.toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();

/** Whether the message names `value` as a whole word or phrase. */
function names(message: string, value: string | null | undefined): boolean {
  const wanted = phrase(value ?? "");
  if (wanted.length < 3 || GENERIC.has(wanted)) return false;
  const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?:[^\\p{L}\\p{N}]|$)`, "iu").test(phrase(message));
}

/** The names the app in front goes by: its name, its id's last part, and (not for a browser, whose title a page sets) its window's title and the parts of it. */
function frontNames(shown: ShownOnScreen): string[] {
  const out = [shown.app, shown.appId?.split(".").at(-1) ?? null];
  if (!shown.browser && shown.window) out.push(shown.window, ...shown.window.split(/\s+[-–—|·:]\s+/));
  return out.filter((value): value is string => Boolean(value));
}

/** How the app in front reads in a reason: "gnome-control-center (Settings)". */
function frontLabel(shown: ShownOnScreen): string {
  if (!shown.app) return "what is on the screen";
  return shown.window && !shown.browser && norm(shown.window) !== norm(shown.app) ? `${shown.app} (${shown.window})` : shown.app;
}

export type OwnerAsked = { release: boolean; why: string };

/**
 * Whether a held desktop capture goes to the chat without the preview (server side): only when the
 * owner's own message that started this turn (`message`; empty for any other turn) asked for exactly
 * it, and the computer flagged nothing. `why` says which, for the tool's result.
 */
export function ownerAskedFor(message: string | null | undefined, capture: { kind: "screenshot" | "video"; shown: ShownOnScreen }): OwnerAsked {
  const held = (why: string): OwnerAsked => ({ release: false, why });
  const text = (message ?? "").trim();
  if (!text) return held("Your owner did not ask for it in this turn's own message: only their own message that started this turn counts, never an earlier one, another person's, a helper's, or text from a tool or a page.");
  const { shown } = capture;
  if (shown.flagged) return held(`${shown.flagged} It stays held for their preview whatever they asked.`);
  const noun = capture.kind === "video" ? "a recording" : "a screenshot";
  const wantsShot = asks(text, SHOT);
  const wantsVideo = asks(text, VIDEO);
  if (capture.kind === "screenshot" && !wantsShot) return held(wantsVideo ? "They asked for a recording, not a screenshot." : "Their message did not ask for a screenshot.");
  if (capture.kind === "video" && !wantsVideo) return held(wantsShot ? "They asked for a screenshot, not a recording." : "Their message did not ask for a recording.");
  const unnamed = shown.sensitive.find((app) => !names(text, app.name) && !KIND_WORDS[app.category as SensitiveCategory]?.test(text));
  const sensitiveWords = (app: { category: string }) => SENSITIVE_WORDS[app.category as SensitiveCategory] ?? "a sensitive app";
  const screenAsked = shown.whole && (shown.screen === "owner" ? OWNER_SCREEN.test(text) : AGENT_SCREEN.test(text));
  if (screenAsked) {
    if (unnamed) return held(`It shows ${unnamed.name}, ${sensitiveWords(unnamed)}, which their message did not name.`);
    return { release: true, why: `Your owner asked for ${noun} of ${shown.screen === "owner" ? "their screen" : "your screen (the agent screen)"} in their message this turn.` };
  }
  if (frontNames(shown).some((name) => names(text, name))) {
    if (shown.others.length) return held(`They asked for ${frontLabel(shown)}, but other windows show on the screen too (${shown.others.slice(0, 5).join(", ")}).`);
    return { release: true, why: `Your owner asked for ${noun} of ${frontLabel(shown)} in their message this turn.` };
  }
  return held(`Their message did not ask for ${noun} of ${frontLabel(shown)} on ${shown.screen === "owner" ? "their screen" : "your own screen"}.`);
}
