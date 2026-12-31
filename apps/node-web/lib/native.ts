/**
 * Node drawn by Ensemble's Hub without a frame (the Nodes tab's native view, `native/`): the Hub mounts Node's
 * pages in its own document, inside one element, at its own addresses (`/nodes/r/abc` for Node's `/r/abc`).
 * On the standalone site, and in the Hub's frame, nothing here is set and every helper is the browser's own.
 *
 * - `nodeRoot()`: where Node's theme lives (`data-theme`, appearance): that element, else `<html>`.
 * - `portalRoot()`: where Node's popovers, dialogs and menus mount, so they keep Node's styles.
 * - `here()` and `replaceHere()`: Node's own page (path, query, hash), read and quietly changed.
 */

export type NativeLocation = { pathname: string; search: string; hash: string };

type Native = {
  root: HTMLElement;
  portal: HTMLElement;
  location: () => NativeLocation;
  /** Changes Node's page without a new history entry or a navigation (a query flag used once). */
  replace: (path: string) => void;
  /** The standalone Node site's origin, for Open in a new window. */
  standalone: string | null;
};

let native: Native | null = null;

/** The Hub's native view mounts Node; `null` when it leaves. */
export function setNative(next: Native | null): void {
  native = next;
}

/** Whether Node is drawn inside the Hub's own document. */
export const isNative = (): boolean => native !== null;

/** The standalone site's origin in the native view (null elsewhere: the window's own is Node's). */
export const standaloneOrigin = (): string | null => native?.standalone ?? null;

export function nodeRoot(): HTMLElement {
  return native?.root ?? document.documentElement;
}

export function portalRoot(): HTMLElement {
  return native?.portal ?? document.body;
}

/** Node's own page: the Hub's address mapped back to Node's in the native view, else the window's. */
export function here(): NativeLocation {
  if (native) return native.location();
  return { pathname: window.location.pathname, search: window.location.search, hash: window.location.hash };
}

/** Node's page without `?…` keys used once, without a navigation. */
export function replaceHere(path: string): void {
  if (native) native.replace(path);
  else window.history.replaceState(null, "", path);
}
