"use client";

import dynamic from "next/dynamic";
import type { Settings } from "@ensemble/shared-types";
import { FeaturesSection } from "@/components/features/section";
import { AboutSection } from "./about";
import { AccountSection } from "./account";
import { AvatarPicker } from "./avatar-picker";
import { DrawingToolsRow } from "@/components/drawing-tools";
import { SectionCard } from "@/components/ui";
import { useOpenModuleState } from "@/lib/module-flag";
import { useSpaceAccess } from "@/lib/access";

// sections.tsx carries every other tab's sections too; keep it out of the first paint.
const IdentitySection = dynamic(() => import("./sections").then((mod) => mod.IdentitySection), { ssr: false });
const RemoteMacSection = dynamic(() => import("./remote-mac").then((mod) => mod.RemoteMacSection), { ssr: false });
const KeepAwakeSection = dynamic(() => import("./keep-awake").then((mod) => mod.KeepAwakeSection), { ssr: false });

type Plain = Record<string, unknown>;

export function AccountTab({ settings, patch }: { settings: Settings; patch: (value: Plain) => void }) {
  // Which features a space has is its owner's choice.
  const guest = useSpaceAccess().guest;
  // Pen and drawing tools are this device's own choice (lib/drawing-tools.ts), shown wherever the space has drawings.
  const drawings = useOpenModuleState("drawings") === true;
  return (
    <>
      <div id="account" className="scroll-mt-6"><AccountSection /></div>
      <div id="avatar" className="scroll-mt-6"><AvatarPicker /></div>
      <div id="you" className="scroll-mt-6"><IdentitySection settings={settings} patch={patch} /></div>
      {guest ? null : <div id="features" className="scroll-mt-6"><FeaturesSection /></div>}
      {drawings ? (
        <div id="this-device" className="scroll-mt-6">
          <SectionCard title="This device" info="Saved on this device only, not for your account: each device keeps its own choice.">
            <div className="divide-y divide-[var(--line)]">
              <DrawingToolsRow />
            </div>
          </SectionCard>
        </div>
      ) : null}
      <div id="this-mac" className="scroll-mt-6 empty:hidden"><RemoteMacSection /></div>
      <div id="keep-awake" className="scroll-mt-6 empty:hidden"><KeepAwakeSection /></div>
      <div id="about" className="scroll-mt-6"><AboutSection /></div>
    </>
  );
}
