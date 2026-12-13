/**
 * Shell searches: the programs that read every file under the folders they are given (or under the folder they run in),
 * and which of their words name those folders. The judges refuse one that reads through a folder holding keys, sign-ins
 * or Ensemble's data (engines/judge.ts `searchHolds`, docs/30 "Searches").
 *
 * Each program's words are read as the program reads them, and wherever unsure, read wider, never narrower:
 * - Whether an option gives the pattern (`-e`, `--regexp`, `--files`) is decided over all the words first, wherever it
 *   stands (`rg ~/.config -e token` searches `~/.config`); without one, the first plain word is the pattern.
 * - An option takes a value only when its exact name must have one (`-A 3`, `-t ts`, `--glob x`), so the value is
 *   neither the pattern nor a folder; an exact flag (`--binary`, `--color`) and a prefix take none, so a word after them
 *   stays a word.
 * - A prefix of a long option counts for what makes the search wider (`--recur`, `--directories=rec`) where the program
 *   reads prefixes (GNU getopt, Perl's Getopt::Long, git), unique or not (an ambiguous one makes the program stop).
 * - A value that may name a place (`--glob=~/.ssh/*`, `--include=/etc/*`: absolute, from `~`, or with `..`) counts as a
 *   folder it searches.
 */

type SearchTool = {
  /** Short options that must have a value, attached (`-A3`) or as the next word. */
  short: string;
  /** Long options that must have a value, after `=` or as the next word. */
  long: readonly string[];
  /** Short and long options that give the pattern, so that no plain word is the pattern. */
  patternShort?: string;
  patternLong?: readonly string[];
  /** It reads folders only with one of these: `-r`, `--recursive`, or `-d`/`--directories` with a prefix of `recurse`. */
  recursiveShort?: string;
  recursiveLong?: readonly string[];
  directories?: { short: string; long: string };
  /** Options that make it follow links to folders (`rg -L`, `grep -R`): its folders reach wherever their links lead. */
  followShort?: string;
  followLong?: readonly string[];
  /** ugrep's depth options read folders too: `-1` … `-9`, `-35`, `--depth=N`. */
  depth?: boolean;
  /** It reads every folder it is given whatever its options. */
  always: boolean;
  /** A long option may be any prefix of its name (GNU getopt, Perl's Getopt::Long, git). */
  abbreviates: boolean;
  /** Options whose value is a folder it searches (`fd --search-path`). */
  folderValues?: readonly string[];
  /** Options whose value is a glob that may name a place (`--glob`, `--include`). */
  globValues?: readonly string[];
  /** Options after which the words up to a `;` (or the end) are another program's (`fd -x cat ';'`). */
  restShort?: string;
  restLong?: readonly string[];
};

// `grep` is GNU grep, or ugrep where Claude Code's shell defines it so: what either reads wider counts (ugrep's depth
// options, GNU's prefixes), and only what both must have a value for takes one (ugrep's `--group-separator` value is optional).
const GREP: SearchTool = {
  short: "efmABCdD",
  long: ["regexp", "file", "max-count", "after-context", "before-context", "context", "directories", "devices", "binary-files", "include", "exclude", "exclude-from", "exclude-dir", "label"],
  patternShort: "ef",
  patternLong: ["regexp", "file"],
  recursiveShort: "rR",
  recursiveLong: ["recursive", "dereference-recursive"],
  followShort: "R",
  followLong: ["dereference-recursive"],
  directories: { short: "d", long: "directories" },
  depth: true,
  always: false,
  abbreviates: true,
  globValues: ["include", "exclude", "exclude-dir"],
};

// ugrep reads no prefixes of its long options (it stops and suggests the full name).
const UGREP: SearchTool = {
  ...GREP,
  short: "efmABCdDtgOMKNJ",
  long: [...GREP.long, "file-type", "glob", "iglob", "file-extension", "file-magic", "range", "neg-regexp", "jobs", "include-dir", "include-from", "min-count", "min-line", "max-line"],
  abbreviates: false,
  globValues: ["g", "glob", "iglob", "include", "exclude", "exclude-dir", "include-dir"],
};

