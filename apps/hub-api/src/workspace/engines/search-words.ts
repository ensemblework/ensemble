/**
 * Shell searches: the programs that read every file under the folders they are given (or under the folder they run in),
 * and which of their words name those folders. The judges refuse one that reads through a folder holding keys, sign-ins
 * or Ensemble's data (engines/judge.ts `searchHolds`, docs/30 "Searches").
 *
 * Each program's options are read as the program reads them: the ones that must have a value (`-A 3`, `-t ts`,
 * `--glob=x`) take it, so the value is never taken for the pattern or a folder (one whose value is optional takes none,
 * so a word after it stays a word: wider, never narrower); GNU-style programs accept any prefix of a long option
 * (`--recur`, `--directories=rec`), counted here whether or not it is unique (an ambiguous one makes the program stop).
 * A value that may name a place (`--glob=~/.ssh/*`, `--include=/etc/*`) counts as a folder it searches when it is absolute,
 * starts with `~` or holds `..`.
 */

type SearchTool = {
  /** Short options that take a value, attached (`-A3`) or as the next word. */
  short: string;
  /** Long options that take a value, after `=` or as the next word. */
  long: readonly string[];
  /** Short and long options that give the pattern, so that no plain word is the pattern. */
  patternShort?: string;
  patternLong?: readonly string[];
  /** It reads folders only with one of these: `-r`, `--recursive`, or `-d`/`--directories` with a prefix of `recurse`. */
  recursiveShort?: string;
  recursiveLong?: readonly string[];
  directories?: { short: string; long: string };
  /** It reads every folder it is given whatever its options. */
  always: boolean;
  /** A long option may be any prefix of its name (GNU getopt, Perl's Getopt::Long, git). */
  abbreviates: boolean;
  /** Options whose value is a folder it searches (`fd --search-path`). */
  folderValues?: readonly string[];
  /** Options whose value is a glob that may name a place (`--glob`, `--include`). */
  globValues?: readonly string[];
  /** Options after which the rest of the words are another program's (`fd -x cat`). */
  restShort?: string;
  restLong?: readonly string[];
};

const GREP: SearchTool = {
  short: "efmABCdD",
  long: ["regexp", "file", "max-count", "after-context", "before-context", "context", "directories", "devices", "binary-files", "include", "exclude", "exclude-from", "exclude-dir", "label", "group-separator"],
  patternShort: "ef",
  patternLong: ["regexp", "file"],
  recursiveShort: "rR",
  recursiveLong: ["recursive", "dereference-recursive"],
  directories: { short: "d", long: "directories" },
  always: false,
  abbreviates: true,
  globValues: ["include", "exclude", "exclude-dir"],
};

const UGREP: SearchTool = {
  ...GREP,
  short: "efmABCdDtgOMKNJ",
  long: [...GREP.long, "file-type", "glob", "iglob", "file-extension", "file-magic", "range", "neg-regexp", "jobs"],
  globValues: ["g", "glob", "iglob", "include", "exclude", "exclude-dir"],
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
  always: true,
  abbreviates: false,
  globValues: ["g", "glob", "iglob"],
};

// ag's -A, -B and -C take an optional value (attached only), so they are not listed: a word after one stays a word.
const AG: SearchTool = {
  short: "Ggmp",
  long: ["depth", "file-search-regex", "ignore", "ignore-dir", "max-count", "pager", "path-to-ignore", "workers", "color-line-number", "color-match", "color-path"],
  patternShort: "g",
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
  ugrep: UGREP,
  ug: UGREP,
  rg: RG,
  ag: AG,
  ack: ACK,
  "ack-grep": ACK,
  fd: FD,
  fdfind: FD,
};

/** A program's name as a disk that may ignore case finds it (macOS, Windows): its last part, lowercase, without `.exe`. */
export function searchProgram(word: string): string {
  return word.split(/[\\/]/).pop()!.toLowerCase().replace(/\.exe$/, "");
}

/** A value that may name a place outside the folder: absolute, from `~`, or with a `..` part. */
const PLACE = /^(?:~|[\\/]|[A-Za-z]:[\\/])|(?:^|[\\/])\.\.(?:[\\/]|$)/;

/** Whether a pattern or an option's value may name a place outside the folder (`PLACE`). */
export const namesPlace = (value: string): boolean => PLACE.test(value);

/** The plain words after a search's pattern, the folders its options name, and whether it reads folders at all. */
function readSearch(tool: SearchTool, args: string[]): { folders: string[]; recursive: boolean } {
  let pattern = false;
  let recursive = tool.always;
  let options = true;
  const folders: string[] = [];
  const plain: string[] = [];
  const named = (full: string, name: string) => name === full || (tool.abbreviates && name.length > 0 && full.startsWith(name));
  const valueOf = (option: string, value: string | undefined, long: boolean) => {
    if (value === undefined) return;
    const directories = tool.directories && (long ? named(tool.directories.long, option) : option === tool.directories.short);
    if (directories && value.length > 0 && "recurse".startsWith(value.toLowerCase())) recursive = true;
    const is = (list?: readonly string[]) => Boolean(list?.some((one) => (long ? named(one, option) : one === option)));
    if (is(tool.folderValues)) folders.push(value);
    if (is(tool.globValues) && PLACE.test(value)) folders.push(value);
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (options && arg === "--") {
      options = false;
      continue;
    }
    if (options && arg.startsWith("--")) {
      const equals = arg.indexOf("=");
      const name = arg.slice(2, equals < 0 ? undefined : equals);
      if (tool.restLong?.some((one) => named(one, name))) break;
      if (tool.recursiveLong?.some((one) => named(one, name))) recursive = true;
      if (tool.patternLong?.some((one) => named(one, name))) pattern = true;
      const takes = tool.long.some((one) => named(one, name)) || (tool.directories !== undefined && named(tool.directories.long, name));
      valueOf(name, equals >= 0 ? arg.slice(equals + 1) : takes ? args[++index] : undefined, true);
      continue;
    }
    if (options && arg.startsWith("-") && arg.length > 1) {
      let rest = false;
      for (let at = 1; at < arg.length; at += 1) {
        const letter = arg[at]!;
        if (tool.restShort?.includes(letter)) {
          rest = true;
          break;
        }
        if (tool.recursiveShort?.includes(letter)) recursive = true;
        if (tool.patternShort?.includes(letter)) pattern = true;
        if (tool.short.includes(letter)) {
          valueOf(letter, at + 1 < arg.length ? arg.slice(at + 1) : args[++index], false);
          break;
        }
      }
      if (rest) break;
      continue;
    }
    if (!pattern) {
      pattern = true;
      continue;
    }
    plain.push(arg);
  }
  return { folders: [...plain, ...folders], recursive };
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
  if (!tool) return null;
  const { folders, recursive } = readSearch(tool, words.slice(1));
  return recursive ? folders : null;
}
