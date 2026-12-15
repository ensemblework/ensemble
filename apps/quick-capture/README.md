# Quick Capture

A tiny tray app: press the chord anywhere, type a sentence, and it becomes a task in Ensemble. It is a [Tauri 2](https://v2.tauri.app/) app built with Cargo. It is **not** part of the pnpm workspace, so `pnpm` scripts do not build it. Full guide: [docs/20_QUICK_CAPTURE.md](../../docs/20_QUICK_CAPTURE.md).

## Run

```bash
cargo run --manifest-path apps/quick-capture/src-tauri/Cargo.toml -- --check   # prints this OS's chord, opens no window
cargo run --manifest-path apps/quick-capture/src-tauri/Cargo.toml
```

The popup sends the sentence to `POST /api/capture` on loopback, so a local `hub-api` must be running. `apps/hub-api/src/cowork/capture.ts` turns the sentence into a task; the shell does no parsing.

## Layout

| Path | What it holds |
| --- | --- |
| `src-tauri/src/main.rs`, `lib.rs` | Tray, popup window and the call to the API |
| `src-tauri/src/chord.rs` | The global shortcut for each OS, read from `packages/shared-types/src/capture-chord.json` |
| `src-tauri/capabilities/`, `permissions/` | What the popup page may call |
| `ui/` | The popup (`index.html`, `app.js`, `app.css`) |
