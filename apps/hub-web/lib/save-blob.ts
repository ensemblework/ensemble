/**
 * Every file the Hub saves goes through here: a `blob:` address on a `download` link. Never a `data:` address: the
 * desktop app's window refuses those, and on Linux WebKitGTK asks it before a download starts (docs/DESKTOP.md §3.1).
 * The address stays a minute, not a moment: in the Linux app the download only starts once the app has answered,
 * and an address freed before that saves nothing.
 */
export const SAVE_URL_KEPT_MS = 60_000;

export function saveBlob(blob: Blob, name: string): void {
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), SAVE_URL_KEPT_MS);
}