const RG: SearchTool = {
  short: "efgtTmABCjMErd",
  long: [
    "regexp", "file", "glob", "iglob", "type", "type-not", "type-add", "type-clear", "max-count", "after-context", "before-context", "context",
    "threads", "max-columns", "max-depth", "max-filesize", "encoding", "replace", "pre", "pre-glob", "color", "colors", "context-separator",
    "field-context-separator", "field-match-separator", "path-separator", "sort", "sortr", "ignore-file", "dfa-size-limit", "regex-size-limit",
    "engine", "hostname-bin", "hyperlink-format", "generate",
  ],
  patternShort: "ef",
  patternLong: ["regexp", "file", "files", "type-list"],
  followShort: "L",
  followLong: ["follow"],
  always: true,
  abbreviates: false,
  globValues: ["g", "glob", "iglob"],
};

// ag's -A, -B and -C take an optional value (attached only), so they are not listed: a word after one stays a word.
const AG: SearchTool = {
  short: "Ggmp",
  long: ["depth", "file-search-regex", "ignore", "ignore-dir", "max-count", "pager", "path-to-ignore", "workers", "color-line-number", "color-match", "color-path"],
  patternShort: "g",
  followShort: "f",
  followLong: ["follow"],
  always: true,
  abbreviates: true,
};

// ack's -C and --context take an optional value.
const ACK: SearchTool = {
  short: "ABmg",
  long: ["type", "match", "max-count", "after-context", "before-context", "ignore-dir", "ignore-file", "output", "pager", "type-add", "type-set", "type-del", "ackrc", "files-from"],
  patternShort: "fg",
  patternLong: ["match", "files-from"],
  always: true,
  abbreviates: true,
};

const GIT_GREP: SearchTool = {
  short: "efABCm",
  long: ["max-depth", "max-count", "threads", "after-context", "before-context", "context"],
  patternShort: "ef",
  always: true,
  abbreviates: true,
};

const FD: SearchTool = {
  short: "etdEcjSo",
  long: [
    "extension", "type", "max-depth", "min-depth", "exact-depth", "exclude", "color", "threads", "size", "changed-within", "changed-before",
    "change-newer-than", "change-older-than", "owner", "max-results", "format", "path-separator", "batch-size", "ignore-file", "base-directory", "search-path",
  ],
  followShort: "L",
  followLong: ["follow"],
  always: true,
  abbreviates: false,
  folderValues: ["base-directory", "search-path"],
  restShort: "xX",
  restLong: ["exec", "exec-batch"],
};

const TOOLS: Readonly<Record<string, SearchTool>> = {
  grep: GREP,
  egrep: GREP,
  fgrep: GREP,
  ggrep: GREP,
  rgrep: { ...GREP, always: true },
  pcre2grep: GREP,
  ugrep: UGREP,
  ug: UGREP,
  "ug+": UGREP,
  "ugrep+": UGREP,
  rg: RG,
  rga: RG,
  ag: AG,
  ack: ACK,
  "ack-grep": ACK,
  fd: FD,
  fdfind: FD,
};

/** A program's name as a disk that may ignore case finds it (macOS, Windows): its last part, lowercase, without `.exe`, `.cmd`, `.bat` or `.com`. */
export function searchProgram(word: string): string {
  return word.split(/[\\/]/).pop()!.toLowerCase().replace(/\.(exe|cmd|bat|com)$/, "");
}

/** A value that may name a place outside the folder: absolute, from `~`, or with a `..` part. */
const PLACE = /^(?:~|[\\/]|[A-Za-z]:[\\/])|(?:^|[\\/])\.\.(?:[\\/]|$)/;

/** Whether a pattern or an option's value may name a place outside the folder (`PLACE`). */
export const namesPlace = (value: string): boolean => PLACE.test(value);

