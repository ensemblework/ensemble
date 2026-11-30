"""A private screen for the agent: a headless GNOME Shell on a D-Bus session bus of its own, with its own
Wayland socket, AT-SPI bus, runtime folder and settings, so nothing the agent opens there shows on the
owner's screen.

Isolation, each point a constraint:
- headless mode opens no display (KMS) or input device, only a render node;
- GNOME Shell runs in a session mode of its own (`SHELL_MODE`): no system menu, overview, run dialog or
  settings, and none of the shell's agents, which would otherwise act for the owner's session on the
  system bus (GeoClue keeps one location agent per user, so a second shell would replace the owner's);
  its screen never locks, whatever the owner's session does;
- the session's bus, AT-SPI bus, Wayland socket and every runtime file live in a private folder
  (`XDG_RUNTIME_DIR` of its own): the owner's sockets of the same names are never replaced;
- the private bus starts only allowlisted services (settings, the permission store, apps that start by
  D-Bus), never by systemd: never the owner's keyring, file systems, document portal, indexer or calendar.
  It and every app there know the agent screen's display from the start;
- apps are started from their own command line in a scope of their own (apps.exec_entry), so nothing
  asks an app on the owner's bus to open a window;
- snap and Flatpak apps never start there: their sandbox picks its own runtime folder, where a snap
  reaches only displays named `wayland-N` (`/run/user/<uid>/snap.<name>/wayland-0` links to the
  owner's). The session does not see their entries, masks system entries that start them, and its
  `snap` and `flatpak` refuse;
- apps there get a system bus of their own with no service on it and a `pkexec` that refuses: polkit
  counts every process of this user outside a login session as the owner's session, so a privileged
  request (mounting, installing, location, power) would otherwise reach polkit or GeoClue and ask the
  owner on their screen, or be allowed silently. A setuid program started by its full path
  (`/usr/bin/pkexec`) still reaches the computer's system bus, as setuid programs ignore the variable;
- settings, data and caches are private folders; no sound; no login session id.
Shared with the owner's session: the user's PipeWire (the screen's frames), and the computer's system bus
for the compositor itself, which registers with GDM and follows logind as any GNOME Shell does.
It is started with the helper (`--agent-screen`) and stopped with it, after the apps it started, which
end on a signal; what its bus started ends with the bus.
"""
from __future__ import annotations

import ctypes
import glob
import json
import os
import re
import secrets
import shutil
import signal
import stat
import subprocess
import time
from typing import Any, Callable, Iterable, Mapping
from urllib.parse import quote
from xml.sax.saxutils import escape

from .apps import desktop_entry, exec_program, read_entry, sandbox_of

DEFAULT_SIZE = (1600, 1000)
SIZE = re.compile(r"^(\d{3,4})x(\d{3,4})$")
TOKEN = re.compile(r"^[0-9a-f]{8}$")
PREFIX = "ensemble-agent-"
UNIT_PREFIX = "app-ensemble-agent"
UNIT = re.compile(r"^app-ensemble-agent-[A-Za-z0-9_.\\:-]{1,200}$")

KEEP = ("HOME", "USER", "LOGNAME", "PATH", "LANG", "LANGUAGE", "TZ", "GI_TYPELIB_PATH", "GST_PLUGIN_PATH", "GST_PLUGIN_SYSTEM_PATH", "PYTHONDONTWRITEBYTECODE", "PYTHONNOUSERSITE")

# Services the private bus may start: settings, the permission store GNOME Shell asks, and apps that start by D-Bus.
ALLOWED_SERVICES = ("ca.desrt.dconf", "org.freedesktop.impl.portal.PermissionStore")
A11Y_LAUNCHERS = ("/usr/libexec/at-spi-bus-launcher", "/usr/lib/at-spi2-core/at-spi-bus-launcher", "/usr/lib/at-spi-bus-launcher")

# Settings of the agent screen's own GNOME (its private dconf): no lock, no blanking, no welcome tour, no animations.
# The lockdown key also makes the shell ignore logind's Lock for the owner's session and take no sleep inhibitor.
SETTINGS = (
    ("org.gnome.desktop.session", "idle-delay", "uint32 0"),
    ("org.gnome.desktop.screensaver", "lock-enabled", "false"),
    ("org.gnome.desktop.lockdown", "disable-lock-screen", "true"),
    ("org.gnome.desktop.screensaver", "idle-activation-enabled", "false"),
    ("org.gnome.desktop.interface", "enable-animations", "false"),
    ("org.gnome.desktop.interface", "toolkit-accessibility", "true"),
    ("org.gnome.desktop.notifications", "show-banners", "false"),
    ("org.gnome.shell", "welcome-dialog-last-shown-version", "'9999'"),
)

