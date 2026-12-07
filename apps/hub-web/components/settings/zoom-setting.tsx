"use client";

/**
 * Settings › Appearance › Zoom: the desktop app's window zoom (lib/app-zoom.ts), shown only in an app that can zoom.
 * The buttons ask for a step; the app picks the level and the label shows what it says.
 */
import { Minus, Plus, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { appZoomSupported, changeAppZoom, useAppZoom, zoomModifier, ZOOM_DEFAULT, ZOOM_MAX, ZOOM_MIN, type ZoomChange } from "@/lib/app-zoom";
import { appPlatform } from "@/lib/native-app";
import { SectionCard, SettingRow } from "../ui";

export function ZoomSetting() {
  const [supported, setSupported] = useState(false);
  const [platform, setPlatform] = useState<string | null>(null);
  const level = useAppZoom();
  useEffect(() => {
    if (!appZoomSupported()) return;
    setSupported(true);
    setPlatform(appPlatform());
    void changeAppZoom("current");
  }, []);
  if (!supported) return null;
  const step = (change: ZoomChange) => void changeAppZoom(change);
  const mod = zoomModifier(platform);
  return (
    <SectionCard title="Window">
      <SettingRow title="Zoom" description={`Everything in this window, from ${ZOOM_MIN}% to ${ZOOM_MAX}%. ${mod} + and ${mod} − work anywhere; ${mod} 0 resets.`}>
        <div className="flex items-center gap-1.5" role="group" aria-label="Zoom">
          <button type="button" className="icon-btn" aria-label="Zoom out" disabled={level !== null && level <= ZOOM_MIN} onClick={() => step("out")}>
            <Minus size={15} aria-hidden />
          </button>
          <span className="w-12 text-center text-[13px] font-medium tabular-nums" aria-live="polite">{level === null ? "…" : `${level}%`}</span>
          <button type="button" className="icon-btn" aria-label="Zoom in" disabled={level !== null && level >= ZOOM_MAX} onClick={() => step("in")}>
            <Plus size={15} aria-hidden />
          </button>
          <button type="button" className="btn ml-1 min-h-8" disabled={level === ZOOM_DEFAULT} onClick={() => step("reset")}>
            <RotateCcw size={13} aria-hidden /> Reset
          </button>
        </div>
      </SettingRow>
    </SectionCard>
  );
}