/** The folders a search's words name, and whether it reads folders at all (`SearchTool`; see the top of this file). */
function readSearch(tool: SearchTool, args: string[]): { folders: string[]; recursive: boolean; follows: boolean } {
  let patternGiven = false;
  let follows = false;
  let recursive = tool.always;
  let options = true;
  let other = false;
  const folders: string[] = [];
  const plain: string[] = [];
  /** A long option's name as written matches `full`: exactly, or as a prefix where the program reads prefixes. */
  const reads = (full: string, name: string) => name === full || (tool.abbreviates && name.length > 0 && full.startsWith(name));
  const readsAny = (list: readonly string[] | undefined, name: string) => Boolean(list?.some((full) => reads(full, name)));
  const valued = (option: string, value: string | undefined, long: boolean) => {
    if (value === undefined) return;
    const among = (list?: readonly string[]) => (long ? readsAny(list, option) : Boolean(list?.includes(option)));
    if (among(tool.folderValues)) folders.push(value);
    if (among(tool.globValues) && PLACE.test(value)) folders.push(value);
  };
  /** `-d rec`, `--directories=rec`, `--direc rec`: a value that is a prefix of `recurse` (looked at, never taken, unless the option must have one). */
  const directories = (value: string | undefined) => {
    if (value !== undefined && value.length > 0 && "recurse".startsWith(value.toLowerCase())) recursive = true;
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    // Another program's words (`fd -x cat {} ';'`), up to the `;` that ends them.
    if (other) {
      if (arg === ";") other = false;
      continue;
    }
    if (options && arg === "--") {
      options = false;
      continue;
    }
    if (options && arg.startsWith("--")) {
      const equals = arg.indexOf("=");
      const name = arg.slice(2, equals < 0 ? undefined : equals);
      const attached = equals >= 0 ? arg.slice(equals + 1) : undefined;
      if (readsAny(tool.restLong, name)) {
        other = true;
        continue;
      }
      if (readsAny(tool.recursiveLong, name) || (tool.depth && reads("depth", name))) recursive = true;
      if (readsAny(tool.followLong, name)) follows = true;
      if (readsAny(tool.patternLong, name)) patternGiven = true;
      // Only an exact name that must have a value takes the next word.
      const takes = attached === undefined && tool.long.includes(name);
      const value = attached ?? (takes ? args[index + 1] : undefined);
      if (tool.directories && reads(tool.directories.long, name)) directories(attached ?? args[index + 1]);
      valued(name, value, true);
      if (takes) index += 1;
      continue;
    }
    if (options && arg.startsWith("-") && arg.length > 1) {
      for (let at = 1; at < arg.length; at += 1) {
        const letter = arg[at]!;
        if (tool.restShort?.includes(letter)) {
          other = true;
          break;
        }
        if (tool.depth && /[0-9]/.test(letter)) recursive = true;
        if (tool.recursiveShort?.includes(letter)) recursive = true;
        if (tool.followShort?.includes(letter)) follows = true;
        if (tool.patternShort?.includes(letter)) patternGiven = true;
        if (tool.short.includes(letter)) {
          const attached = at + 1 < arg.length ? arg.slice(at + 1) : undefined;
          const value = attached ?? args[++index];
          if (tool.directories && letter === tool.directories.short) directories(value);
          valued(letter, value, false);
          break;
        }
      }
      continue;
    }
    plain.push(arg);
  }
  // A pattern given by an option, wherever it stands, leaves every plain word a place; otherwise the first is the pattern.
  return { folders: [...(patternGiven ? plain : plain.slice(1)), ...folders], recursive, follows };
}

/** Git's own options before its subcommand that take the next word. */
const GIT_VALUES = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env"]);

