/**
 * Which listing is the product asked for (`browser_shop`). Stores name one product in many ways ("PS5",
 * "PlayStation®5"); a model number or a chassis says which model it is and whether it has a disc drive
 * when the title does not (CFI-2116A01Y is the Slim with a drive); bundles, accessories, other devices and
 * look-alikes are kept apart. Each offer gets a fit (`match`, `close`, `other`) and a sentence saying why.
 * A product family the table below does not know is matched by its words.
 */
import type { Offer } from "./offers.js";

export type Fit = "match" | "close" | "other";
export type OfferMatch = { fit: Fit; why: string };

type Drive = "disc" | "digital";
type Model = { id: string; label: string; meaning: string };

type Family = {
  id: string;
  /** How the owner says it ("PS5"). */
  label: string;
  /** Its name in a title or a query, as stores write it. */
  name: RegExp;
  /** What a store's own search finds the product itself with, when the words asked find nothing. */
  broad: string;
  /** Words that say a listing is the thing itself, not something for it. */
  itself: RegExp;
  models: Array<Model & { words: RegExp }>;
  /** A model number: the model and drive it stands for. */
  code: (title: string) => { text: string; model?: string; drive?: Drive } | null;
  /** A chassis letter ("E Chassis"): the model it is. */
  chassis?: (title: string) => { text: string; model: string } | null;
};

const PS5_NAME = String.raw`(?:ps[\s-]?5|play[\s-]?station[\s-]?5)(?!\d)`;

const FAMILIES: readonly Family[] = [
  {
    id: "ps5",
    label: "PS5",
    name: new RegExp(String.raw`\b${PS5_NAME}`, "i"),
    broad: "PS5 console",
    itself: new RegExp(String.raw`\bconsole\b|\bcfi[-\s]?\d{4}|\b(?:disc|digital) edition\b|\b[a-f][\s-]?chassis\b|\b${PS5_NAME}\s*\(?(?:slim|pro)\b`, "i"),
    models: [
      { id: "slim", label: "Slim", meaning: "the Slim", words: /\bslim\b/i },
      { id: "pro", label: "Pro", meaning: "the PS5 Pro", words: new RegExp(String.raw`\b${PS5_NAME}\s*pro\b`, "i") },
      { id: "original", label: "original model", meaning: "the original model", words: /\b(?:original|launch|fat) (?:model|edition|ps5|console)\b/i },
    ],
    // CFI-1xxx is the 2020 model, 2xxx the Slim, 7xxx the Pro; A has a disc drive, B is digital.
    code: (title) => {
      const found = /\bCFI[-\s]?([127])\d{3}\s?([AB])?(?:\d{2}[A-Z]?)?\b/i.exec(title);
      if (!found) return null;
      const model = { "1": "original", "2": "slim", "7": "pro" }[found[1]!];
      const drive = found[2] ? (found[2].toUpperCase() === "A" ? "disc" : "digital") : undefined;
      return { text: found[0].toUpperCase().replace(/\s/g, ""), ...(model ? { model } : {}), ...(drive ? { drive } : {}) };
    },
    // The 2020 model's chassis are A to C; the Slim's are D, E and F.
    chassis: (title) => {
      const found = /\b([A-F])[\s-]?chassis\b/i.exec(title);
      return found ? { text: `${found[1]!.toUpperCase()} Chassis`, model: /[A-C]/i.test(found[1]!) ? "original" : "slim" } : null;
    },
  },
];

/** Words that only tell the shopper what to leave out ("standalone", "not a bundle"): never search words. */
const NO_BUNDLE = /\b(?:no|not(?: an?)?|without(?: an?| any)?)\s+bundles?\b|\bstand-?alone\b|\balone\b|\b(?:console|device) only\b|\bonly the (?:console|device)\b/i;
const INSTRUCTIONS = /\b(?:no|not(?: an?)?|without(?: an?| any)?)\s+bundles?\b|\bstand-?alone\b|\balone\b|\bonly\b|\bjust\b/gi;
const ARTICLES = new Set(["the", "a", "an"]);
/** Variant words a generic product's broader search leaves out. */
const VARIANT_WORDS = /\b(?:disc|disk|digital|standard|edition|version)\b/gi;

