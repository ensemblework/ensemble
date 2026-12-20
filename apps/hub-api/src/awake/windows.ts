import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { join } from "node:path";
import type { AwakePlatform, Battery, Journal, LidState, MutedOutput } from "./platform.js";
import { run } from "./exec.js";

/** The power plan's lid action: 0 do nothing, 1 sleep, 2 hibernate, 3 shut down. */
export type LidAction = 0 | 1 | 2 | 3;

export function parseActiveScheme(output: string): string | null {
  return /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(output)?.[1]?.toLowerCase() ?? null;
}

/**
 * `powercfg /qh <scheme> SUB_BUTTONS LIDACTION` (`/qh` also lists the setting where Windows hides it, on a computer
 * without a lid): its last two hex values are the AC and the battery setting (labels are translated, the order is not).
 */
export function parseLidAction(output: string): { ac: number; dc: number } | null {
  const values = [...output.matchAll(/0x([0-9a-f]{1,8})\s*$/gim)].map((match) => Number.parseInt(match[1]!, 16));
  if (values.length < 2) return null;
  const [ac, dc] = values.slice(-2) as [number, number];
  return ac >= 0 && ac <= 3 && dc >= 0 && dc <= 3 ? { ac, dc } : null;
}

export function lidActionArgs(scheme: string, values: { ac: number; dc: number }): string[][] {
  return [
    ["/setacvalueindex", scheme, "SUB_BUTTONS", "LIDACTION", String(values.ac)],
    ["/setdcvalueindex", scheme, "SUB_BUTTONS", "LIDACTION", String(values.dc)],
    ["/setactive", "SCHEME_CURRENT"],
  ];
}

/** Where a per-user program starts at sign-in, with no administrator rights. */
export const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";

/** The sign-in entry that runs the guard: it restores the lid action and sound if Ensemble stopped holding them. */
export function guardRunValue(script: string): string {
  return `powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "${script}" -Guard`;
}

/**
 * The helper. `-Hold` asks Windows to stay awake (SetThreadExecutionState) for as long as it runs, reports the
 * lid, answers for battery, heat, displays and sound, and when the runtime that started it is gone, or its lease
 * lapses, undoes what `journal.json` records before it exits. `-Restore` undoes it now; `-Guard` only when
 * the lease has lapsed.
 */
