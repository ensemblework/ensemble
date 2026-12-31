import type { Config } from "tailwindcss";
import plugin from "tailwindcss/plugin";

const rgb = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  // Relative to this file: the Hub builds Node's styles from its own folder too.
  content: { relative: true, files: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}", "./native/**/*.{ts,tsx}", "../../packages/node-document-viewers/src/**/*.{ts,tsx}"] },
  // `hover:` only where a pointer can hover: a tap on a phone never leaves a row looking selected.
  future: { hoverOnlyWhenSupported: true },
  theme: {
    extend: {
      colors: {
        bg: rgb("bg"),
        sidebar: rgb("sidebar"),
        panel: rgb("panel"),
        raised: rgb("raised"),
        bubble: rgb("bubble"),
        line: rgb("line"),
        ink: rgb("ink"),
        muted: rgb("muted"),
        faint: rgb("faint"),
        accent: rgb("accent"),
        "accent-ink": rgb("accent-ink"),
        ok: rgb("ok"),
        warn: rgb("warn"),
        danger: rgb("danger"),
        private: rgb("private"),
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono-stack)", "ui-monospace", "monospace"],
      },
      fontSize: {
        "2xs": ["0.6875rem", { lineHeight: "1rem" }],
      },
      boxShadow: {
        // Elevation as light falls on it: a hairline ring for the edge, then a soft drop.
        pop: "0 0 0 1px rgb(var(--line) / .9), 0 12px 32px -8px rgb(0 0 0 / .45), 0 2px 6px rgb(0 0 0 / .18)",
        float: "0 0 0 1px rgb(var(--line) / .7), 0 6px 20px -6px rgb(0 0 0 / .35)",
      },
      transitionTimingFunction: {
        out: "cubic-bezier(0.2, 0, 0, 1)",
      },
    },
  },
  // `embed:` styles apply inside Ensemble's Nodes tab (`<html data-embed>`, set before the first paint).
  plugins: [plugin(({ addVariant }) => addVariant("embed", ":root[data-embed] &"))],
} satisfies Config;
