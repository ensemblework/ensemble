#!/usr/bin/env node
/**
 * Copies Excalidraw's fonts into public/excalidraw-assets/fonts so the whiteboard never loads them from a CDN
 * (the desktop app works offline, and drawing calls no third party). Excalidraw reads them from
 * `window.EXCALIDRAW_ASSET_PATH` (components/whiteboard/load-canvas.tsx sets "/excalidraw-assets/").
 *
 * The npm package ships no font licences, so each family's LICENSE.txt is written from the font's own name
 * table (its copyright and licence description, read from the WOFF2 file) and the licence text it names
 * (scripts/font-licenses). A family whose licence is not one of those stops the copy.
 *
 *   node scripts/excalidraw-assets.mjs           copy (after upgrading @excalidraw/excalidraw)
 *   node scripts/excalidraw-assets.mjs --check   exit 1 when the copy differs from the installed package
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, "..");
const target = join(app, "public", "excalidraw-assets", "fonts");
const manifestPath = join(app, "public", "excalidraw-assets", "manifest.json");
// The package's `exports` hides package.json from require.resolve: read it from hub-web's own node_modules link.
const packageRoot = join(app, "node_modules", "@excalidraw", "excalidraw");
const packageJson = join(packageRoot, "package.json");
const version = JSON.parse(readFileSync(packageJson, "utf8")).version;
const pinned = JSON.parse(readFileSync(join(app, "package.json"), "utf8")).dependencies["@excalidraw/excalidraw"];
const source = join(packageRoot, "dist", "prod", "fonts");

const LICENSE_TEXTS = {
  "OFL-1.1": readFileSync(join(here, "font-licenses", "OFL-1.1.txt"), "utf8"),
  MIT: readFileSync(join(here, "font-licenses", "MIT.txt"), "utf8"),
  "GPL-2.0-with-font-exception": readFileSync(join(here, "font-licenses", "GPL-2.0.txt"), "utf8"),
};

/** The GPL font exception (FSF), which the Liberation 1.x fonts carry with GPL-2.0. */
const FONT_EXCEPTION = [
  "As a special exception, if you create a document which uses this font, and embed this font or unaltered",
  "portions of this font into the document, this font does not by itself cause the resulting document to be",
  "covered by the GNU General Public License. This exception does not however invalidate any other reasons why",
  "the document might be covered by the GNU General Public License. If you modify this font, you may extend this",
  "exception to your version of the font, but you are not obligated to do so. If you do not wish to do so, delete",
  "this exception statement from your version.",
].join("\n");

/**
 * Families whose font file names no licence it is under: the licence upstream states, and where. Checked by hand
 * when Excalidraw is upgraded; a family missing from both its file and this list stops the copy.
 */
const STATED = {
  Excalifont: { license: "OFL-1.1", source: "As Excalidraw states in packages/excalidraw/fonts/Excalifont/index.ts and at https://plus.excalidraw.com/excalifont" },
  Xiaolai: { license: "OFL-1.1", source: "As Excalidraw states in packages/excalidraw/fonts/Xiaolai/index.ts, and LXGW at https://github.com/lxgw/kose-font" },
  Liberation: {
    license: "GPL-2.0-with-font-exception",
    source: "This file is Liberation Sans 1.05 by Red Hat, Inc.; the Liberation 1.x fonts were released under the GNU GPL version 2 with the font exception (Liberation 2.x moved to the SIL Open Font License)",
  },
};

/** WOFF2's known table tags, by their index in the table directory (WOFF2 spec, 5.1). */
const KNOWN_TAGS = ["cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep", "CFF ", "VORG", "EBDT", "EBLC", "gasp", "hdmx", "kern", "LTSH", "PCLT", "VDMX", "vhea", "vmtx", "BASE", "GDEF", "GPOS", "GSUB", "EBSC", "JSTF", "MATH", "CBDT", "CBLC", "COLR", "CPAL", "SVG ", "sbix", "acnt", "avar", "bdat", "bloc", "bsln", "cvar", "fdsc", "feat", "fmtx", "fvar", "gvar", "hsty", "just", "lcar", "mort", "morx", "opbd", "prop", "trak", "Zapf", "Silf", "Glat", "Gloc", "Feat", "Sill"];

