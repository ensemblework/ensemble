# Desktop app

Use Ensemble in a native window on macOS, Windows or Linux. Choose **With your Ensemble account** to work with the same data as the web app, or **Only on this computer** to keep Ensemble locally. No Docker, Postgres, Redis or separate Python model process is required.

Sandboxing: [24](24_DESKTOP_SANDBOXING.md). Pairing, remote tasks, Code tab and terminal: [25](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md). The CLI runs the same sidecar without a window: [26](26_CLI.md). Hand tests: [desktop/MAC_CHECKLIST.md](desktop/MAC_CHECKLIST.md), [desktop/WINDOWS_CHECKLIST.md](desktop/WINDOWS_CHECKLIST.md).

## 1. How a computer uses Ensemble

Choose the mode on first launch. **With your account** opens your account’s web app and pairs this computer for tasks. **Only on this computer** opens the bundled Hub with local data. The choice is saved in `mode.json` in the data folder (§4).

| Mode | Window | Data | Ensemble's servers |
| --- | --- | --- | --- |
| With your account (`account`) | The account's web app (`https://app.ensemblework.com`), the same pages as a browser | The account: the web app and every device see the same pages, tasks and settings | Used. This computer is paired for tasks and AI subscriptions ([25](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md)) |
| Only on this computer (`local`) | The bundled Hub, served by the app | PGlite on this computer | Never |
| Developer site | `ENSEMBLE_SITE_URL` or a build-time URL (§9) | That origin's | That origin's |

Both modes run the same local runtime (hub-api, worker and scheduler on PGlite, §3). With an account it is this computer's runner; local only, it is the whole of Ensemble. The CLI runner ([26](26_CLI.md)) is the same runtime without a window (§3.3).

Local storage does not mean offline inference: model prompts go to the provider the person chose.

### 1.1 First run

1. Open the app and choose **With your Ensemble account** or **Only on this computer**. This choice appears when there is no saved `mode.json`.
2. Review whether the computer is already paired and how much local data it holds.
3. If you choose local only on a paired computer, confirm that it should unpair.

The start page is `apps/desktop/ui/`; `GET /api/desktop/account` supplies the pairing and data details, and `POST /api/desktop/mode` saves the choice.

### 1.2 Local only

- The runtime answers `localOnly: true` on `GET /api/auth/me` and `/api/shell`. The Hub then offers no included models (own API keys and AI subscriptions only), no pairing (Settings → Account → This computer), and **Move to your Ensemble account** in Settings → Account and the account menu.
- Nothing reaches Ensemble's servers: pairing (`POST /api/remote/pair`, the remote-task switch) is refused, the remote loop never connects, and `ensemble login` refuses to pair (`--mcp-only` still links editors to an account). Model calls go to the chosen provider; connected apps talk to their own services.
- Updates come from the newest desktop release on GitHub (`releases/latest/download/latest.json`), not the Ensemble API.
- Editors use MCP without the CLI. Connect your apps shows a stdio command (`GET /api/desktop/mcp`) for Claude Code, Cursor and other `mcpServers` apps, VS Code with Copilot, and Codex: this app's Node runs the Context Bridge, which finds the runtime through `api.json` and reads it again after the app restarts. The app has to be open.
- Connected apps: API-key and token apps and remote MCP servers work as on the web; their secrets are encrypted with this computer's `secret.key`. An OAuth app (Google, Microsoft, GitHub…) needs an OAuth app of your own (Settings → Connections), because Ensemble's shared OAuth apps live on its servers. Its redirect URI is `http://127.0.0.1:<port>/api/connectors/<provider>/callback`; register it as a desktop or native client, which accepts any loopback port. The browser then lands on `GET /api/desktop/connected`, a short page served by the runtime.
- The window zooms as with an account (§1.4, §3.1).
- Not available: included models, Ensemble Node, sharing with other people and public links, the web app and other devices.

### 1.3 Moving to an account

Local only becomes an account once; an account never goes back to local only. Start it from Settings → Account (or the account menu), or choose **With your Ensemble account** on first run of a computer that has local data.

1. Choose **Move to your Ensemble account** in Settings → Account or the account menu. On first run with existing local data, choose **With your Ensemble account**.
2. Choose **Continue in your browser** and sign in by any offered method. Keep **Move this computer’s data** selected to transfer the local work, or untick it in the start page or browser approval page.
3. Approve the matching code on `/link`. Verify your email before moving data or running tasks. Without verification, **Sign in without running tasks** signs in only; a requested move stops with “Verify your email in Ensemble first” and leaves the data unchanged.
4. After approval, the app transfers the selected data, pairs the computer, turns on remote tasks and opens Today in your account.

#### What moves to the account

The transfer includes (`TRANSFER_TABLES`, `apps/hub-api/src/transfer/schema.ts`): pages, tasks, boards and their labels, projects, people, repos, deliverables, meetings and notes, files (with their bytes), datasets, plots, diagrams, skills, agent roles, chats, routines, reminders, layouts and settings.

