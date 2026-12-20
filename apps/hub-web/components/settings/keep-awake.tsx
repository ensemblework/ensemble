"use client";

/**
 * Settings › Account › Keep awake (docs/DESKTOP.md §12): this computer stays awake while Ensemble's runs are active.
 * Only in the desktop app, which passes each change to this computer's runtime; the settings are the computer's
 * own, shared with the CLI (`ensemble awake`), never the account's.
 */
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AwakeSettingsPatch, AwakeStatus } from "@ensemble/shared-types/awake";
import { AWAKE_MAX_HOURS } from "@ensemble/shared-types/awake";
import { SectionCard, SettingRow, Toggle } from "@/components/ui";
import { useToast } from "@/components/toast";
import { appAwake, appAwakeSupported } from "@/lib/app-awake";
import { NumberField } from "./number-field";
import { scrollSettingIntoView } from "./navigation";

export function KeepAwakeSection() {
  const [supported, setSupported] = useState(false);
  useEffect(() => setSupported(appAwakeSupported()), []);
  if (!supported) return null;
  return <KeepAwakeSettings />;
}

const KEY = ["app-awake"];
function Info() {
  return (
  <>
    While Ensemble&apos;s runs are active on this computer (agent runs, and chat turns it answers), it does not sleep, with the lid open or closed. Two minutes after the
    last run finishes, your computer&apos;s own sleep settings apply again. The hold also ends on battery below 20%, when the computer runs too hot, and after the longest
    hold. These settings belong to this computer and are shared with <code>ensemble awake</code> in the terminal.
  </>
  );
}

export function KeepAwakeSettings({ load = appAwake.status, save = appAwake.save, setup = appAwake.setup }: { load?: () => Promise<AwakeStatus>; save?: (patch: AwakeSettingsPatch) => Promise<AwakeStatus>; setup?: () => Promise<AwakeStatus> } = {}) {
  const client = useQueryClient();
  const toast = useToast();
  const query = useQuery({ queryKey: KEY, queryFn: load, refetchInterval: 5000 });
  const status = query.data;
  const settings = status?.settings;
  const [hours, setHours] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const card = window.location.hash === "#keep-awake" ? document.getElementById("keep-awake") : null;
    if (card) scrollSettingIntoView(card.closest<HTMLElement>("[data-settings-main]"), card, "start");
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  const fail = (error: unknown) => toast((error as Error).message, { tone: "error" });
  const change = useMutation({
    mutationFn: save,
    onSuccess: (next) => client.setQueryData(KEY, next),
    onError: fail,
  });
  const allow = useMutation({
    mutationFn: setup,
    onSuccess: (next) => client.setQueryData(KEY, next),
    onError: fail,
  });
  const on = Boolean(settings?.enabled);
  const busy = !status || change.isPending;
  const holding = status?.state === "holding" || status?.state === "grace";
  const line = query.isError ? (query.error as Error).message : (status?.summary ?? "Checking…");
  return (
    <SectionCard
      title="Keep awake"
      info={<Info />}
      description={
        <span className="flex items-center gap-2" data-testid="awake-status">
          <span className={holding ? "h-2 w-2 shrink-0 rounded-full bg-accent" : "h-2 w-2 shrink-0 rounded-full bg-faint"} aria-hidden />
          <span className="min-w-0">{line}</span>
        </span>
      }
    >
      <div className="divide-y divide-[var(--line)]">
        <SettingRow title="Keep awake while Ensemble works" description="Only while Ensemble's runs are active on this computer.">
          <Toggle checked={on} disabled={busy} label="Keep awake while Ensemble works" onChange={(enabled) => change.mutate({ enabled })} />
        </SettingRow>
        <SettingRow title="Also when the lid closes" description="Off: closing the lid always sleeps.">
          <Toggle checked={Boolean(settings?.lid)} disabled={busy || !on} label="Also when the lid closes" onChange={(lid) => change.mutate({ lid })} />
        </SettingRow>
        {on && settings?.lid && status?.lid.needsSetup ? (
          <SettingRow
            title="Allow lid close on this Mac"
            description="macOS asks for your administrator password once."
            info={
              <>
                Ensemble may then run exactly <code>pmset -a disablesleep 1</code> and <code>pmset -a disablesleep 0</code> as administrator, nothing else, and only while its
                runs are active. To undo it, run <code>sudo rm /etc/sudoers.d/ensemble-awake</code> in Terminal.
              </>
            }
          >
            <button type="button" className="btn w-32" disabled={allow.isPending} onClick={() => allow.mutate()}>
              {allow.isPending ? "Waiting…" : "Allow"}
            </button>
          </SettingRow>
        ) : null}
        <SettingRow title="Mute when the lid closes" description="Sound comes back when you open it. Never at a desk with another display.">
          <Toggle checked={Boolean(settings?.mute)} disabled={busy || !on || !settings?.lid} label="Mute when the lid closes" onChange={(mute) => change.mutate({ mute })} />
        </SettingRow>
        <SettingRow title="Longest hold" description="After this, sleep is allowed until the runs finish.">
          <NumberField
            label="Longest hold"
            min={AWAKE_MAX_HOURS.min}
            max={AWAKE_MAX_HOURS.max}
            unit="hours"
            disabled={busy || !on}
            value={hours ?? settings?.maxHours ?? 2}
            onChange={(value) => {
              setHours(value);
              clearTimeout(timer.current);
              timer.current = setTimeout(() => change.mutate({ maxHours: value }, { onSettled: () => setHours(null) }), 600);
            }}
          />
        </SettingRow>
      </div>
    </SectionCard>
  );
}
