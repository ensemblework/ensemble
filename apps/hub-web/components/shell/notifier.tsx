"use client";

import { browserTimeZone, canonicalTimeZone } from "@/lib/time-zones";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { api } from "@/lib/api";
import { useSpaceAccess } from "@/lib/access";
import { safeDate } from "@/lib/safe-date";
import { notify, setNotifyConfig } from "@/lib/notify";
import { accentWriteIsFresh, publishAppearance, readAppearance } from "@/lib/prefs";

/** Fires reminder notifications while an Ensemble tab is open (docs/02 §14). */
export function Notifier() {
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const client = useQueryClient();
  // Reminders are the space owner's own: none to fire in a space shared with you.
  const access = useSpaceAccess();
  const reminders = useQuery({ queryKey: ["reminders"], queryFn: api.reminders, refetchInterval: 60_000, enabled: access.ready && !access.guest });
  const shown = useRef(new Set<string>());

  // Days, due dates, weeks and reminders follow this computer's time zone: the account's zone is kept in step with it.
  // A browser that only says UTC (a privacy mode, a remote desktop) leaves the saved zone alone.
  const detectedZone = useRef<string | null>(null);
  const syncZone = (saved: string) => {
    const zone = browserTimeZone();
    if (!zone) return;
    if (zone === canonicalTimeZone(saved) || detectedZone.current === zone) return;
    detectedZone.current = zone;
    // Today, the recap and every due label were read in the old zone: read them again.
    void api.saveSettings({ timezone: zone, timezoneMode: "auto" }).then(() => client.invalidateQueries()).catch(() => { detectedZone.current = null; });
  };
  useEffect(() => {
    const value = settings.data?.settings;
    if (value) syncZone(value.timezone);
  }, [settings.data]);
  // A tab left open while the computer changed zones, or after another device saved its own: check again on return.
  // The refetch can return the same settings object, so compare here rather than waiting for settings.data to change.
  useEffect(() => {
    const again = () => {
      if (document.visibilityState !== "visible") return;
      detectedZone.current = null;
      void settings.refetch().then((result) => {
        const value = result.data?.settings;
        if (value) syncZone(value.timezone);
      });
    };
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [settings.refetch]);

  useEffect(() => {
    const value = settings.data?.settings;
    if (!value) return;
    setNotifyConfig({ enabled: value.desktopReminders, quiet: value.quietHours });
    if (accentWriteIsFresh()) return;
    const server = value.appearance;
    const local = readAppearance();
    const custom = server.accentCustom ?? null;
    const differs = (local.accent ?? "indigo") !== server.accent || (local.accentCustom ?? null) !== custom || local.colorTheme !== server.colorTheme || local.sidebarAutoCollapse !== server.sidebarAutoCollapse || local.pagesPanelSide !== server.pagesPanelSide;
    if (!differs) return;
    // The save is debounced; navigation must not restore a stale accent or color theme.
    const writtenAt = (local as { accentAt?: number }).accentAt ?? 0;
    if (writtenAt && Date.now() - writtenAt < 8000) return;
    publishAppearance({ ...local, colorTheme: server.colorTheme, accent: server.accent, accentCustom: custom, sidebarAutoCollapse: server.sidebarAutoCollapse, pagesPanelSide: server.pagesPanelSide });
  }, [settings.data]);

  useEffect(() => {
    const check = async () => {
      const now = new Date();
      for (const reminder of reminders.data?.reminders ?? []) {
        const due = safeDate(`${reminder.dueDate}T${reminder.dueTime ?? "09:00"}:00`);
        if (!due) continue;
        const key = `${reminder.id}:${reminder.dueDate}:${reminder.dueTime ?? ""}`;
        if (due <= now && now.getTime() - due.getTime() < 6 * 3_600_000 && !shown.current.has(key)) {
          if (await notify("Reminder", reminder.title, { tag: key, href: "/today" })) shown.current.add(key);
        }
      }
    };
    check();
    const timer = window.setInterval(check, 30_000);
    return () => window.clearInterval(timer);
  }, [reminders.data]);

  return null;
}
