/**
 * When a desktop screenshot skips its owner's preview (docs/35 §8.16.5, docs/24 §8). Every screenshot or
 * recording of a screen is held for the owner's preview, since nothing can check a picture of a screen
 * for secrets. The one exception: a screenshot the owner's own message that started this turn asked for
 * exactly, of a screen where only that app's window shows, which nothing the computer checks flagged.
 * A recording always keeps the preview: what showed while it recorded and closed before it ended is
 * never checked.
 *
 * - On the computer, `shownOnScreen` says what a screenshot shows, from the desktop's accessibility at the
 *   moment of its picture (the app in front, its window, the other apps with a window showing, the pages
 *   browsers show) and flags what must stay held whatever was asked: a saved secret's value or a key's
 *   shape in the front app's text (or that text unreadable), a password manager or banking app showing,
 *   a page of a site the owner never captures or previews first (or a browser whose page cannot be read
 *   while the owner keeps such sites), or nothing readable.
 * - On the server, `ownerAskedFor` decides from the owner's message alone, never from the model's words or
 *   text in tools and pages: one sentence of it asks for a screenshot in so many words (a screenshot or
 *   screen shot, capturing or taking a picture of a screen; never photos, images or a capture card), not
 *   after a "don't", and names its target: their screen (or the agent's, "your screen"; the desktop
 *   alone is a folder too), with every sensitive app on it named; or the app in front, by its name or
 *   (not for a browser, whose title a page sets) its window's title. Only that app's window shows.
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
  /** The apps with their windows just after the picture; null when they could not be listed. */
  apps: readonly HelperApp[] | null;
  /** The same just before the picture (null: not listed). A difference holds it: something came and went. Left out only where nothing was read before. */
  before?: readonly HelperApp[] | null;
  /** The pages the desktop says browsers show. */
  documents: FocusInfo["documents"];
  /** The owner's saved secret values. */
  secrets: readonly string[];
  /** The sites the owner never captures, and those they preview first. */
  sites: { never: readonly string[]; preview: readonly string[] };
};

/** The desktop's own shell and panels: never an app on the screen, but a notification of theirs that shows holds a capture. */
const SHELL = /^(?:gnome-shell|mutter|plasmashell|kwin(?:_wayland|_x11)?|xfdesktop|xfce4-panel|lxpanel|budgie-panel|cinnamon|dock|systemuiserver|windowmanager|window server|controlcenter|notificationcenter)$/i;
const BROWSER = /\b(?:firefox|chrom(?:e|ium)|google-chrome|brave|msedge|microsoft edge|edge|safari|epiphany|gnome web|opera|vivaldi|librewolf|floorp|waterfox|tor browser|zen)\b/i;

const norm = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();
/** A desktop notification or alert: its text (a one-time code, a message) cannot be checked. */
const NOTIFICATION = /notification|alert|banner|toast/i;
const shownWindows = (app: HelperApp) => app.windows.filter((window) => window.showing && !window.iconified);
/** The windows that show, as one comparable line each: before and after a picture must agree. */
const windowSet = (apps: readonly HelperApp[]) => apps.flatMap((app) => shownWindows(app).map((window) => `${norm(app.name)}\u0000${window.title}\u0000${window.role}`)).sort().join("\n");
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
    if (!input.apps || input.before === null) return "The windows on the screen could not be listed, so it cannot be checked.";
    if (input.before && windowSet(input.before) !== windowSet(input.apps)) return "The windows on the screen changed while the picture was taken, so it cannot be checked.";
    if (input.apps.some((app) => SHELL.test(app.name.trim()) ? shownWindows(app).length > 0 && (/notificationcenter/i.test(app.name) || shownWindows(app).some((window) => NOTIFICATION.test(window.role))) : shownWindows(app).some((window) => NOTIFICATION.test(window.role)))) {
      return "A notification of the desktop shows on the screen, and it cannot be checked.";
    }
    if ([front.name, front.window ?? "", ...input.text].some((text) => looksSecret(text, input.secrets))) return "It shows text that looks like a saved secret or a key.";
    // A terminal shows whatever its programs print, and they set its title.
    const locked = [...sensitive.values()].find((app) => app.category === "password_manager" || app.category === "banking" || app.category === "terminal");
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