SHELL_MODE = "ensemble-agent"
# GNOME Shell reads session modes from `gnome-shell/modes/<name>.json` in XDG_DATA_DIRS. The quick settings
# hold the location agent and the power, network and Bluetooth controls of the computer; the overview's
# search offers suspend and power off; the components are the polkit, network, keyring and mount agents.
# The keyboard indicator stays: it is what sets the keyboard options before the shell applies a keymap.
SHELL_MODE_SPEC = {
    "parentMode": "user",
    "hasOverview": False,
    "hasRunDialog": False,
    "allowSettings": False,
    "showWelcomeDialog": False,
    "showCalendarEvents": False,
    "components": [],
    "panel": {"left": [], "center": ["dateMenu"], "right": ["screenRecording", "screenSharing", "keyboard"]},
}

SESSION_CONF = """<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <type>session</type>
  <keep_umask/>
  <listen>unix:path={bus}</listen>
  <auth>EXTERNAL</auth>
  <servicedir>{services}</servicedir>
  <policy context="default">
    <allow send_destination="*" eavesdrop="true"/>
    <allow eavesdrop="true"/>
    <allow own="*"/>
  </policy>
  <limit name="service_start_timeout">60000</limit>
</busconfig>
"""


class AgentScreenError(Exception):
    def __init__(self, message: str, fix: str | None = None):
        super().__init__(message)
        self.fix = fix


def parse_size(text: str | None) -> tuple[int, int]:
    """`WxH` within 640x480 and 7680x4320; the default when empty."""
    if not text:
        return DEFAULT_SIZE
    match = SIZE.match(text.strip())
    if not match:
        raise ValueError("The agent screen's size is WIDTHxHEIGHT, such as 1600x1000.")
    width, height = int(match.group(1)), int(match.group(2))
    if not (640 <= width <= 7680 and 480 <= height <= 4320):
        raise ValueError("The agent screen is between 640x480 and 7680x4320.")
    return width, height


def owner_runtime(env: Mapping[str, str]) -> str:
    return env.get("XDG_RUNTIME_DIR") or f"/run/user/{os.getuid()}"


def paths(owner_runtime_dir: str, token: str) -> dict[str, str]:
    """The private runtime folder and what is in it."""
    if not TOKEN.match(token):
        raise ValueError("A screen token is 8 hex digits.")
    runtime = os.path.join(owner_runtime_dir, f"{PREFIX}{token}")
    return {
        "runtime": runtime,
        "bus": os.path.join(runtime, "bus"),
        "services": os.path.join(runtime, "services"),
        "config": os.path.join(runtime, "session.conf"),
        "system_bus": os.path.join(runtime, "system_bus_socket"),
        "system_config": os.path.join(runtime, "system.conf"),
        "bin": os.path.join(runtime, "bin"),
        "display": f"{PREFIX}{token}",
        "wayland": os.path.join(runtime, f"{PREFIX}{token}"),
        "pids": os.path.join(runtime, "pids"),
    }


def private_dirs(state_dir: str) -> dict[str, str]:
    return {key: os.path.join(state_dir, part) for key, part in (("XDG_CONFIG_HOME", "config"), ("XDG_DATA_HOME", "data"), ("XDG_CACHE_HOME", "cache"), ("XDG_STATE_HOME", "state"))}


def sandbox_data_dir(folder: str) -> bool:
    """A data folder of snap or Flatpak apps (their desktop entries and D-Bus services)."""
    folder = folder.rstrip("/")
    return folder.endswith("/snapd/desktop") or folder.endswith("/flatpak/exports/share")


