# Desktop app (`@ensemble/desktop`)

The Ensemble app for macOS, Windows and Linux. It is a [Tauri 2](https://v2.tauri.app/) shell around a static export of the Hub (`apps/hub-web`) and a Node sidecar that runs `hub-api` on the computer. Full design: [docs/DESKTOP.md](../../docs/DESKTOP.md); sandboxing: [docs/24](../../docs/24_DESKTOP_SANDBOXING.md).

## Run

Needs Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS, plus the repo's Node and pnpm setup ([AGENTS.md](../../AGENTS.md#setup)).

```bash
pnpm desktop:dev                                         # tauri dev; the sidecar runs from the workspace with node --import tsx
ENSEMBLE_SITE_URL=http://localhost:3000 pnpm desktop:dev # point the window at a running Hub
```

Release-style build, from the repo root:

```bash
pnpm desktop:export    # static Hub export (ENSEMBLE_DESKTOP_EXPORT=1) into apps/hub-web/out, bundled as web/
pnpm desktop:sidecar   # Node + deployed hub-api into src-tauri/resources/sidecar/
pnpm desktop:build     # tauri build; bundles land in src-tauri/target/<target>/release/bundle/
pnpm desktop:dmg       # macOS only: a disk image for this Mac's chip
```

`pnpm dev` and `pnpm --filter @ensemble/hub-web build` do not set `ENSEMBLE_DESKTOP_EXPORT`, so the export does not affect them.

## Layout

| Path | What it holds |
| --- | --- |
| `src-tauri/src/lib.rs`, `main.rs` | App setup, window, commands, the `__ENSEMBLE_DESKTOP__` initialisation script |
| `src-tauri/src/sidecar.rs` | Starts and watches the Node sidecar |
| `src-tauri/src/mode.rs`, `site.rs` | Local or hosted mode, and which origin the window opens |
| `src-tauri/src/desktop.rs`, `lights.rs`, `zoom.rs` | Window chrome, title bar and zoom |
| `src-tauri/src/tray.rs`, `icons/tray/` | The tray icon (keep awake's status, switch, Settings, Sleep now, Quit) and the `awake` command ([DESKTOP §12](../../docs/DESKTOP.md#12-keep-awake-while-ensemble-works)) |
| `src-tauri/src/assets.rs`, `diagnostics.rs` | Bundled assets and the diagnostics report |
| `src-tauri/src/frame.js`, `window-state.js` | Scripts injected into pages |
| `src-tauri/capabilities/`, `permissions/` | What each origin may call. Change these with care: they are the security boundary ([DESKTOP §3.1](../../docs/DESKTOP.md)) |
| `src-tauri/tauri.conf.json` | Bundle, updater and window settings |
| `ui/` | The start page: first-run choice, browser sign-in, the move to an account, offline. `pnpm brand:build` generates `ensemble-morph.js` and `morph.css` here |

## Test

| What | Command |
| --- | --- |
| WebKit and Chromium clicks against the export | `pnpm desktop:e2e` |
| Rust compiles | `cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml` |
| Rust unit tests (CI runs the tray's on the Linux build) | `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --lib` |

CI builds the app in `.github/workflows/desktop.yml` (on a `desktop-v*` tag, a push to the `desktop` branch, or by hand) and smoke-tests Windows in `desktop-windows-smoke.yml`.