function base128(bytes, offset) {
  let value = 0;
  for (let index = 0; index < 5; index += 1) {
    const byte = bytes[offset.at++];
    value = value * 128 + (byte & 0x7f);
    if (!(byte & 0x80)) return value;
  }
  throw new Error("Bad UIntBase128 in a WOFF2 table directory.");
}

/** The name table's strings of a WOFF2 font, by name id (0 copyright, 13 licence description, 14 licence URL). */
export function woff2Names(bytes) {
  if (bytes.toString("latin1", 0, 4) !== "wOF2") throw new Error("Not a WOFF2 font.");
  const numTables = bytes.readUInt16BE(12);
  const totalCompressedSize = bytes.readUInt32BE(20);
  const offset = { at: 48 };
  const tables = [];
  for (let index = 0; index < numTables; index += 1) {
    const flags = bytes[offset.at++];
    const tagIndex = flags & 0x3f;
    const transform = flags >> 6;
    let tag;
    if (tagIndex === 63) {
      tag = bytes.toString("latin1", offset.at, offset.at + 4);
      offset.at += 4;
    } else tag = KNOWN_TAGS[tagIndex];
    const length = base128(bytes, offset);
    // glyf and loca are transformed unless their version is 3; any other table only when its version is not 0.
    const transformed = tag === "glyf" || tag === "loca" ? transform !== 3 : transform !== 0;
    const stored = transformed ? base128(bytes, offset) : length;
    tables.push({ tag, stored });
  }
  if (bytes.readUInt32BE(4) === 0x74746366) throw new Error("WOFF2 font collections are not read here.");
  const data = brotliDecompressSync(bytes.subarray(offset.at, offset.at + totalCompressedSize));
  let at = 0;
  let name = null;
  for (const table of tables) {
    if (table.tag === "name") name = data.subarray(at, at + table.stored);
    at += table.stored;
  }
  if (!name) return {};
  const count = name.readUInt16BE(2);
  const strings = name.readUInt16BE(4);
  const found = {};
  for (let index = 0; index < count; index += 1) {
    const record = 6 + index * 12;
    const platform = name.readUInt16BE(record);
    const language = name.readUInt16BE(record + 4);
    const id = name.readUInt16BE(record + 6);
    const length = name.readUInt16BE(record + 8);
    const start = strings + name.readUInt16BE(record + 10);
    const raw = name.subarray(start, start + length);
    let text;
    if (platform === 3 || platform === 0) text = Buffer.from(raw).swap16().toString("utf16le");
    else if (platform === 1) text = raw.toString("latin1");
    else continue;
    // Prefer Windows English, then anything.
    const english = platform === 3 && language === 0x409;
    if (!found[id] || english) found[id] = text.trim();
  }
  return found;
}

/** The licence a font names in its own name table (description, URL, or a copyright field that holds the whole text). */
function licenseOf(names) {
  const text = `${names[13] ?? ""} ${names[14] ?? ""}`;
  if (/open font license|openfontlicense\.org|scripts\.sil\.org\/OFL|\bOFL\b/i.test(text)) return "OFL-1.1";
  if (/\bMIT\b/.test(text) || /^MIT License/.test(names[0] ?? "")) return "MIT";
  return null;
}

function filesUnder(root) {
  if (!existsSync(root)) return [];
  const out = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(path));
    else out.push(path);
  }
  return out.sort();
}

