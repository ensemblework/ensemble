import { desktopShell } from "./desktop-param";
import { askNotificationPermission, refreshNotificationPermission, showNotification } from "@/components/settings/reminders";

const ASKED_KEY = "ensemble.notifications.asked";
const askedBefore = (): boolean => {
  try { return window.localStorage.getItem(ASKED_KEY) === "1"; } catch { return true; }
};
const markAsked = (): void => {
  try { window.localStorage.setItem(ASKED_KEY, "1"); } catch {}
};

/**
 * Desktop notifications: shown wherever the browser or the desktop app allows them, held during quiet
 * hours. On the web nothing asks here: Settings › Notifications asks once, from the person's click.
 * The Notifier component keeps `config` current; anything can call notify().
 */
type Config = { quiet: { enabled: boolean; from: string; until: string } };

let config: Config = { quiet: { enabled: true, from: "19:00", until: "08:00" } };

export function setNotifyConfig(next: Config): void {
  config = next;
}

const minutes = (value: string): number => {
  const [h, m] = value.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

export function inQuietHours(now = new Date()): boolean {
  if (!config.quiet.enabled) return false;
  const current = now.getHours() * 60 + now.getMinutes();
  const from = minutes(config.quiet.from);
  const until = minutes(config.quiet.until);
  return from <= until ? current >= from && current < until : current >= from || current < until;
}

export async function notify(title: string, body: string, options: { urgent?: boolean; tag?: string; href?: string } = {}): Promise<boolean> {
  if (!options.urgent && inQuietHours()) return false;
  if (desktopShell()) {
    // The desktop app delivers natively: the system asks once, the first time there is something to show.
    if ((await refreshNotificationPermission()) === "default" && !askedBefore()) {
      markAsked();
      await askNotificationPermission();
    }
    return showNotification(title, body);
  }
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return false;
  const note = new Notification(title, {
    body,
    tag: options.tag,
    icon: "/icon-192.png",
    badge: "/icon-maskable-192.png",
  });
  if (options.href) {
    note.onclick = () => {
      window.focus();
      window.location.href = options.href!;
    };
  }
  return true;
}

const SOURCE: Record<string, string> = { cursor: "Cursor", claude: "Claude Code", copilot: "VS Code Copilot", codex: "Codex" };

/** An agent in another app is blocked on you. Urgent: it ignores quiet hours, because the tool call is waiting. */
export function notifyDecision(title: string, source: string): void {
  notify(`${SOURCE[source] ?? "An agent"} needs you`, title, { urgent: true, tag: `decision:${title}`, href: "/needs-me" });
}