/** `git [-C dir]… grep …`: the folder it runs in (each `-C` from the one before, `--work-tree` too) and grep's words. */
function gitGrep(argv: string[]): { at: string | null; args: string[] } | null {
  let at: string | null = null;
  const into = (path: string) => (at === null || /^(?:~|[\\/]|[A-Za-z]:[\\/])/.test(path) ? path : `${at}/${path}`);
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (GIT_VALUES.has(arg)) {
      const value = argv[++index];
      if (value !== undefined && (arg === "-C" || arg === "--work-tree")) at = into(value);
      continue;
    }
    if (arg.startsWith("--work-tree=")) {
      at = into(arg.slice("--work-tree=".length));
      continue;
    }
    if (arg.startsWith("-")) continue;
    return arg === "grep" ? { at, args: argv.slice(index + 1) } : null;
  }
  return null;
}

/** `find`'s options before its folders; `-D` and `-O` take a value. */
const FIND_OPTIONS = /^-(H|L|P|D|O\d*)$/;

/** `find -L … ` or `find … -follow`: the folders it walks following links (none: the one it runs in). Null when it follows none. */
function findFollowing(argv: string[]): string[] | null {
  let follows = argv.includes("-follow");
  const folders: string[] = [];
  let index = 1;
  for (; index < argv.length && FIND_OPTIONS.test(argv[index]!); index += 1) {
    if (argv[index] === "-L") follows = true;
    if (argv[index] === "-D") index += 1;
  }
  for (; index < argv.length && !/^[-(!]/.test(argv[index]!); index += 1) folders.push(argv[index]!);
  return follows ? folders : null;
}


/**
 * Programs that walk whole folders for something other than a pattern: listings that name every file under a folder
 * (`find ~ -name 'id_*'`, `ls -R ~`, `tree`, `du`, PowerShell's `Get-ChildItem -Recurse`), copies and archives that
 * read every file under one (`cp -r`, `rsync -a`, `scp -r`, `tar -c`, `zip -r`, `7z a`), and Windows' `findstr /s`.
 * Each is held like a search: the folders it walks may not hold keys, sign-ins or Ensemble's data, and one that follows
 * links (`cp -rL`, `tar -h`, `zip -r` without `-y`, `rsync -L`) may not reach them through a link either.
 *
 * `Walk` gives the words that name the folders walked (none: the folder it runs in) and whether it follows links to
 * folders. Options are read as the program reads them where that matters, and wider where unsure: a short option that
 * takes a value is listed so its value is not taken for a folder; any other word that does not start with `-` counts.
 */
type Walk = { words: string[]; follows: boolean };

type Scanned = { flags: Set<string>; longs: string[]; values: Array<{ name: string; value: string }>; plain: string[] };

/**
 * The words of a GNU-style command line: short letters (bundled, `-rL`), long options (`--recursive`, `--x=y`), the
 * values of the options in `short` (attached or next) and `long` (after `=` or next), and every other word as plain.
 */
function scanArgs(args: readonly string[], short: string, long: readonly string[] = []): Scanned {
  const flags = new Set<string>();
  const longs: string[] = [];
  const values: Array<{ name: string; value: string }> = [];
  const plain: string[] = [];
  let options = true;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (options && arg === "--") {
      options = false;
      continue;
    }
    if (options && arg.startsWith("--")) {
      const equals = arg.indexOf("=");
      const name = arg.slice(2, equals < 0 ? undefined : equals).toLowerCase();
      longs.push(name);
      if (equals >= 0) values.push({ name, value: arg.slice(equals + 1) });
      else if (long.includes(name) && index + 1 < args.length) values.push({ name, value: args[++index]! });
      continue;
    }
    if (options && arg.startsWith("-") && arg.length > 1) {
      for (let at = 1; at < arg.length; at += 1) {
        const letter = arg[at]!;
        flags.add(letter);
        if (short.includes(letter)) {
          const attached = arg.slice(at + 1);
          const value = attached || args[++index];
          if (value !== undefined) values.push({ name: letter, value });
          break;
        }
      }
      continue;
    }
    plain.push(arg);
  }
  return { flags, longs, values, plain };
}