What stays on the computer: sign-ins, saved model keys, connected apps and calendar feeds (encrypted with this computer's key), agent runs and their logs, undo history and the activity ledger. Re-add keys and reconnect apps in the account.

#### Existing account data and transfer limits

The account receives rows with `POST /api/transfer/rows` and finishes with `POST /api/transfer/finish` (`transfer/import.ts`, `transfer/routes.ts`):

- Rows keep their ids. Every column naming an account becomes the receiving account, a reference to another row stays only when that row is the account's, and an id another account already uses, or that is not a plain id, gets a new id (the computer rewrites its later rows). Each row is its own savepoint: a row that fails is skipped and counted, and the batch goes on. A column the account no longer has is left out, and the rows of a table it no longer keeps (`RETIRED_TRANSFER_TABLES`: `skill_feedback`) are skipped and counted, so an older computer's move still goes through.
- Files and datasets are measured on the account: size and hash come from the bytes received, a storage key from the computer is never kept, and the bytes go where the account keeps files. The computer asks `GET /api/transfer` for the largest file the account takes and leaves bigger files (and any row over 60 MB) in its local data, saying so.
- Where the account already has the same thing, its row wins and the computer's values only fill what it left empty: a project with the same name, a person with the same email (or name), a repo, an item from the same connected app, a setting. A skill with the same slug but different text, an agent role with the same slug but another name or other instructions, and a board with the same title, are added beside it, marked *(from this computer)*; a role's skills follow their skills' ids in the account, and the account's lead role stays the only one. Today's tiles the account lacks are added to its layout. Appearance stays the account's.
- Hosted file and dataset limits apply; what does not fit stays in the local data and the app says so. Scheduled routines arrive paused.
- A transfer key (`scope: "transfer"`) reaches only `/api/transfer*`, works for 24 hours and is revoked by `/finish`. Retrying is safe: rows already moved are counted, not copied again.

The local database stays on the computer as the runner's.

### 1.4 With an account

- The window opens `appUrl` from `mode.json` (`/today`) after the start page checks it can be reached; otherwise it shows the offline page.
- On the account's pages `window.__ENSEMBLE_DESKTOP__` carries the version, platform, mode, title bar kind and zoom level, without `apiBase`. Those pages may call `show_account`, `open_in_browser`, `install_update`, `page_frame`, `reveal_download`, `zoom` and `awake` (and `app_menu` on Windows and Linux), and move, minimise, maximise and close the window (`capabilities/updates.json`, `app-menu.json`, §3.1), nothing else. The launch token stays on the bundled Hub's own origin (§3.1).
- Signing in: the login page shows **Continue in your browser**, which opens the start page's sign-in (scope `web` alone once paired). Google, GitHub and Microsoft sign-in do not complete inside an embedded window.
- Connecting an app (OAuth, or an MCP server's sign-in) opens the same Ensemble page in the system browser, where the connection finishes: providers' sign-in pages only work in a browser. The window shows the connection on return.
- The Nodes tab shows Ensemble Node in the window, as on the web (§3.1, embedded frames). Node's pages opened from anywhere in the window open there too, without reloading the Hub. Node hides its own **Open in a new window** there. When Node does not load, the tab offers **Retry** and **Open in your browser** (an app that cannot open Node's site itself sends a new window to the browser).
- The window zooms from 50% to 200% (§3.1): Cmd or Ctrl with + and -, 0 for 100%, the View menu (the ⋮ menu on Windows and Linux) or Settings › Appearance › Window. The level stays the next time the app opens.
- Saving a file (an export, a file's original, a download in Node) puts it where the platform does, the Downloads folder, and the Hub says *Saved <file> to Downloads* with **Show in Finder** (**Show in folder** on Windows and Linux). A page without that notice gets a system notification instead.
- Cloud runs ([43](43_CLOUD_RUNS.md)): the paired sidecar starts and follows them as the CLI does. Kept local only, Assign offers **This computer** under **Starts from** and the app starts the run itself. Runs carry on while the app is closed and are followed again when it opens; their record lives in the app's data folder, which updates leave in place. Cursor's cloud uses the key in Settings → Models, else `CURSOR_API_KEY`.
- Pairing follows `ensemble login`: a computer already paired with that server for the same account (by the CLI or an earlier sign-in) keeps its device; another account signing in unpairs it and pairs it for that account. The runtime asks the server whose device it is (`GET /api/devices/self`) and compares it with the `accountId` of the sign-in.

The paired sidecar reports `sessionDelete: 1`: Node's confirmed session deletion stops active jobs and removes the underlying coding agent's saved history, not project files or sign-ins. Its computer-side receipts make retries safe; native errors remain visible. Update and restart the desktop runtime before deleting sessions from the web.

Native methods: [35 §8.9](35_ENSEMBLE_NODE.md#89-session-control-from-the-card).

When paired, the bundled runtime serves Node's original-file workspace (Code API 3, desktop 0.6.4+): version-checked text saves reach the original here, and file tools and commands report owner-only file references. Browsing and web-edit switches still apply.

The Node website owns the split editor and selected-line quotes; see [35 §8.18](35_ENSEMBLE_NODE.md#818-original-files-in-the-node-workspace).

Desktop 0.6.5 reports canonical file identities and individual edit times for last-editor/session quote routing, and modification times for refreshed binary previews. These are metadata, not copies of source files.

Desktop 0.6.6 uses file-scoped protection for Node's original viewer: a safe generated file is not blocked because its parent folder also holds protected files. This does not relax the node's execution grants or access to actual secrets and runtime data.

## 5. Platforms

| Area | macOS | Windows | Linux |
| --- | --- | --- | --- |
| Desktop build | Apple silicon and Intel | arm64 and x64 | arm64 and x64 |
| CLI package | arm64 and x64 | arm64 and x64 | arm64 and x64 |
| Local database | PGlite | PGlite | PGlite |
| OS sandbox ([24](24_DESKTOP_SANDBOXING.md)) | Seatbelt | Separate sandbox account after one elevated setup; local-drive work folders | bubblewrap, else Landlock |
| Folder picker | Native dialog | Native dialog | Native dialog |
| Notifications | System permission, app running | System permission, app running | Desktop notification service and permission, app running |

A missing sandbox backend is reported explicitly. On Linux the capability depends on kernel and namespaces; Landlock does not hide Unix sockets and needs TCP rule support to turn the network off. Path and argument checks do not replace OS confinement. The terminal opens only on Ensemble's own page for a signed-in browser session; IP-address aliases are not interchangeable ([16](16_CODE_TAB.md)).

Mobile native apps, the Mac App Store and Flatpak are not targets.

## 7. Releases and updates

Root `release.json` is the version for the native app, the interface, the API and the CLI; `scripts/release-version.mjs` checks every manifest against it.

A `desktop-v<version>` tag matching `tauri.conf.json` publishes after every platform builds. `scripts/desktop-release.mjs` checks the six updater packages and their signatures, gives the two Mac archives distinct names (`Ensemble_<v>_darwin-aarch64.app.tar.gz`, `…_darwin-x86_64.app.tar.gz`) and writes `latest.json` with `darwin-aarch64`, `darwin-x86_64`, `windows-x86_64` (the x64 NSIS installer), `windows-aarch64` (the arm64 NSIS installer), `linux-x86_64` (the amd64 AppImage) and `linux-aarch64` (the aarch64 AppImage). Everything uploads to a draft release, which is then published.

Updater signing uses `TAURI_SIGNING_PRIVATE_KEY` (applied with `src-tauri/tauri.signing.json`); publishing fails without signed packages, and PR builds may omit them.

Recovery: a dispatch with `target: macos-x64` rebuilds only the Intel artifact and does not publish. On `main`, `recovery_source_run` and `recovery_intel_run` skip the builds and run `scripts/publish-desktop-recovery.mjs`, which rejects incomplete Intel runs, mismatched tag and source trees and invalid signatures.

`scripts/verify-desktop-signatures.mjs` builds a verifier from `verify-desktop-signatures.rs` with Tauri's signature library and the configured public key.

The Mac app is signed ad hoc, not with an Apple Developer ID, and is not notarized. `bundle.macOS` in `tauri.conf.json` sets `signingIdentity` to `-` (the hardened runtime off), so Tauri seals the whole `Ensemble.app` before it makes the `.dmg` and the `.app.tar.gz`; the updater signature is made over the archive of the sealed app. The signature covers the bundle only: `CuaDriver.app` inside it keeps Cua's own signature. `scripts/package-mac-dmg.mjs` refuses an app whose signature does not verify, and `scripts/verify-mac-signature.mjs` fails each macOS job unless `codesign --verify --deep --strict` passes on the built app, on the app inside each `.dmg` (mounted read-only, then detached) and on the app inside each `.app.tar.gz`. Windows and Linux builds carry no OS signature. Updater signatures authenticate in-app updates only; they do not replace Apple notarization or Authenticode.

The first time a downloaded copy opens, the system asks once:

| System | How to open it |
| --- | --- |
| macOS 15 and later | Open the app and choose **Done** on the warning, then System Settings › Privacy & Security › **Open Anyway** (under Security), and confirm |
| macOS 13 and 14 | Control-click the app in Applications, choose **Open**, then **Open** again; or **Open Anyway** as above |
| Windows | SmartScreen: **More info › Run anyway** |

Mac builds of 0.9.1 and older carry only the signature the linker puts on the executable, which seals none of the bundle, so macOS can call a downloaded copy damaged and offer only **Move to Trash**, with no **Open Anyway**. Copy the app to Applications, then in Terminal:

```bash
xattr -cr /Applications/Ensemble.app
codesign --force --sign - /Applications/Ensemble.app
```

The second command leaves out `--deep`, so `CuaDriver.app` keeps Cua's signature, which its Accessibility and Screen Recording grants follow. The download page (`apps/landing/app/download/page.tsx`, commands in `macDamagedRepair` in `lib/download.ts`) gives the same steps.

With an account (and on first run) the updater calls `GET https://api.ensemblework.com/api/desktop/update/:target/:arch/:current` (`apps/hub-api/src/routes/misc.ts`), which resolves only the latest published desktop tag, independent of CLI releases. The API validates the manifest version and official asset URLs.

Local only, it reads `https://github.com/ensemblework/ensemble/releases/latest/download/latest.json` (`mode::LOCAL_UPDATES_URL`), which works because `desktop.yml` publishes each desktop release as GitHub's latest and CLI releases never take that mark (`--latest=false`). Tauri verifies the signature either way.

### Check for and install an update

Open **Settings → Account → About Ensemble** to see the native and interface versions, check for an update and install it. The account window uses the same About page. `install_update` takes no URL or path. Active local jobs block installation (*Finish or stop your active tasks, then update again*); a successful install restarts the app.

Installs older than 0.4.0 cannot update in-app; install the current version once.

## 4. Folders

Find your local data and configuration in the operating-system folder below. These paths use the app identifier `com.ensemblework.desktop`.

| OS | Data (`api.json`, `runtime.lock`, `mode.json`, `zoom.json`, `awake.json`, `awake/`, `pglite/`, `secret.key`, `backups/`, `remote.json`, `logs/sidecar.log`, `diagnostics/`; mode 0700 on Unix) | Config (`site.json`, `motion.json`) |
|---|---|---|
| macOS | `~/Library/Application Support/com.ensemblework.desktop` | same |
| Windows | `%APPDATA%\com.ensemblework.desktop` | same |
| Linux | `$XDG_DATA_HOME/com.ensemblework.desktop` or `~/.local/share/com.ensemblework.desktop` | `$XDG_CONFIG_HOME/com.ensemblework.desktop` or `~/.config/com.ensemblework.desktop` |

Webview cookies and storage are kept by the system webview, separate from `site.json`.

## 12. Keep awake while Ensemble works

While Ensemble's runs are active on this computer, it does not sleep: not when it sits idle with the lid open, and not when the lid is closed. When the last run finishes, Ensemble waits two minutes (so a run that starts right after finds the computer awake), then lets go and the computer's own sleep settings apply: a closed laptop goes to sleep. With nothing running it sleeps as usual. Only Ensemble's own work counts; other apps are never paused or managed.

A run here is an agent run that is running on this computer (not one waiting to start or waiting for your answer), an assistant turn the web gave this computer, or a chat turn streaming from this computer (the CLI's chat included). The desktop app's runtime and the CLI runner hold sleep the same way: it is the runtime's work (§3.3), so whichever runs it, it holds.

| Setting | Default | What it does |
| --- | --- | --- |
| Keep awake while Ensemble works | On | Off: the computer sleeps as usual, runs or not |
| Also when the lid closes | On | Off: only idle sleep is held; closing the lid sleeps |
| Mute when the lid closes | On | While Ensemble keeps a closed lid awake, every sound output that is on is muted; opening the lid turns back on the outputs it muted that are still muted. A closed lid with another display on is a desk, not a bag: nothing is muted there |
| Longest hold | 2 hours | 1 to 24 hours; after it, the hold ends until the runs finish |

The settings belong to this computer, not the account: `awake.json` in the data folder (§4), shared by the app and the CLI ([`ensemble awake`](26_CLI.md#keep-the-computer-awake-while-ensemble-works)).

The hold also ends, and the computer's own sleep settings apply:

- on battery below 20% (it resumes at 23% or on power);
- when the computer runs too hot: macOS reports its thermal state as serious or critical; on Linux a thermal zone reaches its own `hot` trip point, comes within 15 °C of its `critical` one, or a processor zone reaches 95 °C; on Windows an ACPI thermal zone reaches 90 °C. Heat ends the hold until the runs finish;
- after the longest hold.

The app shows Ensemble's mark in the menu bar (macOS, and the top right on Ubuntu) or the notification area (Windows), with a dot on it while Ensemble keeps the computer awake. Its menu: the status line (*2 runs active · keeping awake*, *Idle*, or why sleep is allowed), **Keep awake while Ensemble works**, **Open Ensemble**, **Settings…** (Settings › Account › Keep awake), **Sleep now** (ends the hold and puts the computer to sleep) and **Quit Ensemble**. On Windows a click opens Ensemble and a right click shows the menu. GNOME shows tray icons through the AppIndicator extension, which Ubuntu has on. Closing the window still quits the app. The CLI runner shows the same icon without the app ([26](26_CLI.md#keep-the-computer-awake-while-ensemble-works)), and steps aside while the app's is showing.

Settings › Account › Keep awake, shown only in the app, has the four settings, the status line, and on a Mac that still needs it, **Allow** for lid close (the administrator prompt below).

macOS needs one administrator approval before it can hold a closed lid: **Allow** in Settings (macOS's own password prompt) or `ensemble awake setup` in a terminal (sudo asks for your password). It installs `/etc/sudoers.d/ensemble-awake`, which lets your user run exactly `pmset -a disablesleep 1` and `pmset -a disablesleep 0` as root, nothing else. Until then idle sleep is still held and the status says *keeping awake (not on lid close)*. To undo it: `sudo rm /etc/sudoers.d/ensemble-awake`. Linux and Windows need no administrator rights.

## 11. Limits

- With an account the window needs the network: there is no offline copy of the account. The local runtime keeps running agent tasks already on this computer.
- Local only: no sync, no other devices, no included models, no Ensemble Node, no sharing. OAuth connected apps need an OAuth app of your own.
- Local only becomes an account once, and an account does not go back. Sign-ins, model keys, connected apps and agent run history stay behind (§1.3).
- Google, GitHub and Microsoft sign-in, and connected apps' sign-ins, finish in the system browser, not inside the window.
- The Python model runtime is not bundled; plot export needs local Python with matplotlib.
- No OS code signing or notarization.
- No global capture shortcut in the main app; Quick capture is a separate app ([20](20_QUICK_CAPTURE.md)).
- OS sandbox capability varies by OS and setup and is reported explicitly ([24](24_DESKTOP_SANDBOXING.md)).
- No mobile native app.

## In the code

`apps/desktop` is a [Tauri 2](https://v2.tauri.app/) app for macOS, Windows and Linux. It opens the person's Ensemble account in its window, or keeps Ensemble entirely on the computer (§1). Either way it starts one Node sidecar (hub-api, the worker and the scheduler) on an embedded PGlite database; local only, it also serves a static export of `apps/hub-web`.

It needs no Docker, Postgres, Redis or Python model process.

The mode is written by `apps/hub-api/src/desktop/mode.ts` and read by `src-tauri/src/mode.rs`.

### Account transfer handoff

1. The start page (`#account`) asks the runtime to sign in: `POST /api/desktop/account/sign-in` starts the browser approval (`/api/cli/auth/start`) with the scopes `web` (sign the window in), `runner` (pair this computer) and `transfer` (when there is local data and **Move this computer's data** stays ticked). It signs in to the server this computer is already paired with, else `https://api.ensemblework.com`. The browser opens `/link`, where any sign-in method works; the person can untick the move there too. Without a verified email, `/link` offers **Sign in without running tasks** (`web` only); a move then stops with *Verify your email in Ensemble first* and nothing changes.
2. After approval the runtime sends the local data with a one-purpose transfer key, writes `mode.json` (`account`, `switchedAt`), pairs, turns remote tasks on, and leaves the window a one-time link.
3. The window opens `<app>/api/auth/handoff?code=…` (single use, 30 minutes), which starts a normal session and lands on Today.

### 3. Architecture

```text
Tauri window + static Hub
    → random loopback port, launch bearer token
    → hub-api sidecar: PGlite + model adapters + scheduler + workspace queue
    → workspace runner → detected OS sandbox → task commands

CLI → same discovery file and runtime lock → same sidecar
Paired host ← device token / claims / progress / bounded files → local remote loop
```

| Path | Owns |
| --- | --- |
| `apps/desktop/src-tauri/src/lib.rs` | Window and its title bar, single-instance lock, site resolution, the first screen by mode, commands |
| `src/mode.rs` | Reads `mode.json`; the local-only update address |
| `apps/desktop/ui/` | Start page: first-run choice, browser sign-in, the move to an account, offline |
| `src/desktop.rs` | Menu (Export diagnostics, Check for updates, Reload, Quit; Edit), the frame script on Windows and Linux (the menu's Ctrl+R and Ctrl+Q, the page's frame report), updater |
| `src/tray.rs` | The tray icon and its menu, and the `awake` command (§12) |
| `src/site.rs` | Navigation rules, `desktop_init_script` (API rewrite and token) |
| `src/assets.rs` | The `ensemble` protocol serving the static export |
| `src/sidecar.rs` | Starting, attaching to and stopping the sidecar |
| `src/diagnostics.rs` | Redacted diagnostics report |
| `apps/hub-api/src/desktop/main.ts` | Sidecar entry: environment, runtime lock, secret key, PATH, PGlite, `startHub` |
| `apps/hub-api/src/desktop/runtime-lock.ts`, `user-path.ts` | One runtime per data folder; the person's PATH |
| `apps/hub-api/src/desktop/mode.ts`, `account.ts` | `mode.json`; `/api/desktop/account*`, `/api/desktop/mode`, `/api/desktop/mcp`, `/api/desktop/connected` |
| `apps/hub-api/src/desktop/control/` | Desktop control for Ensemble Node and coding runs: on Linux a private agent screen (a headless GNOME Shell) and the owner's real screen, keyboard and pointer, through `apps/hub-api/desktop-helper/linux/`; on macOS the owner's screen through Cua Driver (`drivers/macos-cua.ts`), which this app carries and starts as its own responsible process ([25 §11](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#11-desktop-control-on-the-computer)) |
| `apps/hub-api/src/transfer/` | Moving local data into an account: export (computer) and import (account) |
| `apps/hub-api/src/lib/pglite-engine.ts` | PGlite open, backups, migrations |

Sandboxed commands start from TypeScript (`workspace/runner.ts`, `workspace/sandbox/spawn.ts`); there is no separate Rust execution broker.

#### 3.1 Shell and webview

Local only, the window loads the bundled Hub at `ensemble://localhost` (`http://ensemble.localhost` on Windows); with an account, the start page (`tauri://localhost`, `http://tauri.localhost` on Windows) and then the account's site; on first run, the start page.

`desktop_init_script` runs on every page but acts only on the bundled Hub's origin: there it rewrites `/api` and `/health` requests (and baked `http://127.0.0.1:4000` / `http://localhost:4000` URLs) to the sidecar's loopback port and adds the launch token. No other page sees the token. The webview has no shell or filesystem permission.

Navigation (`on_navigation`, `on_new_window` and `on_page_load` in `lib.rs`, the rules in `site.rs`): the site's own pages stay in the window, and a new window the page opens on one of them opens in the window instead; a new window on `about:` or `blob:` opens nothing (it would put that page, perhaps a frame's, in the Hub's place; saving a `blob:` file is a download and still works), and a `blob:` page that becomes the window's own gets the OS title bar; other `http`, `https`, `mailto:` and `tel:` URLs open in the system browser; `javascript:`, `file:` and other schemes are dropped. On Linux, `target="_blank"` clicks are turned into `window.open` so the same rule applies, in frames too (`frame_target_script`, after the frame's own click handlers). A move to another page of the site checks the server (`probe`, 4 s) and shows the offline page when it cannot be reached; a `blob:` download (an export) or an `about:` page has no server to check.

Embedded frames: the site's pages frame a few other sites, which load in their frames like the site's own pages (`framed` in `site.rs`):

- Ensemble Node's site, in the Nodes tab: `https://node.ensemblework.com` for the official site and `https://node-test.ensemblework.com` for `https://test.ensemblework.com`, whatever the environment says. For a developer's or self-hosted site, `ENSEMBLE_NODE_URL` (§9) names it: one http(s) origin, never the site's own. Local-only mode has no Node.
- Google's file picker with its account and API frames (`docs.google.com`, `drive.google.com`, `accounts.google.com`, `apis.google.com`, `content.googleapis.com`) and Cloudflare's check on the sign-up page (`challenges.cloudflare.com`). Google's OAuth pages (`accounts.google.com/o/oauth2/…`, `/signin/oauth…`) are not among them: they never load in a frame, so a connection's sign-in that reaches the window goes to the browser before it loads, at the address it started from.

None of them stays the window's own page:

- A new window on one of Node's pages, from the Hub or the Node frame (and on Windows a link to the whole window), opens the Hub page that shows it: `/nodes<path>`, Settings › Nodes or Routines (`hub_path_for`, the same mapping as `hubPathFor` in `apps/hub-web/lib/node-bridge.ts`). The app asks the Hub already in the window to route there itself (`window.__ENSEMBLE_HUB__.openNode`, registered by `components/shell/desktop-host.tsx` only in the app, which checks the path again and keeps the Hub's own keys such as an open peek), so the Hub, an assistant draft and the Node frame stay as they are. A Hub without it, or another page in the window, loads the page instead. A new window on one of the other sites goes to the system browser.
- On macOS and Linux the app is asked about frames and the window's own page alike, without saying which, so a framed site's page that loads as the whole window is only known as it commits (`on_page_load`, `correct_window_page`), before the title bar changes. Node's page then replaces itself with the Hub page that shows it (`location.replace`: no history entry). Any other goes to the system browser, at the address it ended on after any redirects (the first one is not known by then), and the window goes back to the page it was on: through history when that page had added an entry (the app reads `history.length` when the framed site starts to load), else by loading the page again in the framed page's place, so Back never skips a page. If the window is still on another site's page a few seconds later (judged by origin: the page stopped the load, perhaps then moving itself with `pushState`), the window gets its OS title bar and the site's home (the bundled Hub, or the start page with no site), so it never sits on another site without a way to move or close it. If it comes back more than three times in thirty seconds, the window goes home the same way without opening the browser again; a second loop within a minute stops on the app's own page, which says what happened.

Frames and the app's commands: the app's own scripts, Tauri's included, run in the window's own page only on macOS and Linux (on Linux, `frame_target_script` runs in frames too); WebView2 runs them in frames as well. Each command call is judged by the origin of the page the app attributes it to, and only the site's origin and the app's own pages have capabilities:

- A call through Tauri's own protocol, as `invoke` makes it on all three platforms, carries the calling frame's origin, so a frame is refused ("not allowed by ACL"), Windows included.
- On macOS a call through the message handler carries the frame's origin too.
- On Linux the message handler attributes every call to the window's own page, so a frame that posted there would be judged as the Hub. What stops it is the window's invoke key, which Tauri puts only in the window's own page and which a frame does not have.
- Residual risk: a framed site's page that loads as the window's own page (above) has the key while it is there. On Linux, if it forced its calls through the message handler while the window is already loading the Hub, they would be judged as the Hub until the Hub commits. That needs a script on Node's site or a Google or Cloudflare page, and reaches only what the site may call (the capabilities below), which is kept small.

Links go through Next's router, so pages switch in place. Each dynamic route (`/tasks/<id>`, `/pages/<id>`, `/files/<id>`, `/projects/<id>` and the rest) has one placeholder page in the export, `<route>/_/`; `src/assets.rs` serves it for any id, and `<route>/_/index.txt` for `<route>/<id>/index.txt`.

The page reads the real id from the address (`useDesktopParam` in `apps/hub-web/lib/desktop-param.ts`) and is keyed by it.

The window has no OS title bar: the page's top bar is the title bar, and `initialization_script` (`lib.rs`) tells every page how in `__ENSEMBLE_DESKTOP__.titleBar`.

| Platform | `titleBar` | Window |
| --- | --- | --- |
| macOS | `overlay` | `TitleBarStyle::Overlay` with the title hidden. The traffic lights sit over the page's top-left corner, centred on the 44 px top row, 16 pt in at 100% (the app places them itself, by the zoom: see Zoom below); full screen hides them. The menu stays in the menu bar. |
| Windows, Linux | `custom` | Undecorated, with the window shadow (and Windows 11's rounded corners); the edges still resize. The window has no menu bar: the page's ⋮ button opens the same menu as a pop-up (`app_menu`, kept inside the window). `frame_script` in `desktop.rs` keeps the menu's Ctrl+R (Reload) and Ctrl+Q (Quit) on every page, by the key's position when the layout types a letter of another alphabet there. |

The OS frame comes back whenever the page cannot draw it (`show_os_frame` in `lib.rs`): the title bar, and on Windows and Linux the menu bar with it; on macOS the visible title bar.

- A page from an origin without the window permissions below (any but the app's own pages, the official site and a site the person set up) gets it as it starts loading (`on_page_load`).
- Every other page says once it has loaded whether it draws the title bar (`page_frame`, from `frame_script`): one that does not, from a server whose Hub has no frameless support, gets it too. The next page that draws the title bar takes the frame away again.

The pages draw the rest. The Hub does it only when `titleBar` is set, so in a browser, and in a desktop build that keeps the OS title bar, it looks as it always has (`apps/hub-web/lib/window-frame.ts`, `components/shell/window-frame.tsx` and `.css`):

- A boot script marks `<html>` with `data-title-bar` and `data-title-bar-os` before the first paint.
- The top row moves the window and double-clicking it maximises (`data-tauri-drag-region="deep"`, so its buttons and links still work): the top bar, a peek's header and the Pages panel's header. The Activity panel, which opens inside the top bar, is left out (`data-tauri-drag-region="false"`). A screen with none of them (sign-in, onboarding, an error) gets a 32 px strip along the top that does the same.
- A layer that fills the window (a file or Code in full screen, a run's code in full screen, the run sheet, page focus, the graph and a diagram in full screen, present mode, the plot editor, the active-place gate, and the navigation drawer of a page too narrow for the sidebar) carries `data-window-layer`: it starts below the 44 px title row, and a band there (shown by a `:has()` rule while such a layer is open; no script watches the page) moves the window, under the traffic lights or the window's buttons, so none of the layer's own controls sit beneath them. A diagram's canvas-only mode stays such a layer rather than the browser's full screen of the canvas, which would cover the window's buttons. On Linux the app never asks for the browser's full screen at all (`browserFullscreenAllowed` in `apps/hub-web/lib/fullscreen.ts`): WebKitGTK stops the whole app when a page enters it, so full-screen modes fill the window. `components/shell/window-frame.test.tsx` lists every fixed layer over the top of the window, so a new one is either marked or says why not. The assistant's floating window stays below the title row.
- macOS: the sidebar keeps its top 44 px for the traffic lights, the rail widens to hold them (80 px at 100%, `--title-room`), and sign-in's brand sits below them.
- The app tells the page the window's state (`src-tauri/src/window-state.js`, `push_window_state` in `lib.rs`): the zoom, whether the window is full screen or maximised, and the room the traffic lights take. It does so when a page starts and once it has loaded, on a zoom change, and after anything that may change the window (a resize, maximise or restore, full screen in or out, focus, theme; on macOS from the window's own notifications, so once full screen has finished coming or going). The page derives its title row from that alone: the full-screen mark on `<html>` (`data-window-fullscreen`, set by the app's script, macOS only), `--title-room` and `--window-zoom`, and the Restore button on Windows and Linux (the `ensemble:window` event). It never asks the window, so a late answer cannot undo a change; an older desktop build tells it nothing, and then the page asks (`is_maximized`, `is_fullscreen`) once a resize settles.
- Windows and Linux: ⋮, minimise, maximise or restore, and close sit over the top-right corner, above everything else, so they stay reachable over dialogs; Windows 11's flat buttons with a red close, GNOME's round ones on Linux. The top bar, a full-screen peek's header and a right-hand Pages panel leave them room; a side peek opens under the top bar.

The start page (`apps/desktop/ui/`) draws the same: its header is the title bar, with the traffic lights' room on macOS and the buttons on Windows and Linux.

Zoom: the whole window zooms like a browser page, 50% to 200% in the browsers' steps (50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200), every page it shows included (the start page, the bundled Hub, the account's Hub and the Node frame in it). The webview does it (`set_zoom`), so the layout reflows, not just the text.

- Shortcuts, wherever the focus is, text fields included: Cmd (macOS) or Ctrl (Windows, Linux) with = or + (the keypad's too) zooms in, - zooms out and 0 goes back to 100%, read by the key as typed (Ctrl+Insert, the keypad's 0 with Num Lock off, stays Copy; 0 with Shift is another key, never a reset). A page's own listeners come first, as in a browser: one that takes the key keeps it, such as Code's font size (Cmd or Ctrl with Shift and = or -) or a diagram that zooms itself. On macOS the View menu (Actual Size, Zoom In, Zoom Out) answers Cmd =, - and 0, which AppKit offers it only when the page leaves them alone, in a frame too; it does not answer them typed with Shift (= is Shift+0 on a German keyboard). `frame_script` (`desktop.rs`, `src/frame.js`) takes the rest (+ and the Shift forms on macOS, all of them on Windows and Linux); should the menu and a page both answer one press, the app counts one step (`same_press` in `src/zoom.rs`: the same step from the other way in within 250 ms), deciding once the page's listeners have run (`apps/hub-web/components/shell/frame-script.test.ts` runs it in a page). On Windows and Linux the same items are in the ⋮ menu. Node's frame passes the keys the window would not hear to the Hub (`zoom` on the embed bridge), which asks the app; Google's picker and Cloudflare's check do not, so the keys do nothing while the focus is in one of those. Ctrl with the mouse wheel goes a step at a time, after the page's own elements; over Node's frame the wheel stays the frame's. A trackpad pinch is not a zoom on macOS. WebView2's own zoom (its keys, Ctrl with the wheel, pinch) stays off, so nothing goes past the bounds.
- The page never names a level: `zoom` takes `in`, `out`, `reset` or `current` and returns the level the app chose (`src/zoom.rs`). Only the pages that may draw the title bar may call it, never a frame.
- The level is kept in `zoom.json` in the data folder (§4) and applied before the window shows, so nothing flashes at 100% first.
- The Hub shows the new level for a moment under the top bar (`__ENSEMBLE_HUB__.zoomed`, `components/shell/desktop-host.tsx`), also at a bound; other pages get a small label the app draws. Settings › Appearance › Window has the same control (−, the level, +, Reset), shown only in an app that can zoom.
- The title row zooms with the page on every platform, the top bar and the band over full-window layers included.
  - macOS: the traffic lights are AppKit's and keep their size, so the app moves them itself (`src/lights.rs`, the way Electron's `setWindowButtonPosition` does; Tauri 2.12 places them only once). They stay centred on the top bar's middle, 21.5 px of the page down, and start 16 pt in at 100%, the inset scaled too but kept between 10 and 32 pt (`lights_at`, `src/zoom.rs`). The app re-applies this when the zoom changes and whenever AppKit lays the title bar out again (the window's resize, full screen, screen and focus notifications, and its theme and focus events); in full screen it leaves them to AppKit. Each time it then tells the page the room they take, measured from where they now are: the page leaves them `--title-room` (80 px at 100%; more zoomed out, as the lights do not shrink): the rail, the start page's header, and the top bar of a page too narrow for the sidebar (150% and up in a small window), which starts after them.
  - Windows and Linux: zoomed out, the title row and the window's buttons keep at least 32 px on screen, so the buttons stay easy to hit (`--window-control`, `window-frame.css`). The ⋮ menu opens under its button at any level (`app_menu` scales the point).

Downloads: a page saves a file from a `blob:` address, never a `data:` one: the window's navigation rule refuses `data:` addresses, and on Linux WebKitGTK asks that rule before it starts a download, so a `data:` download there would end with no file and nothing said. Every file the Hub saves goes through `saveBlob` (`apps/hub-web/lib/save-blob.ts`), whose `blob:` address stays a minute: in the Linux app the download starts only once the app has answered, and an address freed at the click would save nothing. A file a page saves (an export, a file's original, a download in the Node frame) goes where the platform puts it, the Downloads folder under its own name, numbered rather than over another file (`on_download`). Once it is saved the app tells the page (`__ENSEMBLE_HUB__.downloaded`), and the Hub says *Saved <file> to <folder>* with a button that shows it (`reveal_download`, which takes only the number the app gave that file, never a path, and runs off the main thread, since on Linux it waits for the file manager); a file moved, renamed or deleted since says *Could not find <file>*. A failure says *Could not save <file>* (*Could not save the file* when the platform gave no name). A page without the notice gets a system notification. Windows shows no download list of its own then.

Capabilities (`src-tauri/capabilities/`): the app's own pages (start page and bundled Hub) may call `zoom`, `shell_state` (which gives the start page the local API's port and token), `connect_to`, `install_update`, `open_sign_in` (an Ensemble `/link` page in the system browser), `open_app` (the signed-in account's site), `open_local`, `show_account`, `page_frame`, `reveal_download` and `awake`, open the folder dialog (`dialog:allow-open`) and use notifications.

The official site `https://app.ensemblework.com` may call only `install_update`, `show_account`, `open_in_browser` (its own pages and its Node site's), `page_frame`, `reveal_download`, `zoom` and `awake`.

`awake` (`src-tauri/src/tray.rs`) passes keep awake to this computer's runtime: read the status, change `enabled`, `lid`, `mute` or `maxHours` (nothing else is accepted), or the macOS setup. Sleep now is the tray's alone, never a page's. `__ENSEMBLE_DESKTOP__.awake` is true when the app reaches a local runtime, which is when Settings shows Keep awake. The tray reads `GET /api/desktop/awake` every 4 seconds; its Settings item asks the Hub to open the section (`__ENSEMBLE_HUB__.openSettings('keep-awake')`, `components/shell/desktop-host.tsx`), or loads its address in an older Hub.

Both may move the window, maximise it on a double-click, minimise, maximise and close it, and read whether it is maximised or full screen (`core:window:allow-start-dragging`, `allow-internal-toggle-maximize`, `allow-minimize`, `allow-toggle-maximize`, `allow-close`, `allow-is-maximized`, `allow-is-fullscreen`); no other window permission. On Windows and Linux both may also call `app_menu` (`capabilities/app-menu.json`); macOS has no use for it.

A site the person set up (`ENSEMBLE_SITE_URL`, a server URL saved on the start page, an account on another server, the testing site) gets the official site's list but `install_update` for its own origin, and nothing else, when the app starts with it or once the start page has reached it (`allow_site_frame` in `lib.rs`). The address a computer falls back to when no site is set (`http://localhost:3000`) gets nothing, and a link to it from a local-only window or the first-run start page opens in the system browser.

#### 3.2 Local API

The sidecar binds `127.0.0.1` on a random port with a random launch token and writes `api.json` (port, token, pid, which launcher started it, version; mode 0600) in the data folder (§4). The Context Bridge, `scripts/ensemble-hook.mjs` and the CLI read that file; without it they use `http://127.0.0.1:4000`. `ENSEMBLE_DISCOVERY_FILE` overrides the path.

The sidecar sets `ENSEMBLE_DESKTOP=1`, turns off `ENSEMBLE_DEV_AUTH_BYPASS`, uses an in-memory Redis replacement and replaces a default `ENSEMBLE_INTERNAL_TOKEN` with a random one. Local mode signs in through the desktop authorization path, not hosted signup.

#### 3.3 One runtime per computer

The desktop app and the CLI runner share the data folder, so a computer has one database, one pairing, one trusted-folder list and one sandbox setup. `runtime.lock` keeps a second sidecar off the database; the second one exits with code 75. A running sidecar checks every 30 seconds that the lock still names it, and one that finds another process named there stops its remote work, closes the database and exits 75 as well ([26 §4](26_CLI.md#use-the-cli-alongside-the-desktop-app)).

The shell attaches to a CLI runner that is already running (its `api.json` answers `/health` with its token), leaves it running on quit, and starts its own on the same port and token if that runner stops. A desktop-owned runtime stops with the app.

The packaged sidecar carries `scripts/ensemble-hook.mjs`, `scripts/ensemble-ask-mcp.mjs` and `desktop-discovery.mjs` at `app/scripts/hooks/`, on Linux the Landlock helper at `bin/landrun` (built from pinned source with Go; release builds require it), and on macOS the desktop control driver at `bin/CuaDriver.app` with `bin/CuaDriver.LICENSE` and `bin/CuaDriver.THIRD_PARTY_NOTICES.md` (`scripts/fetch-cua-driver.mjs`: Cua Driver's universal release archive at the version and SHA-256 pinned in `apps/hub-api/desktop-helper/macos/cua-driver.json`, the app copied unchanged with its publisher's signature, which the Mac build verifies with `codesign` against the pinned team; the build stops when either differs) and its launcher `bin/ensemble-disclaim` (`scripts/build-disclaim.mjs`: `apps/hub-api/desktop-helper/macos/disclaim.c` built with clang for arm64 and x86_64, signed ad hoc and run once). The launcher starts the driver as its own responsible process, so macOS asks about Accessibility and Screen Recording for Cua Driver and never for Ensemble, and nothing else the app starts inherits them. It starts only the `CuaDriver.app` beside it, as `mcp --direct` (anything else exits 64). Once Cua Driver holds its grants, any command run as the owner, an agent's own shell included, can still drive the screen through Cua Driver itself (`cua-driver serve` and `cua-driver call`, or its direct mode), outside Ensemble's floor and asks ([25 §11.9](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#119-macos-setup-and-permissions)). The macOS CLI's sidecar leaves both out (`--no-cua-driver`): a runtime the CLI started uses the installed app's. On Windows the sidecar, the app's and the CLI's alike, carries the desktop control driver at `bin/cua-driver.exe` with `bin/CuaDriver.LICENSE` and `bin/CuaDriver.THIRD_PARTY_NOTICES.md` (`scripts/fetch-cua-driver.mjs --windows <arch>`: the x64 or arm64 release zip at the SHA-256 pinned in `apps/hub-api/desktop-helper/windows/cua-driver.json`, the program taken out unchanged and checked against its own pinned SHA-256 and its Authenticode signature, valid and Cua AI, Inc.'s; the build stops when any differs). Windows has no permissions for a copy to inherit, so the CLI carries its own ([25 §11.11](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#1111-windows-setup-and-the-session-probe)); it adds about 12 MB to the zip.

#### 3.4 Storage, keys and migrations

The database is PGlite through the Prisma adapter, in `pglite/` under the data folder (`ENSEMBLE_DATA_DIR` overrides). Migrations run on launch.

Its sessions run in UTC whatever the computer's zone, as hosted Postgres does: `openPglite` (`apps/hub-api/src/lib/pglite-engine.ts`) starts PGlite with `TimeZone=UTC`, which overrides the zone `postgresql.conf` took from the computer when the database was created. Prisma stores UTC in the `timestamp(3)` columns, so `NOW()` and `CURRENT_TIMESTAMP` in raw SQL have to be UTC too.

An existing database is copied into `backups/` first (`ENSEMBLE_BACKUP_DIR` overrides); these same-disk copies are not off-machine backups. A database written by a newer build is refused: *This Ensemble database was written by a newer version of the app … Install that newer Ensemble, or restore a backup from the backups folder.*

The key that encrypts saved model keys and the device token is `secret.key` next to `pglite/`, passed as `ENSEMBLE_SECRET_KEY_FILE`. A key at hub-api's default location, `<app>/.ensemble/secret.key`, is copied there once. The install folder is never written, so a read-only or replaced install keeps its saved keys. The OS keychain is not used for this key.

The default workspace is `~/ensemble-workspace` (`ENSEMBLE_WORKSPACE_ROOT` overrides), shared with the CLI.

#### 3.5 Models, tools and PATH

The Python agent-runtime is not bundled. The sidecar answers model calls in-process (`apps/hub-api/src/runtime/`); `ENSEMBLE_INPROCESS_RUNTIME=0` switches to the Python HTTP runtime. Chat and agent tasks work with a key pasted in Settings → Assistant → Models. Plots export needs the computer's own `python3` with matplotlib.

A GUI app gets the system's bare PATH, so at start the sidecar takes the login shell's PATH and the usual install folders (`apps/hub-api/src/desktop/user-path.ts`, [26](26_CLI.md) §4). Claude Code, Codex, Cursor's agent, Copilot CLI, gh, git and node are found as in the person's terminal (on Windows, a Codex installed with npm by the native `codex.exe` beside its `codex.cmd` shim: `npmCodexProgram` in `workspace/policy.ts`), and a Codex set up with its own model provider gets the key its `config.toml` names from the login shell too.

Their subscriptions and other tools are not bundled.

Everything the CLI runner does (pairing, tasks and AI subscriptions, sessions, Ask Ensemble and chat turns, deleting sessions) runs in this same sidecar, so the app needs no CLI; only the `ensemble` terminal commands and `ensemble mcp` are the CLI's (in local only, Connect your apps gives editors this app's own MCP command, §1.2; with an account, editors use the hosted MCP or the CLI).

#### 3.6 Pairing and included models

The remote loop uses a device token and a lease, not inbound shell access. Jobs targeted at a device wait while it is offline; they never fall back to running on the host ([25](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md)).

With an account, included models run on Ensemble's server on the account's monthly credits ([33 §4](33_INCLUDED_AI.md#4-where-included-models-run)). Local only, the Hub offers none and says why, with **Move to your Ensemble account**. Credit enforcement lives on the account server; deleting local or hosted data does not renew the allowance.

#### 3.7 Dialogs, notifications, install path

Code folders use the Tauri dialog plugin (`core.invoke("plugin:dialog|open", { options })`, `apps/hub-web/lib/desktop-dialog.ts`); the chosen path still passes the API's path checks. `tauri-plugin-notification` shows reminder notifications after system permission while the app runs; browser sessions use browser notifications. Shortcuts use the host platform's modifier keys.

The sidecar receives `ENSEMBLE_INSTALL_PATH`, the installed executable. If that file stays missing for 10 minutes while the runtime survives, the next remote heartbeat stops remote tasks and assistant turns, revokes the device when reachable and forgets the pairing. An update that replaces the file within that time keeps the pairing.

The Ensemble menu's **Export diagnostics** (on Windows and Linux under the title bar's ⋮ button) writes a redacted report to `diagnostics/ensemble-diagnostics-<time>.txt` in the data folder.

### 12. Keep awake: how it holds and lets go

The engine runs in every runtime (`apps/hub-api/src/awake/`, started by `startHub` in `src/index.ts`): it checks every 5 seconds how many runs are active (`work.ts`: local `WorkspaceJob` rows that are `running`, the web's assistant turns in `remote/assistant.ts`, and `POST /api/assistant/turn` responses still open), decides with `policy.ts`, and holds with the system's own tools. The CLI's admin-only runtime only undoes what a crash left; it never holds. `ENSEMBLE_KEEP_AWAKE=off` keeps a runtime from holding at all.

| | macOS (`darwin.ts`) | Linux (`linux.ts`) | Windows (`windows.ts`) |
| --- | --- | --- | --- |
| Idle sleep | `caffeinate -i -w <runtime pid>` | A logind block inhibitor, `systemd-inhibit --what=sleep:idle`, whose command is `tail --pid=<runtime pid>`; where GNOME runs, also `gnome-session-inhibit --inhibit suspend`, as GNOME suspends on idle by its own session's inhibitors | A system-required power request that `powercfg /requests` lists with Ensemble's reason (`PowerCreateRequest`), and `SetThreadExecutionState`, in a PowerShell helper (`awake/helper.ps1`, C# compiled by `Add-Type`) |
| Lid close | `sudo -n -k pmset -a disablesleep 1` (`-k`: only the sudoers rule above counts, never a password sudo still remembers), checked with `pmset -g`, and only while `/etc/sudoers.d/ensemble-awake` exists | A second inhibitor of its own, `--what=handle-lid-switch` (logind honours it even with `LidSwitchIgnoreInhibited`), so a refusal leaves idle sleep held | The active plan's lid action set to Do nothing on AC and battery (`powercfg /setacvalueindex` and `/setdcvalueindex … SUB_BUTTONS LIDACTION 0`), the previous values put back after |
| Lid closed after the hold ends, no other display | `pmset sleepnow` | logind keeps checking a closed lid and suspends by itself | The plan's own lid action: sleep or hibernate (`SetSuspendState`) |
| Lid and displays | `ioreg` `AppleClamshellState`; displays from `NSScreen` | logind `LidClosed` and `Docked` | The lid switch power notification; external displays from `QueryDisplayConfig` |
| Battery | `pmset -g batt` | `/sys/class/power_supply` | `GetSystemPowerStatus` |
| Heat | `NSProcessInfo.thermalState` | `/sys/class/thermal` | The `Thermal Zone Information` counters |
| Mute | The default output, through AppleScript | Each output, with `pactl`, else `wpctl` | Each active output, through Core Audio |
| Guard | LaunchAgent `com.ensemblework.awake-guard` (`~/Library/LaunchAgents`), every minute | systemd user timer `ensemble-awake-guard.timer`, every minute | A per-user sign-in entry, `Ensemble Keep Awake Guard` in `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` (no admin), and the helper itself while it runs: it undoes as soon as the runtime's process is gone or its lease lapses, and the runtime takes the lid action again when it starts a new helper |

Never left awake (`journal.ts`, `guard.ts`, `engine.ts`):

1. Before a change that outlives the runtime's process (macOS `disablesleep`, the Windows lid action, muting), the runtime writes it to `awake/journal.json` in the data folder, and on macOS and Linux the same undo as `awake/restore.sh`.
2. It undoes them when the hold ends, when the runtime stops, and at the next start of any runtime after a crash. A journal that cannot be read is renamed `journal.json.unreadable-<time>`; then the runtime runs the guard's `restore.sh` and puts back safe defaults (sleep allowed on macOS, a lid action of Do nothing back to Sleep on Windows), and the guard keeps its script until that has worked.
3. While holding it renews `awake/lease` every minute, for three minutes. The guard (`awake/guard.sh` on macOS and Linux, `helper.ps1 -Guard` on Windows) undoes the recorded changes once the lease has lapsed, that is, once the runtime stopped renewing it. A closed lid is held on macOS and Windows only once the guard is in place. On Windows the helper also undoes them as soon as the runtime's process is gone or its lease lapses.
4. What is not a change (`caffeinate`, the logind inhibitor, `SetThreadExecutionState`) ends with the runtime's process.
5. A `disablesleep 1` that another tool set is left alone. Switching keep awake off removes the guard once nothing is recorded.

The local routes (`awake/index.ts`, desktop runtime only, owner only): `GET /api/desktop/awake` (settings, state, active runs, the status line both trays show, lid, battery, heat), `PUT /api/desktop/awake` (settings), `POST /api/desktop/awake/sleep` (end the hold and sleep now), `POST /api/desktop/awake/release` (the app is quitting: end the hold and put everything back before it stops the runtime), `POST /api/desktop/awake/setup` (macOS: the administrator prompt that installs the rule).

Quitting the app (its menu, the tray, Cmd or Ctrl+Q) asks its own runtime to release first and waits up to 5 seconds; after the runtime has stopped, anything still recorded is put back by the app itself (`restore_awake` in `src-tauri/src/sidecar.rs`: `restore.sh`, or the helper's restore mode on Windows). On Linux the tray needs the AppIndicator library (`libayatana-appindicator3-1`, which the `.deb` depends on); without it the app runs with no tray.

### 2. Run it

Install Rust 1.87 or newer and the Tauri system libraries (WebKitGTK 4.1 on Linux, WebView2 on Windows, the system WebKit on macOS). On Linux the Edit menu (Cut, Copy, Paste, Select All) needs libxdo: build with `libxdo-dev` (`libxdo-devel` on Fedora). From the repo root:

```bash
pnpm desktop:export              # static Hub export (ENSEMBLE_DESKTOP_EXPORT=1)
pnpm --filter @ensemble/desktop dev
```

`pnpm dev` and `pnpm --filter @ensemble/hub-web build` do not set `ENSEMBLE_DESKTOP_EXPORT`, so they are unaffected by the export. A dev build runs the sidecar from the workspace with `node --import tsx`. The window opens at 1200×800; a second launch focuses the existing window.

To point the window at the dev site instead of the bundle:

```bash
ENSEMBLE_SITE_URL=http://localhost:3000 pnpm desktop:dev
```

### 6. Build and package

```bash
pnpm desktop:export     # static Hub → apps/hub-web/out (bundled as web/)
pnpm desktop:sidecar    # Node + deployed hub-api → apps/desktop/src-tauri/resources/sidecar/
pnpm desktop:build      # tauri build
```

`pnpm desktop:sidecar` runs `scripts/assemble-desktop-sidecar.mjs`; `--dest <dir>` packs the same sidecar for the CLI. Bundles land in `apps/desktop/src-tauri/target/<target>/release/bundle/`.

`.github/workflows/desktop.yml` builds on the `desktop` branch, `desktop-v*` tags and manual dispatch (not on pull requests, [37](37_PAUSED_CHECKS.md)) (`target`: all, `macos-arm64`, `macos-x64`, `windows`, `linux`, `linux-arm64`, `windows-arm64`). `scripts/desktop-targets.mjs` defines the matrix:

| Target | Runner | Bundles | Artifact |
| --- | --- | --- | --- |
| `macos-arm64` | `macos-15` | app, dmg | `ensemble-desktop-macos-arm64` |
| `macos-x64` | `macos-15-intel` | app, then `scripts/package-mac-dmg.mjs` | `ensemble-desktop-macos-x64` |
| `windows` | `windows-latest` | msi, nsis | `ensemble-desktop-windows` |
| `linux` | `ubuntu-22.04` | deb, rpm, AppImage | `ensemble-desktop-linux` |
| `linux-arm64` | `ubuntu-22.04-arm` | deb, rpm, AppImage | `ensemble-desktop-linux-arm64` |
| `windows-arm64` | `windows-11-arm` | nsis | `ensemble-desktop-windows-arm64` |

Each target builds on a runner of its own architecture, never a cross build: the sidecar packs the runner's Node, Prisma engines and landrun, so it matches the app's architecture. Both macOS targets carry the same universal Cua Driver and a universal `ensemble-disclaim`; each Windows target carries the `cua-driver.exe` of its architecture. Both Linux runners are Ubuntu 22.04, so both builds need glibc 2.35 or newer. Tauri cannot build an MSI for arm64, so Windows on Arm gets the NSIS installer only.

Prisma 6 builds its query engine for Windows on x64 only, so the Windows arm64 sidecar (the app's, and the `windows-arm64` CLI package's, [26 §1](26_CLI.md#1-install)) carries Prisma's Rust-free client instead: `assemble-desktop-sidecar.mjs` generates it from a copy of the schema with `engineType = "client"`, and a WASM module compiles each query that the PGlite adapter runs. `apps/hub-api/src/lib/pglite-adapter.ts` wraps the adapter for that client (it finds `engineType = "client"` in the generated client's schema): bytes go to PGlite as binary, timestamps get their UTC offset, and constraint errors get the kinds that make them P2002, P2003 and the rest, as the Rust engine does. Before it finishes, the script runs the migrations on an in-memory database with that client and checks that a duplicate comes back as P2002. The hosted API and every other target keep the Rust engine.

On Linux the sidecar carries Prisma's query engines for OpenSSL 3 and 1.1 (x64: Debian/Ubuntu and RHEL/Fedora builds; arm64: one of each OpenSSL), since a build machine's own pick can be the wrong one (`LINUX_ENGINES` in `scripts/assemble-desktop-sidecar.mjs`, which also loads the OpenSSL 3 engine before it finishes).

On Linux the `.deb` depends on `libxdo3` and the `.rpm` on `libxdo` (Fedora, or EPEL on RHEL); the AppImage carries its own copy.

The Intel disk image: `package-mac-dmg.mjs` creates a compressed APFS image with the app and an Applications link, checks the app's version and signature and verifies the image, with bounded tool timeouts and no Finder automation.

On a Mac, `pnpm desktop:dmg` (`scripts/build-mac-dmg.sh`) builds a disk image for that Mac's chip, signed ad hoc like the release builds, and runs `verify-mac-signature.mjs` on it.

Download names (`apps/landing/lib/download.ts`): `Ensemble_<v>_aarch64.dmg`, `Ensemble_<v>_x64.dmg`, `Ensemble_<v>_x64-setup.exe`, `Ensemble_<v>_x64_en-US.msi`, `Ensemble_<v>_amd64.AppImage`, `Ensemble_<v>_amd64.deb` and `Ensemble-<v>-1.x86_64.rpm` (Fedora, RHEL, openSUSE); on arm64, `Ensemble_<v>_arm64-setup.exe`, `Ensemble_<v>_aarch64.AppImage`, `Ensemble_<v>_arm64.deb` and `Ensemble-<v>-1.aarch64.rpm`. The AppImages run on other distributions.

### 8. Logo, icon and motion

The shell and the exported Hub use **Woven Chorus** in Satin Gold ([BRAND](BRAND.md)). `pnpm brand:build` generates `apps/desktop/ui/ensemble-morph.js`, `morph.css`, the static fallback and the packaged icons (PNG, multi-size ICO, and ICNS with the inset macOS tile) from `packages/brand`. SVG sources: `src-tauri/icons/source/woven-chorus.svg` and `woven-chorus-macos.svg`.

After an identity change run `pnpm brand:build`, `pnpm brand:check` and `node scripts/check-icons.mjs`. The launcher icon is static.

The first connection plays Infinity after a 180 ms delay. Failure stops the loop and shows the still mark with retry guidance. The OS reduced-motion preference shows the still mark; the Hub's own Reduce motion setting is not copied into the native startup screen.

The shell keeps a copy of the Hub's motion style in `motion.json` (`expressive`; `minimal-quiet` and `minimal-dot` map to it, other values are ignored).

The tray's icons (`src-tauri/icons/tray/`: the mark, and the mark with a dot while holding; a black template for macOS, gold for a dark bar and ink for a light one) are made by `pnpm brand:build` too. The desktop app has no global shortcut; Quick capture is a separate app ([20](20_QUICK_CAPTURE.md)).

### 9. Hosted origin override

For developers and self-hosted builds. When set, the window opens this URL instead of the modes in §1, and no local runtime starts. The URL is resolved in order: runtime `ENSEMBLE_SITE_URL`, the saved value in `site.json`, then a value baked in at build time. Packaged builds bake none.

```bash
ENSEMBLE_SITE_URL=https://your-host.example pnpm desktop:build   # bake a hosted origin
```

An override uses that origin's backend and sign-in; local data is not moved (§1.3 is how a local-only computer joins an account).

`ENSEMBLE_NODE_URL=https://node.your-host.example` names a developer's or self-hosted site's Ensemble Node, so its Nodes tab loads in the window (§3.1). The app reads it when it starts, never at build time, and ignores it for the official and testing sites, which have their own, and when it is the site's own origin.

`ENSEMBLE_DESKTOP_EXTERNAL_LOG=/path/to/log` appends each URL handed to the system browser, one per line, for testing the navigation rule.

### 10. Tests

| Check | Command |
| --- | --- |
| Shell unit tests (the tray's status and the `awake` command's settings, navigation, framed sites and Node's Hub paths, the zoom's steps, bounds and file, where the traffic lights go, the init script's origin guard, modes, assets, sidecar, diagnostics) | `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml` |
| The page script's zoom keys and wheel in a page (after the page's own listeners, by the key as typed, the macOS menu's keys left to it) | `cd apps/hub-web && node --import tsx --test components/shell/frame-script.test.ts` |
| The window's state as the app tells it, in a page (in and out of full screen at 150%, maximised and restored; the page asks the window nothing) | `cd apps/hub-web && node --import tsx --test components/shell/window-frame.test.tsx` |
| Sidecar, runtime lock, user PATH, the local database in UTC on a computer in another zone; keep awake's policy, per-system readers and commands, journal, guard script and engine | `pnpm --filter @ensemble/hub-api test` |
| Keep awake for real on this computer: hold, check with the system's own tools, mute and unmute, let go, check everything is back | `cd apps/hub-api && npx tsx scripts/awake-smoke.ts [--mute]` |
| Prisma's Rust-free client on PGlite (the Windows arm64 sidecar) | `cd apps/hub-api && npx tsx --test src/lib/pglite-adapter.test.ts` |
| Moving local data into an account (ids, merges, hostile rows, the transfer key) | `cd apps/hub-api && npx tsx --test src/transfer/transfer.integration.test.ts src/routes/cli-auth.integration.test.ts` |
| WebKit and Chromium clicks against the export | `pnpm desktop:e2e` |
| Release scripts | `node --test scripts/desktop-release.test.mjs scripts/desktop-targets.test.mjs scripts/package-mac-dmg.test.mjs` |
| Installed app on a Mac | [desktop/MAC_CHECKLIST.md](desktop/MAC_CHECKLIST.md) |
| Desktop control on a Windows runner's desktop (Notepad, keys, a screenshot, the floor) | `.github/workflows/desktop-windows-smoke.yml` on pull requests that change it |
| Installed app on a Windows PC | [desktop/WINDOWS_CHECKLIST.md](desktop/WINDOWS_CHECKLIST.md) |

Sandbox escape tests on macOS Seatbelt, Linux Landlock, Linux bubblewrap and the Windows sandbox account, and the macOS escape, trust and git-gate tests with the Mac image packager check, are paused in `full-checks.yml` and run by hand ([37](37_PAUSED_CHECKS.md)).