def session_env(base: Mapping[str, str], *, state_dir: str, runtime: str, wayland: str | None, bus_address: str | None = None, system_bus_address: str | None = None, bin_dir: str | None = None) -> dict[str, str]:
    """The agent session's environment: the owner's language and paths, nothing of the owner's session.

    No DISPLAY, XAUTHORITY, owner's bus or login session id; its own runtime folder, settings and data;
    the owner's installed apps still found (their data folder is read first), but not snap or Flatpak
    apps; no sound, no virtual file systems; PipeWire shared for the frames. For apps,
    `system_bus_address` and `bin_dir` give them the agent screen's own system bus and the programs that
    refuse there (`write_privilege_shims`)."""
    out = {key: value for key, value in base.items() if key in KEEP or key.startswith("LC_")}
    if bin_dir:
        out["PATH"] = ":".join([bin_dir, *[entry for entry in (out.get("PATH") or "/usr/bin:/bin").split(":") if entry and entry != bin_dir]])
    if system_bus_address:
        out["DBUS_SYSTEM_BUS_ADDRESS"] = system_bus_address
    out.update(private_dirs(state_dir))
    home = base.get("HOME", "")
    owner_data = base.get("XDG_DATA_HOME") or os.path.join(home, ".local", "share")
    system = [entry for entry in (base.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":") if entry and not sandbox_data_dir(entry)]
    out["XDG_DATA_DIRS"] = ":".join([owner_data, *[entry for entry in system if entry != owner_data]])
    out["XDG_RUNTIME_DIR"] = runtime
    out["PIPEWIRE_RUNTIME_DIR"] = owner_runtime(base)
    out["XDG_SESSION_TYPE"] = "wayland"
    out["XDG_CURRENT_DESKTOP"] = "GNOME"
    out["GDK_BACKEND"] = "wayland"
    out["GIO_USE_VFS"] = "local"
    out["GVFS_DISABLE_FUSE"] = "1"
    out["PULSE_SERVER"] = f"unix:{os.path.join(runtime, 'no-sound')}"
    if wayland:
        out["WAYLAND_DISPLAY"] = wayland
    if bus_address:
        out["DBUS_SESSION_BUS_ADDRESS"] = bus_address
    return out


def apps_environment(base: Mapping[str, str], *, state_dir: str, found: Mapping[str, str], system_bus_address: str) -> dict[str, str]:
    """What the private bus starts services with and apps run with: the session's environment with the
    agent screen's display (absolute, so a lookup in another runtime folder never finds a `wayland-0`),
    its system bus for apps and the programs that refuse there."""
    return session_env(base, state_dir=state_dir, runtime=found["runtime"], wayland=found["wayland"], system_bus_address=system_bus_address, bin_dir=found["bin"])


def session_config(bus_path: str, services_dir: str | None) -> str:
    """A bus listening at `bus_path` that starts the services in `services_dir`, or none at all."""
    text = SESSION_CONF.format(bus=escape(bus_path), services=escape(services_dir or ""))
    return text if services_dir else text.replace("  <servicedir></servicedir>\n", "")


SHIM = """#!/bin/sh
echo "$(basename "$0") does not run on Ensemble's agent screen: {why}" >&2
exit 127
"""
SHIM_REASONS = {
    "pkexec": "it would ask the owner on their own screen without telling them why. Ask them through Ensemble, which shows them a card first.",
    "snap": "snap apps reach only the owner's display, never the agent screen's. Use the app on the owner's screen.",
    "flatpak": "Flatpak apps pick their own runtime folder and session services, never the agent screen's. Use the app on the owner's screen.",
}


def write_privilege_shims(folder: str) -> dict[str, str]:
    """Programs that stand in for privileged and sandboxing ones on the agent screen's PATH, refusing with why."""
    os.makedirs(folder, mode=0o700, exist_ok=True)
    out = {}
    for name, why in SHIM_REASONS.items():
        path = os.path.join(folder, name)
        with open(path, "w", encoding="utf-8") as handle:
            handle.write(SHIM.format(why=why))
        os.chmod(path, 0o700)
        out[name] = path
    return out


def bus_command(config_path: str, dbus_daemon: str = "dbus-daemon") -> list[str]:
    return [dbus_daemon, f"--config-file={config_path}", "--nofork", "--nopidfile", "--print-address=1"]


def shell_command(display: str, size: tuple[int, int], gnome_shell: str = "gnome-shell") -> list[str]:
    """Headless GNOME Shell with one virtual monitor, Wayland only, in the agent screen's mode; its socket is `display` in its runtime folder."""
    return [gnome_shell, "--headless", "--wayland", "--no-x11", "--wayland-display", display, "--virtual-monitor", f"{size[0]}x{size[1]}", f"--mode={SHELL_MODE}"]


def shell_data_dir(state_dir: str) -> str:
    """The folder put first in GNOME Shell's XDG_DATA_DIRS, holding only its session mode."""
    return os.path.join(state_dir, "shell")