/** A long option given as written (`longs`) matches one of `names`: exactly or as a prefix (GNU reads prefixes). */
const longGiven = (scanned: Scanned, names: readonly string[]): boolean => scanned.longs.some((given) => given.length > 0 && names.some((name) => name.startsWith(given)));
const letterGiven = (scanned: Scanned, letters: string): boolean => [...letters].some((letter) => scanned.flags.has(letter));
const valuesOf = (scanned: Scanned, names: readonly string[]): string[] => scanned.values.filter(({ name }) => names.includes(name)).map(({ value }) => value);

/** A word naming a file on another computer (`host:path`, `user@host:path`), not one this command reads here. */
const REMOTE = /^[^/\\:]+:(?![\\/])|^[^/\\:]+@[^/\\:]+:/;

/** The sources of a copy: every plain word but the last (where it goes), or all of them when `-t` names where. */
const sources = (plain: string[], target: boolean): string[] => (target ? plain : plain.slice(0, -1)).filter((word) => !REMOTE.test(word));

/** `tar`'s letters that take a value, in the old form (`tar czf out.tgz dir`) and after a `-`. */
const TAR_VALUES = "fbCTXgNVKIF";

/** `tar` creating, appending or updating an archive: the files and folders it reads, each from the folder `-C` names before it. */
function tarWalk(args: readonly string[]): Walk | null {
  let creates = false;
  let follows = false;
  const words: string[] = [];
  let at: string | null = null;
  const place = (word: string) => words.push(at === null || /^(?:~|[\\/]|[A-Za-z]:[\\/])/.test(word) ? word : `${at}/${word}`);
  const into = (value: string) => {
    at = at === null || /^(?:~|[\\/]|[A-Za-z]:[\\/])/.test(value) ? value : `${at}/${value}`;
  };
  const letters = (bundle: string, rest: string[], index: number): number => {
    for (let position = 0; position < bundle.length; position += 1) {
      const letter = bundle[position]!;
      if ("cru".includes(letter)) creates = true;
      if ("hLH".includes(letter)) follows = true;
      if (TAR_VALUES.includes(letter)) {
        const attached = bundle.slice(position + 1);
        const value = attached || rest[++index];
        if (letter === "C" && value !== undefined) into(value);
        if (attached) break;
      }
    }
    return index;
  };
  let index = 0;
  // The old form: the first word is a bundle of letters with no `-`, its values the words after it, in order.
  if (args[0] !== undefined && !args[0].startsWith("-") && /^[A-Za-z]+$/.test(args[0])) {
    const bundle = args[0];
    let next = 1;
    for (const letter of bundle) {
      if ("cru".includes(letter)) creates = true;
      if ("hLH".includes(letter)) follows = true;
      if (TAR_VALUES.includes(letter)) {
        const value = args[next++];
        if (letter === "C" && value !== undefined) into(value);
      }
    }
    index = next;
  }
  let options = true;
  for (; index < args.length; index += 1) {
    const arg = args[index]!;
    if (options && arg === "--") {
      options = false;
      continue;
    }
    if (options && arg.startsWith("--")) {
      const equals = arg.indexOf("=");
      const name = arg.slice(2, equals < 0 ? undefined : equals);
      const value = equals >= 0 ? arg.slice(equals + 1) : undefined;
      if (name.length > 1 && ["create", "append", "update"].some((full) => full.startsWith(name))) creates = true;
      if (name.length > 2 && "dereference".startsWith(name)) follows = true;
      const takes = ["file", "directory", "files-from", "exclude-from", "exclude", "listed-incremental", "newer", "label", "use-compress-program", "format", "blocking-factor", "owner", "group", "mode", "mtime", "transform", "xform"];
      if (value === undefined && takes.includes(name)) {
        const next = args[++index];
        if (name === "directory" && next !== undefined) into(next);
      } else if (name === "directory" && value !== undefined) into(value);
      continue;
    }
    if (options && arg.startsWith("-") && arg.length > 1) {
      index = letters(arg.slice(1), args as string[], index);
      continue;
    }
    place(arg);
  }
  return creates ? { words, follows } : null;
}

