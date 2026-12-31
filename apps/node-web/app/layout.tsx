import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import "@ensemble/brand/motion.css";
import "@ensemble/brand/web-activity.css";
import { Providers } from "./providers";
import { PRODUCT_NAME, TESTING } from "@node/lib/config";
import { APPEARANCE_SCRIPT, APPEARANCE_STYLES } from "@node/lib/appearance";
import { EMBED_SCRIPT } from "@node/lib/embed";

// Geist for the interface and SF Mono (Geist Mono where it is missing) for code, as in Ensemble's Agents tab.
const sans = Geist({ subsets: ["latin"], display: "swap", variable: "--font-sans" });
const mono = Geist_Mono({ subsets: ["latin"], display: "swap", variable: "--font-geist-mono" });

export const metadata: Metadata = {
  title: { default: PRODUCT_NAME, template: `%s · ${PRODUCT_NAME}` },
  description: "Your AI teammates, working on your own computer, in rooms with your people.",
  applicationName: PRODUCT_NAME,
  // The testing website is for the team, not for search engines.
  ...(TESTING ? { robots: { index: false, follow: false } } : {}),
  icons: { icon: "/brand/woven-micro.svg", apple: "/brand/woven-satin.svg" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#141414" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <style dangerouslySetInnerHTML={{ __html: APPEARANCE_STYLES }} />
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_SCRIPT }} />
        {/* Inside Ensemble's Nodes tab (lib/embed.ts): after the appearance, so the host's mode wins. */}
        <script dangerouslySetInnerHTML={{ __html: EMBED_SCRIPT }} />
      </head>
      <body className="font-sans">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