def write_shell_mode(state_dir: str) -> str:
    folder = os.path.join(shell_data_dir(state_dir), "gnome-shell", "modes")
    os.makedirs(folder, mode=0o700, exist_ok=True)
    path = os.path.join(folder, f"{SHELL_MODE}.json")
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(SHELL_MODE_SPEC, handle)
    return path


def settings_commands(gsettings: str = "gsettings") -> list[list[str]]:
    return [[gsettings, "set", schema, key, value] for schema, key, value in SETTINGS]


def app_launch_prefix(runtime: str) -> list[str]:
    """What an app started on the agent screen runs behind: the runtime folder of the agent session.

    systemd-run itself reaches the user manager through the owner's runtime folder; the app gets the private one."""
    return ["env", f"XDG_RUNTIME_DIR={runtime}"]


def unit_of(command: list[str]) -> str | None:
    """The scope a launch command starts the app in (`--unit=`), when it is one of the agent screen's."""
    for part in command:
        if part.startswith("--unit="):
            unit = part[len("--unit="):]
            return unit if UNIT.match(unit) else None
    return None


def children_of(pid: int) -> list[int]:
    """The processes whose parent is `pid`, from /proc."""
    out = []
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        try:
            with open(f"/proc/{entry}/stat", "r", encoding="utf-8", errors="replace") as handle:
                fields = handle.read().rsplit(")", 1)[1].split()
        except (OSError, IndexError):
            continue
        if len(fields) > 1 and fields[1].isdigit() and int(fields[1]) == pid:
            out.append(int(entry))
    return out


def desktop_entries(data_dirs: Iterable[str]) -> list[str]:
    seen: dict[str, str] = {}
    for folder in data_dirs:
        for path in glob.glob(os.path.join(folder, "applications", "*.desktop")):
            seen.setdefault(os.path.basename(path), path)
    return list(seen.values())


def activatable_apps(entries: Iterable[str]) -> list[str]:
    """Application ids whose desktop entry says they start by D-Bus."""
    out = []
    for path in entries:
        try:
            with open(path, "r", encoding="utf-8", errors="replace") as handle:
                text = handle.read(65536)
        except OSError:
            continue
        if re.search(r"^DBusActivatable\s*=\s*true\s*$", text, re.MULTILINE | re.IGNORECASE):
            out.append(os.path.basename(path)[: -len(".desktop")])
    return sorted(set(out))


def allowed_service_files(data_dirs: Iterable[str], app_ids: Iterable[str]) -> dict[str, str]:
    """Service name to its file, for the allowlisted services and the D-Bus started apps; none that starts a sandbox."""
    wanted = set(ALLOWED_SERVICES) | set(app_ids)
    found: dict[str, str] = {}
    for folder in data_dirs:
        if sandbox_data_dir(folder):
            continue
        for name in sorted(wanted):
            path = os.path.join(folder, "dbus-1", "services", f"{name}.service")
            if name in found or not os.path.isfile(path):
                continue
            service = desktop_entry(read_entry(path).replace("[D-BUS Service]", "[Desktop Entry]"))
            if sandbox_of(path, service):
                continue
            found[name] = path
    return found


MASK = "[Desktop Entry]\nType=Application\nName={name}\nHidden=true\nX-Ensemble-Masked=true\n"


def mask_sandboxed_entries(data_dirs: Iterable[str], applications: str) -> list[str]:
    """Hides, for the agent session only, the system entries that start a snap or Flatpak app (a link
    handler such as `snap-handle-link`): a `Hidden` entry of the same name in its own data folder, which
    is read first. Masks of entries that went are removed. Answers the names masked."""
    os.makedirs(applications, mode=0o700, exist_ok=True)
    masked = []
    for path in desktop_entries(data_dirs):
        entry = desktop_entry(read_entry(path))
        if sandbox_of(path, entry):
            masked.append(os.path.basename(path))
    for name in os.listdir(applications):
        if name.endswith(".desktop") and name not in masked and "X-Ensemble-Masked=true" in read_entry(os.path.join(applications, name)):
            os.unlink(os.path.join(applications, name))
    for name in masked:
        with open(os.path.join(applications, name), "w", encoding="utf-8") as handle:
            handle.write(MASK.format(name=name[: -len(".desktop")]))
    return sorted(masked)


