/**
 * How the hard floor compares names where disks find a file in any case. macOS's default volumes (APFS, HFS+) and
 * Windows (NTFS) are case-insensitive, so `cat ~/.SSH/id_rsa` opens `~/.ssh/id_rsa`, and a path that does not exist yet
 * (`echo x > ~/.ZSHRC`) is the start-up file the shell reads. The floor's checks that refuse compare such paths a
 * second time with case folded, which only adds refusals; the run's own folder is still matched as written, so a
 * case-sensitive volume gains refusals only. Linux compares names exactly. This module imports nothing from the guard
 * or data-denies.ts, which both import it.
 */
import { isAbsolute, relative } from "node:path";

/** Whether this platform's default disks find names in any case: macOS and Windows. */
export function caseInsensitiveDisks(platform: string = process.platform): boolean {
  return platform === "darwin" || platform === "win32";
}

/**
 * A path as a case-insensitive disk compares it: composed (NFC) and case folded through upper case, so the
 * Kelvin sign and the long s (`ſ`) fold to `k` and `s` as Unicode folds them. Folding further than a disk does only
 * adds refusals.
 */
export function foldCase(path: string): string {
  return path.normalize("NFC").toUpperCase().toLowerCase();
}

function inside(root: string, candidate: string, allowEqual: boolean): boolean {
  const rel = relative(root, candidate);
  if (rel === "") return allowEqual;
  return !rel.startsWith("..") && !isAbsolute(rel);
}

/**
 * Whether `candidate` is `root` or in it, as written or, where disks find names in any case, with both folded. Only
 * for checks that refuse: a match in another case is the same folder on such a disk.
 */
export function withinAnyCase(root: string, candidate: string, allowEqual = true, platform: string = process.platform): boolean {
  if (inside(root, candidate, allowEqual)) return true;
  return caseInsensitiveDisks(platform) && inside(foldCase(root), foldCase(candidate), allowEqual);
}

/**
 * On macOS the start-up volume's data is also reached through `/System/Volumes/Data` (`/System/Volumes/Data/Users/me`
 * is `/Users/me`), and following links does not change that name. The path without that start, or null when it has
 * none. Checks that refuse judge both names, on every platform, which only adds refusals.
 */
export function dataVolumeAlias(path: string): string | null {
  const match = /^\/System\/Volumes\/Data(?=\/|$)/i.exec(path.normalize("NFC"));
  if (!match) return null;
  return path.normalize("NFC").slice(match[0].length) || "/";
}