const ACCESSORY = /\b(?:case|cases|cover|covers|skin|skins|stand|stands|charger|charging|cable|controller|controllers|headset|earbuds|mount|sticker|decal|protector|bag|sleeve|strap|adapter|replacement|compatible|fan|cooling|dock|grip|remote|gift card|games?|drive|faceplates?|plates|accessor(?:y|ies)|gamepad|joystick|membership|subscription|vr\s?2|psvr2?|portal|remote player)\b/i;
/** Words only an accessory or another device has, whatever else its title names ("Protective Skin … Console … Accessory Kit"). */
const ONLY_ACCESSORY = /\b(?:skins?|decals?|stickers?|protectors?|faceplates?|cradle|holder|stand|covers?|cases?|sleeves?|accessory kit|wall mount|gamepad|joystick|headset|vr\s?2|psvr2?|portal|remote player|membership|cooling (?:fan|station|stand)|charging (?:station|dock|stand))\b/i;
/** The thing itself, even when an accessory comes with it ("console with controller"). */
const WHOLE = /\b(?:console|system|bundle|laptop|notebook|phone|smartphone|television|tv|tablet|camera|monitor)\b/i;
/** A console that plays old games (GS5, R36S): never the console asked for. */
const LOOKALIKE = /\bretro\b|\bemulators?\b|\bgame ?stick\b|\b(?:built-?in|in-?built|pre-?installed) (?:retro |classic )?games\b|\b\d{3,}\+?\s*(?:retro |classic |video )?games\b/i;
const REFURBISHED = /\b(?:renewed|refurbished|pre-?owned|used|open[- ]box)\b/i;

/** Words a store writes in place of the one searched. */
const SAME: Record<string, string[]> = {
  ps5: ["playstation 5", "playstation5"],
  ps4: ["playstation 4", "playstation4"],
  ps3: ["playstation 3"],
  xsx: ["xbox series x"],
  tv: ["television"],
  laptop: ["notebook"],
};

const normal = (text: string) => text.replace(/[®™©]/g, "").replace(/[’‘]/g, "'");

/** Words that say nothing of the product. One letter or a number does ("Series X", "iPhone 15"). */
const FILLER = new Set(["a", "an", "the", "of", "for", "and", "with", "in", "on", "to", "by"]);