# Chromium-family browsers by the program their entry runs, and the folder each keeps its profile in under
# XDG_CONFIG_HOME (the agent session's own): on the agent screen they start on a fresh profile of their own.
CHROMIUM = {
    "google-chrome": "google-chrome",
    "google-chrome-stable": "google-chrome",
    "google-chrome-beta": "google-chrome-beta",
    "google-chrome-unstable": "google-chrome-unstable",
    "chromium": "chromium",
    "chromium-browser": "chromium",
    "microsoft-edge": "microsoft-edge",
    "microsoft-edge-stable": "microsoft-edge",
    "microsoft-edge-beta": "microsoft-edge-beta",
    "brave-browser": "BraveSoftware/Brave-Browser",
    "brave-browser-stable": "BraveSoftware/Brave-Browser",
    "vivaldi": "vivaldi",
    "vivaldi-stable": "vivaldi",
}
BROWSER_FLAGS = "--no-first-run --no-default-browser-check --force-renderer-accessibility"
BROWSER_MARK = "X-Ensemble-Browser=true"
# The program an Exec value runs, past an `env VAR=value` prefix: the flags go right after it.
_EXEC_HEAD = re.compile(r"^(\s*(?:env\s+(?:-\S*\s+|[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*)?(?:\"[^\"]*\"|\S+))")


def _with_browser_flags(value: str) -> str:
    if BROWSER_FLAGS in value:
        return value
    head = _EXEC_HEAD.match(value)
    return f"{head.group(1)} {BROWSER_FLAGS}{value[head.end():]}" if head else value


def _merge_json(path: str, values: Mapping[str, Mapping[str, Any]]) -> None:
    """Sets `values` (one level of groups) in a browser's JSON settings file, keeping the rest. A file that is
    not a JSON object is left alone."""
    data: Any = {}
    try:
        with open(path, "r", encoding="utf-8") as handle:
            data = json.load(handle)
    except FileNotFoundError:
        data = {}
    except (OSError, ValueError):
        return
    if not isinstance(data, dict):
        return
    for group, entries in values.items():
        current = data.get(group)
        data[group] = {**(current if isinstance(current, dict) else {}), **entries}
    temporary = f"{path}.{secrets.token_hex(4)}.part"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(data, handle)
    os.replace(temporary, path)


def start_page(profile: str) -> str:
    """A blank page of the profile's own to start on: unlike about:blank or the browser's own pages, a file page
    has an address the agent can read, so it may type in the address bar there."""
    path = os.path.join(profile, "start.html")
    with open(path, "w", encoding="utf-8") as handle:
        handle.write("<!doctype html><html><head><meta charset=\"utf-8\"><title>New page</title></head><body></body></html>\n")
    return "file://" + quote(path)


def browser_entries(data_dirs: Iterable[str], applications: str, config_home: str) -> list[str]:
    """Chromium-family browsers open on the agent screen on a page the agent can read, not on their first-run
    screens (a "Sign in to Chrome" page with no address, so never clicked): for the agent session only, an entry
    of the same name in its own data folder (`apps.launch` starts it, `own_entry`; GLib in the session reads it
    first) whose every command line adds `--no-first-run --no-default-browser-check
    --force-renderer-accessibility` (without the last, no page gives its address), and each one's profile there
    (its own config folder) marked past its first run, its What's New page seen, and a blank page of its own to
    start on. Snap and Flatpak browsers are not seen there at all. Entries of browsers that went are removed.
    Answers the names written."""
    os.makedirs(applications, mode=0o700, exist_ok=True)
    written = []
    for path in desktop_entries(data_dirs):
        text = read_entry(path)
        entry = desktop_entry(text)
        folder = CHROMIUM.get(os.path.basename(exec_program(entry.get("Exec", "")) or ""))
        if not folder or sandbox_of(path, entry) or entry.get("Hidden", "").lower() == "true":
            continue
        name = os.path.basename(path)
        lines = []
        for line in text.splitlines():
            key, sep, value = line.partition("=")
            lines.append(f"{key}={_with_browser_flags(value)}" if sep and key.strip() == "Exec" else line)
            if line.strip() == "[Desktop Entry]":
                lines.append(BROWSER_MARK)
        temporary = os.path.join(applications, f".{name}.{secrets.token_hex(4)}.part")
        with open(temporary, "w", encoding="utf-8") as handle:
            handle.write("\n".join(lines) + "\n")
        os.replace(temporary, os.path.join(applications, name))
        profile = os.path.join(config_home, folder)
        os.makedirs(os.path.join(profile, "Default"), mode=0o700, exist_ok=True)
        open(os.path.join(profile, "First Run"), "a", encoding="utf-8").close()
        # No What's New tab, and a blank page of its own to start on: the browser's own pages and about:blank have no
        # address the agent can read, so the floor would let it type nowhere.
        _merge_json(os.path.join(profile, "Local State"), {"browser": {"last_whats_new_version": 9999}})
        _merge_json(os.path.join(profile, "Default", "Preferences"), {"session": {"restore_on_startup": 4, "startup_urls": [start_page(profile)]}})
        written.append(name)
    for name in os.listdir(applications):
        if name.endswith(".desktop") and name not in written and BROWSER_MARK in read_entry(os.path.join(applications, name)):
            os.unlink(os.path.join(applications, name))
    return sorted(written)