export const WINDOWS_HELPER = String.raw`param([switch]$Hold, [switch]$Restore, [switch]$Guard, [int]$Parent = 0, [string]$Data = "")
$ErrorActionPreference = "Stop"
if (-not $Data) { $Data = $PSScriptRoot }
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace EnsembleAwake {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class DeviceEnumerator { }
  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
    int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
  }
  [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection { int GetCount(out int count); int Item(int index, out IMMDevice device); }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    int Activate(ref Guid iid, int context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object endpoint);
    int OpenPropertyStore(int access, out IntPtr store);
    int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
    int GetState(out int state);
  }
  [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioEndpointVolume {
    int RegisterControlChangeNotify(IntPtr notify);
    int UnregisterControlChangeNotify(IntPtr notify);
    int GetChannelCount(out int count);
    int SetMasterVolumeLevel(float level, ref Guid context);
    int SetMasterVolumeLevelScalar(float level, ref Guid context);
    int GetMasterVolumeLevel(out float level);
    int GetMasterVolumeLevelScalar(out float level);
    int SetChannelVolumeLevel(uint channel, float level, ref Guid context);
    int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid context);
    int GetChannelVolumeLevel(uint channel, out float level);
    int GetChannelVolumeLevelScalar(uint channel, out float level);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
    int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
  }

  public static class Audio {
    static Guid VolumeId = new Guid("5CDF2C82-841E-4546-9722-0CF74078229A");
    static IAudioEndpointVolume Volume(IMMDevice device) {
      object endpoint;
      Marshal.ThrowExceptionForHR(device.Activate(ref VolumeId, 23, IntPtr.Zero, out endpoint));
      return (IAudioEndpointVolume)endpoint;
    }
    /** The ids of the active outputs whose sound is on. */
    public static List<string> Unmuted() {
      var found = new List<string>();
      var enumerator = (IMMDeviceEnumerator)new DeviceEnumerator();
      IMMDeviceCollection devices;
      Marshal.ThrowExceptionForHR(enumerator.EnumAudioEndpoints(0, 1, out devices));
      int count; devices.GetCount(out count);
      for (int i = 0; i < count; i++) {
        try {
          IMMDevice device; devices.Item(i, out device);
          string id; device.GetId(out id);
          var volume = Volume(device);
          bool on; volume.GetMute(out on);
          if (!on) found.Add(id);
        } catch { }
      }
      return found;
    }
    public static bool Set(string id, bool mute) {
      try {
        var enumerator = (IMMDeviceEnumerator)new DeviceEnumerator();
        IMMDevice device;
        if (enumerator.GetDevice(id, out device) != 0) return false;
        Guid context = Guid.Empty;
        return Volume(device).SetMute(mute, ref context) == 0;
      } catch { return false; }
    }
    public static bool Unmute(string id) {
      try {
        var enumerator = (IMMDeviceEnumerator)new DeviceEnumerator();
        IMMDevice device;
        if (enumerator.GetDevice(id, out device) != 0) return false;
        var volume = Volume(device);
        bool on; volume.GetMute(out on);
        Guid context = Guid.Empty;
        return !on || volume.SetMute(false, ref context) == 0;
      } catch { return false; }
    }
  }

  public static class Power {
    [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct Reason { public uint Version; public uint Flags; [MarshalAs(UnmanagedType.LPWStr)] public string Text; }
    [DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr PowerCreateRequest(ref Reason reason);
    [DllImport("kernel32.dll", SetLastError = true)] public static extern bool PowerSetRequest(IntPtr request, int type);
    [DllImport("kernel32.dll", SetLastError = true)] public static extern bool PowerClearRequest(IntPtr request, int type);
    /** A system-required power request with Ensemble's reason, which powercfg /requests lists; it ends with this process. */
    public static IntPtr Request() {
      var reason = new Reason { Version = 0, Flags = 1, Text = "Ensemble's work is running on this computer" };
      var request = PowerCreateRequest(ref reason);
      if (request != IntPtr.Zero && request != new IntPtr(-1)) PowerSetRequest(request, 1);
      return request;
    }
    [DllImport("powrprof.dll", SetLastError = true)] public static extern bool SetSuspendState(bool hibernate, bool force, bool wakeupEventsDisabled);
    [StructLayout(LayoutKind.Sequential)] public struct Status { public byte ACLineStatus; public byte BatteryFlag; public byte BatteryLifePercent; public byte SystemStatusFlag; public int BatteryLifeTime; public int BatteryFullLifeTime; }
    [DllImport("kernel32.dll")] static extern bool GetSystemPowerStatus(out Status status);
    public static string Battery() {
      Status status;
      if (!GetSystemPowerStatus(out status)) return "{\"percent\":null,\"onBattery\":null}";
      string percent = (status.BatteryFlag == 128 || status.BatteryLifePercent > 100) ? "null" : status.BatteryLifePercent.ToString();
      string onBattery = status.ACLineStatus == 0 ? "true" : status.ACLineStatus == 1 ? "false" : "null";
      return "{\"percent\":" + percent + ",\"onBattery\":" + onBattery + "}";
    }
    /** Any ACPI thermal zone at 90 °C or more; null when Windows reports none. */
    public static string Hot() {
      try {
        if (!PerformanceCounterCategory.Exists("Thermal Zone Information")) return "null";
        var category = new PerformanceCounterCategory("Thermal Zone Information");
        bool any = false, hot = false;
        foreach (var name in category.GetInstanceNames()) {
          using (var counter = new PerformanceCounter("Thermal Zone Information", "Temperature", name, true)) {
            float kelvin = counter.NextValue();
            if (kelvin < 274 || kelvin > 423) continue;
            any = true;
            if (kelvin >= 363.15f) hot = true;
          }
        }
        return any ? (hot ? "true" : "false") : "null";
      } catch { return "null"; }
    }
  }

  public static class Displays {
    [StructLayout(LayoutKind.Sequential)] struct Luid { public uint Low; public int High; }
    [StructLayout(LayoutKind.Sequential)] struct Source { public Luid Adapter; public uint Id; public uint ModeIndex; public uint Flags; }
    [StructLayout(LayoutKind.Sequential)] struct Target { public Luid Adapter; public uint Id; public uint ModeIndex; public uint Technology; public uint Rotation; public uint Scaling; public uint RefreshNum; public uint RefreshDen; public uint ScanLine; public int Available; public uint Flags; }
    [StructLayout(LayoutKind.Sequential)] struct Path { public Source Source; public Target Target; public uint Flags; }
    [StructLayout(LayoutKind.Sequential, Size = 64)] struct Mode { public uint Type; }
    [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags, out uint paths, out uint modes);
    [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint pathCount, [Out] Path[] paths, ref uint modeCount, [Out] Mode[] modes, IntPtr topology);
    /** Another display than the computer's own is on: a closed lid at a desk. Null when Windows does not say. */
    public static string Docked() {
      try {
        uint pathCount, modeCount;
        if (GetDisplayConfigBufferSizes(2, out pathCount, out modeCount) != 0) return "null";
        var paths = new Path[pathCount]; var modes = new Mode[modeCount];
        if (QueryDisplayConfig(2, ref pathCount, paths, ref modeCount, modes, IntPtr.Zero) != 0) return "null";
        for (int i = 0; i < pathCount; i++) {
          uint tech = paths[i].Target.Technology;
          if (tech != 0x80000000u && tech != 6 && tech != 11 && tech != 13) return "true";
        }
        return "false";
      } catch { return "null"; }
    }
  }

  public class LidWindow : NativeWindow {
    static Guid LidSwitch = new Guid("BA3E0F4D-B817-4094-A2D1-D56379E6A0F3");
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr RegisterPowerSettingNotification(IntPtr recipient, ref Guid setting, int flags);
    [StructLayout(LayoutKind.Sequential, Pack = 4)] struct Setting { public Guid Id; public uint Length; public byte Data; }
    public volatile int Lid = -1;
    public LidWindow() { CreateHandle(new CreateParams()); RegisterPowerSettingNotification(Handle, ref LidSwitch, 0); }
    protected override void WndProc(ref Message m) {
      if (m.Msg == 0x0218 && m.WParam.ToInt64() == 0x8013) {
        var setting = (Setting)Marshal.PtrToStructure(m.LParam, typeof(Setting));
        if (setting.Id == LidSwitch) Lid = setting.Data;
      }
      base.WndProc(ref m);
    }
  }

  public static class Helper {
    static readonly object Gate = new object();
    static void Say(string json) { lock (Gate) { Console.Out.WriteLine(json); Console.Out.Flush(); } }
    static bool Alive(int pid) {
      if (pid <= 0) return true;
      try { return !Process.GetProcessById(pid).HasExited; } catch { return false; }
    }
    public static bool LeaseLapsed(string dir) {
      try {
        foreach (var line in File.ReadAllLines(Path.Combine(dir, "lease"))) {
          if (!line.StartsWith("until=")) continue;
          long until = long.Parse(line.Substring(6));
          return DateTimeOffset.UtcNow.ToUnixTimeSeconds() > until;
        }
      } catch { }
      return true;
    }
    /** 0: the runtime ended the hold itself. 1: the runtime is gone or stopped renewing its lease; restore. */
    public static int Hold(int parent, string dir) {
      Power.SetThreadExecutionState(0x80000000u | 0x00000001u);
      var request = Power.Request();
      var lid = new LidWindow();
      var commands = new ConcurrentQueue<string>();
      bool closed = false;
      var reader = new Thread(() => { string line; while ((line = Console.In.ReadLine()) != null) commands.Enqueue(line); closed = true; });
      reader.IsBackground = true;
      reader.Start();
      int result = 1, lastLid = -2, ticks = 0;
      var timer = new System.Windows.Forms.Timer { Interval = 500 };
      timer.Tick += (sender, args) => {
        if (lid.Lid != lastLid) { lastLid = lid.Lid; Say("{\"lid\":" + (lastLid == 0 ? "true" : lastLid == 1 ? "false" : "null") + "}"); }
        string command;
        while (commands.TryDequeue(out command)) {
          var parts = command.Trim().Split(' ');
          switch (parts[0]) {
            case "release": result = 0; Application.ExitThread(); return;
            case "battery": Say("{\"battery\":" + Power.Battery() + "}"); break;
            case "hot": Say("{\"hot\":" + Power.Hot() + "}"); break;
            case "docked": Say("{\"docked\":" + Displays.Docked() + "}"); break;
            case "outputs": {
              var quoted = new List<string>();
              foreach (var id in Audio.Unmuted()) quoted.Add("\"" + id.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"");
              Say("{\"outputs\":[" + string.Join(",", quoted) + "]}");
              break;
            }
            case "mute": for (int i = 1; i < parts.Length; i++) Audio.Set(parts[i], true); Say("{\"muted\":true}"); break;
            case "unmute": for (int i = 1; i < parts.Length; i++) Audio.Unmute(parts[i]); Say("{\"unmuted\":true}"); break;
            case "sleep": Say("{\"sleeping\":true}"); Power.SetSuspendState(parts.Length > 1 && parts[1] == "1", false, false); break;
          }
        }
        if (++ticks % 20 == 0 && LeaseLapsed(dir)) { Application.ExitThread(); return; }
        if (closed || !Alive(parent)) Application.ExitThread();
      };
      timer.Start();
      Application.Run();
      if (request != IntPtr.Zero && request != new IntPtr(-1)) Power.PowerClearRequest(request, 1);
      Power.SetThreadExecutionState(0x80000000u);
      return result;
    }
  }
}
'@

function Restore-Journal([string]$Dir) {
  $file = Join-Path $Dir "journal.json"
  if (-not (Test-Path -LiteralPath $file)) { return }
  $journal = Get-Content -Raw -LiteralPath $file | ConvertFrom-Json
  if ($journal.muted) { foreach ($output in $journal.muted.outputs) { [void][EnsembleAwake.Audio]::Unmute([string]$output.id) } }
  if ($journal.lidAction) {
    & powercfg.exe /setacvalueindex $journal.lidAction.scheme SUB_BUTTONS LIDACTION $journal.lidAction.ac
    & powercfg.exe /setdcvalueindex $journal.lidAction.scheme SUB_BUTTONS LIDACTION $journal.lidAction.dc
    & powercfg.exe /setactive SCHEME_CURRENT
  }
  Remove-Item -Force -LiteralPath $file, (Join-Path $Dir "lease") -ErrorAction SilentlyContinue
}

if ($Restore) { Restore-Journal $Data; exit 0 }
if ($Guard) { if ([EnsembleAwake.Helper]::LeaseLapsed($Data)) { Restore-Journal $Data }; exit 0 }
if ($Hold) {
  [Console]::Out.WriteLine('{"ready":true}'); [Console]::Out.Flush()
  if ([EnsembleAwake.Helper]::Hold($Parent, $Data) -ne 0) { Restore-Journal $Data }
  exit 0
}
`;

