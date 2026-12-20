"use client";

import { useCallback, useMemo } from "react";
import { PenLine, PenOff } from "lucide-react";
import { setDeviceDrawingTools, useDeviceDrawingTools } from "@/lib/drawing-tools";
import { useOpenModuleState } from "@/lib/module-flag";
import { useToast } from "./toast";
import { MenuItem, SettingRow, Toggle } from "./ui";
import type { InkToolRowProps } from "./ink/tool-row";

/** What a host adds to the ink tool row (`InkToolRowProps`): its "Hide drawing tools on this device", its own menu items. */
export type InkRowExtras = Pick<InkToolRowProps, "onHideOnDevice" | "menuExtra">;

/** The tool row's one-click hide, for every host that shows the row. */
export function useInkRowHide(): InkRowExtras {
  const hide = useHideDrawingTools();
  return useMemo(() => ({ onHideOnDevice: hide }), [hide]);
}

/**
 * Hides pen and drawing tools on this device at once, with a toast whose Undo shows them again. For the ink tool
 * row's one-click hide and the page menus.
 */
export function useHideDrawingTools(): () => void {
  const toast = useToast();
  return useCallback(() => {
    setDeviceDrawingTools(false);
    toast("Drawing tools hidden on this device. Turn them on again in Settings › Account.", {
      action: { label: "Undo", run: () => setDeviceDrawingTools(true) },
    });
  }, [toast]);
}

/**
 * Settings › Account › This device. Shown whenever the space has drawings, whatever the switch, so it can be
 * turned back on after the Handwriting tab and every Draw button are gone. Saved on this device only
 * (lib/drawing-tools.ts), never in the account's settings.
 */
export function DrawingToolsRow() {
  const on = useDeviceDrawingTools();
  return (
    <SettingRow
      title="Pen and drawing tools on this device"
      description="Turns on draw buttons, pen writing, Annotate and writing spaces here."
      info="Your other devices keep their own choice. Ink made on them still shows here and its pages keep working, and the assistant can still write or draw like you."
    >
      <Toggle label="Pen and drawing tools on this device" checked={on} onChange={setDeviceDrawingTools} />
    </SettingRow>
  );
}

/**
 * A page menu's item: hide drawing tools on this device, or show them again. Nothing while the space has no
 * drawings. `plain` matches a menu of text-only items (the page's ••• menu).
 */
export function DrawingToolsMenuItem({ close, plain = false }: { close: () => void; plain?: boolean }) {
  const drawings = useOpenModuleState("drawings") === true;
  const on = useDeviceDrawingTools();
  const hide = useHideDrawingTools();
  if (!drawings) return null;
  const label = on ? "Hide drawing tools on this device" : "Show drawing tools on this device";
  const run = () => {
    close();
    if (on) hide();
    else setDeviceDrawingTools(true);
  };
  if (plain) {
    return (
      <button type="button" className="menu-item w-full text-left" onClick={run}>
        {label}
      </button>
    );
  }
  const Icon = on ? PenOff : PenLine;
  return (
    <MenuItem onClick={run}>
      <Icon size={13} aria-hidden />
      {label}
    </MenuItem>
  );
}