def _die_with_parent() -> None:
    """The child gets SIGTERM if the helper dies. GNOME Shell drops it (file capabilities) and ends with its bus instead."""
    try:
        ctypes.CDLL("libc.so.6", use_errno=True).prctl(1, signal.SIGTERM)
    except OSError:
        pass


def _which(name: str, env: Mapping[str, str]) -> str | None:
    for folder in (env.get("PATH") or "/usr/bin:/bin").split(":"):
        candidate = os.path.join(folder, name)
        if folder and os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate
    return None


def _a11y_launcher() -> str | None:
    return next((path for path in A11Y_LAUNCHERS if os.access(path, os.X_OK)), None)


def _is_socket(path: str) -> bool:
    try:
        return stat.S_ISSOCK(os.stat(path).st_mode)
    except OSError:
        return False


def check(env: Mapping[str, str]) -> dict[str, object]:
    """What the agent screen needs, without starting it."""
    shell = _which("gnome-shell", env)
    out: dict[str, object] = {
        "gnome_shell": bool(shell),
        "dbus_daemon": bool(_which("dbus-daemon", env)),
        "a11y_launcher": bool(_a11y_launcher()),
        "pipewire": _is_socket(os.path.join(owner_runtime(env), "pipewire-0")),
        "headless": False,
        "version": None,
    }
    if shell:
        try:
            helped = subprocess.run([shell, "--help"], env=dict(env), capture_output=True, text=True, timeout=10)
            text = helped.stdout + helped.stderr
            out["headless"] = all(flag in text for flag in ("--headless", "--virtual-monitor", "--wayland-display"))
            out["version"] = subprocess.run([shell, "--version"], env=dict(env), capture_output=True, text=True, timeout=10).stdout.strip()[:60] or None
        except (OSError, subprocess.SubprocessError):
            pass
    return out


def start_time(pid: int) -> int | None:
    """The process's start time in clock ticks since boot (`/proc/<pid>/stat`), which a reused pid does not share."""
    try:
        with open(f"/proc/{pid}/stat", "r", encoding="utf-8") as handle:
            fields = handle.read().rsplit(")", 1)[1].split()
        return int(fields[19])
    except (OSError, IndexError, ValueError):
        return None


def clean_leftovers(owner_runtime_dir: str, log: Callable[[str], None]) -> int:
    """Agent screens a helper that died left behind: their processes end and their folders go."""
    removed = 0
    for runtime in glob.glob(os.path.join(owner_runtime_dir, f"{PREFIX}*")):
        if not TOKEN.match(os.path.basename(runtime)[len(PREFIX):]) or not os.path.isdir(runtime) or os.path.islink(runtime):
            continue
        try:
            with open(os.path.join(runtime, "pids"), "r", encoding="utf-8") as handle:
                rows = [line.split() for line in handle.read().splitlines()]
        except OSError:
            rows = []
        for row in rows:
            if len(row) != 2 or not row[0].isdigit() or not row[1].isdigit():
                continue
            pid, started = int(row[0]), int(row[1])
            # Only the very process this screen started: a pid used again since is left alone.
            if start_time(pid) == started:
                try:
                    os.kill(pid, signal.SIGTERM)
                except OSError:
                    pass
        shutil.rmtree(runtime, ignore_errors=True)
        removed += 1
    if removed:
        log(f"removed {removed} agent screen(s) left by an earlier helper")
    return removed