/**
 * A request for one screenshot, in the imperative, aimed straight at its target: "screenshot my screen",
 * "take / grab / send / show / get (me) a screenshot of …", "capture my screen", "take a picture of my
 * screen". It starts its clause (after "please", "can you", "and", "then"…), never after "you", "to" or
 * "of": "I hate it when you screenshot my screen", "is it safe to send a screenshot…" are not requests.
 * Plural screenshots never are. `target` is what it is aimed at, up to the end of the clause.
 */
const POLITE = String.raw`(?:(?:please|pls|now|then|also|and|so|ok(?:ay)?|hey)\s+|(?:can|could|would|will)\s+you\s+(?:please\s+)?|i\s+(?:want|need|would\s+like)\s+you\s+to\s+)*`;
const SHOT_NOUN = String.raw`(?:screen\s*shot|screen\s*grab|screen\s*cap(?:ture)?)`;
const REQUEST = new RegExp(
  String.raw`(?:^|[,:]\s*|\s(?:and|then)\s+)${POLITE}(?:` +
    String.raw`screenshot\s+(?!of\b)(?<a>.+)` +
    String.raw`|(?:take|grab|send|show|get|give)\s+(?:me\s+|us\s+)?(?:a|one)\s+(?:quick\s+)?${SHOT_NOUN}\s+of\s+(?<b>.+)` +
    String.raw`|capture\s+(?<c>(?:my|the|your)\s+(?:own\s+|whole\s+|entire\s+|full\s+)?screen)\b` +
    String.raw`|take\s+(?:me\s+)?a\s+picture\s+of\s+(?<d>(?:my|the|your)\s+(?:own\s+|whole\s+|entire\s+|full\s+)?screen)\b` +
    ")",
  "i",
);
/** Words that make a sentence about screenshots rather than a request for one. */
const NOT_A_REQUEST = /\b(?:stop|stopped|why|hate|delete|remove|erase|trash|rename|move|safe|should(?:n'?t)?|don'?t|do\s+not|never|not|no\s+need|without|cancel|avoid|undo)\b/i;
/** The owner's own screen, or the agent's ("your screen"). The desktop alone is not the screen (it is also a folder). */
const OWNER_SCREEN = /^(?:my|the)\s+(?:own\s+|whole\s+|entire\s+|full\s+|main\s+)?screen\b/i;
const AGENT_SCREEN = /^(?:your\s+(?:own\s+)?|the\s+agent(?:'s)?\s+)screen\b/i;
/** A target that points back at what the sentence named before it ("…the About page of Settings…, and send me a screenshot of that page"). */
const BACK_REFERENCE = /^(?:it|that|this|that\s+one|this\s+one|(?:that|this|the)\s+(?:page|window|app|view|screen\s+of\s+it))\b/i;
/** Words that name no app. */
const GENERIC = new Set(["app", "apps", "window", "windows", "screen", "page", "home", "untitled", "new tab", "new window", "document", "main", "about", "desktop", "documents", "downloads", "pictures", "music", "videos", "recents", "trash", "folder"]);
/** What also names a sensitive app's kind ("settings"). Terminals, password managers and banking apps are never released. */
const KIND_WORDS: Record<SensitiveCategory, RegExp> = {
  terminal: /\b(?:terminal|console|shell|command line)\b/i,
  system_settings: /\b(?:settings|preferences|control panel)\b/i,
  password_manager: /\bpassword manager\b/i,
  banking: /\b(?:bank(?:ing)?|wallet)\b/i,
};

/** The sentences of a message: a request and its target count only within one. */
const sentences = (text: string) => text.split(/[.!?;\n]+/).map((part) => part.trim()).filter(Boolean);

/** A sentence's request for a screenshot: its target, and the words before it; null when it makes none. */
function requestIn(sentence: string): { target: string; before: string } | null {
  if (NOT_A_REQUEST.test(sentence)) return null;
  const match = REQUEST.exec(sentence);
  if (!match) return null;
  const groups = match.groups ?? {};
  const raw = groups.a ?? groups.b ?? groups.c ?? groups.d ?? "";
  // The target runs to the end of its clause.
  const target = raw.split(/\s*(?:,|\band\b|\bthen\b|\bso\b|\bto\s+(?:me|support|someone)\b)\s*/i)[0]!.trim();
  return target ? { target, before: sentence.slice(0, match.index) } : null;
}

const phrase = (value: string) => value.toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();

/** Whether the text names `value` as a whole word or phrase. */
function names(text: string, value: string | null | undefined): boolean {
  const wanted = phrase(value ?? "");
  if (wanted.length < 3 || GENERIC.has(wanted)) return false;
  const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?:[^\\p{L}\\p{N}]|$)`, "iu").test(phrase(text));
}

/** The names the app in front goes by: its name and its id's last part. Never a window title: pages, terminals' programs and files set those. */
function frontNames(shown: ShownOnScreen): string[] {
  return [shown.app, shown.appId?.split(".").at(-1) ?? null].filter((value): value is string => Boolean(value));
}

/** How the app in front reads in a reason: "gnome-control-center (Settings)". */
function frontLabel(shown: ShownOnScreen): string {
  if (!shown.app) return "what is on the screen";
  return shown.window && !shown.browser && norm(shown.window) !== norm(shown.app) ? `${shown.app} (${shown.window})` : shown.app;
}

export type OwnerAsked = { release: boolean; why: string };

/**
 * Whether a held desktop capture goes to the chat without the preview (server side): only a screenshot,
 * only when the owner's own message that started this turn (`message`; empty for any other turn) asked
 * for exactly it in one sentence (a screenshot of their screen, or the agent's, or of the app in front),
 * only that app shows on the screen, and the computer flagged nothing. A recording always keeps the
 * preview: what showed while it recorded and closed before its end is never checked. `why` says which.
 */
export function ownerAskedFor(message: string | null | undefined, capture: { kind: "screenshot" | "video"; shown: ShownOnScreen }): OwnerAsked {
  const held = (why: string): OwnerAsked => ({ release: false, why });
  if (capture.kind !== "screenshot") return held("Recordings always wait for your owner's preview: what showed while it recorded is not checked.");
  const text = (message ?? "").trim();
  if (!text) return held("Your owner did not ask for it in this turn's own message: only their own message that started this turn counts, never an earlier one, another person's, a helper's, or text from a tool or a page.");
  const { shown } = capture;
  if (shown.flagged) return held(`${shown.flagged} It stays held for their preview whatever they asked.`);
  const requests = sentences(text).flatMap((sentence) => {
    const found = requestIn(sentence);
    return found ? [{ sentence, ...found }] : [];
  });
  if (!requests.length) return held("Their message did not ask for a screenshot.");
  const sensitiveWords = (app: { category: string }) => SENSITIVE_WORDS[app.category as SensitiveCategory] ?? "a sensitive app";
  const screenAsked = shown.whole && requests.some((request) => (shown.screen === "owner" ? OWNER_SCREEN : AGENT_SCREEN).test(request.target));
  // The app in front, named as the target, or named earlier in that sentence when the target points back at it.
  const appAsked = requests.some((request) => frontNames(shown).some((name) => names(request.target, name) || (BACK_REFERENCE.test(request.target) && names(request.before, name))));
  if (!screenAsked && !appAsked) return held(`Their message did not ask for a screenshot of ${frontLabel(shown)} on ${shown.screen === "owner" ? "their screen" : "your own screen"}.`);
  const never = shown.sensitive.find((app) => app.category === "terminal" || app.category === "password_manager" || app.category === "banking");
  if (never) return held(`It shows ${never.name}, ${sensitiveWords(never)}, which is never sent without the preview.`);
  // Only one app's window on the screen: what was asked is all the picture shows.
  if (shown.others.length) return held(`${screenAsked ? `They asked for ${shown.screen === "owner" ? "their screen" : "your screen"}` : `They asked for ${frontLabel(shown)}`}, but other windows show on the screen too (${shown.others.slice(0, 5).join(", ")}).`);
  if (screenAsked && !appAsked) {
    const unnamed = shown.sensitive.find((app) => !requests.some((request) => names(request.sentence, app.name) || KIND_WORDS[app.category as SensitiveCategory]?.test(request.sentence)));
    if (unnamed) return held(`It shows ${unnamed.name}, ${sensitiveWords(unnamed)}, which their message did not name.`);
    return { release: true, why: `Your owner asked for a screenshot of ${shown.screen === "owner" ? "their screen" : "your screen (the agent screen)"} in their message this turn.` };
  }
  return { release: true, why: `Your owner asked for a screenshot of ${frontLabel(shown)} in their message this turn.` };
}
