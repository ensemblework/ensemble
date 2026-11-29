/**
 * When a desktop capture skips the owner's preview (desktop/control/owner-asked.ts): what the computer
 * says a capture shows, and what it flags whatever was asked (a secret or key in its text, a password
 * manager or banking app, a page of a site the owner never captures, the owner at the computer during a
 * recording, nothing readable); and the server's decision from the owner's own message this turn, table
 * by table: the screen asked for, the app asked for, another window, an earlier turn, another person or
 * a helper, a recording against a screenshot, a negation, and flagged captures held regardless.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { ownerAskedFor, shownOnScreen, type ShownInput } from "./owner-asked.js";
import type { ShownOnScreen } from "../../remote/contract.js";

const settings = { name: "gnome-control-center", id: "org.gnome.Settings", window: "Settings" };
const app = (name: string, windows: Array<{ title: string; showing?: boolean; iconified?: boolean }>, id: string | null = null) => ({
  name,
  toolkit: "gtk",
  pid: Math.floor(Math.random() * 10_000),
  app_id: id,
  windows: windows.map((window, index) => ({ index, title: window.title, role: "frame", active: index === 0, showing: window.showing ?? true, iconified: window.iconified ?? false })),
});
const base: ShownInput = { screen: "agent", whole: true, front: settings, text: ["Settings", "About", "OS Name", "Ubuntu 26.04.1 LTS"], apps: [app("gnome-control-center", [{ title: "Settings" }], "org.gnome.Settings")], documents: [], secrets: [], sites: { never: [], preview: [] } };

test("the computer says what a capture shows, and flags what must stay held whatever the owner asked", () => {
  const rows: Array<[string, Partial<ShownInput>, Partial<ShownOnScreen>]> = [
    ["Settings alone on the agent screen", {}, { screen: "agent", whole: true, app: "gnome-control-center", appId: "org.gnome.Settings", window: "Settings", browser: false, others: [], flagged: null }],
    ["a zoom is part of the screen", { whole: false }, { whole: false, flagged: null }],
    ["another app's window shows too", { apps: [base.apps![0]!, app("Files", [{ title: "Home" }]), app("Text Editor", [{ title: "notes" }], null), app("Mail", [{ title: "Inbox", iconified: true }])] }, { others: ["Files", "Text Editor"], flagged: null }],
    ["the desktop's own shell is not an app on it", { apps: [base.apps![0]!, app("gnome-shell", [{ title: "" }])] }, { others: [] }],
    ["sensitive apps are named with their kind", { apps: [base.apps![0]!, app("Terminal", [{ title: "bash" }], "org.gnome.Ptyxis")] }, { sensitive: [{ name: "gnome-control-center", category: "system_settings" }, { name: "Terminal", category: "terminal" }], flagged: null }],
    ["a saved secret's value in its text", { text: ["Token: s3cret-value-1234"], secrets: ["s3cret-value-1234"] }, { flagged: "It shows text that looks like a saved secret or a key." }],
    ["a key's shape in its window title", { front: { ...settings, window: "ghp_abcdefghijklmnopqrstuvwxyz0123 - notes" } }, { flagged: "It shows text that looks like a saved secret or a key." }],
    ["a password manager shows", { apps: [base.apps![0]!, app("KeePassXC", [{ title: "Passwords" }])] }, { flagged: "It shows KeePassXC, a password manager." }],
    ["a banking app in front", { front: { name: "Electrum", id: null, window: "Wallet" }, apps: [app("Electrum", [{ title: "Wallet" }])] }, { flagged: "It shows Electrum, a banking or wallet app." }],
    ["a page of a site the owner never captures", { front: { name: "Firefox", id: "firefox", window: "Inbox - Mail" }, apps: [app("Firefox", [{ title: "Inbox - Mail" }])], documents: [{ app: "Firefox", url: "https://mail.example.com/inbox", window: "Inbox - Mail", active: true }], sites: { never: ["mail.example.com"], preview: [] } }, { browser: true, flagged: "It shows a page of mail.example.com, a site you never capture or preview first." }],
    ["a browser whose page cannot be read, while the owner keeps site rules", { front: { name: "Firefox", id: "firefox", window: "Something" }, apps: [app("Firefox", [{ title: "Something" }])], sites: { never: [], preview: ["bank.example"] } }, { flagged: "A browser shows a page that cannot be checked against the sites you never capture or preview first." }],
    ["a browser without site rules is fine", { front: { name: "Firefox", id: "firefox", window: "Docs" }, apps: [app("Firefox", [{ title: "Docs" }])] }, { browser: true, flagged: null }],
    ["the owner used the computer while it recorded", { takenOver: true }, { flagged: "Your owner used the computer while it recorded." }],
    ["nothing in front could be read", { front: null }, { flagged: "What it shows could not be read, so it cannot be checked." }],
    ["the windows could not be listed", { apps: null }, { flagged: "The windows on the screen could not be listed, so it cannot be checked." }],
  ];
  for (const [name, over, expected] of rows) {
    const shown = shownOnScreen({ ...base, ...over });
    for (const [key, value] of Object.entries(expected)) assert.deepEqual(shown[key as keyof ShownOnScreen], value, `${name}: ${key}`);
  }
});

test("the server releases a desktop capture only when the owner's own message this turn asked for exactly it", () => {
  const owner = (over: Partial<ShownInput> = {}) => shownOnScreen({ ...base, screen: "owner", front: { name: "Firefox", id: "firefox", window: "Docs" }, apps: [app("Firefox", [{ title: "Docs" }])], ...over });
  const agentSettings = shownOnScreen(base);
  const agentEditor = shownOnScreen({ ...base, front: { name: "Text Editor", id: "org.gnome.TextEditor", window: "notes" }, apps: [app("Text Editor", [{ title: "notes" }], "org.gnome.TextEditor")] });
  const rows: Array<[string, string | undefined, "screenshot" | "video", ShownOnScreen, boolean, RegExp]> = [
    ["the owner asked for a screenshot of their screen", "Send me a screenshot of my screen", "screenshot", owner(), true, /screen/],
    ["their whole screen, in other words", "can you grab a picture of what's on my screen?", "screenshot", owner(), true, /screen/],
    ["the app they named, on the agent screen", "Open the About page of the system Settings on my computer, tell me the exact OS version it shows, and send me a screenshot of that page.", "screenshot", agentSettings, true, /Settings/],
    ["a zoom of the app they named", "Screenshot the Settings window for me", "screenshot", shownOnScreen({ ...base, whole: false }), true, /Settings/],
    ["they asked for Settings, the capture is of another window", "Send me a screenshot of Settings", "screenshot", owner({ front: { name: "Files", id: "org.gnome.Nautilus", window: "Home" }, apps: [app("Files", [{ title: "Home" }])] }), false, /did not ask for .*Files/],
    ["they named the app, but other windows show too", "Send me a screenshot of Settings", "screenshot", shownOnScreen({ ...base, screen: "owner", apps: [base.apps![0]!, app("Mail", [{ title: "Inbox" }])] }), false, /Mail/],
    ["they asked in an earlier turn (this turn has no message of theirs)", "", "screenshot", owner(), false, /this turn's own message/],
    ["a message from someone else, or a helper (no owner's message)", undefined, "screenshot", owner(), false, /this turn's own message/],
    ["they asked for a recording, the capture is a screenshot", "Record a video of my screen", "screenshot", owner(), false, /recording, not a screenshot/],
    ["they asked for a screenshot, the capture is a recording", "Take a screenshot of my screen", "video", owner(), false, /screenshot, not a recording/],
    ["a recording of their screen they asked for", "Record my screen for about 10 seconds and send me the video", "video", owner(), true, /screen/],
    ["they said not to", "Check the version but don't send me a screenshot of my screen", "screenshot", owner(), false, /did not ask for a screenshot/],
    ["no capture asked for at all", "What OS version is on my computer?", "screenshot", agentSettings, false, /did not ask for a screenshot/],
    ["their screen, but the capture is of the agent's private screen", "Send me a screenshot of my screen", "screenshot", agentSettings, false, /did not ask for .*Settings/],
    ["the agent's screen, asked for by them", "Show me a screenshot of your screen", "screenshot", agentEditor, true, /your screen/],
    ["the agent's screen, with system settings they did not name on it", "Show me a screenshot of your screen", "screenshot", agentSettings, false, /system settings, which their message did not name/],
    ["their screen, with a terminal they did not name on it", "Screenshot my screen please", "screenshot", owner({ apps: [app("Firefox", [{ title: "Docs" }]), app("Terminal", [{ title: "bash" }], "org.gnome.Ptyxis")] }), false, /Terminal, a terminal/],
    ["their screen, with the terminal they named", "Screenshot my screen with the terminal open", "screenshot", owner({ apps: [app("Firefox", [{ title: "Docs" }]), app("Terminal", [{ title: "bash" }], "org.gnome.Ptyxis")] }), true, /screen/],
    ["a saved secret on it, though they asked", "Send me a screenshot of my screen", "screenshot", owner({ text: ["key s3cret-value-1234"], secrets: ["s3cret-value-1234"] }), false, /saved secret or a key/],
    ["a page they never capture, though they asked", "Send me a screenshot of my screen", "screenshot", owner({ documents: [{ app: "Firefox", url: "https://bank.example/accounts", window: "Docs", active: true }], sites: { never: ["bank.example"], preview: [] } }), false, /never capture/],
    ["a password manager on it, though they named it", "Send me a screenshot of KeePassXC", "screenshot", shownOnScreen({ ...base, screen: "owner", front: { name: "KeePassXC", id: null, window: "Passwords" }, apps: [app("KeePassXC", [{ title: "Passwords" }])] }), false, /password manager/],
    ["a page's title is never the app they named", "Send me a screenshot of Settings", "screenshot", owner({ front: { name: "Firefox", id: "firefox", window: "Settings" }, apps: [app("Firefox", [{ title: "Settings" }])] }), false, /did not ask for .*Firefox/],
  ];
  for (const [name, message, kind, shown, release, why] of rows) {
    const decision = ownerAskedFor(message, { kind, shown });
    assert.equal(decision.release, release, `${name}: ${decision.why}`);
    assert.match(decision.why, why, name);
  }
});