class AgentScreen:
    """Starts and stops the private session: its bus, AT-SPI bus, settings and compositor."""

    def __init__(self, state_dir: str, size: tuple[int, int], log: Callable[[str], None], token: str | None = None):
        self.state_dir = state_dir
        self.size = size
        self.log = log
        self.base = dict(os.environ)
        self.owner_runtime = owner_runtime(self.base)
        self.token = token or secrets.token_hex(4)
        self.paths = paths(self.owner_runtime, self.token)
        self.processes: list[subprocess.Popen] = []
        self.shell: subprocess.Popen | None = None
        self.session_bus: subprocess.Popen | None = None
        self.bus_address: str | None = None
        self.system_bus_address: str | None = None
        self.env: dict[str, str] = {}
        self.apps_env: dict[str, str] = {}
        self.started_at: float | None = None
        self.version: str | None = None
        self.units: list[str] = []

    def _spawn(self, command: list[str], env: dict[str, str], **extra) -> subprocess.Popen:
        process = subprocess.Popen(command, env=env, stdin=subprocess.DEVNULL, preexec_fn=_die_with_parent, close_fds=True, **extra)
        self.processes.append(process)
        with open(self.paths["pids"], "a", encoding="utf-8") as handle:
            handle.write(f"{process.pid} {start_time(process.pid) or 0}\n")
        return process

    def start(self, timeout_s: float = 25.0) -> dict[str, object]:
        shell_path = _which("gnome-shell", self.base)
        bus_path = _which("dbus-daemon", self.base)
        launcher = _a11y_launcher()
        if not shell_path or not bus_path or not launcher:
            raise AgentScreenError("The agent screen needs GNOME Shell, dbus-daemon and the AT-SPI bus launcher, which are not all installed here.", "sudo apt install gnome-shell dbus-daemon at-spi2-core")
        if not _is_socket(os.path.join(self.owner_runtime, "pipewire-0")):
            raise AgentScreenError("The agent screen needs PipeWire, which is not running for this user.", "Start the desktop session's PipeWire (systemctl --user start pipewire).")
        for folder in private_dirs(self.state_dir).values():
            os.makedirs(folder, mode=0o700, exist_ok=True)
        runtime = self.paths["runtime"]
        os.makedirs(runtime, mode=0o700)
        os.makedirs(self.paths["services"], mode=0o700)
        write_privilege_shims(self.paths["bin"])
        env = session_env(self.base, state_dir=self.state_dir, runtime=runtime, wayland=None)
        system_data = env["XDG_DATA_DIRS"].split(":")
        data_dirs = [env["XDG_DATA_HOME"], *system_data]
        mask_sandboxed_entries(system_data, os.path.join(env["XDG_DATA_HOME"], "applications"))
        browser_entries(system_data, os.path.join(env["XDG_DATA_HOME"], "applications"), env["XDG_CONFIG_HOME"])
        for name, path in allowed_service_files(data_dirs, activatable_apps(desktop_entries(data_dirs))).items():
            os.symlink(path, os.path.join(self.paths["services"], f"{name}.service"))
        # The apps' system bus: nothing on it, so their privileged requests reach no service and no polkit.
        with open(self.paths["system_config"], "w", encoding="utf-8") as handle:
            handle.write(session_config(self.paths["system_bus"], None))
        system_bus = self._spawn(bus_command(self.paths["system_config"], bus_path), env, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        self.system_bus_address = self._read_address(system_bus, 5.0)
        if not self.system_bus_address:
            self.stop()
            raise AgentScreenError("The agent screen's own system bus for its apps did not start.")
        apps_env = apps_environment(self.base, state_dir=self.state_dir, found=self.paths, system_bus_address=self.system_bus_address)
        with open(self.paths["config"], "w", encoding="utf-8") as handle:
            handle.write(session_config(self.paths["bus"], self.paths["services"]))
        # What this bus starts (apps that start by D-Bus among them) gets the apps' environment.
        bus = self._spawn(bus_command(self.paths["config"], bus_path), apps_env, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        self.session_bus = bus
        address = self._read_address(bus, 5.0)
        if not address:
            self.stop()
            raise AgentScreenError("The agent screen's own session bus did not start.")
        self.bus_address = address
        env = {**env, "DBUS_SESSION_BUS_ADDRESS": address}
        self.apps_env = {**apps_env, "DBUS_SESSION_BUS_ADDRESS": address}
        self._spawn([launcher, "--launch-immediately"], env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        gsettings = _which("gsettings", self.base)
        if gsettings:
            for command in settings_commands(gsettings):
                try:
                    subprocess.run(command, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
                except (OSError, subprocess.SubprocessError):
                    pass
        write_shell_mode(self.state_dir)
        shell_env = {**env, "XDG_DATA_DIRS": f"{shell_data_dir(self.state_dir)}:{env['XDG_DATA_DIRS']}"}
        log_path = os.path.join(self.state_dir, "shell.log")
        with open(log_path, "w", encoding="utf-8") as log_file:
            self.shell = self._spawn(shell_command(self.paths["display"], self.size, shell_path), shell_env, stdout=log_file, stderr=log_file)
        self.env = {**env, "WAYLAND_DISPLAY": self.paths["wayland"]}
        deadline = time.monotonic() + timeout_s
        while time.monotonic() < deadline:
            if self.shell.poll() is not None:
                tail = self._log_tail(log_path)
                self.stop()
                raise AgentScreenError(f"GNOME Shell for the agent screen stopped as it started{f' ({tail})' if tail else ''}.", "Check that GNOME Shell runs headless here (gnome-shell --headless --virtual-monitor 1600x1000); its log is shell.log in the agent screen's folder.")
            if _is_socket(self.paths["wayland"]):
                self.started_at = time.time()
                self.version = self._version(shell_path)
                return {"display": self.paths["display"], "size": list(self.size), "pid": self.shell.pid, "version": self.version}
            time.sleep(0.1)
        self.stop()
        raise AgentScreenError("GNOME Shell for the agent screen did not come up in time.", "Check that GNOME Shell runs headless here (gnome-shell --headless).")

    def own_entry(self, name: str) -> str | None:
        """The agent session's own desktop entry of this name (a browser's, `browser_entries`), when it has one."""
        path = os.path.join(private_dirs(self.state_dir)["XDG_DATA_HOME"], "applications", os.path.basename(name))
        try:
            return path if BROWSER_MARK in read_entry(path) else None
        except OSError:
            return None

    def app_env(self) -> dict[str, str]:
        """For starting an app there: the apps' environment, with the owner's runtime folder for systemd-run."""
        return {**self.apps_env, "XDG_RUNTIME_DIR": self.owner_runtime}

    def _version(self, shell_path: str) -> str | None:
        try:
            return subprocess.run([shell_path, "--version"], env=self.base, capture_output=True, text=True, timeout=10).stdout.strip()[:60] or None
        except (OSError, subprocess.SubprocessError):
            return None

    @staticmethod
    def _read_address(process: subprocess.Popen, timeout_s: float) -> str | None:
        import select

        assert process.stdout is not None
        ready, _, _ = select.select([process.stdout], [], [], timeout_s)
        if not ready:
            return None
        line = process.stdout.readline().decode("utf-8", "replace").strip()
        return line if line.startswith("unix:") else None

    @staticmethod
    def _log_tail(path: str) -> str:
        try:
            with open(path, "r", encoding="utf-8", errors="replace") as handle:
                lines = [line.strip() for line in handle.read()[-4000:].splitlines() if line.strip()]
        except OSError:
            return ""
        errors = [line for line in lines if "ERROR" in line or "CRITICAL" in line]
        return (errors or lines or [""])[-1][:200]

    def alive(self) -> bool:
        return self.shell is not None and self.shell.poll() is None

    def track(self, unit: str | None) -> None:
        """A scope an app was started in on this screen, to end it with the screen."""
        if unit and UNIT.match(unit) and unit not in self.units:
            self.units.append(unit)

    def close_apps(self, timeout_s: float = 5.0) -> None:
        """Ends the apps on this screen: the scopes it started them in, and the apps its own bus started."""
        systemctl = _which("systemctl", self.base)
        if self.units and systemctl:
            try:
                subprocess.run([systemctl, "--user", "stop", *[f"{unit}.scope" for unit in self.units]], env=self.base, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=timeout_s)
            except (OSError, subprocess.SubprocessError):
                pass
        self.units = []
        bus = self.session_bus
        if bus is None or bus.poll() is not None:
            return
        started = children_of(bus.pid)
        for pid in started:
            try:
                os.kill(pid, signal.SIGTERM)
            except OSError:
                pass
        deadline = time.monotonic() + min(3.0, timeout_s)
        while time.monotonic() < deadline and any(os.path.exists(f"/proc/{pid}") and pid in children_of(bus.pid) for pid in started):
            time.sleep(0.1)

    def stop(self) -> None:
        if self.alive():
            self.close_apps()
        for process in reversed(self.processes):
            if process.poll() is not None:
                continue
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                try:
                    process.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    pass
        self.processes = []
        self.shell = None
        self.session_bus = None
        shutil.rmtree(self.paths["runtime"], ignore_errors=True)