type Reply = Record<string, unknown>;

export function windowsPlatform(input: { dir: string; pid?: number }): AwakePlatform {
  const pid = input.pid ?? process.pid;
  const script = join(input.dir, "helper.ps1");
  let helper: ChildProcess | null = null;
  let lidClosed: boolean | null = null;
  const waiting: Array<{ key: string; resolve: (reply: Reply | null) => void }> = [];
  let ready: Promise<boolean> | null = null;

  const startHelper = () => {
    if (helper && helper.exitCode === null && ready) return ready;
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-Hold", "-Parent", String(pid), "-Data", input.dir], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    helper = child;
    lidClosed = null;
    ready = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 30_000);
      child.once("error", () => resolve(false));
      child.once("exit", () => resolve(false));
      createInterface({ input: child.stdout! }).on("line", (line) => {
        let reply: Reply;
        try {
          reply = JSON.parse(line) as Reply;
        } catch {
          return;
        }
        if (reply.ready) {
          clearTimeout(timer);
          resolve(true);
        }
        if ("lid" in reply) lidClosed = typeof reply.lid === "boolean" ? reply.lid : null;
        const at = waiting.findIndex((entry) => entry.key in reply);
        if (at >= 0) waiting.splice(at, 1)[0]!.resolve(reply);
      });
    });
    child.on("exit", () => {
      for (const entry of waiting.splice(0)) entry.resolve(null);
    });
    return ready;
  };
  const ask = (command: string, key: string, timeoutMs = 15_000): Promise<Reply | null> => {
    if (!helper || helper.exitCode !== null) return Promise.resolve(null);
    return new Promise((resolve) => {
      const entry = { key, resolve };
      waiting.push(entry);
      setTimeout(() => {
        const at = waiting.indexOf(entry);
        if (at >= 0) waiting.splice(at, 1)[0]!.resolve(null);
      }, timeoutMs);
      helper!.stdin!.write(`${command}\n`);
    });
  };
  const powercfg = (args: string[]) => run("powercfg.exe", args, { timeoutMs: 15_000 });
  /** Sets the plan's lid action to Do nothing; null when done, else what Windows refused. */
  const holdLid = async (record: (change: Partial<Journal>) => Promise<void>): Promise<string | null> => {
    const active = await powercfg(["/getactivescheme"]);
    const scheme = parseActiveScheme(active.stdout);
    if (!scheme) return `Windows did not say which power plan is active (${(active.stderr || active.stdout).trim().slice(0, 120) || `code ${active.code}`}).`;
    const query = await powercfg(["/qh", scheme, "SUB_BUTTONS", "LIDACTION"]);
    const current = parseLidAction(query.stdout);
    if (!current) return `Windows did not say what closing the lid does (${(query.stderr || query.stdout).trim().slice(0, 120) || `code ${query.code}`}).`;
    if (current.ac === 0 && current.dc === 0) return null;
    await record({ lidAction: { scheme, ...current } });
    for (const args of lidActionArgs(scheme, { ac: 0, dc: 0 })) {
      const set = await powercfg(args);
      if (set.code !== 0) return `Windows did not let Ensemble change what closing the lid does (${(set.stderr || set.stdout).trim().slice(0, 120) || `code ${set.code}`}).`;
    }
    return null;
  };
  let lidHeld = false;

  return {
    os: "win32",
    async start({ lid, record }) {
      if (!(await startHelper())) return { ok: false, lidHeld: false, problem: "Windows did not start Ensemble's keep-awake helper (PowerShell)." };
      const refused = lid ? await holdLid(record) : null;
      lidHeld = lid && refused === null;
      return { ok: true, lidHeld, problem: refused };
    },
    async check({ lid, record }) {
      if (helper && helper.exitCode === null) return lid && !lidHeld ? "Windows did not let Ensemble change what closing the lid does." : null;
      if (!(await startHelper())) return "Windows stopped Ensemble's keep-awake helper.";
      // The helper that stopped put the lid action back before it went: take it again.
      if (!lid) return null;
      const refused = await holdLid(record);
      lidHeld = refused === null;
      return refused;
    },
    async stop() {
      if (helper && helper.exitCode === null) {
        helper.stdin?.write("release\n");
        const child = helper;
        setTimeout(() => child.exitCode === null && child.kill(), 5_000).unref();
      }
      helper = null;
      ready = null;
      lidHeld = false;
    },
    async restore(journal) {
      if (!helper || helper.exitCode !== null) {
        // No helper running: its restore mode undoes what journal.json (this same record, on disk) says.
        return (await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-Restore", "-Data", input.dir], { timeoutMs: 60_000 })).code === 0;
      }
      if (journal.muted) await this.unmute(journal.muted);
      let ok = true;
      if (journal.lidAction) for (const args of lidActionArgs(journal.lidAction.scheme, journal.lidAction)) ok = (await powercfg(args)).code === 0 && ok;
      return ok;
    },
    restoreScript() {
      return null;
    },
    async restoreDefaults() {
      // A record that cannot be read: a lid action left at Do nothing goes back to Windows' own default, Sleep.
      const scheme = parseActiveScheme((await powercfg(["/getactivescheme"])).stdout);
      if (!scheme) return false;
      const current = parseLidAction((await powercfg(["/qh", scheme, "SUB_BUTTONS", "LIDACTION"])).stdout);
      if (!current || (current.ac !== 0 && current.dc !== 0)) return Boolean(current);
      let ok = true;
      for (const args of lidActionArgs(scheme, { ac: current.ac === 0 ? 1 : current.ac, dc: current.dc === 0 ? 1 : current.dc })) ok = (await powercfg(args)).code === 0 && ok;
      return ok;
    },
    async lidReady() {
      return true;
    },
    async lid(): Promise<LidState> {
      if (lidClosed !== true) return { closed: lidClosed, docked: null };
      const reply = await ask("docked", "docked");
      return { closed: true, docked: typeof reply?.docked === "boolean" ? reply.docked : null };
    },
    async battery(): Promise<Battery> {
      const reply = await ask("battery", "battery");
      const value = (reply?.battery ?? {}) as { percent?: unknown; onBattery?: unknown };
      return { percent: typeof value.percent === "number" ? value.percent : null, onBattery: typeof value.onBattery === "boolean" ? value.onBattery : null };
    },
    async hot() {
      const reply = await ask("hot", "hot", 30_000);
      return typeof reply?.hot === "boolean" ? reply.hot : null;
    },
    async mute(record) {
      const reply = await ask("outputs", "outputs");
      if (!reply || !Array.isArray(reply.outputs)) return null;
      const outputs: MutedOutput[] = reply.outputs.filter((id): id is string => typeof id === "string").map((id) => ({ id, name: "Sound output" }));
      if (!outputs.length) return { by: "windows", outputs };
      await record({ by: "windows", outputs });
      await ask(`mute ${outputs.map((output) => output.id).join(" ")}`, "muted");
      return { by: "windows", outputs };
    },
    async unmute(muted) {
      if (!muted.outputs.length) return;
      await ask(`unmute ${muted.outputs.map((output) => output.id).join(" ")}`, "unmuted");
    },
    async sleepNow() {
      if (helper && helper.exitCode === null) await ask("sleep 0", "sleeping", 5_000);
      else await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false)"], { timeoutMs: 30_000 });
    },
    async afterRelease({ lid, journal, onBattery }) {
      // Windows does not act on a lid that closed while the action was "do nothing": do what the person's plan says now.
      if (lid.closed !== true || lid.docked !== false || !journal?.lidAction) return;
      const action = onBattery ? journal.lidAction.dc : journal.lidAction.ac;
      if (action === 1 || action === 2) {
        const hibernate = action === 2 ? "Hibernate" : "Suspend";
        await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.Application]::SetSuspendState('${hibernate}', $false, $false)`], { timeoutMs: 30_000 });
      }
    },
  };
}
