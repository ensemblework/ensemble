export const APPEARANCE_KEY = "node.appearance.v1";
export const MODES = ["system", "light", "dark"] as const;
/** A theme's surfaces and text, as RGB triplets for `rgb(var(--x) / alpha)`. */
export type PaletteTones = { bg: string; sidebar: string; panel: string; raised: string; bubble: string; line: string; ink: string; muted: string; faint: string };
export const SURFACES = ["bg", "sidebar", "panel", "raised", "bubble"] as const;
export const TEXTS = ["ink", "muted", "faint"] as const;
const TONE_KEYS = [...SURFACES, "line", ...TEXTS] as const;

/**
 * Neutral is the default: the greys of Ensemble's Agents tab (after ORCA). Deep Petrol is Ensemble's
 * main palette. Its id was "ensemble" while it was the default here, so an old saved choice falls
 * back to Neutral.
 */
export const PALETTES: ReadonlyArray<{ id: string; name: string; light: PaletteTones; dark: PaletteTones }> = [
  {
    id: "neutral", name: "Neutral",
    dark: { bg: "20 20 20", sidebar: "27 27 27", panel: "31 31 31", raised: "38 38 38", bubble: "37 37 37", line: "45 45 45", ink: "237 237 237", muted: "163 163 163", faint: "140 140 140" },
    light: { bg: "255 255 255", sidebar: "250 250 250", panel: "255 255 255", raised: "244 244 244", bubble: "241 241 241", line: "229 229 229", ink: "10 10 10", muted: "92 92 92", faint: "107 107 107" },
  },
  {
    id: "petrol", name: "Deep Petrol",
    dark: { bg: "16 40 43", sidebar: "13 34 37", panel: "23 50 54", raised: "30 58 62", bubble: "27 55 59", line: "39 60 62", ink: "242 240 233", muted: "174 195 191", faint: "145 177 174" },
    light: { bg: "244 241 234", sidebar: "235 230 220", panel: "255 252 247", raised: "247 243 236", bubble: "236 232 224", line: "222 219 213", ink: "28 25 21", muted: "90 83 76", faint: "104 97 89" },
  },
  {
    id: "graphite", name: "Graphite",
    dark: { bg: "17 21 27", sidebar: "20 24 31", panel: "23 28 36", raised: "32 38 48", bubble: "30 36 46", line: "48 57 70", ink: "242 244 248", muted: "176 186 201", faint: "140 150 166" },
    light: { bg: "244 246 248", sidebar: "248 250 252", panel: "255 255 255", raised: "237 240 244", bubble: "237 240 244", line: "216 222 230", ink: "24 33 47", muted: "72 85 106", faint: "92 104 122" },
  },
  {
    id: "juniper", name: "Juniper",
    dark: { bg: "24 32 28", sidebar: "21 29 25", panel: "29 42 34", raised: "40 54 44", bubble: "36 49 40", line: "55 72 59", ink: "238 243 232", muted: "195 207 185", faint: "150 166 140" },
    light: { bg: "244 245 236", sidebar: "239 241 230", panel: "253 254 246", raised: "236 240 228", bubble: "234 238 225", line: "215 223 207", ink: "40 55 42", muted: "76 92 70", faint: "86 102 80" },
  },
];
export const ACCENTS = [
  { id: "gold", name: "Satin Gold", dark: "#D7B56F", light: "#876324" },
  { id: "indigo", name: "Indigo", dark: "#9E94FF", light: "#5346D6" },
  { id: "tide", name: "Tide", dark: "#5DCEC6", light: "#0F766E" },
  { id: "rose", name: "Rose", dark: "#F0A0B8", light: "#BE185D" },
  { id: "moss", name: "Moss", dark: "#A9CC7E", light: "#3F6B24" },
] as const;
export const DOODLES = [
  { id: "none", name: "Plain" },
  { id: "constellation", name: "Constellation" },
  { id: "orbits", name: "Orbits" },
  { id: "botanical", name: "Botanical" },
  { id: "jot", name: "Little things" },
] as const;

export type Appearance = {
  mode: typeof MODES[number];
  palette: string;
  accent: typeof ACCENTS[number]["id"];
  doodle: typeof DOODLES[number]["id"];
  motion: "subtle" | "off";
};
export const DEFAULT_APPEARANCE: Appearance = { mode: "system", palette: "neutral", accent: "gold", doodle: "none", motion: "subtle" };
const allowed = {
  mode: MODES,
  palette: PALETTES.map(row => row.id),
  accent: ACCENTS.map(row => row.id),
  doodle: DOODLES.map(row => row.id),
  motion: ["subtle", "off"],
};

export function normaliseAppearance(value: unknown): Appearance {
  const row = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const result = { ...DEFAULT_APPEARANCE };
  for (const key of Object.keys(allowed) as (keyof Appearance)[]) {
    if ((allowed[key] as readonly unknown[]).includes(row[key])) Object.assign(result, { [key]: row[key] });
  }
  return result;
}

const rgb = (hex: string) => `${parseInt(hex.slice(1, 3), 16)} ${parseInt(hex.slice(3, 5), 16)} ${parseInt(hex.slice(5, 7), 16)}`;
export const APPEARANCE_STYLES = [
  ...PALETTES.flatMap(palette => (["light", "dark"] as const).map(mode =>
    `:root[data-palette="${palette.id}"][data-theme="${mode}"]{${TONE_KEYS.map(key => `--${key}:${palette[mode][key]}`).join(";")}}`)),
  ...ACCENTS.flatMap(accent => (["light", "dark"] as const).map(mode =>
    `:root[data-accent="${accent.id}"][data-theme="${mode}"]{--accent:${rgb(accent[mode])};--accent-ink:${mode === "light" ? "255 255 255" : "20 18 15"}}`)),
].join("\n");

// Paint saved preferences before hydration; the provider reports storage errors once mounted.
export const APPEARANCE_SCRIPT = `(()=>{let saved={};try{saved=JSON.parse(localStorage.getItem(${JSON.stringify(APPEARANCE_KEY)})||"{}")||{}}catch{console.warn("Node appearance could not be restored.")}const root=document.documentElement;const defaults=${JSON.stringify(DEFAULT_APPEARANCE)};const allowed=${JSON.stringify(allowed)};for(const key of Object.keys(defaults))root.dataset[key]=allowed[key].includes(saved[key])?saved[key]:defaults[key];root.dataset.theme=root.dataset.mode==="system"?(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"):root.dataset.mode})()`;
