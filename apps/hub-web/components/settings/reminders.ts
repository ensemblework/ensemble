import { desktopShell } from "@/lib/desktop-param";

let nativeState: NotificationState = "default";

/**
 * The desktop app asks the system once. Its plugin only says "granted" or not, so after that one ask a
 * "not granted" is a refusal: shown as Blocked, never asked again.
 */
const ASKED_KEY = "ensemble.notifications.asked";
function askedBefore(): boolean {
  try { return window.localStorage.getItem(ASKED_KEY) === "1"; } catch { return true; }
}
function markAsked(): void {
  try { window.localStorage.setItem(ASKED_KEY, "1"); } catch {}
}

export type NotificationState = NotificationPermission | "unsupported";

export function readNotificationState(): NotificationState {
  return desktopShell() ? nativeState : typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

/** One line on whether this device shows desktop notifications, and how to change it. The bell keeps them all either way. */
export function notificationNote(state: NotificationState): string {
  if (desktopShell()) {
    if (state === "unsupported") return "This app can't show native notifications. They stay in the bell.";
    if (state === "granted") return "Shown by your system while Ensemble runs.";
    if (state === "denied") return "Blocked in your system's notification settings. They stay in the bell.";
    return "Allow them once to see them outside Ensemble.";
  }
  switch (state) {
    case "granted":
      return "Shown by this browser while an Ensemble tab is open.";
    case "default":
      return "Allow them once to see them outside this tab.";
    case "denied":
      return "Blocked in this site's browser settings. They stay in the bell.";
    case "unsupported":
      return "This browser can't show them. They stay in the bell.";
  }
}

/**
 * Asks the browser or the system once, only when it has not answered yet: after a "denied" nothing asks
 * again. Resolves to the permission after asking.
 */
export async function askNotificationPermission(): Promise<NotificationState> {
  const state = await refreshNotificationPermission();
  if (state !== "default") return state;
  if (desktopShell()) {
    markAsked();
    try { nativeState = await (await import("@tauri-apps/plugin-notification")).requestPermission(); } catch { nativeState = "denied"; }
    return nativeState;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return readNotificationState();
  }
}

export async function refreshNotificationPermission(): Promise<NotificationState> {
  if (!desktopShell()) return readNotificationState();
  try { nativeState = await (await import("@tauri-apps/plugin-notification")).isPermissionGranted() ? "granted" : askedBefore() ? "denied" : "default"; }
  catch { nativeState = "unsupported"; }
  return nativeState;
}

export async function showNotification(title: string, body: string, options: NotificationOptions = {}): Promise<boolean> {
  if (await refreshNotificationPermission() !== "granted") return false;
  if (desktopShell()) {
    try { (await import("@tauri-apps/plugin-notification")).sendNotification({ title, body }); return true; } catch { return false; }
  }
  const notification = new Notification(title, { body, ...options });
  return Boolean(notification);
}
