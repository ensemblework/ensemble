/** Licences: an SPDX id from a front matter value or from a licence file's text. */

const SPDX_EXPRESSION = /^[A-Za-z0-9][A-Za-z0-9.+-]*(?:\s+(?:AND|OR|WITH)\s+[A-Za-z0-9][A-Za-z0-9.+-]*)*$/;

/** Ids people often write another way ("MIT License", "Apache 2.0"), by a lower-case key. */
const ALIASES: Record<string, string> = {
  mit: "MIT",
  "mit license": "MIT",
  "apache 2.0": "Apache-2.0",
  "apache-2": "Apache-2.0",
  "apache 2": "Apache-2.0",
  "apache license 2.0": "Apache-2.0",
  "apache license, version 2.0": "Apache-2.0",
  apache2: "Apache-2.0",
  isc: "ISC",
  "bsd-3": "BSD-3-Clause",
  "bsd-2": "BSD-2-Clause",
  unlicense: "Unlicense",
  "cc-by-4.0": "CC-BY-4.0",
  "cc-by-sa-4.0": "CC-BY-SA-4.0",
  "cc0-1.0": "CC0-1.0",
  "gpl-3.0": "GPL-3.0",
  "mpl-2.0": "MPL-2.0",
};

/** SPDX ids of the families seen in skills, alone or in an expression ("MIT OR Apache-2.0"). */
const KNOWN = /^(?:MIT|ISC|Unlicense|WTFPL|Zlib|0BSD|BSL-1\.0|(?:Apache|GPL|LGPL|AGPL|MPL|EPL|EUPL|CDDL|BSD|CC|CC0|Artistic|OFL|PSF|PostgreSQL|BlueOak)-[A-Za-z0-9.+-]+)$/i;

/** The SPDX id `value` names, when it is one (or a common way of writing one); null otherwise. */
export function spdxId(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed || /^(?:NOASSERTION|NONE|other)$/i.test(trimmed)) return null;
  const alias = ALIASES[trimmed.toLowerCase()];
  if (alias) return alias;
  if (!SPDX_EXPRESSION.test(trimmed)) return null;
  const ids = trimmed.split(/\s+(?:AND|OR|WITH)\s+/);
  return ids.every((id, index) => KNOWN.test(id) || (index > 0 && /exception/i.test(id))) ? trimmed : null;
}

/** Licence texts by the words only they contain, most specific first. */
const TEXTS: Array<[RegExp, string]> = [
  [/GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3/i, "AGPL-3.0"],
  [/GNU LESSER GENERAL PUBLIC LICENSE\s+Version 3/i, "LGPL-3.0"],
  [/GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1/i, "LGPL-2.1"],
  [/GNU GENERAL PUBLIC LICENSE\s+Version 3/i, "GPL-3.0"],
  [/GNU GENERAL PUBLIC LICENSE\s+Version 2/i, "GPL-2.0"],
  [/Mozilla Public License,?\s+(?:Version|v\.?)\s*2\.0/i, "MPL-2.0"],
  [/Apache License,?\s+Version 2\.0/i, "Apache-2.0"],
  [/Attribution-ShareAlike 4\.0 International/i, "CC-BY-SA-4.0"],
  [/Attribution-NonCommercial-ShareAlike 4\.0/i, "CC-BY-NC-SA-4.0"],
  [/Attribution-NonCommercial 4\.0/i, "CC-BY-NC-4.0"],
  [/Attribution 4\.0 International/i, "CC-BY-4.0"],
  [/CC0 1\.0 Universal/i, "CC0-1.0"],
  [/This is free and unencumbered software released into the public domain/i, "Unlicense"],
  [/Boost Software License - Version 1\.0/i, "BSL-1.0"],
  [/Permission to use, copy, modify, and\/or distribute this software for any purpose with or without fee is hereby granted/i, "ISC"],
  [/Permission is hereby granted, free of charge, to any person obtaining a copy/i, "MIT"],
  [/Redistribution and use in source and binary forms[\s\S]{0,1200}Neither the name/i, "BSD-3-Clause"],
  [/Redistribution and use in source and binary forms/i, "BSD-2-Clause"],
];

/** The SPDX id of a licence file's text, from its first few thousand characters; null when it is none of the common ones. */
export function spdxFromText(text: string): string | null {
  const head = text.slice(0, 6000);
  for (const [pattern, id] of TEXTS) if (pattern.test(head)) return id;
  const first = head.split("\n").find((line) => line.trim())?.trim() ?? "";
  return spdxId(first.replace(/^(?:SPDX-License-Identifier:\s*)/i, "").replace(/\s+licen[cs]e$/i, ""));
}

/** A licence file's name: LICENSE, LICENCE, COPYING, with or without an extension. */
export const LICENSE_FILE = /^(?:LICEN[CS]E|COPYING)(?:[.-][\w.-]*)?$/i;
