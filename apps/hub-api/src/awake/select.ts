import type { AwakePlatform } from "./platform.js";
import { macPlatform } from "./darwin.js";
import { linuxPlatform } from "./linux.js";
import { windowsPlatform } from "./windows.js";

/** This system's way of holding sleep, or null where Ensemble has none. `dir` is `<data>/awake`. */
export function platformFor(os: NodeJS.Platform, dir: string): AwakePlatform | null {
  if (os === "darwin") return macPlatform();
  if (os === "linux") return linuxPlatform();
  if (os === "win32") return windowsPlatform({ dir });
  return null;
}