/** `Get-ChildItem -Recurse`, `Copy-Item -Recurse` (PowerShell, any case, any prefix of a parameter): what they walk. */
function powershellWalk(args: readonly string[], copies: boolean): Walk | null {
  let recurse = false;
  let follows = false;
  const words: string[] = [];
  const plain: string[] = [];
  const takes = ["path", "literalpath", "filter", "include", "exclude", "depth", "destination", "attributes", "credential"];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (!/^-[A-Za-z]/.test(arg)) {
      plain.push(arg);
      continue;
    }
    const colon = arg.indexOf(":");
    const name = arg.slice(1, colon < 0 ? undefined : colon).toLowerCase();
    const prefixOf = (full: string) => name.length > 0 && full.startsWith(name);
    if (prefixOf("recurse") || prefixOf("depth")) recurse = true;
    if (prefixOf("followsymlink")) follows = true;
    const exact = takes.find((full) => full === name) ?? (takes.filter(prefixOf).length === 1 ? takes.find(prefixOf) : undefined);
    if (exact && !prefixOf("recurse") && !prefixOf("followsymlink")) {
      const value = colon >= 0 ? arg.slice(colon + 1) : args[++index];
      if (value !== undefined && (exact === "path" || exact === "literalpath")) words.push(...value.split(","));
    }
  }
  words.push(...(copies ? plain.slice(0, 1) : plain));
  return recurse ? { words, follows } : null;
}

/** Windows' `findstr /s`: the folders named by `/d:` and by its file words, below the folder it runs in. */
function findstrWalk(args: readonly string[]): Walk | null {
  let recurse = false;
  let patternGiven = false;
  const words: string[] = [];
  const plain: string[] = [];
  for (const arg of args) {
    const option = /^[/-]([A-Za-z]+)(?::([\s\S]*))?$/.exec(arg);
    if (option) {
      const name = option[1]!.toLowerCase();
      if (name.includes("s") && option[2] === undefined) recurse = true;
      if (name === "c" || name === "g") patternGiven = true;
      if (name === "d" && option[2] !== undefined) words.push(...option[2].split(";").filter(Boolean));
      continue;
    }
    plain.push(arg);
  }
  words.push(...(patternGiven ? plain : plain.slice(1)));
  return recurse ? { words, follows: false } : null;
}