function words(text: string): string[] {
  return normal(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((word) => word && !FILLER.has(word));
}

/** A tier of a product line its name adds ("iPhone 15 Pro", "Series S"): a title with one the owner did not name is close, not the match. */
const TIERS = new Set(["pro", "plus", "max", "mini", "ultra", "lite", "s", "x", "se", "fe", "xl"]);

/** What a bundle's title adds ("Fortnite Bundle", "+ GTA VI …"), or null. Astro's Playroom comes on every PS5. */
function bundleOf(title: string): string | null {
  const text = normal(title);
  const named = /\b(?:[\w'-]+\s)?(?:bundle|combo|pack)\b/i.exec(text);
  if (named) return named[0].trim();
  const plus = /(?<![\d+])\+(?!\+)\s*([^+|,()]{2,60})/.exec(text);
  if (plus) return `+ ${plus[1]!.trim()}`;
  const extra = /\b(?:extra|second|2nd|two|2|dual) (?:wireless )?controllers?\b|\bwith\b[^|,()]{0,40}?\b(?:game|games|voucher|vr\s?2|headset)\b/i.exec(text);
  return extra ? extra[0].trim() : null;
}

export type TitleReading = {
  family: string | null;
  kind: "product" | "accessory" | "other";
  model: string | null;
  drive: Drive | null;
  bundle: string | null;
  /** What says the model and the drive ("CFI-2116A01Y"; "E Chassis", "Disc Edition"). */
  modelBy: string | null;
  driveBy: string | null;
};

function familyOf(text: string): Family | null {
  return FAMILIES.find((family) => family.name.test(normal(text))) ?? null;
}

function driveWords(text: string): { drive: Drive; by: string } | null {
  const digital = /\bdigital(?: edition)?\b/i.exec(text);
  // "Disc Drive" alone is the add-on drive (or a combo's), not a console's own.
  const disc = /\b(?:disc|disk)(?: edition| version)?\b(?!\s*drive)|\bstandard(?: edition)?\b|\bblu-?ray\b/i.exec(text);
  if (digital && disc) return null;
  if (digital) return { drive: "digital", by: digital[0] };
  if (disc) return { drive: "disc", by: disc[0] };
  return null;
}

/** What a listing's title says it is, for the product families this module knows. */
export function readTitle(title: string): TitleReading {
  const text = normal(title);
  const family = familyOf(text);
  const none: TitleReading = { family: null, kind: "other", model: null, drive: null, bundle: null, modelBy: null, driveBy: null };
  if (!family) return none;
  const code = family.code(text);
  const chassis = family.chassis?.(text) ?? null;
  const word = family.models.find((model) => model.words.test(text));
  const model = code?.model ?? chassis?.model ?? word?.id ?? null;
  const modelBy = code?.model ? code.text : chassis ? chassis.text : word ? (word.words.exec(text)?.[0].replace(/^.*\b(slim|pro)$/i, "$1") ?? word.label) : null;
  const drives = driveWords(text);
  const drive = code?.drive ?? (model === "pro" ? null : (drives?.drive ?? null));
  const driveBy = code?.drive ? code.text : drive ? (drives?.by ?? null) : null;
  const madeFor = new RegExp(String.raw`\b(?:for|compatible with|fits|suitable for)\b.{0,60}?(?:${PS5_NAME}|console|playstation)`, "i").test(text);
  // What a bundle adds ("+ … Extra Controller", "with 2 Games") does not make the console an accessory.
  const head = text.split(/(?<![\d+])\+(?!\+)|\bwith\b(?=[^|,()]{0,40}?\b(?:games?|vouchers?|vr\s?2|headset)\b)/i)[0]!;
  let kind: TitleReading["kind"];
  if (ACCESSORY.test(head) && (madeFor || !WHOLE.test(head) || ONLY_ACCESSORY.test(head))) kind = "accessory";
  else if (LOOKALIKE.test(text) || madeFor) kind = "other";
  else if (family.itself.test(head) || code) kind = "product";
  else {
    // Nothing but the name, a brand, a size or a colour ("Sony PlayStation 5 (1TB, White)"): the thing itself.
    const rest = words(text.replace(family.name, " ")).filter((item) => !/^(?:sony|\d+(?:tb|gb)|tb|gb|ssd|white|black|edition|slim|pro|disc|digital)$/.test(item));
    kind = rest.length ? "other" : "product";
  }
  return { family: family.id, kind, model, drive, bundle: kind === "product" ? bundleOf(text) : null, modelBy, driveBy };
}

export type ProductQuery = {
  /** The words to search a store for: the owner's, without what they said to leave out. */
  search: string;
  /** A broader search of the same store when nothing it lists for `search` is the product ("PS5 console"); null when there is none. */
  broad: string | null;
  /** The product as the owner asked for it, in words ("the PS5 Slim with a disc drive, not a bundle"). */
  wanted: string;
  family: Family | null;
  model: string | null;
  drive: Drive | null;
  /** false: the owner said "not a bundle"; true: they asked for one. */
  bundle: boolean | null;
  /** The words searched, besides the family's name and the variant words read above. */
  rest: string[];
};

function meaning(family: Family, model: string | null, drive: Drive | null): string {
  const named = family.models.find((row) => row.id === model);
  const head = named ? named.meaning : `a ${family.label}`;
  if (drive === "disc") return `${head} with a disc drive`;
  if (drive === "digital") return model === "pro" ? `${head}, without a disc drive` : `${head} Digital Edition, without a disc drive`;
  return head;
}

/** What the owner's words ask for, and what to search a store for. */
export function productQuery(query: string): ProductQuery {
  const text = normal(query);
  const search =
    text
      .replace(INSTRUCTIONS, " ")
      .replace(/[(),;:!?"“”]/g, " ")
      .split(/\s+/)
      .filter((word) => word && !ARTICLES.has(word.toLowerCase()))
      .join(" ")
      .trim() || text.trim();
  const bundle = NO_BUNDLE.test(text) ? false : /\b(?:bundles?|combo)\b/i.test(text) ? true : null;
  const forAccessory = ACCESSORY.test(text.replace(/\bstand-?alone\b/gi, ""));
  const family = forAccessory ? null : familyOf(text);
  if (!family) {
    const broad = search.replace(VARIANT_WORDS, " ").replace(/\s+/g, " ").trim();
    return { search, broad: !forAccessory && broad && broad !== search ? broad : null, wanted: `“${search}”`, family: null, model: null, drive: null, bundle, rest: words(search) };
  }
  const reading = readTitle(`${text} console`);
  const model = reading.model;
  const drive = reading.drive;
  const wanted = `${model || drive ? meaning(family, model, drive).replace(/^a /, "the ").replace(/^the (Slim|original model)/, `the ${family.label} $1`) : `the ${family.label}`}${bundle === false ? ", not a bundle" : ""}`;
  const known = new Set(["console", "edition", "slim", "pro", "disc", "disk", "digital", "standard", "version", "chassis", "bundle", "bundles", "original", "launch"]);
  const rest = words(search.replace(family.name, " ")).filter((word) => !known.has(word) && !/^cfi/.test(word));
  const broad = words(search).join(" ") === words(family.broad).join(" ") ? null : family.broad;
  return { search, broad, wanted, family, model, drive, bundle, rest };
}

const has = (title: string, word: string) => {
  const lower = normal(title).toLowerCase();
  // One letter, two, or a number is a word of its own: "x" is not in "Xbox", "15" not in "150".
  if (word.length <= 2 || /^\d+$/.test(word)) {
    const tokens = words(lower);
    // A size and its unit, together or apart: "128" in "128gb", "gb" in "128gb".
    return tokens.includes(word) || tokens.some((token) => (/^\d+$/.test(word) ? new RegExp(`^${word}[a-z]+$`) : new RegExp(`^\\d+${word}$`)).test(token));
  }
  const compact = lower.replace(/[^\p{L}\p{N}]/gu, "");
  return [word, ...(SAME[word] ?? [])].some((form) => lower.includes(form) || compact.includes(form.replace(/[^\p{L}\p{N}]/gu, "")));
};

/** The tiers a title adds that the owner's words do not name ("Pro" for "iPhone 15"). */
const addedTiers = (title: string, asked: string) => {
  const said = new Set(words(asked));
  return [...new Set(words(title).filter((word) => TIERS.has(word) && !said.has(word)))];
};
const tierName = (word: string) => (word.length <= 2 ? word.toUpperCase() : `${word[0]!.toUpperCase()}${word.slice(1)}`);

/** How well an offer is the product asked for: its score (higher first; 0 or less is left out), its fit and why. */
export function matchOffer(offer: Pick<Offer, "title" | "price" | "sponsored">, query: string | ProductQuery): { score: number; fit: Fit; why: string } {
  const asked = typeof query === "string" ? productQuery(query) : query;
  const tail = (offer.sponsored ? -0.15 : 0) + (offer.price === null ? -0.1 : 0);
  if (!asked.family) return wordsMatch(offer, asked, tail);
  const family = asked.family;
  const reading = readTitle(offer.title);
  if (reading.family !== family.id) return { score: -1, fit: "other", why: `not a ${family.label}` };
  if (reading.kind === "accessory") return { score: -1, fit: "other", why: "an accessory or another device" };
  if (reading.kind === "other") return { score: -0.5, fit: "other", why: `not the ${family.label} itself` };
  const covered = asked.rest.length ? asked.rest.filter((word) => has(offer.title, word)).length / asked.rest.length : 1;
  let score = 1 + 0.2 * covered + tail;
  let conflict = false;
  const unknown: string[] = [];
  for (const [want, got, what] of [
    [asked.model, reading.model, "which model"],
    [asked.drive, reading.drive, "whether it has a disc drive"],
  ] as const) {
    if (!want) continue;
    if (got === want) score += 0.2;
    else if (got) {
      score -= 0.6;
      conflict = true;
    } else {
      score -= 0.05;
      unknown.push(what);
    }
  }
  const evidence = [...new Set([reading.modelBy, reading.driveBy].filter((item): item is string => Boolean(item)))];
  const said = meaning(family, reading.model, reading.drive);
  const plain = evidence.length ? `${evidence.join(", ")}: ${said}` : said;
  if (reading.bundle && asked.bundle === false) return { score: score - 0.6, fit: "other", why: `a bundle (${reading.bundle})` };
  if (conflict) return { score, fit: "other", why: plain };
  if (reading.bundle && asked.bundle === null) return { score: score - 0.15 + 0.5, fit: "close", why: `a bundle (${reading.bundle}); ${plain}` };
  if (REFURBISHED.test(offer.title)) return { score: score - 0.2 + 0.5, fit: "close", why: `${REFURBISHED.exec(offer.title)![0].toLowerCase()}; ${plain}` };
  if (unknown.length) return { score: score + 0.5, fit: "close", why: `${said}; its title does not say ${unknown.join(", nor ")}` };
  // A tier the owner did not name (the Pro of "PS5 console").
  const tier = family.models.find((row) => row.id === reading.model && row.id === "pro");
  if (tier && !asked.model) return { score: score + 0.5, fit: "close", why: `${tier.meaning}; the owner did not ask for the ${tier.label}` };
  return { score: score + 1, fit: "match", why: plain };
}

/** A product no family describes: by the words asked (or what stores write for them), accessories and bundles apart. */
function wordsMatch(offer: Pick<Offer, "title">, asked: ProductQuery, tail: number): { score: number; fit: Fit; why: string } {
  const wanted = asked.rest;
  const missing = wanted.filter((word) => !has(offer.title, word));
  let score = wanted.length ? (wanted.length - missing.length) / wanted.length : 0;
  const title = normal(offer.title).toLowerCase();
  // "Stand for PS5 Console", "Disc Drive for PlayStation 5": made for the thing, not the thing.
  const forms = wanted.flatMap((word) => [word, ...(SAME[word] ?? [])]).map((form) => form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const madeFor = new RegExp(`\\b(?:for|compatible with|fits)\\b.{0,60}(?:${[...forms, "console", "system", "playstation", "xbox", "nintendo", "iphone", "ipad", "macbook", "laptop"].join("|")})`, "i").test(title);
  const accessory = ACCESSORY.test(title) && !ACCESSORY.test(asked.search) && (madeFor || !WHOLE.test(title) || ONLY_ACCESSORY.test(title));
  if (accessory) score -= 0.4;
  const refurbished = REFURBISHED.test(title) && !REFURBISHED.test(asked.search);
  if (refurbished) score -= 0.2;
  const bundle = asked.bundle === false ? bundleOf(offer.title) : null;
  if (bundle) score -= 0.4;
  score += tail;
  if (accessory) return { score, fit: "other", why: "an accessory for it" };
  if (bundle) return { score, fit: "other", why: `a bundle (${bundle})` };
  const tiers = addedTiers(offer.title, asked.search);
  if (!missing.length && wanted.length && tiers.length) return { score: score + 0.5, fit: "close", why: `its title adds ${tiers.map((word) => `“${tierName(word)}”`).join(", ")}` };
  if (!missing.length && wanted.length) return { score: score + 1, fit: refurbished ? "close" : "match", why: refurbished ? "refurbished or used" : "every word asked is in its title" };
  if (score >= 0.5) return { score: score + 0.5, fit: "close", why: `its title lacks ${missing.map((word) => `“${word}”`).join(", ")}` };
  return { score, fit: "other", why: "few of the words asked" };
}

const LISTED: Array<[RegExp, string, string]> = [
  [/^a bundle/, "bundle", "bundles"],
  [/^an accessory/, "accessory or other device", "accessories or other devices"],
  [/^not a /, "other product", "other products"],
  [/^not the /, "item for it or look-alike", "items for it or look-alikes"],
  [/./, "other model", "other models"],
];

/** What a store listed when nothing was the product: "14 accessories or other devices and 2 bundles". */
export function whatWasListed(offers: ReadonlyArray<Pick<Offer, "title" | "price" | "sponsored">>, query: string | ProductQuery): string {
  const asked = typeof query === "string" ? productQuery(query) : query;
  const counts = new Map<number, number>();
  for (const offer of offers) {
    const at = LISTED.findIndex(([test]) => test.test(matchOffer(offer, asked).why));
    counts.set(at, (counts.get(at) ?? 0) + 1);
  }
  const parts = [...counts].sort((a, b) => b[1] - a[1]).map(([at, n]) => `${n} ${n === 1 ? LISTED[at]![1] : LISTED[at]![2]}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "nothing");
}