function digest(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

const LICENSE_NAMES = { "OFL-1.1": "the SIL Open Font License, Version 1.1", MIT: "the MIT License", "GPL-2.0-with-font-exception": "the GNU General Public License, version 2, with the font exception below" };

function licenseText(family, names, license, stated) {
  const header = `${family}, from @excalidraw/excalidraw ${version} (dist/prod/fonts/${family}).`;
  // A font whose copyright field is the whole licence (Comic Shanns' MIT text) is copied as it is.
  if (/Permission is hereby granted/.test(names[0] ?? "")) return `${header}\n\n${names[0].trim()}\n`;
  const copyright = (names[0] ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const lines = [
    header,
    "",
    ...(copyright.length ? copyright : ["The font states no copyright notice."]),
    "",
    ...(stated ? [`Licensed under ${LICENSE_NAMES[license]}. ${stated}.`] : [names[13] || `Licensed under ${LICENSE_NAMES[license]}.`, ...(names[14] ? [names[14]] : [])]),
    "",
    ...(license === "GPL-2.0-with-font-exception" ? [FONT_EXCEPTION, ""] : []),
    LICENSE_TEXTS[license].trimEnd(),
    "",
  ];
  return lines.join("\n");
}

/** What the copy should hold: each font file's hash, and each family's licence text. */
function plan() {
  if (version !== pinned) throw new Error(`hub-web pins @excalidraw/excalidraw ${pinned}, but ${version} is installed. Run pnpm install.`);
  const families = readdirSync(source, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const fonts = {};
  const licenses = {};
  for (const family of families) {
    const files = filesUnder(join(source, family));
    for (const file of files) {
      if (!file.endsWith(".woff2")) throw new Error(`${relative(source, file)} is not a .woff2 file: the desktop asset server serves woff2 and woff only.`);
      fonts[relative(source, file)] = digest(file);
    }
    const names = woff2Names(readFileSync(files[0]));
    const own = licenseOf(names);
    const stated = own ? null : STATED[family];
    const license = own ?? stated?.license;
    if (!license) throw new Error(`${family}: the font names no licence this script knows (${names[13] ?? "none"}). Find what upstream states and add it to STATED.`);
    licenses[family] = { license, text: licenseText(family, names, license, stated?.source) };
  }
  return { fonts, licenses };
}

const { fonts, licenses } = plan();
const manifest = {
  package: "@excalidraw/excalidraw",
  version,
  families: Object.fromEntries(Object.entries(licenses).map(([family, entry]) => [family, entry.license])),
  files: Object.keys(fonts).length,
};

if (process.argv.includes("--check")) {
  const problems = [];
  const have = new Set(filesUnder(target).map((file) => relative(target, file)));
  for (const [file, hash] of Object.entries(fonts)) {
    if (!have.has(file)) problems.push(`missing ${file}`);
    else if (digest(join(target, file)) !== hash) problems.push(`changed ${file}`);
    have.delete(file);
  }
  for (const [family, entry] of Object.entries(licenses)) {
    const file = join(family, "LICENSE.txt");
    if (!have.has(file) || readFileSync(join(target, file), "utf8") !== entry.text) problems.push(`licence of ${family} out of date`);
    have.delete(file);
  }
  for (const extra of have) problems.push(`extra ${extra}`);
  if (!existsSync(manifestPath) || readFileSync(manifestPath, "utf8") !== `${JSON.stringify(manifest, null, 2)}\n`) problems.push("manifest.json out of date");
  if (problems.length) {
    console.error(`public/excalidraw-assets differs from @excalidraw/excalidraw ${version}:\n  ${problems.slice(0, 20).join("\n  ")}\nRun: node apps/hub-web/scripts/excalidraw-assets.mjs`);
    process.exit(1);
  }
  console.log(`excalidraw-assets: ${Object.keys(fonts).length} fonts in ${Object.keys(licenses).length} families match ${version}.`);
} else {
  rmSync(target, { recursive: true, force: true });
  for (const file of Object.keys(fonts)) {
    mkdirSync(dirname(join(target, file)), { recursive: true });
    copyFileSync(join(source, file), join(target, file));
  }
  for (const [family, entry] of Object.entries(licenses)) writeFileSync(join(target, family, "LICENSE.txt"), entry.text);
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const bytes = Object.keys(fonts).reduce((sum, file) => sum + statSync(join(target, file)).size, 0);
  console.log(`Copied ${Object.keys(fonts).length} fonts (${(bytes / 1048576).toFixed(1)} MB) in ${Object.keys(licenses).length} families from @excalidraw/excalidraw ${version}.`);
  for (const [family, entry] of Object.entries(licenses)) console.log(`  ${family}: ${entry.license}`);
}