/** What a listing, copy or archive walks (see `Walk`), or null for one that walks no folder. */
function walkOf(argv: string[]): Walk | null {
  let words = argv;
  let name = searchProgram(words[0] ?? "");
  if (name === "busybox" && words.length > 1) {
    words = words.slice(1);
    name = searchProgram(words[0]!);
  }
  const args = words.slice(1);
  switch (name) {
    case "find":
    case "gfind": {
      let index = 0;
      for (; index < args.length && FIND_OPTIONS.test(args[index]!); index += 1) if (args[index] === "-D") index += 1;
      const folders: string[] = [];
      for (; index < args.length && !/^[-(!]/.test(args[index]!); index += 1) folders.push(args[index]!);
      return { words: folders, follows: findFollowing(words) !== null };
    }
    case "ls":
    case "gls":
    case "dir":
    case "vdir": {
      if (name === "dir" && args.some((arg) => /^\/s$/i.test(arg))) return { words: args.filter((arg) => !/^\/[A-Za-z](?::.*)?$/.test(arg)), follows: false };
      const scanned = scanArgs(args, "ITw", ["hide", "ignore", "tabsize", "width", "block-size", "format", "sort", "time", "time-style", "quoting-style", "indicator-style", "color"]);
      if (!letterGiven(scanned, "R") && !longGiven(scanned, ["recursive"])) return null;
      return { words: scanned.plain, follows: letterGiven(scanned, "L") || longGiven(scanned, ["dereference"]) };
    }
    case "tree": {
      const scanned = scanArgs(args, "LPIoHT", ["filelimit", "charset", "timefmt", "sort", "fromfile", "hintro", "houtro", "infile"]);
      return { words: scanned.plain, follows: letterGiven(scanned, "l") };
    }
    case "du":
    case "gdu": {
      const scanned = scanArgs(args, "dBtX", ["max-depth", "block-size", "threshold", "exclude-from", "time-style", "files0-from"]);
      return { words: scanned.plain, follows: letterGiven(scanned, "L") || longGiven(scanned, ["dereference"]) };
    }
    case "cp":
    case "gcp": {
      const scanned = scanArgs(args, "tS", ["target-directory", "suffix", "backup", "reflink", "sparse", "preserve", "no-preserve"]);
      if (!letterGiven(scanned, "rRa") && !longGiven(scanned, ["recursive", "archive"])) return null;
      const target = letterGiven(scanned, "t") || longGiven(scanned, ["target-directory"]);
      return { words: sources(scanned.plain, target), follows: letterGiven(scanned, "L") || longGiven(scanned, ["dereference"]) };
    }
    case "rsync": {
      const long = ["exclude", "include", "exclude-from", "include-from", "files-from", "filter", "rsh", "rsync-path", "temp-dir", "partial-dir", "compare-dest", "copy-dest", "link-dest", "backup-dir", "suffix", "chmod", "log-file", "password-file", "timeout", "bwlimit", "max-size", "min-size", "block-size", "port", "out-format", "info", "debug", "chown", "usermap", "groupmap"];
      const scanned = scanArgs(args, "efTB@", long);
      if (!letterGiven(scanned, "ra") && !longGiven(scanned, ["recursive", "archive"])) return null;
      return { words: sources(scanned.plain, false), follows: letterGiven(scanned, "Lk") || longGiven(scanned, ["copy-links", "copy-dirlinks", "copy-unsafe-links"]) };
    }
    case "scp": {
      const scanned = scanArgs(args, "cFilJoPSDX");
      if (!letterGiven(scanned, "r")) return null;
      return { words: sources(scanned.plain, false), follows: true };
    }
    case "zip": {
      const scanned = scanArgs(args, "bntOPZs", ["temp-path", "suffixes", "password", "compression-method", "split-size", "output-file"]);
      if (!letterGiven(scanned, "rR") && !longGiven(scanned, ["recurse-paths", "recurse-patterns"])) return null;
      return { words: scanned.plain.slice(1), follows: !letterGiven(scanned, "y") && !longGiven(scanned, ["symlinks"]) };
    }
    case "7z":
    case "7za":
    case "7zz":
    case "7zr": {
      const plain = args.filter((arg) => !arg.startsWith("-"));
      if (!["a", "u"].includes((plain[0] ?? "").toLowerCase())) return null;
      return { words: plain.slice(2), follows: !args.some((arg) => arg.toLowerCase() === "-snl") };
    }
    case "tar":
    case "gtar":
    case "bsdtar":
      return tarWalk(args);
    case "findstr":
      return findstrWalk(args);
    case "get-childitem":
    case "gci":
      return powershellWalk(args, false);
    case "copy-item":
    case "cpi":
      return powershellWalk(args, true);
    default:
      return null;
  }
}

/**
 * The words naming the folders a search walks following links (`rg -L`, `rg --follow`, `grep -R`, `grep
 * --dereference-recursive`, `ag -f`, `fd -L`, `find -L`, `find … -follow`): none when it walks the folder it runs in.
 * Null for a command that follows no links. Where a link leads is not in the words: the judges look (`followRefusal`).
 */
export function followedWords(argv: string[]): string[] | null {
  let words = argv;
  let name = searchProgram(words[0] ?? "");
  if (name === "busybox" && words.length > 1) {
    words = words.slice(1);
    name = searchProgram(words[0]!);
  }
  if (name === "find" || name === "gfind") return findFollowing(words);
  const tool = TOOLS[name];
  if (!tool) {
    const walk = walkOf(words);
    return walk?.follows ? walk.words : null;
  }
  const { folders, recursive, follows } = readSearch(tool, words.slice(1));
  return recursive && follows ? folders : null;
}

/**
 * The words naming what a shell search reads through (`rg KEY ~`, `grep -r KEY /`, `git -C ~/.config grep x`): every
 * plain word after its pattern and every folder its options name, none when it searches the folder it runs in. Null for
 * a command that is no such search (a grep that does not recurse, any other program). `busybox grep` is a grep.
 */
export function searchedWords(argv: string[]): string[] | null {
  let words = argv;
  let name = searchProgram(words[0] ?? "");
  if (name === "busybox" && words.length > 1) {
    words = words.slice(1);
    name = searchProgram(words[0]!);
  }
  if (name === "git") {
    const grep = gitGrep(words);
    if (!grep) return null;
    const { folders } = readSearch(GIT_GREP, grep.args);
    if (grep.at === null) return folders;
    const at = grep.at;
    return folders.length ? folders.map((word) => (/^(?:~|[\\/]|[A-Za-z]:[\\/])/.test(word) ? word : `${at}/${word}`)) : [at];
  }
  const tool = TOOLS[name];
  if (!tool) return walkOf(words)?.words ?? null;
  const { folders, recursive } = readSearch(tool, words.slice(1));
  return recursive ? folders : null;
}

/**
 * The targets of the links a command makes, and where it makes them (to read a relative target from): `ln` (with `-s` or
 * without), `cp -s`/`cp -l`/`--symbolic-link`/`--link`, Windows' `mklink`, PowerShell's `New-Item -ItemType
 * SymbolicLink|Junction|HardLink -Target …`. A link to a folder holding keys lets a later search, copy or archive that
 * follows links read through it (engines/judge.ts `linkRefusal`). `at` is the word naming the link or the folder it is
 * made in; null: the folder the command runs in. Null for a command that makes no link.
 */
export function linkTargets(argv: string[]): { targets: string[]; at: string | null } | null {
  let words = argv;
  let name = searchProgram(words[0] ?? "");
  if (name === "busybox" && words.length > 1) {
    words = words.slice(1);
    name = searchProgram(words[0]!);
  }
  const args = words.slice(1);
  if (name === "ln" || name === "gln" || name === "cp" || name === "gcp") {
    const scanned = scanArgs(args, "tSB", ["target-directory", "suffix", "backup"]);
    if (name.endsWith("cp") && !letterGiven(scanned, "sl") && !longGiven(scanned, ["symbolic-link", "link"])) return null;
    const directory = valuesOf(scanned, ["t", "target-directory"])[0];
    if (directory !== undefined) return { targets: scanned.plain, at: `${directory}/x` };
    if (scanned.plain.length === 1) return { targets: scanned.plain, at: null };
    return { targets: scanned.plain.slice(0, -1), at: scanned.plain[scanned.plain.length - 1] ?? null };
  }
  if (name === "mklink") {
    const plain = args.filter((arg) => !/^\/[A-Za-z]$/.test(arg));
    return plain.length >= 2 ? { targets: [plain[plain.length - 1]!], at: plain[0]! } : null;
  }
  if (name === "new-item" || name === "ni") {
    let link = false;
    const targets: string[] = [];
    let at: string | null = null;
    for (let index = 0; index < args.length; index += 1) {
      const arg = args[index]!;
      const option = /^-([A-Za-z]+)(?::([\s\S]*))?$/.exec(arg);
      if (!option) {
        at ??= arg;
        continue;
      }
      const given = option[1]!.toLowerCase();
      const value = option[2] ?? args[++index] ?? "";
      if ("itemtype".startsWith(given) || given === "type") link ||= /^(symboliclink|junction|hardlink)$/i.test(value);
      else if ("target".startsWith(given) || "value".startsWith(given)) targets.push(...value.split(","));
      else if ("path".startsWith(given) || given === "name") at ??= value;
    }
    return link ? { targets, at } : null;
  }
  return null;
}
