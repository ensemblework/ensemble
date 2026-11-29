import type { ReactNode } from "react";
import { Cascadia_Code, Fira_Code, Geist, Geist_Mono, IBM_Plex_Sans, Inter, Source_Code_Pro } from "next/font/google";
import "@/components/code/code.css";

// The fonts Code's window offers (lib/code-fonts.ts). Not preloaded: a face downloads only when it is shown.
const geist = Geist({ subsets: ["latin"], display: "swap", preload: false });
const inter = Inter({ subsets: ["latin"], display: "swap", preload: false });
const plex = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], display: "swap", preload: false });
const geistMono = Geist_Mono({ subsets: ["latin"], display: "swap", preload: false, adjustFontFallback: false });
const fira = Fira_Code({ subsets: ["latin"], display: "swap", preload: false, adjustFontFallback: false });
const cascadia = Cascadia_Code({ subsets: ["latin"], display: "swap", preload: false, adjustFontFallback: false });
const source = Source_Code_Pro({ subsets: ["latin"], display: "swap", preload: false, adjustFontFallback: false });

// On :root, so the theme window (a portal outside Code's window) shows each choice in its own face.
const FACES = `:root{${[
  ["geist", geist],
  ["inter", inter],
  ["plex", plex],
  ["geist-mono", geistMono],
  ["fira", fira],
  ["cascadia", cascadia],
  ["source", source],
]
  .map(([name, font]) => `--code-face-${name}:${(font as { style: { fontFamily: string } }).style.fontFamily};`)
  .join("")}}`;

export default function CodeLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: FACES }} />
      {children}
    </>
  );
}
